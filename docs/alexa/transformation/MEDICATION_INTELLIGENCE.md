# Medication intelligence

A drug name recognised is not a drug prescribed. Related: ADR-051, [ENTITY_RESOLUTION.md](ENTITY_RESOLUTION.md).

## 1. Sources

`app.medications` (S mig 009:53-65): `inn`, `brand_name`, `atc_class`, `form`, `strength`, `default_posology`, `source`,
`is_active`; trigram index on brand + INN. Existing helpers: `src/shared/alexa/medications.ts`, gate `search_medications`.

## 2. Lexicon

`app.alexa_medication_lexicon()` (function only, migration 242, **owner confirms**): INN, brand, form, strength, ids.
Phonetic keys built as in ENTITY_RESOLUTION §3 plus drug-specific folds (-ine/-yne, ph/f, z/s).

## 3. Mention parser (deterministic)

`{name, matchedAs: inn|brand, ingredient, strength{value,unit}?, form?, frequency?, route?, duration?,
negated: bool, temporality: current|previous|planned|unspecified}`.
Covers "matin et soir", "2 fois par jour", "arrêté", "ne prend plus", "depuis 3 mois", units mg/g/ml/gouttes.
Nothing absent from the utterance is filled in: a name never implies a dose.

## 4. Five separate operations

| Operation | Capability | Effect |
|---|---|---|
| mention | none | none |
| what is recorded now | `list_patient_medication_timeline` | read |
| what was prescribed before | timeline history / issued documents | read |
| prescription draft requested | document draft path | proposal only |
| confirm | confirmation card | write, after `confirmed_at` |

Whether past prescriptions (not documents) have a readable gate is **to verify** in B2.

## 5. Confusion safety

- Pairs generated from the catalogue by key distance, plus a short high-risk list that a clinician reviews (**owner**).
- Two plausible → ask "olanzapine ou … ?". A correction never silently turns one drug into another.
- The heard form is kept and can be read back.

## 6. Suite and metrics

≥ 100 confusion pairs (C5): exact name, ingredient, strength/form, **high-risk confusion auto-resolved (must be 0)**,
false correction, clarification rate.
