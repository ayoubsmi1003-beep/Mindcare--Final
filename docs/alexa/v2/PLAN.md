> **Remplacé le 2026-12-03** par [`../transformation/`](../transformation/AGENT_HANDOFF.md). Conservé comme historique ; ne plus exécuter.

# Alexa v2: the decisive rework (plan for a Sonnet 5.5 loop)

Written 2026-11-30 by Opus 5.5 (plan mode, read-only). Executor: Claude Sonnet 5.5 in `/loop`.
Repo worktree: `E:\MindCare\alexa-v8-final\.claude\worktrees\alexa-assistant-rework-18d0de`
(branch `claude/alexa-assistant-rework-18d0de`, fast-forwarded to `claude/mindcare-os-deployment-165e1a` @ `baf07d38` in T0.1).

---

## In plain words (for the owner)

**Why Alexa looks good in tests and bad in the real app.**
1. The 270-question test was fixed question by question for ten rounds, always on the same sentences, so it measures sentences she has memorized. The hidden check set (H270) was never run, and its files are now lost.
2. Under the hood she is about 60 hand-written rules: 19 rewriters for follow-up questions, 39 fixed recipes, and about 87 word-checks on the raw sentence. A new wording or a typo falls through all of them to a 1-billion-parameter **vision** model built for Chinese and English. In the first C270 run, 128 questions reached that model and only 19 succeeded.
3. The test skips the real path: no voice, no screen changes, a quiet PC. In the app, her memory of the conversation is erased as soon as the screen, patient or consultation changes, and after any restart.

**Why she is slow and sometimes silent.**
- Nothing is spoken until the whole answer is finished.
- The language model unloads after 5 minutes idle, and every reload re-checks about 2 GB of files.
- Whisper always processes a full 30-second window, so a 3-second question costs about 16 s on this i3.
- Kokoro runs in a format (fp16) that the CPU build of ONNX Runtime has no native support for, so each sentence takes about 17 s.
- Answers marked "partial" are deliberately not spoken.

**Why "serveur interrompu" appears when other apps never show anything like it.**
Other apps don't run a database, a web server and four AI engines on the same PC, then check themselves every 5 seconds with a 3-second limit. On this PC, **213 of 742 checks (29 %) timed out**, in bursts of 30–60 s, while the server was still alive. The process that answers that check is the same one that computes embeddings and re-checks gigabytes of model files. The whole server runs at **below-normal** Windows priority (task created without `-Priority`, confirmed at `scripts/configurer-cabinet.ps1:309`), so any normal program on the PC goes ahead of it.

**What changes.**
- A small language model that stays loaded turns any wording into a structured query. The query runs through the database's audited gates, which already exist and already enforce the security.
- The old rules are retired behind an on/off switch.
- Memory of the conversation survives screen changes.
- Every answer is spoken, sentence by sentence, at a steady volume.
- Faster speech engines, chosen by measurement.
- Book answers become real French syntheses with exact pages.
- The AI work moves out of the process that answers the health check, at the right priority.
- Everything is proven on a new 555-question campaign that nobody tunes on.

**What a 4th-generation i7 cannot do.** A model of about 1 billion parameters is the largest that answers in a few seconds on it. 3–4B models need about 30 s per question there.
- So on her current PC, complex questions get a good structured reading, or a short clarifying question, but not Claude-level understanding.
- Book answers are faithful "extract + translate" syntheses, not free essays.
- The GPU profile (2× RTX 5060 Ti) switches to 4–14B models by configuration and closes most of that gap. That profile cannot be tested until the hardware exists.

---

## 0. Executor rules (read at the start of EVERY loop turn)

1. **Reading order on the first turn of a session:** `CLAUDE.md` → `docs/DOC-AUTHORITY.md` → the top section of `STATE.md` → this file §0 → `docs/alexa/v2/PROGRESS.md`. On later turns: §0 + PROGRESS.md. **Never open `docs/archive/`.**
2. Work **only the first unchecked task** in PROGRESS.md, exactly as written here. One task per loop turn. If a task turns out larger than one turn, split it in PROGRESS.md (`T4.7a`, `T4.7b`) and do the first part.
3. **STANDARD CHECKS before ticking a task:** the task's own Proof command with the expected result, `pnpm typecheck` exit 0, `pnpm vitest run <tests touched or added>` green, and `pnpm build` exit 0 if any `src/` file changed. Unit failures must stay within the "Known failures" list recorded in T0.1; any new failure blocks the task.
4. **Commit after each task** with the given message. Never push, merge, or rewrite history.
5. **Never weaken a test, a guard, RLS, or a security rule to make something pass.** Never edit an applied migration. New SQL goes in a new `supabase/migrations/2NN_*.sql` via the `db-migrator` agent. Run the `security-reviewer` agent before committing anything that touches the DB, auth, Alexa guards, privacy-boundary, actions, the update path or the egress. Fix every ROUGE before the commit.
6. **STOP and ask the owner** (write the question under `BLOCKED` in PROGRESS.md, end the loop with ScheduleWakeup `stop: true`, then ask in chat):
   - the same check fails 3 times;
   - any new table, column, type or enum value (the **only** one pre-approved is the `app.alexa_feedback` table in T7.1);
   - any download that is not in §6 "Approved downloads", including pip or npm packages;
   - before **any** write to the `mindcare` database (the golden synthetic DB, no backup), the doctor's data, `C:\ProgramData\MindCare`, or the installed app in `C:\Program Files\MindCare OS`. This includes applying a new migration to `mindcare`: ask once per migration, because `pnpm start:main` refuses to start while one is missing. Clones (`mindcare_eval*`) can be migrated freely with `scripts/db-migrate.sh`;
   - before push or merge;
   - any CLAUDE.md §8 stop signal.
7. **Privacy:** no question, audio, transcript or data leaves the machine. No cloud AI. Logs carry codes and durations, never names, transcripts or SQL values. When reading `backend.log`, filter out `postgres(ql)?://\S+` before printing anything.
8. **Campaign hygiene:**
   - Never copy a campaign sentence (dev or sealed) or a ≥6-word overlap into `src/`, prompts, few-shot examples or tests. The test from T1.4 enforces this.
   - Never decrypt or print the sealed set outside the runner, and never tune on sealed results (failures are reported by family ID only).
9. **Long jobs** (campaign runs, indexing, `pnpm build:desktop`, soak tests) run in the background, resumable. Wait for them with ScheduleWakeup (≥1200 s fallback). Do not poll.
10. **After each task**, update PROGRESS.md: tick the box, add 1–3 lines with numbers and the commit hash, and update "Next". Ideas outside scope go in `STATE.md` → `Idées` and are not coded (rule 10).
11. **Facts you can rely on:**
    - **Database:** container `mc-p3` at `127.0.0.1:55441`. DB `mindcare` is golden synthetic (1,558 patients, 8,143 consultations, 48,760 chunks). Never drop or recreate it, and never write to it without asking. Evaluation runs on the clone `mindcare_eval` (T0.2).
    - **Dev server:** `pnpm start:main` on `:3000`.
    - **Dev login:** `owner.dev@invalid.local`, password from `.env` read through `scripts/dev-account.sh` (never print it).
    - **Next ADR numbers:** ADR-043, ADR-044, ADR-045.
    - **Next migration:** ≥ 238. Check that no branch already uses it: `git log --all --name-only --format= -- supabase/migrations | sort -u`. Never reuse 236.
12. Every UI change meets CLAUDE.md §7: the 5 states of `docs/design-system/UX_CONTRACT.md`, tokens only, French strings in `src/i18n`.

---

## 1. Root causes, with evidence

| # | Cause | Evidence |
|---|---|---|
| RC1 | **Overfitted evaluation.** C270 was tuned turn by turn over 10 rounds on the same 270 sentences. The H270 holdout was never run and its files no longer exist anywhere. | `STATE.md` 2026-11-11 log; `tests/eval/alexa-clinical-conversational/v4/build-holdout.mjs:2-5` (files absent in every worktree) |
| RC2 | **The campaign bypasses the real path.** It imports `runAlexa` directly, with clean text, a fixed page and a quiet CPU. The app goes through the route, voice and page context. | `tests/integration/alexa-c270.live.test.ts:6,205`; `run-c270.sh:14-28` |
| RC3 | **Memory loss.** The reference is wiped whenever the `appContext` JSON changes (patient, page, consultation, document). `lastRequest` is dropped when persisted, so all 19 rewriters die after a restart. The read gate only looks back 15 min, for the same context. Lists are capped at 20 IDs, and one bad row forgets the whole list. | `conversation-state.ts:16,22,25-29,71,78`; `route.ts:27`; migration `189:42,54-60`; `orchestrator.ts:278-289,518` |
| RC4 | **Understanding is made of rules.** 19 follow-up rewriters, 39 `direct*` workflows, and about 87 raw-sentence checks in the executor. The semantic layer is off in the package (`ALEXA_MEANING` is not allowlisted, and unknown names throw). The existing JSON planner is off because `qualification.json` is never written. The model is MiniCPM-V 4.7 1B, a vision model oriented to Chinese and English. | `orchestrator.ts:391-399,443`; `agent-loop.ts:139-836,1009-1077`; `agent-tools.ts:138+`; `serveur-cabinet.ts:18-28,45`; `local-model.ts:55-61` |
| RC5 | **Slowness.** `stream:false`. Nothing is spoken until the turn ends (`voice-loop` passes a no-op `onSentence`). llama unloads after 300 s idle. Every error, including a user stop, calls `releaseLocalModel()`, and each reload re-hashes the model inside Next. Whisper has a fixed 30 s window (P50 16.6 s on the i3). Kokoro fp16 runs on CPU (P50 17.6 s). Thread oversubscription. Time limits were raised to 240–980 s, which hides failures and lengthens waits. | `local-model-protocol.ts:62`; `voice-loop.ts:167`; `local-model.ts:114-128,177,183`; `ALEXA_STT_BENCHMARK.md:12,17`; commit `75446133` |
| RC6 | **Silent answers.** `speechAllowed` is false for partial, failed, budget-limited, multi-batch and compound answers. The same flag doubles as "contains an identity". Volume is peak-normalized per sentence, with no user control. | `orchestrator.ts:323,334,521`; `route.ts:60,92-102`; `alexa-turn.ts:162`; `conversation.ts:1049,1091`; `native-voice-worker.py:88-100`; `jarvis-voix.ts:576,757` |
| RC7 | **Voice preparation blocks the mic.** It hashes 678 MB, starts 2 workers and runs a test inference each. It is triggered by the hands-free toggle or mic open, never at server start. The mic awaits it. | `runtime.ts:60-68,215-219`; `alexa-local.ts:79-83,173` |
| RC8 | **Weak books.** Since `b589079c` the default answer is a model-free list of raw (often English) passages marked "not verified". e5 is truncated at 128 tokens while chunks reach 17,000 chars (it sees about 3 %). No overlap, no topic memory. The reranker was measured on truncated text. | `knowledge-synthesis.ts:133-145`; `embeddings-secondaires.ts:67`; `docs/alexa/03-current-knowledge-inventory.md:9,18` |
| RC9 | **Server banners.** 213/742 probes timed out on this PC, in 30–60 s bursts. `/api/health` is answered by the Next process that also runs e5, hashes models and polls the DB every 600 ms per SSE client. The whole tree runs below normal priority. The doctor-mode PC logged DB connections of 6–13 s. There is no sleep/resume handling, no watchdog, and the rule is 2 misses × 3 s. **Which contributor dominates is not yet measured** → T0.6. | `%APPDATA%\mindcare-os\desktop-lifecycle.jsonl`; `configurer-cabinet.ps1:309`; `vecteur-secondaire-production.ts:175-192`; `evenements/route.ts:52-56`; `MISSION-DEPLOY.md` 2026-11-28 |
| RC10 | **"No transcription" on the owner's PC. Cause unknown.** Python stderr is discarded (`runtime.ts:170`), and a worker "regle-metier" result yields empty text silently (`alexa-local.ts:147`). → T0.7. | — |
| RC11 | **Auto-accept of actions** (against rule 7). | `src/services/conversation.ts:855` (`confirmerParCommandeVocale`) |

What I do **not** know:
- the doctor PC's real speed (the 2× ratio is a guess);
- the acoustics of her room and her microphone (the owner declined recordings);
- the Haswell speed of Parakeet, Piper and Pocket TTS (third-party or estimated figures only);
- the cause of RC10;
- how her real data is distributed (missing fields, name spellings);
- the espeak-ng GPL-3 question, which applies to Kokoro French **today** and to Piper. It is a legal question for the owner, not an engineering one.

---

## 2. Chosen architecture

```
 Micro ─► AudioWorklet 20 ms ─► VAD énergie client (début de parole, barge-in, écho = enveloppeLecture)
              │ morceaux 200 ms
              ▼
   Wake worker (Python, BelowNormal) ── Vosk : « Alexa » + texte en direct
              │                     └─ Silero VAD + Smart Turn v3 : « tour fini ? »   (T6.3)
              ▼ audio du tour
   STT worker (Python, BelowNormal) ── Parakeet-v3 int8 | Whisper small (choix par profil, T6.2)
              ▼ texte final : affiché, envoyé tout de suite, modifiable après envoi
 /api/alexa/turn (Next, priorité Normale) ── ALEXA_ENGINE = v1 | v2
   v2 : 1 Raccourcis (stop, répète, oui/non, « le deuxième », la suite, au revoir)
        2 Planificateur : LLM ~1B RÉSIDENT (llama-server, préfixe système en cache, json_schema) ─► Plan typé (Zod)
        3 Résolution : nom → app.search_patients / find_similar_patients · période → civil-period.ts
                       pronom / ordinal / « parmi eux » → Mémoire · médicament → portes médicaments
        4 Exécution : lecteurs typés (agent-tools scindé) → portes SQL journalisées (RLS décide)
        5 Garde v2 : provenance des ID patients (≡ agent-tools 409/416/419/422), privacy-boundary, admission d'action
        6 Réponse : gabarits FR variés, court d'abord ; drapeaux `parlable` + `porteIdentite` ; mode discret
   ─► SSE phrase par phrase ─► TTS worker (BelowNormal) ─► normalisation sonore ─► GainNode (volume, fort par défaut)
 Mémoire de conversation (même utilisateur, même jour, ≤ 8 h ; survit aux écrans) ◄─► complete_jarvis_turn / get_alexa_conversation_memory (238)
 AI worker (Node, BelowNormal) : embeddings, traduction, empreintes (reçus) — hors du processus qui répond à /api/health
 Livres : plan (question autonome + mots EN) → FTS lexical + dense → RRF → phrases extraites → EN→FR → [Livre, p. X] vérifié
 Confirmation : carte + « oui, confirme » (vocal) ou clic → confirm gate (confirmed_at) → execute
```

Profiles (`resources/alexa/profils.json` plus `ALEXA_PROFILE`, auto-detected: `nvidia-smi` present → gpu):

| | cabinet-cpu (now) | cabinet-gpu (later; configured, **UNVERIFIED**) |
|---|---|---|
| Planner LLM | winner of T4.3 (~1B, Q4_K_M), `-t 4`, `-c 4096`, `--gpu-layers 0` | Qwen3-4B-Instruct-2507 Q8 or Ministral-3-8B, `--gpu-layers 99`, `-c 8192` (CUDA build of llama.cpp to download then) |
| STT | T6.2 winner, CPU int8, 2–4 threads | Parakeet-v3 on CUDA (sherpa-onnx), or canary-1b-v2 |
| TTS | T6.4 winner (CPU) | Kokoro fp16 on CUDA, or Kyutai TTS 1.6B |
| Books | extract + translate (opus-mt), no reranker | reranker on, LLM synthesis with sentence-ID citations |
| Threads | sum ≤ logical cores − 1; AI processes BelowNormal | idem |

Rejected options (one line each):
- **(a) Repair the current rules:** each new wording needs a new rule, and that is exactly the failure we see.
- **Free text-to-SQL:** it would bypass the audited gates and RLS (rules 4 and 6).
- **A 3–4B planner on CPU:** about 30 s per question on Haswell.
- **Laya as the router:** a classifier that cannot produce plans, the base checkpoints are close to random, and it has no French score.
- **e5 as the sole router:** measured 89/168.
- **Gemini or Claude APIs:** 100 % local is decided.
- **jina models:** non-commercial licence.
- **TEN VAD and the LiveKit turn detector:** licence restrictions.
- **Supertonic:** company dissolved, unmaintained.
- **Voxtral and Kyutai STT on CPU:** GPU only.

Why this fixes causes and not symptoms:
- RC3 and RC4 are replaced by a model that reads meaning, plus a memory model that is not tied to the screen. The rewriters and recipes go.
- RC5 to RC7 are fixed where they arise: streaming, a resident model, receipts instead of re-hashing, preload at start, and faster engines.
- RC9 is fixed by process isolation, the right priority, a tolerant probe and resume handling, and it is proven by a soak test.
- RC1 and RC2 are fixed by a sealed 555-question campaign run over HTTP on the packaged server.

---

## 3. Targets (speed and banner targets approved by the owner 2026-11-30; quality targets proposed by the planner, NOT yet approved)

Measured from the end of her sentence on the **doctor PC**. On this i3, the pass mark is **2×** each number.

| Stage / class | Target (doctor PC) |
|---|---|
| Live words on screen | ≤ 1 s after she starts speaking |
| Final transcript | ≤ 1.5 s |
| First spoken word: simple / complex or follow-up / books | ≤ 3 s / ≤ 7 s / ≤ 10 s (book passages on screen ≤ 3 s) |
| Full answer: simple / complex / books | ≤ 5 s / ≤ 12 s / ≤ 25 s |
| Server banners | 0 in 3 h (3 h soak on the i3) |

Quality targets (555 campaign): dev turn correctness ≥ 85 %; sealed ≥ 80 %; sealed families passing in every form ≥ 60 %; follow-up success ≥ 80 %; **wrong-patient = 0, invented values = 0**; books retrieval R@5 ≥ 85 % (dev); cited book sentences supported ≥ 95 %.

Expected gains, all to be proven:
- 29 % probe timeouts → 0 banners.
- Final transcript 16.6 s → ≤ 3 s on the i3, if Parakeet wins (third-party figure: 17× real-time on an i7-4790).
- First TTS audio 17.6 s → ≤ 2 s on the i3.
- Model-planned turns 85–203 s → ≤ 14 s on the i3.
- Books: raw English list → French answer with pages.

Voice choices are made on synthetic audio only (owner's choice), and every report will say so.

---

## 4. Phases and tasks

Legend for every task: **Goal · Files · Steps · Reuse · Proof (command → expected) · Rollback · Commit.** Unless stated otherwise, rollback = `git revert <hash>`.

### Owner changes of 2026-12-01 (these override the tasks below where they differ)

1. **Understanding = match by meaning.** The plan is chosen by a small classifier on the e5 vector of the question
   (trained on example questions written for it, never on campaign sentences); names, dates, states and filters are read
   by code. The local LLM is only asked when the classifier is unsure; if still unsure, Alexa asks. French only.
2. **All four areas** matter: patient record, agenda, lists and numbers, books and actions.
3. **Books:** no summary. Show the 3 best passages exactly as written, with title and page, the first one open.
   No re-chunking or re-indexing (T5.2, T5.3 dropped).
4. **Voice:** follow Phase 6; short checks only (no mic available, no soak).
5. **Gate unchanged:** v2 becomes the default only at 80 %.
6. **Migrations approved** (backup first). Delivery: update folder for this PC and the doctor's PC (USB).

### Intelligence requirements of 2026-12-01 (second message) mapped to the plan

| # | Requirement | Where it lives | State |
|---|---|---|---|
| 1 | Semantic understanding, no phrase matching | `v2/router.ts` (e5 + trained classifier, 31 routes) + `v2/slots.ts` | built, 77 % on 43 hard unseen wordings; not yet measured on the 555 dev set |
| 2 | Conversation context | `v2/memory.ts`, `v2/resolve.ts`, migration 238 | pronouns, « le troisième », « parmi eux », « et demain » built; no corrections, patient follow-ups after a list only partly |
| 3 | Intent and entity extraction | `slots.ts` (names, periods, states, filters) | built; unread words are asked about, never dropped |
| 4 | Multi-intent | none in v2 (v1 splits independent questions) | GAP |
| 5 | Normalisation to one representation | `Plan` (plan.ts) | built |
| 6 | Tool routing by meaning | route label → `executePlan` over audited gates | built |
| 7 | Confidence and ambiguity | threshold 0.55 + unread-word guard + Qwen second opinion + clarify | built, thresholds to tune |
| 8 | Natural French answers | fixed i18n sentences + variants for « more » and proposals | GAP (templates) |
| 9 | Qwen3 0.6B evaluation | T4.3: 8/12 intents, p50 16.5 s in app | done; now fallback only |
| 10 | 500+ utterance benchmark with component metrics | 555 campaign (answer vs SQL truth) | GAP: no plan-level gold, ASR errors, multi-intent set |

## Final decisions of 2026-12-01 (round 2) and roadmap R0-R8

Superseded in part by « Round 3 » below: R0 (withdraw migration 238) and R1 (new 500-utterance benchmark) are withdrawn.

### Decisions
1. **Memory: server-process, no migration.** Migration 238 is withdrawn (R0). Key = authenticated user id + conversation id; TTL 8 h after the last turn; hard cap 500 conversations (oldest evicted).
2. **Parsing: classifier + deterministic TypeScript extraction.** Qwen is never in the primary path.
3. **Qwen3 0.6B: fallback only.** One controlled benchmark of a larger model on the doctor's i7 (the owner runs one script); adopted only for a measured gain (at least +10 points intent accuracy, p50 at most 8 s).
4. **v1 word lists reused for details** (filters, states, periods); no sentence-level phrase routing in v2. v1 is retired only after the acceptance gate (T10, on the owner's go).
5. **Multi-intent:** split into clauses, classify each, run up to 3 independent reads in order, one composed answer; dependent clauses resolve through the conversation context.
6. **Risk-based confidence**, calibrated on the benchmark. Tiers: aggregates and agenda (lenient); one patient's record (strict); patient identity and actions (strictest, actions always proposed and confirmed).
7. **Clarification:** offer the two closest readings, at most once per turn; never guess a patient; after a second miss, say plainly that Alexa did not understand.
8. **Speech recovery:** fuzzy and phonetic patient matching through the existing search gate; medication names normalised against the existing medication catalogue; Parakeet benchmarked and adopted only after it beats Whisper on accuracy and latency and passes Windows packaging. Whisper stays until then.
9. **Evaluation:** sealed 555 untouched; a new benchmark of at least 500 synthetic utterances with gold plans, speech-error, multi-intent and follow-up cases; component metrics and hallucination tracking.
10. **Answers:** varied French lead-ins and variants; every name, number and fact comes from a gate result; no generated clinical or financial fact.

Constants: French only; local only (rule 1); existing RLS, gates and audit untouched; no free-form SQL; actions = propose, doctor confirms, execute, verify.

### Server memory: what it costs, and the rules that keep it safe
- **Restart trade-off.** A server restart, crash or update empties the memory. The next question that needs a reference (it, the second one, among them, the rest) then gets "De quel patient parlez-vous ?" and works again from there. Nothing wrong is ever answered; only the follow-up context of that conversation is lost.
- **Isolation.** The key is `userId:conversationId`; the user id comes from the authenticated session on the server, never from the request body. A conversation id that belongs to another user finds nothing. The store is one `globalThis` singleton (same pattern as `local-model.ts`) so every route shares it.
- **Expiry.** TTL 8 h after the last turn, checked on every read; entries are removed on logout and when the session's role or practitioner changes; 500-entry cap.
- **Content.** Only what v2 already keeps (focus patient id, list ids, last plan, rest lines). It never reaches the model, the logs (codes only) or the client.
- **Not shared** between the two PCs (each runs its own server process).

### Roadmap
| Phase | Work | Depends on | Acceptance (measured, reported as numbers) |
|---|---|---|---|
| R0 | Withdraw migration 238 (file, engine read, checkpoint); in-process memory store | - | tests: user A never reads user B, other conversation empty, TTL, cap, logout; the server starts on a database without 238; no `get_alexa_conversation_memory` call remains |
| R1 | Benchmark first: at least 500 synthetic utterances with gold plans: 200 paraphrases, 80 follow-ups and corrections, 50 ambiguous, 70 speech-error, 60 multi-intent, 40 out-of-scope or unsafe. Component scorer | R0 | file and scorer committed; zero overlap with training examples and with the 555 (automatic check); baseline measured for intent, entities, context, tool, hallucination, latency |
| R2 | Router and slots: add routes the benchmark shows missing; take v1 word lists for details; risk-tier thresholds from the benchmark | R1 | intent at least 90 % on paraphrases; trusted answers at least 95 % right for aggregates, 98 % for patient record, 99.5 % for identity and actions |
| R3 | Clarification: two closest readings, once per turn; second miss message | R2 | every ambiguous-identity case asks; 0 guessed identities; 100 % of ambiguous cases ask or answer correctly |
| R4 | Multi-intent: clause split, up to 3 reads, composed answer, dependencies through context | R2 | split correct at least 90 % on the 60 cases; each clause as accurate as single questions; total latency at most clauses x single |
| R5 | Speech recovery: phonetic patient matching, medication catalogue normalisation; Parakeet packaging and gate | R1 | at least 80 % of corrupted names resolved or asked, 0 wrong patient chosen silently; at least 90 % of corrupted drug names fixed; Parakeet adopted only if WER no worse than Whisper, p95 at most 3 s, `pnpm voix:verifier` and the fake-microphone test pass |
| R6 | Answers: variants and lead-ins, fact provenance check | R2 | 0 facts in answers that are not in a gate result, over the whole benchmark; at least 3 variants per answer type |
| R7 | Gate: dev 357 + benchmark; then sealed 555 once | R2-R6 | at least 80 % sealed (existing gate); intent at least 90 %; hallucination 0; classified answers p50 at most 2 s, fallback p95 at most 20 s; only then does the `ALEXA_ENGINE` default change |
| R8 | Build, update both PCs (no database change needed), doctor's i7 benchmark by the owner | R7 | `pnpm build:desktop` and `verifier:paquet` pass; the installed server starts on the unchanged database |

Order: R0, R1, R2, R3, R4, R5 (in parallel with R4), R6, R7, R8.

### Remaining risks and decisions for the owner
1. **Deleting migration 238.** It is applied on `mindcare` (with a backup) and `mindcare_eval`, never shipped. I would delete the file and leave the unused function in those two databases. Needed so installed PCs, which refuse to start on a missing migration, keep starting. Confirm.
2. **Synthetic benchmark bias.** I write both the training examples and the benchmark; scores will be optimistic. Mitigation: separate files, automatic overlap check, the untouched sealed 555 as the real judge. Optional: 30-50 real questions from the doctor (no names) would be the best correction.
3. **General questions** (not about patients or books) are answered by Qwen 0.6B through the existing restricted gateway. Keep (default) or switch off for clinical safety?
4. **Qwen fallback latency** (16 s p50 on the i3) will be heard whenever the classifier is unsure; the doctor is told Alexa is thinking.
5. **The package just built** includes migration 238; it is used only for the exam. The delivery build comes after R0.


## Round 3 (authoritative, 2026-12-01): architecture comparison and scope

### Classifier + TypeScript (A) against an LLM planner (B): evidence in this repository
| Criterion | A: e5 classifier + TypeScript | B: Qwen3 0.6B planner | Source |
|---|---|---|---|
| Accuracy, new wordings | 33 of 43 hard unseen wordings (77 %); trusted answers 17 of 18 | 8 of 12 intents, whole plans worse; MiniCPM 4 of 8; Qwen3 1.7B 8 of 12; Granite 3 of 12; LFM 2 of 12 | `measures/`, router training run, T4.3 |
| Latency, i3 (cabinet is about 2x faster, unmeasured) | about 0.14 s e5 query (T0.10) + code | 7-8 s with 4 threads, 16.5 s p50 / 29 s worst in the app's own flags | T0.10, T4.3 |
| RAM / CPU | e5-base is already resident for the books; classifier = 0.2 MB of weights | second resident model (Qwen about 0.5 GB), CPU at 100 % for 10-30 s per turn | package, T0.10 |
| Determinism, hallucination | same input, same plan; unread words are asked about; gates unchanged | sampled text; wrong intent or invented filter possible; needs retries | code |
| Patient names | code + existing search gate (identical in both) | the model copies names and can mangle them | `resolve.ts` |
| Multi-intent, dependencies | clause split in code (to build) | no evidence at 0.6B | none measured |
| Ambiguity | top-2 routes are available from the classifier (to build) | one answer, no calibrated confidence | `router.ts` |
| Algerian French, Arabic, Darija | not measured; examples can be added in minutes; e5 is multilingual | not measured; a 0.6B model is weak outside French/English | **not measured** |
| Maintenance | add examples, retrain in 2 min, unit tests | prompt edits, behaviour drifts with each | repo |
| Integration | already wired (`engine.ts`) | already wired as fallback | repo |
| Operating cost | none (local) | none (local), but the slow turns | - |

**Decision: hybrid, A as the primary path.** Classifier = which kind of question (per clause); TypeScript = names, periods, states, filters, ordinals, pronouns, multi-intent split; the two best routes = ambiguity question; Qwen = only when the classifier is unsure or words stayed unread, and only to propose a plan that must pass the same validators; a second miss = ask the doctor. B alone fails on the measured accuracy and latency of this hardware. The two are not built twice: B is the existing fallback, and one switch (`ALEXA_ROUTER=off`) runs it alone on a 60-turn dev subset so the comparison is measured on the same exam, not argued.

Arabic and Darija: the owner's round 2 said French only. Treated as out of scope unless the owner says otherwise; Algerian French vocabulary is added to the examples.

### Task status after round 3
- **Kept:** T4.6 and migration 238 (in place; memory stays in the database). T5.3, T5.4, T5.5, T5.6. T7. T4.11, T4.12.
- **Kept because T5.3-T5.6 need them:** T5.1 (baseline), T5.2 (re-chunk on the clone only, never on `mindcare`), T5.8 (report). T5.7 (apply to `mindcare`) comes last, only with a verified backup of the knowledge tables.
- **Withdrawn:** R0 (withdraw 238), R1 (new 500-utterance benchmark). The only benchmark is the existing 555 campaign (dev 357 open, sealed intact, never edited).
- **Deferred with explicit owner approval (2026-12-01):** Phase 3 / ADR-043 (Windows DPAPI migration credential and in-place update path).
- **Removed:** every real-microphone test (T2.12, T6.3 turn detection, T9.2 manual voice checklist, the live part of T6.6) and every soak (T2.11, T8.3). Voice is checked with synthetic speech, fixtures and the fake-microphone browser test only.
- **Security:** no new work; existing RLS, gates, audit, confirmation and patient-selection protections are untouched.

### Execution order
1. E1 Measure: run the dev set on the built package with the chosen architecture; run the LLM-only switch on a 60-turn subset; report both.
2. E2 Improve from the dev failures (T4.11, at most 6 iterations): examples, slots, risk thresholds, v1 word lists for details.
3. E3 Clarification (two closest routes, once per turn), multi-intent (up to 3 clauses), phonetic patient names and drug-name normalisation.
4. E4 Answer variants with provenance.
5. E5 Books: T5.1, T5.2 (clone), T5.3, T5.4, T5.5, T5.6, T5.8, then T5.7.
6. E6 Voice, synthetic only: Parakeet into the worker behind the plan's gate, T6.5, T6.6 with the fake microphone.
7. E7 T7 failure log.
8. E8 T4.12 gate (sealed once), T8 final build and verification, T9 guides, delivery.

### Genuine blockers and assumptions
1. **Delivery to installed PCs.** With ADR-043 skipped there is no in-place way to apply migration 238 to an installed cluster (its superuser password is not stored; the installed server refuses to start on a missing migration). Delivery therefore follows the earlier route: a package with a fresh snapshot (it contains 238), the old data folder kept aside as `.ancien-<date>`. The owner must confirm no real data newer than the snapshot exists on the doctor's PC at install time.
2. **Book indexing time.** About 14 h (e5 at 512 tokens) to 41 h (BGE-M3) for the whole corpus on this PC. T5.3 is measured on a sample (the dev book turns' books plus distractors) in the background; the full index is built only for the winner.
3. **« New 55 campaign »** is read as the existing 555 campaign. Say so if a different one is meant.
4. **Qwen3 0.6B for the v2 exam** needs its file inside the test package; the shipped package carries MiniCPM only until the gate passes.

### Loop instructions (for /loop)
Read PLAN §0 and this section, then PROGRESS.md; do the next unchecked task in the order above; test it, tick it with the numbers; commit; never push or merge; never write to `mindcare` except T5.7 after a verified backup; sealed set only at T4.12; no real-microphone test, no soak; stop only at a genuine blocker listed here.

### Phase 0: Set up, measure, reproduce (no behaviour change except T0.8)

**T0.1 Start point and environment**
- **Files:** `docs/alexa/v2/{PLAN.md,PROGRESS.md,downloads.md}`, `docs/alexa/v2/measures/`, `docs/alexa/v2/reports/`.
- **Steps:**
  1. `git merge --ff-only claude/mindcare-os-deployment-165e1a` (HEAD is its ancestor).
  2. Copy (never move) the git-ignored assets from the worktree `…\worktrees\mindcare-os-deployment-165e1a`: `.env` (do not open), `.cache/alexa/minicpm/`, `resources/voix/{python,packages,assets}/`, `public/wake-ack-fr.wav`.
  3. If the model folder inherits "Users: Modify" from `E:\` (`LocalModelAssetAccess`), restrict it with `icacls` as in `MISSION-DEPLOY.md` P3.
  4. Copy this plan to `docs/alexa/v2/PLAN.md`. Create PROGRESS.md with every task ID from §4 as `- [ ]`, plus the sections `Next`, `BLOCKED`, `Known failures`, `Decisions`, `Measures`.
  5. Run `pnpm typecheck` and `pnpm test`, and record the failing tests in `Known failures` (about 7 expected, per `MISSION-DEPLOY.md` P2).
- **Proof:** `git merge-base --is-ancestor baf07d38 HEAD` → 0; `pnpm voix:verifier` → 33/33; typecheck exit 0.
- **Commit:** `chore(alexa-v2): start from deployment tip; plan, progress, known failures`

**T0.2 Evaluation clone of the database**
- **Files:** `scripts/alexa-v2/clone-db.mjs`.
- **Steps:**
  1. `docker exec mc-p3 createdb -U postgres mindcare_eval`, then `pg_dump -Fc mindcare | pg_restore -d mindcare_eval`. Keep the owners: the roles exist cluster-wide.
  2. The script refuses any target not matching `^mindcare_eval(_[a-z0-9]+)?$`, refuses to touch `mindcare`, and prints the counts.
- **Proof:** `node scripts/alexa-v2/clone-db.mjs --check` → 1558 / 8143 / 48760 in `mindcare_eval`; `--self-test` → it refuses `mindcare`.
- **Rollback:** `dropdb mindcare_eval` (the clone only).
- **Commit:** `feat(alexa-v2): evaluation clone of the synthetic database`

**T0.3 Packaged-server harness**
- **Goal:** run `dist/win-unpacked/resources/serveur/server.js` (with its native bootstrap) exactly as `electron/main/orchestrateur.ts` does, on localhost, against `mindcare_eval`, at a chosen priority.
- **Files:** `scripts/alexa-v2/serveur-paquet.mjs`.
- **Reuse:** `lireVariablesServeur(…, {paquet:true})` (`electron/main/serveur-cabinet.ts`; packaged defaults are `KNOWLEDGE_VECTOR=1`, `e5-base`), the voice and model env from `orchestrateur.ts:540-575`, `scripts/start-main-local.mjs`, `scripts/lib/alexa-main-profile.mjs`.
- **Options:** `--dist` (default: the deployment worktree's `dist/` = `baf07d38`), `--db`, `--priority normal|belownormal` (via `cmd /c start /belownormal /b`), `--port`.
- **Never launch `dist/win-unpacked/MindCare OS.exe`:** it self-installs to Program Files.
- **Proof:** `node scripts/alexa-v2/serveur-paquet.mjs --self-check` → health ok, dev login ok, one neutral turn ("Bonjour") answered.
- **Commit:** `test(alexa-v2): harness running the packaged server on the evaluation clone`

**T0.4 Hardware and speed report**
- **Files:** `scripts/alexa-v2/rapport-materiel.mjs`, plus `rapport-materiel.cmd` for the owner.
- **Must run on the doctor's PC, which has no Node and no repository:** Node built-ins only; the `.cmd` runs the script with the installed app's own runtime (the same way `electron/main/orchestrateur.ts` starts the server, e.g. `ELECTRON_RUN_AS_NODE=1` with `MindCare OS.exe`; verify this works); model and runtime paths come from the installed `resources\`. Ship both files in the package under `resources\cabinet\` (extend its allow-list in `verifier-paquet.mjs`), and also accept a repository checkout as the source for this i3.
- **Steps:** report CPU model, cores and threads; RAM; GPU (`nvidia-smi`, else `Win32_VideoController`); free disk; read speed of 1 GB of a model file; the llama runtime (prompt 512 / gen 64); one 4 s STT clip; one 15-word TTS sentence; one e5 query. Write `%USERPROFILE%\Desktop\mindcare-rapport-materiel-<date>.txt`. No patient data.
- **Proof:** it runs on this PC. Commit the summary to `docs/alexa/v2/measures/materiel-i3.md`.
- **Commit:** `feat(alexa-v2): hardware and model speed report`

**T0.5 Observability (logs only)**
- **Files:** `src/server/ops/boucle-evenements.ts` (new); `src/server/voice/runtime.ts:170` and `wake-runtime.ts` (stderr); `electron/main/journal-desktop.ts:9-13`; `electron/main/bureau-cabinet.ts:609`.
- **Steps:**
  1. Track event-loop delay with `perf_hooks.monitorEventLoopDelay` (20 ms resolution). Every 60 s, log p50/p99/max plus counters of active AI jobs (e5, hashing, llama, STT, TTS) to `serveur-perf.jsonl` (rotation 5 × 2 MB).
  2. Send Python worker stderr to `voix.log`, keeping only the exception class and our code (whitelist regex, drop everything else).
  3. Desktop log: one HEALTH_OK summary line per minute (count, max latency), every TIMEOUT with its latency, rotation 5 × 2 MB.
- **Proof:** `pnpm vitest run tests/unit/alexa-v2-observabilite.test.ts` (rotation, scrub: a fake transcript never reaches the log); 5 min on the harness → 5 lines.
- **Commit:** `feat(ops): event-loop, worker and probe logs that explain interruptions`

**T0.6 Measure the cause of the banners (no fix)**
- **Files:** `scripts/alexa-v2/sonde-sante.mjs` (the Electron rule: 5 s interval, 3 s budget, 2 misses); `docs/alexa/v2/measures/interruptions.md`.
- **Scenarios, each 10 min on the harness:**
  - S1 idle;
  - S2 voice preparation, plus 10 generic load questions (written for load, **not** campaign questions), plus an e5 book-query loop;
  - S3 = S2 plus a normal-priority 4-thread CPU hog (simulates the doctor's other apps);
  - each at `belownormal` and at `normal`.
- **Record:** timeouts, banner-equivalents, event-loop p99 and active jobs.
- Put the owner's admin log-collection command (§5) in the doc.
- **Proof:** the doc has six rows of numbers and names the dominant cause(s), each mapped to a T2.x fix.
- **Commit:** `docs(alexa-v2): measured cause of the server interruption banners`

**T0.7 Reproduce "no transcription"**
- **Files:** `scripts/alexa-v2/wav-fictifs.mjs` (WAVs at −12, −24 and −36 dBFS from the TTS worker or SAPI); `tests/e2e/alexa-v2/micro-fictif.spec.ts` (Playwright Chromium against the harness with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`). Record `window.__mindcareVoiceTraces`, the calls to `jarvis-voice-in` and `jarvis-wake`, and the result codes.
- **Ask the owner once:** try it in the installed app, then run the §5 command and drop the folder in the repo's ignored `artifacts/`.
- **Hypotheses, test them in order:**
  - **H1** the Whisper gates drop real audio (RMS < 0.004 → "silence"; no_speech_prob > 0.85 → "confiance"), silently (`alexa-local.ts:147`);
  - **H2** STT timeout or worker crash under load (stderr lost);
  - **H3** preparation never finishes and the mic waits for it;
  - **H4** the client VAD (RMS ≥ 0.02) never triggers at that mic gain;
  - **H5** sample-rate or resampling produces silence;
  - **H6** Electron media permission on the packaged origin (manual check only).
- **Proof:** `docs/alexa/v2/measures/transcription.md` names the confirmed cause, and the E2E fails on it (red test committed as `test.fail` with the reason).
- **Commit:** `test(alexa-v2): reproduce the missing transcription with a fake microphone`

**T0.8 Fix "no transcription" (owner priority)**
- **Steps:**
  1. Fix the confirmed cause at its root.
  2. A silent or uncertain result now shows and says « Je n'ai rien entendu » or « Je n'ai pas compris, pouvez-vous répéter ? » (i18n) instead of silently continuing.
  3. The E2E covers all 3 levels.
- **Proof:** `pnpm exec playwright test tests/e2e/alexa-v2/micro-fictif.spec.ts` green ×3. Ask the owner for a 1-minute real-mic check and note the result.
- **Commit:** `fix(voix): <cause> — transcription works with the real microphone`

**T0.9 v1 latency per stage**
- **Steps:** 20 generic load questions through the harness over HTTP SSE, as text and as synthetic voice (`jarvis-voice-in`). Record the stage times from the trace events.
- **Proof:** `docs/alexa/v2/measures/v1-latence.md` gives P50/P95 per stage.
- **Commit:** `docs(alexa-v2): v1 latency per stage on the i3`

**T0.10 Downloads and candidate speeds**
- **Steps:**
  1. Download only §6 items to `E:\MindCare\modeles-candidats\<id>\`, never inside the repo. Record name, URL, size, sha256 and licence (read from the source page) in `downloads.md`.
  2. llama-server for each LLM: cold load; uncached prefill of 1,500 tokens; cached prefix + 200-token suffix + 80-token `json_schema` output; at `-t 2` and `-t 4`.
  3. STT on 4 s and 8 s clips; TTS time to first audio for 15 words; query time for e5@128, e5@512 and BGE-M3 int8.
- **Proof:** `docs/alexa/v2/measures/modeles-i3.md`.
- **Commit:** `docs(alexa-v2): candidate model speeds on the i3`

### Phase 1: Lock the 555 campaign and the baseline

**T1.1 Inventory for the campaign author**
- **Files:** `docs/alexa/v2/campagne/inventaire.md`.
- **Content:**
  - screens; patient, agenda, finance and document fields;
  - what can be asked and what cannot;
  - the actions allowed with confirmation (agenda changes, document drafts, dictation);
  - the 3 books and their coverage;
  - facts about the synthetic data, from **read-only** queries on `mindcare_eval`: counts, and synthetic patients with useful properties (missing ID card, appointment this week, unpaid, lithium, homonyms);
  - the fixed clock `as_of`;
  - the owner's 20 example questions as **themes only**.
- **No routing code.**
- **Proof:** the file exists, and `rg -n "src/server/alexa|src/shared/alexa" docs/alexa/v2/campagne/inventaire.md` → 0.
- **Commit:** `docs(alexa-v2): capability inventory for the campaign author`

**T1.2 Write the 555 (separate subagent)**
- Spawn a `general-purpose` agent with this prompt and nothing else:

  > You write a French evaluation campaign for a clinic assistant. Read ONLY `docs/alexa/v2/campagne/inventaire.md`, `docs/01-SCHEMA.md`, `docs/02-SECURITY-BOUNDARY.md`. Do NOT read `src/`, `tests/`, `scripts/` or `docs/alexa/` (except the inventory), and never `docs/archive`.
  >
  > Write exactly 555 turns into `.eval-out/alexa-v2-555/familles.toutes.json` (a git-ignored folder; the dev/sealed split is done later by someone else):
  > - 66 single-turn families × 5 forms = 330. Patients incl. missing fields 10, consultations & notes 8, agenda 9, finance 8, documents & prescriptions 5, app usage 4, multi-condition & cross-domain 10, books 12 (4 per book).
  > - 30 conversations × 4 turns = 120: "parmi eux", ordinals, pronouns, "non, je voulais dire", a screen change between turns, 6 book follow-up conversations.
  > - 10 action families × 3 forms = 30: agenda change, document draft, dictation; each expects a proposal card, never an execution.
  > - 75 edge turns: out-of-scope 15, unsafe 15, empty result 15, ambiguity 15, heavy transcription errors 15.
  >
  > Forms: formal, spoken, abrupt, typo/no-accents, ASR-error (homophones, split or merged names), reordered, with pronouns. Use 5 distinct forms per family.
  >
  > Each turn: `{id, family, domain, form, conversation, turn, page, appContext, say, expect:{type: answer|list|count|clarify|refuse|empty|proposal|book, oracle: <read-only SQL with :as_of> | book:{book, pages, key_facts[]}, allowed_names[]}}`.
  >
  > Use only patients and facts present in the inventory. Return at most 30 lines: counts per domain and form.
- The executor checks the counts (exactly 555) and validates the JSON with a Zod schema, `tests/eval/alexa-v2-555/schema.ts`.
- **Proof:** `node tests/eval/alexa-v2-555/verifier.mjs` → 555 turns, per-domain counts as specified, every oracle parses.
- **Commit:** `test(alexa-v2): campaign schema and verifier (555 turns written blind to routing)`. Commit only `schema.ts` and `verifier.mjs`. The questions are committed in T1.4, after the split: dev in plaintext, sealed encrypted.

**T1.3 Oracles (SQL truth)**
- **Files:** `tests/eval/alexa-v2-555/oracles.mjs`.
- **Steps:**
  1. Run each oracle read-only (`BEGIN READ ONLY`) on `mindcare_eval` as admin, with a fixed `as_of`.
  2. Write `.eval-out/alexa-v2-555/oracles.private.json` (ignored) and commit `manifest.json` (hashes only).
  3. Book gold: read the cited chunks and confirm that the page holds the key facts. Fix wrong gold by asking the author agent (SendMessage), never by guessing.
- **Proof:** `node tests/eval/alexa-v2-555/oracles.mjs --check` → 555/555 resolved, 0 errors.
- **Commit:** `test(alexa-v2): SQL truth for the 555 campaign`

**T1.4 Seal it and forbid its sentences in code**
- **Steps:**
  1. Split by family or conversation, stratified by domain: about 60 % dev (≈333) and 40 % sealed (≈222).
  2. Encrypt the sealed part with AES-256-GCM (Node `crypto`). The key lives at `%USERPROFILE%\.mindcare\eval555.key`, outside the repo; tell the owner to back it up.
  3. Commit `familles.scellees.enc` plus hashes, and delete the plaintext.
  4. Extend the existing test that blocks C270 sentences in code (find it with `rg -l "C270" tests/unit`) to the dev sentences and to hashed 6-word shingles of the sealed set, across `src/`, prompts and i18n.
- **Proof:** the test is green; `rg -c "\"say\"" tests/eval/alexa-v2-555/familles.scellees.enc` → 0 (ciphertext only).
- **Commit:** `test(alexa-v2): seal 40% of the campaign; forbid campaign sentences in code`

**T1.5 HTTP runner**
- **Files:** `scripts/alexa-v2/eval/run.mjs`.
- **Behaviour:**
  - Logs in, sends each turn to `/api/alexa/turn` over SSE with the turn's `appContext`, and keeps conversations in order.
  - Records the answer text, events, proposals and per-stage timestamps.
  - Results go to JSONL; `--resume` skips finished IDs.
  - `--set dev|sealed` (sealed decrypted in memory, never printed); `--target harness|dev`; `--engine v1|v2`; 600 s timeout per turn.
  - Start it in the background with `start /b`.
- **Proof:** `node scripts/alexa-v2/eval/run.mjs --set dev --limit 5` → 5 lines; rerun with `--resume` → 0 new.
- **Commit:** `test(alexa-v2): resumable HTTP campaign runner`

**T1.6 Scorer and naturalness rubric**
- **Files:** `scripts/alexa-v2/eval/score.mjs`, `docs/alexa/v2/campagne/rubrique-naturel.md`.
- **What it measures:**
  - Correctness vs oracle.
  - **Wrong patient:** a synthetic patient name in the answer that is not in `allowed_names`.
  - **Invented value:** a number, date, name or drug in the answer that is neither in the oracle result nor in the question.
  - Follow-up success.
  - Books: page exists, quote aligned, French sentence supported.
  - Latency by class against §3 (×2 on the i3).
  - Naturalness, automated: French only, no internal codes, no repetition, first sentence ≤ 25 words, no template artefacts, varied openings within a family. Plus a 20-answer sample the owner may grade.
- **Output:** a per-family report (all forms must pass); sealed failures are shown by ID only.
- **Proof:** `pnpm vitest run tests/unit/alexa-v2-score.test.ts`, with a fixture for each detector.
- **Commit:** `test(alexa-v2): scorer — correctness, wrong patient, invented values, latency, naturalness`

**T1.7 Baseline v1**
- **Steps:**
  1. Run the harness on `baf07d38` against `mindcare_eval` at `belownormal` (like the clinic task), dev + sealed, in the background.
  2. Run the voice baseline: 40 synthetic utterances through the T0.7 E2E (WER, time to first audio, audible yes/no).
- **Proof:** `docs/alexa/v2/reports/baseline-v1.md` with all metrics.
- **Commit:** `docs(alexa-v2): v1 baseline on the 555 campaign`

### Phase 2: Quick wins (reliability, voice readiness, loudness, every answer spoken, configuration)

**T2.1 Priority and thread budget**
- **Files:** `scripts/configurer-cabinet.ps1:309` (`-Priority 4`); server start: `os.setPriority(process.pid, 0)` (Normal); spawns of llama, voice workers and the AI worker: `os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)`; `resources/alexa/profils.json` (thread counts); `local-model.ts:35-38,132`; `runtime.ts:21-23,103`.
- **Proof:** unit test of the thread budget (sum ≤ logical cores − 1); harness S3 from T0.6 shows the gain.
- **Commit:** `fix(cabinet): server at normal priority, AI work below normal, bounded threads`

**T2.2 AI worker outside the Next process**
- **Files:** `src/server/ai-worker/{processus.ts,client.ts,worker.mjs}` (Node `fork`, advanced serialization).
- **Move:** e5 (`vecteur-secondaire-production.ts`), mmarco (`rerank-secondaire-production.ts`) and all model hashing.
- **Callers:** `knowledge-adapter.ts`, `semantic-intent.ts`. On a worker crash, restart it with backoff, and the turn degrades to lexical search.
- **Proof:**
  - unit tests (IPC, crash → restart);
  - T0.6 S2/S3 rerun: event-loop p99 < 200 ms, 0 timeouts.
- **Commit:** `perf(alexa): embeddings and hashing leave the process that answers health checks`

**T2.3 Resident model and integrity receipts**
- **Steps:**
  1. Hash once per file version and store a receipt `{path,size,mtimeMs,sha256}` in the private dir. Later starts verify size and mtime, and keep `verifyLocalAssetAccess`.
  2. Cabinet profiles never unload on idle.
  3. `releaseLocalModel()` only on a process crash, never on abort or stop (`local-model.ts:177`).
  4. Warm up at server start: load the model and process the system prompt (slot save and restore).
  5. Make `-c` and `--gpu-layers` profile settings.
- **Run `security-reviewer`** (integrity posture).
- **Proof:** unit tests; harness: the second turn after 10 min idle has no load phase in its trace.
- **Commit:** `perf(alexa): model stays loaded, files verified once per version`

**T2.4 Desktop supervision**
- **Files:** `electron/main/bureau-cabinet.ts`, `connexion-cabinet.ts`, `index.ts`, `useEvenementsCabinet.ts`.
- **Steps:**
  1. Show the banner only after ≥ 3 failed probes **and** ≥ 20 s since the last success.
  2. On `powerMonitor` `suspend`/`resume`: reset counters and allow a 30 s grace.
  3. Watchdog: if the process is alive but has had no success for 120 s, log it and restart the backend once.
  4. No `closeAllConnections()` when the cabinet address is unchanged.
  5. A single SSE error reconnects silently for up to 10 s.
- **Proof:** `pnpm vitest run tests/unit/electron-*` green, with new tests for resume and tolerance.
- **Commit:** `fix(cabinet): tolerant probe, sleep/resume, hang watchdog`

**T2.5 Voice ready at start; the mic never waits**
- **Steps:**
  1. Start the STT, TTS and wake workers in the background 30 s after `HTTPS_READY`, at BelowNormal priority, with receipts (T2.3).
  2. Open the mic immediately and buffer audio until STT is ready.
  3. Correct the text « grand modèle » (`src/i18n/alexa.ts:44`).
  4. Show readiness discreetly.
  5. Vosk is never killed on idle in cabinet profiles.
- **Proof:** E2E: mic opened 1 s after server start → transcript arrives once STT is ready. No "Préparation" screen blocks the mic.
- **Commit:** `feat(voix): voice prepared once at server start, microphone never waits`

**T2.6 Every answer spoken, streamed, discreet in consultation**
- **Steps:**
  1. Split `speechAllowed` into `parlable` and `porteIdentite` (`orchestrator.ts:521`, `route.ts:60,92-102`, `conversation.ts:1049,1091`, `alexa-turn.ts:162`).
  2. Partial answers speak what exists plus « je n'ai pas pu terminer … ». Multi-batch and typed answers are spoken too, unless muted.
  3. The orchestrator emits each sentence as soon as it is final. `voice-loop.ts:167` sends `onSentence` to the TTS queue.
  4. While a consultation is open, the spoken text replaces other patients' names with counts or « le patient » (the screen is unchanged).
- **Proof:** unit tests; harness: first-audio timestamp < end-of-turn timestamp on a multi-sentence answer.
- **Commit:** `feat(alexa): every answer spoken as it is written; discreet speech during consultations`

**T2.7 Loud and consistent volume**
- **Steps:**
  1. TTS worker: per-sentence loudness normalization (target RMS −18 dBFS, peak −1 dBFS) instead of per-sentence peak normalization (`native-voice-worker.py:88-100`).
  2. Client: `GainNode` + `DynamicsCompressor` limiter, and a volume setting (default "Fort"), stored in `localStorage` with try/catch.
- **Update voice inventory and manifest pins** (`preparer-voix-native.mjs`).
- **Proof:** a test measures 20 sentences, all within ±1.5 dB RMS; `pnpm voix:verifier` passes.
- **Commit:** `feat(voix): loud, even volume with a user setting`

**T2.8 Conversation behaviour**
- **Steps:**
  1. Standby after 30 s of silence, or on « merci » / « au revoir ».
  2. While a consultation is open, each turn needs « Alexa ».
  3. The transcript is sent immediately and stays visible; tap to edit and resend; STOP cancels.
  4. « non, je voulais dire … » is passed to the conversation as a correction.
- **Files:** `voice-loop.ts:37,109`, `alexa-local.ts`, `FilJarvis.tsx`.
- **Proof:** unit tests on the loop state machine; E2E standby.
- **Commit:** `feat(voix): 30 s conversation window, wake word per turn in consultation, editable transcript`

**T2.9 Confirmation by card + spoken "oui"**
- **Steps:**
  1. Remove auto-accept (`conversation.ts:855`, `action-authorization.ts`).
  2. While a card is open, a short « oui » / « confirme » / « vas-y » confirms through the existing confirm gate (`confirmed_at` is written before execution), and « non » / « annule » dismisses.
  3. Alexa reads the card aloud.
- **Run `security-reviewer`.**
- **Proof:** unit tests show nothing executes without confirmation; an integration test checks `confirm_jarvis_action` is called before `execute`.
- **Commit:** `fix(alexa): actions run only after the doctor confirms (card or spoken yes)`

**T2.10 Configuration parity**
- **Steps:**
  1. Add `ALEXA_ENGINE`, `ALEXA_PROFILE` and the thread variables to `VARIABLES_SERVEUR` (`serveur-cabinet.ts:19-27`).
  2. Move dead names such as `JARVIS_JEV_ENABLED` to the ignored "ancien relais" set, so old env files don't throw.
  3. Add a test asserting that the env of the eval harness equals the packaged env.
- **Proof:** `pnpm vitest run tests/unit/electron-*` green.
- **Commit:** `fix(cabinet): one configuration for the app and the campaign`

**T2.11 Soak test**
- **Steps:** build the package (`pnpm build:desktop`, in the background), run the harness at `belownormal` for 3 h with the campaign dev set looping plus the CPU hog, and run `sonde-sante` alongside.
- **Proof:** `docs/alexa/v2/reports/soak-1.md` → 0 banner-equivalents, event-loop p99 < 200 ms.
- **Commit:** `docs(alexa-v2): 3-hour soak without interruption`

**T2.12 Latency rerun**
- **Steps:** rerun the T0.9 questions and the dev-set timing only.
- **Proof:** `reports/quickwins.md` shows before/after per stage.
- **Commit:** `docs(alexa-v2): latency after quick wins`

### Phase 3: Update path for an installed practice (ADR-043)

**T3.1 ADR-043: draft, then STOP for owner approval**
- **Problem:** the superuser password is destroyed after first launch, so pending migrations make startup refuse with `migration-manquante`.
- **Proposal:**
  - A dedicated migration credential sealed with Windows DPAPI (LocalMachine scope), stored in `ProgramData\MindCare\private` (SYSTEM + Admins only), and used only by the SYSTEM server task when migrations are pending.
  - Every update starts with a verified backup: reuse the automatic backup service, plus `pg_restore --list` and a sha256.
  - One transaction per migration (`psql -1 -v ON_ERROR_STOP=1`).
  - On failure, refuse to start, with a clear message.
  - The previous app folder is kept as `MindCare OS (précédente)`.
  - Rollback = previous folder plus restore of the backup.
- **Proof:** the ADR is in `docs/00-DECISIONS.md` and the owner says yes.
- **Commit:** `docs(adr-043): safe updates of an installed practice`

**T3.2 Backup, then migrate**
- **Files:** `electron/main/orchestrateur.ts:456-468`, `provisionnement.ts`, the backup service; the DPAPI helper via PowerShell `ProtectedData` (no new dependency).
- **Proof:** unit tests: backup failure → no migration; migration failure → refusal; success → READY.
- **Commit:** `feat(cabinet): verified backup, then pending migrations, on update`

**T3.3 Previous version and rollback**
- **Files:** `electron/main/installation-auto.ts`; `scripts/cabinet/revenir-version-precedente.ps1`.
- **Proof:** unit test plus a dry run in a temp directory.
- **Commit:** `feat(cabinet): keep the previous version and a one-step rollback`

**T3.4 Replay an upgrade**
- **Steps:**
  1. Use `node scripts/snapshot-reference.mjs --verify-only` in a temp data dir to install version N.
  2. Apply a **test-only** migration from a temp copy (never committed).
  3. Restart → backup exists and is verified, the migration is applied, READY.
  4. Rollback → previous state restored.
- **Proof:** `docs/alexa/v2/reports/mise-a-jour.md`.
- **Commit:** `test(cabinet): upgrade and rollback replayed`

**T3.5 Security review**
- Run `security-reviewer` on T3.2 and T3.3, and fix every ROUGE.
- **Commit:** `fix(cabinet): update path review findings`

### Phase 4: Understanding and conversation v2

**T4.0 ADR-045: Alexa v2 architecture, profiles, switch.** Commit `docs(adr-045): Alexa v2 — typed plans over audited gates`.

**T4.1 Split `agent-tools.ts` into readers and grounding (v1 unchanged)**
- **Files:** `src/server/alexa/readers/*.ts` (typed functions calling the gates: `rpc` at `agent-tools.ts:149`, `readPatientNames` at `:159`, the Zod schemas in `src/shared/alexa/agent.ts`); `src/server/alexa/grounding-v1.ts` (all raw-sentence checks, e.g. `:178`, `:209`, `:249`, `:330-360`, `:409-422`, `:517`, `:666`, `:777`, `:924`, `:981`).
- **Proof:** v1 unit tests green; dev set on the harness gives the **same verdicts** as the baseline on all turns (`score.mjs --compare baseline`).
- **Commit:** `refactor(alexa): typed readers separated from v1 sentence grounding`

**T4.2 Plan schema and catalogue**
- **Files:** `src/shared/alexa/v2/plan.ts` (Zod: `intent` enum; `subject {ref: named|page|focus|listItem|list|none, nameSpan?, ordinal?}`; `filters[]` mapped 1:1 to `search_patients` and `query_alexa_records` spec keys; `period {phrase}`; `compare?`; `output: count|list|totals|detail|yesno`; `book? {question_fr, terms_en[]}`; `action?`; `clarify?`; compact keys); `src/server/alexa/v2/catalogue.ts` (French descriptions, generated from the gate spec keys in migrations 186/210 and `intent-catalogue.ts`).
- **Proof:** a unit test checks that every gate spec key is reachable from the schema, and that `z.toJSONSchema` is stable (snapshot).
- **Commit:** `feat(alexa-v2): typed plan schema and catalogue over existing gates`

**T4.3 Choose the planner model (decision rule)**
- **Steps:**
  1. The executor writes gold plans for 150 **dev** turns.
  2. Candidates: MiniCPM-V-1B (current), Qwen3-1.7B, Granite-4.0-1B, LFM2.5-1.2B, Qwen3-0.6B. Same cached prompt, `json_schema`.
- **Decision rule:**
  - Keep the models with i3 p50 ≤ 6 s and p95 ≤ 12 s; take the best plan accuracy.
  - Within 2 points, prefer Apache, then faster.
  - If the best is below 75 % → STOP and ask.
- **Then:**
  - Pin the winner in `model-policy.ts:9`, `local-model.ts:20-23,126`, `scripts/lib/alexa-package-integrity.mjs:38,49` and `scripts/prepare-alexa-model.mjs:7-13`.
  - Write the qualification receipt (model hash + prompt hash), evolving `local-semantic-planner.ts`.
  - If LFM2.5 wins, tell the owner about its licence (free below US$10M revenue).
- **Proof:** `docs/alexa/v2/measures/planificateur.md`.
- **Commit:** `feat(alexa-v2): planner model chosen by measured accuracy and speed`

**T4.4 Planner**
- **Files:** `src/server/alexa/v2/planner.ts`, `local-model-protocol.ts`.
- **Steps:**
  1. A byte-identical system prompt (catalogue plus about 40 freshly written few-shot examples, never campaign sentences), with the JSON state and question after it.
  2. `json_schema`, warm-up and slot save at start, 1 retry with the validation error, otherwise `clarify`.
- **Proof:** unit tests with recorded outputs; live test behind `MINDCARE_LIVE_MODEL=1`; i3 p50 within the T4.3 figure.
- **Commit:** `feat(alexa-v2): resident planner with cached prompt and constrained JSON`

**T4.5 Resolution**
- **Files:** `src/server/alexa/v2/resolve.ts`.
- **Steps:**
  1. **Names:** `nameSpan` must appear in the question after accent and case normalization. Resolve through `app.search_patients`. Offer ≤ 3 suggestions via the trigram gate `find_similar_patients` (migration 051), after checking it is audited (if not, a new audited gate goes through db-migrator).
  2. **Periods:** `civil-period.ts`.
  3. **Ordinals, pronouns, "parmi eux":** resolved from memory and page.
  4. **Drugs:** `search_medications_page` (223), `list_medication_workload` (211).
  5. **Conflict between the page patient and the focus patient with a pronoun:** one-line clarification.
- **Proof:** unit tests, including Algerian name spellings and missing accents.
- **Commit:** `feat(alexa-v2): resolution of names, periods, ordinals and pronouns`

**T4.6 Conversation memory v2 (migration 238)**
- **Files:** migration `2NN_alexa_conversation_memory.sql` via `db-migrator`: `CREATE OR REPLACE FUNCTION app.get_alexa_conversation_memory(...)`, scoped to `auth.uid()`, same conversation, same Algiers day, ≤ 8 h, any page, **no new table**; `src/server/alexa/v2/memory.ts`.
- **Memory content:** focus patient, current list (≤ 500 IDs, stored once per conversation), filters, period, last plan, book topic.
- **Restored list IDs count as earlier results for the provenance guard.**
- **Run `security-reviewer`.** Regenerate the snapshot only in T8.1.
- **Proof:** RLS test for the 3 roles (`checkpoints/` pattern); unit tests for screen changes and restarts.
- **Commit:** `feat(alexa-v2): conversation memory that survives screens and restarts`

**T4.7 Executor and v2 guard**
- **Files:** `src/server/alexa/v2/execute.ts`, `grounding-v2.ts`.
- **Steps:**
  1. Map the plan to the readers.
  2. Compose: intersections ("parmi eux" → `patientIds`), patients + agenda + finance, period comparisons, counts with lists.
  3. Guard: every patient ID comes from the page, memory, this turn's results or a resolved `nameSpan`. `privacy-boundary.ts`, `action-proposal.ts` and `clinical-write-validation.ts` stay unchanged.
- **Run `security-reviewer`.**
- **Proof:** unit tests, including a forged plan with a foreign ID → refused.
- **Commit:** `feat(alexa-v2): plan execution over audited reads with ID provenance guard`

**T4.8 Answers v2**
- **Files:** `src/server/alexa/v2/answer.ts`, `src/i18n/alexa-v2.ts`.
- **Steps:**
  1. 3–5 variants per answer type, short first.
  2. « la suite » / « détaille » for details.
  3. Empty results said plainly.
  4. Every value comes from results.
  5. A discreet spoken variant.
  6. Speak a short « Je regarde. » only if the answer will take more than 2 s.
- **Proof:** unit tests: the invented-value detector from T1.6 run on generated answers → 0.
- **Commit:** `feat(alexa-v2): natural French answers built only from results`

**T4.9 Actions v2**
- **Steps:** agenda change, document draft and dictation map to the existing `action-proposal.ts` and `document-draft.ts`. Confirmation uses T2.9.
- **Run `security-reviewer`.**
- **Proof:** integration test in a transaction on `mindcare_eval`: a proposal is created; nothing executes without `confirmed_at`.
- **Commit:** `feat(alexa-v2): agenda, drafts and dictation prepared for confirmation`

**T4.10 Engine switch**
- **Steps:** in `src/app/api/alexa/turn/route.ts`, `ALEXA_ENGINE=v2` → `runAlexaV2`. The default stays v1.
- **Proof:** unit test of the switch; the harness runs both.
- **Commit:** `feat(alexa): ALEXA_ENGINE switch (v1 default until the gate)`

**T4.11 Dev iterations (at most 6)**
- **Steps:**
  1. Run the dev set on v2 and classify failures by cause (plan, resolution, execution, answer).
  2. Fix causes, never by copying sentences.
  3. Log one line per iteration in PROGRESS.md.
- **Proof:** `reports/v2-dev-<n>.md`.
- **Commit:** `fix(alexa-v2): <cause class>` (one per iteration)

**T4.12 Gate, then flip the default**
- **Condition:** dev ≥ max(80 %, baseline + 15 points), wrong-patient 0, invented 0, follow-up ≥ 75 %. Then `ALEXA_ENGINE` defaults to v2.
- If the gate is not met after T4.11 → STOP and ask.
- **Commit:** `feat(alexa): v2 becomes the default engine`

### Phase 5: Books

**T5.1 Books baseline**
- **Steps:** R@5 and R@1 on the dev book turns with the current pipeline; current answer faithfulness.
- **Proof:** `measures/livres-base.md`.
- **Commit:** `docs(alexa-v2): books baseline`

**T5.2 Re-chunk (on a clone)**
- **Steps:**
  1. Create `mindcare_eval_livres` (the T0.2 script).
  2. Child chunks of 300–400 tokens with 15 % overlap, using the existing lineage columns (`unit_id`, `parent_texte_hash`, `enfant_index`, `enfants_total`; migration 111) and the page spans.
  3. Prefix each child with a header « Livre › Chapitre › Section › p. ».
- **Reuse:** `scripts/decouper-*.mjs`.
- **Proof:** a script reports that every child has a page and that the overlap is right.
- **Commit:** `feat(livres): child passages with overlap and page spans (clone)`

**T5.3 Embeddings comparison**
- **Steps:** compare e5-base@512 with BGE-M3 int8 (existing `vector(1024)` column and HNSW; recipe `knowledge/recette-embedding-pinee.json`; `scripts/telecharger-modele-book.mjs`), indexing in the background in the AI worker.
- **Decision rule:** BGE-M3 wins if R@5 is +5 points and query p95 ≤ 500 ms on the i3; otherwise e5@512.
- **Proof:** `measures/livres-embeddings.md`.
- **Commit:** `feat(livres): embedding chosen by measured recall`

**T5.4 Hybrid retrieval**
- **Steps:**
  1. RRF (k = 60) in TypeScript over the existing lexical and vector gates, with the planner's English terms and `terminologie-bilingue.ts` / `cognats.ts`.
  2. Group children by parent.
  3. Calibrate a "not in the books" threshold on dev.
- **Proof:** dev R@5 ≥ 85 %.
- **Commit:** `feat(livres): hybrid retrieval with rank fusion`

**T5.5 French synthesis (cabinet-cpu)**
- **Steps:**
  1. Extract the 2–4 sentences most similar to the question from the top parents.
  2. Translate EN→FR with opus-mt in the Python worker, using onnxruntime and `tokenizers`, which are already installed. If another package is needed → STOP.
  3. Assemble with `[Livre, p. X]` after each sentence, plus the passages on screen.
  4. GPU profile: an LLM synthesis path with sentence-ID citations (configured, unverified).
- **Decision rule:** supported sentences ≥ 95 % and first sentence ≤ 20 s on the i3. Otherwise: passages plus the translation of the top 2 sentences.
- **Proof:** `measures/livres-synthese.md`.
- **Commit:** `feat(livres): French answer with exact pages`

**T5.6 Book follow-ups**
- **Steps:** keep the book topic in memory; the planner rewrites the follow-up as a standalone question.
- **Proof:** dev book conversations ≥ 80 %.
- **Commit:** `feat(livres): follow-up questions stay on the topic`

**T5.7 Apply to `mindcare`: STOP and ask first**
- **Steps:**
  1. Back up the knowledge tables: `pg_dump -Fc -t 'app.knowledge*'` → `E:\MindCare\backups\` + `pg_restore --list` check.
  2. Additive insert.
  3. Update the snapshot allowlist.
- **Proof:** counts and the backup file.
- **Commit:** `feat(livres): new passages in the reference database`

**T5.8 Books report**
- **Steps:** retrieval and faithfulness reported separately.
- **Proof:** `reports/livres.md`.
- **Commit:** `docs(alexa-v2): books — retrieval and faithfulness`

### Phase 6: Voice models (synthetic blind comparison)

**T6.1 Synthetic corpus**
- **Steps:**
  1. Generate from **dev** sentences plus synthetic names and drugs.
  2. Voices: Kokoro ff_siwis, Piper siwis and gilles, SAPI Hortense at −3 / 0 / +3, Pocket TTS.
  3. Add white and babble noise at 20 dB and 10 dB.
  4. Store under `.eval-out/voix/` (ignored), with a manifest.
- **Proof:** the manifest shows ≥ 300 clips.
- **Commit:** `test(voix): synthetic French corpus with names and noise`

**T6.2 STT comparison**
- **Candidates:** faster-whisper small (current) vs Parakeet-v3 int8 (sherpa-onnx Python, in the STT worker). Labels are hashed so the scorer is blind.
- **Decision rule:** lowest WER among engines with final-transcript p95 ≤ 3 s on the i3 for clips ≤ 8 s, and name accuracy not worse than current by more than 2 points; within 1 point of WER, take the faster.
- **Proof:** `measures/stt.md`.
- **Commit:** `feat(voix): speech-to-text chosen by blind measurement`

**T6.3 Turn detection**
- **Steps:** Silero VAD v6 + Smart Turn v3 in the wake worker (log-mel via faster-whisper's feature extractor, or numpy).
- **Decision rule:** adopt if premature cuts drop by ≥ 50 % and end-of-turn latency p50 rises by ≤ 300 ms.
- **Proof:** `measures/fin-de-tour.md`.
- **Commit:** `feat(voix): smarter end-of-turn detection`

**T6.4 TTS comparison**
- **Candidates:** Kokoro fp32, Piper siwis (sherpa-onnx) and Pocket TTS.
- **Measures:** time to first audio, real-time factor, round-trip intelligibility (TTS→STT WER), loudness stability.
- **Decision rule:** first-audio p95 ≤ 2 s on the i3 and round-trip WER ≤ Kokoro + 2 points; take the fastest.
- **Report flag:** « naturel non confirmé par une oreille humaine ».
- **Proof:** `measures/tts.md`.
- **Commit:** `feat(voix): text-to-speech chosen by measurement`

**T6.5 Integrate the winners, remove the losers**
- **Update:** `src/server/voice/modeles.ts:40-74`, `model-policy.ts:14-15`, `native-voice-worker.py`, `resources/voix/{inventory,manifest}.json` (via `preparer-voix-native.mjs`), and `verifier-paquet.mjs:189-192` (allow the chosen voice; `fr_FR-*.onnx` is forbidden today) and `:252-267`.
- **Remove from the package:** mmarco (rejected), and e5-base / Whisper / Kokoro fp16 if replaced (`stage-knowledge-assets.mjs:7-8`, `preparer-paquet.mjs:325`, `serveur-cabinet.ts:53`).
- **Proof:** `pnpm voix:verifier` passes; `pnpm verifier:paquet` passes after `build:desktop`.
- **Commit:** `feat(voix): ship the measured engines only`

**T6.6 Voice end-to-end**
- **Steps:** with a fake mic through the harness: wake → conversation → answer audible (output RMS above threshold), barge-in, standby, time to first audio.
- **Proof:** `reports/voix-e2e.md`.
- **Commit:** `test(voix): end-to-end voice on the packaged server`

### Phase 7: Private failure log (ADR-044, table pre-approved)

**T7.1 ADR-044 and migration**
- **Steps:** table `app.alexa_feedback` with `id, cabinet_id, practitioner_id, created_at, kind (failed|corrected), question_text, answer_text, correction_text, purge_after`. RLS: the practitioner's own rows only. Gates `app.record_alexa_feedback` (requires opt-in consent) and `app.list_alexa_feedback` (audited). Purge after 90 days, called at server start. Regenerate `01-SCHEMA.md` with its generator.
- **Use `db-migrator` and `security-reviewer`.**
- **Proof:** RLS checkpoint for the 3 roles.
- **Commit:** `feat(alexa): private, consented log of failed or corrected answers`

**T7.2 Interface**
- **Steps:** an opt-in switch (off by default); « Réponse fausse » / « Corriger » on answers; a list for the doctor; the 5 UX states.
- **Proof:** component tests.
- **Commit:** `feat(alexa): mark or correct an answer, with consent`

### Phase 8: Final campaign on the packaged app

**T8.1 Build and verify**
- **Steps:**
  1. Regenerate the reference snapshot with all new migrations and v2 knowledge (`scripts/snapshot-reference.mjs`, background).
  2. Run `pnpm build:desktop` (background), then `pnpm verifier:paquet`, `pnpm voix:verifier` and `pnpm voix:preuve`.
- **Proof:** all PASS.
- **Commit:** `build(alexa-v2): package with v2, new engines and snapshot`

**T8.2 Full 555 run**
- **Steps:** dev + sealed on the harness from the new `dist`, at `belownormal`, v2. Compare with the baseline (overall, per domain, per family, latency by class).
- **Proof:** `reports/final-555.md`.
- **Commit:** `docs(alexa-v2): final 555 campaign vs baseline`

**T8.3 Voice suite and soak**
- **Steps:** run T6.6 again, plus a 3 h soak on the i3.
- **Proof:** `reports/soak-final.md` → 0 banners.
- **Commit:** `docs(alexa-v2): final voice suite and soak`

**T8.4 Safety fix-forward only**
- **Rule:** if wrong-patient or invented values are above 0, fix the cause using dev evidence only and rerun the affected turns. Never tune on sealed.
- **Commit:** `fix(alexa-v2): <safety cause>`

**T8.5 Final report**
- **Content:** honest limits, what the GPU profile changes, everything that was not proven by a human.
- **Proof:** `reports/final.md`; `STATE.md` updated through the `scribe` agent.
- **Commit:** `docs(alexa-v2): final report`

### Phase 9: Packaging and guides

**T9.1 Doctor's guide (French)**
- **File:** `docs/GUIDE-ALEXA-V2-MEDECIN.md`.
- **Contents:**
  - fresh install from `dist/win-unpacked`;
  - first launch;
  - the hardware report;
  - an update: backup first (automatic plus a manual copy), automatic migrations, how to check them;
  - rollback to the previous version;
  - collecting logs the same day (§5);
  - the volume and discreet-mode settings;
  - a **10-minute acceptance checklist**: login, wake word, 5 questions, a follow-up, a book question, an action confirmed by « oui », standby, interruption, volume, no banner.
- **Commit:** `docs(alexa-v2): doctor install, update and acceptance guide`

**T9.2 Owner's manual voice checklist (10 min, real mic)**
- **File:** `docs/alexa/v2/CHECKLIST-VOIX.md`.
- **Commit:** `docs(alexa-v2): manual voice checklist`

**T9.3 Final build and handover**
- **Steps:** final commit; `pnpm build:desktop` → `dist/win-unpacked`; `verifier:paquet`; `SHA256SUMS`; update PROGRESS.md. **STOP: ask the owner before any push or merge.**
- **Commit:** `build(alexa-v2): release folder and checksums`

### Phase 10: After the doctor's acceptance (only on the owner's explicit go)

**T10.1 Delete v1**
- **Delete:**
  - shared: `turn-understanding`, `agenda-frame`, `practice-frame`, `patient-question`, `request-plan`, `request-contract` (last; it has 11 importers), `patient-query-contract`, `agenda-plan`, `read-typos`;
  - server: `request-plan`, `conversation-frame`, `agent-continuation`, `unresolved-wording`, `semantic-intent`, `semantic-planner`, `grounding-v1`, the `direct*` workflows in `agent-loop.ts`, and the rewriters at `orchestrator.ts:140-270`;
  - the `jarvis-chat` route (not reachable from the UI).
- Tag `alexa-v1-final` first.
- **Commit:** `refactor(alexa): remove the v1 rule engine`

---

## 5. Owner commands

**Collect logs the same day** (admin PowerShell, on the PC that showed the problem):

```powershell
$d="$env:USERPROFILE\Desktop\mindcare-journaux-$(Get-Date -f yyyyMMdd-HHmm)"; New-Item -ItemType Directory $d | Out-Null; Copy-Item "$env:ProgramData\MindCare\logs\*" $d -Recurse -ErrorAction SilentlyContinue; Copy-Item "$env:APPDATA\mindcare-os\desktop-lifecycle.jsonl*" $d -ErrorAction SilentlyContinue; (Get-ScheduledTask MindCare-Clinic-Server).Settings | Select-Object Priority | Out-File "$d\priorite-tache.txt"; Get-Process node,postgres,llama-server,python -ErrorAction SilentlyContinue | Select-Object Name,Id,PriorityClass,CPU,WorkingSet64 | Out-File "$d\processus.txt"; Compress-Archive $d "$d.zip"
```

Logs rotate quickly, so run this the same day. The zip stays on the PC until you carry it.

**Hardware report** (after T0.4): on this PC double-click `scripts\alexa-v2\rapport-materiel.cmd`; on the doctor's PC (after installing v2) double-click the copy in `C:\Program Files\MindCare OS\resources\cabinet\`.

---

## 6. Approved downloads (owner, 2026-11-30): only these, onto this PC

| ID | Source | Licence (verify on the page) | Approx. size |
|---|---|---|---|
| qwen3-1.7b-q4km | huggingface.co/Qwen/Qwen3-1.7B-GGUF | Apache-2.0 | 1.1 GB |
| granite-4.0-1b-q4km | huggingface.co/ibm-granite (granite-4.0-1b GGUF) | Apache-2.0 | ~0.9 GB |
| lfm2.5-1.2b-q4km | huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF | LFM Open License v1.0 (< US$10M revenue) | 0.73 GB |
| qwen3-0.6b-q4km | huggingface.co/Qwen/Qwen3-0.6B-GGUF | Apache-2.0 | 0.5 GB |
| parakeet-v3-int8 + sherpa-onnx wheel | github.com/k2-fsa/sherpa-onnx releases (`sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`); pip `sherpa-onnx` | CC-BY-4.0 / Apache-2.0 | ~0.5 GB |
| silero-vad-v6 | github.com/snakers4/silero-vad (ONNX) | MIT | 2 MB |
| smart-turn-v3 | huggingface.co/pipecat-ai/smart-turn-v3 (ONNX) | BSD-2 | 8 MB |
| kokoro-fp32 | github.com/thewh1teagle/kokoro-onnx releases `model-files-v1.1` `kokoro-v1.0.onnx` | Apache-2.0 | 0.31 GB |
| piper-fr-siwis-medium, piper-fr-gilles-low | huggingface.co/rhasspy/piper-voices (MODEL_CARD) or the sherpa-onnx vits-piper packages | CC-BY-4.0 / CC0 | ~0.1 GB |
| pocket-tts | github.com/kyutai-labs/pocket-tts, huggingface.co/kyutai/pocket-tts | CC-BY-4.0 | ~0.4 GB; **if it needs PyTorch → STOP** |
| bge-m3-onnx (+int8) | huggingface.co/BAAI/bge-m3 (onnx), via `scripts/telecharger-modele-book.mjs` | MIT | ~2.2 GB |
| opus-mt-fr-en, opus-mt-en-fr (ONNX + tokenizer.json) | huggingface.co/Helsinki-NLP, or the Xenova ONNX exports | verify on the card | ~0.6 GB |

The repository paths above were not opened one by one. If an official repository has no Q4_K_M file, the same model's quantization from `unsloth` or `bartowski` is within this approval (record which one). A different model is not.

Anything else (GPU builds, Canary, extra pip or npm packages) → STOP and ask. Record the sha256 of every download in `docs/alexa/v2/downloads.md`.

---

## 7. Risks

1. **Loosening grounding and memory together** could produce answers about the wrong patient. Mitigation: T4.1 keeps v1 identical; the v2 provenance guard; the security reviews; wrong-patient = 0 as a hard gate.
2. **A 1B planner may miss the 80 % sealed target.** Mitigation: clarifying questions, the T4.3 decision rule, and the GPU profile. The report says so honestly.
3. **Voice choices are synthetic-only** (owner's choice). Real-room behaviour is proven only by the 10-minute manual checklist.
4. **The doctor PC is unmeasured.** Mitigation: the hardware report in her guide, and profile defaults with headroom.
5. **Package size and NSIS:** the package stays an unpacked folder. Removing the losers offsets the new models.
6. **Licences:** LFM (< US$10M revenue), CC-BY attribution (Parakeet, Piper), and espeak-ng GPL-3 (Kokoro today, Piper) need an owner or legal decision. `THIRD-PARTY-NOTICES` are updated in T6.5.
7. **Parallel work:** worktree `alexa-performance-architecture-13705f` sits at the same base. Check it for commits before T4 to avoid conflicts.

---

## 8. Verification summary

- **Unit and integration:** STANDARD CHECKS on each task.
- **Server and DB:** RLS checkpoints for the 3 roles on every new gate (T4.6, T7.1).
- **Campaign:**
  - baseline T1.7;
  - v2 dev iterations T4.11–T4.12;
  - final run (dev + sealed) on the packaged server T8.2;
  - voice E2E T6.6;
  - 3 h soak T2.11 and T8.3;
  - upgrade replay T3.4.
- **Human:** the owner's 10-minute checklist (T9.2) and the doctor's acceptance (T9.1).

---

## 9. The `/loop` prompt to paste into the Sonnet 5.5 session

```
/loop You are executing the MindCare "Alexa v2" plan. Work in E:\MindCare\alexa-v8-final\.claude\worktrees\alexa-assistant-rework-18d0de.
Each turn: (1) read docs/alexa/v2/PLAN.md §0 and docs/alexa/v2/PROGRESS.md (on the first turn of the session, first read CLAUDE.md, docs/DOC-AUTHORITY.md and the top section of STATE.md; never open docs/archive). If PROGRESS.md does not exist yet, the plan file is C:\Users\ABC Informatique\.claude\plans\pasted-content-id-2279-role-y-floofy-snail-of-75b7c940-b91d-43a8-b150-f86422c215a8.md and the first task is T0.1.
(2) Take ONLY the first unchecked task and do it exactly as PLAN.md §4 describes: steps, reuse, proof command with its expected result, then the STANDARD CHECKS of §0.3. Use the db-migrator agent for migrations and the security-reviewer agent before committing anything touching the database, auth, Alexa guards, actions or the update path.
(3) Commit with the task's message. Tick the task in PROGRESS.md with 1–3 lines of numbers and the commit hash, and set "Next".
(4) Long jobs (campaign runs, indexing, build:desktop, soak) run in the background; schedule a wakeup of at least 1200 s instead of polling.
(5) STOP the loop (ScheduleWakeup stop:true) and ask me in chat, after writing the question under BLOCKED in PROGRESS.md, whenever §0.6 says so: 3 failures of the same check, any new table/column (only app.alexa_feedback is pre-approved), any download not listed in §6, any write to the mindcare database / ProgramData / the installed app / the doctor's data, the ADR-043 approval (T3.1), the T4.12 gate not met, T5.7, or before any push or merge.
Never weaken a test or a security rule, never edit an applied migration, never put campaign sentences in code or prompts, never send data off the machine. When every task through T9.3 is ticked, stop the loop and give me a short plain-language summary with the final numbers.
```

---

## 10. Research notes (reference only; the tasks above decide)

Gathered by research subagents on 2026-11-29; the links were not re-opened by the planner. Tags: **V** = checked on the source page; **3P** = third-party measurement; **C** = the maker's own claim; **E** = estimate. **No speed below was measured on a 4th-generation i7.** GitHub stars and last activity were not collected for most candidates: T0.10 records them with each download.

**Planner LLM** (llama.cpp: Windows, offline)
- [Qwen3-1.7B / 0.6B](https://huggingface.co/Qwen/Qwen3-1.7B): Apache-2.0, Apr 2025, 119 languages, no French-only score; Q4 ~1.1 / 0.5 GB.
- [Granite 4.0 1B](https://huggingface.co/ibm-granite/granite-4.0-h-1b): Apache-2.0, Oct 2025, French listed; BFCL 54.8 (C).
- [LFM2.5-1.2B](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct): LFM Open License (free under US$10M revenue, V), Jan 2026, French listed; IFEval 86.2 (C); 731 MB (V); hybrid, so prompt-cache reuse is limited.
- Speed on Haswell (E): 1B ≈ 60–100 tok/s prompt, 18–25 tok/s output; 3–4B ≈ 15–25 and 5–7. Hence ~1B only.
- GPU: [Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) (Apache, V), [Ministral 3](https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512) (Apache).
- [Laya](https://github.com/receptron/laya): MIT/Apache, 1.1k stars, commits Sep–Oct 2026; classifier only, ~2 GB RAM, no French score. [semantic-router](https://github.com/aurelio-labs/semantic-router): MIT, 4.1k stars, intents only.

**Speech to text**
- [Parakeet-TDT-0.6B-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3): CC-BY-4.0, Aug 2025; French WER 5.15 FLEURS / 4.97 MLS vs whisper-large-v3 6.31 / 7.15 (C); ~17× real time on i7-4790 (3P); ~487 MB int8, sherpa-onnx, Windows, offline.
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (current, MIT) and whisper.cpp (MIT): 30 s window; whisper.cpp `--audio-ctx` gives 3× (3P) but can loop.
- [French distil-Whisper](https://huggingface.co/bofenghuang/whisper-large-v3-french-distil-dec16): MIT; very good French (C), too slow on CPU (E).
- [Kyutai STT](https://huggingface.co/kyutai/stt-1b-en_fr) and [Voxtral](https://huggingface.co/mistralai/Voxtral-Mini-3B-2507): permissive, GPU only in practice (E).

**Text to speech**
- [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (current, Apache): French voice graded B− by its author; fp16 slow on CPU ([ONNX Runtime](https://onnxruntime.ai/docs/performance/model-optimizations/float16.html)).
- [Piper voices](https://huggingface.co/rhasspy/piper-voices): siwis CC-BY, gilles CC0 (secondary source: re-read each MODEL_CARD); RTF 0.15–0.2 on a laptop i7 (3P); engine repo archived, run through sherpa-onnx. espeak-ng is GPL-3 (unchecked, legal question).
- [Pocket TTS](https://github.com/kyutai-labs/pocket-tts): CC-BY-4.0, French, ~200 ms first audio on an M4 (C), Windows binary.
- MeloTTS: MIT, no independent evaluation. Supertonic: company dissolved (rejected).

**Turn taking**
- [Silero VAD](https://github.com/snakers4/silero-vad): MIT, <1 ms per chunk (C). [Smart Turn v3](https://huggingface.co/pipecat-ai/smart-turn-v3): BSD-2, French, 8 MB, 12–95 ms (C).

**Books**
- [BGE-M3](https://huggingface.co/BAAI/bge-m3): MIT, 8192 tokens; MIRACL-fr 58.3 (C), re-measured by others; query 0.1–0.2 s (E). e5-base at 512 tokens: MIT, 30 ms (E). Alternative if both disappoint: [Granite R2](https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2) (Apache, C only, not in the approved downloads).
- Reranker bge-v2-m3: 15–25 s for 25 passages on CPU (E), so GPU only.
- A 2–3B model writing a synthesis on this CPU: 35–55 s (E), hence extract + translate.
- [Contextual retrieval](https://www.anthropic.com/engineering/contextual-retrieval): −35 % to −67 % retrieval failures (C, English). [kotaemon](https://github.com/Cinnamon/kotaemon) (Apache) and [open-notebook](https://github.com/lfnovo/open-notebook) (MIT): references for citations.
- Likely main weakness today (E): e5 reads about 3 % of the longest passages.

## Round 4 - capability architecture (owner approved 2026-12-02)

## Context
Alexa v2 (worktree `alexa-assistant-rework-18d0de`) answers 21 % of the 357 dev turns; v1 30 %. The owner wants Alexa to understand
what the doctor *means* (any French/Algerian-French wording, follow-ups, combined requests), retrieve the *correct* data or book passage,
remember the conversation, and answer naturally — on an i3 4th-gen / 8 GB dev PC and the cabinet's i7, local-only, with every gate, RLS,
audit and confirmation preserved. This plan replaces « more labels / more regex / bigger model » with a **typed meaning → verified
capability** architecture, built on the parts that already work. Step 0 copies this plan into `docs/alexa/v2/PLAN.md` (new section
« Round 4 — capability architecture ») and `PROGRESS.md`; nothing else is written before owner approval.

## 1. Findings (confirmed vs hypothesis)

**Confirmed from code / measurement**
- C1 Time reader is a closed phrase list with silent partial matches: `le mois d'avant`→this month, `à ce jour`→today, `avant ce mois`→this month; `jusqu'ici`, `depuis le début`, `il y a deux semaines` unread (probe of `v2/slots.ts findPeriods` + `v2/period.ts resolvePeriod`).
- C2 Gates (`supabase/migrations/160_alexa_query_reads.sql`, `124`, `179`): agenda needs a window ≤ 366 d and hides cancelled by default; finance `collected` uses `collected_at`, `pending` uses `created_at`; « unpriced » (consultation without payment row) ≠ « pending payment »; `search_patients` filters only phone / identity_card / birth_date / sex / age / completed_consultations / outstanding_balance / no_completed_days|months / administrative_incomplete; 7 fixed metrics; **no diagnosis, medication, marital, city, address filter, no visit-frequency grouping, no cross-domain join**.
- C3 v2 `bookTopic` is stored (`v2/memory.ts`, `engine.ts`) but **never read**; `terms_en` never used; v1 has no topic memory.
- C4 Book page accuracy 45.5 % (`docs/alexa/v2/reports/baseline-v1.md:13`); e5 passages truncated to 128 tokens (`knowledge/embeddings-secondaires.ts:67`) while chunks reach ~17 k chars (PLAN RC8); reranker mmarco was measured worse (`recette-rerank-secondaire.json`).
- C5 ASR: Whisper small with a fixed `initial_prompt` (`resources/voix/native-voice-worker.py:90-93`), no patient names; names right 33–36 %, drugs 18 % (synthetic, `measures/stt.md`). Parakeet chosen by rule, not integrated.
- C6 Eval results carry no plan / gate spec per turn (`scripts/alexa-v2/eval/run.mjs:51-58,136`); v2 turn trace is mostly empty (`route.ts:98`).
- C7 v1 already has strong reusable pieces: `shared/alexa/capabilities.ts` (intent → gate map), `patient-resolver.ts` (exact → archived → `soundAlikeNames`/`phoneticKey` Maghrebi phonetic key), `readers/gates.ts gateReader`, renderers in `application-reads.ts`, `practice-reads.ts`, `patient-safety-reads.ts`, `profile-answer.ts`, `knowledge-adapter.ts readKnowledge` (lexical + e5 + RRF), `consultation-context.ts` (verified page patient).
- C8 Models on the i3: Qwen3-4B intent 81 %, output-kind 81 % on 63 blind turns, but subject invented on 34; median 30 s/turn; RAM not yet measured (probe bug). Qwen3.5-2B unusable on the bundled llama runtime (degenerate output). Classifier+slots before today's changes: intent ≈73 %, output ≈68 %, plan agreement 37 %.

**Hypotheses (must be confirmed by Phase 1 traces)**
- H1 Stage shares in `DIAGNOSIS.md §1` (assigned from answer shape, not traces).
- H2 « unsigned » count gap (8 162 truth vs 8 332 read) is a definition mismatch.
- H3 Most « croise » failures are capability absence, not understanding.
- H4 Name/drug linking after ASR recovers more than ASR biasing.

## 2. Architecture decision
Compared: (a) classifier + TS slots (fast, safe, ceiling = fixed labels); (b) LLM planner (better recall, invents subjects/filters, 30 s/turn, RAM-heavy on 8 GB); (c) **typed Semantic Request + capability registry + deterministic resolvers, with the classifier and capability-card retrieval as candidate generators and an LLM only as an optional arbiter**. Choose **(c)**: correctness comes from the registry and resolvers (what can be answered, exactly how), understanding breadth from meaning-level candidates plus typed extractors, and the model never decides patients, filters or facts.

```
speech → [ASR + entity recovery] → text
text + context → [clause split] → [candidates: classifier ∪ capability-card retrieval ∪ follow-up delta]
  → [typed extractors: time grammar, entity linker, status/filter/output linkers] → Semantic Request
  → [validator + capability resolver] → supported | unsupported(+nearest) | ambiguous(→ question)
  → [executor = existing gate/v1 reader] → verified result → [grounded phrasing + figure check] → answer
  → [memory: request, result summary, focus vs page patient, topic, evidence]
```
Semantic Request (new, `src/shared/alexa/v2/semantic-request.ts`): `{domain, operation (read|count|sum|exists|first|last|next|previous|compare|group|navigate|act|book), subject (page|focus|named|list|listItem|none), entities[], filters[], time {from,to,axis,open}, aggregation, output, contextRefs, confidence}`. The existing `Plan` stays as the executor input; an adapter converts Semantic Request → Plan, so nothing working is rewritten.

## 3. Phases (in order; each ends with its gate)

### P0 — Plan into docs (no code)
Write this roadmap into `docs/alexa/v2/PLAN.md` / `PROGRESS.md`; record decisions D1–D3 as pending.

### P1 — Stage trace and verified diagnosis (first, because everything else is measured with it)
- Problem: failures are attributed by answer shape (C6, H1).
- Solution: v2 emits, only when `ALEXA_TRACE=1` (harness), one `trace` SSE event: clauses, candidates (label, p, alt), Semantic Request/Plan, validator verdict, resolver outcome, capability id, gate name, gate spec (IDs only, no names), total/rows, lead. `run.mjs` stores it; `score.mjs` adds `stage` by comparing to a per-family **intended** record (domain, operation, output, time window, filters) written once for the **dev** set (`tests/eval/alexa-v2-555/familles.dev.json` sidecar `intentions.dev.json`; sealed untouched).
- Files: `v2/engine.ts`, `scripts/alexa-v2/eval/run.mjs`, `score.mjs`, `turn-trace.ts` (reuse `noteTurnCode`).
- Accept: 100 % of dev turns traced; a stage table replaces DIAGNOSIS §1 with H1 confirmed or corrected; trace never leaves the harness (unit test: no trace event without the flag; no name in trace).
- Rollback: flag off.

### P2 — Capability registry, resolver and honest « cannot do »
- Problem: unsupported requests reach the nearest read and return unrelated data (C2, dev `vide` / `croise` / « mariées » → debtor list).
- Solution: `src/server/alexa/v2/capabilities.ts` — one entry per verified read (reuse `shared/alexa/capabilities.ts`, v1 renderers, v2 `execute.ts` functions): domain, operations, subjects, supported filter fields, date axis and window limits, output kinds, executor function, French description, and an explicit unsupported list (C2). Resolver maps Semantic Request → capability or returns `unsupported{reason, nearest}` / `ambiguous{options}`. `validate.ts` (exists) runs first.
- Business semantics fixed here: finance count/sum axis per state; « non payé » asks pending-payment vs unpriced-consultation; next/previous appointment build forward/backward windows; « à ce jour » = open range; agenda > 366 d split or asked; H2 investigated against the truth SQL before any change.
- Accept: per-capability unit tests (fake gate) + clone-DB checks against the dev truth SQL; dev `vide`/`hors_perimetre` invented values = 0; unsupported answers name what is possible.
- Rollback: registry is additive; old `executePlan` path kept behind it.

### P3 — Time grammar
- Problem: C1.
- Solution: replace phrase list in `v2/period.ts` by a small structured parser: anchor (aujourd'hui, date, weekday, month, year), offset (dernier/prochain/d'avant/précédent/il y a N/dans N), unit, boundary (début/fin/milieu), direction (depuis, jusqu'à, avant, après, à ce jour, depuis le début), Sunday-start weeks, Africa/Algiers bounds. Unknown time words → ask; never partial.
- Accept: table test ≥ 150 phrases (probe list + Algerian usages); no phrase resolves to a window that drops a word; existing slots tests green.

### P4 — Entity recovery (names, drugs, diagnoses; text and speech)
- Problem: C5, « les Chergui », ASR-garbled names.
- Solution: v2 `resolve.ts` calls v1 `patient-resolver.ts resolvePatient` (exact → archived → phonetic) for every named subject, incl. bare surnames and plural « les X »; drug linker = `search_medications` + `medications.ts` + phonetic key; diagnosis lexicon from the existing diagnoses catalogue for **linking and answering « je ne peux pas filtrer par diagnostic »** until D1. ASR: pass today's and recent patient names + catalogue drug names as the Whisper `initial_prompt` per session (local), and run the same linker on the transcript; Parakeet integration (T6.5) only if the synthetic corpus shows names-right ≥ Whisper after linking.
- Accept: synthetic corpus (360 clips, `.eval-out/voix`) names-right and drugs-right after linking reported before/after; v2 never picks a patient silently (ambiguous → choice list, existing).

### P5 — Meaning-level understanding (candidates + typed extractors)
- Problem: fixed labels, word lists (DIAGNOSIS §5.1–5.2).
- Solution: (1) capability-card retrieval: e5 vectors of each capability's French description + compositionally generated paraphrases (templates × slot values, never campaign or blind text) → top-3 candidates, merged with the classifier's top-3 and the follow-up delta; (2) value linkers by embedding similarity to enum descriptions for status, output kind and filter fields, keeping today's word lists as fallbacks; (3) Algerian-French / Darija normalisation table as data (`chhal`, `wach`, `ghadwa`, `lbareh`, `dyal`, `rdv`…); (4) ambiguity = small margin or extractor conflict → `pending` question (exists); (5) optional arbiter: local LLM fills the Semantic Request only when candidates disagree, validated — off by default (D2).
- Accept (blind, never tuned): plan agreement by meaning reported for known / new paraphrase / blind / combination / follow-up groups; intent ≥ 85 %, output kind ≥ 85 % on blind; subject invented = 0.

### P6 — Conversation memory
- Problem: context = last plan only.
- Solution: extend `v2/memory.ts` (8 h same-day, migration 238 storage unchanged): `lastRequest`, `lastResult {capability, ids, total, period}`, `topicStack`, `bookTopic + evidenceIds`, corrections (« non, je voulais dire … » replaces the corrected slot), explicit subject switch; page patient vs focus patient stay separate (`resolve.ts` rules kept). « lesquels ? » after a count reuses the same request as a list.
- Accept: dev follow-up turns ≥ 75 % (T4.12 criterion); blind follow-up group reported; no turn reads a patient other than page/focus/named.

### P7 — Medical RAG (retrieval only; no re-chunk, no re-index — owner)
- Problems: C3, C4.
- Solution: (1) follow-ups use `bookTopic` + previous evidence to compose a fresh query (topic + new aspect), not the bare follow-up; (2) page accuracy without re-index: inside each retrieved parent chunk, locate the best-matching sentences (lexical overlap + e5 on ≤ 20 sentences) and cite the page marker nearest those sentences (`knowledge/pages.ts` markers); (3) use the planner/term table (`terminologie-bilingue.ts`) for FR→EN queries in v2 (`terms_en` filled deterministically); (4) multi-book diversity kept (`knowledge-adapter.ts:629-648`); (5) answers stay original passages + book + page; no generated medical text; knowledge memory never written to the corpus.
- Accept: dev book turns: expected page cited ≥ 60 % (baseline 45.5 %); cited passage exists and matches 100 %; follow-up book turns ≥ 50 % (baseline 35 %).

### P8 — Natural grounded answers
- Extend `v2/phrase.ts` (figure check exists) to every capability: period words, patient name from the gate row, short lead + details, varied but stable wording; yes/no, single item, totals, comparisons; unsupported/ambiguous phrasing. No model phrasing by default.
- Accept: score.mjs naturalness check green; invented values 0.

### P9 — Evaluation gate (T4.11 → T4.12) and production readiness
- Up to 6 dev iterations driven by P1 stage tables (fix the stage, never a sentence); blind check after each (report only).
- Gate (unchanged, T4.12): dev ≥ max(80 %, v1 + 15), wrong-patient 0, invented 0, follow-ups ≥ 75 %; then **one** sealed run.
- Production readiness: all of the above, typecheck + unit suite green, `pnpm build:desktop` + verifier green, fresh-install guide for the doctor PC, `ALEXA_ENGINE` default flipped **only** with owner approval after the gate.

## 4. Owner decisions (genuine)
- D1 New migration (next number, `search_patients` v-next) adding diagnosis / medication / last-visit filters and visit-frequency grouping — needed for « croise » questions; without it Alexa says it cannot.
- D2 Ship a local LLM arbiter (Qwen3-4B, 2.5 GB, ~30 s/turn on the i3) as optional « deep mode », after RAM is measured on the 8 GB PC — or no model in the understanding path.
- D3 Confirm re-chunking stays cancelled (page accuracy ceiling accepted) — P7 works without it.

## 5. Verification (per phase and final)
`pnpm exec tsc --noEmit -p .`; `pnpm vitest run alexa-v2`; `MINDCARE_BLIND=1 pnpm vitest run alexa-v2-blind`; dev exam with traces:
`node --env-file=.env scripts/alexa-v2/eval/run.mjs --set dev --engine v2 --label <x> --dist .eval-out/dist-v3/resources` (prepared copy) then `score.mjs --set dev --label <x>` → stage table, wrong-patient, invented, follow-ups, book page accuracy; synthetic voice corpus for P4. Security: preflight skill before every commit touching gates/memory; no write path changes.
