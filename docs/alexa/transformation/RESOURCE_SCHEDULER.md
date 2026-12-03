# Resources on a 16 GB i7 (5th gen)

Related: ADR-049. **No budget is accepted from file sizes.** The only measured figure so far: Qwen3.5-2B server peak
1.4 GB on the i3 (H).

## 1. Measure first (H1)

Per process (Electron, Next server, AI worker, voice worker, wake worker, llama-server, PostgreSQL): peak working
set, commit, CPU at 1 s; free RAM. Both PCs (`scripts/alexa-v2/rapport-materiel.cmd`). Ten profiles:
1 idle listening · 2 ASR only · 3 simple database question · 4 multi-clause · 5 book question · 6 Piper playback ·
7 ASR during playback · 8 book + arbiter · 9 full voice turn · 10 three-hour clinic script.

**Duplicate sessions audit:** in-process ONNX factories (`vecteur-production.ts`, `embeddings-local.ts`,
`rerank-secondaire-production.ts`) versus the AI worker.

## 2. Policy (set from the measurements)

- One LLM slot; never two LLMs resident.
- Lanes: P0 audio and wake › P1 current ASR › P2 interactive reads, e5, rerank, arbiter › P3 current TTS ›
  P4 persistence › P5 lexicon refresh, indexing › P6 benchmarks.
- TTS overlaps P2 only when P2 is database-bound (measured).
- Thread counts per engine chosen from profile 9's latency curve (2/3/4), not "cores − 1" by rule. Today e5 and
  mmarco hard-code 2 threads outside `server/ops/budget-fils.ts`.
- P5/P6 pause while a turn runs. Cancel propagates to lane work (e5 calls must become abortable).
- RAM guard: below a measured floor the LLM is not loaded; deterministic paths answer and the doctor is told once.

## 3. Degradation

CPU saturated → the turn continues, progress phrase every 20 s. Database slow → statement timeout, one retry,
FAILED. Model missing or crashed → reduced mode, visible and spoken once.
