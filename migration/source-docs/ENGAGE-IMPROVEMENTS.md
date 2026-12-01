# Engage improvements (Base44 KnowledgeBot)

## Where to use the changes
- Knowledge: website or sitemap discovery, link selection, bulk import and progress. Expand nested sitemap links. Refresh website sources checks existing sources and lists newly linked pages for import. New pages that are not linked by a checked page require sitemap discovery. Discovery is bounded to 200 links at a time.
- Knowledge approval: select pending sources, approve together, or review individual readable content. Replacement review includes the prior version. Approved knowledge stays available during refresh; a replacement becomes effective only on approval. Explicit automatic approval is configured under Agent.
- Agent: Instructions and script provides sector, persona/role/boundaries, language guidance, client script, auto approval and explicit sector participation. Effective profile is visible alongside it.
- Conversations: enquiries and booking requests, follow-up status, transcripts and reviewable improvements from recent conversations.
- Admin integrations: Sector learning drafts, publication and retirement. Only platform admins can publish shared guidance.

## Conversation behaviour
Client profile and adopted guidance reach the evidence selector and script-question selector in both text and voice. Factual answers retain exact verified excerpts from approved knowledge. Personality and scripts guide selection and follow-up questions, not free-form rewriting or translation of business facts. Opening message and agent name control the introduction.
To use exact client questions, put them on separate lines in the sales script ending with a question mark. Otherwise sector defaults are available. Questions are selected from saved client questions or the server's sector options. An unavailable script selector does not discard the verified answer.

## Learning and isolation
Learning analysis and website refresh are started on demand, not on a background schedule. Client analysis reads up to 500 recent messages; sector scans read up to 400 per participating business and paginate the participating business list. Suggestions require review/adoption and can be retired or restored. Raw conversation content is untrusted; it cannot directly rewrite instructions.
Sector participation is off by default. A fixed vocabulary of broad categories (pricing, booking, availability, services, contact, process, urgency) is aggregated across at least three distinct participating businesses. Arbitrary words, names, matter details, prices and raw transcripts never reach the sector model. Suspended/deleted businesses are excluded. Turning participation off, changing sector or retiring a published insight removes that shared guidance from subsequent conversations. Retiring one client's adoption never modifies the global publication.

## Enquiries
Visitors must have a valid conversation session and explicitly consent before sending contact details and an enquiry or booking request. Requests are saved for the authorised business console, with new/contacted/closed follow-up statuses. No external CRM delivery or confirmed calendar booking is implied. There is no new external CRM/calendar connector in this change.

## Website extraction
Uses the existing fixed Jina Reader extraction service and URL protections. The browser's keyless extraction is preferred, with hosted extraction (and its configured dedicated key, if any) as fallback. Provider availability, rate limits and restrictions apply. No source is auto-imported merely because it was discovered. Keep the panel open during a selected batch; completed pages persist even if later pages fail. Retrying an existing URL does not duplicate a non-archived source.

## Verification
Build, lint, configured typecheck, existing regression suites and tests/engage-improvements.mjs pass: 324 automated assertions/checks in total. The added suite uses synthetic in-memory stores and a stub extraction provider; it covers changed/unchanged/failed refresh, approval and effective versions, client-script output, client/sector isolation, category-only aggregation, publication/retirement, consent and session-bound lead capture. The browser preview homepage and sign-in render; authenticated console/browser and real extraction-provider verification require sign-in and provider access. No production publish was performed.
