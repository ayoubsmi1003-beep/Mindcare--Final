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
- [x] D7: Alexa — radar, unread, next-patient brief, morning briefing (exact sentences, 266/266 eval). Recap/mission drafting is done by voice (« Dicter ») with on-screen confirmation, per the owner.
- [x] D8: Avant ma séance, consultation « Suivi » tab with the pinned brief, doctor recap and missions (dictated, confirmed, sent).
- [x] D9: Mon mois stories + Mon signal d’alerte (relapse plan with own-baseline gentle offer).
- [x] E1: `scripts/aftercare-demo.mjs` with 90-day synthetic history on both sides.
- [x] E2: Phone radar/reply — builds (debug APK) and 20/21 unit tests pass on JDK 21 (the last needs Robolectric's native graphics runtime, unavailable on Windows). Not yet run on a device.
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
- Voice: « Dicter » on the recap and on the mission title and instructions (local faster-whisper), then confirmation before sending. Kokoro → Whisper round trip, word recall 1.0.
- Patient app: Home server-rendered, the Arabic font only for Arabic text. Lighthouse: LCP 4.3–4.9 s, perf 48–65 (still below 85: hydration blocking time).

- Patient login « Démêler le fil » (Sanad 223db19): two profiles, a 3D thread that untangles into a heart as the patient arrives; replaces the orb draft the owner rejected.
- Doctor « Suivi » rebuilt (5cde8916): orbital radar, illustrated tiles, grouped list, richer patient panel (comparison, mood calendar, week pattern, emotions, treatment timeline). Same two gates, no new SQL.
- Sanad V2 published to Vercel production (owner's request, 2026-11-27) from branch claude/aftercare-v2. Hosted DB still at the pre-010 schema: 010/011 need an operator run of scripts/sanad-upgrade.mjs with the owner connection (the runtime URL is a sensitive variable).

- Hosted Sanad DB (Neon sanad_portal): backup branch backup-before-sanad-v2-010-011-2026-11-27, then the operator upgrade applied versions 5–11 (it was at 4); status check ready. Demo account password reset to the owner's choice (operator_reset, audited); owner's number maps to it in code (hash only).
- Sanad recoloured to the website identity (sage, beige, caramel), colours only.
- Phone app: first successful build (debug APK, app/build/outputs/apk/debug/app-debug.apk) with JDK 17 + Android SDK 36 + Gradle 9.3.1; debug keystore generated locally (git-ignored). Not yet run on a device.

- Closed loop (2026-11-27, owner: « finish everything »): dose/effect treatmentId cross-checked in 237 (+ checkpoint); Sanad unit + DB + API tests green; legacy browser suites updated for V2 (hydration waits, new entry points) — they found and fixed two real V2 bugs (relapse plan not reloading/duplicating; no way left to record a moment); gallery refreshed; Lighthouse re-measured.

## Owner decisions 2026-11-27
- QR / short-code linking: dropped for now.
- Voice drafting by the doctor: done through « Dicter » (no new Jarvis write action type needed).
- Lighthouse: measured (above). 85 needs a structural split of the patient shell.
- Phone build: allowed, but this session's downloads are blocked by the project's network guard. `E:MindCare	oolsinstaller-android.ps1` installs JDK 17 + the Android SDK when run by hand; the build resumes as soon as `E:MindCare	oolsINSTALL-OK.txt` exists.
