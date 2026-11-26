# 02 — Design system (patient Sanad V2 + doctor Suivi)

The two apps are siblings: the same radius, glass, motion and chart language. The patient app is airy; the doctor app is denser.

## Tokens: patient (`app/sanad/v2.css`, `--v2-*`)

| Token | Value | From |
|---|---|---|
| base | `#F5F3F1` → `#EFEBFF` vertical gradient, plus a lavender `#D2C9FE` and mint `#BFEFDF` radial glow | ref-4, ref-7 |
| primary | periwinkle `#6F63F6` → `#9A8BFF` gradient | ref-4 goal card / FAB |
| lavender | `#D2C9FE` (chips, bars, selected pills) | ref-7 |
| coral | `#F29E9B` (gentle attention, never alarm) | ref-7 |
| mint | `#7FD8B5` / `#DDF6EC` (success, "taken") | ref-1 |
| sky | `#8FD3F2` / `#DCF2FB` (blob, calm) | ref-9 |
| ink | `#1F1B3A`; muted `#6E6A85` | — |
| dark card | `#1E1B2E` with a white hairline wave pattern; one per screen at most | ref-3 |
| glass | `rgba(255,255,255,.62)`, `backdrop-filter: blur(18px) saturate(140%)`, 1 px `rgba(255,255,255,.85)` border | ref-4 |
| radius | cards 28, tiles 24, pills 999, chips 14 | refs |
| shadow | `0 18px 40px -18px rgba(76,61,190,.28)` (soft lavender), FAB `0 14px 30px -8px rgba(111,99,246,.55)` | ref-4 |
| night | base `#121022` → `#1B1736`, glass `rgba(36,32,64,.62)`, ink `#F1EEFF` | — |

**Type:**
- Manrope (UI) and Jakarta (numbers), both local.
- Serif display stack (`'Iowan Old Style','Palatino Linotype',Georgia,serif`) for emotional moments: check-in question, recap, month story (ref-9).
- Scale: 12 / 14 / 16 / 20 / 26 / 34 / 44.

## Tokens: doctor (`src/styles/tokens.css`, `--suivi-*`)

| Token | Value | From |
|---|---|---|
| ocean | `#72B0BE`, `#CDE9F2` | ref-8 |
| sage | `#D6EBB4` | ref-8 |
| deep teal | `#033236` (pill nav, highlighted bar) | ref-6 |
| lavender / coral | `#D2C9FE` / `#F29E9B` (heat-grid, delta −) | ref-7 |
| surface | `#F5F3F1` page, white cards, radius 24 | ref-7 |

## Components

| Component | Notes |
|---|---|
| **Pill nav** | Floating, 4 items plus a raised centre FAB (+). Safe-area aware. Content gets `padding-bottom: calc(nav + 24px)` so nothing is ever hidden. |
| **Stat tile** | Coloured icon chip, count-up number, label. The empty value is an invitation ("Premier point ?"), never 0. |
| **Goal card** | Primary gradient, progress bar, illustration, round arrow button. |
| **Task row** | Round check (animated tick), title, time, status chip (`À prendre` / `Pris 08:02` / `Oublié`). |
| **Day strip** | 7 pills; selected = filled dark/primary pill with a dot. |
| **Segmented control** | Matin / Midi / Soir. |
| **Timeline** | A vertical rail with nodes; one dark hero node card. |
| **Blob** | SVG path morph by mood (calm / mixed / difficult × 6 emotions); idle breathing; reacts to tap. |
| **Ring** | SVG progress ring with an animated stroke. |
| **Capsule bars** | Rounded bars, one highlighted with a value bubble (ref-6). |
| **Line chart** | Smooth curve, gradient area, highlighted point and tooltip, dose-change markers (ref-8). |
| **Heat-grid** | Rounded cells with lavender intensity (ref-7). |
| **Delta chip** | `+2` mint / `−3` coral, relative to *own* baseline. |

## Motion (`motion/react` on Sanad, CSS on the doctor side)

- **Springs:** cards use a spring (stiffness 260, damping 26); list reveal staggers by 40 ms; screen enter is 240 ms ease-out-expo.
- **Counters and rings:** numbers count up over 700 ms; rings fill over 900 ms.
- **Blob:** breathes on a 4 s scale cycle; squash on tap; a shape morph on emotion change.
- **Haptics:** `navigator.vibrate(8)` on check / snap, guarded.
- **Bursts:** confetti/particles only on a real milestone (a mission completed, all of today's doses taken).
- **Reduced motion:** every transition becomes instant, there is no idle animation, and counters show their final value.
