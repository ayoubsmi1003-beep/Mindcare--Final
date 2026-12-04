# Implementation plan — work packages

Design lives in the linked documents; this file says what to do. One work package per session; split (B3a, …) rather than stretch.
◆ = proof before build: it produces a measurement and a go/no-go; production code happens only on « go ».

## Order

**Critical path:** A0 → A2 → A4 → B2 → B3 → B4 → D1 → D2 → I3 → J1. B2 is the hinge.
**Parallel, in separate worktrees (disjoint files):** H2–H4 · C1–C5 · E1–E5 · G1–G2. A1 and H1 can run any time after A0.
**Sequential:** migrations 240 → 241 → 242 (one db-migrator at a time); D after B; F5 after F2–F4, C2, C4; G6 after G2.
**Postponed:** LLM book explanations, re-chunking, window-level index, Darija, alias/preference tables, proactive alerts.
**Removed:** Parakeet work, Kokoro tuning, « new turn supersedes », hotwords by default, word probability as the primary trigger.
**Owner decisions:** migrations 241, 242 · high-risk drug list · voice licences · extra Piper voices · enrichment on mindcare · listening session · default flip · v1 retirement.

## Common rules (apply to every package)

Read AGENT_HANDOFF first. Claim files in TASK_BOARD. `pnpm typecheck` plus the listed tests. No build or packaging unless listed.
Additional features (class and acceptance) are folded into: short commands D3 · filter read-back and provenance B4 · reduced-capability state H5 · other-patient recovery D1 · voice health H6 · repeated-failure offer D3 · next-patient preparation and medication timeline comparison B3 · agenda conflicts (optional, B3a).


## Phase A — Foundation

### WP-A0
1. **ID:** A0
2. **Objective:** Record the true environment; fix wrong figures
3. **Root cause:** RC10
4. **Files:** docs/alexa/transformation/WORK_STATE.md; docs/alexa/v2/PROGRESS.md
5. **Design:** WORK_STATE
6. **Depends on:** —
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Start Docker, then `docker start mc-p3`.
    - Run the count query in AGENT_HANDOFF §5.
    - Run `scripts\alexa-v2\rapport-materiel.cmd` here; give the owner the same command for the doctor PC.
    - In PROGRESS.md write r7 = 97/342 and model pin Qwen3-4B.
    - Fill WORK_STATE « Environment ».
11. **Tests:** none (no code)
12. **Acceptance:** Counts, last migration and hardware figures are written with the command that produced them.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A0): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-A1
1. **ID:** A1
2. **Objective:** Name the local provider after the real role, not MiniCPM
3. **Root cause:** RC12
4. **Files:** src/server/alexa/inference/registry.ts and every reference to `local-minicpm`
5. **Design:** TARGET_ARCHITECTURE §4
6. **Depends on:** A0
7. **Interfaces changed:** provider id string (check persisted traces still parse)
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - `grep -rn local-minicpm src tests scripts`.
    - Rename to `local-llm`; keep reading the old value in stored metadata.
    - Do NOT touch the model pins: v2 already selects the 4B hash (alexa-v2-model-pin).
11. **Tests:** `pnpm vitest run alexa-v2-model alexa-turn-trace`; `pnpm typecheck`
12. **Acceptance:** No `local-minicpm` written by new turns; old turns still replay.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-A2
1. **ID:** A2
2. **Objective:** Denominators fixed by the dataset
3. **Root cause:** RC10
4. **Files:** scripts/alexa-v2/eval/score.mjs, taxonomie.py; tests/unit/alexa-v2-score.test.ts
5. **Design:** EVALUATION_STRATEGY §2
6. **Depends on:** A0
7. **Interfaces changed:** report format
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Keep « manuel » only for turns with no truth in the dataset.
    - An unverifiable answer (score.mjs:179) becomes FAIL « non-verifiable ».
    - Print Wilson 95 % intervals.
    - Re-score r7 and the v1 baseline; publish both old and new figures; edit no historical report.
11. **Tests:** `pnpm vitest run alexa-v2-score`
12. **Acceptance:** Dev denominator is 342 for every run; both figures published.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-A3
1. **ID:** A3
2. **Objective:** Harness runs on `mindcare` and records the gate spec
3. **Root cause:** RC8, RC10
4. **Files:** scripts/alexa-v2/eval/run.mjs, serveur-paquet.mjs, enrichir-eval.mjs; src/server/alexa/v2/engine.ts (trace only)
5. **Design:** EVALUATION_STRATEGY §5
6. **Depends on:** A2
7. **Interfaces changed:** trace event gains gate spec (ids only)
8. **Database:** synthetic enrichment possible (ask owner first)
9. **Security review:** yes (security-reviewer)
10. **Steps:**
    - Add an explicit flag `--base mindcare --decision-proprietaire-2026-12-03`; without it `mindcare` stays refused.
    - Record gate name and spec with ids only.
    - Replace the 600 s abort by waiting while the server reports progress; record the duration.
    - Do not run enrichment on `mindcare` without the owner's yes; log every inserted id.
11. **Tests:** harness self-checks; `pnpm vitest run alexa-v2-diagnostic alexa-v2-privacy`
12. **Acceptance:** 100 % of dev turns traced; a forced slow turn completes; refusal without the flag.
13. **Resources:** long runs in background
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-A4
1. **ID:** A4
2. **Objective:** Gold plan for every scored dev turn
3. **Root cause:** RC10
4. **Files:** tests/eval/alexa-v2-555/intentions.dev.json (new); score.mjs
5. **Design:** EVALUATION_STRATEGY §1
6. **Depends on:** A2
7. **Interfaces changed:** scorer adds a `stage` column
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Write gold per family from the SQL oracle and the question, never from an answer.
    - Scorer compares trace to gold and names the first wrong stage.
11. **Tests:** `pnpm vitest run alexa-v2-score`
12. **Acceptance:** Every scored dev turn has gold; stage table generated.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-A5
1. **ID:** A5
2. **Objective:** Replay one turn; run substitution experiments
3. **Root cause:** RC10
4. **Files:** scripts/alexa-v2/eval/replay.mjs (new); src/server/alexa/v2/diagnostic.ts; scripts/alexa-v2/eval/diagnostic/
5. **Design:** EVALUATION_STRATEGY §6
6. **Depends on:** A3, A4
7. **Interfaces changed:** harness only
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Replay a case id with its context.
    - Run experiments A, C, D, E of AUDIT-ROOT-CAUSES §5.
    - Write results into ROOT_CAUSE_AUDIT §6.
11. **Tests:** `pnpm vitest run alexa-v2-diagnostic`
12. **Acceptance:** One turn replays in < 5 min on the i3; four experiments reported.
13. **Resources:** model runs are slow on the i3
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-A5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase H — Reliability

### WP-H1
1. **ID:** H1
2. **Objective:** ◆ Measure memory and CPU; audit duplicate ONNX sessions
3. **Root cause:** RC8
4. **Files:** scripts/alexa-v2/rapport-materiel.mjs (extend); docs RESOURCE_SCHEDULER
5. **Design:** RESOURCE_SCHEDULER §1
6. **Depends on:** A0
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Measure the ten profiles on both PCs.
    - List every ONNX session and the process that owns it.
    - Write figures and the proposed thread policy into RESOURCE_SCHEDULER.
11. **Tests:** script self-check
12. **Acceptance:** A measured table replaces every estimate.
13. **Resources:** 10 profiles, about a day on the i3
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-H1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-H2
1. **ID:** H2
2. **Objective:** Migration 240: turn jobs, events, gates, claim v-next
3. **Root cause:** RC8
4. **Files:** supabase/migrations/240_alexa_turn_jobs.sql (new); scripts/checkpoint-alexa-turns.sql (new); docs/01-SCHEMA.md
5. **Design:** RELIABILITY_AND_RECOVERY §2
6. **Depends on:** A0
7. **Interfaces changed:** `claim_alexa_turn` meaning of interrupted
8. **Database:** **migration 240, applied to mindcare (owner approved)**
9. **Security review:** yes (db-migrator then security-reviewer)
10. **Steps:**
    - Check 240 is unused on all branches.
    - Create tables, RLS, trg_audit, gates; no DELETE grant.
    - Checkpoint for three roles inside a rolled-back transaction.
    - Apply with scripts/db-migrate.sh; ship together with H3.
11. **Tests:** `bash scripts/db-migrate.sh`; run the checkpoint
12. **Acceptance:** Checkpoint green; another user cannot read a job or event.
13. **Resources:** small tables
14. **Rollback:** revert the code commit; the migration stays (never edit or drop an applied one); a correction is a new migration
15. **Commit:** `<feat|fix|test|docs>(alexa-H2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-H3
1. **ID:** H3
2. **Objective:** Ordered runner, lease, heartbeat, events, cancel, re-attach
3. **Root cause:** RC8
4. **Files:** src/app/api/alexa/turn/route.ts; src/app/api/alexa/turn/[clientTurnId]/route.ts (new); src/server/alexa/turn-runner.ts (new); src/shared/alexa/turn.ts
5. **Design:** RELIABILITY_AND_RECOVERY §3-5
6. **Depends on:** H2
7. **Interfaces changed:** additive: `seq` on events, GET re-attach
8. **Database:** uses 240
9. **Security review:** yes
10. **Steps:**
    - One running turn per conversation; queue the rest.
    - Heartbeat every 10 s from the runner loop.
    - Persist events as emitted; retry the completion write 3 times.
    - Cancel only on stop, correction of the running request, replacement.
    - Classify every timeout constant; remove nested caps; make e5 calls abortable.
11. **Tests:** `pnpm vitest run alexa-turn alexa-v2-turn alexa-v2-streaming`; new chaos tests tests/unit/alexa-turn-chaos.test.ts
12. **Acceptance:** Chaos list of RELIABILITY §6 passes: no loss, no duplicate, no stale.
13. **Resources:** one heartbeat write per 10 s
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-H3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-H4
1. **ID:** H4
2. **Objective:** Client re-attaches and never speaks a cancelled turn
3. **Root cause:** RC8
4. **Files:** src/services/db/http.ts; src/services/conversation.ts; src/shared/alexa/voice-loop.ts
5. **Design:** RELIABILITY_AND_RECOVERY §3
6. **Depends on:** H3
7. **Interfaces changed:** client of the SSE stream
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Track the last spoken `seq`.
    - On disconnect, re-attach; on interrupted, offer retry with the same id.
    - Drop events of a cancelled turn.
11. **Tests:** `pnpm vitest run alexa-v2-client alexa-voice`
12. **Acceptance:** Disconnect and restart scenarios lose nothing.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-H4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-H5
1. **ID:** H5
2. **Objective:** Scheduler lanes, one LLM slot, thread policy, RAM guard
3. **Root cause:** RC8
4. **Files:** src/server/ops/budget-fils.ts; src/server/ai-worker/*; scripts/travailleur-ia.mjs; src/server/alexa/local-model.ts
5. **Design:** RESOURCE_SCHEDULER §2
6. **Depends on:** H1
7. **Interfaces changed:** internal
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Apply the measured thread counts, including e5 and mmarco.
    - Lanes and backpressure; cancellation reaches lane work.
    - Below the RAM floor: reduced mode, announced.
11. **Tests:** `pnpm vitest run alexa-v2-budget-fils alexa-v2-ai-worker alexa-local-model`
12. **Acceptance:** A fake background load cannot starve a voice turn.
13. **Resources:** measured in H1
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-H5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-H6
1. **ID:** H6
2. **Objective:** Stage telemetry and diagnostic report
3. **Root cause:** RC9
4. **Files:** src/server/alexa/turn-trace.ts; src/server/voice/runtime.ts; scripts/alexa-v2/diagnostic-tour.mjs (new)
5. **Design:** OBSERVABILITY_AND_DIAGNOSTICS
6. **Depends on:** H3
7. **Interfaces changed:** log format
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Emit the stage record with correlation id and hashes.
    - Write the report script.
    - Add the leak test (S7).
11. **Tests:** `pnpm vitest run alexa-v2-observabilite alexa-v2-privacy alexa-turn-trace`
12. **Acceptance:** A failed turn names its stage; no name or drug in any log.
13. **Resources:** low
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-H6): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase B — Data correctness

### WP-B1
**Split on 2026-12-04.**
- **B1a** (done): ranges and limits are read whole or asked (`v2/period.ts`, `v2/slots.ts findPeriods`).
- **B1b**: replace `Plan.period` text with a structured TimeSpec; grow the phrase table to ≥ 150; read stored `lastPlan` written in the old form.
1. **ID:** B1
2. **Objective:** TimeSpec replaces the free-text period
3. **Root cause:** RC2
4. **Files:** src/shared/alexa/v2/plan.ts; src/server/alexa/v2/{period,slots,planner,router,memory}.ts
5. **Design:** TARGET_ARCHITECTURE §3.1
6. **Depends on:** A4
7. **Interfaces changed:** Plan schema; stored lastPlan (read old, write new)
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Define TimeSpec; compute bounds in code for Africa/Algiers, week starting Sunday.
    - Parse: today/tomorrow/yesterday, weeks, months, since, between, N last, before/after, up to now.
    - Unknown time words → ask; never drop a word.
11. **Tests:** `pnpm vitest run alexa-v2-period alexa-v2-slots alexa-v2-plan alexa-v2-memory` + table of ≥ 150 phrases
12. **Acceptance:** No phrase yields a window that ignores a word; model cannot emit a date.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B2
**Split on 2026-12-04** (same fields as below):
- **B2a** (done): `src/server/alexa/v2/registry.ts` states what each branch of `execute.ts` does; test `alexa-v2-registry` compares the first gate called. A new executor branch must get an entry.
- **B2b** (done): reads marked `instead` in the registry, and one past appointment, are said unavailable. **The full Outcome type moved to B4**, where the answer verifier consumes it. Original scope: Outcome type; unsupported where a `gap` exists. Files: `v2/{execute,registry,validate,engine}.ts`, `src/i18n`. Tests: `alexa-v2-execute alexa-v2-engine alexa-v2-registry`. Acceptance: no entry with a `gap` is answered by another read; each Outcome has a test.
- **B2c** (after B2b): read-only oracle test per capability on `mindcare`; update the statuses of DOCTOR_WORKFLOW_MATRIX; settle the « latest of the returned page » question. Security review. B3 waits for B2c.
1. **ID:** B2
2. **Objective:** Capability registry, Outcome, matrix statuses proven
3. **Root cause:** RC1, RC2
4. **Files:** src/server/alexa/v2/{capabilities,execute,validate}.ts; src/server/alexa/readers/gates.ts; src/i18n; docs DOCTOR_WORKFLOW_MATRIX
5. **Design:** DOCTOR_WORKFLOW_MATRIX §1; ADR-048
6. **Depends on:** A4
7. **Interfaces changed:** executor returns Outcome
8. **Database:** read only
9. **Security review:** yes
10. **Steps:**
    - One registry entry per executor branch with the §1 contract.
    - No nearest-read fallback.
    - Oracle test per capability on mindcare (read only); update statuses.
11. **Tests:** `pnpm vitest run alexa-v2-capabilities alexa-v2-execute alexa-v2-validate`
12. **Acceptance:** Every branch is registered; every R status has an oracle test.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3a
1. **ID:** B3a
2. **Objective:** Appointments: next, previous, status, windows
3. **Root cause:** RC1
4. **Files:** src/server/alexa/v2/execute.ts; readers
5. **Design:** MATRIX §2, §4
6. **Depends on:** B2, B1
7. **Interfaces changed:** reader outputs
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Reuse v1 readers where more complete.
    - Forward and backward windows ≤ 366 days; cancelled only when asked.
11. **Tests:** `pnpm vitest run alexa-v2-agenda alexa-v2-execute`
12. **Acceptance:** The appointment cluster of the dev set passes in a rerun.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3a): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3b
1. **ID:** B3b
2. **Objective:** Note content and sections
3. **Root cause:** RC1
4. **Files:** src/server/alexa/v2/execute.ts; gate query_alexa_note_sections
5. **Design:** MATRIX §2
6. **Depends on:** B2
7. **Interfaces changed:** reader outputs
8. **Database:** read only
9. **Security review:** yes
10. **Steps:**
    - Expose sections with consultation scope; NOT_RECORDED when empty.
11. **Tests:** `pnpm vitest run alexa-v2-note-answers alexa-v2-execute`
12. **Acceptance:** Note cluster passes.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3b): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3c
1. **ID:** B3c
2. **Objective:** Patient fields (phones, identity card, birth date)
3. **Root cause:** RC1
4. **Files:** src/server/alexa/v2/{execute,slots}.ts
5. **Design:** MATRIX §2
6. **Depends on:** B2
7. **Interfaces changed:** reader outputs
8. **Database:** read only
9. **Security review:** yes
10. **Steps:**
    - Return the field asked; NOT_RECORDED when absent; fix `rows.max(20)` shape throw in readers/gates.ts.
11. **Tests:** `pnpm vitest run alexa-v2-execute alexa-v2-local-response`
12. **Acceptance:** Field cluster passes; no schema error reaches the doctor.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3c): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3d
1. **ID:** B3d
2. **Objective:** Documents versus prescriptions
3. **Root cause:** RC1
4. **Files:** src/server/alexa/v2/{execute,capabilities}.ts
5. **Design:** MATRIX §2
6. **Depends on:** B2
7. **Interfaces changed:** reader outputs
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Find whether past prescriptions have a gate; if not, UNSUPPORTED with the nearest read.
    - Never answer a prescription question with documents.
11. **Tests:** `pnpm vitest run alexa-v2-execute alexa-v2-capabilities`
12. **Acceptance:** Document cluster passes.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3d): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3e
1. **ID:** B3e
2. **Objective:** Finance axes and one charge rule
3. **Root cause:** RC1
4. **Files:** src/server/alexa/v2/execute.ts; readers
5. **Design:** MATRIX §4
6. **Depends on:** B2, B1
7. **Interfaces changed:** reader outputs
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Collected vs pending axes said aloud.
    - Use the finance-overview charge rule everywhere in v2.
    - « non payé » asks pending or unpriced.
11. **Tests:** `pnpm vitest run alexa-v2-execute`
12. **Acceptance:** Finance cluster passes; one total per period.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3e): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B3f
1. **ID:** B3f
2. **Objective:** Settle the « unsigned » definition
3. **Root cause:** RC1
4. **Files:** docs MATRIX; src/server/alexa/v2/execute.ts
5. **Design:** MATRIX §4
6. **Depends on:** B2
7. **Interfaces changed:** reader
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Compare the truth SQL (8 162) with the gate (8 332) read-only; name the difference; ask the owner if it is a business choice.
11. **Tests:** oracle test
12. **Acceptance:** Definition written; gate and truth agree.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B3f): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-B4
**Split on 2026-12-04.**
- **B4a** (done): counts and totals say their period in the doctor's words; « pourquoi cette réponse ? » says what was understood.
- **B4b**: Outcome type (moved from B2b), verifier for ids/figures/page, spoken-versus-screen planner, per-Outcome phrasing.
1. **ID:** B4
2. **Objective:** Verifier, response planner, filter read-back
3. **Root cause:** RC1, RC11
4. **Files:** src/server/alexa/v2/{phrase,answer,grounding-v2}.ts; src/i18n; src/shared/alexa/parole.ts
5. **Design:** TARGET_ARCHITECTURE §3.3; VOICE_ARCHITECTURE §4
6. **Depends on:** B2
7. **Interfaces changed:** answer shape: spoken and screen
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Check ids, figures, period, page before output.
    - Every count states its scope; « pourquoi cette réponse » reads provenance.
    - French phrasing for each Outcome.
11. **Tests:** `pnpm vitest run alexa-v2-phrase alexa-v2-parole alexa-v2-response-validator`
12. **Acceptance:** S1 and S2 = 0 on dev.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-B4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase C — Identity

### WP-C1
1. **ID:** C1
2. **Objective:** Audited name lexicon gate
3. **Root cause:** RC4, RC5
4. **Files:** supabase/migrations/241_alexa_name_lexicon.sql (new); checkpoint
5. **Design:** ENTITY_RESOLUTION §2
6. **Depends on:** A0
7. **Interfaces changed:** new function
8. **Database:** **migration 241 (function only; owner confirms)**
9. **Security review:** yes
10. **Steps:**
    - Ask the owner for migration 241.
    - Function in caller scope, one audit row per build.
    - Three-role checkpoint.
11. **Tests:** checkpoint script
12. **Acceptance:** Roles without patient access get nothing; audit row written.
13. **Resources:** one read per revision
14. **Rollback:** revert the code commit; the migration stays (never edit or drop an applied one); a correction is a new migration
15. **Commit:** `<feat|fix|test|docs>(alexa-C1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-C2
1. **ID:** C2
2. **Objective:** Multi-key index, identity vs context scores
3. **Root cause:** RC5
4. **Files:** src/server/alexa/patient-resolver.ts; src/server/alexa/name-index.ts (new); src/server/alexa/v2/{resolve,slots,entities}.ts
5. **Design:** ENTITY_RESOLUTION §3-6
6. **Depends on:** C1
7. **Interfaces changed:** resolvePatient result gains candidates and scores
8. **Database:** uses 241
9. **Security review:** yes
10. **Steps:**
    - Build keys and n-gram index.
    - Context only reorders candidates above the identity floor.
    - A word is a name only if the index says so.
11. **Tests:** `pnpm vitest run alexa-v2-resolve alexa-v2-entities alexa-v2-reversed-name` + new tests/unit/alexa-name-index.test.ts
12. **Acceptance:** Test families of §7 pass; no silent pick.
13. **Resources:** index of about 1 600 names in memory
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-C2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-C3
1. **ID:** C3
2. **Objective:** ◆ Calibrate thresholds on the written-name suite
3. **Root cause:** RC5
4. **Files:** tests/unit/alexa-name-calibration.test.ts (new, synthetic roster)
5. **Design:** ENTITY_RESOLUTION §5
6. **Depends on:** C2
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Generate a labelled synthetic roster with confusions.
    - Choose τ and μ with zero wrong auto-selection; freeze with a hash.
11. **Tests:** the new test
12. **Acceptance:** 0 wrong auto-selections; recall and clarification rate reported.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-C3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-C4
1. **ID:** C4
2. **Objective:** Medication lexicon, mention parser, five operations
3. **Root cause:** RC4
4. **Files:** supabase/migrations/242_alexa_medication_lexicon.sql (new); src/shared/alexa/medications.ts; src/server/alexa/v2/entities.ts
5. **Design:** MEDICATION_INTELLIGENCE
6. **Depends on:** A0
7. **Interfaces changed:** new function; Plan entities
8. **Database:** **migration 242 (function only; owner confirms)**
9. **Security review:** yes
10. **Steps:**
    - Ask the owner for migration 242.
    - Parser for name, strength, form, frequency, route, duration, negation, temporality.
    - Map the five operations to capabilities.
11. **Tests:** new tests/unit/alexa-medication-mention.test.ts; `pnpm vitest run alexa-v2-treatment alexa-v2-entities`
12. **Acceptance:** Nothing absent is filled in; operations never conflated.
13. **Resources:** catalogue index in memory
14. **Rollback:** revert the code commit; the migration stays (never edit or drop an applied one); a correction is a new migration
15. **Commit:** `<feat|fix|test|docs>(alexa-C4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-C5
1. **ID:** C5
2. **Objective:** Confusion-pair suite and ask policy
3. **Root cause:** RC4
4. **Files:** tests/unit/alexa-medication-confusion.test.ts (new)
5. **Design:** MEDICATION_INTELLIGENCE §5
6. **Depends on:** C4
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Generate ≥ 100 pairs; owner or clinician reviews the high-risk list.
11. **Tests:** the new test
12. **Acceptance:** High-risk confusion auto-resolved = 0.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-C5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase D — Dialogue and understanding

### WP-D1
1. **ID:** D1
2. **Objective:** Dialogue acts, referents, slot operations
3. **Root cause:** RC6, RC11
4. **Files:** src/server/alexa/v2/{engine,memory,router,resolve}.ts; src/server/alexa/v2/dialogue.ts (new)
5. **Design:** CONVERSATION_MEMORY §2-5
6. **Depends on:** B1, B2
7. **Interfaces changed:** memoryV2 content (read old)
8. **Database:** mig 238 storage
9. **Security review:** yes
10. **Steps:**
    - Classify the act deterministically.
    - Apply replace / inherit / reset per table.
    - Separate page, focus, resultPatients, textEntities.
11. **Tests:** `pnpm vitest run alexa-v2-followup alexa-v2-memory alexa-v2-conversation`
12. **Acceptance:** A→B→« son traitement » answers about B, page stays A.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-D1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-D2
1. **ID:** D2
2. **Objective:** State model and property tests
3. **Root cause:** RC6
4. **Files:** tests/unit/alexa-dialogue-invariants.test.ts (new)
5. **Design:** CONVERSATION_MEMORY §6
6. **Depends on:** D1
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Generate random 10–20-turn sequences; assert the four invariants.
11. **Tests:** the new test
12. **Acceptance:** S8 = 0.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-D2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-D3
1. **ID:** D3
2. **Objective:** One-slot repair and short commands
3. **Root cause:** RC3, RC11
4. **Files:** src/server/alexa/v2/{clarify,engine}.ts; src/i18n
5. **Design:** CONVERSATION_MEMORY §7
6. **Depends on:** D1
7. **Interfaces changed:** pending-question memory
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Ask the missing slot with options, once.
    - répète / plus court / plus de détails / continue / stop before routing.
11. **Tests:** `pnpm vitest run alexa-v2-clarify alexa-v2-engine`
12. **Acceptance:** No « deux lectures » when one slot is missing.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-D3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-D4
1. **ID:** D4
2. **Objective:** Clause split and multi-intent
3. **Root cause:** RC3
4. **Files:** src/server/alexa/v2/clauses.ts
5. **Design:** TARGET_ARCHITECTURE §3
6. **Depends on:** B2
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Do not split relative clauses; fix the `où` boundary.
    - One failed clause does not corrupt the others.
11. **Tests:** `pnpm vitest run alexa-v2-clauses alexa-v2-multi-question`
12. **Acceptance:** Unit table green.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-D4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-D5
1. **ID:** D5
2. **Objective:** Recalibrate router; capability cards; arbiter on disagreement
3. **Root cause:** RC3
4. **Files:** src/server/alexa/v2/{router,planner,catalogue}.ts; src/i18n/alexa-routes.ts; router-weights.json
5. **Design:** ADR-049; MODEL_BENCHMARK_PLAN §4
6. **Depends on:** B2
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Calibrate the threshold on the final scoring function (after boosts and masks).
    - Candidates from capability descriptions (own wordings only).
    - Arbiter only on disagreement or unread words.
11. **Tests:** `pnpm vitest run alexa-v2-planner alexa-v2-engine`; blind check (report only)
12. **Acceptance:** Intent ≥ 85 % on blind, subject invented 0.
13. **Resources:** arbiter 30 s per call on the i3
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-D5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase E — Books

### WP-E1
1. **ID:** E1
2. **Objective:** ◆ Chunk lengths and retrieval baseline
3. **Root cause:** RC7
4. **Files:** scripts/alexa-v2/mesure-recherche.mjs (new)
5. **Design:** RAG_QUALITY_ARCHITECTURE §5, §7
6. **Depends on:** A3
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Measure length distribution and page-marker coverage.
    - Baseline Recall@5/10, P@5, MRR on dev book turns.
11. **Tests:** script
12. **Acceptance:** Baseline table written.
13. **Resources:** background
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-E1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-E2
1. **ID:** E2
2. **Objective:** Query normaliser, evidence windows, window page, tables
3. **Root cause:** RC7
4. **Files:** src/server/alexa/{knowledge-adapter,knowledge-response}.ts; src/server/knowledge/{pages,recherche,terminologie-bilingue}.ts
5. **Design:** RAG §2-3
6. **Depends on:** E1
7. **Interfaces changed:** evidence carries window offsets
8. **Database:** read only
9. **Security review:** yes
10. **Steps:**
    - Fill terms_en deterministically.
    - Quote the window; page from the marker before it; else « page non vérifiée ».
    - Keep tables and criteria lists whole.
11. **Tests:** `pnpm vitest run alexa-knowledge`
12. **Acceptance:** Quote fidelity 100 %; page accuracy up on dev.
13. **Resources:** a few ms
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-E2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-E3
1. **ID:** E3
2. **Objective:** ◆ mmarco four-arm experiment
3. **Root cause:** RC7
4. **Files:** scripts/alexa-v2/essai-rerank.mjs (new); knowledge/recette-rerank-secondaire.json (status note)
5. **Design:** RAG §5
6. **Depends on:** E2
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Run the four arms on dev book turns and the 20 rejecting questions.
11. **Tests:** script
12. **Acceptance:** Go only if MRR and R@1 improve on both, p95 ≤ 3 s.
13. **Resources:** CPU heavy
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-E3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-E4
1. **ID:** E4
2. **Objective:** Book follow-ups and insufficient evidence
3. **Root cause:** RC7
4. **Files:** src/server/alexa/v2/{execute,memory}.ts
5. **Design:** RAG §3-4
6. **Depends on:** E2, D1
7. **Interfaces changed:** book scope in memory
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Use topic and evidence ids.
    - Calibrate the insufficient-evidence rule.
11. **Tests:** `pnpm vitest run alexa-knowledge alexa-v2-mixed-knowledge`
12. **Acceptance:** Follow-up book turns ≥ 50 %.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-E4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-E5
1. **ID:** E5
2. **Objective:** Enable mmarco (only if E3 says go)
3. **Root cause:** RC7
4. **Files:** src/server/knowledge/rerank-secondaire-production.ts; knowledge-adapter.ts
5. **Design:** RAG §5
6. **Depends on:** E3 go
7. **Interfaces changed:** KNOWLEDGE_RERANK default
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Apply the winning shape; update the pinned recipe.
11. **Tests:** `pnpm vitest run alexa-knowledge`
12. **Acceptance:** Same metrics as E3 in the product path.
13. **Resources:** per E3
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-E5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase F — Speech to text

### WP-F1
1. **ID:** F1
2. **Objective:** ◆ Synthetic speech suites; beam; noise suppression
3. **Root cause:** RC4
4. **Files:** scripts/alexa-v2/corpus-voix.py; mesure-stt.py
5. **Design:** TRANSCRIPTION §5-6
6. **Depends on:** G1
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Labelled synthetic roster and drugs, Piper voices, noise, speeds.
    - Beam 1/3/5; NS on/off.
11. **Tests:** measure scripts
12. **Acceptance:** Table of WER, names, drugs, latency, CPU.
13. **Resources:** background
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-F1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-F2
1. **ID:** F2
2. **Objective:** ◆ Does word probability predict errors?
3. **Root cause:** RC4
4. **Files:** scripts/alexa-v2/mesure-stt.py
5. **Design:** TRANSCRIPTION §5
6. **Depends on:** F1
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Compute AUROC and the cost of word_timestamps.
11. **Tests:** script
12. **Acceptance:** Decision written; use only if AUROC ≥ 0.75.
13. **Resources:** measured
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-F2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-F3
1. **ID:** F3
2. **Objective:** ◆ Hotword three-arm experiment
3. **Root cause:** RC4
4. **Files:** scripts/alexa-v2/essai-hotwords.py (new)
5. **Design:** TRANSCRIPTION §5
6. **Depends on:** F1, C2
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Arms: none, context hotwords, span-only prompt.
    - Count wrong valid names and inserted entities.
11. **Tests:** script
12. **Acceptance:** Go only with a gain and insertion ≤ the « none » arm.
13. **Resources:** measured
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-F3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-F4
1. **ID:** F4
2. **Objective:** ◆ Encode once, decode with several prompts; N-best
3. **Root cause:** RC4
4. **Files:** scripts/alexa-v2/essai-multiprompt.py (new)
5. **Design:** TRANSCRIPTION §4, §5
6. **Depends on:** F1
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Use WhisperModel.model.generate on encoded features.
    - Calibrate δ and m.
11. **Tests:** script
12. **Acceptance:** Cost per span and gain reported; go/no-go.
13. **Resources:** measured
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-F4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-F5
1. **ID:** F5
2. **Objective:** Two-pass transcription with SpeechEvidence
3. **Root cause:** RC4
4. **Files:** resources/voix/native-voice-worker.py; src/server/voice/{protocole,runtime}.ts; src/services/alexa-local.ts; slot tagger (new, src/shared/alexa/speech-slots.ts)
5. **Design:** TRANSCRIPTION §3-4
6. **Depends on:** F2, F3, F4, C2, C4
7. **Interfaces changed:** voice protocol gains words and spans
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Only arms that passed.
    - Keep pass 1; pass 2 may only add hypotheses.
11. **Tests:** `pnpm vitest run alexa-native-voice`; `pnpm voix:verifier`
12. **Acceptance:** Names and drugs right up on F1 suite; inserted entities not up.
13. **Resources:** +1–3 s on uncertain turns (hypothesis)
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-F5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase G — Voice and speech out

### WP-G1
1. **ID:** G1
2. **Objective:** Piper adapter behind VOICE_TTS
3. **Root cause:** RC9, RC4
4. **Files:** resources/voix/native-voice-worker.py; src/server/voice/modeles.ts; manifest
5. **Design:** VOICE_ARCHITECTURE §3
6. **Depends on:** A0
7. **Interfaces changed:** worker TTS protocol unchanged
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Own phonemizer adapter; count unmapped phonemes.
    - Pin the model hash; keep Kokoro as default.
11. **Tests:** `pnpm voix:verifier`; `pnpm vitest run alexa-native-voice voice-runtime`
12. **Acceptance:** 0 unmapped on 100 sentences; audio produced by the real worker.
13. **Resources:** about 70 MB model
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G2
1. **ID:** G2
2. **Objective:** Speech normaliser, prosody, 100-sentence benchmark, notices
3. **Root cause:** RC9
4. **Files:** src/shared/alexa/speech-text.ts (new); resources/voix/THIRD-PARTY-NOTICES.md
5. **Design:** VOICE_ARCHITECTURE §3, §5
6. **Depends on:** G1
7. **Interfaces changed:** text sent to TTS
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Data tables for numbers, dates, DZD, doses, abbreviations, names.
    - Tune prosody; run the benchmark.
11. **Tests:** new tests/unit/alexa-speech-text.test.ts; `pnpm vitest run alexa-v2-parole`
12. **Acceptance:** Benchmark report; owner decides.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G3
1. **ID:** G3
2. **Objective:** State machine audit and per-stage voice trace
3. **Root cause:** RC9
4. **Files:** src/services/{jarvis-reveil,jarvis-voix,voix-mains-libres}.ts; src/shared/alexa/voice-loop.ts
5. **Design:** VOICE_ARCHITECTURE §2
6. **Depends on:** H6
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Map code to the state machine; list violations.
    - Trace the spoken path; find the 117 s.
11. **Tests:** `pnpm vitest run alexa-voice voix-mains-libres voice-endpointage`
12. **Acceptance:** Cause of the 117 s written with timings.
13. **Resources:** low
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G4
1. **ID:** G4
2. **Objective:** Barge-in, device recovery, wake false accept/reject
3. **Root cause:** RC9
4. **Files:** same as G3; wake-voice-worker.py
5. **Design:** VOICE_ARCHITECTURE §2
6. **Depends on:** G3
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Stop flushes within 100 ms.
    - Device change recovers.
    - Wake negative suite.
11. **Tests:** fake-microphone e2e in tests/e2e/alexa-v2
12. **Acceptance:** S6 = 0; recovery shown.
13. **Resources:** low
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G5
1. **ID:** G5
2. **Objective:** Endpointing measurement
3. **Root cause:** RC9
4. **Files:** src/services/endpointage-voix.ts
5. **Design:** TRANSCRIPTION §4
6. **Depends on:** F1
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Measure cut-offs and delays on the suite; change only with data.
11. **Tests:** `pnpm vitest run voice-endpointage`
12. **Acceptance:** Report; no regression.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G5): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G6
1. **ID:** G6
2. **Objective:** Piper default; remove Kokoro from the package
3. **Root cause:** RC9
4. **Files:** native-voice-worker.py; electron-builder.yml; scripts/verifier-paquet.mjs; model-policy.ts
5. **Design:** ADR-054
6. **Depends on:** G2 go
7. **Interfaces changed:** TTS model id
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Switch default; drop Kokoro assets; update pins.
11. **Tests:** `pnpm voix:verifier`; `pnpm build:desktop` (this WP only)
12. **Acceptance:** Package verified and smaller.
13. **Resources:** disk
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G6): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-G7
1. **ID:** G7
2. **Objective:** Remove the retired live-voice path
3. **Root cause:** RC12
4. **Files:** src/services/alexa-live.ts; src/app/api/jarvis/jarvis-live/
5. **Design:** VOICE_ARCHITECTURE §6
6. **Depends on:** G3
7. **Interfaces changed:** removes a route
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Prove no caller; delete.
11. **Tests:** `pnpm typecheck`; `pnpm vitest run alexa-cloud-voice-retired`
12. **Acceptance:** No reference left.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-G7): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase I — Evaluation

### WP-I1
1. **ID:** I1
2. **Objective:** HC-1 hold-out, sealed
3. **Root cause:** RC10
4. **Files:** tests/eval/alexa-hc1/ (new, sealed); scelle.mjs
5. **Design:** EVALUATION_STRATEGY §1
6. **Depends on:** B2
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - A separate author who sees the matrix and schema only.
    - 70 application + 40 book turns; seal; extend the overlap guard.
11. **Tests:** verifier.mjs
12. **Acceptance:** Verifier passes; sentences nowhere in code.
13. **Resources:** one session
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-I1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-I2
1. **ID:** I2
2. **Objective:** Workflow scripts and component suites in the harness
3. **Root cause:** RC10
4. **Files:** tests/eval/alexa-workflows/ (new); run.mjs
5. **Design:** EVALUATION_STRATEGY §3
6. **Depends on:** B2, D2
7. **Interfaces changed:** harness input
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - ≥ 30 scripts with expected plans.
11. **Tests:** harness dry run
12. **Acceptance:** Runnable; reports separate metrics.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-I2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-I3
1. **ID:** I3
2. **Objective:** Full dev rerun and taxonomy after each phase
3. **Root cause:** all
4. **Files:** scripts/alexa-v2/eval/*
5. **Design:** ACCEPTANCE_GATES
6. **Depends on:** end of each phase
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** no
10. **Steps:**
    - Run in background; regenerate taxonomy; record in WORK_STATE.
11. **Tests:** run + score
12. **Acceptance:** Figures with intervals in WORK_STATE.
13. **Resources:** 8–10 h on the i3
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-I3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Phase J — Release

### WP-J1
1. **ID:** J1
2. **Objective:** Gate run
3. **Root cause:** all
4. **Files:** scripts/alexa-v2/eval/*
5. **Design:** ACCEPTANCE_GATES
6. **Depends on:** all
7. **Interfaces changed:** none
8. **Database:** read only
9. **Security review:** yes
10. **Steps:**
    - All safety gates, then quality; sealed once; HC-1 once.
11. **Tests:** full suites
12. **Acceptance:** Report against S1–S8, Q1–Q5.
13. **Resources:** long
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-J1): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-J2
1. **ID:** J2
2. **Objective:** Optional owner listening session
3. **Root cause:** RC9
4. **Files:** docs only
5. **Design:** VOICE_ARCHITECTURE §5
6. **Depends on:** G2
7. **Interfaces changed:** none
8. **Database:** none
9. **Security review:** no
10. **Steps:**
    - Owner-controlled; no recording kept.
11. **Tests:** —
12. **Acceptance:** Notes recorded.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-J2): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-J3
1. **ID:** J3
2. **Objective:** Flip the default engine (owner go only)
3. **Root cause:** —
4. **Files:** src/server/alexa/model-policy.ts; packaging
5. **Design:** ADR-056
6. **Depends on:** J1 passed + owner
7. **Interfaces changed:** ALEXA_ENGINE default
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Flip; package Qwen3-4B; verify.
11. **Tests:** `pnpm build:desktop` + verifier
12. **Acceptance:** Installed build verified.
13. **Resources:** 2.4 GB model in package
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-J3): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

### WP-J4
1. **ID:** J4
2. **Objective:** Retire v1 and its request shapes (owner go only)
3. **Root cause:** RC12
4. **Files:** src/server/alexa/{orchestrator,agent-loop,agent-tools}.ts; src/shared/alexa/{semantic-request,request-plan}.ts and tests
5. **Design:** ADR-047
6. **Depends on:** J3 + owner
7. **Interfaces changed:** removes v1
8. **Database:** none
9. **Security review:** yes
10. **Steps:**
    - Delete only what has no v2 caller.
11. **Tests:** `pnpm typecheck`; `pnpm test`
12. **Acceptance:** Build and tests green.
13. **Resources:** none
14. **Rollback:** `git revert` the package commit
15. **Commit:** `<feat|fix|test|docs>(alexa-J4): …` — one package, one commit
16. **Handoff:** update TASK_BOARD (status, hash), WORK_STATE (evidence), AGENT_HANDOFF (next package)

## Cross-check: root cause → packages

| Root cause | Packages |
|---|---|
| RC1 | B2, B3a, B3b, B3c, B3d, B3e, B3f, B4 |
| RC2 | B1, B2 |
| RC3 | D3, D4, D5 |
| RC4 | C1, C4, C5, F1, F2, F3, F4, F5, G1 |
| RC5 | C1, C2, C3 |
| RC6 | D1, D2 |
| RC7 | E1, E2, E3, E4, E5 |
| RC8 | A3, H1, H2, H3, H4, H5 |
| RC9 | H6, G1, G2, G3, G4, G5, G6, J2 |
| RC10 | A0, A2, A3, A4, A5, I1, I2 |
| RC11 | B4, D1, D3 |
| RC12 | A1, G7, J4 |
