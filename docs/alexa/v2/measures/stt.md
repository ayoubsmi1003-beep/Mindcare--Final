# Speech to text (T6.2, 2026-12-01): Parakeet v3 int8 chosen

Synthetic corpus (T6.1, `scripts/alexa-v2/corpus-voix.py`, 360 clips); `scripts/alexa-v2/mesure-stt.py`, 2 threads, i3.
Compared on the 135 clips both engines transcribed: the Whisper run was stopped early (owner: no long tests).

| Engine | WER % | Name words right % | Drug words right % | p50 s | p95 s (clips ≤ 8 s) |
|---|---|---|---|---|---|
| **Parakeet v3 int8** | 28.4 | 35.7 | 18.3 | 1.6 | 2.5 |
| Whisper small int8 (current) | 31.2 | 32.5 | 18.3 | 11.7 | 32.9 |

At 10 dB noise: WER 33.0 vs 38.9. Whisper times were taken while the PC was also running other work.

**Decision (plan rule): Parakeet.** Lowest WER within the 3 s limit, names not worse.

**Limits.** Synthetic voices only; no real microphone or room. Both engines miss most proper names and drug names, so
a spoken patient name often needs the doctor to confirm or correct it.
