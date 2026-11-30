# Current Alexa (v1): time per stage (T0.9, 2026-11-30)

Packaged server with the T0.8 fix, below-normal priority (as installed), clone database, i3-4150 / 8 GB.
20 **load** questions (not the evaluation campaign), each typed, then spoken by a synthetic voice, transcribed,
answered, and the first sentence of the answer read aloud. One run.
Command: `node --env-file=.env scripts/alexa-v2/mesure-latence.mjs --label v1`.

| Stage | n | P50 | P95 | Max |
|---|---:|---:|---:|---:|
| typed: first sentence | 20 | 0.6 s | 86.2 s | 104.3 s |
| typed: complete answer | 20 | 0.7 s | 86.2 s | 104.3 s |
| spoken: transcription | 20 | 8.3 s | 9.6 s | 9.7 s |
| spoken: turn | 20 | 0.9 s | 122.1 s | 226.4 s |
| spoken: first answer sound | 20 | 5.1 s | 12.5 s | 34.5 s |
| spoken: end to end (end of speech to first sound) | 20 | **18.3 s** | **136.9 s** | **243.2 s** |

Voice preparation on a fresh server: 22.6 s. The browser's end-of-speech wait (0.7 s) is not included.

## What the numbers show

- **Two speeds.** Rule-matched questions answer in under 1.5 s. The rest go to the 1B model and take 35–226 s.
- **One misheard word changes the speed.** « Que peux-tu faire ? » heard as « Que veux-tu faire ? » took 226 s spoken
  and 0.1 s typed. « Qui n'est pas venu » heard as « venue » took 122 s against 0.2 s.
- **Even the fast path is slow when spoken:** about 8 s to transcribe plus 5 s before the first sound.
- **Nothing is spoken until the whole answer exists** (first sentence time equals complete answer time).

## Failures seen (not scored here; T1.7 scores the campaign)

- « Merci, c'est tout. » answered with passages from the books, after 86 s.
- « Quels patients n'ont pas de numéro de téléphone ? » answered with book passages, after 38 s.
- « Combien de nouveaux patients ce trimestre ? » gave up after 104 s (« la limite du tour a été atteinte »).
- « Comment ajouter un document dans l'application ? » gave up after 73 s.
- « lithium » was transcribed as « Henley Siamfra ».

## Limits

One run on the development PC with a synthetic voice. The doctor's PC is expected to be faster; not measured.
Approved targets on that PC (×2 on this i3): first spoken word 3 s for simple questions, 7 s for complex ones.
