# Evaluation strategy

Gates and thresholds: [ACCEPTANCE_GATES.md](ACCEPTANCE_GATES.md). Historical results are never edited.

## 1. Datasets

| Set | Size | Use |
|---|---|---|
| 555 dev (`tests/eval/alexa-v2-555/familles.dev.json`) | 357 turns, 342 machine-scored, 63 follow-ups, 60 book turns | development |
| 555 sealed | 198 turns, 189 scored | run once at the gate; failures reported by family id only; never tune |
| `intentions.dev.json` (A4) | gold plan per scored dev turn, written from the SQL oracle and the question, never from an answer | stage attribution |
| HC-1, HC-2 … (I1) | 70 application turns (≥ 20 follow-ups over ≥ 5 conversations) + 40 book turns over DSM-5, Maudsley, Stahl | hold-out; blind author with no code access; sealed |
| Workflow scripts (I2) | ≥ 30 scripts of 6–10 turns from the workflow matrix | end to end |
| Component suites | TimeSpec ≥ 150 phrases · names (written, then spoken) · ≥ 100 drug confusion pairs · dialogue acts · state sequences · wake negatives · chaos | unit/contract |
| C200–C270 | historical | comparison only; known overfitted |

## 2. Rules

- Denominators are fixed by the dataset. An answer the scorer cannot verify is **FAIL-unverifiable**, not excluded (A2).
- Each proportion carries a Wilson 95 % interval (n = 342 → about ± 5 points; a 2-point change is noise).
- A "turn" is one utterance; a "conversation" is a sequence; both are named in every figure.
- Only the final doctor-facing answer is scored; a builder that succeeds internally does not count.
- No sealed, hold-out or campaign sentence (or ≥ 6-word overlap) in code, prompts or tests (guard test exists).
- Synthetic speech results are labelled synthetic and never presented as real-world performance.
- Truth is the SQL result at run time (the clock is not fixed).

## 3. Layers

component → contract → reader/oracle → entity resolution → dialogue state → book evidence → voice → workflow →
reliability and chaos → long session.

## 4. Metrics (always separate)

Understanding: intent, slot, TimeSpec, dialogue act, follow-up. Identity: precision, recall, wrong auto-selection,
clarification, false insertion. Medication: exact, ingredient, strength/form, high-risk confusion, false correction.
Database: reader selection, filters, time, SQL agreement, null semantics, aggregation. Books: see
RAG_QUALITY_ARCHITECTURE §7 (retrieval recall is not page accuracy). Voice: WER, critical entity error, names, drugs,
wake FA/FR, endpointing, first audio, full turn, barge-in, device recovery. Reliability: lost, duplicate, stale,
restart recovery, reconnection, cancellation, memory growth.

## 5. Database

Evaluation runs on `mindcare` directly (owner, 2026-12-03). The harness refuses it today by design (A3 adds an
explicit flag). **Enrichment adds synthetic rows that cannot be removed without DELETE: record every inserted id and
ask the owner before the first enrichment run on `mindcare`.** No clinical fact is invented for a real record.

## 6. Replay

A5: one turn replayed with its context against a new build in minutes; substitution experiments (correct transcript,
intent/slots, patient, earlier turns) locate the failing stage.
