"""WP-G1 gate: Piper French through the dedicated phonemizer adapter.

  <voix>/python/python.exe -I scripts/alexa-v2/piper-essai.py <voix>/packages <model.onnx> <out dir>

Prints: unmapped phonemes over the sentence set (must be 0), load time, per-sentence synthesis time, real-time factor.
Writes ten WAV files to <out dir> for listening. Sentences are generated from answer templates (no patient data).
"""
import os, sys, time, wave
sys.stdout.reconfigure(encoding="utf-8")
from pathlib import Path

sys.path.insert(0, sys.argv[1])
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "resources" / "voix"))
import numpy as np
from piper_tts import PiperVoice

model, out = Path(sys.argv[2]), Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)

COUNTS = ["Vous avez 12 rendez-vous demain.", "Je compte 1558 patients.", "Il y a 3 consultations la semaine passée.", "Aucun rendez-vous n'est prévu aujourd'hui."]
DATES = ["La dernière consultation date du 22 avril 2026.", "Prochain rendez-vous : jeudi 7 janvier 2027 à 12 h 20.", "Le suivi a commencé le 31 octobre 2022.", "Rendez-vous lundi 30 novembre à 9 h 50, confirmé."]
DRUGS = ["Sertraline, 50 milligrammes, une prise par jour, depuis le 11 octobre.", "Olanzapine 10 milligrammes, deux prises par jour, en pause.",
         "Quétiapine à libération prolongée, 200 milligrammes le soir.", "Lorazépam, 1 milligramme, une prise par jour.", "Escitalopram 10 milligrammes, arrêté le 3 mars.",
         "Rispéridone, 2 milligrammes matin et soir.", "Lithium : surveiller la fonction rénale et thyroïdienne.", "Clozapine : arrêt si les neutrophiles chutent."]
NAMES = ["Voulez-vous dire Karima Khelifi ?", "Belkacem Ouarous a 68 ans.", "L'adresse enregistrée est 107 boulevard Krim Belkacem, Birkhadem, Alger.",
         "Pour Yacine Benyahia, le téléphone enregistré est 0 5 50 11 71 32.", "Mohamed Amir Guerrache, Nour El Houda Aït-Ferhat, Abdelkader Zerbouti."]
MONEY = ["Recettes du mois : 230 000 dinars.", "Impayés : 12 500 dinars sur 4 séances.", "Le panier moyen est de 3 500 dinars."]
BOOK = ["Les critères diagnostiques d'un épisode dépressif caractérisé.", "La prévalence sur douze mois est de 0,3 pour cent.",
        "Durée d'un essai adéquat : huit semaines.", "Hyperprolactinémie : options de traitement.", "Ces passages viennent de : DSM-5, page 158."]
DIALOGUE = ["De quel patient parlez-vous ?", "D'accord, on repart de zéro.", "Il y en a d'autres : dites « la suite ».", "Je cherche : sans numéro de téléphone.",
            "Le moment de la prise, matin ou soir, n'est pas consigné.", "Aucun changement de dose n'est consigné dans son dossier."]
BASE = COUNTS + DATES + DRUGS + NAMES + MONEY + BOOK + DIALOGUE
sentences = BASE + [f"{a} {b}" for a, b in zip(BASE, reversed(BASE))]
sentences = (sentences + [f"{s} {t}" for s, t in zip(BASE, BASE[1:])])[:100]

start = time.perf_counter()
class KokoroVoice:
    """Baseline arm: the voice shipped today, through its own tokenizer."""
    def __init__(self, assets):
        from kokoro_onnx import Kokoro
        self.k, self.unmapped, self.rate = Kokoro(str(assets / "kokoro-v1.0.fp16.onnx"), str(assets / "voices-v1.0.bin")), {}, 24000
    def phonemes(self, text): return ""
    def synth(self, text):
        samples, rate = self.k.create(text, voice="ff_siwis", speed=1.0, lang="fr-fr"); self.rate = rate
        return samples, rate
voice = KokoroVoice(model) if model.is_dir() else PiperVoice(model, threads=2)
load = time.perf_counter() - start
voice.synth("Bonjour.")
times, audio_s = [], 0.0
for i, s in enumerate(sentences):
    t0 = time.perf_counter()
    samples, rate = voice.synth(s)
    times.append(time.perf_counter() - t0)
    audio_s += len(samples) / rate
    if i < 10:
        pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
        with wave.open(str(out / f"piper-{i:02d}.wav"), "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm)
times.sort()
print({"sentences": len(sentences), "unmapped": voice.unmapped, "load_s": round(load, 2), "median_s": round(times[len(times) // 2], 3),
       "p90_s": round(times[int(len(times) * 0.9)], 3), "rtf": round(sum(times) / audio_s, 3), "sample_rate": voice.rate})
print("phonemes example:", voice.phonemes(sentences[5]))

# Round trip (plan G1): the same sentences, heard back by the app's own faster-whisper small, word error rate per sentence.
if len(sys.argv) > 4:
    import re, unicodedata
    from faster_whisper import WhisperModel
    whisper = WhisperModel(sys.argv[4], device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
    norm = lambda s: re.sub(r"[^a-z0-9 ]+", " ", unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode()).split()
    def wer(ref, hyp):
        d = list(range(len(hyp) + 1))
        for i in range(1, len(ref) + 1):
            prev, d[0] = d[0], i
            for j in range(1, len(hyp) + 1):
                cur = min(d[j] + 1, d[j - 1] + 1, prev + (ref[i - 1] != hyp[j - 1])); prev, d[j] = d[j], cur
        return d[len(hyp)] / max(1, len(ref))
    errors = []
    for s in sentences[:40]:
        samples, rate = voice.synth(s)
        x = np.interp(np.arange(0, len(samples), rate / 16000), np.arange(len(samples)), samples).astype(np.float32)
        heard = " ".join(seg.text for seg in whisper.transcribe(x, language="fr", beam_size=1, vad_filter=False)[0])
        errors.append((wer(norm(s), norm(heard)), s, heard))
    errors.sort(reverse=True)
    print({"round_trip_sentences": len(errors), "mean_wer": round(sum(e[0] for e in errors) / len(errors), 3)})
    for e in errors[:6]:
        print(round(e[0], 2), "|", e[1], "|", e[2].strip())
