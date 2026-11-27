# Aftercare V2 — living plan

**Branches:**
- Doctor: `claude/mindcare-aftercare-v2-e96233`, based on `claude/mindcare-os-deployment-165e1a`.
- Patient: `claude/aftercare-v2` in `E:\MindCare\sanad-aftercare-v2`, from 59c09eb plus the carried WIP.

The owner runs this autonomously: no gates, and the references decide the look.

## Status
- [x] Setup: worktrees, baseline commit, portable harness (PG16 embedded, Playwright from the doctor worktree), 010 and 230 exercised.
- [x] Phase A: `00-AUDIT.md` and `gallery/before/` (22 screens × 390/1440).
- [x] Phase B: `01-VISION.md` (journey, bet, ranking, schema delta, decisions).
- [x] Phase C: `02-DESIGN.md`. Mockups are replaced by building in-app and comparing in the gallery (owner removed the gate).
- [x] D1: Sanad V2 shell, tokens, pill nav, **Aujourd'hui** home.
- [x] D2: Check-in with the blob + personal insight.
- [x] D3: Medication companion (day strip, segments, progress, dose timeline, adherence save).
- [x] D4: Mon fil timeline (lenses replace History/Events/Moments/Constellation).
- [x] D5: Doctor migration 237 (checkin/adherence incoming, radar + series gates) + Sanad 011 (shareDaily).
- [x] D6: Doctor **Suivi** screen: radar, patient panel (mood × treatment, heat-grid), rail entry live.
- [~] D7: Alexa — radar intent done + 18 tests; brief / unread / mission draft / recap draft / morning briefing NOT done (Next).
- [~] D8: Avant ma séance done; recap shows in Mon fil; Alexa recap draft not done.
- [x] D9: Mon mois stories + Mon signal d’alerte (relapse plan with own-baseline gentle offer).
- [x] E1: `scripts/aftercare-demo.mjs` with 90-day synthetic history on both sides.
- [x] E2: Phone radar/reply (code only, unverified: no JDK here).
- [x] E3: Gallery after/refs, `HANDOFF.md`.

## Backlog / out of scope (noted, not coded)
- The doctor aftercare tab is visible without the env gate (pre-existing gap); a `NEXT_PUBLIC` flag is not allowed, so it needs a server-side capability.
- Sanad browser scripts depend on `.superpowers/.../runtime.json` and the Desktop folder.

## Decisions taken while running autonomously
- Mockups replaced by building in-app and comparing in the gallery (gate removed by the owner).
- Daily sharing = explicit per-revision share (no new consent column); the device remembers the choice.
- 237 was amended in place twice (perf, array_append); it was never applied outside throwaway clusters.
- Demo identities shared between both apps (cabinet d0…c1, doctor d1…01, Lina binding c0…b1).
