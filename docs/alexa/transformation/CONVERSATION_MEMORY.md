# Conversation memory and dialogue policy

Related: ADR-052, [RELIABILITY_AND_RECOVERY.md](RELIABILITY_AND_RECOVERY.md) (turn ordering).

## 1. Today (S/H)

`memoryV2` inside `jarvis_messages.outil` (mig 238, same user, same day, ≤ 8 h): focus patient, list ids, list spec,
last plan, book topic, rest lines, pending question. Follow-ups 7/63: inheritance mostly needs a leading "et".

## 2. Dialogue acts (deterministic rules + router; never the LLM)

new · follow-up · correction · clarification-answer · repeat · shorter · more · continue · elaborate · compare ·
topic-change · confirm · reject · stop · reset.

## 3. Referents, kept apart

| Referent | Set by | Rule |
|---|---|---|
| `page` patient | server-verified consultation context | changes only by navigation |
| `focus` patient | the conversation | another named patient replaces it |
| `resultPatients` | last result list | "le deuxième" |
| `textEntities` | a book passage or hypothetical | **never** resolved to records |

Asking about patient B while in consultation A: focus = B, page stays A; "et son traitement ?" → B.

## 4. Scopes

utterance · turn (plan, outcome, provenance, spoken and screen answer) · topic (intent family, TimeSpec, filters,
output, result ids and total) · focus · page · book (topic, evidence ids) · session. A topic expires on topic change,
reset or inactivity (value measured, start 10 min); the session on logout, role change or 8 h.

## 5. Slot operations: replace, inherit, reset

| Utterance | Replaced | Inherited | Reset |
|---|---|---|---|
| "et demain ?" | time | intent, filters, output, subject | — |
| "combien ont confirmé ?" | status filter, output=count | time, intent | — |
| "et pour Benali ?" | subject | intent, section | filters tied to the old subject |
| "non, je voulais dire les consultations terminées" | the corrected slot only | rest | — |
| "son traitement" | — | focus, else page | — |
| "lesquels ?" after a count | output=list | same request | — |
| "non, l'autre patient" | focus = other candidate of the last ambiguity | intent | — |
| "le deuxième" | subject = resultPatients[1] | intent | — |
| "compare avec la précédente" | previous item of the same kind | subject | — |
| "sur quelle page ?" | — | last evidence | — |
| new request with its own subject and intent | all | — | topic |

## 6. Invariants (property test D2: random 10–20-turn sequences)

1. `page` never changes without navigation.
2. No read uses a patient outside {page, focus, named, resultPatients}.
3. Expired scopes are never read.
4. A correction changes only its slot.

## 7. Repair

Ask the single missing or ambiguous slot, with options, once per turn. After a second miss, say plainly what is
missing. Never "reformulez" without saying what. Short commands (répète, plus court, plus de détails, continue,
stop, la suite) are handled before routing.

## 8. Persistence

Memory is written by `complete_jarvis_turn`. A failed write is retried and then reported (no silent loss).
Turns of one conversation run in order, so a follow-up reads its predecessor's memory.
