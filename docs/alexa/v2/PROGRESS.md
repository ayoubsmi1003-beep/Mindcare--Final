> **Remplacé le 2026-12-03** par [`../transformation/`](../transformation/AGENT_HANDOFF.md). Conservé comme historique ; ne plus exécuter.

# Alexa v2: progress

The loop reads PLAN.md §0 and this file first. Take only the first unchecked task.

Owner 2026-12-01 (credits are limited): finish fast, spend few tokens. Do not redo the lost v1 per-turn results. No review agents except for a database migration or auth change; short updates; no idle wakeups.
Decided: skip T2.12 (measurement only) and T3.x (update path: the doctor installs fresh); go from T2.11 to T4. T4.1 is checked by unit tests (no per-turn v1 comparison).

## Owner decisions 2026-12-01
See PLAN.md « Owner changes of 2026-12-01 ». Migration 238 applied to `mindcare` (backup first:
`E:\MindCare\backups\mindcare-avant-238.dump`, 369 MB, 214 -> 215 migrations, 1558 patients unchanged).

## Round 3 (2026-12-01): see PLAN.md « Round 3 ». Architecture: hybrid, classifier + TypeScript primary, Qwen fallback. T4.6 and 238 kept; T5.1-T5.8 kept; Phase 3 / ADR-043 DEFERRED with owner approval; no real-microphone tests, no soak; only the 555 campaign. Done today: router (77 % on 43 unseen wordings), slots, STT measured (Parakeet 28.4 % WER 1.6 s vs Whisper 31.2 % 11.7 s), TTS measured (no candidate passes: keep Kokoro), book passages as written in v2, package built. Next: E1 measure.

## E1 dev exam, 2026-12-02 (357 dev turns, packaged server, clone database)
| Run | Turn correctness | Wrong-patient answers | Values from nowhere |
|---|---|---|---|
| v1, T1 baseline (model working) | 30.1 % (103/342) | see baseline-v1.md | see baseline-v1.md |
| v2 router first, model refused (invalid test copy) | 19.3 % | 13 | 31 |
| v2 router first, Qwen fallback working (prepared copy) | 21.1 % (72/342) | 43 | 65 |
| v1 + classifier judge (ALEXA_MEANING=2), model refused (invalid test copy) | 29.2 % | 11 | 23 |

Reading: the 80 % gate is far away. Routing is not the main loss: most failures are « valeur-absente » (the answer lacks the expected value) because the v2 executor re-implements reads v1 does better (next / first / last appointment, finance measures, name filters). The Qwen fallback adds wrong-patient and invented answers (43 and 65): it must not answer a clinical or patient turn in v2. A fair v1 + ALEXA_MEANING=2 run needs the prepared copy and about 4 h (v1 model turns take 35-226 s): NOT RUN.
Router: 37 of 43 unseen wordings (86 %); catalogue classifier 36 of 51, 19 of 19 when sure. v2 and ALEXA_MEANING stay OFF by default; v1 is unchanged.
Owner changes of the same day: book cloning and re-indexing dropped (T5.2, T5.3 cancelled; improve retrieval on the existing index only); migration 238 no longer a delivery problem (fresh install on the doctor's PC).

## Round 4 (2026-12-02): capability architecture
Approved roadmap is in PLAN.md (Round 4). Phases: P1 stage trace, P3 time grammar, P2 capability registry, P4 entity recovery, P5 meaning-level candidates, P6 memory, P7 book retrieval, P8 phrasing, P9 gate.
Owner decisions pending: D1 migration for diagnosis/medication/last-visit filters; D2 optional local model arbiter; D3 re-chunking stays cancelled.
Done so far: validator, domain-cue prior, follow-up deltas, natural wording, clarification, multi-clause (all v2, off by default).

### Planner model on the dev i3 / 8 GB, 2026-12-02/03 (same 12 fresh questions, same 63 blind turns, validator in the loop)
| Model | Fresh 12 intents | Blind intent right | Blind output kind right | Blind full plan agreement | Median / max per turn | Server RAM peak | Lowest free system RAM |
|---|---|---|---|---|---|---|---|
| Classifier + slots (before today's changes) | n/a | about 73 % | about 68 % | 23 of 63 (37 %) | under 1 s | n/a | n/a |
| Qwen3-4B Q4_K_M | 11 / 12 | 51 / 63 (81 %) | 51 / 63 | 13 of 63 (21 %, subject errors; validator was not yet in the loop) | 30 s / 169 s | not measured (probe bug) | not measured |
| Qwen3.5-2B (lmstudio Q4_K_M) | 8 / 12 | 19 / 63 (30 %) | 43 / 63 (68 %) | 2 of 63 | 32 s / 203 s | 1.4 GB | 0.55 GB of 8.05 GB |
Qwen3.5-2B first printed only « GGGG » with the unsloth quantisation of the same name on runtime b11429 (no flag changed it); the lmstudio-community file works. Owner choice 2026-12-03: Qwen3.5-2B is the main model. Measured reading: as a free planner it is clearly weaker than Qwen3-4B and than the classifier, and the 8 GB PC runs with about 0.5 GB free while it works, so it is kept for the roles where a model adds value (optional arbiter on uncertain meaning, phrasing), not as the sole reader of the question. Nothing in production changed (v1 keeps MiniCPM; ALEXA_ENGINE stays off).

### Round 4 dev exams on the real clone, with stage traces (2026-12-03)
Clone of `mindcare` (1,558 patients, 8,143 consultations, 15,645 drugs, 48,760 book passages, migration 239) enriched with 196 diagnoses and 238 active treatments. Engine v2 on Qwen3-4B (test copy only, not packaged). Scored against the clone's SQL truth. v1 baseline 30.1 %.
| Run | What changed | Correct | Two readings asked | Asked back (patient/period) | Wrong-patient | Invented |
|---|---|---|---|---|---|---|
| r4 | first run after migration 239 | 92 / 357 (25.8 %) | 61 | 47 | 20 | 41 |
| r5 | finance instants, names, unread-word guard | 84 (23.5 %) | 82 | 61 | 11 | 38 |
| r6 | + entity linking limits, book follow-up routing | 89 (24.9 %) | 76 | 60 | 6 | 41 |
| r7 | + model supplies WHAT not WHO, grounded conditions said back | 97 (27.2 %) | 54 | 62 | 12 | 41 |
Groups in r7: single questions 70 / 240, multi-turn follow-ups 7 / 63, books 20 / 45 singles and 1 / 15 follow-ups (r4), garbled speech 0 / 9.
Confirmed root causes (from traces and SQL, not guessed): finance reads crashed on bare dates (readFinanceView needs midnight-Algiers instants); an unrecognised status word (« en attente de signature ») dropped the filter and counted every consultation (8,336 for 8,160); name extraction took the sentence-opening capital; the gate's name search matches fragments (« Benchergui » for « Chergui »); my own blanket ban on model plans turned clear questions into « two readings »; book follow-ups with a pronoun were routed to patient reads; book retrieval cites a far passage in 8 of 25 single misses, the right section but wrong page in 11, and no page in 6.
r8 (name-capital, typo of « mois », reverse phone lookup said as unsupported, WHEN read by the grammar not the model) is the next exam. Still open: book retrieval relevance and sentence-level quoting, garbled speech, « plan de la dernière note », visit-frequency grouping. v2 stays OFF by default; nothing packaged or installed.

## Correction (2026-12-03, WP-A0)
r7 is 97/342 = 28.4 % (the scorer's denominator), not 97/357 = 27.2 %. The v2 model pinned in `model-policy.ts` is Qwen3-4B, not Qwen3.5-2B.

## Next
T6 (voice), then T7. T4.11 and T4.12 are not done; v2 stays off by default.

Handoff: packaged test copy is `.eval-out/dist-t23` (after `pnpm build:desktop`, copy `dist/win-unpacked/resources/{serveur,voix}` over it). `.eval-out/dist-v1` and the v1 per-turn results are deleted. Never push or merge, never write to the `mindcare` database, never put campaign sentences in code, tests or prompts.

## BLOCKED
- Nothing pushed or merged.
- Owner question (does not block before T6.4): Pocket TTS needs PyTorch (~2.5 GB) and a gated Hugging Face download (accept terms with an account). Recommendation: drop it; compare Kokoro and Piper only. Not downloaded.


## Found while measuring (for the v2 work)
- T2.3: production builds strip `console.info` (next.config `removeConsole`): `ALEXA_LOCAL_TIMINGS` shows nothing in a packaged server. `pnpm eslint src/server` has one older error (`monograph-roots.ts:29`). `ALEXA_PROFILE` is not yet an allowed cabinet variable (T2.10). One model question = 5 model calls in v1.
- T2.2: under sustained full load the below-normal helper is starved (first book question never returned within 10 min). Decide at T2.11 whether it runs at normal priority. A hung helper delays a book question up to 180 s before the word-search fallback. `tokenizer_config.json` of E5 is not hash-pinned (older than this change).
- T2.1: `pnpm build:desktop` in this worktree stops at `verifier:paquet` because `resources/snapshot/{base.dump,manifest.json}` (git-ignored reference snapshot) are absent. Copy them from the deployment worktree or regenerate (T8.1) before any release build.
- T2.1: revisit engine priority at T2.11/T2.12 (under sustained full load, below-normal engines are starved).
- T1.7: the same 40 questions cost a median 2.8 s typed and 116.8 s in the spoken turn (one word-for-word transcript: 0.9 s typed, 171.8 s spoken). Cause not established: measure again in T2.12 with memory and process logs (voice engines + model on 8 GB, screen `/jarvis`, conversation history).
- T1.7: two charge totals for the same month in v1. `get_charges_list` (mig 190) adds every active recurring charge in full; `charges_sur_periode` / finance overview (mig 180) prorates from the start date. Seen: 232 000 vs 230 167 DA for 2026-11. v2 charge answers must use one rule (the finance overview one).

## Known failures
Baseline recorded by T0.1 (2026-11-30, commit baf07d38): 7303 passed, 3 failed, 152 skipped; 524 files passed, 3 failed, 54 skipped. Any other failure is new.
- `tests/unit/knowledge-stahl-chunker.test.ts`: file does not load (ENOENT, git-ignored Stahl asset absent).
- `tests/unit/alexa-v8-adversarial-manifest.test.ts` > preserves the frozen 200-case manifest byte for byte (hash mismatch, line endings).
- `tests/unit/contrat-workspace.test.ts` > 2 tests « la charge BRUTE … » (date-dependent).
- The campaign guard allows 18 coincidences with code written before the campaign (`tests/eval/alexa-v2-555/recouvrements-anterieurs.json`). Code later GENERATED from `intent-catalogue.ts` (T4.2) would carry some of them to new files: check, do not copy from the campaign.
- `node --test tests/unit/electron-package-artifact.test.mjs` (not run by vitest; needs git-ignored `resources/pgsql`): 6/7, « does not reject unchanged inventory-pinned assets » fails identically on the untouched deployment branch.

## Decisions
- 2026-11-30, owner: cabinet PC is an i7 4th gen, 4 cores, 16 GB, about 2x faster than the dev i3-4150 (8 GB). Settled: do not ask again.
- 2026-11-30 ~20:40, owner: « stop » then « continue the loop … u have all my permissions work autonomously without asking for any permission ». Apply: do not stop to ask; decide and record the decision here. Still not done unattended (leave it, list it at the end): push, merge, and anything that could irreversibly damage `mindcare` (no backup), the installed app, ProgramData or the doctor’s data; a verified backup comes first if such a step is unavoidable.
- Correction (T1.7): the « app rejects record IDs » finding of T1.6 was WRONG. `mindcare` has 0 such IDs; all of them were created by `enrichir-eval.sql` (`md5()::uuid`). Fixed there (v4 format, same data drawn, check added); 27 dev and 1 sealed campaign screen references converted. No app change needed. Owner question withdrawn.
- 2026-11-30, owner at loop start: "start the plan in loop mode - you have all my permissions". Read as: run the plan without asking for routine steps. The stop gates of PLAN.md §0.6 still apply (writes to `mindcare` / ProgramData / installed app / doctor data, new tables, unlisted downloads, ADR-043, push, merge).
- Quality targets (§3) are proposed, not yet approved by the owner.
- Transcript is sent immediately (owner's choice).
- T1.2 limits (for T1.3 / T1.6): oracles were tested on 2026-11-30 only, so score against the oracle RESULT on the run day (an « empty » turn may not be empty later); `allowed_names` is a snapshot, so also allow names in the oracle result and in the question; the « arrived/absent » action families target appointments already marked completed, so a refusal with a reason counts as correct; 20 app-usage turns have no oracle (grade by hand rubric); the data has absurd birth dates (1572, 2047). Author tested oracles and read book pages read-only (needed for correct page gold).
- T1.1 (deviation): the golden data had no payments, diagnoses, prescriptions, allergies, sex or recent appointments. `scripts/alexa-v2/enrichir-eval.mjs` adds synthetic ones to the CLONE only, relative to the run date. Each campaign run: `dropdb mindcare_eval`, `clone-db.mjs`, `enrichir-eval.mjs`, then oracles with `:as_of` = now. The clock is therefore NOT fixed (the app uses the real date). No lithium in the medicine catalogue.
- T0.3: the harness runs a COPY of the deployment build (`.eval-out/dist-v1`, 4 GB), not its `dist/`: on drive E the model folder fails Alexa's access check. `.env` is only passed to the server with `--env-file`, never read or printed; the clone account gets a random password per run.
- Incident (fixed): T0.1 ran `icacls … /T` with inheritable grants, which left the copied model files in `.cache/alexa/minicpm` unreadable until T0.3. Never use `/T` with `/inheritance:r`: lock the empty folder, then copy.
- Packaged copies under `.eval-out/dist-*` are about 4 GB each; `dist-baseline` and `dist-obs` are unused. Reuse a copy when the code did not change.
- Owner follow-up: `.eval-out/dist-baseline` (4 GB, broken first copy) is unused and can be deleted by hand. Folders on drive E inherit write access for any Windows account of this PC (not changed).

## Measures
- T0.10: Parakeet 1.1-1.8 s vs Whisper 8.6 s; Piper 0.7-1.7 s first sound vs Kokoro 9.9 s; cached plan 10-13 s (MiniCPM, Qwen 0.6B, LFM) — no model meets T4.3 6 s rule yet; indexing 14-41 h. `measures/modeles-i3.md`.
- T0.9: v1 spoken end to end P50 18.3 s / P95 137 s; transcription 8.3 s; first sound 5.1 s; model-routed turns 35-226 s. `measures/v1-latence.md`.
- T0.7: browser path transcribes at every level (-12 to -48 dBFS), 14 s after speech; installed path cuts voice preparation at 120 s (reproduced). Owner log zip never received: not proven to be what the owner met.
- T0.6: dominant cause of the banners = low process priority (saturated PC: 56/83 probes fail, 4 banners, 0 answers; normal priority: 2/118, 0 banners, 31 answers); second = hashing and book-search model inside the server (7.5-8 s freezes). `measures/interruptions.md`.
- T0.5: first book search blocks the server event loop 7.5 s and 9.1 s (two runs, i3, nothing else asked of it). Installed health probe budget at the time of the owner's logs: 3 s.

## Tasks
- [x] T0.1 Start point and environment
  - ancestor check OK, typecheck 0, voix:verifier 33/33 (after LF re-checkout of 8 pinned files), `pnpm install --offline` (no download), model folder ACL restricted. Commit 8e086aed.
- [x] T0.2 Evaluation clone of the database
  - `mindcare_eval` = 1558 / 8143 / 48760; owners, grants, RLS, 119 policies identical to `mindcare`; 8 min 25 s; a second run refuses to overwrite. Commit: `feat(alexa-v2): evaluation clone`.
- [x] T0.3 Packaged-server harness
  - self-check on `mindcare_eval`: health OK, sign-in OK, « Bonjour » answered in 592 ms (HTTP 200, done); refuses `mindcare`; port freed.
  - command: `node --env-file=.env scripts/alexa-v2/serveur-paquet.mjs --self-check` (needs `--preparer` once).
  - security review: 2 ROUGE fixed (clone counts now really read-only; whole copy locked before copying).
- [x] T0.4 Hardware and speed report
  - runs here with the app's own runtime and via the .cmd; on this i3: Kokoro 9–21 s per sentence, Whisper 14.5 s for 5 s of audio, MiniCPM 7–10 tok/s. `measures/materiel-i3.md`.
  - shipped under `resourcescabinet` (config + checker updated; not proven in a built package until T8.1).
- [x] T0.5 Observability (logs only)
  - `serveur-perf.jsonl` (5 lines in 5 min on the packaged server), `voix.log` (exact list of error classes and codes), desktop probe summary per minute, 5 x 2 MB rotation. Security review: 1 ROUGE (open code pattern) fixed.
  - 12 new tests; 87 related files / 1238 tests, typecheck, lint, build green.
- [x] T0.6 Measure the cause of the banners (no fix)
  - six 10-minute scenarios; causes mapped to T2.1, T2.2, T2.3, T2.4. `measures/interruptions.md`.
- [x] T0.7 Reproduce "no transcription"
  - cause reproduced on the real proxy (red test, expected-to-fail, `MINDCARE_TESTS_LENTS=1`). The browser E2E (own config, no proxy) passes at 5 levels, so the red test lives in the proxy test, not the E2E. `measures/transcription.md`.
- [x] T0.8 Fix "no transcription" (owner priority)
  - proxy 120 s → 660 s for voice preparation (slow test 125 s now passes), « pas compris » shown and said once; browser 12/12; 90 files / 1252 tests, typecheck, build green.
  - real-microphone check by the owner still PENDING (needs a build with the fix).
- [x] T0.9 v1 latency per stage
  - 20 load questions typed and spoken; table and observed failures in `measures/v1-latence.md`.
- [x] T0.10 Downloads and candidate speeds
  - all §6 files except Pocket TTS, checksums verified (`downloads.md`); sherpa-onnx 2.x lacks the Piper phoneme step; `measures/modeles-i3.md`.
- [x] T1.1 Inventory for the campaign author
  - `campagne/inventaire.md` (no routing code); clone enriched (196 diagnoses, 238 active treatments, 348 payments, 89 prescriptions, appointments J-45..J+14).
- [x] T1.2 Write the 555 (separate subagent)
  - `.eval-out/alexa-v2-555/familles.toutes.json` (not committed until T1.4): verifier PASS, 555 turns, 401 with SQL truth.
- [x] T1.3 Oracles (SQL truth)
  - 555/555 resolved, 401 SQL truths, 40 book references; numbers (English books) and stems (DSM) found on cited pages. French facts without numbers on 12 flagged references were checked by hand against the passages. Author corrected one gold (lamotrigine maximum is bipolar-only).
- [x] T1.4 Seal it and forbid its sentences in code
  - dev 357 turns, sealed 198 (36 %, whole families/conversations), AES-256-GCM; key `%USERPROFILE%.mindcareeval555.key` (owner: back it up). Plain text and generators erased (generators kept inside the sealed file). Guard test extended; proven to catch a pasted question.
- [x] T1.5 HTTP runner
  - proof: 5 dev turns → 5 lines, `--resume` → 0 new; sealed path tried on 1 turn (only the ID readable on disk). typecheck 0, guard 2/2, lint clean. Commit 160425dc.
  - command: `node --env-file=.env scripts/alexa-v2/eval/run.mjs --set dev --label <name>` ; `--target dev` needs a server on the clone (port 3000 refused: it reads `mindcare`). `--engine v2` only sets ALEXA_ENGINE: use a build that has v2.
- [x] T1.6 Scorer and naturalness rubric
  - 14 detector tests, typecheck 0, guard 2/2, lint clean; tried on 26 real answers (3 correct: a sample, not the baseline). Commits e7023397 (truth fix), d82fb375.
  - `node scripts/alexa-v2/eval/score.mjs --set dev --label <name> [--out <report.md>] [--compare <name>]`.
  - T1.7: before publishing the baseline, read the open failures for WRONG TRUTH (one class already found: charges).
- [x] T1.7 Baseline v1
  - 555 turns, 0 crashes: correct 28.4 % (open 30.1, sealed 25.4), follow-ups 17.8 %, wrong patient 15, books page 45.5 %. Voice 40/40 transcribed and audible, first sound P50 144 s. `reports/baseline-v1.md`. Commit aade3087 (`.gitignore` exception for `docs/alexa/v2/reports/`).
  - Results kept for the final comparison: `.eval-out/alexa-v2-555/resultats-baseline-*.jsonl` (do not delete).
- [x] T2.1 Priority and thread budget
  - saturated i3: banners 4 → 0, probes failed 56/83 → 1/118; but 15 answers in 10 min and voice not ready, against 31 with all at normal (engines starved by the artificial load). 1061 tests, typecheck, lint, voix:verifier 33/33. Commit ee7f5386.
  - deviation: thread counts computed in `src/server/ops/budget-fils.ts`; `profils.json` left to T2.3 (first profile settings).
- [x] T2.2 AI worker outside the Next process
  - four load runs: 0/120 probes failed, p99 67-76 ms; busy: 155-175 turns; saturated: only 2 turns (helper starved, see measures). 8 worker tests (live E5: same vectors), build:desktop and package checker pass. Security review: 2 ROUGE fixed (re-verify before each load; deadline on a hung worker), confirmed closed. Commit 3153c2dd.
  - deviations: helper is `scripts/travailleur-ia.mjs` (no .mjs allowed under src); mmarco not moved.
- [x] T2.3 Resident model and integrity receipts
  - packaged proof: 52 files verified at start without a question; after 10 min idle 0 re-verified, model answered (101 s then 63 s: generation itself is the slow part). 1286 tests, real-model abort-during-load test, typecheck, build:desktop. Security review: 2 ROUGE fixed (abort killing a loading model; forgeable receipts), confirmed closed. Commit 603f402d.
  - deviations: profiles in `src/server/alexa/profils.ts` (no JSON); system-prompt slot save/restore left to T4.4 (its prompt does not exist yet); receipts only on an installed cabinet (unit-tested, not measured here).
- [x] T2.4 Desktop supervision
  - 33 desktop test files, 184 passed; typecheck, build:electron, build green. Not run in a real installed cabinet (sleep, hang): unit tests only. Commit d62aba54.
  - the watchdog lives in the server supervisor (`serveur-cabinet.ts`): the desktop app has no rights over the SYSTEM task; it exits and the Windows task restarts it (task allows 10 restarts).
- [x] T2.5 Voice ready at start; the mic never waits
  - packaged browser proof (mic opened right after server start): listening 1.9-2.9 s after click, sentence said during preparation transcribed (7 words) after 67-88 s; 3 passes in a row, 1 first run failed (ECONNRESET just after the build, not reproduced). 1139 tests; security review: 2 ROUGE fixed (mic with voice off; busy engine kept at sign-out), confirmed. Commit 8c66e4da.
  - voice preparation itself takes 60-90 s from cold on the i3; started at server start it is normally done before first use.
- [x] T2.6 Every answer spoken, streamed, discreet in consultation
  - packaged server, two-part question: first audio 4.5 s, end of turn 14.1 s. 5873 tests pass, 1 known failure; security review: 3 ROUGE + 3 ORANGE fixed, confirmed VERT. Commit 5ec42480.
  - decided: during a consultation no patient is named, not even the consultation's (the browser does not know it for sure); when a name may remain, the voice says the answer is on screen.
  - limits: only voice turns on questions split into goals stream early (a single agent turn emits all its sentences at the end; typed turns are read at the end). A book part inside a two-part question still adds « Je n’ai pas pu tout terminer. ». Unsourced names at a sentence start or in lower case are not detected (marked `shortcut:`, for T4.8).
- [x] T2.7 Loud and consistent volume
  - packaged server, 20 sentences: -18.00 dBFS mean, max spread 0.03 dB, peaks <= -1.47 dBFS; voix:verifier 33/33; 5873 tests, 1 known failure. Commit 76306273.
  - decided: volume (Fort default +4 dB / Normal / Doux -6 dB) is applied to the audio samples with a soft limiter, not with a browser GainNode + DynamicsCompressor (a suspended AudioContext would have muted answers). Loudness in the room not judged by ear.
- [x] T2.8 Conversation behaviour
  - browser on the packaged server: silence closes the mic after 29.9 s; "merci beaucoup, au revoir" answered then closed. 5886 tests, 1 known failure. Commit 3fbb57c9.
  - limit: v1 has no special reading of "non, je voulais dire ..."; the sentence reaches the same conversation as said (the v2 planner and memory, T4.4/T4.6, interpret it). Modifier then Renvoyer checked in a browser (tests/e2e/alexa-v2/modifier.spec.ts, 1 pass).
- [x] T2.9 Confirmation by card + spoken "oui"
  - no action runs without the card: unit tests (confirm before execute, nothing without it); database gate on the clone refuses execute without confirm. 5907 tests, 1 known failure; security review: 3 ROUGE + 1 ORANGE + 1 reserve fixed, final VERT. Commit 742d11e8.
  - decided: spoken "oui" only for appointments and drafts (the owner's approved scope); the rest by click.
  - found, not changed: tests/integration/jarvis-approbation "second execute" expects an error but the gate returns nothing for a failed action (no re-execution; 8/9 pass); refuserCarte closes the card even if the database refusal fails (pre-existing, nothing runs).
- [x] T2.10 Configuration parity
  - 34/34 desktop test files, 187 tests; new test: harness env = packaged env for ALEXA_*, KNOWLEDGE_*, run mode. Packaged self-check OK. Commit dfc68caa.
  - ALEXA_ENGINE is accepted but read by nothing until T4.10.
- [~] T2.11 Soak test: 3 h, 0 banners in 2143 probes; event-loop p99 target missed in 23 of 96 minutes (reports/soak-1.md). Re-check at T8.3.
- [ ] T2.12 Latency rerun
- [ ] T3.1 ADR-043: draft, then STOP for owner approval
- [ ] T3.2 Backup, then migrate
- [ ] T3.3 Previous version and rollback
- [ ] T3.4 Replay an upgrade
- [ ] T3.5 Security review
- [x] T4.0 ADR-045: Alexa v2 architecture, profiles, switch. Commit 3bf98238.
- [x] T4.1 Split `agent-tools.ts` into readers and grounding (v1 unchanged)
  - `readers/gates.ts` (gate rpc, row schemas, names) and `grounding-v1.ts` (sentence helpers); typecheck, build, 5911 tests, 1 known failure.
  - deviation: checks inlined in the executor stay in `agent-tools.ts` (v1 only, deleted at T10.1); v2 imports `readers/`, never `agent-tools`.
- [x] T4.2 Plan schema and catalogue. Commit daffbe11.
- [x] T4.3 Choose the planner model (decision rule)
  - 2026-12-01, i3, intent only, 12 fresh wordings: Qwen3-0.6B 8/12 (p50 6.9 s), Qwen3-1.7B 8/12 (10.5 s), Granite 3/12 (70 s), LFM2.5 2/12 (32 s); current MiniCPM 4/8 (7-17 s).
  - after one prompt fix, Qwen3-0.6B: 9/12 on the same wordings, 8/12 on 12 new ones; whole plans are right less often than intents. Below the 75 % rule: OWNER DECISION. Nothing was pinned at that point.
  - 2026-12-01 OWNER CHOICE: Qwen3-0.6B, despite the rule. Pinned for `ALEXA_ENGINE=v2` only (model-policy.ts + local-model.ts); v1 keeps MiniCPM.
  - through the app's own start flags (2 threads, 2026-12-01 evening): 8/12 intents, p50 16.5 s, worst 29 s, warm-up 98 s; slower than the 4-thread external run (7-8 s). Thread budget to revisit before any v2 gate.
  - not measured on Qwen 0.6B: books synthesis, general answers, consultation summaries (they share the one resident model under v2). Packaging still ships MiniCPM only (T6.5/T8).
- [x] T4.4 Planner. Unit tests with recorded outputs.
  - deviations: 16 examples (plan: about 40); no slot save (the resident server keeps its cache).
- [x] T4.5 Resolution. Own period reader `v2/period.ts` (the v1 readers miss common wordings); names through `resolvePatient`.
- [x] T4.6 Conversation memory v2 (migration 238, applied to `mindcare_eval` only). Security review: no ROUGE; checkpoint `scripts/checkpoint-alexa-memory.sql` passes for 4 roles.
- [x] T4.7 Executor and v2 guard. Security review: 6 ROUGE + 2 ORANGE fixed (patient of actions, scope of « parmi eux », ranks, dropped conditions, « la suite »); not re-reviewed.
- [x] T4.8 Answers v2.
  - deviations: variants only for the « more » and proposal sentences; no « Je regarde. »; invented-value detector not run on these answers (T4.11).
- [x] T4.9 Actions v2: through the unchanged v1 proposal code, for the resolved patient.
  - not done: treatment, charge and draft-update actions; no integration test on the clone.
- [x] T4.10 Engine switch: `ALEXA_ENGINE=v2`, default v1. Build passes.
- [ ] T4.11 Dev iterations (at most 6)
- [ ] T4.12 Gate, then flip the default
- [ ] T5.1 Books baseline
- [ ] T5.2 Re-chunk (on a clone)
- [ ] T5.3 Embeddings comparison
- [ ] T5.4 Hybrid retrieval
- [ ] T5.5 French synthesis (cabinet-cpu)
- [ ] T5.6 Book follow-ups
- [ ] T5.7 Apply to `mindcare`: STOP and ask first
- [ ] T5.8 Books report
- [ ] T6.1 Synthetic corpus
- [ ] T6.2 STT comparison
- [ ] T6.3 Turn detection
- [ ] T6.4 TTS comparison
- [ ] T6.5 Integrate the winners, remove the losers
- [ ] T6.6 Voice end-to-end
- [ ] T7.1 ADR-044 and migration
- [ ] T7.2 Interface
- [ ] T8.1 Build and verify
- [ ] T8.2 Full 555 run
- [ ] T8.3 Voice suite and soak
- [ ] T8.4 Safety fix-forward only
- [ ] T8.5 Final report
- [ ] T9.1 Doctor's guide (French)
- [ ] T9.2 Owner's manual voice checklist (10 min, real mic)
- [ ] T9.3 Final build and handover
- [ ] T10.1 Delete v1
