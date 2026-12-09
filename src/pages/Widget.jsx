import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import WidgetChat from '@/components/widget/WidgetChat';
import { widgetHostOrigin } from '@/lib/widget-origin';
import { notifyOff } from '@/lib/widgetSwitch';
import { readMemoryToken } from '@/components/widget/visitorMemory';
import { announceProactive } from '@/components/widget/proactiveBridge';

// If the configuration has not arrived after this long (a stalled phone connection or a server that does not answer),
// the spinner is replaced by a plain line and a Try again button. A late answer still opens the chat.
export const CONFIG_WAIT_MS = 20_000;
export const SLOW_LINE = 'The chat is taking longer than usual to load. Check your connection and try again.';

export default function Widget() {
  const key = new URLSearchParams(window.location.search).get('key') || '';
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [signInRequired, setSignInRequired] = useState(false);
  const [off, setOff] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) {
      setError('This chat is not set up correctly yet. Please contact the business another way.');
      return;
    }
    setConfig(null); setError(''); setSignInRequired(false); setOff(false); setRetryable(false);
    let cancelled = false;
    const slow = setTimeout(() => { if (!cancelled) { setError(SLOW_LINE); setRetryable(true); } }, CONFIG_WAIT_MS);
    base44.functions
      // v0.7: the memory token (only present if the visitor chose to be remembered) lets a proactive message greet a
      // returning visitor by first name. It is sent to this assistant only, as with every chat request.
      .invoke('getWidgetConfig', { key, hostOrigin: widgetHostOrigin(), ...(readMemoryToken(key) ? { memoryToken: readMemoryToken(key) } : {}) })
      .then((response) => {
        const data = response?.data ?? response;
        if (data?.error) throw new Error(data.error);
        // Spec v3.2 C1: switched off. Show nothing and tell the embed script to remove the launcher.
        clearTimeout(slow);
        if (data?.status === 'off') { if (!cancelled) { setError(''); setOff(true); notifyOff(); } return; }
        if (!cancelled) { setError(''); setRetryable(false); setConfig(data.config); }
      })
      .catch((err) => {
        clearTimeout(slow);
        if (!cancelled) {
          announceProactive(null, widgetHostOrigin());
          setError(err?.response?.data?.error || err?.message || 'This chat is unavailable right now.');
          setSignInRequired(err?.response?.data?.signInRequired === true);
          setRetryable(err?.network === true || (err?.status || 0) >= 500);
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(slow);
    };
  }, [key, attempt]);

  // Announced after the chat (a child) has mounted and is listening, so the page's first event is never missed.
  useEffect(() => { if (config && !off) announceProactive(config, widgetHostOrigin()); else if (off) announceProactive(null, widgetHostOrigin()); }, [config, off]);

  if (off) return <div className="h-screen w-full bg-background" data-switched-off="true" />;

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-background px-6 text-center">
        <div className="max-w-xs text-sm leading-relaxed"><p role="alert" className="text-muted-foreground">{error}</p>{retryable && <button type="button" className="mt-4 rounded-sm border border-border px-3 py-2 text-sm" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}{signInRequired && <a className="mt-4 inline-block underline" target="_blank" rel="noreferrer" href={'/login?returnTo='+encodeURIComponent('/widget?key='+encodeURIComponent(key))}>Sign in and open staff assistant</a>}</div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    // The chat fills its frame exactly, so there is nothing to scroll when it fits (max scroll 0); on a very short sheet
    // (a small phone sideways, high zoom) it scrolls up and down so the question box can still be reached. Never sideways.
    <div className="kb-widget h-screen w-full overflow-y-auto overflow-x-hidden">
      <WidgetChat config={config} workspaceKey={key} />
    </div>
  );
}
