# Server interruption banners: measured cause (T0.6, 2026-11-30)

**Set-up.** Packaged server (T0.5 code) on the i3-4150 / 8 GB, clone database. Health probed every 5 s from a separate
process, 10 minutes per scenario. A "banner" is two failed probes in a row. **busy** = voice preparation plus Alexa
questions and book searches back to back. **saturated** = busy while another program runs 4 normal-priority CPU threads.
Priority *low* = what the clinic's scheduled task gives today (`configurer-cabinet.ps1:309` sets none).
Command: `node --env-file=.env scripts/alexa-v2/mesure-interruptions.mjs --minutes 10`.

| Scenario | Priority | Probes | Failed > 3 s / banners | Failed > 15 s / banners | Probe p95 | Longest event-loop block | Turns answered | Lowest free RAM |
|---|---|---|---|---|---|---|---|---|
| idle | low | 120 | 0 / 0 | 0 / 0 | 18 ms | 2.8 s | – | 2.4 GB |
| idle | normal | 120 | 0 / 0 | 0 / 0 | 22 ms | 1.1 s | – | 2.5 GB |
| busy | low | 119 | 1 / 0 | 0 / 0 | 62 ms | 7.5 s | 173 of 174 | 0.32 GB |
| busy | normal | 119 | 1 / 0 | 0 / 0 | 22 ms | 8.1 s | 173 of 174 | 0.49 GB |
| saturated | **low** | 83 | **56 / 4** | **14 / 1** | 15 s | **182 s** | **0 of 1**, voice preparation unfinished | 3.2 GB |
| saturated | normal | 118 | 2 / 0 | 0 / 0 | 0.17 s | 13.2 s | 31 of 33 | 0.46 GB |

3 s is the probe budget of the build installed on this PC when the owner saw the banners (`44e6e9a1`). The folder to
take to the doctor (`baf07d38`) waits 15 s.

## Causes, in order

1. **Low process priority (dominant).** With the same load, going from low to normal priority takes failed probes from
   56/83 to 2/118 and banners from 4 to 0, and Alexa answers 31 questions instead of none. At low priority, any program
   that uses the whole processor nearly stops the server. → **T2.1** (server at normal priority, AI processes below it,
   bounded threads).
2. **Heavy work inside the process that answers the health check.** Without any other program, one failed probe and a
   7.5–8 s freeze still happen at both priorities, while `serveur-perf.jsonl` shows model-file checks (58 per run:
   language-model file, archive, 50 runtime files, 6 voice files) and the book-search model running in the server.
   Under saturation a single check stayed "in progress" for minutes. → **T2.2** (AI worker outside the server) and
   **T2.3** (files checked once per version, model kept loaded).
3. **Little free memory (contributing, not isolated).** Free RAM fell to 0.3–0.5 GB under load on this 8 GB PC. Its
   share of the freezes was not measured. The doctor's PC has 16 GB.
4. **A strict probe (amplifier).** At 3 s, one slow answer counts as a failure; at 15 s only saturation at low priority
   fails. → **T2.4** (tolerant probe, sleep/resume, hang watchdog).

## What this does not prove

- One run per scenario, on the development PC, not the doctor's.
- The CPU hog is synthetic. The database runs in Docker here, not as the clinic's Windows service.
- The desktop window, sleep/resume and the second (reception) PC were not part of the test.
- The freezes were seen alongside the AI work; the exact share of hashing versus model loading is not separated.

## If it happens on the doctor's PC: collect the same day

Run in an **administrator** PowerShell on the PC that showed the banner. The zip stays on that PC until carried by hand.

```powershell
$d="$env:USERPROFILE\Desktop\mindcare-journaux-$(Get-Date -f yyyyMMdd-HHmm)"; New-Item -ItemType Directory $d | Out-Null; Copy-Item "$env:ProgramData\MindCare\logs\*" $d -Recurse -ErrorAction SilentlyContinue; Copy-Item "$env:APPDATA\mindcare-os\desktop-lifecycle.jsonl*" $d -ErrorAction SilentlyContinue; (Get-ScheduledTask MindCare-Clinic-Server).Settings | Select-Object Priority | Out-File "$d\priorite-tache.txt"; Get-Process node,postgres,llama-server,python -ErrorAction SilentlyContinue | Select-Object Name,Id,PriorityClass,CPU,WorkingSet64 | Out-File "$d\processus.txt"; Compress-Archive $d "$d.zip"
```

Logs rotate. From the next build they keep several days, but run it the same day anyway.

## After T2.1 (2026-12-01): server raises itself to normal, AI engines below normal

Same saturated scenario (4 busy threads on the 4-thread i3), 10 minutes each, build of this branch.

| Started at | Server runs at | Probes | Failed > 3 s / banners | Turns answered | Voice preparation | Longest event-loop block |
|---|---|---|---|---|---|---|
| low (as the old clinic task) | normal (raised itself) | 118 | 1 / 0 | 15 of 15 | unfinished | 15.1 s |
| normal | normal | 119 | 1 / 0 | 15 of 15 | unfinished | 9.5 s |

Before (T0.6): low = 56/83 failed, 4 banners, 0 answers; normal for everything = 2/118, 0 banners, 31 of 33 answers, voice ready.

**Trade-off.** Banners are gone. Under an artificial full load, the engines below normal are starved: half as many answers and the voice not ready in 10 minutes, against all-at-normal. Kept as approved (the doctor’s own programs go first); to revisit with the soak (T2.11) and the latency rerun (T2.12). The event-loop blocks come from work still inside the server (T2.2).

## After T2.2 (2026-12-01): hashing and book-search model in a separate process

| Scenario | Started at | Probes | Failed > 3 s | Event-loop p99 (worst minute) | Longest block | Turns answered in 10 min | Voice preparation |
|---|---|---|---|---|---|---|---|
| busy | low | 120 | 0 | 67 ms | 7.0 s | 155 | done |
| busy | normal | 120 | 0 | 75 ms | 1.7 s | 175 | done |
| saturated | low | 120 | 0 | 76 ms | 1.8 s | **2** | unfinished |
| saturated | normal | 120 | 0 | 72 ms | 2.0 s | **2** | unfinished |

Target met: p99 < 200 ms, 0 failed probes (before: saturated blocks up to 182 s).

**Cost.** Under the artificial full load the second request (the first book question) waited for the whole window: the helper process runs below normal, like every engine in the plan, and is starved while four threads spin. Not seen in the busy scenario. Open point for the soak (T2.11): run this helper at normal priority if it happens with a realistic load.

One 7 s block remains in one busy run; its source is not identified.
