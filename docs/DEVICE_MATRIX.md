# Real-device resilience (P2-07)

## What the code guarantees (tested here)

| Situation | Behaviour | Evidence |
|---|---|---|
| Voice to text while an answer is being looked up, a typed correction, back to voice | The earlier voice result is refused (409, superseded) and never delivered; the correction stands; the answered question is not asked again; one reply per turn | `device-resilience.test.ts` acceptance |
| Connection lost before the booking reached the provider | Attempt recorded as uncertain; the outcome is not claimed; a retry from text sends exactly one booking, reconciling the earlier attempt | `voice-form-workflow.test.ts` P2-07 before |
| Connection lost after the provider accepted the booking | Same: one booking, reconciled, nothing asked again | `voice-form-workflow.test.ts` P2-07 after |
| Reconnecting on any device | Resume reports each action's latest status (`succeeded`, `failed`, `uncertain`) and tells the visitor about an uncertain one | `device-resilience.test.ts` |
| Process stopped mid-action | A `running` attempt is uncertain and reconciled on retry | P2-07 tests, CH14 AT57 test |
| Page backgrounded | Playback receipts are sent when hidden; status is fetched as soon as visible | client code; device check required |
| Browser missing a required feature | Named in the error (microphone access, audio playback, WebRTC); no server call or microphone prompt | `device-resilience.test.ts` |
| Optional feature missing (echo cancellation, noise suppression, gain control, output selection, media session, page visibility) | Reported per session as `device_unsupported` on the tenant's usage record, booleans only, no labels | client and runtime code |
| Concurrent sessions | Per-customer and platform voice limits with atomic reservation | CH12 AT64 test |
| Tenant scope and retention of diagnostics | Usage records, turn traces and delivery records are workspace-scoped and follow conversation retention and tenant erasure | CH12, CH14 |

## Real-device matrix (release gate)

Every cell needs a recorded run on Dev: start, answer, interruption, voice/text switch, network loss before and after booking, backgrounding for 30 seconds, and return. "Not yet tested" is the true status of every cell today.

| Browser and device | Built-in mic and speaker | Wired headset | Bluetooth headset | Speakerphone |
|---|---|---|---|---|
| Chrome, Windows | Not yet tested | Not yet tested | Not yet tested | n/a |
| Edge, Windows | Not yet tested | Not yet tested | Not yet tested | n/a |
| Safari, macOS | Not yet tested | Not yet tested | Not yet tested | n/a |
| Firefox, desktop | Not yet tested | Not yet tested | Not yet tested | n/a |
| Safari, iPhone | Not yet tested | Not yet tested | Not yet tested | Not yet tested |
| Chrome, Android | Not yet tested | Not yet tested | Not yet tested | Not yet tested |

Network conditions to repeat on one mobile and one desktop profile: 300 ms jitter, 2% packet loss, a 10-second outage, and a switch between Wi-Fi and mobile data. Record unsupported features per row from `device_unsupported` rather than averaging them away.
