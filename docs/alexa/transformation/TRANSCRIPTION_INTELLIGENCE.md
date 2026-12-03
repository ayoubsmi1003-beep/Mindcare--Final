# Transcription intelligence (faster-whisper small stays)

Goal: understand the doctor despite an imperfect transcript, without ever putting a word in their mouth.
Related: [ENTITY_RESOLUTION.md](ENTITY_RESOLUTION.md), [MEDICATION_INTELLIGENCE.md](MEDICATION_INTELLIGENCE.md), ADR-050.

## 1. Today (S, `resources/voix/native-voice-worker.py:149-166`)

`beam_size=1`, `temperature=0`, `vad_filter=False`, `without_timestamps=True`, `condition_on_previous_text=False`,
fixed French `initial_prompt`, 2 threads. Rejects only if every segment has `no_speech_prob > 0.85`.
Measured on synthetic clips (H `../v2/measures/stt.md`): WER 31.2 %, name words 32.5 % right, drug words 18.3 %.

## 2. What the installed API really offers

| Item | Status |
|---|---|
| `hotwords`, `initial_prompt` | S: both are **previous-text prompt tokens** (`transcribe.py:1532-1570`), ≤ 223 tokens, hotwords ignored when `prefix` is set. Not a constrained vocabulary: Whisper can copy them into the output |
| `word_timestamps`, word `probability` | S: mean of the decoded tokens' alignment probabilities (`:1747`). **Uncalibrated**; costs an alignment pass |
| `clip_timestamps`, `vad_filter`, `beam_size`, temperature fallback | S: present |
| N-best | R: `ctranslate2` 4.8.4 `Whisper.generate(features, prompts, num_hypotheses, return_scores)`. **Not** exposed by `WhisperModel.transcribe`; reachable through `WhisperModel.model` with faster-whisper's feature extractor and tokenizer |

## 3. Four layers, never merged

1. **heard** — pass-1 transcript, acoustic only. Never overwritten.
2. **written** — normalised copy.
3. **meant** — resolved entity (with the rule that allowed it).
4. **allowed** — authorization of the operation (database decides).

`SpeechEvidence {heard, written, words?, spans[{from,to,heard,slot,hypotheses[],candidates[],decision}]}` travels in
the turn; the trace stores codes and ids only.

## 4. Pipeline

1. **Capture** — keep echo cancellation and gain control. Noise suppression on vs off is measured (F1).
2. **Quality codes** — RMS, clipping, speech/noise ratio. Poor audio → "je vous ai mal entendue", no guess.
3. **Endpointing** — unchanged (energy, 700 ms) until G5 measures misses. `vad_filter=True` to trim noise (measured).
4. **Pass 1** — `language="fr"`; beam chosen from 1/3/5 (smallest within 1 pt of the best on names and drugs);
   temperature fallback only when `compression_ratio > 2.4`; short generic domain prompt **without any name**.
5. **Slot tagger** (deterministic) — where a name, drug or dose is expected: "de/pour/chez + X", titles,
   "patient(e)", "prend/prescrit/sous", dose patterns.
6. **Uncertain span** — a slot word with no exact lexicon entry (primary trigger). Low word probability is added
   only if F2 shows AUROC ≥ 0.75 for name/drug errors.
7. **Pass 2** (≤ 2 spans per turn):
   - cut from the previous word's start to the next word's end, ±150 ms, clamped — keeps phonetic context and the
     name's onset and ending;
   - `encode` once; decode with ≤ 5 candidate prompts (the phonetic candidates of the span) plus one decode without
     prompt using `num_hypotheses=3`;
   - **accept** a candidate only if (a) it appears in a pass-2 output, (b) its phonetic distance to the pass-1 span
     is ≤ δ, (c) its score margin over the next candidate is ≥ m. Otherwise keep pass 1 and let resolution ask;
   - δ and m are calibrated (F4), then frozen.
8. **Normalise a copy** — spoken numbers to digits, fillers removed; keep self-correction markers
   ("non pardon", "enfin") for the dialogue act; proper nouns stay as heard.

No LLM anywhere in this layer. Language stays `fr`; Darija/Arabic handled later through data tables.

## 5. Experiments that gate the code (all ◆ in the plan)

| WP | Question | Arms | Metrics | Go if |
|---|---|---|---|---|
| F1 | beam, noise suppression | beam 1/3/5; NS on/off; clean/noisy | WER, name %, drug %, latency, CPU | best accuracy within i7 budget |
| F2 | is word probability useful? | with/without `word_timestamps` | AUROC on name/drug errors, added seconds | AUROC ≥ 0.75 |
| F3 | do hotwords help or invent? | none / context hotwords on whole utterance / candidate prompt on span only | name %, **wrong valid name substituted**, **false entity inserted**, WER, latency, RAM | gain **and** insertion ≤ the "none" arm |
| F4 | multi-prompt decode | encode-once K = 1,3,5; N-best | gain, seconds per span, RAM | gain justifies cost |

Hotwords are **off** until F3 passes. A patient on today's agenda is context, not proof they were named.

## 6. Test data

Synthetic speech only (the owner declined retained real recordings): Piper-voiced sentences with a labelled
**synthetic** roster and drug list, speed and noise variations. Every report says "synthetic". Real voices will do worse.

## 7. Failure behaviour

No usable audio → say so. Span unresolved → one short question with the candidates. No candidate → "je n'ai pas
reconnu le nom", show the screen search. Never substitute.
