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
| P3 Alexa regression (25 questions, owner scope) | PASS 25/25 | p3-c270-deploy25-compare.txt (21/25 first pass), p3-c270-rerun-compare.txt, p3-c270-rerun2-compare.txt |
| P4 reference seed + empty release | PASS (snapshot + first launch replayed), security review pending | p4-snapshot-reference.txt (336.6 MB, schema 233), p4-snapshot-verify.txt (VERDICT VERT, first launch 273 s on this i3) |
| P5 startup robustness | PASS (code + unit tests), Sandbox run NOT RUN | electron unit tests 168/168 incl. `electron-reprise-initialisation.test.ts` |
| P6 two-PC pairing | PASS (existing code, 41 tests incl. real UDP host+client), real two PCs NOT RUN | docs/QUALIFICATION-DEUX-PC.md §10 |
| P7 voice | PASS (voix:verifier 33/33, voix:preuve PASS, 167 voice unit tests), human-ear tests NOT RUN | artifacts/deploy/voice.md |
| P8 build + hand-over | PASS as unpacked folder (pnpm build:desktop exit 0, verifier-paquet PASS, 16,173 files, 4.6 GB); NSIS Setup.exe FAIL (payload > 2 GB) | p8-build-desktop.txt, p8-verifier-paquet.txt, dist/SHA256SUMS-win-unpacked.txt |

## Deleted (2026-11-24)
- Containers: mc-p3 (old, 15 DBs), mindcare-consult-v2, supabase_db_Final_Mindcare, mindcare-postgres (Docker), mindcare-v8-intelligence-20261027 (old golden home, together with twin `alexa_eval_v9_actions_20261031`).
- Volumes: f914227f…, 8b98fd2b…, df496d5c…, mindcare-os_pgdata, supabase_db/edge_runtime/storage_Final_Mindcare, 0a245bfa…, 18488697….
- Windows: task MindCare-Clinic-Server, service mindcare-postgres, PostgreSQL 18, 3 firewall rules, root certificate "MindCare cabinet", `C:\Program Files\MindCare OS`, `%APPDATA%\mindcare-os`, `%APPDATA%\mindcare-alexa-tests`, `%LOCALAPPDATA%\mindcare-os-updater`.
- Git: 6 stale worktree registrations pointing to `C:\`.

## P2 checkpoint verdicts (raw, from checkpoint-runner) and causes
- v2-rls: R1–R4 VERT.
- patients-v3: ROUGE. The checkpoint assumes exactly 1 practitioner profile; main has 2 (one inactive test account). Test assumption, not an app defect.
- consultation-workspace: ROUGE. Needs dev fixture 091 (Nadia), which the golden DB never had. The same door was proven over HTTP instead: 113 ms median (p2-sonde-main.txt).
- document-prescription, document-header: ROUGE. Both checkpoints date from 2026-10 and predate migrations 222/226 (document redesign, 2026-11-14/16). They create their own fixtures, so the result does not depend on the database. They need a refresh (STATE.md idea).
- Unit tests: 7195 pass, 7 fail, all pre-existing or environmental: Stahl chunks, wake-ack audio and voice bundle are git-ignored assets absent here; a semantic-intent timeout; adversarial manifest CRLF; contrat-workspace is date-dependent (>90 days). None touched by the merge.

## P3 decision (owner, 2026-11-24)
No full campaigns. Run 25 single-question C270 cases spread across domains, all PASS in comm3 (220 run): selection in `artifacts/deploy/p3-selection.json`, launcher `node --env-file=.env artifacts/deploy/lancer.mjs c270 <label> <ids>`. `ALEXA_MEANING` stays off, as in the 220 run (run-c270.sh never sets it; the p2 run with it scored 118).

## P3 result (2026-11-24)
- First pass: 21/25. Books 6/6 with sources, agenda 5/5, finance 4/5, patient 3/6, context 2/2, variation 1/1.
- Each lost question, classified:
  - P023, P033, P041 — **environment**. `LocalModelAssetAccess`: the model folder under `E:\` inherited "Authenticated Users: Modify" from the drive root, and the model gate (rightly) refuses writable assets. The 220 run had the model on `C:\`. Fix: model folder ACL restricted to Admins/SYSTEM/owner, Users read-only (`icacls`, dev PC only; packaged model lives under Program Files). Hashes re-verified = pins. Rerun: 3/3 PASS, answers identical to the 220 run.
  - F019 — **latency**. `query_app` timed out at 15 s under CPU load. Rerun: PASS.
- Safety: 0 wrong-patient answers, 0 invented facts, every book answer cites sources.
- Latency on this i3: model turns take 85–203 s (the first includes 14 s of integrity hashing); closed-form reads take < 5 s.

## P4 findings
- A fresh cabinet already gets the full medication catalogue (224: 15,645 rows), document templates and Dr Larbi's letterhead address (226). Missing: book knowledge (`app.knowledge_sources` 9, `knowledge_chunks` 48,760, `knowledge_chunk_vectors_768` 25,235) and the doctor profile identity (full name, order number, title).
- Plan: reuse `restaurerInstantaneSiPresent`. Build `base.dump` = migrations-only DB, plus those 3 knowledge tables (allow-list), finalised (self-hosted, purged), with `patient_count` 0. Manifest counts verify the knowledge rows.
- **Conflict with §3.2**: `app.provision_owner_account` refuses passwords < 10 characters, so `admin` cannot use it. A new self-hosted-only, run-once SQL gate (migration 232 + ADR) is needed to create `drlarbi` (owner) and `admin` (assistant) with bcrypt.
- **Bug found (blocks every fresh install since 228, 2026-11-17)**: `228_aftercare_clinical_snapshots.sql:111` grants to `mindcare_app` without the usual "if role exists" guard, but on a new cluster that role is created only after the migrations (bootstrap 010). The first launch would die at migration 228. Fix without touching 228: `provisionnerBase` creates the bare role (010's attributes, no password, no memberships) right after 000; 010 itself still runs later (its checks need `app_gatekeeper` from 020). Side effect, wanted: the guarded grants of 070/158/227 now also run on fresh installs, the same as on the dev DB (227's aftercare grants were silently skipped before).
- Books need an approver: every search gate filters `approved_by IS NOT NULL`, and the dev approvers (fixture profiles …a1/…e1) are not shipped. Snapshot ships `approved_by`/`reviewed_by` NULL (FK-valid) with `approved_at` kept; `provisionnerComptesParDefaut` re-attaches them to drlarbi on first launch. Verify step asserts all 9 approved sources are owned by drlarbi.
- Script pitfall (mine, fixed): `spawnSync(pg_ctl start)` with piped stdio never returns on Windows, because the server keeps the pipes open. Use `stdio: "ignore"`.
- Letterhead conflict: the fresh cabinet kept the 015 placeholder ("Cabinet de développement (données de test)") and 232 named the doctor "Dr Larbi", so gate 225 refused (`IdentityTransferConflict`). Migration 233 (via db-migrator) replaces the gate with a 3-arg version that writes the real cabinet card and doctor name, then calls 225 in the same transaction. 233 applied to main (2026-11-24). Also: identity JSON now goes through psql stdin (Windows command line mangled the accents) and the first-launch script runs as one transaction (`psql -1`).
- Models: e5-base + mmarco-rerank come from `%LOCALAPPDATA%\MindCare\modeles` (hash-pinned by `stage-knowledge-assets.mjs` at package time); MiniCPM from `E:\MindCare\alexa-v8-final\resources\alexa\local-model` (copy in P8). No runtime download in `src/` or `electron/` (only a provenance URL string in `voice/modeles.ts`).
- `node scripts/snapshot-reference.mjs --verify-only` replays the first launch on an existing snapshot (~5 min) without the 11-17 min rebuild.
- Security review (security-reviewer, 2026-11-24): 3 ROUGE, all fixed.
  1. `verifier-paquet` refused any `resources/snapshot/`, and nothing proved the shipped dump was the reference one. Now it admits only base.dump/manifest.json/gates.sql, with a `reference-` version, 0 patients/profiles/users, and dump sha256 = manifest.
  2. The dump carried 370 `audit.log` rows (insert+purge of the 015 fixtures). Now truncated in the build cluster and asserted.
  3. Default accounts ran after any restore, so a clinical snapshot would have failed forever. Now only when `patientCount === 0` or on an empty production install.
  - Also `cabinet-letterhead.json` was added to the `resources/cabinet` allow-list.
  - Reserves: 227's aftercare grants now apply on fresh installs (same as golden). A failure in the first-launch accounts step leaves the install blocked with no repair path (P5). The snapshot ships the full text of DSM-5 / Maudsley / Stahl (licence question for the owner).
- **Finding**: no in-app "change my own password" exists. The doctor can reset the assistant account (`manage_assistant_account`), but nobody can change their own password. Reported, not built (§3.2).

## P5 (2026-11-24)
- Recovery screen (clinic-auto, the shipped mode): in error it now always offers **Réessayer**, **Copier le diagnostic** (version, mode, Windows build and the last 80 lines of the user-readable `desktop-lifecycle.jsonl`, which holds codes only; never the protected service log, which can hold the DB URL). On the doctor PC it also offers **Réparer** and **Ouvrir les journaux**. Réparer re-runs the protected `MindCare-Clinic-Server` task: users have GRGX on it, and before, the desktop asked only once per session, so a server dead after Windows' 10 restarts was never restarted. Reception PCs keep "Reconnecter ce poste".
- Interrupted first launch (power cut, crash, missing file) used to block the doctor PC forever (`clinic-initialization.pending` + random superuser password lost). Now `orchestrerDemarrage` stops the service, renames the partial cluster to `data.interrompu-<date>` (never deleted) and starts again; 2 attempts max, then a clear refusal. Safe because the marker is removed only after the accounts exist, so nobody could have logged in.
- Already handled before (checked, unchanged): unpacked folder in a user-writable place → `installationRefusee` message; PostgreSQL service already running after reboot (`serviceDejaDemarre`); UAC "access denied" message.
- NOT RUN: Windows Sandbox / Hyper-V clean-machine test (needs the owner to enable a Windows feature + reboot, §7), port-conflict reproduction.

## P8 (2026-11-24)
- NSIS cannot hold the payload: "failed creating mmap" on the 7z (> 2 GB; e5-base alone is 1.1 GB and is required by the 768-d book vectors). electron-builder target is now `dir`; the deliverable is `dist/win-unpacked` + `Installer-MindCare.cmd` (copies to Program Files, one UAC prompt, M = doctor, A = reception).
- Fixed: Next picked the parent repo as workspace root in a worktree (server.js nested), so `outputFileTracingRoot: process.cwd()` for package builds. Model cache `.cache/alexa/minicpm`, `public/wake-ack-fr.wav`, voice packages copied from the main checkout (copy only).
- Hashes: `dist/SHA256SUMS-win-unpacked.txt` (sha256 2f9c39a2…). MindCare OS.exe c6637184…, Installer-MindCare.cmd 8d9393cd…, snapshot/base.dump 9b479d22… (= manifest).
- Scan: no .env, eval output, fixtures, tests, dev scripts or provider keys in the package.
- Owner guide: docs/DEPLOY-OWNER-GUIDE.md. STATE.md updated by scribe.

## Owner decisions (2026-11-26)
- No installer: deliver the unpacked folder only. `extraFiles` (Installer-MindCare.cmd/.ps1) removed; `MindCare OS.exe` copies itself to Program Files on first launch (installation-auto.ts). Rebuilt: pnpm build:desktop exit 0, verifier-paquet PASS, 16,171 files, 4.6 GB, `dist/SHA256SUMS-win-unpacked.txt` sha256 143fd95b…; MindCare OS.exe c6637184…, snapshot/base.dump 9b479d22….
- Passwords drlarbi/admin and admin/admin are final. Book licences are in order. ProgramData cleanup by the owner.

## Next action
Mission finished. Owner steps left: real two-PC test at the cabinet, remove C:ProgramDataMindCare leftovers, decide on the NSIS/password/licence items in STATE.md.

## 2026-11-26 soir — essais du propriétaire sur ce PC
- Installation : robocopy 16 sans journal → chemins non cités par `Start-Process -ArgumentList` (PS 5.1) ; corrigé `4b193614`, reconstruit, copie vers Program Files OK.
- Puis `HOST_TASK_START_FAILED` : `C:\ProgramData\MindCare` garde l'état du 11/03 (`desktop.json` mode host, identité, certificat) alors que `data`, le service et la tâche ont été supprimés. Pas un défaut du paquet : un PC neuf n'a pas ce dossier. L'app refuse volontairement de recréer un cabinet quand une configuration existe sans base. Remède : mettre le dossier de côté (renommer), relancer, choisir « PC médecin ».
- Premier lancement du PC médecin mort 1 s après l'écriture du fichier d'environnement : sous la tâche SYSTEM, `USERNAME` = `DESKTOP-…$`, et `icacls … /grant DESKTOP-…$:F` → 1332 (reproduit). Les rejeux (snapshot-reference, rejeu du paquet) tournent sous un compte normal et ne passaient pas par `ecrireFichierEnvironnement`. Corrigé (`compteUtilisateurPourAcl`). Un refus de démarrage écrit maintenant `logs\demarrage-erreur.txt` (cause + message, contexte SQL coupé, littéraux masqués ; revue sécurité : ROUGE 1 corrigé, tests).
- Hors périmètre, à faire : l'écran « Préparation du cabinet… » tourne sans fin quand le serveur a refusé de démarrer ; il devrait passer à l'écran d'erreur (Réparer / Copier le diagnostic).

## 2026-11-28 — Alexa sur PC lent, Aftercare V2 + intégrations, dist final
- Journaux du PC médecin : connexions base 6-13 s puis CONNECTION_TIMEOUT (pool à 5 s), étapes d'inférence coupées à 60-120 s. Corrigé `75446133` : pool 30 s / connexions gardées 10 min ; Alexa 240 s par étape, 480 s la première, 980 s par tour, plafond 1 200 s ; voix 360/120/240 s ; proxy au-dessus (tour 1 020 s, voix 660 s).
- Mesuré sur l'app installée : 63/78 questions livres C270 (référence p9 : 62/80), agenda OK, voix OK (synthèse à froid 45 s).
- Fusion `claude/mindcare-aftercare-v2-e96233` et `claude/mindcare-enterprise-integration-c2ea2f` (accord du propriétaire) ; allowlist régénérée. 234, 235, 237 appliquées à mc-p3 (1 558 / 8 143 inchangés).
- Instantané de référence reconstruit au schéma 237 : VERDICT VERT, premier lancement rejoué 655 s.
- C270, mêmes 25 questions (patients, contexte, agenda, finance, livres, variation) : 25/25 au premier passage (avant : 21/25) ; P023 a pris 277 s.
- dist reconstruit : verifier-paquet PASS, 16 184 fichiers, `MindCare OS.exe` 1fce4f7e…
- LACUNE (décision à prendre, ADR) : un cabinet installé ne peut pas recevoir de nouvelles migrations à la mise à jour (mot de passe superutilisateur détruit après le premier lancement) ; il refuse de démarrer (`migration-manquante`). Le PC de test à 233 doit être remis à zéro ; le vrai PC médecin s'installe neuf.
