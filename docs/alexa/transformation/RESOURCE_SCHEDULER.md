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

### Measured so far (2026-12-05, dev PC, `scripts/alexa-v2/profil-ressources.mjs`, results in `.eval-out/ressources.jsonl`)
Dev PC: 4 logical cores, **7.9 GB RAM** (not the clinic's 16 GB). Profile « eval run » = packaged server + Qwen3-4B
llama-server + PostgreSQL in Docker, during t8:

| Process | Peak working set | Mean CPU (of 4 cores) |
|---|---|---|
| llama-server (Qwen3-4B Q4, resident even between turns) | 2 700 MB | 19 % |
| electron (packaged Next server, `ELECTRON_RUN_AS_NODE`) | 393 MB | — (restarted per run) |
| vmmem (Docker / PostgreSQL) | 619 MB | 0 % |
| com.docker.backend | 148 MB | 1 % |
| free physical RAM, minimum | **317 MB** | committed 17.4 of 23.7 GB |

Effect: the same model turns took 3–14× longer in t8 than in t6 (pat-sexe-inconnu-3: 1 328 s vs 394 s); deterministic
turns are unaffected (d8 median 1.0 s). The arbiter is starved by paging on an 8 GB PC.

**Audit result: no duplicate ONNX session in production.** e5 runs once, in the AI worker (`vecteurRequeteSecondaireProduction`
→ `ai-worker/client`), shared by the v2 router and book search. bge-m3 (`vecteur-production.ts`) is never loaded: the
secondary e5 recipe replaces it and the model is not shipped. mmarco (`rerank-secondaire-production.ts`) loads in the Next
process only with `KNOWLEDGE_RERANK=mmarco` (off; E3 not adopted). The voice worker owns its own ONNX sessions.
**Main lever found:** the 2.7 GB llama-server stays resident although the arbiter runs on a minority of turns.

Still to measure: profiles 1, 2, 6, 7, 9, 10 need the voice worker running (the app, not the eval harness); and the
clinic PC (owner runs `rapport-materiel.cmd`).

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
