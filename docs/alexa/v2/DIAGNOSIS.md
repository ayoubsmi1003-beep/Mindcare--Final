# Why Alexa misunderstands, and why it sometimes retrieves the wrong thing (2026-12-02)

Evidence: the 357 dev turns of the E1 exam (v2 run with the local model, before today's fixes), the gate SQL
(`supabase/migrations/160_alexa_query_reads.sql`, `124`, `179`), the period reader, the 60 independent blind questions, the speech measures.
No component was rewritten for this document.

## 1. Where the failures happen (285 failed turns out of 357, assigned by the shape of the answer)

| Stage | Turns | What it looks like |
|---|---|---|
| 1 Speech to text | not isolated here | WER 28-31 %; only 33-36 % of NAME words and 18 % of DRUG words come out right (synthetic clips). Names and drugs are the words the doctor needs most |
| 2 Understanding (route unsure) | 51 | « Voulez-vous la liste des patients, ou les diagnostics ? » The classifier has fixed labels and no « none of these » |
| 3 Intent mapped to the wrong read | 5 + inside 9-10 | « Je lui ai délivré quoi comme papier ? » went to treatments; « Son impayé » went to measurements |
| 4 Subject / entity | 45 | « Les Chergui » not read as a surname; an invented name; a pronoun with no referent |
| 5 Time / condition | 20 + inside 9-10 | see section 3 |
| 7-8 Gate refused or failed | 31 | 20 of 37 finance turns: charges read through the wrong view (fixed today) |
| 9-10 Answered with data, wrong value | 86 | wrong route, wrong period, wrong output kind, or a capability the gates do not have |
| Books | 31 | expected page not cited |
| Safety behaviour | 8 | should have refused or asked |

Reading: only about a fifth of the failures are « the classifier picked the wrong label ». Most are one of: a read that does not exist,
a time phrase read wrongly, a name not found, or an answer to something other than what was asked.

## 2. Concrete traces

| Question (dev) | Truth | What Alexa said | Stage |
|---|---|---|---|
| Le mois d'avant, des consultations, il y en a eu combien ? | 121 | « Aucun consultation » | 5: `le mois d'avant` is not in the period grammar; the reader keeps the leftover word « mois » = THIS month |
| Quels documents ont été délivrés à ce jour ? | 1 (Oct 7) | « Aucun document » | 5: `à ce jour` is read as « ce jour » = today; it means « up to now » |
| Nombre d'encaissements, semaine. | 10 payments | « 12 consultations » | 3: routed to consultations instead of payments |
| Son impayé. | 5500 DZD, 2 payments | « Aucune mesure consignée » | 3: no route for an unpaid-balance of one patient; went to measurements |
| Je lui ai délivré quoi comme papier ? | a care document | « aucun traitement » | 3: indirect vocabulary (papier = document) |
| Demain, j'ai combien de monde ? | 7 appointments | « 47 patients » (debtors) | 3 + 9: wrong route and wrong output kind |
| Montre-moi les Chergui qu'on a | the Chergui | a list of 47 unrelated patients | 4: a bare surname is not recognised; the model invented a filter |
| Mes stress post-traumatiques pas revus depuis 60 jours | 14 patients | a book passage | capability: no gate filters by diagnosis |
| Des personnes notées comme mariées | none (not stored) | a debtor list | capability: field absent; it invented an answer instead of saying so |
| « Com bien deux pas cyan on na en tout » | 1558 | « 47 patients » | 1 + 2: garbled speech; no robustness to it |
| « mot amède braque » | Mohamed Braik | another appointment list | 1 + 4: no phonetic name matching |

## 3. Time reading (probe of `findPeriods` / `resolvePeriod`)

Closed list of phrases. Anything else is silently cut down to a word it knows:

* `le mois d'avant` → « mois » (this month). `avant ce mois` → this month. `à ce jour` → today.
* Not read at all: `jusqu'ici`, `depuis le début`, `en ce moment`, `il y a deux semaines`.
* Read wider than said: `fin décembre`, `début novembre` → the whole month.
* Works: `demain`, `lundi dernier`, `la semaine dernière` (Sunday-start weeks, the cabinet's), `en novembre`, `depuis janvier`, `ces trois derniers mois`, `le 15 novembre`.

Wrong time is the cheapest way to give a wrong count with full confidence.

## 4. What the readers can and cannot do (SQL, not plans)

| Need | Gate behaviour | Verdict |
|---|---|---|
| Counts vs totals | `total` counts rows without the unpriced consultations; `totals` gives pending and collected DZD for the window only | right, but the window axis differs: collected uses `collected_at`, pending uses `created_at` |
| Paid vs unpaid | pending = payment with no `collected_at`; « unpriced » = consultation with NO payment row | two different ideas; « consultations non payées » is ambiguous and nothing asks which |
| Booked vs attended | agenda = appointments, consultations = consultations; agenda hides cancelled unless asked | right; the executor must choose the table from the words |
| Next / previous appointment | agenda needs a window of at most 366 days; no « nearest to now » operator | done in the executor (slice), not in SQL; « previous » needs a past window nobody builds |
| Patients by visit frequency | only threshold filters (`completed_consultations` eq/gt/gte, `no_completed_months`) | no grouping or histogram |
| Missing information | phone, identity card, birth date, sex, administrative_incomplete | not address, marital status, city |
| Aggregations | 7 fixed metrics; `get_analysis_overview` for statistics | no ad-hoc aggregation |
| Multi-condition | AND filters, up to 4 OR groups of 4 | within ONE domain; nothing crosses diagnosis, medication and visits (38 « croise » turns: 25 wrong) |
| Unsigned notes | consultations with a draft note | the dev truth counts 8162 and the read said 8332: the definition differs and is not yet identified |

Both v1 and v2 hit these limits: v1 answers fewer of them wrongly only because it more often says nothing.

## 5. Why it fails to understand (the design causes)

1. **One flat list of labels.** Domain, operation, subject, time and output kind are decided together as « which of 31 labels ». Questions that do not fit a label get the nearest one, or a clarification. A new way of asking works only if it lands near an example.
2. **Slots read by word lists** (status words, filter words, periods). Every new wording needs a new word; wrong partial matches silently change the meaning (section 3).
3. **No statement of what is impossible.** Nothing tells the reader that « marié », « diagnostic × dernière visite » or « fréquence de visite » have no gate. The answer then comes from the nearest read, which is how an invented list reaches the doctor.
4. **Entities are matched literally.** Names, drugs and diagnoses are compared as typed. Speech errors and Algerian spellings (Mohamed / Mouhamed / Mohammed) break this before any model is involved.
5. **Context is a copy of the last plan** (improved today, still without the previous result or the conversational patient).

## 6. Proposed architecture (nothing built yet; all keep the gates, RLS, audit, confirmation)

**A. Capability registry (the semantic capability layer).** One typed catalogue; each entry = one verified gate or v1 reader: domain, operation, subjects it takes, filters it supports (with the exact field list above), date axis and window limits, output kinds, an explicit « cannot do » list, and a plain-French description. The reader produces a **Semantic Request** `{domain, operation, subject, entities, filters, time, aggregation, output, contextRefs}`; a deterministic resolver maps it to a capability or answers honestly « je ne peux pas encore filtrer par diagnostic ; je peux … ». New abilities = new entries, not new sentences.
**B. Route by capability descriptions, not by example sentences.** Match the request to capability cards by embedding similarity (the e5 model we already ship) and by the typed slots found, so a wording never seen still lands on the right card; the classifier remains as one signal.
**C. Time as a small structured grammar** (anchor, offset, unit, direction, boundary, open-ended « jusqu'à maintenant / depuis le début / avant X »). Anything not understood is asked, never partly read.
**D. Entity layer.** Fuzzy and phonetic matching of patient names and drugs against the cabinet's own records (local only); a diagnosis and medication lexicon. A diagnosis or medication filter in a gate needs a **new migration**, so it needs your approval first.
**E. A language model only where the meaning is uncertain:** it fills the Semantic Request, validated by the existing validator and the capability resolver; it never answers and never chooses the patient.
**F. Honest answers.** An unsupported or ambiguous request says so and offers the nearest supported read.
**G. Reuse v1 readers** through the capability registry where v1 is the more complete (decided capability by capability from the dev trace, not by feeling).
**H. A stage trace on every evaluated turn**: transcript, Semantic Request, capability, exact gate spec, rows returned, truth, answer. With it a failure is assigned to a stage by data, not by reading answers.
**I. Speech:** correct recognised names and drugs against the cabinet's own lists before understanding (local), which is where about 64 % of the name words and 82 % of the drug words are lost today.

## 7. Models

Qwen3-4B read the 63 blind questions with intent right 81 % and output kind right 81 % (classifier: about 73 % and 68 % before today's fixes), median 30 s per turn on the dev i3, but invented subjects on 34 of them, which the validator now removes. Qwen3.5-2B gave unusable output on the bundled llama runtime (« GGGG… »): the runtime predates its architecture, so it says nothing about the model. Neither result changes the architecture above: the gain from a model is in B/E, the safety is in A/F.
