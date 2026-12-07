import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import WidgetChat from '@/components/widget/WidgetChat';
import { widgetHostOrigin } from '@/lib/widget-origin';
import { notifyOff } from '@/lib/widgetSwitch';
import { readMemoryToken } from '@/components/widget/visitorMemory';
import { announceProactive } from '@/components/widget/proactiveBridge';

export default function Widget() {
  const key = new URLSearchParams(window.location.search).get('key') || '';
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [signInRequired, setSignInRequired] = useState(false);
  const [off, setOff] = useState(false);

  useEffect(() => {
    if (!key) {
      setError('This chat is missing its embed key.');
      return;
    }
    setConfig(null); setError(''); setSignInRequired(false); setOff(false);
    let cancelled = false;
    base44.functions
      // v0.7: the memory token (only present if the visitor chose to be remembered) lets a proactive message greet a
      // returning visitor by first name. It is sent to this assistant only, as with every chat request.
      .invoke('getWidgetConfig', { key, hostOrigin: widgetHostOrigin(), ...(readMemoryToken(key) ? { memoryToken: readMemoryToken(key) } : {}) })
      .then((response) => {
        const data = response?.data ?? response;
        if (data?.error) throw new Error(data.error);
        // Spec v3.2 C1: switched off. Show nothing and tell the embed script to remove the launcher.
        if (data?.status === 'off') { if (!cancelled) { setOff(true); notifyOff(); } return; }
        if (!cancelled) setConfig(data.config);
      })
      .catch((err) => {
        if (!cancelled) {
          announceProactive(null, widgetHostOrigin());
          setError(err?.response?.data?.error || err?.message || 'This chat is unavailable right now.');
          setSignInRequired(err?.response?.data?.signInRequired === true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  // Announced after the chat (a child) has mounted and is listening, so the page's first event is never missed.
  useEffect(() => { if (config && !off) announceProactive(config, widgetHostOrigin()); else if (off) announceProactive(null, widgetHostOrigin()); }, [config, off]);

  if (off) return <div className="h-screen w-full bg-background" data-switched-off="true" />;

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-background px-6 text-center">
        <div className="max-w-xs text-sm leading-relaxed"><p className="text-muted-foreground">{error}</p>{signInRequired && <a className="mt-4 inline-block underline" target="_blank" rel="noreferrer" href={'/login?returnTo='+encodeURIComponent('/widget?key='+encodeURIComponent(key))}>Sign in and open staff assistant</a>}</div>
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
    <div className="kb-widget h-screen w-full">
      <WidgetChat config={config} workspaceKey={key} />
    </div>
  );
}
