# 00 — Audit of the current Aftercare (2026-11-26)

Evidence:
- Synthetic run: `sanad-master-local.mjs --synthetic --clinic`, one fictional profile, PG16 throwaway cluster.
- Screens: `gallery/before/*.png`, 22 screens × 390/1440 light.
- Earlier evidence: the 2026-11-17 Codex gallery on the Desktop.
- No real data was used anywhere.

## What makes it feel dead

1. **The first screen is not the app.** A welcome modal blurs the home on every fresh session (`ProductOrientation`). The first impression is a fog.
2. **Numbers that say nothing.** The three stat tiles read `0 / 0 / —` for a new patient, and stay near zero for anyone who does not use breathing timers. The "next appointment" tile reads `—` even when an appointment was published.
   - Root cause: `ProductHome` reads the legacy `date/startTime` fields, but bridge v2 appointments carry `startsAt`.
3. **The home sells timers.** "Respiration 3 min" and "Une pensée à explorer" are static studio cards. They are the same for every patient and every day, and give no reason to come back.
4. **Twenty islands.** History, Events, Moments, Victories, Constellation and Time Machine are six views of the same records. Atlas, Letters, Rooms, Blueprint and Copilot each have their own page, vocabulary and empty state. Nothing links a patient action to a doctor action.
5. **Empty states are dead ends.** Journal shows "Aucun écrit pour cette recherche" without any search. Missions sits on skeletons. Constellation is an empty SVG. There is no illustration and no single obvious action.
6. **Layout defects.** The fixed bottom nav covers the hero CTA on full-page renders, and the Next dev badge sits over "Accueil". Small text loses its word spacing (font/letter-spacing). At 1440 the app is a phone column floating on a gradient.
7. **The doctor side is invisible.** Aftercare is a plain tab inside the patient file. The rail entry "Suivi" is inert, and there is no consultation integration, ranking, chart or overview. The doctor never sees "who needs me".
8. **The medication is read-only text.** The treatment snapshot is published, but the patient cannot mark a dose. There is no day strip, no progress and no refill horizon. `adherence` records exist in the schema but have no UI.

## Scores (current screens, /10)

| Screen | Score | Why |
|---|---|---|
| Home (`today`) | 3 | Modal fog, `0/0/—` tiles, generic timer cards |
| Check-in (`checkin`) | 4 | Complete form, but a form: no mood mirror, no insight afterwards |
| Treatment (`treatment`) | 3 | Text list; no doses, no progress, no time of day |
| Journey overview (`followup`) | 3 | Section nav of five buttons; no story |
| History / Events / Constellation | 2–3 | Three lenses on the same data, each with empty-state walls |
| Patterns | 5 | Honest "not enough data" rule (good), but no visual |
| Journal | 4 | Capable editor, misleading empty state |
| Missions | 2 | Skeleton/empty; the doctor's prescription feels like a database row |
| Preparation | 5 | Right idea, but manual: nothing is pre-filled from the patient's own data |
| Messages / voice | 5 | Works; the recorder is a native control, no waveform |
| Rooms / Letters / Atlas / Blueprint | 3 | Tools without a reason to exist on their own |
| Navigator (difficult moment) | 6 | Safe and deterministic: keep it |
| Doctor aftercare tab | 4 | Correct and safe gates, a raw admin surface |

## Keep (foundation that works)

- Encrypted offline vault (`lib/sanad/vault.ts`), versioned records with per-revision shares, and the HMAC bridge v2.
- Synthetic-only gates on both sides; the doctor SQL gates 227–230 (audit, RLS, idempotent outbox).
- Navigator safety path, reduced-motion preference and FR/AR/EN with RTL.

## Data availability (input to the vision)

| Signal | Exists? | Where |
|---|---|---|
| Mood, emotion, sleep h/quality, energy, stress, anxiety, tags | yes | `checkin` |
| Dose taken / forgotten / not taken | schema yes, UI no | `adherence` |
| Treatment snapshot with schedule times | yes | doctor `treatment` (forward 228) |
| Appointment snapshot | yes | doctor `appointment` |
| Missions + patient response + doctor review | yes | `mission`, `missionResponse`, `review` |
| Visit preparation + questions | yes | `preparation` |
| Life events, moments, victories | yes | `personalEvent` |
| Relapse plan (own signs + coping) | partial | `blueprint` + doctor `carePlan` |
| Check-ins/adherence reaching the doctor | **no** | not an incoming kind on the clinic (227 list) |
