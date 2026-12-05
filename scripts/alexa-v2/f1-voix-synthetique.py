"""WP-F1 — synthetic speech suite: questions said by Piper (clean and with noise), heard back by the app's faster-whisper
small at beam 1 / 3 / 5. Measures word error rate, patient-name and drug recall, and transcription time.
Synthetic voices only: never presented as real-world performance. Audio stays in RAM.

  <voix>/python/python.exe -I scripts/alexa-v2/f1-voix-synthetique.py <voix>/packages <piper.onnx> <whisper dir> <questions.json> [n]
"""
import json, re, sys, time, unicodedata
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, sys.argv[1])
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "resources" / "voix"))
import numpy as np
from piper_tts import PiperVoice
from faster_whisper import WhisperModel

voice = PiperVoice(Path(sys.argv[2]), threads=2)
whisper = WhisperModel(sys.argv[3], device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
cases = [c for c in json.loads(Path(sys.argv[4]).read_text(encoding="utf-8")) if not c.get("conversation")]
n = int(sys.argv[5]) if len(sys.argv) > 5 else 60
cases = cases[:: max(1, len(cases) // n)][:n]

norm = lambda s: re.sub(r"[^a-z0-9 ]+", " ", unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode()).split()
DRUG = re.compile(r"\b\w*(?:ine|ide|am|ol|one|ate|pram|zine|done|pine|lithium)\b", re.I)


def wer(ref, hyp):
    d = list(range(len(hyp) + 1))
    for i in range(1, len(ref) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(hyp) + 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (ref[i - 1] != hyp[j - 1])); prev, d[j] = d[j], cur
    return d[len(hyp)] / max(1, len(ref))


def capitalised(text):
    # Patient names are the capitalised words that do not open the sentence.
    words = text.split()
    return [w.strip("?,.!:;") for i, w in enumerate(words) if i > 0 and w[:1].isupper() and len(w) > 2]


rng = np.random.default_rng(20261205)
audio = []
for c in cases:
    samples, rate = voice.synth(c["say"])
    x = np.interp(np.arange(0, len(samples), rate / 16000), np.arange(len(samples)), samples).astype(np.float32)
    noisy = x + rng.normal(0, 0.1 * float(np.sqrt(np.mean(x * x))) * 3.16, x.shape).astype(np.float32)  # about 10 dB SNR
    audio.append((c["say"], x, noisy))

for condition in ("propre", "bruit-10dB"):
    for beam in (1, 3, 5):
        errs, names, names_ok, drugs, drugs_ok, secs = [], 0, 0, 0, 0, 0.0
        for say, clean, noisy in audio:
            t0 = time.perf_counter()
            heard = " ".join(s.text for s in whisper.transcribe(clean if condition == "propre" else noisy, language="fr", beam_size=beam, vad_filter=False)[0])
            secs += time.perf_counter() - t0
            ref, hyp = norm(say), norm(heard)
            errs.append(wer(ref, hyp))
            joined = " ".join(hyp)
            for name in capitalised(say):
                names += 1; names_ok += " ".join(norm(name)) in joined
            for drug in DRUG.findall(say):
                if len(drug) > 4:
                    drugs += 1; drugs_ok += " ".join(norm(drug)) in joined
        print({"condition": condition, "beam": beam, "questions": len(audio), "mean_wer": round(sum(errs) / len(errs), 3),
               "names": f"{names_ok}/{names}", "drugs": f"{drugs_ok}/{drugs}", "s_per_question": round(secs / len(audio), 2)})
