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

## Enabling the pilot

Off everywhere by default. It needs `native_voice_v1` in `ENGAGE_CAPABILITIES` and in the workspace's `capabilities`. The Bridal demo keeps its existing provider switch. The test harness never uses native voice.

## Not yet verified on Dev (release gate)

- The live provider's event names and ordering match the matrix above, including `output_audio_buffer.stopped` after a complete reply.
- The exact adapter in `marin` sounds like the same speaker as the realtime voice. This needs a listening check.
- Barge-in stops exact clips within the Phase 1 p95 250 ms gate on real devices, using the provider's speech detection rather than the browser onset detector.
- The gap between a native question and an exact answer is acceptable to listeners.
- Behaviour with headsets, speakerphone and Bluetooth (P2-07).
