# 01 — Vision: one living thread between two visits

**Principle:** fewer, deeper, linked features.
- Every patient action changes something the doctor sees.
- Every doctor action becomes something the patient keeps.
- Nothing is compared with a population, and there is no health score.
- The only comparison is the patient with their own past.

## The journey and where the app lives

| Moment | Patient app | Doctor (PC / Alexa / phone) |
|---|---|---|
| Before the visit (48 h) | **Avant ma séance**: a prep that drafts itself from their own data, plus the question jar | The brief is pinned on the consultation; Alexa says « prépare-moi ma prochaine patiente » |
| Visit | — | Consultation shows the aftercare panel: mood × treatment and questions to tick |
| After the visit | **Ce qu'on s'est dit**: plain-language recap, next steps, missions | Alexa drafts the recap; the doctor approves; the outbox sends it |
| Between visits | **Aujourd'hui**: 10-second check-in, doses, missions; **Mon fil** timeline | **Radar « Qui a besoin de moi »** ranked by change from each patient's own baseline |
| Relapse risk | **Mon signal d'alerte**: their own signs, their own steps, the Navigator | A flag only with explicit consent, never an emergency service |
| Monthly | **Mon mois**: a story recap, optional "share with my doctor" | Cabinet overview: engagement and adherence spread |
| Discharge | Mon fil stays theirs (export / print) | The binding is revoked; history is retained per the ADR |

## Feature bet

| # | Feature | Patient value | Doctor value | Data (existing first) | Wow | Effort | Safety |
|---|---|---|---|---|---|---|---|
| 1 | **Aujourd'hui** home (ref-4) | One screen answers "what now?" | — | checkin, adherence, mission, appointment | Living blob greets you; tiles count up from *their* week | M | No "0" tiles: invitations instead |
| 2 | **Check-in with the blob** (ref-9) | 10 s, playful | Mood/sleep trend | `checkin` | Blob face and shape follow the emotion carousel; a personal insight at the end | M | Insight compares with their own past only; "difficile" + high intensity opens the Navigator offer |
| 3 | **Medication companion** (ref-1/2) | Never wonder "did I take it?" | Adherence heat-grid, early tolerance | doctor `treatment.schedule` + `adherence` | Day strip, morning/noon/evening, "taken at 08:02", progress bar | M | Reminders only when the doctor authorises them (`remindersAuthorizedUntil`, null today); no dose advice |
| 4 | **Side-effect check** (day 3/7/14 after a change) | Feels followed | Early tolerance | `checkin.effects` text, keyed to the treatment version | Card appears by itself after a published change | S | Free text, no symptom checker |
| 5 | **Mon fil** timeline (ref-3) | Their story in one place | — | every record kind | One dark hero card (next visit), nodes per day, filters as lenses | M | Retires History/Events/Moments/Victories/Constellation pages |
| 6 | **Avant ma séance** | Arrives prepared | One-page brief | `preparation` + own data summary | Draft pre-filled: "how I've been" in their own numbers | M | Patient edits before sending; sent = shared revision |
| 7 | **Ce qu'on s'est dit** recap | Keeps the visit | Faster closure | doctor `doctorNote` (+ `mission`) | Appears in Mon fil, replayable before the next visit | S (patient) / M (Alexa draft) | Doctor confirms; Alexa only drafts |
| 8 | **Missions** (activity prescription) | Clear steps, rings | Result flows back | `mission`, `missionResponse`, `review` | Step cards with progress rings; done → gentle burst | S | Burst only on a real completion |
| 9 | **Mon signal d'alerte** | Their own plan in a tap | Shared plan | `blueprint` + doctor `carePlan` | Co-written plan; the app notices their own words in check-ins | M | Never claims real-time watching; Navigator path kept |
| 10 | **Mon mois** stories | Pride without guilt | Optional share | own records | Stories-style swipe: best days, check-in rhythm, victories | M | No streak shaming, no lost progress |
| 11 | **Voice to my doctor** | Speak instead of type | Hear the tone | `message` + media (existing) | Live waveform recorder | S | Transcription only on the cabinet PC |
| 12 | **Garden of consistency** | Visible care | — | count of days with any entry | A sky that fills with stars per active day; never empties | S | Merged into home + Mon mois, not its own page |
| 13 | Doctor **Radar** | — | Who needs attention, and why | incoming `checkin`, `adherence`, unread objects | Ranked list with a plain-French reason and a sparkline | M | Orders attention, never diagnoses |
| 14 | Doctor **patient panel** | — | "Did the change help?" in one glance | series + treatment versions | Mood/sleep line with dose-change markers; adherence heat-grid | M | Read through the audited gate |
| 15 | **Alexa × Aftercare** | — | Voice brief, radar, drafts | the gates above | « Qui a besoin de moi ? » | M | Read-only answers immediate; writes = confirmation card |
| 16 | **Linking by short code / QR** | Scan, done | 2-click binding | binding gate (227) | QR on the doctor PC, code in the app | M | Doctor still verifies identity + consent; synthetic only |

### Must-ship V2
1, 2, 3, 5, 6, 7, 8, 13, 14, 15 (radar + brief + unread + mission draft), plus the demo mode.

### Next
4, 9, 10, 11 (waveform), 12, 16, the doctor phone radar (code without a local Android toolchain), and the cabinet overview with real volume.

### Rejected
- **Copilot chat.** No cloud LLM may receive patient content, and the local model is the doctor's, not the patient's.
- **Atlas and Letters as top-level features.** They stay reachable from Studio but leave the nav.
- **Care Rooms as pages.** Their steps fold into the relapse plan.
- **Home breathing timer.** It survives only inside the Navigator / relapse plan.
- **Any population comparison or "wellness %".** Forbidden by the clinical rules.

## Schema delta (minimal)

**Doctor — migration 237 `aftercare_v2_signals`:**
- Admit the incoming kinds `checkin` and `adherence`. A wrapper validator is added in the same way as 228 did; bodies are bounded and reject unknown fields.
- Read gate `app.list_aftercare_radar()`: audited, RLS-scoped, baseline-relative reasons.
- Read gate `app.get_aftercare_series(p_patient)`: daily mood/sleep/adherence series plus treatment versions.
- No new table.

**Sanad — migration 011:**
- Admit sharing of `checkin` and `adherence`.
- A per-patient standing choice "partager mes points du jour avec ma docteure" in `preferences.shareDaily` (off by default). When it is on, each saved check-in/dose is shared as its exact revision; the existing per-revision model still applies.

## Decisions taken without a gate (owner instruction, 2026-11-26)

- **Visuals:** follow the 9 references, including gradients and glass. VISUAL_LANGUAGE.md does not bind the aftercare surfaces.
- **Full loop today:** both apps on loopback on the doctor's PC (`scripts/aftercare-demo.mjs`). The Vercel app stays standalone-synthetic, and no Vercel→PC path is opened.
- **Demo data:** lives only in a throwaway cluster built by the demo script. It is never written to the cabinet DB and never ships as a seed.
- **Charts:** shared hand-written SVG primitives on both sides (no new dependency; the doctor app already draws its charts this way).
- **Phone:** no JDK/Android SDK on this PC. The phone slice is written but marked UNVERIFIED until a toolchain is installed (a download needs the owner's OK).
