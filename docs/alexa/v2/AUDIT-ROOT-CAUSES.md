# Alexa v2 — root-cause audit (2026-12-03)

Mandatory diagnostic phase before more feature fixes. No benchmark case, expectation, score or safety rule was changed. v1 and v2 are measured separately. Nothing was packaged, installed or promoted; the real doctor database was never written (every run is on a clone, `mindcare_eval`).

**Status vocabulary.** PASS / FAIL are scored. NOT SCORED = judged by hand (15 turns). NOT RUN = an experiment not executed, with the reason. BLOCKED = cannot be executed with the present harness. Injected-value experiments are diagnostics, never PASS.

**Denominator.** The dev set has 357 turns, of which 342 are scored (15 are judged by hand and are neither pass nor fail). The earlier « 27.2 % » divided by 357; the correct figure for the same run is **97 / 342 = 28.4 %**. v1 baseline: 103 / 342 = 30.1 %.

## 1. Evidence frozen (Phase 1)

`docs/alexa/v2/reports/preuves-gelees.sha256` holds SHA-256 of the benchmark files (dev, sealed, fragments, overlaps), the scorer and every note/result file of runs r3c (v1), r3d, r4, r5, r6, r7. Run r8 is in progress and is frozen when it ends. Traces exist from r4 on (r3 runs predate them: their failures can only be read by answer shape and are not in the taxonomy).

What a result line does and does not record (limits of the taxonomy):

| Field asked for | Recorded? |
|---|---|
| Run, case id, utterance, expected type, SQL oracle, allowed names | yes (benchmark + results) |
| Expected intent and entities | **no gold plan exists**; domain + type + oracle are used |
| Actual intent, entities, route, label, probability, plan shape, model's plan, resolution, gates, verdict | yes (stage trace, r4+) |
| Tool arguments (the exact gate spec) | **no**: only the gate names (`NON ENREGISTRÉ` in the CSV) |
| Retrieved data | counts and the truth's row count; not the rows |
| Final response | yes |

## 2. Failure taxonomy (Phase 2)

`scripts/alexa-v2/eval/taxonomie.py <label> --csv` assigns every failed case the EARLIEST failing stage and a root cause from its trace, its answer, its family and the benchmark spec, and writes `docs/alexa/v2/reports/taxonomie-<label>.csv` (r4, r5, r6, r7: 245–258 failed cases each; columns: run, case, utterance, expected, actual route/intent/entities, builder, final response, first failing stage, root cause, whether a sibling wording passes, number of cases with the same cause). The assignment is rule-based and was checked by reading samples of every large cluster; it is not a manual review of each case. Stage of the **latest complete traced run, r7** (245 failed of 342 scored):

| First failing stage | Cases | % |
|---|---|---|
| Result interpretation (right read, wrong or missing value) | 50 | 20.4 |
| SQL/RAG execution (book retrieval, page, provenance; gate failures) | 38 | 15.5 |
| Conversation state resolution | 30 | 12.2 |
| Temporal interpretation | 27 | 11.0 |
| Planner output (classifier unsure, model returns « clarify ») | 25 | 10.2 |
| Entity extraction | 18 | 7.3 |
| Intent classification | 17 | 6.9 |
| Grounding and safety gate | 13 | 5.3 |
| Routing (classifier / model disagree) | 10 | 4.1 |
| Speech transcription (garbled input) | 9 | 3.7 |
| Patient resolution | 8 | 3.3 |
| Final response construction | 2 | 0.8 |

Stability: the same five stages (result interpretation, SQL/RAG, conversation state, planner output, temporal) lead in every traced run (r4: 18 / 17 / 17 / 16 / 6 %, r5, r6, r7). Fixes moved cases between rows; they did not shrink the total, because the largest causes were never touched (section 4).

## 3. Root-cause Pareto (Phase 3), r7

Clusters by shared cause (not by question category). « Domains » = distinct benchmark domains (≈ intents). All 357 cases are French (some with typos, some ASR-garbled); no other language is tested, so the language count is 1. Effect: wrong answer / unnecessary clarification / abstention.

| # | Root cause | Cases | % of failures | Domains | Single / multi-turn | Effect |
|---|---|---|---|---|---|---|
| 1 | The read answers a different or narrower question than the SQL truth: output kind, window, status, axis, or the read does not exist in v2 (note content, a patient's next appointment, which phone field, document kind, prescriptions vs documents) | 52 | 21.2 | 7 | 47 / 5 | 39 wrong answers, 13 clarifications |
| 2 | An earlier turn of the same conversation failed, so nothing valid is inherited | 30 | 12.2 | 7 | 0 / 30 | 15 wrong, 15 clarifications |
| 3 | The understanding chain ends in « clarify »: classifier unsure, model returns clarify or is disagreed with (planner output + routing) | 35 | 14.3 | 12 | 34 / 1 | clarification |
| 4 | A time phrase the grammar cannot read (often a free-text period written by the model) | 27 | 11.0 | 5 | 26 / 1 | clarification |
| 5 | Book retrieval: wrong page 14, far passage 10, same chapter 6, no page 5 | 35 | 14.3 | 1 | 23 / 12 | wrong answer |
| 6 | A word taken for a patient name finds nobody; names resolved only by fuzzy match; no patient found | 31 | 12.7 | 8 | 29 / 2 | clarification |
| 7 | Answered where an empty result, a refusal or a question was expected | 12 | 4.9 | 5 | 12 / 0 | wrong answer |
| 8 | Garbled ASR text is never repaired | 9 | 3.7 | 1 | 9 / 0 | clarification |
| 9 | Question about the practice routed to another read | 17 | 6.9 | 8 | 13 / 4 | wrong answer / clarification |

Rows overlap by at most a few cases (a case has one first failing stage). Cumulative: causes 1–5 explain 66 % of failures; 1–6, 79 %.

## 4. What the data says about the architecture (Phase 5)

**A. Understanding and routing — « excellent on known wording, poor on unseen wording » is the minority of the problem.**
Single-turn families (the same request said in several ways, r7):

| Family outcome | Families | Failed turns |
|---|---|---|
| every wording passes | 17 | 0 |
| mixed: some wordings pass | 18 | 47 (26 % of single-turn failures) |
| **no wording passes** | **55** | **131 (74 %)** |

So three quarters of the single-turn failures happen even for the best-phrased version of the request: they are reads that do not exist in v2 or answer another question than the truth's (cause 1), time and entity defects that do not depend on style, or capabilities nobody built. Only the 26 % are wording generalisation. This changes the priority order: raising classifier accuracy on unseen wording cannot recover more than about a quarter of the failures; completing and aligning the reads recovers up to three quarters.
Where wording does matter: the fallback chain (unsure classifier → model → « two readings ») ends in clarification for 35 cases. Qwen3-4B returns « clarify » for 29 of them, i.e. neither reader understands the sentence; when the classifier is unsure (p < 0.5) the model's blind-set intent accuracy is 81 %, so the model is not the limit — the structured request it must fill, and the acceptance rules around it, are.

**B. Multi-turn (7 / 63 follow-ups in r7).**
21 conversations, 84 turns. Only 10 of 21 conversations pass their first turn. Follow-up turns pass 6 / 30 when the first turn passed and 1 / 33 when it failed. Read as: roughly half of the multi-turn failure is **error propagation from turn 1** (turn 1 fails for the same reasons as any single turn), and the other half is state: among all failing follow-ups the plan's subject is `none` in 37 and absent in 11 — the patient the doctor was talking about is not carried into the follow-up unless the sentence starts with a connector (« et »). Follow-ups were read by the follow-up engine in 22 turns (3 pass), by the classifier in 21 (2 pass) and by the model fallback in 20 (2 pass). v1 reaches 11 / 63 (17.5 %): v2's state handling is not better than v1's.

**C. Books / RAG (22 of 60 pass in r7; v1 baseline 28 / 60).** A correct section with the wrong page is a failure, as asked.
Of 38 failed book turns: wrong page next to the right section 14 (37 %), far or foreign passage 11 (29 %), same chapter wrong passage 6 (16 %), no page in the citation 7 (18 %). Follow-ups: 1 / 15 in r4 (v1: 35 % of book conversations); the follow-up routing defect (a pronoun sent to a patient read) was fixed after r4 but retrieval for « topic + aspect » was never measured on its own. Table extraction: a heuristic flags 3 of 60 answers as garbled passages — real but minor (the earlier hand sample overstated it). The page defect is mechanical: the cited page is the page marker of the parent chunk, not of the sentence quoted; that explains the 14 adjacent-page cases.

## 5. Controlled component substitution (Phase 4)

Method: the same utterance and context are replayed on the same build with verified intermediate values injected, through a harness-only hook (`ALEXA_TRACE=1` and `ALEXA_DIAG` both required; neither is in the variable list of the installed server, so it cannot run in a cabinet; unit-tested off by default). Gold plans are written from each case's SQL oracle and the question, never from an answer (`scripts/alexa-v2/eval/diagnostic/gold-plans.json`, 19 cases covering every large cluster). Runs are labelled `sub-*` and are not benchmark runs.

| Experiment | Status |
|---|---|
| A. Original pipeline, same cases, same build | NOT RUN yet (needs the build that carries the hook; the exam r8 occupies the machine) |
| B. Correct transcription injected | NOT RUN: the benchmark holds no verified clean transcript of its garbled cases, and writing one would be inventing the expectation |
| C. Correct intent and slots injected | NOT RUN yet (same reason as A) |
| D. Correct patient identity injected (patient page context, plan subject = page) | NOT RUN yet; two named-patient cases |
| E. Correct conversation state (earlier turns replayed with verified plans, later turns normal) | NOT RUN yet |
| F. Correct route and grounded tool arguments injected | merged with C: in v2 the plan IS the tool arguments |
| G. Correct retrieval / data result injected | NOT RUN: would need a gate-result injection layer; the executor-to-sentence step is covered by unit tests with fake gates only |

Results are added to this file when they exist; no number is estimated in their place.

## 6. Architecture alternatives (Phase 6) — what the repository evidence already shows

| Architecture | Evidence | Generalisation | Correctness | Latency | Main failure mode | Safety |
|---|---|---|---|---|---|---|
| Classifier + TypeScript slots (v2 before the model) | blind plan agreement 23 / 63 (37 %), intent ≈ 73 %, output kind ≈ 68 % | limited by labels and word lists | high when it answers | < 1 s | « two readings » / unread words | highest |
| Classifier + constrained model (current v2, Qwen3-4B) | dev 97 / 342 (28.4 %), 1.2 s median, 45 s p90; blind intent 81 % when the model plans alone | better on wording | not better overall: the reads fail first | 30 s per model turn on the i3 | model « clarify » and acceptance rules | high (validator, subject never from the model) |
| Unified structured model layer, deterministic execution | blind: 4B alone fills the plan with intent 81 % and invents the subject in 54 % of turns without the validator | best on wording | NOT RUN end to end | 30 s every turn | needs the same reads | needs the validator on every turn |
| v1 (frames + agent loop, MiniCPM) | dev 103 / 342 (30.1 %); follow-ups 11 / 63; wrong-patient 11; invented 41; books 28 / 60 | frames are word lists too | best end-to-end score so far | 35–226 s per model turn | misreads follow-ups, patient scope | existing |

Reading: the two architectures that differ most in understanding (classifier-only vs classifier + model) end within about two points of each other and of v1, because they share the reads. A better understanding layer cannot move the score past what the reads can answer. The unified-model alternative is the only comparison not yet run end to end; it is **NOT RUN** and listed as an experiment in the plan below.

## 7. Recommended systemic fixes, ranked by evidence (Phase 7)

Estimates are upper bounds from the Pareto, not promises; each assumes the others are unchanged and must be proven by a full rerun.

1. **Complete and align the reads with the benchmark's SQL semantics, reusing v1's readers** (cause 1, up to 52 cases, +15 points). Specifically: note content (`query_alexa_note_sections`), a patient's next/previous appointment, the phone field of a named patient, prescriptions vs issued documents, output kinds (count / detail / totals) on every read, windows. Method: a capability registry that lists each read and its exact semantics, and a per-read test against the benchmark oracles. Risk: widening reads can leak scope — keep the page/focus/named subject rules and the validator unchanged.
2. **Carry the subject and the plan across turns by state, not by sentence form** (cause 2, 30 cases, partly propagation; +4 to +8 points): subject inheritance whenever the sentence names no other subject, state invalidation on explicit change, and a conversation-level test that injects a verified turn 1.
3. **Make the model the arbiter of every unsure turn and fix its acceptance** (cause 3, 35 cases, +8 to +10): conditions grounded in the question; subject from the classifier and the name linker; when the model returns « clarify », ask the one missing thing instead of « two readings ».
4. **Time: structured grammar only, never the model's free text** (cause 4, 27 cases, +7): already in r8 for the model's period; add the remaining phrase classes found in the CSV.
5. **Entity extraction confirmed by the data** (cause 6, 31 cases, +6): a word is a name only if the patient search says so; a confirmed unique fuzzy match is answered with the matched name said aloud and one-tap confirmation only for ambiguity (patient-identity rule unchanged: never guess among several).
6. **RAG: quote the sentence and cite its own page; keep provenance for every passage** (cause 5, 35 cases, up to +9): sentence-level page marker, page present on every chunk, a retrieval-only metric (hit@5 on expected page) separate from the answer metric.
7. **Speech: repair names and drugs against the cabinet's own lists before understanding** (cause 8, 9 cases, +2).

Regression risks and validation: every fix keeps the existing validator, grounding, subject rules and audit; each change is proven by (a) unit tests with own wordings, (b) the 63 blind plans reported by group, (c) a full dev run with traces and this taxonomy re-generated, (d) v1 untouched and re-measurable; the sealed set is run once, at the gate. A fix is called fixed only when the cases of its cluster pass in the full rerun.

## 8. Implementation plan (for review, not started)

1. Run the substitution experiments A, C, D, E and the LLM-only architecture run on the dev set (to complete sections 5 and 6); update this file.
2. Capability registry with per-read oracle tests (fix 1), then re-run.
3. State carry-over (fix 2) and arbiter acceptance (fix 3), then re-run.
4. Time and entity completion (fixes 4, 5), then re-run.
5. RAG page/provenance (fix 6) with a retrieval-only metric, then re-run.
6. Gate T4.12 only when the dev set reaches the plan's thresholds; the sealed set once.
