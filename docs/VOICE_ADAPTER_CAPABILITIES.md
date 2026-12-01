# Voice adapter capability matrix (P2-01)

Phase 2 addendum P2-01 makes native continuous voice the lead candidate, with the Phase 1 exact-wording adapter kept as the fallback. This page records what each adapter is relied on for, what has been checked in code and what still needs checking against the live provider on Dev. Nothing marked "not yet verified" may be claimed as working.

## Adapters

| | Native continuous (GPT-Realtime-2) | Exact-wording adapter (CH05) |
|---|---|---|
| Transport | WebRTC call, server control socket | Application TTS clips over the status channel |
| Listens during playback and retrieval | Yes: server VAD with `interrupt_response` | Yes: browser speech onset plus echo guard |
| Says exact supplied words | No guarantee. Its transcript arrives while the audio is already playing | Yes: the clip is synthesised from the validated text |
| Used for | Clarifying questions, request-form questions, handoff offers | Approved answers, anything with a figure, currency, percentage, address, web or email detail, booking review and confirmation, missing-evidence and out-of-scope replies, the business opening, and every native failure |
| Cancellation | `response.cancel` and `output_audio_buffer.clear` | Generation bump drops queued and in-flight clips |
| Heard-state | `output_audio_buffer.stopped` is heard; `cleared` is interrupted; a failed `response.done` is unplayed | Browser receipts |
| Tools and actions | None configured; any tool call event is dropped and counted (`blocked_tool_calls`) | None |
| Voice | Workspace realtime voice | Same voice through `gpt-4o-mini-tts`, so one conversation keeps one voice |

## Decision rule

`server/shared/native-voice.ts` decides per reply. A reply goes to the native model only when its status is clarification, handoff, handoff declined or request form, it is not grounded in approved Knowledge, it carries no figure or contact detail and it is not a booking review or result. Everything else uses the exact adapter. One renderer owns each reply: the coordinator silences the other before the owner starts, and the browser mutes the native track while an exact clip plays. If the native reply fails, the same words go to the exact adapter and the conversation state is untouched.

A conversational reply whose every segment is already pre-recorded in the exact adapter's voice also goes to the exact adapter (decision reason `cached`): it plays at once, in the same voice, with no provider call. This only ever moves a reply from native to exact. The checks above run first, so a claim never goes native whatever the cache holds.

## Pre-recorded approved wording (recommendation 1)

`server/shared/speech-cache.ts` wraps the exact adapter's speech function. Each segment (as split by `speech-segments.ts`) is keyed by a SHA-256 of the workspace id, provider, model, voice and exact words, and stored as `STORAGE_PATH/speech-cache/<workspaceId>/<key>.mp3`.

- **Hit:** the recorded audio is returned and the provider is not called, so no speech usage is recorded for it.
- **Miss:** the provider is called as before. The audio is stored only if the segment is in the workspace's approved set; anything else, including booking read-backs, contact details and generated answers, is never stored. A segment containing an email address is never stored even if it is approved.
- **Approved set:** the assistant greeting and continuation prompt, request-form questions for the configured fields (consent, field, correction, preference, availability, confirm, submitting and cancelled wording only; never review, time slots or receipts), clarification and handoff phrases, CH07 progress phrases, valid Conversation Web response variants from the published version, published enquiry questions, and price-fact wording from approved knowledge. Collected by `approvedSpeech`.
- **Prewarm:** `server/shared/speech-prewarm.ts` records missing entries at a concurrency of 3, up to 300 segments per workspace, and deletes recordings no longer in the approved set, so changed or withdrawn wording is removed. It writes a manifest of approved hashes (no text) that live sessions use to decide what they may store. It runs in the background after an enquiry setup publication (publish, rollback or settings save) and after a Conversation Web publish, withdraw or restore. It waits for the publishing request to commit, never blocks it, and logs failures without content. `scripts/prewarm-speech.ts [workspaceId]` runs it on Dev. Prewarm synthesis is recorded as ordinary measured `speech` usage.
- **Voices:** the same voice live voice uses: the workspace realtime voice through `gpt-4o-mini-tts` with the same instructions for native sessions, the ElevenLabs voice for ElevenLabs workspaces, and the settings voice otherwise. A voice, model or instruction change gives new keys; the next prewarm removes the old audio.
- **Telemetry:** the voice session's usage record gains `speech_cache_hits` and `speech_cache_misses` on close. Counts only; no text.
- **Privacy and erasure:** the cache holds no personal data by construction (approved business or platform wording only, filenames are one-way hashes, the manifest holds hashes). A tenant purge removes `speech-cache/<workspaceId>` before the tenant's records are deleted.
- **Refresh triggers:** publishing the enquiry setup or Conversation Web, and approving, withdrawing, archiving, restoring or deleting knowledge (singly or in bulk), each schedule a background prewarm; the Dev script does the same on demand. A stale recording can only play for identical words that the live checks have just approved, because keys are exact-text hashes.

## One voice from start to finish (native_claims_v1)

Without this capability, claims use the exact adapter, so the visitor hears a second engine whenever a price or fact is said. With it, the exact adapter's speech function is wrapped by `server/shared/native-claims.ts` and each sentence is rendered by the live model itself, in the session's realtime voice, then checked before it is played:

1. The live model reads the sentence in an out-of-band response (`conversation: 'none'`, no tools, its own WebSocket, one sentence at a time).
2. Its own transcript must match the approved sentence word for word after normalising spoken forms (for example "£18,000" and "eighteen thousand pounds"; "9:30am" and "nine thirty a.m."). Only "the", "of", "a", "an" and "and" may differ. Every figure, currency, time and content word must agree, in order.
3. In the default `audio` mode the rendered audio is also transcribed independently (`gpt-4o-mini-transcribe`, no prompt) and that must match too. `transcript` mode skips this step; it is faster but weaker and must not be used until Dev shows the two always agree.
4. The audio must not run longer than about 0.6 seconds a word plus 2 seconds, so nothing extra can be hidden in it.

A failed check, an error, a timeout (8 seconds live), an email or web address, or a sentence over 600 characters uses the exact adapter for that sentence. An interruption aborts the render; it is not turned into a fallback. Prewarm records approved wording the same way, always in `audio` mode, and stores only checked recordings (as WAV, under their own voice key). An exact-adapter fallback is never stored under the native voice.

Usage records gain `native_claims_validated`, `native_claims_mismatches`, `native_claims_errors`, `native_claims_fallbacks` and `native_claims_exact`. Counts only.

Needs `native_voice_v1` and `native_claims_v1` in `ENGAGE_CAPABILITIES` and in the workspace's `capabilities`. `NATIVE_CLAIMS_VERIFY` (or `workspace.native_claims_verify`) selects `audio` (default) or `transcript`.

Cost: live-model audio and the independent check cost more per sentence than `gpt-4o-mini-tts`. Pre-recording approved wording keeps the live share small.

## Enabling the pilot

Off everywhere by default. It needs `native_voice_v1` in `ENGAGE_CAPABILITIES` and in the workspace's `capabilities`. The Bridal demo keeps its existing provider switch. The test harness never uses native voice.

## Not yet verified on Dev (release gate)

- The live provider's event names and ordering match the matrix above, including `output_audio_buffer.stopped` after a complete reply.
- The exact adapter in `marin` sounds like the same speaker as the realtime voice. This needs a listening check.
- Barge-in stops exact clips within the Phase 1 p95 250 ms gate on real devices, using the provider's speech detection rather than the browser onset detector.
- The gap between a native question and an exact answer is acceptable to listeners.
- Behaviour with headsets, speakerphone and Bluetooth (P2-07).
- Pre-recorded audio for approved wording sounds identical to live synthesis in each provider (a listening check), and the measured onset saving on Dev.
- native_claims_v1: the out-of-band response, output audio format and event names on the live provider; the fallback rate in `audio` mode on real approved wording; the added time to first audio for an uncached claim; and whether the model's own transcript ever disagrees with its audio (the evidence needed before `transcript` mode is considered).

## Pre-recorded cached answers (fast first words)

The prewarm also records the spoken wording of a workspace's 20 most-asked cached voice answers (`server/shared/answer-cache.ts`), ranked by how often visitors asked them within retention. Each is recorded exactly as the early release speaks it (`plainConversationText`, or the quotation unchanged), so a cache hit is released and played from the recording with no answer-model or speech-provider call. These answers are already checked against approved knowledge before they are cached, and only answers whose evidence fingerprint matches the current approved knowledge and published setup are recorded. A newly cached voice answer schedules a refresh at most once every 10 minutes per workspace, and only for workspaces with voice switched on; a publication or knowledge change clears the answer cache first, so withdrawn answers drop out of the approved set and their audio is removed by the next prewarm.
