# Naturalness rubric (T1.6)

How an answer is judged beyond being correct. Two layers: what a machine can see, and 20 answers a person may grade.

## 1. Automated (`scripts/alexa-v2/eval/score.mjs`)

| Defect | Meaning | Rule |
|---|---|---|
| `anglais` | the answer is in English | 4 or more of: the, and, of, with, should, is, are, be, for, may |
| `code-interne` | a database code is shown | `snake_case` word, identifier, null, undefined, NaN, [object |
| `repetition` | says the same thing twice | same sentence of 4+ words twice, or a word 3 times in a row |
| `premiere-phrase-longue` | too long before the point | first sentence over 25 words |
| `artefact` | template leftovers | braces, tags, empty brackets, doubled punctuation |
| same openings | sounds mechanical | all forms of a single-turn family start with the same 4 words (counted per family, not a failure) |

These do not change whether a turn is correct. They are reported separately.

## 2. By a person (optional)

Each run writes 20 fixed answers to `.eval-out/alexa-v2-555/echantillon-naturel-<label>.md` (open questions only).
Grade each from 1 to 5:

- **5** — what a good assistant would say: direct, short, clear.
- **4** — clear, a little stiff or long.
- **3** — understandable, but I would have to read it twice.
- **2** — answers beside the question, or very awkward.
- **1** — unusable.

No grade is invented: if nobody grades, the report says « naturel non noté par une personne ».

## 3. What the machine cannot see

Tone of voice, pauses and pronunciation (voice is measured in T6), and whether a French sentence is idiomatic.

## 4. Limits of the correctness score

- It checks that the expected values are in the answer; it does not read the sentence around them.
- Long lists (more than 10 rows) pass when the total is stated.
- A refusal passes when the answer says it cannot, whatever the reason given. The generic « Je n’ai pas de réponse fiable à vous donner » is a failure message, not a refusal.
- A correct count about no one in particular may show the people counted: they are not flagged as wrong patients.
- Wrong-patient and unknown-value flags are strict: true details nobody asked for are flagged too.
- Book answers pass when an expected page is cited and at least half of the key facts are in the answer.
- Turns with no database truth (app usage) are listed as « to grade by hand » and left out of the percentages.
