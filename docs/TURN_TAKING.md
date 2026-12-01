# Semantic turn-taking (P2-03)

Rules live in `server/shared/turn-taking.ts`; the browser half is `src/lib/turnTaking.js`, kept in agreement by a test.

## Everywhere (text, request form and every voice provider)

- **Requests to wait.** "Give me a moment", "one sec", "hold on a second", "let me think", "bear with me" and similar. In chat and voice the assistant replies once ("Of course, take your time…"), makes no model call, asks no question, and keeps the outstanding question pending. In a request form it holds before sending anything.
- **Non-committal sounds never approve.** "Mm-hm", "uh huh" or "mhm" at review, confirmation, consent or time choice asks for a clear yes or no. Nothing is submitted.
- **Corrections in one breath.** "Thursday… actually Friday", "07700 900123, sorry, 07700 900124" and the same for emails keep only the replacement, and only when both sides are the same kind of value (a day or time, an email, a phone number). "Actually, Thursday suits me" and "a garden office, actually a studio" are left untouched.
- **Spelled details.** Letter names ("jay oh are dee ay en"), plain letters and "j for juliet" are joined into one value. Runs shorter than three letters are left as words, so "see you at three" stays a sentence.

## Native voice pilot only (`native_voice_v1`)

- **Listening settings per device.** The browser reports mobile or desktop, and a headset if the device labels show one. Desktop, mobile and headset use the provider's semantic voice detection; a phone on its loudspeaker uses a higher-threshold detector that rejects room noise and echo. While an email or phone number is being collected the detector becomes more patient, and returns to normal afterwards.
- **Backchannels while the assistant speaks** are not turns: they do not interrupt work in progress or reach the conversation.
- **Unfinished spelling** for an email or phone field waits up to 2.5 seconds for the rest, then is sent as one answer. An ordinary sentence in that field is answered at once.
- **Barge-in.** Visitor speech lowers exact-wording playback straight away. Speech still going 350 ms later, or a transcript that is not a backchannel, stops it; a backchannel restores the volume. The decision time is recorded per session (`barge_in_detection_ms`) separately from the stop. Native audio is cut by the provider's own detector.

The Bridal demo keeps its existing listening settings and immediate interruption.

## Not verified here (release gates)

- That the live provider accepts these `semantic_vad` and `server_vad` settings and the mid-call `session.update`, on each device profile.
- The Phase 1 gate of a 250 ms p95 stop, measured from detection on real devices. The 350 ms confirmation window is the trade-off between ignoring "mm-hm" and reacting quickly; it should be tuned from recordings.
- Premature replies and excessive waiting with real speech, including accents and pauses between spelled letters.
- Headset detection from device labels, which some browsers hide.
