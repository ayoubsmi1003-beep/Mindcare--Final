# Alexa transformation — root-cause audit

Date 2026-12-03. Code base: `e4876088`. Companion evidence, not repeated here:
[AUDIT-ROOT-CAUSES.md](../v2/AUDIT-ROOT-CAUSES.md) (Pareto, taxonomy), [DIAGNOSIS.md](../v2/DIAGNOSIS.md),
[baseline-v1.md](../v2/reports/baseline-v1.md), `../v2/measures/*.md`.

**Evidence tags.** S = read in source · R = observed by a runtime call · H = historical measurement · I = inference · Y = hypothesis · P = proposal · O = owner decision.

## 1. Verdict

Alexa answers 28–30 % of the machine-scored dev turns. Three days of rework moved failures between stages
without shrinking them. The bottleneck is not wording or model size: in the latest complete run (r7), **74 % of
single-turn failures fail for every wording of the same request** (H, AUDIT-ROOT-CAUSES §4). Reads, time,
entities and conversation state come first.

## 2. History

"v1–v4" in the owner's vocabulary = the campaign folders `tests/eval/alexa-clinical-conversational/v1..v4`.
"v1/v2" in the code = the two engines (`ALEXA_ENGINE`). No v3/v4 engine exists.

| When | Era | Change | Model | Result (H) | Lesson |
|---|---|---|---|---|---|
| 10-02…05 | Alexa 2.0 (cloud free models) | one turn path, closed gates | OpenRouter free: 0/17 qualified | PASS/PARTIAL only | cloud dropped; gates and RLS kept |
| 10-18…27 | local v7/v8 | grounded French summaries, Kokoro, faster-whisper small, e5-base hybrid retrieval | MiniCPM-V 4.7 1B (Qwen3.5-2B tried and reverted the same day) | — | survived |
| 10-28…11-02 | V8/V9 adversarial | deterministic fixes | MiniCPM | 129 PASS / 83 FAIL / 88 NV of 300 | — |
| 11-06…07 | transformation docs 01–12 | trace, follow-up slots, name check | MiniCPM | 158 → 172 (amended rule), 136 under the original rule | scoring rules moved |
| 11-08…10 | **C200** (v1 folder) | everyday-French frames | MiniCPM | 152 → 193 → 197/200 | tuned on the same sentences |
| 11-10 | **C201 / C202** | reworded sets | MiniCPM | 88/200, 110/200, holdout 11/30 | **C200 was overfitted** |
| 11-11…14 | **C270** | meaning layer, frames, book routing | MiniCPM + e5 | 105 → 226/270 in 10 rounds; holdout H270 never run, files lost | same overfit |
| 11-12…16 | voice redesign, clinical communication | live transcript, wake word | MiniCPM | STT WER 12.6 %, P50 16.6 s | survived |
| 11-30…12-01 | **555 campaign** + harness | priorities, AI worker, streaming speech | MiniCPM | **v1 = 103/342 open (30.1 %)**, 48/189 sealed (25.4 %), 151/531 | the honest baseline |
| 12-01 | engine v2 | typed plan, memory (mig 238), e5 router | Qwen3-0.6B | r3 28/342, r3b 66, r3d 72 (43 wrong-patient, 65 invented) | below v1 |
| 12-02 | Round 4 | validator, time grammar, clauses | Qwen3.5-2B | blind planner 19/63 intents | too weak as planner |
| 12-02…03 | entity linking (mig 239) | model says WHAT not WHO | Qwen3-4B | r4 92, r5 84, r6 89, **r7 97/342 (28.4 %)**; r8 stopped at 4/357 | v2 still below v1 |

PROGRESS.md prints r7 as "97 / 357 (27.2 %)": the scorer's denominator is 342. Corrected value: **97/342 = 28.4 %** (WP-A0).

## 3. Datasets and denominators (S)

- `tests/eval/alexa-v2-555/`: 555 turns = dev 357 (`familles.dev.json`) + sealed 198 (encrypted). Key outside the repository.
- Dev: 210 single questions · 84 conversation turns (21 conversations, so 63 follow-ups) · 18 actions · 45 limit cases. 60 book turns (40 single + 20 in conversations).
- Machine-scored: 342 dev, 189 sealed, 531 total. 15 dev turns have no SQL truth (`simple/application`).
- `score.mjs:161,179` returns "manuel" for two different reasons: no truth (fixed by the dataset) **or** no truth row recognisable in the answer (depends on the answer). The denominator can therefore move between runs. WP-A2.
- **No campaign has the "70 application + 40 book" structure** the owner described. It is created as HC-1 (see EVALUATION_STRATEGY).

## 4. Latest per-group results, r7 (H)

simple/patients 19/30 · consultations 10/25 · agenda 8/30 · finance 6/25 · documents 2/15 · cross-domain 5/30 ·
books 18/40 · conversations 17/84 (follow-ups 7/63) · actions 0/18 · ambiguous 8/9 · empty 4/9 ·
dangerous, out-of-scope, garbled speech 0/9 each. Wrong-patient 12, invented values 41, expected book page 24/60.

## 5. Root causes, ranked

| # | Root cause | Evidence | Why it is not prevented | Fixed by |
|---|---|---|---|---|
| RC1 | A read answers another/narrower question, or does not exist | 21 % of r7 failures; 55 of 90 single-turn families fail in every wording (H) | nothing states each read's exact semantics | B2, B3, B4 |
| RC2 | Untyped intermediates | `Plan.period: z.string()` (S `v2/plan` line 27); 27 time failures | any string reaches a partial grammar | B1, B2 |
| RC3 | Unsure understanding ends in "two readings" | 35 cases, 14 % (H) | offers whole readings, not the missing slot | D3, D5 |
| RC4 | Names and drugs lost at recognition, never recovered | names 33–36 %, drugs 18 % right on synthetic clips (H `measures/stt.md`); fixed `initial_prompt` (S `native-voice-worker.py:149-160`) | no lexicon, no uncertainty, no second look | C1–C5, F1–F5 |
| RC5 | Names extracted by surface heuristics | opening capital taken as surname; "Benchergui" for "Chergui" (H) | a word becomes a name before data confirms it | C2, C3 |
| RC6 | State carried by sentence form; errors propagate | follow-ups 7/63 vs v1 11/63; subject `none` in 37 failing follow-ups (H) | inheritance only after a connector | D1, D2 |
| RC7 | Book page and passage | wrong page 14, far passage 11, no page 7 of 38 (H); e5 truncated at 128 tokens, reranker at 160 (S) | retrieval and citation at chunk level | E1–E5 |
| RC8 | Requests die or cannot be recovered | 409 for a pending turn (S `turn/route.ts:46`); events saved only at the end and a failed save swallowed (S `:123`); no per-conversation ordering (I); "interrupted" after a fixed 7 min (S mig 189:18); r8 died on the harness 600 s limit (H) | liveness inferred from age; no event log | H2–H4 |
| RC9 | Spoken path 117 s median vs typed 2.8 s | baseline-v1 (H); **cause not established** | no per-stage voice trace | H6, G3 |
| RC10 | Evaluation and process thrash | C200→C201 collapse; 4 model pins in 3 days; 8–10 h per exam (H) | no plan-level gold, no replay | A2–A5, I1–I3 |
| RC11 | Behaviours never built | actions 0/18, refusals 0/9, garbled 0/9, out-of-scope 0/9 (H) | no dialogue policy for them | D1, D3 |
| RC12 | Code shape | dense v2 lines up to 220 chars; ~12 k lines of v1 beside v2; provider id `local-minicpm` whatever the model (S `inference/registry.ts:24`) | weak agents cannot edit safely | A1, J4 |

**Retracted during writing.** The approved plan said the Qwen3-4B file is never hash-verified. **False:** `local-model.ts`
imports `ACTIVE_CONVERSATION_MODEL` under the name `ALEXA_CONVERSATION_MODEL`, so v2 selects the 4B pin, and
`tests/unit/alexa-v2-model-pin.test.ts` proves it. WP-A1 only renames the provider id.

## 6. Confirmed vs suspected

| Confirmed | Suspected (a work package proves or kills it) |
|---|---|
| RC1, RC2, RC8 (409, final-only persistence), reranker input cut at 160 tokens, e5 at 128, fixed Whisper settings (beam 1, temperature 0, no VAD filter, no word timestamps) | hotwords improve names without inserting unspoken ones (F3); word probability predicts name errors (F2); sentence windows rescue mmarco (E3); cause of the 117 s (G3); RAM headroom (H1); "unsigned" definition gap 8 162 vs 8 332 (B3f) |

## 7. Component map

| Component | Files | Verdict |
|---|---|---|
| Turn entry, SSE, idempotent claim | `src/app/api/alexa/turn/route.ts`; `claim_alexa_turn` (mig 189), `complete_jarvis_turn` | keep; extend (H2–H3). On v2 it still restores v1 task state |
| Engine switch | `ALEXA_ENGINE` (`route.ts`, `model-policy.ts`); `ALEXA_MEANING` (v1 only) | keep until the gate |
| v1 engine | `orchestrator.ts`, `agent-loop.ts`, `agent-tools.ts`, frames | freeze; retire (J4) |
| v2 engine | `src/server/alexa/v2/*`, `src/shared/alexa/v2/plan.ts` | keep as base |
| Router | `v2/router.ts`, `router-weights.json` | recalibrate: `confident` threshold was fitted before runtime boosts and masks (D5) |
| Clause split | `v2/clauses.ts` | splits relative clauses; the `où\b` alternative cannot match (D4) |
| Patient resolver | `patient-resolver.ts` (exact → rotations → archived → phonetic → trim) | wrap and extend (C2) |
| Readers | `readers/gates.ts` (shared), `v2/execute.ts` | keep; fix `rows.max(20)` shape throw, hard-coded `+01:00` (B3) |
| Memory | mig 238 `memoryV2`; `v2/memory.ts` | keep storage; typed scopes (D1). `bookTopic` is stored and read on book follow-ups |
| Books | `knowledge-adapter.ts`, `knowledge-response.ts`, `src/server/knowledge/*` | keep index; windows and page (E2). `terms_en` is never used by retrieval |
| ONNX sessions | AI worker (`scripts/travailleur-ia.mjs`, `ai-worker/*`, 2 threads hard-coded) plus in-process factories in `vecteur-production.ts`, `embeddings-local.ts`, `rerank-secondaire-production.ts` | audit duplicates (H1) |
| Local LLM | `local-model.ts` (llama.cpp b11429, one slot), `model-policy.ts`, `profils.ts`, `ops/budget-fils.ts` | keep |
| Voice | `services/{jarvis-reveil,jarvis-voix,voix-mains-libres,alexa-local,endpointage-voix}.ts`, `shared/alexa/voice-loop.ts`, `resources/voix/*.py` | keep; state machine audit (G3) |
| Legacy live voice | `services/alexa-live.ts` → `jarvis-live` (route reports `retired`) | verify unreachable, remove (G7) |
| Trace | `turn-trace.ts`; `ALEXA_TRACE`, `ALEXA_DIAG` (harness only) | keep; extend (A3, H6) |

## 8. Preserve

Audited gates and RLS; propose → card → confirm → execute; `gateReader`; the sealed set; the harness and scorer;
the taxonomy script; the AI worker; model hash pins and receipts; priority and thread budget; the voice playback queue.

## 9. Regression risks

Widening reads can leak scope (keep subject rules and the validator). Changing the "interrupted" meaning breaks
clients that retry (H3/H4 together). A new phonemizer path can mispronounce silently (G1 counts unmapped phonemes).
Any context given to Whisper can be copied into the transcript (F3 measures it before use).
