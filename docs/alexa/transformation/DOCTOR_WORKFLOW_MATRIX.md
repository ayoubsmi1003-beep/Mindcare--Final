# Doctor workflow capability matrix

Owns the per-capability contract. Related: ADR-048. Gate numbers = latest migration that defines the function (S).

**Status:** R gate and v2 reader present · G gate present, v2 reader missing or misaligned · N no gate (needs a
migration, owner) · W write (propose → card → confirm → execute → verify → audit).
**Every status is provisional until WP-B2 proves it with an oracle test on `mindcare`.** Nothing is "supported" before that.

## 1. Contract of one capability (filled by B2 in the registry)

question answered / not answered · gate and SQL source · RLS behaviour · required and optional filters · time axis
and window limits · null meaning · aggregation · sort · pagination · empty vs not recorded · BLOCKED on no right ·
FAILED on error (one retry on 40001/40P01 only) · ambiguity policy · output (spoken, screen) · tests.

## 2. Matrix

| Moment | Capability | Gate (mig) | Status | Context | Ambiguity / failure |
|---|---|---|---|---|---|
| Open | today's agenda, first patient | `list_agenda` (235), `dashboard_today` (188) | R/G | — | — |
| Open | unconfirmed, cancelled appointments | `query_alexa_records` (186) | G (cancelled hidden by default) | date | "annulés ou non confirmés ?" |
| Open | outstanding payments, workload | `search_patients` (239), `get_analysis_overview` (208), `list_medication_workload` (211) | G | period | "non payé": pending or unpriced? |
| Open | who needs attention | `list_aftercare_radar` (237), `list_internal_messages` (178) | G | — | — |
| Prepare | next / previous appointment of a patient | `list_agenda`, `query_alexa_records` | G (windows to build) | patient | — |
| Prepare | patient summary, case story | `get_alexa_case_summary` (121), `get_alexa_clinical_context` (167) | R | patient | NOT_RECORDED said |
| Prepare | missing administrative information | `search_patients` | R | — | — |
| Consult | identity of the current patient | `get_patient` (020), `consultation-context.ts` | R | page | — |
| Consult | administrative fields (phone, secondary phone, address, birth date, age, sex, marital status, ID card, record number, emergency contact) | `get_patient` (020) | R (B3c1) | patient | the field named in the words is read; absent said « non renseigné » |
| Next | who is behind a written phone number | `comm_matcher_patient` (116) | R (B3c2, oracle not run) | — | 10 candidates at most, never one answer; the doctor links; spoken digit forms not read |
| Consult | previous consultations, last visit | `query_alexa_records`, `list_patient_timeline` (078), `get_consultation` (026) | G | patient | ordinal |
| History | note content and sections | `query_alexa_note_sections` (162) | R (B3b) | patient, period, consultation | 5 fields a page, 1 200 characters a field; NOT_RECORDED said; no free-text search yet |
| History | diagnoses as documented | clinical context | R | patient | never inferred |
| Medication | current treatment, history | `list_patient_medication_timeline` (211) | R | patient | "actuel" vs "la dernière fois" |
| Medication | past prescriptions (not documents) | to identify | G/N | patient | UNSUPPORTED if none |
| Medication | allergies, adverse events, adherence, measurements, scales | `list_patient_allergies/adverse_events/adherence/measurements` (213), `get_alexa_consultation_scales` (194) | R | patient | — |
| Compare | two visits or two prescriptions | two reads, deterministic diff | N (code only) | patient | — |
| Record | dictation into a field | dictation path | W | consultation | read-back |
| Documents | issued documents, content | `query_alexa_records`, `get_document` (061) | G | patient | documents ≠ prescriptions |
| Appointments | waiting room, arrived, late | `reception_board` (235) | G | today | — |
| Appointments | book, move, cancel | `prepare_action` → `jarvis_actions` | W (0/18 in r7) | patient, date | ask slots one by one |
| Payments | status of a patient, day or month totals, charges | finance reads, `get_charges_list` (190) | G (two charge rules) | period | axis said aloud |
| Close | consultation status, unsigned notes | `get_consultation`, `query_alexa_records` | G (definition gap) | — | — |
| Next | quick lookup of another patient; previous patient | `search_patients`; memory | R / new | — | identity rules |
| Practice | counts, revenue, distribution, comparisons | `get_analysis_overview`, finance reads | G | period | — |
| Practice | patients by diagnosis or drug | `search_patients` (239), `alexa_link_entities` (239) | R (new) | — | — |
| Practice | marital status, city, profession, visit frequency | none | **N** | — | UNSUPPORTED + nearest |
| Books | passage, criteria, drug information, compare passages, follow-up, page | `search_knowledge_lexical` (123), `search_knowledge_vector_v2_768` (191) | R/G | topic | insufficient evidence |
| Any | repeat, shorter, more, why this answer | memory, provenance | new | — | — |

## Gaps confirmed in the v2 code (B2a, `v2/registry.ts`; source reading, not yet a database proof)

- **Retracted:** the notes section is not a gap. The history answer quotes note excerpts verbatim. (`query_alexa_note_sections` is still unused.)
- Timeline asked → was answered with consultations; now said unavailable (B2b). `list_patient_timeline` is still unused.
- Aftercare « brief » and « briefing » → was the radar list; now said unavailable (B2b).
- One appointment of a past window was answered « none »; now said unavailable (B2b). B3a now picks the next, last or first appointment (unit-tested with a fake agenda; not proven on data).
- Past prescriptions: B3d reads them from the medication timeline for one patient (dates and line counts, **no drug names or doses**); practice-wide is said unavailable. Not proven on data. Message drafts: always unavailable.
- Medicine catalogue reads nothing without a search word.
- Settled (B2c): « the last consultation » is right — the gate sorts newest first (mig 186).

## Proven by `scripts/checkpoint-alexa-reads.sql` (d958ddbf, owner role, counts equal to direct SQL)

Consultations (all, open, closed, unsigned) · documents (issued, draft) · payments (rows, pending, collected, amounts,
unpriced) · agenda (next year; past no-shows) · patients (active, sex missing, phone missing) · allergies of one patient.
Assistant: refused on consultations, documents, finance; allowed on the agenda.
**Not proven:** row-level scoping between practitioners; ordonnance and voided documents (no row); date-window
consultation counts; patient filters beyond the two above; other patient sections; application and finance views; books.

## 3. Excluded on purpose

Diagnosis suggestion, free-form clinical advice, dose recommendation not quoted from an approved book, any write
without a card, any unaudited read, anything that sends data off the machine.

## 4. Known semantic traps (settled by B3 with oracle tests)

collected (`collected_at`) vs pending (`created_at`) · unpriced vs unpaid · two charge totals (settled by B3e: v2 uses the finance-overview rule; the per-line charge list is no longer read) · unsigned (settled by B2c: no definition gap) · agenda window ≤ 366 days ·
cancelled hidden by default · hard-coded `+01:00` in `v2/period.ts` and `v2/execute.ts` → Africa/Algiers.
