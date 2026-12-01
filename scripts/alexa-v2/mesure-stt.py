# T6.2 : Whisper small (actuel, réglages de l'application) contre Parakeet v3 int8, sur le corpus de T6.1. Reprenable.
#   resources/voix/python/python.exe -I -B -X utf8 scripts/alexa-v2/mesure-stt.py resources/voix E:/MindCare/modeles-candidats [--note]
import ast
import json
import os
import re
import sys
import time
import unicodedata
import wave

voix, candidats = (os.path.abspath(a) for a in sys.argv[1:3])
sys.path.insert(0, os.path.join(candidats, "sherpa-onnx-py", "site"))
sys.path.insert(0, os.path.join(voix, "packages"))
garde = os.add_dll_directory(os.path.join(voix, "packages"))
os.environ["OMP_NUM_THREADS"] = "2"
import numpy as np

racine = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
corpus = os.path.join(racine, ".eval-out", "voix")
resultats = os.path.join(corpus, "stt.jsonl")
with open(os.path.join(corpus, "manifeste.json"), encoding="utf-8") as f:
    manifeste = json.load(f)


def mots(texte):
    plat = "".join(c for c in unicodedata.normalize("NFD", texte.lower()) if not unicodedata.combining(c))
    return re.findall(r"[a-z0-9]+", plat)


def erreurs(ref, hyp):
    ligne = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        diagonale, ligne[0] = ligne[0], i
        for j, h in enumerate(hyp, 1):
            diagonale, ligne[j] = ligne[j], min(ligne[j] + 1, ligne[j - 1] + 1, diagonale + (r != h))
    return ligne[-1]


assert erreurs(mots("Où est-il ?"), mots("ou est elle")) == 1


def noter():
    with open(resultats, encoding="utf-8") as f:
        lignes = [json.loads(x) for x in f if x.strip()]
    clips = {m["fichier"]: m for m in manifeste}
    # Only clips every engine transcribed are compared.
    communs = set.intersection(*({x["fichier"] for x in lignes if x["moteur"] == m} for m in {x["moteur"] for x in lignes}))
    lignes = [x for x in lignes if x["fichier"] in communs]

    def resume(choix):
        e = n = trouves = noms = med = meds = 0
        durees = []
        for x in choix:
            m = clips[x["fichier"]]
            ref, hyp = mots(m["texte"]), mots(x["texte"])
            e, n = e + erreurs(ref, hyp), n + len(ref)
            for mot in (w for nom in m["noms"] for w in mots(nom)):
                trouves, noms = trouves + (mot in hyp), noms + 1
            for mot in (w for nom in m["medicaments"] for w in mots(nom)):
                med, meds = med + (mot in hyp), meds + 1
            if m["duree_s"] <= 8:
                durees.append(x["s"])
        durees.sort()
        return (f"{len(choix)} | {100 * e / n:.1f} | {100 * trouves / max(noms, 1):.1f} | {100 * med / max(meds, 1):.1f} | "
                f"{durees[len(durees) // 2]:.1f} | {durees[int(0.95 * (len(durees) - 1))]:.1f}")

    print("moteur | condition | clips | WER % | noms % | médicaments % | p50 s | p95 s (clips <= 8 s)")
    for moteur in sorted({x["moteur"] for x in lignes}):
        du_moteur = [x for x in lignes if x["moteur"] == moteur]
        print(f"{moteur} | tout | {resume(du_moteur)}")
        for condition in ("propre", "-20", "-10"):
            print(f"{moteur} | {condition} | {resume([x for x in du_moteur if clips[x['fichier']]['condition'].endswith(condition)])}")


def whisper():
    from faster_whisper import WhisperModel

    with open(os.path.join(voix, "native-voice-worker.py"), encoding="utf-8") as f:
        consigne = next(ast.literal_eval(n.value) for n in ast.parse(f.read()).body
                        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "FR_PROMPT")
    moteur = WhisperModel(os.path.join(voix, "assets", "faster-whisper-small"), device="cpu", compute_type="int8", cpu_threads=2, num_workers=1, local_files_only=True)
    return lambda x: "".join(s.text for s in moteur.transcribe(x, language="fr", task="transcribe", beam_size=1, best_of=1, temperature=0.0,
                             condition_on_previous_text=False, vad_filter=False, without_timestamps=True, initial_prompt=consigne)[0]).strip()


def parakeet():
    import sherpa_onnx

    base = os.path.join(candidats, "parakeet-v3-int8", "extrait")
    base = os.path.join(base, os.listdir(base)[0])
    moteur = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=os.path.join(base, "encoder.int8.onnx"), decoder=os.path.join(base, "decoder.int8.onnx"),
        joiner=os.path.join(base, "joiner.int8.onnx"), tokens=os.path.join(base, "tokens.txt"), num_threads=2, model_type="nemo_transducer")

    def transcrire(x):
        flux = moteur.create_stream()
        flux.accept_waveform(16000, x)
        moteur.decode_stream(flux)
        return flux.result.text.strip()

    return transcrire


if "--note" not in sys.argv:
    faits = set()
    if os.path.exists(resultats):
        with open(resultats, encoding="utf-8") as f:
            faits = {(x["moteur"], x["fichier"]) for x in map(json.loads, filter(str.strip, f))}
    for nom, charger in (("parakeet-v3-int8", parakeet), ("whisper-small-int8", whisper)):
        restants = [m for m in manifeste if (nom, m["fichier"]) not in faits]
        if not restants:
            continue
        transcrire = charger()
        transcrire(np.zeros(16000, dtype=np.float32))
        with open(resultats, "a", encoding="utf-8") as f:
            for m in restants:
                with wave.open(os.path.join(corpus, m["fichier"]), "rb") as w:
                    x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768
                debut = time.perf_counter()
                texte = transcrire(x)
                f.write(json.dumps({"moteur": nom, "fichier": m["fichier"], "s": round(time.perf_counter() - debut, 2), "texte": texte}, ensure_ascii=False) + "\n")
                f.flush()
        print(nom, "terminé", flush=True)
noter()
