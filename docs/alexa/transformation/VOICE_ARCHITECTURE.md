# Voice: state machine and Piper

Related: ADR-054. Speech-to-text: [TRANSCRIPTION_INTELLIGENCE.md](TRANSCRIPTION_INTELLIGENCE.md).

## 1. Today (S)

Microphone in the renderer (`services/micro-partage.ts`) · Vosk fr-small wake (`resources/voix/wake-voice-worker.py`) ·
state in `services/jarvis-reveil.ts`, `voix-mains-libres.ts` · energy endpointing (`endpointage-voix.ts`,
`shared/alexa/voice-loop.ts`) · 30 s conversation window · barge-in by level comparison and self-echo text check ·
discreet mode in consultation (`shared/alexa/parole.ts`) · Kokoro fp16 `ff_siwis` in `native-voice-worker.py`.
About 35 time constants across these files and `server/voice/{runtime,protocole,wake-runtime}.ts`, `proxy-cabinet.ts`.

## 2. State machine (one state at a time)

```
OFF → IDLE → LISTENING → SPEECH → TRANSCRIBING → THINKING(clientTurnId) → SPEAKING
SPEAKING → (barge-in) INTERRUPTED → LISTENING
SPEAKING → FOLLOW_UP_WINDOW (30 s; wake word per turn in consultation) → IDLE
any → RECOVERING (device or worker) → IDLE | ERROR (visible, retry)
```
G3 audits the existing code against it; each transition gets a trigger, a timeout class
([RELIABILITY_AND_RECOVERY.md](RELIABILITY_AND_RECOVERY.md) §5) and a test.

## 3. Piper (replaces Kokoro)

Voice `fr_FR-siwis-medium` (female, 22.05 kHz; `E:\MindCare\modeles-candidats\piper-fr-siwis-medium`).
First sound 1.7 s on the i3 (H) — **latency only; pronunciation was never checked**: the measurement used Kokoro's
tokenizer, which filters phonemes against Kokoro's vocabulary before Piper's map drops the rest
(`scripts/alexa-v2/mesure-voix-recherche.py:82-104`, `kokoro_onnx/tokenizer.py:77-89`).

**Adapter (G1)**, in the worker behind `VOICE_TTS=piper`, on the shipped onnxruntime: `phonemizer` espeak backend
`fr-fr`, punctuation preserved, stress on, no Kokoro filter; id layout (`^`, `_` padding, `$`) and scales from the
voice JSON; **unmapped-phoneme counter must be 0** on the 100-sentence set; model hash pinned.

**Speech normaliser (G2)**, TypeScript data tables: numbers, dates, times, dinars, doses and units, abbreviations,
acronyms, pronunciation overrides for drug names and hard patient names.
**Prosody:** `length_scale`, `noise_scale`, `noise_w`, inter-sentence silence, tuned on the set.
**Playback:** sentences ≤ 20 words, 10 ms fades, existing loudness normaliser and volume setting, `stop` flushes
within 100 ms, device change → RECOVERING.

**Licences (owner/legal):** dataset SIWIS CC-BY 4.0 (attribution); voice fine-tuned from the en_US lessac voice
(provenance to check); espeak-ng and phonemizer are GPL-3 and already ship for Kokoro. Notices:
`resources/voix/THIRD-PARTY-NOTICES.md`.

## 4. Response planner

| Answer | Spoken | Screen |
|---|---|---|
| count | number and scope | the list |
| single fact | one sentence | detail |
| list ≤ 5 | all | all |
| list > 5 | total, first 3, "le reste est à l'écran" | all |

Offer "plus de détails" only when something was omitted; never mechanically. In consultation: no names spoken,
sensitive values shown not spoken unless explicitly asked. **Nothing unverified is spoken.**

## 5. Benchmark (G2) — 100 French sentences

Names, drugs, dates, numbers, dinars, lists, questions, long answers. Measure real-time factor, first audio, CPU,
RAM, unmapped phonemes, Whisper-small round-trip WER, 500-sentence stability, and an optional owner listening
session on 20 (no recording kept).

## 6. Open items

Where the 117 s spoken-path time goes (G3). Wake false accept / false reject (G4). `services/alexa-live.ts` still
calls the retired `jarvis-live` route (G7).
