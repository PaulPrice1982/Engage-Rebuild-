# Widget end-to-end run (v0.7, first customer go-live)

`widget-e2e.mjs` runs the real Engage widget in Chromium on a third-party host page that uses the embed snippet
(`src/components/embed/buildSnippet.js`), on iPhone 14, iPad (gen 7) and desktop (1366 x 768) profiles. It uses the
real API on SQLite in development mode, a production build served by `vite preview`, and the provider stub in place of
OpenAI. It never calls a provider: provider hosts are blocked in the Node process and in the browser.

```
node --import tsx docs/widget-e2e/widget-e2e.mjs [area,...]
DEVICES='iPhone 14' node --import tsx docs/widget-e2e/widget-e2e.mjs booking,kill
```

Areas: `load`, `chat`, `booking`, `person`, `voice`, `kill`, `killworst`, `a11y`, `network`, `storage`, `logo`.
The host page sends a strict Content Security Policy (the snippet allowed by its sha256 hash, no `unsafe-inline`).
The script builds `dist`, removes it afterwards, and writes screenshots of failures to a temporary folder (set
`SHOTS` to choose one). It is an on-demand check, not part of `pnpm test`.

## Screenshots kept here

Taken at device scale factor 1 when the bug was found.

- `bug-failed-to-fetch-iphone14.png`: server unreachable, the chat showed the browser's "Failed to fetch". Fixed.
- `bug-endless-spinner-iphone14.png`: configuration request stalled, spinner for ever. Fixed (20 s limit, Try again).
- `bug-header-logo-broken-iphone14.png`: logo address does not load, broken image in the chat header. Fixed.
- `open-iphone14-form-squeezes-conversation.png`: on iPhone the callback form leaves about 30 px for the
  conversation. Not fixed (layout change).
- `open-zoom-200-conversation-hidden.png`: at 200% zoom on a 1366 x 768 screen the conversation area is 32 px.
  Not fixed (layout change).
