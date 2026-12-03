# Observability and diagnostics (privacy-safe)

## 1. Today (S)

`turn-trace.ts` (closed codes, persisted with the turn), `serveur-perf.jsonl`, `voix.log`, harness-only `ALEXA_TRACE`
and `ALEXA_DIAG` (never enabled in a cabinet).

## 2. Stage record

`clientTurnId`, stage, start, end, duration, CPU/RAM sample, model id and hash, config hash, attempt, outcome code,
verification result. **Never** names, transcripts, drugs, values or SQL parameters.

Stages: audio · asr · asr_pass2 · entity · dialogue · intent · time · capability · db · rag · rerank · evidence ·
compose · tts · ipc · sse · queue.

## 3. Diagnostic report

`scripts/alexa-v2/diagnostic-tour.mjs <clientTurnId>` (new, H6): prints the chain and names the first failing or
slowest stage, including resource starvation.

## 4. Privacy test

Grep every log produced by the chaos and workflow suites for any name or drug of the test roster: must be empty
(gate S7). Filter `postgres(ql)?://\S+` before printing any backend log.
