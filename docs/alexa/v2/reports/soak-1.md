# Soak 1 (T2.11), 2026-12-01, dev PC (i3, 8 GB)

Packaged server started below normal, dev campaign looping, 4 busy threads, desktop app's own probe rule.
Script: `scripts/alexa-v2/endurance.mjs` (180 min).

| Measure | Result | Target |
|---|---|---|
| Health probes / failures / banners | 2143 / 0 / **0** | 0 banners: **met** |
| Slowest probe | 1.9 s | |
| Turns / errors / over 10 min | 1069 / 0 / 5 | |
| Server stopped | no | |
| Event-loop p99, median minute / worst | 119 ms / 1799 ms | < 200 ms: **NOT met** |
| Minutes with p99 > 200 ms | 23 of the 96 still on disk (0 of the first 54, read live) | |
| Lowest free memory | 289 MB | |

Reading: 5 slow minutes (12:55-13:03) coincide with a large file deletion on the PC, which also removed the first
hour of per-minute logs. The others (13:54-14:30) have no identified cause; low free memory is a guess, not
measured. Re-check with the final soak (T8.3).
