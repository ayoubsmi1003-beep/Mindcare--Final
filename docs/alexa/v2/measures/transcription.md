# "The microphone works but nothing is transcribed" (T0.7, 2026-11-30)

## Cause reproduced

**In the installed app, voice preparation is cut off after 120 seconds.** All traffic goes through the HTTPS proxy
(`electron/main/proxy-cabinet.ts`). It gives the transcription and speech routes 660 s, but the route that **loads**
the voices (`/api/jarvis/jarvis-voice-session`) is not in that list and gets 120 s. The microphone opens only after
that route succeeds (`src/services/alexa-local.ts`). So when loading takes longer, the proxy answers 503, the
microphone never opens and nothing is transcribed.

- Reproduced on the real proxy: `MINDCARE_TESTS_LENTS=1 pnpm vitest run tests/unit/electron-cabinet-proxy.test.ts`
  (« laisse à la préparation vocale à froid le temps de finir », marked expected-to-fail): cut at 120.07 s.
- Loading takes 37–47 s here when Windows already has the files in memory; `src/server/voice/runtime.ts` records that
  the first load on a cold PC exceeded two minutes.

**Not confirmed on the owner's PC:** the protected server log was not readable and no log zip was provided. This is a
real defect that produces the reported symptom; it is not proven to be the one the owner met.

## Tested in a browser, on the packaged server and real engines

`node --env-file=.env node_modules/playwright/cli.js test -c tests/e2e/alexa-v2/playwright.config.ts`
(fake microphone, synthetic French sentence; this path has no proxy).

| Level | Words transcribed | Live words after | Final text after speech |
|---|---|---|---|
| -12, -24, -36, -42, -48 dBFS | 7 of 7 each time | 1.7–4.9 s | 13.9–14.5 s |

## The six hypotheses

| | Hypothesis | Result |
|---|---|---|
| H1 | Whisper's silence/confidence gates drop real audio | Not reproduced with clean synthetic speech. Room noise not tested. |
| H2 | Transcription times out or the engine crashes | Not reproduced (14 s per sentence, limit 120 s; `voix.log` all ok). |
| H3 | Preparation never finishes and the microphone waits for it | **Reproduced** for the installed app (above). |
| H4 | The fixed volume threshold never triggers on a quiet microphone | Not testable: the browser boosts the fake input automatically. Open. |
| H5 | Resampling produces silence | Not reproduced (correct word count). |
| H6 | The desktop window refuses the microphone | Not tested (needs the real app). `electron/main` sets no permission refusal. |

## Also seen

- On the first click, 45 s passed before the microphone opened. Words said in that time are lost, with nothing on
  screen but « préparation ».
- The final text appears about 14 s after the sentence ends on this PC: easy to read as "no transcription".
- A silent or unclear result is dropped without telling the doctor (`alexa-local.ts`, code `regle-metier`).

## Fix (T0.8, done 2026-11-30)

1. The proxy gives voice preparation 660 s like the other voice routes (`delaiAmontProxy`); the browser now waits
   400 s, above the server's 360 s loading limit. A 125 s preparation goes through (slow test, passing).
2. Speech that gives no text now shows « Je n’ai pas compris, pouvez-vous répéter ? » and says it once per run of
   failures, so a cough cannot make her repeat it endlessly.
3. Browser test on the rebuilt packaged server: 12 of 12 (3 rounds × 3 levels + the not-understood case, whose engine
   reply is simulated).

**Not verified:** a real microphone, the desktop application, and a truly cold PC. Loading before the first click is
T2.5; faster transcription is T6.
