# Model benchmark plan (no model is replaced or added)

## 1. Inventory (found on this PC, 2026-12-03)

| Use | Model | File / location | Pin |
|---|---|---|---|
| LLM v1 | MiniCPM-V 4.7 1B Q4_K_M | `resources/alexa/local-model` | `local-model.ts` (sha 588c6c94…) |
| LLM v2 | Qwen3-4B Q4_K_M, 2.38 GB | `E:\MindCare\scratch-models` | sha 7485fe6f… (selected when `ALEXA_ENGINE=v2`; test `alexa-v2-model-pin`); **not packaged** |
| unused | Qwen3.5-2B (lmstudio) 1.21 GB | scratch-models | none |
| unused | Qwen3-0.6B, Qwen3-1.7B, granite-4.0-1B, LFM2.5-1.2B | `E:\MindCare\modeles-candidats` | none (LFM licence has a revenue limit) |
| runtime | llama.cpp b11429, CPU | packaged | runtime manifest hash |
| ASR | faster-whisper small int8; faster-whisper 1.2.1, ctranslate2 4.8.4 | `resources/voix/assets` | `server/voice/modeles.ts` |
| TTS | Piper fr_FR-siwis-medium (to wire); Kokoro fp16 (to retire) | modeles-candidats | archive sha in `../v2/downloads.md` |
| wake | Vosk fr-small | voice assets | pinned |
| vectors | multilingual-e5-base | `%LOCALAPPDATA%\MindCare\modeles\e5-base` | frozen recipe |
| rerank | mmarco-mMiniLMv2-L12-H384 (an int8 copy also on disk) | `...\mmarco-rerank` | `knowledge/recette-rerank-secondaire.json` |

There is no "Qwen3.5 1.7B" on this PC; the files are Qwen3-1.7B and Qwen3.5-2B.

## 2. Known measures (H)

Blind intent: Qwen3-4B 51/63, Qwen3.5-2B 19/63, classifier ≈ 73 %. Planner latency on the i3: 30 s median (4B).
ASR on synthetic clips: WER 31.2 %, names 32.5 %, drugs 18.3 %, 11.7 s. TTS first sound: Kokoro 9.9 s, Piper 1.7 s.

## 3. Method

Identical inputs and expected outputs for every candidate; own wordings, never campaign or hold-out text; cold and
warm timed apart; peak working set recorded; both PCs where possible; results stored with model hash and config hash.

## 4. Benchmarks

| WP | Subject | Acceptance |
|---|---|---|
| F1–F4 | Whisper invocation (beam, noise suppression, word probability, hotwords, multi-prompt) | TRANSCRIPTION_INTELLIGENCE §5 |
| D5 | LLM arbiter on disagreement cases (4B; smaller files only as challengers for a narrow role such as parsing a clarification answer) | accuracy above the no-arbiter path with zero invented subject |
| E3 | mmarco input shapes | RAG_QUALITY_ARCHITECTURE §5 |
| G1–G2 | Piper, 100 sentences | 0 unmapped phonemes; round-trip WER reported; owner listening optional |
| H1 | memory and CPU, 10 profiles | RESOURCE_SCHEDULER §1 |

## 5. Licences to confirm (owner)

SIWIS attribution; lessac base of the Piper voice; espeak-ng and phonemizer GPL-3 (already shipped); book texts in the
reference snapshot (`STATE.md` debt).
