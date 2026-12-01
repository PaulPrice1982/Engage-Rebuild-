# Cedar & Fern customer demo website

Independent buildless static website for **Dev only** at https://engage-dev.mialab.co.uk/demo-customer/.

The fictional garden-room business uses the existing Engage QA tenant `3ef0f478c95434002c5c9d79` and its public embed key. There are no credentials, account/session tokens or private API keys in these files. The floating widget is generated from Engage's actual `buildSnippet` helper rather than a simulated chat. The embedded agent uses https://engage-dev.mialab.co.uk.

Upload `content/customer-knowledge.txt` to the demo tenant's Knowledge library and approve it. The demo origin must be allowed in that tenant's Embed settings. The existing customer demo login manages the same tenant. All prices/business details are fictional, and the site visibly asks visitors to use synthetic information.

`dist` contains only public website files. Run `node preview.mjs` for a loopback preview. Run `node check.mjs` to validate the package. Deploy with `Deploy-DemoCustomer.ps1` on the IIS host; it targets only the existing `Detent-Engage-Dev` site and its `demo-customer` child folder. No database migration or API release is needed.

The page uses a local SVG architectural illustration, system fonts, accessible navigation, native expandable FAQs, responsive layouts and the real floating chat embed. The chat calls to action open the same widget; no extra tracking, contact form or payment processing is included.
