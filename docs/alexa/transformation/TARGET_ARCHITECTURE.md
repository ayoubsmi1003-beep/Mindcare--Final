# Alexa transformation — target architecture

Integrated view. Each subsystem document owns its design; this file owns the flow, the shared contracts,
the compiler and the preserved interfaces. Evidence: [ROOT_CAUSE_AUDIT.md](ROOT_CAUSE_AUDIT.md).

## 1. Fixed envelope (owner; ADR-046)

Doctor PC: Intel i7 5th gen, 16 GB (core count and headroom to measure, WP-A0/H1). Dev PC: i3-4150, 2C/4T, 8 GB.
ASR: faster-whisper small (1.2.1, ctranslate2 4.8.4, int8). TTS: Piper. Embeddings: multilingual-e5-base.
Reranker: mmarco-mMiniLMv2-L12-H384. LLMs: the existing local files only, none above 4B (llama.cpp b11429).
Database: `mindcare`, used directly. Local-first; no patient data leaves the machine. Correctness before speed.
**None of these is ever replaced to fix a problem.**

## 2. Flow

```
VOICE (browser/Electron + Python worker)                         VOICE_ARCHITECTURE
 mic → AudioWorklet → energy VAD (barge-in) → Vosk wake → endpointing → quality codes
 → Whisper pass 1, no context ─► heard{text, words}              TRANSCRIPTION_INTELLIGENCE
 → slot tagger + lexicon test → uncertain name/drug spans?
     yes → encode span once → candidate-prompt decodes → pass 2 per span
 → SpeechEvidence {heard, written, spans[{heard, hypotheses, candidates}]}
                        │ POST /api/alexa/turn (clientTurnId) → ordered queue per conversation
ORCHESTRATOR (Next server)         CONVERSATION_MEMORY · ENTITY_RESOLUTION · MEDICATION_INTELLIGENCE
 dialogue act → clauses → candidates (router top-k ∪ capability cards ∪ slot delta)
 → typed extractors (TimeSpec, identity, medication mention, status/filter/output)
 → [LLM arbiter only on disagreement: says WHAT, never WHO; validated]
 → Plan → validator → capability resolver → supported | unsupported(nearest) | ask one slot
 → executor = audited gates (RLS) → Outcome + provenance          DOCTOR_WORKFLOW_MATRIX
 → verifier → response planner (spoken / screen) → French composer → speech normaliser
 → memory (mig 238) · event log (mig 240) · telemetry             OBSERVABILITY_AND_DIAGNOSTICS
BOOKS  normaliser → lexical ∪ e5 → RRF → [mmarco on windows if WP-E3 passes] → verbatim + page
                                                                  RAG_QUALITY_ARCHITECTURE
SPEECH OUT  Piper adapter → loudness → interruptible queue        VOICE_ARCHITECTURE
SCHEDULING  one LLM slot · priority lanes · measured threads      RESOURCE_SCHEDULER
DURABILITY  job + events + lease + re-attach                      RELIABILITY_AND_RECOVERY
```

## 3. Shared contracts

### 3.1 Plan (extends `src/shared/alexa/v2/plan.ts`; no new schema)

| Field | Change |
|---|---|
| `period: string` | **removed**, replaced by `time?: TimeSpec` |
| `TimeSpec` | `{anchor, offset, unit, boundary?, direction, from?, to?, open: none|start|end, axis}`; bounds computed in code, Africa/Algiers, week starts Sunday |
| `entities[]` | typed: patient reference, medication mention, diagnosis |
| `fields[]`, `aggregation`, `sort`, `group`, `limit` | explicit output shape |
| `delta` | which slots a follow-up changes |
| `capability` | resolved registry id |
| `rw` | `read` or `propose` |
| `ambiguity` | the one slot to ask, with options |

Rules: the model never emits a date, SQL, a patient id or a filter value that is not in the question or the data.
Every executable plan resolves to **exactly one** registry capability, otherwise `unsupported{nearest}` or `ask`.
The executor has no "nearest read" fallback. v1 shapes (`semantic-request.ts`, `request-plan.ts`) are not extended; they die with v1.

### 3.2 Outcome

`ANSWERED · EMPTY · NOT_RECORDED · NOT_FOUND · AMBIGUOUS · UNSUPPORTED · BLOCKED · FAILED · RETRYING`.
Each has French phrasing in `src/i18n`. EMPTY (read ran, no row) ≠ NOT_RECORDED (field absent) ≠ NOT_FOUND (identity).

### 3.3 Verification (before anything is shown or spoken)

Patient ids ⊆ {page, focus, named, result set}. Every number, name and drug in the answer ⊆ the gate result.
The period said = the TimeSpec read. A quote is an exact substring of stored text; a page comes from a marker.
A failed check yields FAILED, never a softened answer.

## 4. Model roles (ADR-049)

| Model | Role | Never |
|---|---|---|
| e5-base | router features, capability cards, book retrieval | — |
| mmarco | book windows, only if WP-E3 passes | — |
| Whisper small | ASR | repairs by guessing |
| Qwen3-4B Q4_K_M | arbiter on disagreement/unread words | chooses a patient, writes facts, writes SQL |
| MiniCPM 1B | v1 only, until v1 retires | resident beside Qwen |
| Qwen3-0.6B / 1.7B, Qwen3.5-2B, granite, LFM2.5 | none until a benchmark gives them a narrow role | — |

## 5. Preserved interfaces

- RLS; roles `app_gatekeeper`, `auth_gatekeeper`, `egress_gatekeeper`; `egress/external-call.ts` (Alexa never egresses).
- `jarvis_actions` propose → card → confirm (`confirmed_at` before execute) → verify → audit.
- `POST /api/alexa/turn` input (`src/shared/alexa/turn.ts`: text, conversationId, clientTurnId, continuationToken, appContext) and SSE events `sentence|stage|proposal|trace|done`. **Additive:** `seq` on events and `GET /api/alexa/turn/[clientTurnId]?after=`.
- `claim_alexa_turn` signature; **meaning change:** `interrupted` = expired lease (mig 240). Server and client change together.
- `gateReader`, `resolvePatient` (wrapped), `memoryV2` key, `ALEXA_ENGINE`.
- The EMR works with Alexa off.

## 6. Windows constraints

Server runs as a scheduled task; AI processes below normal priority; loopback only; model files hash-pinned;
`pnpm build:desktop` + `scripts/verifier-paquet.mjs` for packaging; drive E has little free space.

## 7. Self-review passes

**Technical.** Unproven capabilities are gated by experiment work packages: hotword safety (F3), word-p usefulness (F2),
multi-prompt decode cost (F4), reranker windows (E3), Piper phoneme path (G1). N-best is reachable only through
`WhisperModel.model`, not `transcribe`.

**Reliability.** Lost request: event log + re-attach (H2–H4). Stale speech: cancelled turns never spoken (H3/H4, gate S6).
Memory exhaustion: measured budget and RAM guard (H1, H5). Wrong patient: identity floor independent of context (C2, gate S1).
Silent misread: Outcome + verifier (B2, B4). Open: a server restart mid-turn repeats the read; the doctor may hear a repeated sentence.

**Workflow.** The day is modelled in DOCTOR_WORKFLOW_MATRIX. Risks: spoken answers too long (response planner),
privacy in a shared room (discreet mode), latency on the doctor PC (unmeasured until H1).

**Simplicity.** No new model, service or framework. New schema is limited to one migration for jobs/events and two
read-only functions. Postponed: LLM book explanations, re-chunking, window-level index, alias tables, Darija, proactive alerts.

## 8. Open questions

Cores and headroom of the doctor PC; whether prescriptions (not documents) have a readable gate; the "unsigned"
definition; licence of the Piper voice's lessac base and GPL distribution of espeak-ng/phonemizer (owner).
