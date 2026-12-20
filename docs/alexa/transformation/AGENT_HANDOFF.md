# Alexa — start here

## 1. Goal
A French-first Alexa for a psychiatrist: understands any natural wording, keeps the conversation, finds the right
patient and drug, quotes the right book passage, speaks naturally, never loses a request. **Correctness before speed.**
Today: 28–30 % of dev turns right; gate 80 %.

## 2. Read, in this order, and nothing else
`CLAUDE.md` → `docs/DOC-AUTHORITY.md` §1–2 → this file → [WORK_STATE.md](WORK_STATE.md) → [TASK_BOARD.md](TASK_BOARD.md)
→ your package in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) → only the design section it names.
`docs/alexa/v2/PROGRESS.md` is opened only where this file or your package names it. Never open `docs/archive/`. `docs/alexa/v2/PLAN.md` is superseded. Do not redo the investigation.

## 3. Where
Repository worktree `E:\MindCare\alexa-v8-final\.claude\worktrees\alexa-v2-plan-next-8682d9`,
branch `claude/mindcare-alexa-architecture-13072d` (contains the whole v2 work, `e4876088`, plus these documents).

## 4. Fixed — never reopen, never replace (ADR-046)
Doctor PC i7 5th gen / 16 GB · faster-whisper small · Piper · multilingual-e5-base · mmarco-mMiniLMv2 · existing
local LLMs only, none above 4B · local-first, no patient data leaves the machine · database `mindcare` used directly
(no clone, no backup — owner, 2026-12-03).
**Supersession (owner, 2026-12-20, ADR-057, mission M1):** the v2 LLM slot only — MedGemma 2 E4B-it Q4_K_M may replace Qwen3-4B for every v2 task, download authorised, Qwen kept as one-flag rollback, packaged default flips only after the pre-registered French gates. Every other component above stays fixed.

## 5. Database
Container `mc-p3`, `127.0.0.1:55441`, database `mindcare` (synthetic data, **no backup exists**).
Read-only check (PowerShell):
Start Docker Desktop first and wait until it is running.
```powershell
docker start mc-p3
```
```powershell
docker exec mc-p3 psql -U postgres -d mindcare -At -c "select (select count(*) from app.patients),(select count(*) from app.consultations),(select count(*) from app.medications),(select max(version) from app.schema_migrations)"
```
Migrations: only through the `db-migrator` agent, reviewed by `security-reviewer`, applied with `scripts/db-migrate.sh`.
Next free numbers: 240 (approved), 241 and 242 (ask the owner first).

## 6. Prohibited
Replacing a model or engine · any download (exception: mission M1 / ADR-057, v2 slot model + its verified GGUF only) · `DELETE` on clinical or financial data · editing an applied migration ·
inventing clinical data · dropping or recreating `mindcare` · enrichment rows without the owner's yes · writes without
confirmation · egress of patient data · LLM-written SQL · campaign or hold-out sentences in code, prompts or tests ·
reading the sealed set · changing a historical result or expectation · push, merge, amend, branch change · packaging
(except where a package says so).

## 7. Working protocol
1. Read WORK_STATE and TASK_BOARD; take the first `ready` package whose files nobody holds.
2. Write your name/session and files into TASK_BOARD (one writer per file set; parallel work only in separate worktrees).
3. Implement only that package. A package too big for a session is split (`B3a`, …), not stretched.
4. `pnpm typecheck` and the package's tests (a package without code, like A0, needs neither). `pnpm build` only if it says so.
5. Inspect the diff. Commit: `<feat|fix|test|docs>(alexa-<ID>): …`.
6. Update TASK_BOARD (status, hash), WORK_STATE (evidence, numbers), this file §9. Commit those in a second commit, `docs(alexa-<ID>): handoff`. First check `git branch --show-current` shows the branch of §3.
Stop and ask after the same check fails three times, or on any item of §6.

## 8. Known test failures that are not yours
Found 2026-12-03 (WP-A1): `pnpm typecheck` fails in `tests/unit/alexa-v2-blind.test.ts` (7 « possibly null » errors); the first half (application code) passes.
`knowledge-stahl-chunker` (asset absent) · `alexa-v8-adversarial-manifest` (line endings) ·
`contrat-workspace` charge tests (date) — from `../v2/PROGRESS.md`, baseline of 2026-11-30.

## 9. Next action
1. Run the prepared 30-turn rerun (WORK_STATE « Rerun prepared »), score it, compare with `b3-acceptance`.
2. Then **WP-B3e** (finance axes, one charge rule). B1b and H1 are ready too. B3a–B3d and A3 await acceptance.
