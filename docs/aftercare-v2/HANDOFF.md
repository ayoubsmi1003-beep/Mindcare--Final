# Aftercare V2 — handoff (2026-11-27)

Three repositories, each on its own branch. Nothing is pushed or deployed.

| Repository | Branch | Location |
|---|---|---|
| Doctor PC app | `claude/mindcare-aftercare-v2-e96233` (on top of `claude/mindcare-os-deployment-165e1a`) | `E:\MindCare\alexa-v8-final\.claude\worktrees\mindcare-aftercare-v2-e96233` |
| Patient app (Sanad) | `claude/aftercare-v2` (from 59c09eb + the uncommitted Codex WIP as the first commit) | `E:\MindCare\sanad-aftercare-v2` |
| Doctor phone | `claude/aftercare-v2` | `E:\MindCare\Mindcare-doctor-phone-app` |

## How the doctor tests the full loop today (synthetic only)

Run this from the doctor worktree:

```
node scripts/aftercare-demo.mjs --with-sanad
```

1. The script starts the **patient app** on its own throwaway cluster. Lina (fictional) has a 90-day story: a dose change 40 days ago with a visible effect, plus moments and journal entries. It prints `SANAD_DEMO_URL`.
   - Lina's login is the synthetic qualification account: phone `+447700900001`, password `01011990`.
2. It starts the **doctor app** on another throwaway cluster, with 4 fictional patients and 90 days of signals each:
   - Yacine declines in the last 10 days and reports an effect;
   - Amel has gone silent for 9 days;
   - Sofiane is improving.
   It prints `AFTERCARE_DEMO_URL` (…/suivi). The doctor's demo login is in `.aftercare-demo.json`; the fictional password is written in the script.
3. Both apps run on loopback and share one HMAC key. Verified paths:
   - a patient check-in, shared, appears the same day in the doctor's series and radar;
   - a mission the doctor confirms appears on the patient's home.
4. `node scripts/aftercare-demo.mjs --stop` ends everything and deletes both clusters. The cabinet database is never touched, and `.env` is never read.

Recorded loop: `gallery/loop/1-patient-checkin.webm` and `2-doctor-radar-mission.webm`, reproducible with `node scripts/aftercare-loop.browser.mjs`. Screens beside the references: `docs/aftercare-v2/gallery/index.html`.

## Done and verified

**Patient (Sanad V2).** All four screens are verified in a real browser at 390/768/1440, in light and night, Arabic RTL and reduced motion (see the gallery).
- New shell: floating pill nav with a raised FAB; the welcome is inline instead of a modal.
- **Aujourd'hui**: own-week tiles that invite instead of showing 0, a day card with real progress, a task list (check-in, doses, missions, visit prep), an own-history insight, and a "sky" of active days.
- **Check-in with the blob**: a morphing blob, serif question, snap carousel, sleep and energy; it offers the Navigator on a difficult moment.
- **Medication companion**: day strip, morning/noon/evening, "taken at 08:02", striped progress, 14-day regularity, effect notes on day 3/7/14.
- **Mon fil**: one timeline with lenses, a dark hero card for the next visit, and 4-week capsule bars. It replaces History, Events, Moments and Constellation.
- **Avant ma séance**: a brief pre-filled from the last 4 weeks, plus a question jar; it is sent and shared only on the patient's tap.
- **Sharing**: daily check-ins and doses can be shared per revision (migration 011). Off by default; the choice is remembered on the device only.
- **Tests**: `node --experimental-strip-types --test lib/sanad/v2/signals.test.mjs` passes 5/5. `scripts/sanad-delivery-views.test.mjs` (migrations 001–011 on native PG16) passes.

**Doctor PC app.**
- **Migration 237**:
  - check-ins, doses and effects are admitted as incoming kinds, with closed and bounded bodies;
  - two audited, RLS-scoped read gates: `list_aftercare_radar` and `get_aftercare_series`;
  - no table, column or enum is added.
  - `node scripts/checkpoint-aftercare.mjs --transport` passes: own-baseline reasons, the 14-day trend, audit rows written, reception sees nothing, invalid bodies refused.
- **Suivi entre les séances** (`/suivi`, rail entry now live):
  - KPI tiles with count-up;
  - a ranked radar with reason chips, sparklines and own-baseline deltas;
  - a mood × treatment curve with published dose-change markers and a tooltip;
  - "did the change help?" (shown only for a real change);
  - a 13-week adherence grid and reported effects.
  - Captured at 1440/768/390, light and dark.
- **Alexa**: « Alexa, quels messages aftercare je n’ai pas lus ? » lists who has unread shares and how many, never the content.
- **Alexa**: « Alexa, qui a besoin de moi (cette semaine) ? » reads the radar deterministically (no model). Only exact sentences are accepted; clinical roles only. 18 new tests. `pnpm eval:alexa` 264/264 and aftercare + Alexa unit tests 220/220, all passing.

**Harness.**
- Both repositories' test harnesses now run from E: with the embedded PostgreSQL 16.
- The doctor harness now also exercises migration 230.

## Security review (project security-reviewer agent, 2026-11-27)

No blocker. All findings are fixed and covered by the 237 checkpoint or the Sanad commits:
- **Fixed: queue stall.** One rejected event can no longer stall delivery: empty optional strings are accepted, and Sanad skips a 4xx and keeps delivering.
- **Fixed: sharing opt-in.** The choice is now per account and visible where the share happens.
- **Fixed: radar accuracy.** Silence is measured over all check-ins, and a dose is counted once per (treatment, time).
- **Fixed: patient-file tab.** It is no longer flooded by daily signals.
- **Fixed (2026-11-27): treatment ownership.** A shared dose or effect may only name a treatment the clinic published to that binding; the 237 checkpoint proves the refusal.
- **Still open (needs an owner decision): audit wording.** Radar reads log "fiche" for every linked patient; a dedicated reason means a new audit enum value (schema change, rule 9).
- **Checkpoint coverage (closed 2026-11-27).** The 237 checkpoint now proves that another practitioner of the same cabinet and an owner of another cabinet see no radar row and are refused the series.

## Synthetic-only, and what flips for real use (not done; it needs the owner)

Real activation stays closed: `AFTERCARE_ENABLED=synthetic`, loopback-only transport, and `verify_aftercare_binding` refuses non-synthetic patients. To go live:

1. An HTTPS relay between Vercel and the cabinet PC, with pinned certificates. Today both ends are loopback only.
2. Legal review under Law 18-07 of what leaves the PC: pseudonymous IDs, check-ins and doses are health data even without names.
3. The paper consent wording for daily-signal sharing, and its `consent_version`.
4. Lifting the `is_synthetic` lock in `verify_aftercare_binding` through a new migration, once 1–3 are signed.
5. Applying 237 to the cabinet DB with a verified backup first (there is none today; see the deployment notes).

## Not done, or below 9/10 (honest)

- **Gallery scores**:
  - Home 8.5, check-in 9, medication 8.5, Mon fil 8.5, prep 8, doctor Suivi 8.5.
  - What is missing: a richer avatar/illustration set, tighter welcome-card spacing, and the doctor's 390 view (the PC app's rail stays visible).
- **Not built (ranked "Next" in 01-VISION.md)**:
  - short-code/QR linking: **dropped for now by the owner (2026-11-27)**. The doctor still types the portal account id in « Vérifier une liaison »;
  - an Alexa write intent for the recap/mission (« prescris la mission sommeil »): it would need new Jarvis action types (rule 9). The owner's ask, voice drafting, is met instead by « Dicter » on the recap and mission fields, with on-screen confirmation before sending;
  - (done since: the consultation « Suivi » tab with the pinned brief)
- **Phone**: builds on this PC (JDK 17 + Android SDK 36 + Gradle 9.3.1, debug APK `app/build/outputs/apk/debug/app-debug.apk`). Unit tests run on a JDK 21 toolchain (Robolectric needs it for the SDK 36 pins): 20/21 pass; the last needs Robolectric's native graphics runtime, which does not load on Windows. Not yet installed on a device.
- **Lighthouse mobile** (built patient app, synthetic session, 2026-11-27; reports in `docs/aftercare-v2/lighthouse/`):
  | Screen | Perf | LCP | TBT | CLS |
  |---|---|---|---|---|
  | home | 54 | 4.5 s | 2,100 ms | 0.007 |
  | checkin | 64 | 4.2 s | 880 ms | 0 |
  | treatment | 55 | 4.3 s | 2,190 ms | 0.022 |
  | thread | 51 | 4.4 s | 3,570 ms | 0.053 |

  Accessibility 96–100. **Below the 85 target.** Done: lazy screens, Home server-rendered (first paint no longer waits for the session fetch), entrances visible on first paint, and the Arabic font fetched only for Arabic text (it was 845 KB on French pages). LCP went from 6.4 s to 4.5 s on Home. What is left is hydration cost: 0.8–4 s of blocking time under Lighthouse's 4× CPU throttle, varying a lot between runs on this PC. The next levers are structural: split the patient shell into server components and keep `motion` off the first screen.
- **Sanad browser suites** (built app, 2026-11-27): navigation 3/3, actions 11/12, analytics, conflict, media/offline 4/4, support, motion pass. The suites now wait for hydration and use the V2 entry points. They caught two V2 bugs, both fixed: the relapse plan did not reload what was saved (and the next save made a second plan), and there was no longer a way to record a moment (« Garder un moment » is back on Mon fil). Still failing: the care-rooms step stalls on a fill only inside the full suite (the flow passes when driven alone). Retired with V1's history screen: the two-period comparison (owner may want it back inside Mon fil). Unit, DB and API tests: all pass.
- **Voice**: « Dicter » works on the consultation recap and on the mission fields (local faster-whisper, nothing leaves the PC). Verified with `scripts/aftercare-voice-roundtrip.mjs` (word recall 1.0) and through the real button with a fake microphone.
- **Pre-existing gap, left alone (out of scope)**: the doctor's patient-file aftercare tab shows in every build without an env gate.
