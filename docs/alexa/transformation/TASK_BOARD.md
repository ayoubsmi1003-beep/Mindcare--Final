# Alexa — task board

Status: `ready` · `doing` · `done` (tests passed, hash recorded) · `waiting` (dependency) · `waiting: owner` · `no-go` (experiment failed).
A package becomes `ready` when everything it depends on is `done`. Write your files in « Holder » when you start.
Specs: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## First packages
1. **A0** environment truth — done.
2. Then in parallel: **A1** (provider id), **A2** (scorer), **H1** (measurements).
3. Then: A3 → A4 → B2.

| ID | Status | Objective | Depends on | Holder (session, files) | Commit |
|---|---|---|---|---|---|
| A0 | done | Record the true environment; fix wrong figures | — | this session | 57ca412a |
| A1 | done | Name the local provider after the real role, not MiniCPM | A0 | this session | 1bc5d1e6 |
| A2 | done | Denominators fixed by the dataset | A0 | this session | 030e416f |
| A3 | doing: acceptance run pending | Harness runs on `mindcare` and records the gate spec | A2 | code committed; see WORK_STATE | 1cde06ac |
| A4 | done | Gold plan for every scored dev turn | A2 | this session | a59aa7f8 |
| A5 | waiting | Replay one turn; run substitution experiments | A3, A4 | — | — |
| H1 | doing: eval-run profile measured, ONNX audit done (no duplicate); voice profiles and clinic PC open | ◆ Measure memory and CPU; audit duplicate ONNX sessions | A0 | RESOURCE_SCHEDULER §1 | 222aaaba |
| H2 | done: migrations 245-246 (fencing after review), checkpoint 53/53 | Migration 240: turn jobs, events, gates, claim v-next | A0 | checkpoint-alexa-durable-turns.sql | 15b467a0 |
| H3 | done for v2: queue, lease, heartbeat, event log, finish, memory write retried; chaos 4/4 | Ordered runner, lease, heartbeat, events, cancel, re-attach | H2 | chaos-tours.mjs | c07aa4fe |
| H4 | done: re-attach route + client resume from the log | Client re-attaches and never speaks a cancelled turn | H3 | alexa-turn-resume test | 82451ed5 |
| H5 | waiting | Scheduler lanes, one LLM slot, thread policy, RAM guard | H1 | — | — |
| H6 | doing: codes-only stage log + diagnostic script; voice stages not yet | Stage telemetry and diagnostic report | H3 | alexa-v2-stage-log test | 8165ae51 |
| B1a | done | Date ranges and limits read whole, or asked | A4 | this session | d7ad7df5 |
| B1b | ready | Structured TimeSpec; phrase table ≥ 150 | B1a | — | — |
| B2a | done | Registry of what each v2 read really does | A4 | this session | f8d927d7 |
| B2b | done | Unsupported instead of nearest read (Outcome type moved to B4) | B2a | this session | 1f7c64eb |
| B2c | doing: list reads proven, the rest open | Oracle proof per capability on mindcare; matrix statuses | B2b | see matrix | d958ddbf |
| B3a | doing: dev rerun pending | Appointments: next, previous, status, windows | B2, B1 | code committed | 6cd923ae |
| B3b | doing: acceptance run pending | Note content and sections | B2 | code committed; see WORK_STATE | ecaaf097 |
| B3c1 | done | Administrative fields read deterministically; long name pages read in ≤20 | B2 | this session | b79962a6 |
| B3c2 | doing: acceptance run pending | Reverse phone lookup over the audited matcher | B2, B3c1 | code committed; see WORK_STATE | 7a35c0ff |
| B3d | doing: acceptance run pending | Documents versus prescriptions | B2 | code committed | f5fc3bcc |
| B3e | doing: acceptance run pending | Finance axes and one charge rule | B2, B1 | code committed | e4ab49d9 |
| B3f | done | Settle the « unsigned » definition | B2 | this session | d958ddbf |
| B4a | done | Say the counted period; explain what was understood | B2 | this session | 640955f9 |
| B4b | ready | Outcome type, answer verifier, spoken/screen planner | B4a | — | — |
| C1 | done (migration 244, not 241: 243 was applied) | Audited name lexicon gate | A0 | checkpoint OK both DBs; security review OK | fe87e9b1 |
| C2 | doing: scorer done and wired where the search finds nobody (always confirmed); context tie not wired | Multi-key index, identity vs context scores | C1 | tests/unit/alexa-name-index | 7526020f |
| C3 | done: τ 0.90, μ 0.08, 0 wrong on 1 854 + 300 | ◆ Calibrate thresholds on the written-name suite | C2 | src/server/alexa/name-thresholds.json | 7526020f |
| C4 | waiting: owner | Medication lexicon, mention parser, five operations | A0 | — | — |
| C5 | waiting | Confusion-pair suite and ask policy | C4 | — | — |
| D1 | doing: referents, « non l'autre », name for « de quel patient ? », page follow-ups done; full act table open | Dialogue acts, referents, slot operations | B1, B2 | WORK_STATE | e932031f |
| D2 | doing: referent invariants only | State model and property tests | D1 | this session | 28ff7fd0 |
| D3 | doing: short commands incl. stop / reset done; one-slot repair open | One-slot repair and short commands | D1 | engine tests | 2758fe0a |
| D4 | done | Clause split and multi-intent | B2 | this session | 5140cd4d |
| D5 | doing: coverage arbiter in (sure 70 % → 82 % precise on gold dev); model arbiter open | Recalibrate router; capability cards; arbiter on disagreement | B2 | routeur.calib.ts | 49ff3dad |
| E1 | done | ◆ Chunk lengths and retrieval baseline | A3 | this session | see log |
| E2 | doing: query terms done (51a44190); windows, window page, tables open | Query normaliser, evidence windows, window page, tables | E1 | — | — |
| E3 | done: head arm re-measured, hurts on all three sets; window arms not built | ◆ mmarco four-arm experiment | E2 | WORK_STATE | 9c2b58c6 |
| E4 | doing: « sur quelle page ? » from memory done; insufficient-evidence open | Book follow-ups and insufficient evidence | E2, D1 | engine tests | 3f0100a6 |
| E5 | waiting | Enable mmarco (only if E3 says go) | E3 go | — | — |
| F1 | done (synthetic): beam 1 best clean; names heard 2-3/11, drugs 8/12 | ◆ Synthetic speech suites; beam; noise suppression | G1 | f1-voix-synthetique.py | a2f34c27 |
| F2 | waiting | ◆ Does word probability predict errors? | F1 | — | — |
| F3 | waiting | ◆ Hotword three-arm experiment | F1, C2 | — | — |
| F4 | waiting | ◆ Encode once, decode with several prompts; N-best | F1 | — | — |
| F5 | waiting | Two-pass transcription with SpeechEvidence | F2, F3, F4, C2, C4 | — | — |
| G1 | doing: adapter passes (siwis-medium 0 unmapped / 100, RTF 0.18); not wired into the worker | Piper adapter behind VOICE_TTS | A0 | piper-essai.py | 6fdf79c1 |
| G2 | doing: speech normaliser in the voice-out route; prosody and listening open | Speech normaliser, prosody, 100-sentence benchmark, notices | G1 | voice-texte-oral tests | 40f4b798 |
| G3 | waiting | State machine audit and per-stage voice trace | H6 | — | — |
| G4 | waiting | Barge-in, device recovery, wake false accept/reject | G3 | — | — |
| G5 | waiting | Endpointing measurement | F1 | — | — |
| G6 | waiting | Piper default; remove Kokoro from the package | G2 go | — | — |
| G7 | waiting | Remove the retired live-voice path | G3 | — | — |
| I1 | done: HC-1 blind 60 %; HC-2 blind 54 % (app 66 %, books 33 %); HC-3 after general work | HC-1 hold-out, sealed | B2 | verdicts-hc2-a.json | c4bc166c |
| I2 | doing: doctor set by hand … d11 182/12/6, d12 181/12/7 (016 fixed after) | Workflow scripts and component suites in the harness | B2, D2 | verdicts-d11-docteur.json | 34f38864 |
| I3 | doing: t1-full 45.3 %; t3-full 54.4 % (186/342); t4-guards merged 56.1 % (partial rerun); S1/S2 not met | Full dev rerun and taxonomy after each phase | end of each phase | this session | 45349919 |
| J1 | waiting | Gate run | all | — | — |
| J2 | waiting: owner | Optional owner listening session | G2 | — | — |
| J3 | waiting: owner | Flip the default engine (owner go only) | J1 passed + owner | — | — |
| J4 | waiting: owner | Retire v1 and its request shapes (owner go only) | J3 + owner | — | — |
| M1 | done | MedGemma 2 E4B-it Q4_K_M replaces Qwen3-4B in the v2 slot (all tasks, book judge included); two-tier French regression vs fresh Qwen baseline; packaged-default flip decided after results (ADR-057). **Verdict: Tier 1 PASS, packaged 8 GB BLOCKED (memory) → Qwen stays default; 16 GB NOT RUN.** See `MEDGEMMA2_REPORT.md` | T1 → T3 → T5 → T4 | this session (goal mode) | 166d5482, fad694ad, b8ca2d61, 518436d7, c0215a28 + this handoff |
