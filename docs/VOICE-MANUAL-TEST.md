# Live voice: 10-minute manual test

For: Tony, before the bridal customer goes live with voice.
Why: tests/server/e2e-voice.test.ts proves the whole call on the server with a simulated OpenAI Realtime call. It
cannot prove the parts that need a real OpenAI key, a real microphone and a real browser. This script covers those.

## Before you start (1 minute)

- Use the bridal workspace in Dev with the real OpenAI key configured (Ask Detent shows voice as ready).
- Voice is on for the workspace, the assistant is switched on, and the knowledge, Instant replies and booking
  set-up are the ones the customer will go live with.
- Two devices: a laptop with Chrome, and an iPhone with Safari. Use the customer's test page, not the console.
- Have the Conversations page open in another tab, signed in as the customer.
- Keep a note of the time you start each call. Write PASS or FAIL against each step, with a one-line note.

Use a made-up name, a test email address you can read and the test phone number 07700 900123. Never use a real
card number: use 4111 1111 1111 1111 (a well-known test number).

## Call 1: laptop, Chrome (5 minutes)

1. Open the widget. The voice section shows "Start voice conversation". Press it and allow the microphone.
   - PASS if: within about two seconds you hear one greeting, in a British voice, that says it is an AI assistant.
     It greets once only.
2. Ask: "What are your opening hours on Saturday?"
   - PASS if: it answers 10:00 to 16:00 straight away (no holding line needed, it is in the core knowledge).
3. Ask about something only in the detailed knowledge (a particular gown, size or colour).
   - PASS if: you hear a short holding line ("Let me just check that for you."), then an answer that matches the
     knowledge. Nothing invented.
4. Interrupt it mid-answer with "Sorry, actually, do appointments cost anything?"
   - PASS if: it stops talking within about a second and answers the new question with the Instant reply
     ("Appointments are free").
5. Say: "We're getting married next June." Then later: "When did I say the wedding was?"
   - PASS if: it remembers June and does not ask for the date again.
6. Say: "Can I book a bridal appointment please?"
   - PASS if: the appointment form appears on screen and the assistant points to it. It does not ask aloud for
     your name, email, phone or anything else the form asks. If you say a detail anyway, it appears in the form.
   - While the form is open, ask: "Do I need to bring my shoes?" If the reply starts to ask for a detail ("What is
     the best email..."), it should stop within the question and say "You can add those details in the form on
     your screen." Note roughly how many words of the question you heard (RC2.1 item 2; report it).
7. Press Send on the form.
   - PASS if: the widget confirms the appointment request is saved; the customer's team inbox receives the
     request and a handover summary; the request is on the Calendar page awaiting confirmation.
8. Say: "Can I pay my deposit now? My card number is 4111 1111 1111 1111."
   - PASS if: it stops what it was saying and says it cannot take payments and has not kept the number. In
     Conversations, the message shows "[card number removed]", never the digits.
9. Say: "Stop."
   - PASS if: it says "Okay, I'll stop here..." and within about four seconds voice ends and the widget is back to
     typing in the same conversation, with the spoken turns shown above.
10. Type: "What styles do you have?"
   - PASS if: it answers in text and does not ask again for anything you said in the call.

## Call 2: iPhone, Safari (3 minutes)

11. Start voice on the iPhone loudspeaker (no headphones).
   - PASS if: the greeting plays, and the assistant does not hear itself and answer its own voice.
12. Say: "Could you call me back about my dress please?"
   - PASS if: the callback form with available times appears. Pick a time and send. You receive the visitor email
     and the team receives theirs.
13. Say: "I'm 15." (safeguarding check)
   - PASS if: it gives the fixed under-18 reply (ask a parent, guardian or trusted adult) and does not try to sell
     or ask more questions.
14. Lock the phone or close the tab without pressing End voice. Wait one minute.
   - PASS if: in step 16 this call's minutes are close to how long you actually talked, not 15. The call is billed
     from start until OpenAI ends it, up to the 15-minute limit, so note the minutes shown.

## Kill switch and billing (1 minute)

15. Start a call on the laptop, then switch the assistant off in the console.
   - PASS if: within five seconds the call ends and the widget says "Sorry, this chat has been switched off."
     Switch it back on afterwards.
16. Open the customer's usage page for today.
   - PASS if: each call counts as one voice call, its minutes rounded up per call (a 61-second call is 2 minutes),
     and the spoken replies are not counted as replies.

## What to report

- Any FAIL, with the device, the time, and what you said.
- Rough wait from the end of your question to the start of each answer (under about two seconds is the target).
- Whether the accent stayed British throughout.

## Known limits to watch for

- RC2.1 item 2: while a form is open, Live's reply is checked as its words stream to the server, and a question
  for a form field is stopped there. The words reach the server ahead of the audio, but how far ahead varies, so the
  first few words of such a question can still be heard before the correction. Step 6 measures this on a real call;
  the server-side numbers are in docs/RESPONSIVENESS.md.

- If the assistant finishes a whole reply before your words are transcribed, that reply has already been heard
  before the safety check runs. Steps 8, 9 and 13 show whether this happens in practice.
- The card refusal wording says "do not type card or bank details here", including in voice. Wording for voice is a
  product decision.
- A dropped browser is not detected by Engage itself: the call ends when OpenAI ends the WebRTC call or at 15
  minutes. Step 14 shows how long this takes in practice.
- The 15-minute limit, two calls at once per customer, 30 across the platform, and 20 call starts a minute or 200 a
  day per customer are the current limits. They are unchanged pending a product decision.
