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

## Done since (loop ticks, 2026-11-27)
- Consultation « Suivi » tab: own 14-day comparison, mood × treatment curve, brief opened through the read gate with checkable questions, and the doctor-written recap (confirmed, then published + dispatched).
- Alexa: « qui a besoin de moi », « messages non lus », « prépare-moi ma prochaine patiente », « mon briefing du matin » (deterministic, exact sentences, 266/266 eval).
- Patient: Mon signal d'alerte (relapse plan), Mon mois (stories), live voice waveform.

## Blocked on an owner decision (not coded)
- QR / short-code linking: needs either a QR library (new dependency) or a new Sanad bridge action + link-code table (schema change). Today the doctor still types the portal account id in « Vérifier une liaison ».
- Alexa voice drafting (recap, « prescris la mission sommeil ») : needs new Jarvis write action types in the registry (enum/schema change, rule 9) — the doctor-side confirmed recap and mission publication already exist.
- Phone build: JDK 17 + Android SDK download.
- Lighthouse mobile score: needs the lighthouse package download.
