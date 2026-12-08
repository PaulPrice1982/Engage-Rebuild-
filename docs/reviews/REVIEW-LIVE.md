# Detent Engage v0.7: live conversation path review

Reviewer: independent code review (report only, no product code changed)
Base reviewed: `claude/v07-cloud-base` at `cb043be`
Date: 07/12/2026
Scope: visitor conversation path end to end. Typed chat (`chatWithAgent` into ChatGPT Live through `live-chat.ts`, `live-brain.ts`, `live-text.ts`), instant replies (`answer-first.ts`, `instant-match.ts`), the Conversation Web runtime (`conversation-web.ts`), conversation state and facts, `visitor-guard.ts` and `visitor-safety.ts`, `form-details.ts`, Live voice (`server/runtime/live-voice.ts`, `server/runtime/live-brain-voice.ts`, `manageLiveVoice`), and the widget (`src/components/widget/WidgetChat.jsx`, `src/lib/liveVoice.js`, `src/components/embed`). `seller-style.ts` does not exist on this branch.

## Verdict

Not ready for go-live as it stands. Four findings are go-live blockers, and three of them are small, contained fixes:

1. Everything the visitor has told the assistant reaches ChatGPT Live as the literal text `[object Object]` (typed and voice).
2. The customer's persona, client instructions, tone and business script never reach ChatGPT Live (typed and voice). Every customer gets the same generic assistant.
3. Live voice stores spoken card numbers in the transcript (AT50 breach).
4. Live voice bypasses every visitor guard: safeguarding, minors, sector policy and "stop". This is a blocker only if Live voice is switched on for the bridal launch.

After those come six high findings that will show up in real conversations within the first day: dropped connections producing "Sorry, I can't reply just now", Live forgetting turns it did not answer itself, the flow losing its place, booking buttons disappearing, "answer only" mode being ignored after a guard, and wrong facts in the form.

No cross-tenant leak was found. Every cache and session I traced is keyed by workspace ID or conversation ID, and knowledge search filters by `workspace_id` twice (`knowledge-review.ts:19-31`).

## How findings were confirmed

I wrote local tests against the real modules (no product code changed). They run with `node --import tsx --test` in SQLite dev mode with the provider stub. The source is in the appendix. Results on `cb043be`:

| Test | Finding | Result |
|---|---|---|
| R1 known facts reach Live instructions | F1 | fails: block reads `[object Object]` |
| R2 empty facts add no block | F1 | fails: block always added |
| R3 conceptForDetail mapping | F9 | prints wrong concepts (see F9) |
| R4 provider-closed text session is reopened | F5 | fails: `Live connection closed`, no reopen |
| R5 turns answered outside Live reach the open session | F6 | fails: instant-reply turn missing |
| R6 side question keeps the interrupted journey | F7 | fails: stack empty, journey dropped |
| R7 callback form stays a callback form | F8 | fails: flips to `appointment` |
| R8 booking button survives the next turn | F8 | fails: `bd` becomes `null` |

The existing Live suites (`tests/server/*live*.test.ts`, 53 tests) all pass, which is why F1 slipped through: `tests/server/live-engine.test.ts:17` passes `known` as a string, while production passes an object.

Where a finding is confirmed by code trace only, I say so.

## Ranked findings

### F1. Blocker. Visitor facts reach Live as "[object Object]"

- Where: `server/shared/live-brain.ts:107`, called from `server/shared/live-chat.ts:140` and `server/runtime/live-voice.ts:315` and `:345`.
- Scenario: the visitor types "We're getting married on 14 June 2027 and our budget is about £2,000". Live calls `record_details` and the facts are saved correctly. Three minutes later the visitor comes back, or switches to voice, or the session reopens for any other reason (see F5 and F6). Live asks "When is the big day?" again, because its only record of what the visitor said is `WHAT THIS VISITOR HAS ALREADY TOLD YOU IN THIS CONVERSATION:\n[object Object]`.
- Evidence: test R1. `factsContext()` (`conversation-state.ts:198`) returns an object. `buildInstructions` passes it through `clean()`, which calls `String(object)`. R2 shows the block is also added when nothing is known, because `{}` is truthy.
- Impact: this is the only memory Live has of facts once a session reopens. In voice it is the only memory of the typed conversation at all (F6). The voice `session.update` at `live-voice.ts:345` sends the same broken text after every learned fact.
- Minimal fix: in `buildInstructions`, accept the object and format it. Skip the block when it is empty.
  ```ts
  const knownText=typeof known==='string'?known:Object.entries(known||{}).map(([k,v])=>conceptLabel(k)+': '+v).join('\n');
  if(knownText.trim())lines.push('WHAT THIS VISITOR HAS ALREADY TOLD YOU IN THIS CONVERSATION:\n'+clean(knownText,1200));
  ```
  Update `live-engine.test.ts:17` to pass `factsContext(state)` so the test exercises the real shape.

### F2. Blocker. The customer's persona and instructions never reach Live

- Where: `server/shared/live-brain.ts:82-108`, `server/shared/live-chat.ts:140`, `server/runtime/live-voice.ts:315`.
- Scenario: the bridal retailer sets the tone to "formal", writes client instructions ("Always call the visitor by their first name; never discuss competitor shops; mention our complimentary prosecco appointment") and a business script. A visitor asks about lace gowns. Live answers in the generic "warm, knowledgeable assistant" voice, congratulates them, and follows none of the client instructions or script. When it has no answer it says "I'll check with the team" instead of the business's own unsupported-question line (`behaviour.unsupported`).
- Evidence (code trace): the older engine builds the persona with `profileGuidance(workspace, guidance, {channel})` (`persona.ts:165`, used at `chatWithAgent/entry.ts:395`). That function includes tone, sector persona, `agent_instructions`, client and shared guidance, and `sector_script`. Nothing on the Live path calls it: `grep agent_instructions|profileGuidance|sector_script|tone` over `live-*.ts`, `live-brain-voice.ts` and `detent-actions-live.ts` finds nothing. Live receives only `business_name`, adopted guidance, examples, approved answers and the core pack. Its fixed lines ("warm", "congratulate them warmly before anything else", "move the conversation towards the visitor's goal") override a formal or concise tone. The qualification question bank (`engagement.questions`) is used only to map `record_details` keys, so without a published Conversation Web Live has no list of what the business wants asked.
- Minimal fix: pass `profileGuidance(workspace, guidance, {channel})` and `behaviour.unsupported` into `buildInstructions` and add them as a `BUSINESS PERSONA AND INSTRUCTIONS` block above the generic lines. Make the "warm" and "congratulate" lines conditional on tone not being `formal` or `concise`. When there is no Conversation Web, add the enabled questions' labels as "questions this business asks, one at a time, skipping anything already known". The value is already computed per turn, so this adds no round trip.

### F3. Blocker. Live voice stores spoken card numbers

- Where: `server/runtime/live-voice.ts:330-331` (`saveVisitor`) and `:339` (`preview`).
- Scenario: in a Live voice call the visitor says "Can I pay the deposit now? My card is 4111 1111 1111 1111". The transcript is saved verbatim as a visitor Message and as the conversation preview. Typed chat redacts the same input before storage (`chatWithAgent/entry.ts:90`), and `card-data.ts:2` states a number "a visitor types or says" is removed.
- Evidence (code trace): `saveVisitor` writes `content:text` straight from `conversation.item.input_audio_transcription.completed`. There is no call to `redactCardNumbers` anywhere in `live-voice.ts` or `live-brain-voice.ts`. `lastVisitor.text` also carries the raw number into `record_details` provenance (`raw`) and Detent Actions. The model hearing the number cannot be prevented in voice; storing it can.
- Minimal fix: `const clean=redactCardNumbers(text);` at the top of `saveVisitor`, and use `clean` for the Message, `lastVisitor.text` and the preview. Put the same line in `createLiveVoiceBrain` before `question=text`, so the audit and widget turn never carry it either.

### F4. Blocker if Live voice is enabled at launch, otherwise high. Live voice skips all visitor guards

- Where: `server/runtime/live-voice.ts:328-349` and `server/runtime/live-brain-voice.ts:66-68`. Compare with `chatWithAgent/entry.ts:162-169`.
- Scenario: on a voice call a visitor says "I'm 16, can I book a fitting?" or "I can't go on any more". Typed chat answers at once with the fixed safeguarding wording, puts the conversation into answer-only mode, flags it and writes the REG-06 audit event. Voice does none of this. Live answers in its own words and keeps qualifying and booking. "Stop" does not end the call either (UX-06). The sector policy pack is never evaluated. The header comment in `visitor-guard.ts:1-2` ("text and voice, since spoken turns reach the same handler") is no longer true: Live voice turns never reach `chatWithAgent`.
- Evidence (code trace): no reference to `guardDecision`, `safeguardingSignal`, `stopRequest` or `evaluatePolicy` in either voice file.
- Minimal fix: in `saveVisitor` (after F3's redaction), run `guardDecision(workspace, freshConversation, text, {})`. If it fires, send `response.cancel`, then `response.create` with `instructions:'Say exactly: "'+decision.reply+'"'` and no tools. Record the same conversation fields and audit as `guardTurn`, minus the duplicate visitor Message. For `stopVoice`, close the entry after the reply plays.

### F5. High. A dropped text connection costs the visitor a failed reply

- Where: `server/shared/live-text.ts:27` and `:46`.
- Scenario: a visitor reads a long answer, then types a follow-up. Meanwhile the Realtime WebSocket has been closed by OpenAI, a proxy or the network. The visitor sees the holding line and then "Sorry, I can't reply just now. Please try again in a moment." Only the following message works.
- Evidence: test R4. The `close` and `error` handlers set the local `closed` variable but never `session.closed`. `liveTextTurn` checks `session.closed`, so it reuses the dead session. `send()` silently drops the user message, `nextDone()` rejects with `Live connection closed`, and the turn fails. `sweep()` cannot remove it for the same reason.
- Minimal fix: create the `session` object before attaching the handlers, and set `session.closed=true` in the `close` and `error` handlers. In `liveTextTurn`, if the turn fails with a connection error before any `response.done`, reopen once (replaying history) and retry.

### F6. High. Live does not see turns it did not answer, and voice starts with no history

- Where: `server/shared/live-text.ts:45-53`, `server/runtime/live-voice.ts:315-317`.
- Scenario (text): the visitor asks "Do you do alterations?" (Live answers), then "How much are alterations?" (an instant reply answers: "from £80"), then "Can I book that in?" Live has no record of the £80 exchange and asks "Book what, sorry?" The same applies to handover, content-email, commerce and guard turns. It also applies to replies the server rewrote after Live produced them: `formReply`, `finishDetentActionTurn`, and the `LIVE_UNAVAILABLE` replacement. Live remembers its own original wording, not what the visitor saw.
- Scenario (voice and text switching): the visitor types for five minutes, then taps the microphone. The voice session is opened with instructions only (plus the broken facts block, F1) and no conversation items, so Live voice greets them as a new visitor and asks again. Going from voice back to text within three minutes hits the text-session gap above.
- Evidence: test R5 (the instant-reply turn never reaches the open session). For voice, `openLiveBrainSession` never sends `conversation.item.create` for earlier messages.
- Minimal fix: keep `lastSyncedMessageId` on the text session. On each turn, send any history items newer than it (as stored, so rewritten replies are what Live sees) before the user text. For voice, after the side socket opens, send the last 16 messages as conversation items before `greet()`.

### F7. High. The Conversation Web loses the visitor's place in Live

- Where: `server/shared/live-chat.ts:59-75`.
- Scenario: a bride is part-way through the "Find your dress" route at "ask the wedding date". She asks "How much are alterations?", which matches the alterations route. Live's `conversation_guidance` switches route and throws the dress route away. It is never suspended, so it can never resume. When the alterations route ends, guidance keeps returning its last step. The same happens to a route that an instant reply suspended (`chatWithAgent/entry.ts:245-247`): Live never pops the stack. Node `memory` updates are never applied, so branches that test `memory.*` never fire. Because each `conversation_guidance` call advances one step with `visitorInput:true`, two calls in one turn skip a step, and a turn where Live skips the call does not advance at all.
- Evidence: test R6 (after the side question the position is `{"route":"alter","node":"alter_start","stack":[]}`). The older engine does this correctly at `chatWithAgent/entry.ts:622-627` (`suspendRoute`, `resumeRoute`, `finished`, `applyMemory`). None of these is called from `live-chat.ts`.
- Minimal fix: in `guidance()`, copy those four lines: suspend the current route when entering another, resume when the current node is `finished` and nothing new was entered, and `applyMemory` for the step reached. Advance at most once per visitor turn (keep a `advancedThisTurn` flag on `self`).

### F8. High. Booking buttons and time pickers disappear on the next turn, and a callback form becomes an appointment form

- Where: `server/shared/live-chat.ts:47` and `:108-113`, `src/components/widget/WidgetChat.jsx:273` and `:522-525`.
- Scenario A: the visitor asks to book. Live shows the business's booking button, or the calendar times. The visitor then asks "Do I need to bring my shoes?" Live answers, the response carries `bd:null`, and the widget's `setBd(data.bd||null)` removes the button or picker. Instructions forbid Live from saying it is on screen unless `booking_options` ran this turn, so the visitor has to ask to book again. An instant reply, handover or content turn does the same, because each returns `bd:null`.
- Scenario B: the visitor says "Can you call me back?", and the callback form appears (`requestType:'callback'`). They type "my number is 07700 900123". On the next turn `liveBd` rebuilds the form with a hard-coded `requestType:'appointment'`, so the widget swaps `BdCallbackForm` for the appointment `EnquiryForm` and anything typed into the first form is lost.
- Evidence: tests R7 and R8. `self.formShown` covers only `details_required`, and `liveBd` hard-codes `requestType:'appointment'`.
- Minimal fix: in `liveTools`, rebuild `self.keptBd` from the conversation for `link_offered` (with the booking link from `bookingMethod`) and `finding_time` (calendar live), and return it from `liveBd` when `live.bd` is null. Use `conversation.guided_request_type||'appointment'` for `requestType`. In the widget, keep the previous `bd` when a reply carries `bd:null` and `responseClass` is `instant` or `handoff`.

### F9. High. `record_details` files the wrong facts, and they end up in the form

- Where: `server/shared/live-brain.ts:122-129`.
- Scenario: the visitor says "I loved the Aurora, and my mum Sarah is coming with me". Live records `{detail:'dress name', value:'Aurora'}` and `{detail:"mum's name", value:'Sarah'}`. Both map to `contact.name`. The appointment form then opens prefilled with Name: "Sarah" (or "Aurora"). "Number of guests: 3" maps to `contact.phone`, so the phone field shows "3".
- Evidence: test R3 output:
  `dress name => contact.name`, `mum's name => contact.name`, `venue name => contact.name`, `partner name => contact.name`, `number of guests => contact.phone`, `bridesmaids number => contact.phone`.
  The question-bank match (`[q.label,q.key,q.wording].some(v=>v.includes(text))`) is a substring test, so a short detail such as "name" or "date" attaches to the first question whose label contains it.
- Minimal fix: anchor the contact patterns to the visitor's own details, for example `/^(?:(?:my|your|first|full|last|surname)\s+)?name$/` and `/^(?:(?:phone|mobile|contact|telephone)\s*(?:number)?)$/`. Map anything with a possessive or another noun to `custom.*`. Match bank questions on whole label or key equality, not substring.

### F10. High. "Answer only" mode set by a guard is ignored by Live

- Where: `server/shared/visitor-guard.ts:50`, `server/shared/live-chat.ts` (no check). Compare with `chatWithAgent/entry.ts:302-304`.
- Scenario: a typed visitor writes "I'm 15". The guard replies correctly and records `engagement.mode=answer_only`. The visitor then asks "What sizes does the Aurora come in?" Live answers, then follows its standing instruction to "move the conversation towards the visitor's goal": it asks for the wedding date, and on "yes" calls `booking_options` and opens the form. A visitor who typed "stop asking me questions" gets a question on the very next turn.
- Evidence (code trace): no reference to `answer_only`, `engagement.mode`, `safeguarding` or `visitor_control` on the Live path. F1 also means the mode never reaches Live even as a fact.
- Minimal fix: in `liveChatTurn` (and voice), when `currentFact(state,'engagement.mode')==='answer_only'` or `conversation.safeguarding` is set, append an instruction: answer questions only, ask nothing and offer nothing. Make `booking_options` return a refusal unless the visitor's own message matches the booking words, and in that case reopen the mode as `chatWithAgent` line 303 does. For `safeguarding.category==='minor'`, refuse `booking_options` outright.

### F11. Medium. Contact details can still be asked for in typed chat

- Where: `server/shared/live-chat.ts:150-154`.
- Scenario: before any form is on screen, a visitor asks "Can you send me the price list?" Live replies "Of course, what's the best email address to send it to?" The strip-and-redirect (`formReply`) runs only when `live.formShown` is true, so nothing removes the question. The same happens while a booking button or calendar is shown (those set `formShown=false`). The prompt rule in `contactRule` is the only control.
- Evidence (code trace) of the guard condition at line 150.
- Minimal fix: for every typed Live reply, run `formReply(answer,{announce:false})` when the form is not shown. If that empties the reply, use a neutral line such as "I can arrange for the team to send that. Would you like me to?"

### F12. Medium. Facts captured before Live are thrown away

- Where: `server/functions/chatWithAgent/entry.ts:178-184` and `:271-281`.
- Scenario: the visitor types "Please don't phone me, email is fine, Saturday mornings suit me". `chatWithAgent` records the declined phone (`declinedContacts`) and the booking preference (`bookingPreferences`) in `stateOps`, then hands the turn to `liveChatTurn` without them, so they are never committed. The form later asks for a phone number, and the team rings a visitor who asked not to be called.
- Evidence (code trace): `stateOps` is not passed in `liveChatTurn({...})`. `live.volunteer` re-derives email, phone and name only.
- Minimal fix: pass `stateOps` into `liveChatTurn` and push each `op` onto `live.ops` before the turn.

### F13. Medium (plausible). Voice turns can be attributed to the wrong question

- Where: `server/runtime/live-brain-voice.ts:52`, `:66-68` and `:77-87`.
- Scenario: the visitor says a short "Yes, the 14th of June". OpenAI transcribes input audio asynchronously, so `response.done` can arrive before `input_audio_transcription.completed`. Tool calls then wait on the previous turn's `visitorSaved`, so `record_details` provenance points at the previous message and text. `finish()` waits at most 1.5 s, so the agent reply can be saved before the visitor line, and the widget shows the previous question next to the new answer. Separately, when the visitor barges in, a cancelled response's `record_details` calls are dropped (`calls.length&&!interrupted`), so the detail is lost.
- Evidence: code trace. The ordering is a documented Realtime behaviour, but I could not reproduce it without a live key.
- Minimal fix: track `input_audio_buffer.committed` item IDs, and before running tools or `finish()`, await the transcript for the latest committed item rather than the last saved one. Run `record_details` calls even when the response was cancelled.

### F14. Medium. The Realtime context grows without limit, and full instructions are resent every turn

- Where: `server/shared/live-brain.ts:188`, `server/shared/live-text.ts:53`, `server/runtime/live-voice.ts:345`.
- Scenario: a 20-turn bridal conversation with a few lookups per turn. Each `search_knowledge` result is up to 10 x 900 characters and is stored in the session (capped at 12,000 characters per call), up to four rounds a turn, and never removed. The instructions (core pack up to 14,000 characters, up to 40 approved answers, 12 examples, guidance) are resent in full with `session.update` on every turn. Input tokens and cost climb each turn, and once the model's context fills, the server's automatic truncation drops the oldest items. Those are the turns where the visitor gave their details, and F1 means there is no backup.
- Evidence (code trace).
- Minimal fix: cap `SEARCH_RESULTS` at 5 and 600 characters for Live. After each turn, delete that turn's `function_call_output` items with `conversation.item.delete`. Send `session.update` only when the instructions text has changed (compare a hash).

### F15. Medium. Polling load per visitor

- Where: `src/lib/liveVoice.js` (status poll `waitMs:realtime?0:STATUS_WAIT_MS`), `src/components/widget/WidgetChat.jsx:47-55`.
- Scenario: each Live voice call polls `manageLiveVoice` every 250 ms with no server wait. Each poll runs `voiceAccess` and `validVoiceSession` (workspace and conversation reads), so one call costs about 8 or more database reads a second for its whole length. In typed chat, after a holding line, `collectTurn` re-sends the full `chatWithAgent` request every 250 ms for the first five tries, then every 600 ms. Each re-send repeats workspace lookup, access check, kill-switch check and conversation read until Live finishes.
- Evidence (code trace). The server already supports long polling for Live entries (`entry.wait` in `live-voice.ts:321`, used at `manageLiveVoice/entry.ts:47`).
- Minimal fix: send `waitMs:STATUS_WAIT_MS` for realtime too. For `collectTurn`, back off to 500 ms then 1 s, or make the replay path wait on the turn (long poll) before returning `pending`.

### F16. Medium. Two first messages can open two Realtime sessions, and one is never closed

- Where: `server/shared/live-text.ts:45-48`.
- Scenario: the widget retries a slow first message, or voice and text overlap. Both calls find no session, both `await open(...)`, and the second `sessions.set` overwrites the first. The first socket stays open with no owner until OpenAI ends it: a leaked connection, billed time, and a reply produced in a session that is then discarded. A related issue: a superseded turn's reply is deleted from the database (`live-chat.ts:177`) but stays in the Realtime session, so Live can refer back to a reply the visitor never saw.
- Evidence (code trace).
- Minimal fix: store the pending `open()` promise in the map before awaiting it, and let concurrent callers await the same promise. On a superseded turn, send `conversation.item.delete` for that turn's assistant item.

### F17. Low. Database round trips per typed Live turn

- Where: `server/functions/chatWithAgent/entry.ts:269-281`, `server/shared/persona.ts:207-233`.
- Scenario: every typed turn re-reads the published config (`handoffConfig`), adopted guidance (one `AgentGuidance.filter`, a `Workspace.get`, and one `SectorInsight.get` per sector-learning item, called in sequence), `calendarReadiness`, `readAssistantBehaviour`, and up to 61 history rows. That is before the model call. The history is used only when a session is opened.
- Minimal fix: cache `handoffConfig`, `adoptedGuidance` and `calendarReadiness` per workspace for 15 to 30 seconds, as `enabledDetentActions` already does. Read history only when `liveTextTurn` has no open session (pass a lazy loader).

### F18. Low. Slow turns can leave the holding line as the final answer

- Where: `src/components/widget/WidgetChat.jsx:47-55` and `:250`, `server/shared/live-text.ts:8` and `:28`.
- Scenario: the connection opens slowly (up to 8 s), then the turn uses its full 20 s timeout with lookups. `collectTurn` gives up after 30 s from the holding line and keeps "Let me just check that for you." as the final message, with no error shown. When the server's own fallback arrives a moment later, it is never displayed.
- Minimal fix: set `collectTurn`'s limit above the server's worst case (open timeout plus turn timeout plus 5 s), and when it gives up, show "That's taking longer than usual, please ask again" instead of leaving the holding line.

## Checked and found sound

- Tenant isolation. The core pack cache (`live-core.ts`), instant-reply text cache (`answer-first.ts`), knowledge search (`knowledge-review.ts`), Detent Actions cache and Live text sessions are keyed by workspace or conversation ID. History is filtered by both `workspace_id` and `conversation_id`. No path was found where one workspace's knowledge, persona or facts reach another's prompt.
- Typed card numbers. Redacted before storage, history, guard decision and model (`chatWithAgent/entry.ts:90-93`), and `record_details` values are redacted too (`live-chat.ts:78`).
- Per-conversation commits. Text (`app.ts:89`) and voice (`live-voice.ts:342`) use the same `atomic('conversation:'+id)` lock, and fact operations are replayed onto the fresh record, so text and voice do not overwrite each other's facts.
- Error replies. A Live failure in typed chat is stored and shown as `LIVE_UNAVAILABLE`. An exception elsewhere returns a 500 with a plain message, and the turn is reported as abandoned on retry. No path leaves the visitor with no reply at all, apart from F18.
- Instant replies are blocked while a form, booking step or voice form is active (`answer-first.ts:76-81`).

## Appendix: local tests used as evidence

Not committed to `tests/` because they fail on the current code by design. To run them, save the file as `tests/server/zz-review-live.test.ts` and run `node --import tsx --test tests/server/zz-review-live.test.ts`.

```ts
import test from 'node:test';import assert from 'node:assert/strict';
import {buildInstructions,conceptForDetail} from '../../server/shared/live-brain.ts';
import {recordFacts,factsContext,emptyState} from '../../server/shared/conversation-state.ts';
test('R1 known facts reach Live instructions',()=>{
 const state=recordFacts(emptyState(),[{concept:'purchase.timeframe',value:'June 2027'},{concept:'purchase.budget',value:'£2,000'}]).state;
 const text=buildInstructions({workspace:{business_name:'Bridal'},known:factsContext(state)});
 const block=text.split('WHAT THIS VISITOR HAS ALREADY TOLD YOU')[1]||'';
 console.log('BLOCK:',JSON.stringify(block));
 assert.match(block,/June 2027/);
});
test('R2 empty facts add no block',()=>{
 const text=buildInstructions({workspace:{business_name:'Bridal'},known:factsContext(emptyState())});
 assert.doesNotMatch(text,/ALREADY TOLD YOU/);
});
test('R3 conceptForDetail mapping',()=>{
 for(const d of ['dress name','mum\'s name','number of guests','partner name','venue name','bridesmaids number'])console.log(d,'=>',JSON.stringify(conceptForDetail(d,[])));
});
import {EventEmitter} from 'node:events';
import {liveTextTurn,openTextSession,closeLiveTextSessions} from '../../server/shared/live-text.ts';
class FakeWS extends EventEmitter{static all:any[]=[];sent:any[]=[];constructor(){super();FakeWS.all.push(this);setImmediate(()=>this.emit('open'));}
 send(raw:string){const e=JSON.parse(raw);this.sent.push(e);if(e.type==='response.create')setImmediate(()=>this.emit('message',Buffer.from(JSON.stringify({type:'response.done',response:{output:[{type:'message',content:[{type:'output_text',text:'Hello'}]}]}}))));}
 close(){this.emit('close');}}
const open=(args:any)=>openTextSession({...args,Socket:FakeWS});
const tools=async()=>({});
test('R4 a provider-closed text session is reopened, not reused',async()=>{
 FakeWS.all=[];closeLiveTextSessions();
 const first=await liveTextTurn({conversationId:'c1',apiKey:'k',instructions:'i',userText:'hi',tools,open});
 assert.equal(first.reply,'Hello');
 FakeWS.all[0].emit('close'); // OpenAI or the network ends the socket while the visitor is reading
 let error:any=null;try{await liveTextTurn({conversationId:'c1',apiKey:'k',instructions:'i',userText:'and prices?',tools,open});}catch(e){error=e;}
 console.log('second turn error:',error?.message,'sockets opened:',FakeWS.all.length);
 assert.equal(error,null);
});
test('R5 turns answered outside Live (instant reply, voice) never reach an open text session',async()=>{
 FakeWS.all=[];closeLiveTextSessions();
 await liveTextTurn({conversationId:'c2',apiKey:'k',instructions:'i',userText:'Do you do alterations?',tools,open});
 // An instant reply then answers "How much are alterations?" (stored in Message, never sent to Live).
 const history=[{role:'visitor',content:'Do you do alterations?'},{role:'agent',content:'Hello'},{role:'visitor',content:'How much are alterations?'},{role:'agent',content:'Alterations start from £80.'}];
 await liveTextTurn({conversationId:'c2',apiKey:'k',instructions:'i',history,userText:'Can I book that?',tools,open});
 const items=FakeWS.all[0].sent.filter((e:any)=>e.type==='conversation.item.create').map((e:any)=>e.item.content?.[0]?.text);
 console.log('items Live saw:',JSON.stringify(items));
 assert.ok(items.some((t:string)=>/£80/.test(t||'')));
});
import {liveTools,liveBd} from '../../server/shared/live-chat.ts';
const graph={nodes:[
 {id:'dress_start',purpose:'Find the dress style',intents:['service'],phrases:['wedding dress styles'],follow_up_concepts:['purchase.timeframe']},
 {id:'dress_date',purpose:'Ask the wedding date'},
 {id:'alter_start',purpose:'Explain alterations',intents:['pricing'],phrases:['alterations price']},
],edges:[{id:'e1',from:'dress_start',to:'dress_date',priority:1,on:'visitor_input'}],
 routes:[{id:'dress',label:'Dress',entry:'dress_start'},{id:'alter',label:'Alterations',entry:'alter_start'}]};
test('R6 a side question in Live keeps the journey it interrupts',async()=>{
 process.env.ENGAGE_CAPABILITIES=process.env.ENGAGE_CAPABILITIES||'conversation_web_v1';
 const workspace={id:'w',capabilities:['conversation_web_v1']};
 const engagement={version:3,meta:{conversation_web:graph},questions:[]};
 const conversation={id:'c',conversation_state:{schema:1,facts:{},questions:[],events:[],web:{version:3,route:'dress',node:'dress_date',stack:[]}}};
 const live=liveTools({service:{},workspace,conversation,engagement,calendarLive:false,search:async()=>[],channel:'text',visitor:()=>({id:'m',text:'How much are alterations?',at:1})});
 if(!live.graph){console.log('graph not enabled in this env; skipping');return;}
 await live.run('conversation_guidance',{visitor_message:'How much are alterations price?'});
 console.log('position after side question:',JSON.stringify(live.position));
 assert.ok((live.position.stack||[]).some((s:any)=>s.route==='dress'),'the dress journey should be suspended on the stack, not dropped');
});
test('R7 a callback form stays a callback form on the next turn',()=>{
 const conversation={id:'c',bd_state:'details_required',bd_handoff:'accepted',guided_request_type:'callback'};
 const live=liveTools({service:{},workspace:{id:'w'},conversation,engagement:null,calendarLive:false,search:async()=>[],channel:'text',visitor:()=>({id:'m',text:'my number is 07700 900123',at:1})});
 const bd=liveBd(live);console.log('bd next turn:',JSON.stringify(bd));
 assert.equal(bd.requestType,'callback');
});
test('R8 a booking button or time picker survives the next Live turn',()=>{
 for(const bd_state of ['link_offered','finding_time']){
  const live=liveTools({service:{},workspace:{id:'w'},conversation:{id:'c',bd_state,bd_handoff:'accepted'},engagement:null,calendarLive:true,search:async()=>[],channel:'text',visitor:()=>({id:'m',text:'Do I need to bring shoes?',at:1})});
  console.log(bd_state,'-> bd sent to widget:',JSON.stringify(liveBd(live)));
  assert.notEqual(liveBd(live),null);
 }
});
```

Observed output on `cb043be` (abridged):

```
not ok R1  block: ' IN THIS CONVERSATION:\n[object Object]'
not ok R2  'WHAT THIS VISITOR HAS ALREADY TOLD YOU' present with no facts
R3        dress name => contact.name; mum's name => contact.name; number of guests => contact.phone;
          partner name => contact.name; venue name => contact.name; bridesmaids number => contact.phone
not ok R4  second turn error: Live connection closed, sockets opened: 1
not ok R5  items Live saw: ["Do you do alterations?","Can I book that?"]
not ok R6  position after side question: {"version":3,"route":"alter","node":"alter_start","stack":[]}
not ok R7  bd next turn: {..."requestType":"appointment"...}
not ok R8  link_offered -> bd sent to widget: null
```

Existing suites `tests/server/*live*.test.ts`: 53 of 53 pass. The full `pnpm test`, `pnpm test:workflows` and `pnpm build` were not run for this report, because no product code was changed.
