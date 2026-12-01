# ElevenLabs voice trial in Engage Dev

ElevenLabs is a speech provider for both microphone input and spoken replies. Engage owns approved knowledge, qualification, reviewed details and calendar writes. In natural mode, captured caller audio is transcribed through ElevenLabs Speech to Text; only application-generated commentary is sent to ElevenLabs Text to Speech. Engage's configured answer provider continues to process business questions and actions. The implementation does not deploy or run an ElevenLabs-hosted agent.

## Connect a trial account

1. Install the tested Dev package with the Administrator voice installer. No SQL schema change is included. Require `elevenlabs-voice-v1` in readiness before publishing the corresponding frontend.
2. A Detent super admin opens Platform → ElevenLabs, or Connections → ElevenLabs.
3. The account owner signs in to ElevenLabs and creates their own API key. Account registration, trial activation, provider terms and creating the credential are user actions. Never put a key in chat, a knowledge source or Git. Engage provides no public trial credential and purchases no subscription or credits.
4. The owner enters the key in the password-style field and saves. The service encrypts it using the existing server encryption key in private application data. Model, voice, transcription and speech requests use it server-side. Replacement applies to later requests and survives deployment.
5. Test connection lists supported TTS models and built-in account voices. Private voices are excluded from customer choices. Listing access does not prove Speech to Text permission or speech quota; a real transcription request verifies STT access.
6. Select a British voice and model, then Preview ElevenLabs. Preview OpenAI (Coral) reads the same fixed phrase using OpenAI standard speech. Previews consume account allowance; Stop preview prevents late pending playback. Trial entitlement and charges are determined by the provider account.
7. For a real comparison, record a demo customer's current Voice & region settings. Temporarily choose ElevenLabs, the tested speech model and British voice, save and start a new session. Repeat the same questions, interruption, contact correction and booking checks. Restore the previous provider after the comparison unless the owner chooses to retain ElevenLabs.

The supplied marketplace listing starts unpublished. Publishing its discovery card does not enable voice or switch any tenant. Customers can choose the connected provider in their own Voice & region settings; they never administer the shared key.

## Data and usage

Speech text is sent to ElevenLabs. Its account retention/data-processing settings apply; zero retention is not promised for a trial. Engage's conversation policy remains 30 days normal history and 90 days maximum encrypted archive from last activity. Audio clips exist only in bounded active-session memory/browser playback and are discarded on interruption/closure. The application does not create voice clones.

AgentUsage records completed ElevenLabs speech and transcription requests separately; completed speech records include submitted text-character counts. These are measured application inputs, not provider-billed credits, prices or tokens. The configured answer-model usage retains its existing records. Failed/lost provider calls are not inferred as free, and no provider invoice is reconstructed from these figures.

## Implementation and verification

The existing authenticated voice lease and workspace/conversation checks protect clip delivery and transcription turns. Browser callers cannot submit arbitrary TTS text through the natural-voice path. Commentary parts form one application answer, the selected voice reads exact contacts and conditions, and a correction invalidates queued/in-flight audio. When ElevenLabs is selected, microphone audio is sent only to ElevenLabs for transcription; the OpenAI Live audio session is not opened. The application still requires an unchanged reviewed confirmation before booking. Provider errors retain the conversation and explain how to retry rather than silently changing provider.

Local automated tests cover key encryption/rotation and role checks, private-voice exclusion, model/voice validation, server-side audio transcription, bounded audio, Dev-only access, interrupted output, browser playback, microphone capture without WebRTC, and imported Intent-key reuse. Actual key speech-to-text permission, account quota, British voice quality, startup, interruption latency and complete real spoken booking must be tested against the connected trial account after deployment. Do not describe staged code or simulated provider tests as an active connection.

Official references: [stream speech](https://elevenlabs.io/docs/api-reference/text-to-speech/stream), [speech to text](https://elevenlabs.io/docs/api-reference/speech-to-text/convert), [list voices](https://elevenlabs.io/docs/api-reference/voices/search).
