# Hardware and model speed: development PC (T0.4, 2026-11-30)

i3-4150, 2 physical / 4 logical cores, 7.9 GB RAM (1.2–1.4 GB free during the runs), no NVIDIA GPU, Windows 10 19045.
**This is not the doctor's PC.** Command: `scripts\alexa-v2\rapport-materiel.cmd` (installed copy: `resources\cabinet\`).

| Measure | Run 1 (11:58, packaged files, app runtime) | Run 2 (12:02, repository files) |
|---|---|---|
| Disk read, 1 GB | 262 MB/s | 344 MB/s |
| MiniCPM 1B, 2 threads (app setting): read / write | 25 / 8.0 tok/s | 32 / 7.3 tok/s |
| MiniCPM 1B, 4 threads | 25 / 7.5 tok/s | 26 / 10.3 tok/s |
| Kokoro fp16, one 15-word sentence (5.0 s of audio) | load 12.2 s, **21.2 s** | load 5.2 s, **9.2 s** |
| Whisper small int8, 5.0 s of audio | failed (script bug, fixed) | load 7.2 s, **14.5 s** |
| e5-base, one query | load 19.6 s, 0.18 s | load 6.4 s, 0.16 s |

Reading:
- Timings vary up to 2× between two runs minutes apart (background load, little free memory). Compare engines inside one run only.
- Speech to text and text to speech are each many times over the §3 targets on this PC. The language model reads about 30 tokens/s, so a 1,500-token system prompt costs about 50 s when it is not cached.
- Searching the books is not a bottleneck once the model is loaded.
