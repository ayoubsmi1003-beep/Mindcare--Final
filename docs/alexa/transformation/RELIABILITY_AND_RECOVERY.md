# Durable turns and recovery

Related: ADR-055, ADR-052.

## 1. Today (S/I)

`claim_alexa_turn` (mig 189): `claimed|replay|pending|interrupted|conflict`; `interrupted` after a fixed 7 minutes.
The route answers **409** for `pending` (`turn/route.ts:46`), so a client cannot re-attach. Events are saved once at
the end, and a failed save is swallowed (`:123`). Nothing orders two turns of one conversation. `jarvis_messages` is
append-only for the gatekeeper. Nested caps: 1 h turn over a 20 min planner call (retried) over 15 s SQL.

## 2. Migration 240 (owner-approved; applied to `mindcare`; `db-migrator` then `security-reviewer`)

- `app.alexa_turn_jobs`: `client_turn_id` PK, `conversation_id`, `user_id`, `seq` (per conversation),
  `parent_client_turn_id`, `dialogue_act`, `state` queued|running|done|failed|cancelled|interrupted, `stage`,
  `attempt`, `lease_owner` (server boot id), `heartbeat_at`, `queued_at`, `started_at`, `finished_at`,
  `cancel_reason`, `failure_code`.
- `app.alexa_turn_events`: `client_turn_id`, `seq`, `kind`, `payload` (bounded; same content class as
  `jarvis_messages`).
- Owner-only RLS, `trg_audit`, no DELETE grant.
- Gates: `enqueue_alexa_turn` (idempotent), `lease_next_alexa_turn` (FIFO per conversation),
  `heartbeat_alexa_turn`, `append_alexa_turn_event`, `finish_alexa_turn`, `cancel_alexa_turn`,
  `read_alexa_turn_events(after_seq)`.
- `claim_alexa_turn` keeps its signature; `interrupted` = no heartbeat for 120 s or lease owner ≠ current boot.
- Add the tables to `docs/01-SCHEMA.md` in the same work package.

## 3. Rules

- **One running turn per conversation; later turns queue.** A follow-up never destroys the turn it depends on.
- **Cancel only on** stop, a correction of the running request, or an explicit replacement. Output of a cancelled
  turn is never shown or spoken.
- A new independent question while one runs is queued, and the doctor hears once that the first is finishing.
- **Re-attach:** `GET /api/alexa/turn/[clientTurnId]?after=seq` → state and events; speech resumes at the first
  unspoken `seq`.
- **Restart:** on boot, running jobs of another lease owner → interrupted; the client re-submits the same id as
  attempt + 1. Reads are idempotent; proposals are idempotent through `jarvis_actions`; a confirmed action is never
  re-executed.
- **Completion write:** `complete_jarvis_turn` retried 3 times; then job `failed` (`memory_write`) and the doctor is
  told the context was not saved.
- **Retries:** none for permanent errors; one for serialization/connection errors.

## 4. One voice request

wake → utterance → ASR → `claim_alexa_turn` + `enqueue_alexa_turn` → lease → stages with `heartbeat(stage)` every
10 s → verify → events and SSE sentences → `complete_jarvis_turn` → `finish_alexa_turn` → speech.

## 5. Timeout classes

| Class | Examples | Rule |
|---|---|---|
| endpointing | silence 700 ms, wake windows | keep |
| liveness | heartbeat 10 s, lease 120 s | replaces wall-clock cut-offs; heartbeat comes from the runner, not the model call |
| statement | SQL 15 s / 45 s | keep |
| hard safety cap | 30 min per turn | logged |

H3 classifies every existing constant into one class and removes the nested caps.

## 6. Chaos tests

Kill the server mid-turn · 15-minute inference · double submit of one id · stop during speech · follow-up while the
first turn runs · database down · model process killed. Expected: no lost request, no duplicate execution, no stale
speech.
