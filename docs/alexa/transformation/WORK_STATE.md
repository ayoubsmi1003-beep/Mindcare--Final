# Alexa — work state

Updated 2026-12-03.

## Done
- v2 work through `e4876088` (see ROOT_CAUSE_AUDIT §2). Engine v2 exists, off by default; v1 is what a cabinet runs.
- Transformation documents and ADR-046…056 (this directory, `docs/00-DECISIONS.md`).
- **No source code, migration or database change** has been made by the transformation yet.

## Measured (historical)
| Run | Open dev (342) |
|---|---|
| v1 baseline | 103 (30.1 %) — sealed 48/189 (25.4 %) |
| v2 r7 (Qwen3-4B) | 97 (28.4 %), follow-ups 7/63, wrong patient 12, invented 41, book page 24/60 |
| v2 r8 | stopped at 4/357 (two turns hit the 600 s harness limit) |

## Environment (observed 2026-12-03)
- Dev PC: i3-4150, 2 cores / 4 threads, 7.9 GB, Intel HD 4400, no usable NVIDIA GPU.
- Doctor PC: i7 5th gen, 16 GB (owner). Core count and headroom **unmeasured**.
- Docker Desktop was not running: `mindcare` counts and last migration **not re-verified**
  (reported: 1 558 patients, 8 143 consultations, migrations to 239). → WP-A0.
- Disk E: 24 GB free at the end of the session (12.9 GB earlier the same day).
- Old packaged copies remain under `<rework worktree>\.eval-out\dist-*`. **Not deleted:** the inspection needed before
  deleting was blocked by the permission classifier. The owner may remove them by hand.
- LLM files: `E:\MindCare\scratch-models`, `E:\MindCare\modeles-candidats` (see MODEL_BENCHMARK_PLAN §1).
- Rework worktree `…\alexa-assistant-rework-18d0de` holds the eval results (`.eval-out/alexa-v2-555`): **keep them**.

## Not verified
Anything marked hypothesis in the design documents; every capability status in DOCTOR_WORKFLOW_MATRIX; the claim that
Qwen3-4B is packaged (it is not); the known-failing test list (recorded 2026-11-30, not re-run).

## Active work
None. No agent holds a file.
