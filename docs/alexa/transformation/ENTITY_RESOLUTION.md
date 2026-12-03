# Patient identity resolution

Primary objective: **no silent wrong-patient selection on the defined suites** (gate S1). Related: ADR-051,
[TRANSCRIPTION_INTELLIGENCE.md](TRANSCRIPTION_INTELLIGENCE.md), [CONVERSATION_MEMORY.md](CONVERSATION_MEMORY.md).

## 1. Today (S)

`patient-resolver.ts` `resolvePatient`: `search_patients` → word rotations → paged ≤ 100 → exact full name +
`get_patient` check → archived → sound-alike (`phoneticKey`, Levenshtein ≤ 0.2) → trim an edge word.
Names are picked from text by capitals and word runs (`v2/slots` `nameIn`, `shared/alexa/patient-question`);
observed failures: opening capital read as surname, "Benchergui" for "Chergui". Keep the resolver, wrap it.

## 2. Lexicon

New audited gate `app.alexa_name_lexicon()` (function only, migration 241, **owner confirms**): returns
`(patient_id, first_name, last_name, archived)` in the caller's RLS scope, writes one audit row per build,
refreshed on revision change. Lives in server memory only; never sent to a model or written to a log.

## 3. Keys per name token (no single algorithm fits French and Algerian names)

| Key | Content |
|---|---|
| lexical | folded, accents removed |
| maghrebi | existing `phoneticKey` |
| french | é/è/ai/ei → E; ou/u; c/k/q/ck → K; ch/sh/tch → S; gu → g; mute h; doubled consonants; silent final s/t/d/x; ph → f |
| skeleton | consonants only |
| transliteration | data table (Mohamed/Mouhamed/Mohammed, Mehdi/Mahdi, …) |

Candidates come from an n-gram index over the keys; token order is free (reversed names); compound and
hyphenated names are matched both joined and split.

## 4. Two separate scores

**Identity** — weighted token alignment: exact > transliteration > phonetic > skeleton. Every spoken name token must
align; unmatched spoken tokens penalise.

**Context** — never creates a candidate; it only orders candidates that already pass the identity floor.

| Context signal | Permitted for |
|---|---|
| page patient | all reads |
| focus patient | follow-ups |
| today's agenda | agenda and preparation reads |
| identifier the doctor spoke (age, birth year, phone tail) | any read, when spoken |

Never signals: diagnosis, treatment, finance, any clinical value.

## 5. Decision

- auto-resolve: identity ≥ τ, margin ≥ μ over #2, and no other candidate shares the full key set;
- context breaks a tie only among candidates ≥ τ;
- otherwise ask, ≤ 3 names ("Mohamed Benali ou Mohamed Benaïssa ?");
- none ≥ τ → "aucun patient trouvé";
- same full name → always ask.

Every auto-resolved answer names the full resolved patient. Writes still require the confirmation card.
τ and μ are calibrated on the name suite (C3), then frozen with a hash.

## 6. Provenance and lifetime

Trace: `{span, candidates:[{id, identity, context}], decision, rule}` — ids only. A resolution holds for the turn;
memory keeps the **id** as focus patient, never the text.

## 7. Test families (written suite C3, spoken suite F1)

Similar surnames · similar first names · accents · missing vowels · wrong final consonant · ch/sh/k/q/c ·
Mohamed variants · compound names · reversed order · partial names · homonyms · absent name · name equal to a
common word · name at the start of a sentence.

Metrics: precision, recall, **wrong auto-selection**, clarification rate, false candidate insertion.
