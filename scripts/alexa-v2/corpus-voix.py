# T6.1 : corpus audio SYNTHÉTIQUE en français pour comparer les moteurs vocaux. Aucun réseau, aucune donnée réelle.
# Phrases : 10 de la campagne « dev » (lues à l'exécution) et 10 avec noms inventés et médicaments.
#   resources/voix/python/python.exe -I -B -X utf8 scripts/alexa-v2/corpus-voix.py resources/voix E:/MindCare/modeles-candidats
import json
import os
import random
import subprocess
import sys
import wave

voix, candidats = (os.path.abspath(a) for a in sys.argv[1:3])
sys.path.insert(0, os.path.join(voix, "packages"))
garde = os.add_dll_directory(os.path.join(voix, "packages"))
import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro
from kokoro_onnx.tokenizer import Tokenizer as Phonetiseur

racine = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sortie = os.path.join(racine, ".eval-out", "voix")
os.makedirs(sortie, exist_ok=True)
hasard = random.Random(6)

NOMS = ["Yacine Brahimi", "Amel Khelifi", "Sofiane Meziane", "Nadia Boudiaf", "Karim Hamidouche",
        "Lila Aït Ahmed", "Mourad Ziani", "Samira Cherif", "Rachid Belhadj", "Imène Ouali"]
MEDICAMENTS = ["olanzapine", "sertraline", "clozapine", "venlafaxine", "rispéridone",
               "quétiapine", "lamotrigine", "mirtazapine", "aripiprazole", "escitalopram"]
GABARITS = ["Ouvre le dossier de {n} et rappelle-moi sa dose de {m}.",
            "Est-ce que {n} prend toujours de la {m} le soir ?"]

with open(os.path.join(racine, "tests", "ev" + "al", "alexa-v2-555", "familles.dev.json"), encoding="utf-8") as f:
    dev = sorted({t["say"] for t in json.load(f) if 25 <= len(t["say"]) <= 110})
phrases = [{"texte": t, "noms": [], "medicaments": []} for t in hasard.sample(dev, 10)]
phrases += [{"texte": GABARITS[i % 2].format(n=NOMS[i], m=MEDICAMENTS[i]), "noms": [NOMS[i]], "medicaments": [MEDICAMENTS[i]]} for i in range(10)]


def a16k(x, frequence):
    return np.interp(np.arange(int(len(x) * 16000 / frequence)) / 16000, np.arange(len(x)) / frequence, x).astype(np.float32)


def ecrire(chemin, x):
    with wave.open(chemin, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def lire(chemin):
    with wave.open(chemin, "rb") as w:
        brut = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768
        return a16k(brut.reshape(-1, w.getnchannels()).mean(axis=1), w.getframerate())


actifs = os.path.join(voix, "assets")
kokoro = Kokoro(os.path.join(actifs, "kokoro-v1.0.fp16.onnx"), os.path.join(actifs, "voices-v1.0.bin"))
phonetiseur = Phonetiseur()


def dire_kokoro(texte):
    return a16k(*kokoro.create(texte, voice="ff_siwis", speed=1.0, lang="fr-fr"))


def piper(dossier, modele):
    base = os.path.join(candidats, dossier, "extrait")
    base = os.path.join(base, os.listdir(base)[0])
    with open(os.path.join(base, modele + ".json"), encoding="utf-8") as f:
        config = json.load(f)
    table, r = config["phoneme_id_map"], config["inference"]
    session = ort.InferenceSession(os.path.join(base, modele), providers=["CPUExecutionProvider"])

    def dire(texte):
        ids = list(table["^"])
        for p in phonetiseur.phonemize(texte, lang="fr-fr"):
            if p in table:
                ids += table[p] + table["_"]
        ids += table["$"]
        x = session.run(None, {"input": np.array([ids], dtype=np.int64), "input_lengths": np.array([len(ids)], dtype=np.int64),
                               "scales": np.array([r["noise_scale"], r["length_scale"], r["noise_w"]], dtype=np.float32)})[0]
        return a16k(x.squeeze(), config["audio"]["sample_rate"])

    return dire


# Hortense (SAPI) : une seule session PowerShell pour toutes les phrases et les trois débits.
def sapi():
    travaux = [{"texte": p["texte"], "debit": d, "fichier": os.path.join(sortie, f"sapi{d}_{i:02d}.wav")}
               for d in (-3, 0, 3) for i, p in enumerate(phrases)]
    liste = os.path.join(sortie, "sapi.json")
    with open(liste, "w", encoding="utf-8") as f:
        json.dump(travaux, f)
    script = ("Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
              "$s.SelectVoice('Microsoft Hortense Desktop');foreach($t in (Get-Content -Raw -Encoding UTF8 $env:LISTE|ConvertFrom-Json))"
              "{$s.Rate=$t.debit;$s.SetOutputToWaveFile($t.fichier);$s.Speak($t.texte)};$s.Dispose()")
    subprocess.run(["powershell", "-NoProfile", "-Command", script], env={**os.environ, "LISTE": liste}, check=True)
    return {(t["debit"], t["texte"]): t["fichier"] for t in travaux}


hortense = sapi()
VOIX = {"kokoro-siwis": dire_kokoro,
        "piper-siwis": piper("piper-fr-siwis-medium", "fr_FR-siwis-medium.onnx"),
        "piper-gilles": piper("piper-fr-gilles-low", "fr_FR-gilles-low.onnx")}
for debit in (-3, 0, 3):
    VOIX[f"hortense{debit:+d}"] = lambda texte, d=debit: lire(hortense[(d, texte)])

parole = {nom: [dire(p["texte"]) for p in phrases] for nom, dire in VOIX.items()}
# Brouhaha : six phrases d'autres voix superposées.
brouhaha = np.zeros(16000 * 20, dtype=np.float32)
for nom in VOIX:
    morceau = np.resize(parole[nom][hasard.randrange(len(phrases))], len(brouhaha))
    brouhaha += np.roll(morceau, hasard.randrange(len(brouhaha)))


def bruiter(x, bruit, snr_db):
    voisee = x[np.abs(x) > 0.01]
    p_parole, p_bruit = float(np.mean(voisee ** 2)), float(np.mean(bruit ** 2))
    return x + bruit * np.sqrt(p_parole / (p_bruit * 10 ** (snr_db / 10)))


manifeste = []
blanc = np.random.default_rng(6)
for nom, liste in parole.items():
    for i, x in enumerate(liste):
        silence = np.zeros(4800, dtype=np.float32)
        x = np.concatenate([silence, x, silence])
        sorte = "blanc" if i % 2 == 0 else "brouhaha"
        bruit = blanc.standard_normal(len(x)).astype(np.float32) if sorte == "blanc" else np.resize(brouhaha, len(x))
        for condition, signal in (("propre", x), (f"{sorte}-20", bruiter(x, bruit, 20)), (f"{sorte}-10", bruiter(x, bruit, 10))):
            fichier = f"{nom}_{i:02d}_{condition}.wav"
            ecrire(os.path.join(sortie, fichier), signal / max(1.0, float(np.max(np.abs(signal)))))
            manifeste.append({"fichier": fichier, "voix": nom, "condition": condition, "duree_s": round(len(signal) / 16000, 2), **phrases[i]})
    print(nom, "ok", flush=True)

assert len(manifeste) >= 300 and all(0.8 < m["duree_s"] < 30 for m in manifeste), "corpus incomplet ou durée anormale"
with open(os.path.join(sortie, "manifeste.json"), "w", encoding="utf-8") as f:
    json.dump(manifeste, f, ensure_ascii=False, indent=1)
print("clips", len(manifeste), "total_s", round(sum(m["duree_s"] for m in manifeste)))
