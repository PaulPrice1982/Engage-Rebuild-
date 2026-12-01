# Website knowledge import
Knowledge → Add knowledge → Website → enter HTTP/HTTPS page → Fetch page for review → inspect preview → Save as draft knowledge → review/approve source.

Public pages are extracted through Jina Reader. Only the supplied page's content is saved; other website links are not crawled into the knowledge library. The external extraction service receives the public source URL. No Base44 session, pilot password, OpenAI key, customer document or app credential is sent. Jina Reader's unauthenticated service limits and website restrictions can affect imports. Pasted content remains available as a fallback and makes no extraction-service request.

The app contacts only the fixed HTTPS extraction endpoint, with redirects handled manually and rejected. User URLs are carried as JSON data, never used as the app's fetch destination. Initial source URLs must use HTTP/HTTPS, have no embedded credentials/custom ports, and resolve to public IPv4 addresses. Private and reserved addresses are rejected. TLS remains enabled for the service connection. The service handles source-page loading outside the app's private network.

This replaces the previous numeric-IP HTTP transport, which Base44's hosted runtime rewrote in a way that caused Cloudflare 403/1003, and a direct-socket approach unsupported by that runtime. Content is size/time bounded and returned as an untrusted preview. Saving produces an unapproved draft; agent answers remain restricted to approved sources, with no live browsing capability.

## Dedicated Reader access
Set JINA_API_KEY in Base44 Dashboard → Secrets for reliable hosted extraction. The shared no-key endpoint can return HTTP 429 from shared hosting egress; a dedicated key gives the app its own service allowance. The key is read server-side only and sent solely to the fixed HTTPS Reader endpoint. Do not paste it into chat or customer knowledge. A key is obtained from https://jina.ai/reader/; provider account setup is completed by the human owner.

The supplied demo URL http://s892560010.websitehome.co.uk/websites/engage-demo/ was successfully read through Reader outside the hosted worker, yielding title Home · Fairway & Green (Demo). Hosted-worker testing reached Reader but hit its no-key rate limit. Dedicated-key verification remains pending until the secret is configured.
