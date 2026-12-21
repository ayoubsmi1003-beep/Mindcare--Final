# Alexa — work state

Updated 2026-12-03.

## Done
- v2 work through `e4876088` (see ROOT_CAUSE_AUDIT §2). Engine v2 exists, off by default; v1 is what a cabinet runs.
- Transformation documents and ADR-046…056 (this directory, `docs/00-DECISIONS.md`).
- WP-A0 environment truth. WP-A1 provider id `local-llm` (1bc5d1e6): 24 tests pass, 1 skipped. No migration or database change yet.

## Measured (historical)
| Run | Open dev (342) |
|---|---|
| v1 baseline | 103 (30.1 %) — sealed 48/189 (25.4 %) |
| v2 r7 (Qwen3-4B) | 97 (28.4 %), follow-ups 7/63, wrong patient 12, invented 41, book page 24/60 |
| v2 r8 | stopped at 4/357 (two turns hit the 600 s harness limit) |

## WP-A2 (030e416f) — scorer denominator
An answer the scorer cannot read is now a failure (`non-verifiable`); only turns without truth are hand-graded.
18 scorer tests pass. Recounted from the saved verdicts: r3, r3b, r3c-v1m, r3d, r4–r7 are all **unchanged** over 342
(r7 97/342, 95 % 23.8–33.4; r3c-v1m 100/342, 24.7–34.3). The v1 baseline (103/342; sealed 48/189) cannot be recounted:
its per-turn results were deleted (`../v2/PROGRESS.md`, handoff note). A failed truth query (`verite-indisponible`)
still leaves a turn unscored: check the count of scored turns in every report.

## WP-A3 (1cde06ac) — code done, acceptance NOT verified
- `--db mindcare --decision-proprietaire-2026-12-03` lets `run.mjs`, `score.mjs`, oracles and the server harness use
  `mindcare` (the existing `--db` option; no `--base` alias). Without the flag it is refused.
- On `mindcare` no password is changed: set `MINDCARE_EVAL_PASSWORD` to the dev account's password. A run writes
  conversations, messages and proposals there, which cannot be removed without DELETE.
- Trace (`ALEXA_TRACE=1`) records each read with free text and filter values masked. Slow turns wait up to the server's 1 h.
- **Enrichment still refuses `mindcare`** (no id log yet, owner's yes needed). Cloning unchanged.
- 24 focused tests, harness and clone self-tests, app type check pass; security review: no ROUGE, spec masking fixed.
- **Not verified:** 100 % of dev turns traced and a forced slow turn on a real run (needs a packaged v2 build).
- **Open (security review, older than A3):** a Windows environment variable `ALEXA_TRACE=1` would reach an installed
  cabinet's server, whose trace holds the raw question. `electron/main/serveur-cabinet.ts` does not strip it.

## WP-A4 (a59aa7f8) — gold understanding and stage attribution
`tests/eval/alexa-v2-555/intentions.dev.json`: 113 hand-written entries (237 turns) from each SQL oracle; books,
actions, refusals and clarifications come from the dataset type. All 342 scored turns have a gold (test). 22 tests pass,
including the sentence-leak guard. Gold has **one author and no review**; check an entry before blaming the engine.

First wrong stage of the 261 failed turns of r7 (saved notes; includes safety failures):
| Stage | Turns |
|---|---:|
| execution (plan matched the gold, answer wrong) | 93 |
| intent | 64 |
| clarification (asked « two readings ») | 42 |
| behaviour (should have refused or asked) | 19 |
| subject | 16 |
| time (window missing or unwanted; not its correctness) | 14 |
| output kind | 7 |
| no plan | 6 |

Reading: « execution » is the largest single stage (reads, values); understanding stages together (intent,
clarification, subject, time, output, no plan) are 149. This measures plan shape only: a window read wrongly, or a
wrong filter, counts as « execution ».

## WP-B2a (f8d927d7) — capability registry
`v2/registry.ts`: one entry per patient section, application view and list read, with gate, limits and `gap`. 36 tests
pass; they call the executor with a fake database and compare the first gate. Application type check passes. **Not yet
used by the engine** (B2b). Only the finance « overview » mode is gate-checked; other finance modes are not.

## WP-B2b (1f7c64eb) — no nearest read
Timeline, aftercare brief/briefing and « one appointment » of a past window now get « Je ne sais pas encore … » plus what
is possible. 115 focused tests (then 47 after a typing fix) and the application type check pass. v2 only; v1 unchanged.
B2a wrongly called the notes section a gap; retracted. The nine-value Outcome type is **not** built (moved to B4).
Not measured on the campaign.

## WP-B2c (d958ddbf) — list reads proven against SQL
`docker exec -i mc-p3 psql -v ON_ERROR_STOP=1 -U postgres -d <db> < scripts/checkpoint-alexa-reads.sql` (rolled back).
`mindcare_eval`: 19 OK, 2 empty. `mindcare`: 11 OK, 10 empty (**it has no appointments, payments or allergies**, so it
cannot score those families without synthetic rows). No difference on either. Security review: persistence safe; four
overclaims fixed. It does not test row-level scoping. Coverage list: DOCTOR_WORKFLOW_MATRIX.
**B3f settled:** draft notes = consultations with a draft = 8 160 on the eval copy; the old 8 332 matches the
previously fixed dropped-status bug, not a definition gap (inferred, not re-run).
Consequence: the reads checked return correct counts, so the failures in those families come from what is asked of them
(which read, filters, period), not from the gate's counting.

## WP-B1a (d7ad7df5) — dates read whole, or asked
Probe with own phrases found confident wrong windows (« depuis lundi » → next Monday; « du 3 au 10 » → the 10th;
« fin novembre » → the whole month; « depuis 3 mois » → no window at all). Fixed. 1 194 v2 tests pass (5 skipped),
application type check passes. On the 357 dev turns 9 read differently, reviewed by eye. Not scored on the campaign.
Known: « avant le week-end », « mi-novembre », « lundi en huit » are asked, not read.
**To delete by hand** (temporary, blocked by the permission classifier): `tests/unit/zz-tmp-compare.test.ts` and
`.eval-out/tmp-old/`. Both untracked; the same two were removed by the B3c session before B3c1.

## WP-B3a (6cd923ae) — next, last, first appointment
« Un rendez-vous » always meant the next one. Now « dernier » reads the past year (or the stated period) and takes the
latest, fetching the last page; « premier » takes the earliest of the window. 1 198 v2 tests and the application type
check pass. **Acceptance not met yet:** the dev appointment cluster has not been rerun (needs a packaged v2 build).
Limits: only voiced « dernier/précédent/premier »; « la fois d'avant » is not recognised; a past year at most.

## WP-B3c1 (b79962a6) — administrative fields read from the words; name pages ≤ 20
`v2/slots.ts` reads the administrative field a question names (phone, secondary phone, address, birth date, age, sex, marital status,
identity card, issuer, record number, emergency contact, notes, status, name) and turns a patient read filed under `summary` into a
`profile` read when such a field is named; a broad « informations administratives » reads every field. `profileAnswer` accepts these
deterministic fields (v1 still uses its own phrasing table). « Tel Aicha Heddadj » is therefore answered with the phone, never with the
case story; an absent phone says « aucun numéro de téléphone n'est renseigné ».
`readPatientNames` now pages the gate in chunks of 20 instead of sending the whole id list, which the gate refuses (`22023`).
1 204 v2 tests pass (5 skipped) after this package; a fresh baseline before it was 1 196 (the 1 198 recorded for B3a was stale by two tests).
Application type check passes. ESLint reports only pre-existing findings in `engine.ts` and `alexa-v2.ts`, none introduced here.
**Acceptance not met yet:** the dev field cluster has not been rerun (needs a packaged v2 build). Follow-up forms (« et son téléphone ? »,
« le Mohamed parmi eux, quel âge ? ») belong to D1/D3, not here.

## WP-B3c2 (7a35c0ff) — reverse phone lookup over the audited matcher
A number written in the question (« Qui est au 0550 12 34 56 ? », « J'ai un appel manqué du 0667 45 83 34, c'est qui ? »)
is now a patient search on the cabinet's own `app.comm_matcher_patient(text)` (mig 116, reused with the owner's agreement),
not a refusal and not a record field: `plan.phone` is additive and optional, `phoneIn` requires 9+ digits (a date or a record
number is not a phone), `phoneLookupPlan` turns a nameless number into `patients` + `phone`, and the executor calls the gate
and says « N dossiers correspondent à ce numéro » with the `libelle` lines. A number written *with* a name stays a patient
read, so « le 0550… est à Aicha ? » is unchanged.
Evidence: 1 208 v2 tests pass (5 skipped) across 63 passed files / 3 skipped; `npx tsc --noEmit` clean; ESLint reports only the
pre-existing findings (`engine.ts:138`, `alexa-v2.ts:32`, double casts in `alexa-v2-registry.test.ts`). The plan snapshot gained
the `phone` key (+4 lines).
Security review (source reading, not a live DB run): the function is `SECURITY DEFINER`, `search_path = app, audit, pg_catalog`,
scoped by `app.current_cabinet()`, `LIMIT 10`, granted only to `authenticated` and absent from `PUBLIC`; it writes nothing. The
executor validates the answer with `phoneCandidates` (uuid ids, ≤10, no extra keys) and never repeats the number; `shape()` masks
`plan.phone` and `gateSpec` masks `p_telephone` as `[text]`. No auto-linking: `comm_lier_patient` is not called.
Limits: a number spelled in words (`pat-tel-inverse-5`) is not read; only the 9 last digits match (the gate's own rule, so
`+213 5…` and `0 5…` are equivalent); 10 candidates at most, and « one of them » follow-ups are not yet a list action.
**Acceptance not met yet:** the dev phone cluster has not been rerun (needs a packaged v2 build).

## WP-B3b (ecaaf097) — note content read from the audited note pages
The v2 `notes` section no longer goes through the clinical-context summary: it calls `app.query_alexa_note_sections`
(mig 162) through the gate reader and renders the page with the existing `note-pages.ts` reader (status, version,
amendments, structured focus/measures). `notesSection` + `noteAreaIn` in `v2/slots.ts` read from the words which part of
the note is asked (subjectif, objectif, évaluation, conduite à tenir, amendement; weak words need a note/consultation word)
and turn a summary/history question into a note read when it asks for note content. A period becomes the gate's window; the
consultation on screen is used only when the question says « cette consultation / cette note ».
Evidence: 1 212 v2 tests pass (5 skipped) across 63 passed files / 3 skipped; `npx tsc --noEmit` clean; ESLint reports only the
pre-existing `engine.ts:138` finding. The registry names `query_alexa_note_sections` as the first gate of `notes`, and the
registry test proves the executor agrees with it.
Limits: no free-text search inside notes yet (the gate's `query` is not filled); 5 fields a page and 1 200 characters a field;
the whole page is said in one answer (no « la suite » continuation from v2 yet).
**Acceptance not met yet:** the note cluster has not been rerun (needs a packaged v2 build).

## Packaging (2026-12-04, owner-authorized)
`pnpm build:desktop` needs the model cache, absent from worktrees: `.cache/alexa/minicpm` was linked by junction to the parent
repository's cache (untracked). First attempt failed in `next/font` (transient Google Fonts response; `layout.tsx` documents the
retry); second attempt compiled, assembled and passed the start proof, then refused with `AlexaBuildSourceChanged` because the
B3b sources changed during the build — the packager recomputes a source hash and commit before and after, by design.
Lesson: commit the code first, then build; do not edit sources while a package is being assembled.

## Bounded acceptance run `b3-acceptance` (2026-12-04 02:24, found in `.eval-out/alexa-v2-555`) — INVALID as a v2 measure
30 dev turns on a new clone `mindcare_eval_1204`: 12/30 correct, 7/30 with no safety flag, 1 wrong patient, 5 « invented ».
**The test copy `.eval-out/dist-v2` held only MiniCPM, not Qwen3-4B**, so the arbiter never answered and every unsure turn
became « deux lectures ». Not comparable with r7. A3, B3a, B3b, B3c2 acceptance: **not met**.
Fixed from its traces (85883a6e, 1 217 v2 tests pass, 5 skipped): the reverse phone lookup failed for 0, 1 and many matches
(the adapter returns a jsonb list as the rows; the test fake hid it); « le plan de la dernière note » now reads the note;
« when did I last see… » answers one date; `run.mjs` refuses a v2 harness copy without the model.
Left for the rerun with the model: unsure turns (patients without phone, next appointment, garbled names).
Pre-existing, not touched: `pnpm typecheck` also fails in `tests/unit/alexa-v2-readers.test.ts` (3 errors).

## WP-B3d (f5fc3bcc) — prescriptions are not documents
An « ordonnance » question for one patient reads `list_patient_medication_timeline` (prescriptions with or without a
document; voided ones left out); practice-wide it is said unavailable; words asking for documents still list documents.
1 221 v2 tests pass (5 skipped). Acceptance not met (no run). No gate returns the drugs or doses of a prescription.

## Rerun prepared (not run)
`.eval-out/dist-v3m` = server of 85883a6e (before B3d) + Qwen3-4B (hash 7485fe6f). From this worktree, Docker up:
```powershell
node --env-file=E:MindCarealexa-v8-final.env scripts/alexa-v2/eval/run.mjs --set dev --engine v2 --db mindcare_eval_1204 --dist .eval-out/dist-v3m/resources --label b3-modele --ids pat-sans-tel-1,pat-sans-tel-2,pat-sans-tel-3,pat-sans-tel-4,pat-sans-tel-5,pat-tel-aicha-1,pat-tel-aicha-2,pat-tel-aicha-3,pat-tel-aicha-4,pat-tel-aicha-5,pat-tel-inverse-1,pat-tel-inverse-2,pat-tel-inverse-3,pat-tel-inverse-4,pat-tel-inverse-5,con-plan-brahim-1,con-plan-brahim-2,con-plan-brahim-3,con-plan-brahim-4,con-plan-brahim-5,con-derniere-samia-1,con-derniere-samia-2,con-derniere-samia-3,con-derniere-samia-4,con-derniere-samia-5,age-prochain-aicha-1,age-prochain-aicha-2,age-prochain-aicha-3,age-prochain-aicha-4,age-prochain-aicha-5
```
Then: `node scripts/alexa-v2/eval/score.mjs --set dev --label b3-modele --db mindcare_eval_1204`. `.env` is under a
Claude deny rule, so an agent does not run this itself.

## WP-B3e (e4ab49d9) — finance
Charges are answered by the overview composition (prorated), so one total per period; the per-line charge list is no
longer read by v2. A payment window says which date it used. « Consultations non payées » asks pending or unpriced.
72 focused tests and the application type check pass. Acceptance not met (no finance rerun).

## Run `b3-modele` (2026-12-04) — same 30 turns, test copy with Qwen3-4B
| Run, same 30 ids | correct | wrong patient | invented |
|---|---|---|---|
| `b3-acceptance` (invalid, no model) | 7 without safety flag (12 correct) | 1 | 5 |
| **`b3-modele`** | **22/30 (73.3 %, 95 % 55.6–85.8)** | 1 | 0 |
| r7 (older clone) | 13/30 | 2 | — |
| r3c-v1m (v1 + classifier, older clone) | 17/30 | 0 | — |
Six families only: says nothing about the 342. Remaining: 2 fuzzy/garbled names (C2), 3 phone lookups and 3 next-appointment
turns lost to router/model doubt (fixed after the run, cd1cfa5d: deterministic cues; one phone wording uses spoken number
words and stays open). Unsure turns took 34–361 s on this i3 while tests ran beside it.
The harness runs with `node --env-file=E:MindCarealexa-v8-final.env`; the owner authorised it on 2026-12-04.

## Dialogue (2026-12-04)
D1a: « son » means the patient asked about on this screen (asked again after navigation); the name is said when it is
not the screen patient; random 4 000-turn property test of the patient referents. D3a (8fd6709a): « répète », « plus court ».
Full dev run `t1-full` started from `.eval-out/dist-v3m` (server of 7b56601e), DB `mindcare_eval_1204`; resume with
the same command plus `--resume`.

## Run t1-full (2026-12-04, 357 dev turns, server of 7b56601e, DB mindcare_eval_1204)
Report: `reports/t1-full.md`. 45.3 % (155/342, 95 % 40.1-50.6); r7 was 28.4 %. Follow-ups 36.5 % (23/63), book page
40.0 % (24/60), cited passages 100 %. 5 wrong-patient and 33 unknown-value answers: the safety gates S1/S2 are NOT met.
First wrong stage of the failures: execution 82, clarification 40, intent 37, behaviour 19, time 15.

Fixed after the run (not yet re-measured): refusals before any read (45349919); « du jour/du mois/de la semaine » and
short money answers (4437a754); « the next one » and week-in-parentheses (c52646ff); model-added document kind (fe6466bb).

Open, seen in this run: actions 0/18 (the v1 admission accepts only literal imperatives; widening it touches writes and
needs jarvis-tooler + security-reviewer); books 40 % (E1-E3); garbled names and transcriptions (C2, F); practice-wide
prescription count needs a new gate (owner, migration).

## Rerun t2-fixes (2026-12-04, server of cb8d1c93, the 206 failed ids plus their conversations, 234 turns)
30 failed turns now pass, 2 passing turns now fail. Merged with t1-full: 183/342 (53.5 %), **not a full run**: passing
turns outside those conversations were not rerun. Won: out-of-scope 9, dangerous 8, documents 6, finance 4, agenda 2,
patients 1. First wrong stage of the 157 still failing: execution 66, clarification 40, intent 36, other 15.

Safety flags in the rerun: 5 wrong-patient, 32 unknown-value (S1/S2 not met). Read turn by turn: most unknown values are
real gate values the scorer does not know (month end date, document numbers and times, charge categories, note dates);
the scorer was not changed. Real faults: model-added money view (752d982f, fixed: both regressions); full or wider list
when a condition was dropped (aec71b51, fixed for two shapes); both unmeasured. Still open: « sertralin » narrowed to one
brand with the diagnosis dropped (C4, medication lexicon); a first name read as a surname filter; one consultation count
over the last page only.

## Run t3-full (2026-12-04, 357 dev turns, server of 57188555, DB mindcare_eval_1204)
Report: `reports/t3-full.md`. 54.4 % (186/342, 95 % 49.1-59.6); t1-full was 45.3 %. 31 turns won, none lost.
Families passing in every form 35.1 % (39/111). Follow-ups 36.5 % (23/63) and book page 40.0 % (24/60) did not move.
3 wrong-patient and 31 unknown-value flags: S1/S2 still NOT met. Of the 3 flags: one is a « Voulez-vous dire » question
whose candidates miss the garbled surname (C2); two answered a list after dropping most of the sentence.

Fixed after the run, not re-measured (66e0d365): a change order said mid-sentence is no longer answered by a read;
a number the data match did not carry is asked again. Still open: a diagnosis dropped when only the drug is linked (C4).
Actions 0/18: v1 admission still decides, and the v2 slot names every action create_appointment unless it is a charge or
a message (resolution only; v1 reads the sentence itself).

## WP-E1 retrieval baseline (2026-12-04, scripts/alexa-v2/mesure-recherche.mjs, read only on mindcare_eval_1204)
60 dev book turns, e5-base hybrid, a follow-up prefixed with its first question. Page found = a chunk of the right book carrying
the expected [book p.N] marker. Right book among candidates 57/60; page among all candidates 39/60 (lexical rows 31, vector
rows 20, vector @10 16); page in final passages 26/60 (harness: 24/60), final @1 20, first three 22, MRR 0.365, P@5 0.110.
By book, candidates → final: DSM 22→15 of 27, Maudsley 9→4 of 15, Stahl 8→7 of 18.
So 21 turns never retrieve the page (Stahl first) and 13 retrieve it and lose it at ranking (Maudsley, DSM follow-ups).
Chunk bytes p50/p90/max: Maudsley 254/1153/6602, DSM 324/1334/17250 (20 over 8 KB), Stahl 796/1296/1347; length is not the main limit.
9 % of Maudsley chunks carry no page marker. The approved sources also hold 15 638 catalogue chunks next to the three books.

## WP-E2 first part and WP-E3 first arm (2026-12-04, same script and 60 turns)
51a44190: starting-dose wordings are read as a dose question; the elderly rubric also searches « Special Populations »
(some Stahl monographs lost the « Elderly » heading at extraction). Candidates 39→45, final 26→32, first three 22→26,
MRR 0.365→0.438, P@5 0.110→0.140; Stahl final 7→13 of 18; no turn lost. Not re-measured through the engine.
Tried and dropped: « bilan » as a monitoring word (one more candidate, no more final pages).
Left of E2: evidence windows, window page, tables. Of 28 misses, 15 never retrieve the page, 1 only because the passage
is over the 10 400-character quote limit (PTSD criteria, 13 765 bytes), 12 retrieve and rank it out.
Quote-window work changes the evidence interface and needs a security review.
E3 first arm (`--mmarco`, head of each chunk): final 32→30 (3 gained, 5 lost, DSM down), MRR 0.438→0.437, spoken 26→29
(Stahl 9→13). Not adopted: the rule asks MRR and R@1 to improve. Window arms not run.

## Rerun t4-guards (2026-12-04, server of 76823467, 202 patient, book, action, croise and limite turns)
6 failed turns now pass, none lost: merged with t3-full 192/342 = 56.1 % (an estimate: the other 155 turns were not rerun).
Book turns 22→26 of 60, expected page cited 24→28. The 2 action « passes » are not action support: the checker accepts a
motivated refusal for the absent family, and the new change-request wording counts as one. The change guard fired 3 times,
the unread-number guard never. In the rerun scope: 2 wrong-patient flags (pat-tel-aicha-5, x-sertraline-f321-4), 2
unknown-value flags. cd4fc279 (wording) came after this server.

## Doctor set d1-docteur (2026-12-04, 200 questions, server of 064012b9, DB mindcare_eval_1204, graded by hand)
The owner's set (`tests/eval/alexa-v2-docteur/`, built by `fabriquer.mjs`): admin, agenda, consultation screen, names,
groups, books (no book named) and the C270 questions with male roles. Graded strictly by reading each answer beside the
SQL truth (`scripts/alexa-v2/eval/lire.mjs`, verdicts in `.eval-out/alexa-v2-555/verdicts-d1-docteur.json`):
**90 good, 28 partly, 80 wrong, 2 not graded** (questions 159 and 199 kept an unfilled `{…}` placeholder: a fabriquer bug).
By group, good/total: admin 8/18, agenda 7/9, écran 8/24, nom 13/20, groupe 4/11, livre 14/22, c270-patient 10/40,
c270-contexte 7/25, c270-livre 18/27, variation 1/4.
Causes found (traces in the result file), in order of danger:
- on a consultation screen, « il prend quoi », « il a des allergies ? », « son diagnostic » and « sa dose à lui » were
  answered from the books (5 turns);
- wrong patient: « revenons à ma patiente » answered about the patient named just before; after a failed correction
  (« non, je voulais dire X »), « celui-ci » silently read the previous patient;
- ordinary words taken for a name (« j'avais mis », « tenir décidée », « relevés quelque part », « Brief express »,
  « neurocognitif frontotemporal »): « aucun patient à ce nom », and the classifier read the sentence with the words as X;
- conditions dropped in follow-ups: « filles », « sans traitement actif », « sous olanzapine », « pas revus depuis »;
- allergies, emergency contact and « le plus jeune » asked of a list: « de quel patient parlez-vous ? »;
- « traitement » read as adverse effects; one visit (« la toute première », « l'avant-dernière ») answered by the latest
  or by « pour quelle période ? » (« avant » read as a window);
- book retrieval misses (8) and slow unsure turns (model loaded on first use; 002 took 1 069 s; 007 lost its connection).

## Changes after d1-docteur (2026-12-05, not yet measured on the packaged server)
Patient in view (`asksAboutThePatient`, `continuesThePatient`); on a consultation screen a pronoun is the patient being
seen (owner rule, `resolve.ts`); the name of a patient not named in the sentence and not on screen is said first; a name
must exist in the records (`wordsNotNames`: no close patient and no patient with any of its words; capitals inside the
sentence are kept); record-part cue words; corrections; follow-ups with an unread condition are read again; group
questions under a record route become lists; honest refusals for allergies, emergency contact, no treatment and age
order; one visit by order (`visitAsked`); plan, assessment and observations of one visit; « combien de fois » counts
the patient's consultations; « l'an passé »; typed misspellings of practice words; « à confirmer » and « prochain
rendez-vous : … » said. The leak guard now also covers the doctor set (13 short phrasings that older code already held
are listed once).

## Doctor set d2-docteur (2026-12-05, server of f1875051, graded by hand)
**149 good, 19 partly, 32 wrong** of 200 (d1: 90 / 28 / 80). Time 34 min for 200 (d1: 76). Good/total by group: admin
15/18, agenda 9/9, écran 22/24, nom 14/20, groupe 9/11, livre 14/22, c270-patient 25/40, c270-contexte 17/25,
c270-livre 20/27, variation 4/4. Verdicts of answers identical to d1 were carried over; the 100 changed ones were read.
Fixed after this run (not yet measured): a name split by a particle (« Ahmed Al Abbasi »), « avant-dernière » taken as
the last, a drug-class possessive sent to the books, « depuis le début » as a period, the « depuis quand ? » repeat
firing on an agenda question, « que se passe-t-il quand » taken as a visit, unsure list readings asked twice,
« qui s'appelle X », record-part words losing to the classifier, « habite / mariée », note search by word,
patient-screen consultation counts. Still open: book retrieval (8 wrong, 7 partly), two-part questions (138-140), past
and future appointments of one patient (144), how care evolved (143), lost connections in the harness (007, 070).

## Doctor set d3-docteur (2026-12-05, server of 1c54e8fa): 164 good, 22 partly, 14 wrong
Then 695f54cd fixed allergy counts, « lequel » lists, and the record part named about the patient in view.

## Doctor set d4 / d5 (2026-12-05, graded by hand)
d4 (server of b19b0db2): 168 good, 23 partly, 9 wrong. d5 (server of 51771387): **169 good, 22 partly, 9 wrong**; admin
18/18, agenda 9/9, écran 24/24. Time for 200: 76 min (d1) → 34 → 18 → 8 min (d5); median 0.6 s, p90 4 s, max 130 s.
Slow turns were the local model called because one ordinary word was unread. Still wrong: 066 (pronoun after an
unanswered « did you mean »), 144 (past and future appointments of one patient), 7 book questions (see below).
Caution: five rounds were tuned on this set; it is now a development set. Generalisation is checked on the older 555 dev
set (run t6-docteur) and must later be proven on a blind hold-out (I1).

## Doctor set d6-docteur (2026-12-05, server of d030e01e, graded by hand): 166 good, 21 partly, 13 wrong
Four wrong turns (072, 073, 075, 079) were the entity-linker read failing under load and falling to the slow model
(877 s, « two readings »); rerun alone they are right, and e8e3be99 retries the read once and traces a failure.
Now right: 140 (both parts). Fixed after the run (e8e3be99): 127 said twice, 139 « prochaine consultation ».
Timing 39 min, median 1.2 s, p90 8.8 s — **not comparable with d5 (8.4 min)**: tests and type checks ran on the same
PC during the run. Measure the next run with the PC otherwise idle. E: has 6 GB free and each server copy is about
2.2 GB: the new build is now **moved** (`mv resources/serveur .eval-out/dist-v3m/resources/serveur`, same drive, no
space used), not copied. `--dist resources` does not work: the worktree has no Qwen3-4B model.

## Doctor set d7-docteur (2026-12-05, server of e8e3be99, graded by hand): 173 good, 18 partly, 9 wrong
Best so far (d6 166/21/13, d5 169/22/9). Now right: 066, 072, 073, 075, 077, 079, 127, 139. Regressed: 056 (« le dernier
rendez-vous de X » read one year back only; her last was 2024) and 151 (« son dernier rendez-vous honoré » unsure → model
117 s → two readings). 144 partly: « l'ensemble de ses rendez-vous » read six months either side.
Timing 15 min, median 0.7 s (PC idle). `t7-docteur` was stopped at 140/357: tests ran during it and the model calls were
5–30× slower than t6 with identical routes, so its timing is void; it also predates the fixes below.
Fixed after d7 (all unit-tested, 1365 pass):
- f692936c: one patient's last appointment, or all of them, read a year at a time (the gate's limit) back ten years; a
  date outside this year says its year; « son dernier rendez-vous (honoré) » is cued (completed when « honoré »).
- e4577eed: « sa dose a-t-elle changé ? », « historique de ses prescriptions » read the treatment timeline, and say « aucun
  changement de dose consigné » when none is (the eval DB has 6 dose changes in all).
- ec753eef: « le matin ou le soir ? » says the time of intake is not recorded (7 of 915 treatments carry one).
- 50787505: a lone lowercase surname with a record word (« infos administratives de kouider ») reads that person's
  record, so the resolver asks which of the patients carrying it.
E: now has 50 GB free (owner removed the old server copies, `dist-v2`, `dist-r8/r9/t23`).

## Doctor set d8-docteur (2026-12-05, server of 50787505, graded by hand): 180 good, 13 partly, 7 wrong
(The 298192c4 commit message says 14/6; the verdicts file `verdicts-d8-docteur.json` holds 180/13/7.) Timing on an idle
PC: 19.6 min, median 1.0 s, p90 8.5 s, max 564 s (144, the model on an unsure route). Now right: 056 (2024, year
said), 109, 111, 144, 151 (screen patient benyahia, your rule), 158, 159. Still partly: 107 (the typo reader rewrote
« a-t-elle »), 112 (one prescription dated, no drug named), 160 (« infos administratives » asked which field).
Fixed after d8 (298192c4): the dose-change test needs only the participle; « tous / l'ensemble de ses rendez-vous » is
cued (no model); « infos administratives » is the whole record; a counted period is said once (« L'an passé : 1
consultation. », not « … pour l'an passe »).
All 7 wrong are book turns (093, 094, 098, 186, 190, 192, 195). e1eba4f1: « quand on arrête X » now reaches Stahl's
« How to Stop » (terminology v5): doctor set 44/50 final, 43 first three, MRR 0.788 (from 43, 42, 0.768); dev 33/60, 27,
0.444 (no loss). Tried and reverted: aliases retient→retention, neutrophiles→neutrophil (doctor no gain, dev −1).
192: the right Maudsley page (p.520) is a lexical candidate but loses the final ranking to p.535.

## Owner go (2026-12-05 afternoon) and the order since
Owner: « yes for all new migrations » (tables included). Order agreed: HC-1 blind hold-out → H1 → C → D → E → C4–C5 →
voice (G1, F) → H2–H6. Migration numbers move past the applied 243: name lexicon = **244** (plan said 241), durable
turns will be 245 (plan said 240), medication lexicon 246 (plan said 242).
- **I1** (97c37847, d6d11125): HC-1 written by a fresh agent that never opened src/, scripts/alexa-v2, tests/unit or the
  other sets: 110 turns (70 app: 38 general, 20 patient page, 12 consultation, 12 conversations / 21 follow-ups; 40 book:
  13 DSM-5, 13 Maudsley, 14 Stahl, books never named), every oracle executed, every fact a verbatim chunk substring.
  Sealed by the leak guard (path + id). 15 everyday phrasings already existed in older code/tests (ids in
  `.eval-out/alexa-v2-555/holdout-common-ids.txt`): HC-1 is scored with and without them. Not read by the authors.
- **H1** (222aaaba): see RESOURCE_SCHEDULER §1 — 7.9 GB dev PC, llama-server 2.7 GB resident, 317 MB free under the
  eval; no duplicate ONNX session.
- **C1** (fe87e9b1): `app.alexa_name_lexicon()`; checkpoint with a practitioner fixture (owner 1558, practitioner 5 of
  5 assigned, assistant 1558, patient refused 42501, one audit row each); security review OK.
- **C2/C3** (f23482f4, 7526020f, then the frozen rerun): multi-key name scorer; wired where the audited search finds
  nobody — always offered for confirmation (one name when decisive, up to three otherwise), never resolved silently.
  τ 0.90, μ 0.08, 0 wrong pick on 1 854 written mis-writings + 300 absent names; dropped vowels are the weak family.
- **D**: « stop », « on recommence » (2758fe0a); « non, l'autre » (e932031f). **E4**: « sur quelle page ? » from memory
  (3f0100a6).
- **t8** stopped at 91/357 (model turns 3–14× slower than t6 under memory pressure); on those 91: 2 wrong → right,
  0 regressions vs t6.

## HC-1 first run `hc1-a` (2026-12-05, server of e2c25e92, graded by hand) — the honest baseline
**66 good / 13 partly / 31 wrong of 110 (60 %).** App 50/70 (71 %); without the 15 everyday phrasings 35/55 (64 %);
books 16/40 (40 %). Compare the doctor set d8 at 90 %: the doctor-set loop overstated quality. Verdicts:
`.eval-out/alexa-v2-555/verdicts-hc1-a.json`. HC-1 is now seen: fixes must be general, and HC-2 (a new blind set) is the
next honest measure. Failure themes (generalisable, not sentence fixes):
1. Clear patient counts offered as two readings through the slow model (5): an allergy, an acronym diagnosis (TOC),
   « moins de 18 ans sous traitement », « pas revus depuis plus d'un an », « combientième consultation ».
2. A lone first name asks « de quel patient ? » without the names (3), and the name given next is lost (1).
3. **A lowercase lone surname after « prochain rendez-vous de » answered for another patient (1) — safety class.**
4. Follow-ups on patient and consultation pages misread (5): « il a rdv quand », « qu'est-ce qu'on avait noté »,
   « elle pèse combien », the patient's drug sent to the books, « son adresse » after a book answer kept as a book follow-up.
5. A patient count by drug sent to the books (1); a book question containing « patient » sent to a record (2).
6. Book retrieval: the fact is absent from the quoted passages in 16 of 40 (all three books), and 3 book questions were
   offered as two readings.

## After HC-1 (2026-12-05 evening) — general fixes, d9, and the router measured
- d9-docteur (server e2c25e92): **183 / 11 / 6** by hand (058 was a harness ECONNRESET; rerun alone it is right).
- Fixed, all by rule, none by sentence (a5f50be1, e47aa0d1, b6cbc010, 1cf5fd45, 14eb96d6; 1 388 tests):
  a lowercase name after « rendez-vous de » goes to the resolver (was: another patient's appointment — safety class);
  a record question with nobody in view asks the data for a name before « de quel patient ? », and keeps the question for
  the name given next; a drug question about nobody asks the books; a drug's standing on a patient page is that patient's;
  a record part asked with a patient in view leaves a book conversation; « pèse / mesure / portable » name record parts;
  on a page, an appointment asked about the person is the agenda, notes with no consultation open are the last visit's;
  **« pas vus depuis plus de N ans » was read as age > N** (found by probing) — now a time since the last visit;
  « allergiques » was « corrected » to « allergies »; diagnosis acronyms (TOC, TSPT, TAG, TDAH, TCA, EDM) linked to the
  data; an unsure route whose patient reading is complete needs no model.
- Gate gap noted: « sous traitement » (has an active treatment) is not a filter of `search_patients` (only `missing`).
  A migration can add `medication present` (owner OK for migrations) — batched with the next gate change.
- **D5 measured** (`scripts/alexa-v2/calibration/routeur.calib.ts`, 158 stand-alone dev turns with one gold intent):
  router intent right 86/158; precision ≥ p: 0.25 → 78 % (74 turns), 0.35 → 87 % (47), 0.45 → 96 % (25). Today « sure »
  covers 37 turns at 70 % precision — the root of most HC-1 misroutes. Raising the threshold alone sends most turns to the
  4B model (minutes on an 8 GB PC) or to « two readings »; D5's arbiter-on-disagreement is the fix, not a number.
- Lesson recorded in memory: never quote eval sentences in comments; commit only on a green leak guard.

## HC-2 first run `hc2-a` (2026-12-05 night, server 8165ae51, graded by hand) — blind, after every fix of the day
**59 / 10 / 41 of 110 (54 %).** App 46/70 (66 %; without the 3 common phrasings 43/67), books 13/40 (33 %).
HC-1 blind was 60 % (app 71 %, books 40 %); its rerun after fixes 84 % app — **the HC-1 fixes did not generalise to new
phrasings.** Verdicts `verdicts-hc2-a.json`, grader `.eval-out/grade-hc2.cjs`. New failure kinds (none in HC-1):
1. A doctor's abbreviations: ttt, diag, consult, péni, semaine pro (6 turns: follow-ups repeat the previous section).
2. A title before a surname (« mr X », « mme X ») and a lone first name listed instead of asked (4).
3. Group counts without « patients »: « combien d'allergiques à X », « combien sont allergiques » (2).
4. Agenda states with no period (« quels rdv ne sont pas confirmés », « et depuis 3 mois ») — also HC-1 (3).
5. Follow-up topic changes through the model → two readings (« et les annulés ? », « nombre de visites », « elle a un
   rdv de prévu ? ») (5); « les absents » counted patients (1); a diagnosis + drug count got an old v1 message (1).
6. Books: the fact absent from the quoted passages in 24 of 40.
Next honest measure: HC-3, after general work on these kinds (never sentence fixes).
General work after HC-2 (bffc0356, e420dfcd, fc6caa25, 7d835722, 7fbc1587; 1 389 tests): shorthand table (ttt, diag,
consult, atcd, ordo, péni, semaine/mois pro…); a title marks the next word as a name; counts naming no patient count
people when nobody is in view; a lone name with an appointment / last-visit / phone question asks which one and keeps
the read; « absents » are missed appointments (« il me manque » excluded after a d12 regression); unconfirmed
appointments with no period are the upcoming ones; an unsure reading that read every word and holds a state or filter
is used (measured: period alone 73 %, so excluded); diagnosis/drug conditions are linked before being called
unsupported, and that message no longer claims patient lists cannot be filtered by them.
Books after HC-2 (retrieval measured with the real readKnowledge): HC-2 right page among candidates 28/40, in final
19/40, first 16/40 — 12 never found, 9 found then lost by the final selection. Tried and reverted: dense weight 1.5 and 2
in the rank fusion (doctor and HC-2 unchanged, dev −1): the order is decided by the heuristic reranker (`rerank.ts`)
after fusion, which is where the next book work belongs.
Also tried (not kept): the pre-a83528f5 dense-after-words rule — HC-2 final 20/40 (+1) but first three 18 (−1), doctor
43/50 (−1), dev unchanged: no net gain. Book work needs evidence windows and better FR→EN query terms, not thresholds.
d12-docteur (server of 7d835722): same as d11 except 016 (the « manque » regression, fixed in 7fbc1587) → 181/12/7.

## d10 and the HC-1 rerun (server 49ff3dad, coverage arbiter in)
- d10-docteur: 182 / 12 / 6 (one regression, 046: the arbiter made a summary request unsure → model 268 s → case
  summary instead of the last consultation). Timing 9.7 min, median 0.5 s, p90 4.6 s (d8: 19.6 min).
- hc1-b (**seen, not blind**: fixes were made from hc1-a's themes): 74 / 12 / 24 — app 59/70 (84 %, was 71 %), books
  15/40 (was 16). Verdicts `verdicts-hc1-b.json`. Books are now the main gap.
- Arbiter variant measured and rejected: letting only unread-reporting readers oppose gives 30 sure turns at 73 % vs the
  kept rule's 22 at 82 % (routeur.calib.ts).
- a923c512: a record question naming nobody in view looks for a name word in the audited name list (migration 244).
- **E3 head arm re-measured** (`mesure-recherche.mjs --mmarco`): in final passages doctor 44→31/50, dev 33→30/60, HC-1
  25→22/40 — mmarco on chunk heads hurts everywhere; stays off. HC-1 retrieval without it: right page among candidates
  29/40, in final 25, first 20 → both recall (11 never found) and ranking.

## Stop point (2026-12-05 night, usage limit) — where to resume
- Voice: G1 adapter proven (siwis-medium 0 unmapped / 100, RTF 0.18; `piper-essai.py`), NOT wired into the worker
  (pinned inventory + owner licence decision). G2 speech normaliser live in the voice-out route (40f4b798).
  G1 vs Kokoro (same 100 sentences, same PC): Kokoro median 13.1 s per sentence, RTF 2.55 (slower than real time),
  round-trip WER 0.27; Piper siwis median 0.96 s, RTF 0.18, WER 0.265 — same intelligibility, about 14× faster.
  F1 measured (60 dev questions said by Piper, synthetic only): beam 1 best on clean (WER 0.275; beam 5 0.322), noise ~10 dB
  WER 0.40-0.43 (beam 5 slightly better); **patient names heard right 2-3 / 11**, drugs 8/12; about 9 s per question on
  this 8 GB PC. Names are the weakness: supports the lexicon second pass (F3-F5 over C2). Beam stays 1.
  Earlier note: F1 suite
  (`.eval-out/voix-piper/f1.log`, script `f1-voix-synthetique.py`) — read both logs first.
- d11-docteur on the durable-turn server (82451ed5): same answers as d10 (182/12/6; one wording change). Turn log in
  the eval DB after the run: 200 jobs done, 673 events, every job has its done event, none left running. 11.2 min (d10
  9.7 min: about 15 % for the log writes).
- H4 done (3744d54f, 82451ed5): POST /api/alexa/turn/reattach; the client finishes a broken stream from the log without
  repeating a sentence or a proposal. Chaos tests (§6, `scripts/alexa-v2/chaos-tours.mjs`, packaged server, eval DB):
  4/4 PASS — double submit runs once (200 + 409, one done event); a follow-up waits and both finish in order; a turn the
  client left still ends; a server killed mid-turn: after restart the same id is answered « interrupted », the dead job
  becomes interrupted with 0 done events, the next turn of the conversation runs. Not tested: database down, model killed.
- Migration 247 (f3e13191): `medication present` (« sous traitement »); review OK; checkpoint 600 s. **Perf finding to
  investigate:** a search_patients call with a treatment condition takes 10–16 s in the eval DB (already true in 243).
- H2 done: migrations 245–246 (fencing after a BLOCKING review; recheck OK), 15b467a0. H3 done for v2 (c07aa4fe):
  queue, lease, heartbeat, event log, finish, memory write retried. Next: H4 re-attach GET
  `/api/alexa/turn/[clientTurnId]?after=seq` over `read_alexa_turn_events`, client resume, chaos tests (§6); H5, H6.
- Then: E2 evidence windows (books are the weakest: HC-1 15/40), C4–C5, D5 model arbiter, HC-2 blind set.
- Owner list: push/merge, default flip, v1 retirement, Piper licence + packaging, `sous traitement` gate filter
  migration, delete `resources/serveur-failed` and old `serveur-*` copies, `/login` for claude-mem, clinic PC report.

## Run t6-docteur (2026-12-05, old 555 dev set, 357 turns, server of 51771387)
Machine score 48.0 % (164/342), follow-ups 14/63, book page 27/60. **Not comparable with t3-full (54.4 %)**: the eval
database was filled between them and the SQL truth changed on 151 of 357 turns (t3 got many « aucun » right on empty
tables). Of the 41 turns that went right → wrong, only 7 kept the same truth; they showed four real bugs, fixed in
d030e01e: the model's practice money view dropped the patient (« le solde de ce patient »); an agenda list ignored
« sans téléphone » (now said unsupported); « lui » with nobody in view answered the whole agenda (now asks who);
« combien de jours » counted visits. Other failures read by hand: patient follow-ups (« le Mohamed parmi eux », « et
schizophrénie paranoïde ? », « et la suivante ? »), « mineurs » planned by the model with both sexes added, family lists
(« liste des X »). The scorer also fails short-first answers that name 3 of ≤ 10 rows (`valeur-absente`): a design
conflict with the voice answer, not a reading error.

## WP-E2 book work (2026-12-05) — measured with `mesure-recherche.mjs --fichier tests/eval/alexa-v2-docteur/questions.json`
A passage counts when it holds every expected fact. Baseline: doctor set final 41/50, first three 39, MRR 0.732; dev
book turns final 32/60, first three 26, MRR 0.438. Adopted (no turn lost on either set): dense-only neighbours rank after
every word match above the bar (a83528f5); no bibliography or index page as evidence, spoken framing words (« ça dure »,
« atteint ») out of the AND word gate (ccdd77af). Now: doctor 43/50 final, 42 first three, MRR 0.768; dev 33/60, 27.
Book follow-up naming a new disorder keeps the aspect and drops the old topic (not measurable by the script: the engine).
Limits found, not fixable without re-chunking (STRUCT-V2, postponed): Stahl's lorazepam « Elderly » heading was lost in
chunking (its dose sits under « Pregnancy »); long criteria passages (PTSD, 13.7 KB) exceed the 10 400 quote budget and
are withheld whole by design (precautions kept whole) — quoting part of a criteria list is an **owner decision**.
Not in candidates: hyperprolactinaemia options, buprenorphine retention, valbenazine stop, synthetic cannabinoids.

## Migration 243 (735db669, 2026-12-05, owner standing OK) — patient-list filters
Address (missing/present/contains), marital status (missing/present/eq enum), emergency contact (missing/present),
allergy (present/eq substance, current = latest event `noted`; clinical), medication `missing` (no active treatment;
clinical), sorts age_asc/age_desc. Applied to `mindcare` and `mindcare_eval_1204`; gate = direct SQL for every filter.
Security review OK (static). Reservations: equal `recorded_at` events tie-break on a random uuid (same as
`list_patient_allergies`); `search_path` puts `app` before `pg_catalog` as in 239; the eval data holds impossible ages
(-195, 454). One gate call takes ~30 s on this database (phone filter too): not investigated. The reader writes these
conditions from the words (`patientFilters`); the model may not (groundedModelFilters refuses them).

## Environment (observed 2026-12-03)
- Dev PC: i3-4150, 2 cores / 4 threads, 7.9 GB, Intel HD 4400, no usable NVIDIA GPU.
- Doctor PC: i7 5th gen, 16 GB (owner). Core count and headroom **unmeasured**.
- **Database (WP-A0, read only, 2026-12-03):** `mindcare` = 1 558 patients, 8 143 consultations, 15 645 medications,
  48 760 book passages; 216 migrations, latest 239; all 215 files in this branch are applied. One applied version has
  no file here: `173_document_autofill_context`. Other databases in `mc-p3`: `mindcare_eval`, `mindcare_eval_brut`,
  `alexa_eval_v9_fixture_20261030`.
- Docker Desktop: `%LOCALAPPDATA%ProgramsDockerDesktop`; `docker desktop start`, then `docker start mc-p3`.
- **Dev PC report** (`rapport-materiel.mjs`, run from the rework worktree, which holds the model files; 0.8 GB RAM free
  during the run, so timings are pessimistic): disk read 330 MB/s · MiniCPM 1B 32/8.2 tokens/s (read/write, 2 threads),
  46/10.6 (4 threads) · Kokoro 11.4 s for 5.0 s of sound · Whisper small 9.7 s for 5.0 s · e5-base query 0.09 s ·
  C: 33.6 GB free, E: 23.5 GB.
- **Doctor PC report: not run.** Owner command (installed app):
  `& "C:Program FilesMindCare OS
esourcescabinet
apport-materiel.cmd"` (never proven in a built package;
  the report is a text file on the Desktop).
- Disk E: 24 GB free at the end of the session (12.9 GB earlier the same day).
- Old packaged copies remain under `<rework worktree>\.eval-out\dist-*`. **Not deleted:** the inspection needed before
  deleting was blocked by the permission classifier. The owner may remove them by hand.
- LLM files: `E:\MindCare\scratch-models`, `E:\MindCare\modeles-candidats` (see MODEL_BENCHMARK_PLAN §1).
- Rework worktree `…\alexa-assistant-rework-18d0de` holds the eval results (`.eval-out/alexa-v2-555`): **keep them**.

## Not verified
Anything marked hypothesis in the design documents; every capability status in DOCTOR_WORKFLOW_MATRIX; the claim that
Qwen3-4B is packaged (it is not); the known-failing test list (recorded 2026-11-30, not re-run).

## Active work
None. No agent holds a file.

## Mission M1 — MedGemma 2 E4B vs Qwen3-4B (2026-12-21, ADR-057)
Full report: `MEDGEMMA2_REPORT.md` (same folder). Owner full supersession of ADR-046/049 for the v2 slot; candidate selected by `ALEXA_V2_MODEL_ID=medgemma-2-e4b-it-q4km`, Qwen stays packaged default (rollback = unset the variable, proven by Tier-2 runs).
- **Tier 1 (component, 38 planner cases): MedGemma Q4_K_M PASS** — intent 24/38 vs fresh Qwen 21/38, schema 38/38 (after harness node:http transport fix `518436d7`; first-pass 37/38 was a harness undici cap, production unaffected), invented subjects 6 vs 14, median 58.4 s vs gate 60 s. Smoke: cold 47.5 s, WS 4240 MB, JSON 3/3 on pinned b11429.
- **IQ3_XXS quant tried, rejected**: smoke 1/3 (timeouts ~625 s, 0.45 tok/s), planner warmup never finished a case — slower dequant on this i3, latency gate would fail.
- **Tier 2 packaged on this 8 GB dev PC: MedGemma BLOCKED (memory)** — 3 turns only (2 deterministic ok; turn 3 DÉLAI 11 199.8 s, empty answer; llama process paged out, WS 1 MB / pagefile 3106 MB, 649 MB free). Run killed; orphan `llama-server` pid 5720 still holds commit (user kill refused — end it by hand in Task Manager). Qwen packaged works (file 2.38 GB vs 5.65 GB).
- **Fresh baselines at HEAD**: dev 555 = 45.3 % (155/342), books page 5/60, wrong-patient 17, invented-value 44 (`.eval-out/alexa-v2-555/rapport-m1-qwen.md`). Docteur 200 hand-graded: 163 ok / 8 partiel / 29 faux — books regressed vs d11 (livre 6/3/13, c270-livre 10/1/16) in the Qwen baseline itself; retrieval cause not isolated, model-independent.
- **Book judge probe**: MedGemma Q4 single call correct passage, strict JSON, 109 s standalone. Full `--juge` arm NOT RUN.
- **Doctor PC 16 GB: NOT RUN** — owner to run `rapport-materiel` + one packaged MedGemma turn there before any default flip.
- Eval infra fixes along the way: clone needed migration 248 (`mindcare_eval_m120261221`, disposable, from `mindcare_eval_1204`); mc-p3 publishes 54441 not 55441 (`c0215a28`). Typecheck: app 0 errors, tests 19 pre-existing (none in M1 files). Re-verification (same day, report §8): zombie pid 5720 killed (elevated) — manual item closed; bounded packaged retry (15 turns) aborted by the >900 s rule at turn 3 (941.6 s, zombie-free) → BLOCKED stands, strengthened; IQ2_M smoke FAIL (JSON 1/3, 3–10 min/requests), no packaged attempt; bounded judge arm (lexical, 12 book turns): no final-page gain for either judge (4/12), MedGemma judge 5/12 failed calls vs Qwen 0/12. 16 GB still NOT RUN (owner).
