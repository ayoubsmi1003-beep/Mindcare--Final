# Candidate models: speed on the development PC (T0.10, 2026-11-30)

i3-4150 (2 cores / 4 threads), 8 GB, CPU only. One run each, synthetic French audio and text. **Not the doctor's PC.**
Files, checksums and licences: `../downloads.md` (all under `E:\MindCare\modeles-candidats`, outside the repository).

## Language models (`node scripts/alexa-v2/mesure-llm.mjs`, llama.cpp b11429, JSON constrained)

| Model | Load | Fixed instructions, not cached (~1750 tokens) | **Plan with instructions cached** (new part 150–270 tokens + ~40–65 written) |
|---|---|---|---|
| MiniCPM-V 4.7 1B (current) | 2.6–4.0 s | 32–33 s | **10.0–10.5 s** |
| Qwen3 0.6B | 2.1–2.8 s | 32–35 s | **10.6–11.9 s** |
| LFM2.5 1.2B | 1.7–3.8 s | 48–53 s | **12.6–13.2 s** |
| Qwen3 1.7B | 3.0–4.8 s | 72–78 s | **22.3–26.2 s** |
| Granite 4.0 1B | 2.6–6.8 s | 78–89 s | **26.8–30.7 s** |

Ranges are 2 and 4 threads; 4 threads barely help. All answers were valid JSON; correctness is judged in T4.3.
The cache works for all five: only the new part is read. The instructions must be processed once at start (30–90 s).

**Risk for T4.3.** Its speed rule (typical plan ≤ 6 s on this PC) is met by **no** candidate with a new part of this
size: reading it alone takes 5–13 s. A much shorter question-and-state (about 60 tokens) is needed, or the rule has
to be judged on the doctor's PC.

## Speech to text (2 threads)

| Engine | Load | 3.0 s clip | 5.5 s clip | Text |
|---|---|---|---|---|
| Whisper small int8 (current) | 3.2 s | 8.6 s | 8.6 s | long clip: two errors (« Quelles … compte ») |
| **Parakeet v3 int8** (sherpa-onnx) | 5.2 s | **1.1 s** | **1.8 s** | both exact |

Parakeet with 4 threads was slower (1.4 s and 2.2 s).

## Text to speech: time to first sound for a 15-word sentence (~4.8 s of audio)

| Voice | Load | First sound |
|---|---|---|
| Kokoro fp16 (current) | 5.0 s | 9.9 s |
| Kokoro fp32 | 3.0 s | 7.5 s |
| **Piper siwis** (medium, CC-BY 4.0) | 4.5 s | **1.7 s** |
| **Piper gilles** (low, CC0) | 8.3 s | **0.7 s** |
| Pocket TTS | not measured: needs PyTorch and a gated download (question open) |

Piper was run with `onnxruntime` and the phoneme step the application already ships for Kokoro: sherpa-onnx 2.x no
longer includes it. How natural the voices sound has **not** been judged.

## Book search (2 threads)

| Model | One question | One 512-token passage | Estimate to index 25,000 passages on this PC |
|---|---|---|---|
| e5-base | 0.14 s (128-token cut, current) | 2.0 s | about 14 h |
| BGE-M3 int8 | 0.27 s | 5.9 s | about 41 h |

Both answer a question well under the 0.5 s of T5.3's rule. Indexing is the cost: plan it over a night or more, or on a
faster machine.
