# Detent Engage voice setup and verification

Built on 21 October 2026. Voice uses Whisper (whisper-1) for transcription and gpt-4o-mini-tts for spoken output. Both run through authenticated Base44 backend functions. No OpenAI key is sent to the browser.

## Activate later

1. In the Base44 Dashboard, open Secrets and add OPENAI_API_KEY with an OpenAI project key that can access Audio APIs and has billing/usage limits configured. Do not paste the key into chat, frontend code or customer settings.
2. In the customer workspace, open Agent, enable voice conversations, choose a voice and save. The fictional Detent Demo Studio workspace has voice enabled already and is staff-only.
3. Reload Test agent or open the assistant in its own tab. Until the server key exists, the widget displays Voice awaiting setup. It never falls back to a different provider.
4. Start voice and allow the browser microphone prompt. Audio and the resulting spoken answers are processed by OpenAI. This app stores the text conversation and voice usage metadata, not raw recordings.
5. Speak a short question and pause. You can choose Send now to finish a turn. Interrupt stops the spoken answer and returns to listening. End voice releases the microphone and audio context. Hiding the page, closing the updated embed or leaving the widget also stops voice.
6. For an existing external installation, replace the old embed code with the current code from Embed. It adds microphone/autoplay permission and tells the widget to stop recording when the panel is closed. The host site's Permissions-Policy must also allow microphone use by the app origin.

## Behaviour and boundaries

- This is a hands-free, turn-based STT -> grounded answer -> TTS flow, not a full-duplex Realtime speech-to-speech session.
- A turn ends after approximately 900 ms of silence, with a 25-second browser recording cap and a 30-second server cap. Sessions stop after five minutes.
- Transcripts use the normal chat endpoint. Follow-ups use recent authenticated server conversation history to resolve references. Caller-provided history is not trusted.
- Spoken business facts remain checked excerpts from approved customer sources. The same fallback applies if sources do not support the question. Generic greetings/thanks use fixed conversational responses.
- TTS accepts a stored agent message ID and matching conversation secret. It cannot speak arbitrary caller text or another tenant's reply.
- Voice is opt-in per workspace. Staff-only mode requires the workspace owner, platform admin or an explicit staff email on each request.
- Voice usage checks allow at most 20 operations per minute and 200 per UTC day per workspace; a normal turn uses transcription and speech operations. These are best-effort record-based checks, not atomic abuse-gateway counters.
- Expect processing gaps between turns. Real latency, accents, recognition accuracy, audio quality, background noise, echo handling, Safari/mobile behaviour and firm browser policies require live testing.
- No real OpenAI or microphone end-to-end test was run because the key is intentionally being added later.

## Verification

Automated checks cover canonical WAV encoding/resampling, format/duration rejection, missing-key behaviour, staff/tenant/session access, server-only reply selection, provider failure handling, usage limits, automatic pause detection and microphone/context release. They use synthetic audio and mocked provider/hardware responses.

After adding the key, test an approved question, a follow-up such as “How much does it cost?”, an unsupported question, an attempted prompt override, interruption, End voice, widget close and permission denial. Verify that transcript/source citations match what was spoken. Use fictional material until the firm's data-processing and internal-access requirements are approved.

## Models

Requested transcription default: whisper-1. Optional server secret OPENAI_TRANSCRIPTION_MODEL can be set to gpt-transcribe for a separately tested migration. No frontend override is accepted. OpenAI's current documentation states that Whisper will shut down on 26 February 2027; plan migration before then.

Speech: gpt-4o-mini-tts, default voice coral; selectable coral/marin/cedar/alloy/sage. The interface clearly identifies the voice as AI-generated.

Official references:
- https://developers.openai.com/api/docs/guides/speech-to-text
- https://developers.openai.com/api/docs/guides/text-to-speech

## Central OpenAI integration and tenant assignments
Super admins: Command centre → OpenAI integration. Configure OPENAI_API_KEY in Base44 Dashboard → Secrets, then refresh status and test connection. The key is never returned to the frontend. The connection check lists available models and does not generate audio.
Customers → customer workspace → AI & voice assigns answer provider/model, transcription model, speech model and a compatible voice. Only platform admins may update these fields. Customer Agent settings display the voice status without editing it. Existing tenants retain Base44 answers until explicitly switched to OpenAI. OpenAI answer requests use Responses structured evidence output, store:false, no tools, and the same exact-source quote validation. Voice uses server-side tenant settings, never caller-supplied model names. Key/model billing and microphone/browser playback still require live verification.
