# MISSION-DEPLOY — resume file

Read this first after any context reset. Inputs: owner mission (P0–P8) plus the owner's override of 2026-11-24 (no backup, no restore test, no confirmation; protect only the golden DB).
Branch: `claude/mindcare-os-deployment-165e1a`. The mission named `55e37c`, which sits at the same commit but is checked out in another worktree. No push, no merge.
Evidence: `artifacts/deploy/` (git-ignored, local only).

## Decisions
- **One DB container: `mc-p3`** (pgvector 0.8.6-pg16, 127.0.0.1:55441, named volume `mindcare-main-data`).
  - It holds `mindcare` = the former golden DB, copied by streaming, so no dump file exists.
  - It kept the name `mc-p3` because about 41 scripts and checkpoints hard-code it. This means zero code change.
  - Named volume instead of a bind mount: Docker's disk is already on `E:\DockerDesktopWSL`, and Windows bind mounts break Postgres permissions.
- **Golden was at migration 221**, so 222→231 were applied (runner `scripts/db-migrate.sh`, all passed, 209 rows). The orphan `173_document_autofill_context` stays (it is not in the repo).
- **Exception kept: `alexa_eval_v9_fixture_20261030`** (46 MB, 12 synthetic patients), copied into `mc-p3`. `run-c270.sh` needs it next to the golden DB. Without it, the C270 regression floor (220) cannot be reproduced under the same conditions. To drop it later: `docker exec mc-p3 dropdb -U postgres alexa_eval_v9_fixture_20261030`.
- **Login on :3000**: `owner.dev@invalid.local`, password set by `scripts/dev-account.sh` from `.env`. Pitfall: Node's `--env-file` reads `DEV_ACCOUNT_PASSWORD` differently from the bash scripts, so pass the bash reading (see `artifacts/deploy/sonde-main.mjs` usage).
- **`.env`** was copied unread from the main checkout (git-ignored).
- **PG18 Windows service**: uninstalled (owner's choice).
- **`C:\ProgramData\MindCare`**: deletion was denied even after taking ownership. The owner said they will remove it themselves. It still holds old data folders, backups, private keys and `mindcare.env`.

## Phases
| Phase | Status | Evidence |
|---|---|---|
| P0 inventory + counts | PASS | inventory.md, golden-counts-before.txt, dangling-volumes.txt |
| P1 integrate 231 | PASS (code), lint FAIL pre-existing | fast-forward to 58bd0055; p1-typecheck.txt exit 0; p1-lint.txt: 116 errors in 45 files, none touched by the merge; p1-unit.txt |
| P2 one DB, one main | PASS (DB + app) | main-counts-after-copy.txt (= golden), p2-migrate-222-231.txt, golden-counts-after.txt, p2-sonde-main.txt (workspace 113 ms median), p2-ckpt-*.txt, nettoyage-windows.log |
| P3 Alexa regression | pending | |
| P4–P8 | pending | |

## Deleted (2026-11-24)
- Containers: mc-p3 (old, 15 DBs), mindcare-consult-v2, supabase_db_Final_Mindcare, mindcare-postgres (Docker), mindcare-v8-intelligence-20261027 (old golden home, together with twin `alexa_eval_v9_actions_20261031`).
- Volumes: f914227f…, 8b98fd2b…, df496d5c…, mindcare-os_pgdata, supabase_db/edge_runtime/storage_Final_Mindcare, 0a245bfa…, 18488697….
- Windows: task MindCare-Clinic-Server, service mindcare-postgres, PostgreSQL 18, 3 firewall rules, root certificate "MindCare cabinet", `C:\Program Files\MindCare OS`, `%APPDATA%\mindcare-os`, `%APPDATA%\mindcare-alexa-tests`, `%LOCALAPPDATA%\mindcare-os-updater`.
- Git: 6 stale worktree registrations pointing to `C:\`.

## Next action
P3: run-c270.sh hard-codes 127.0.0.1:55445 + passwordless URLs. Point it at 55441 through `C270_DB_HOST` and pass passwords via env (PGPASSWORD / URL). Find the ALEXA_MEANING setting of the 220 run (commit 46a9d91). Then run C202, then C270, alone on the CPU.
