# Conversational voice journey review

This is an active implementation and verification record, not a completion claim. Changes target Engage Dev only.

## Reference evidence

Reviewed the 60-second Desktop video `WhatsApp Video 2026-11-19 at 19.10.44.mp4`, its sampled frames and locally generated transcript. Also transcribed the adjacent 73-second `WhatsApp Ptt 2026-11-19 at 19.06.16.ogg` locally. Original recordings and transcripts remain outside the repository.

The video demonstrates recognising an unavailable request, offering an evidenced alternative, relevant cross-selling, a supported volume-price alternative, refusal of an unauthorised discount, conversational contact collection and booking with the responsible person. The audio reports failure to recognise divorce and house-purchase requests, unnecessary clarification and service lists, slow separate name/email/phone questions, and the need for an actual diary appointment rather than a request awaiting follow-up.

## Acceptance evidence and remaining work

| Requirement | Current evidence | Remaining verification |
| --- | --- | --- |
| Recognise a clear service need without asking what help is needed again | Reproduced both house purchase in Colchester and divorce failures against installed Dev v0.13 on 19 November. A direct divorce-service question does return approved family-law evidence on v0.13, proving the facts are present. Updated evidence-selection guidance to distinguish missing facts from unclear intent. | Repeat both on the installed new release, including actual speech and transcription. Check that replies cover only approved service facts. |
| Relevant, truthful answers and alternatives | Existing approved-source excerpt selection and tenant isolation retained; video-derived scenarios identified. | Exercise unavailable service, supported alternative, related offer, price band and discount refusal on real approved test knowledge; no invented calculations or discounts. |
| Contacts together, not a checklist | Added contact-bundle extraction with exact utterance evidence, normalised email/local phone and partial-answer tests. Explicitly labelled earlier contacts are reused. | Real voice multi-field reply, partial reply, correction, rejection of invalid contact and no repeated captured question. |
| Natural turn-taking and no repeat | Complete answer packetisation and duplicate fallback suppression added. | Listen to actual generated audio, including interruption, correction, long answer and final combined confirmation. |
| One reviewed confirmation and manual edits | Existing application-owned summary/confirmation retained; no contact bundle submits automatically. | Verify spoken and touchscreen edits on mobile and desktop, then one explicit confirmation. |
| Preferred time and actual booking | The user selected Engage internal calendar for the demo. Internal voice appointments now use preference-first availability, idempotent reservation and appointment confirmation email; tests distinguish Scheduled from pending/manual outcomes. | Book in a real Dev calendar, inspect reservation and confirmation email, then clean up the labelled test. |
| Responsible team member | Existing tenant-scoped location/department rotation remains the authorised assignment policy. | Verify assignment and calendar ownership. The user selected the Engage internal calendar for this demo; verify the assigned owner and shared internal booking without claiming a reservation in a solicitor's external diary. |
| Mobile resilience | Background status check now tolerates transient failures while retaining WebRTC; access loss still terminates promptly. | Real mobile time selection, confirmation and recovery with the same saved conversation. |
| Accurate help and deployment | Four affected Ask Detent articles updated alongside code. | Confirm installed release and refreshed help before describing the change as active. |

## Provider delivery reference

Official OpenAI documentation distinguishes commentary (spoken results), thinking (background context) and instructions (behaviour). Appends have a 500-token bound, and delivery acknowledgements do not prove playback. The application therefore keeps booking authority in server state, validates all answer parts before sending, preserves exact values and conditions, and must still verify actual spoken behaviour.

- https://developers.openai.com/api/docs/guides/live-delegation
- https://developers.openai.com/api/docs/guides/live-conversations

The reference recording's statements are desired behaviour examples, not authorised Taylor Rose business facts, price promises, calendar ownership or a replacement for the configured enquiry scoring and assignment rules. The full user goal stays active until the end-to-end reference journey is verified.

## Deployment evidence

The v0.14 CI tests and SQL tests passed and its backend was staged. The restricted runner did not install it, but the previous capability set allowed its frontend to publish over the older API. The follow-up release requires `conversational-journey-v2` in installer readiness and frontend publication. Read that capability and exercise the actual API; do not infer backend activation from the frontend label.

## Commercial conversation baseline

While v0.15 installation remained pending, a synthetic Dev conversation with Cedar & Fern returned the same £18,500 starting-price sentence for a £5,000 budget and the generic unsupported fallback for a twenty-percent reduction request. This confirms the commercial part of the reference needs further work. The follow-up source changes add an assistant-authority boundary only when there is no supported policy answer, improve selection of evidenced limitations/alternatives and direct voice to relate verified facts to the caller’s constraint. Existing promotion questions still require source evidence, and absence of a record must not become a claim that a service is unavailable. These follow-up changes require their own validation and deployment; the earlier staged package remains v0.15.

## Conveyancing dialogue supplied by the user

The additional Rachel/Jamie example is a benchmark for context, relevant discovery, empathy, transparent uncertainty and carrying a returning caller forward. `tests/fixtures/conveyancing-journey.json` records the requirement at each stage. It is an evaluation scenario, not a test result or permission to publish the example firm’s fees, staff, quotes or ID process as tenant knowledge. The latest source guidance avoids asking the same concept under a different question key and requires application verification before claiming quote acceptance, lender checks, case opening, emails or secure links.

The first actual v0.15 WebRTC run correctly understood the house-purchase request and captured all three contacts together. It then repeated the configured question “What kind of lawyer are you looking for?” despite retaining the property-purchase need. The run stopped before submission. Follow-up source changes address prefill and continuation handling, and a second live run is checking the remaining booking path while retaining the repeated-question failure in its evidence.

## Installed v0.15 diagnostics

Both original service requests now receive approved, relevant answers through the installed API. In the second real WebRTC replay, three spoken contact sentences were delegated separately; the old Caller clarification marker discarded the earlier name/email and caused a repeated request. The follow-up distinguishes continuation from an explicit correction and has regression coverage at controller and form levels. The same replay sometimes appended the general service catalogue, so selection guidance now excludes that unrelated second paragraph while retaining necessary price conditions.

A separate real v0.15 application-flow diagnostic bypassed audio fragmentation to isolate booking: it collected the contacts together, checked Friday 20 November at 11am, applied a phone correction, presented a fresh combined summary and returned Scheduled for request dbe6f0eaf0d6dfb853600ae2. The signed-in Taylor Rose internal Calendar showed the labelled Dev Voice Test entry and Confirmation email sent to the previously authorised test inbox. The test booking was cancelled through Calendar and disappeared; the existing 10am booking remained. Evidence images and synthetic test transcripts are stored outside git. This proves the reservation/email path, not the full voice journey.

The natural confirmation sentence “Yes, those details are correct. Please confirm the appointment.” was rejected by the old deterministic approval parser. The follow-up accepts that explicit affirmation while continuing to reject corrections, negative instructions and uncertainty, and still requires the unchanged reviewed digest. Its new backend gate is conversational-journey-v3. Full voice, correction, unavailable-time and mobile checks remain required after activation.

The follow-up also seeds the application opening as trusted initial session context, waits for provider session.started before browser readiness, and suppresses a late duplicate opening when speech already began. This follows the documented combined startup sequence. Earlier synthetic runs started caller speech after two seconds and did not establish opening delivery; the updated harness allows an eight-second silent window, records whether the agent speaks first, and tests an occupied preference followed by a different preferred time. Provider playback still needs actual verification.

The user confirmed that a clear service need should reach the 60% lead threshold for the Taylor Rose demo. Its imported bank currently has zero contributions, so the published configuration must be updated and verified. A new explicit Next step control selects callback or appointment for qualified journeys, while preserving a visitor’s explicit choice and existing conversation type. Existing consultation-labelled configurations migrate to appointment mode. The demo should use consultation/appointment wording with its internal calendar; configuration publication and real qualification behaviour still require verification.

The approved demo policy can be applied with the Dev installer switch `-ConfigureTaylorRoseDemoJourney`. Its helper checks the exact demo workspace, runs transactionally, changes only the approved contribution/threshold/appointment settings, retains retired published versions and unrelated draft edits, and is repeatable without republishing on retries. Other tenants and future default banks are not changed. Newly started conversations use the new version; existing conversations stay pinned.

## Installed v0.16 live replay

Public deployment metadata and readiness confirmed v0.16 and conversational-journey-v3. The real WebRTC replay used published question-bank version 4, recognised the house purchase, reached 60%, offered an appointment, and captured all three spoken contacts correctly. It still repeated the known legal-service question, repeated the checking acknowledgement, and looped on tomorrow at ten and tomorrow at eleven. No booking was created. The opening arrived about nine seconds after session.started and overlapped the caller scheduled at eight seconds. Artifacts remain outside git.

The follow-up narrows explicit local day/clock preferences against real calendar candidates before any model slot selection, retaining an unchanged day when a time changes. It reuses a qualified need for an equivalent general routing text question only when the exact visitor span exists, and replaces the repeated thinking phrase with a silent application-wait instruction. Focused regression tests cover occupied time, changed time, timezone/DST, ambiguous hours and unrelated fields. These source changes are not yet active or a completed voice journey; the next backend gate is conversational-journey-v4.

A separate v0.16 commercial diagnostic confirmed the Studio price/exclusions and the new discount-authority boundary. The £5,000 budget follow-up still returned unsupported. Follow-up retrieval now retains product context for a budget constraint without a pronoun, and evidence selection treats a published starting price as relevant to a lower budget while prohibiting invented affordable alternatives. This needs a new installed conversation and actual speech verification.

## Installed v0.17 and ElevenLabs trial work

On 20 November public metadata and backend readiness confirmed v0.17/conversational-journey-v4. A real spoken replay recognised the property need, reached 60%, captured the contact bundle, rejected the occupied 10am preference, checked 11am, applied the spoken email correction and accepted natural final confirmation. Request 0c09b4b9a46f8b46a162d378 returned Scheduled, pending false. The signed-in calendar displayed Alex Example at 11am with the corrected synthetic address. Email delivery failed to that deliberately invalid address; this is not an SMTP delivery proof. The labelled booking was cancelled and disappeared while the existing 10am Tom booking remained. Evidence is outside git.

The replay still repeated the lawyer-type question. The actual imported bank stores the qualified need under g001/Intent; eligibleForm still read only legacy need. The follow-up resolves enabled Intent questions and has a workflow regression using g001 with original visitor wording. The replay also had no opening during its 15-second initial window; output began with the first synthetic audio source. Synthetic continuous audio ingress and actual microphone startup still need distinguishing before attributing this to the provider. A complete smooth journey is not proven.

The user subsequently requested ElevenLabs as a speech provider, confirmed Engage should retain the agent rather than use hosted ElevenLabs agents, and asked to connect a trial key. They cleared the persistent goal. Current integration work and remaining voice evidence are described in docs/ELEVENLABS_DEV_TRIAL.md; no trial credential or real ElevenLabs audio has yet been verified.
