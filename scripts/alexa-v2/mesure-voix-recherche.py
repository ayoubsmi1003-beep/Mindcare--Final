# Vitesse des moteurs vocaux et de recherche candidats, avec le Python de l'application. Aucun réseau.
#   resources/voix/python/python.exe -I -B -X utf8 scripts/alexa-v2/mesure-voix-recherche.py <voix> <candidats> <e5> <sortie.json>
import json
import os
import sys
import time
import wave

voix, candidats, e5, sortie = (os.path.abspath(a) for a in sys.argv[1:5])  # Windows exige des chemins absolus
sys.path.insert(0, os.path.join(candidats, "sherpa-onnx-py", "site"))
sys.path.insert(0, os.path.join(voix, "packages"))
gardes = [os.add_dll_directory(os.path.join(voix, "packages"))]
os.environ["OMP_NUM_THREADS"] = "2"

import numpy as np

ACTIFS = os.path.join(voix, "assets")
# Reprenable : une mesure déjà réussie (fichier de sortie) n'est pas refaite.
resultats = {}
if os.path.exists(sortie):
    with open(sortie, encoding="utf-8") as f:
        resultats = json.load(f)


def chrono(fonction):
    debut = time.perf_counter()
    valeur = fonction()
    return valeur, time.perf_counter() - debut


def noter(nom, fonction):
    if nom in resultats and "echec" not in resultats[nom]:
        return
    try:
        resultats[nom] = fonction()
    except Exception as erreur:  # une mesure en échec n'arrête pas les autres
        resultats[nom] = {"echec": f"{type(erreur).__name__}: {str(erreur)[:160]}"}
    print(nom, json.dumps(resultats[nom], ensure_ascii=False), flush=True)
    with open(sortie, "w", encoding="utf-8") as f:
        json.dump(resultats, f, ensure_ascii=False, indent=1)


def ecrire(chemin, echantillons, frequence):
    with wave.open(chemin, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(frequence)
        w.writeframes((np.clip(echantillons, -1, 1) * 32767).astype("<i2").tobytes())


def a16k(echantillons, frequence):
    n = int(len(echantillons) * 16000 / frequence)
    return np.interp(np.arange(n) / 16000, np.arange(len(echantillons)) / frequence, echantillons).astype(np.float32)


PHRASE_15 = "Bonjour docteur, voici la liste des rendez-vous prévus ce matin et cet après-midi."
QUESTIONS = {
    "4 s": "Combien de rendez-vous avons-nous aujourd'hui au cabinet ?",
    "8 s": "Quels patients n'ont pas de numéro de téléphone et ont un rendez-vous prévu cette semaine au cabinet ?",
}

# ── Synthèse : temps avant le premier son d'une phrase de 15 mots (une synthèse complète, sans flux) ──
audio = {}


def kokoro(fichier):
    from kokoro_onnx import Kokoro

    moteur, charge = chrono(lambda: Kokoro(fichier, os.path.join(ACTIFS, "voices-v1.0.bin")))
    (echantillons, frequence), premier = chrono(lambda: moteur.create(PHRASE_15, voice="ff_siwis", speed=1.0, lang="fr-fr"))
    for cle, texte in QUESTIONS.items():
        if cle not in audio:
            e, f = moteur.create(texte, voice="ff_siwis", speed=1.0, lang="fr-fr")
            audio[cle] = a16k(e, f)
    return {"chargement_s": charge, "premier_son_s": premier, "audio_s": len(echantillons) / frequence}


noter("Kokoro fp16 (actuel)", lambda: kokoro(os.path.join(ACTIFS, "kokoro-v1.0.fp16.onnx")))
noter("Kokoro fp32", lambda: kokoro(os.path.join(candidats, "kokoro-fp32", "kokoro-v1.0.onnx")))


def piper(dossier, modele):
    # sherpa-onnx 2.x n'embarque plus la phonétisation : celle de l'application (espeak, comme Kokoro) la remplace.
    import onnxruntime as ort
    from kokoro_onnx.tokenizer import Tokenizer as Phonetiseur

    base = os.path.join(candidats, dossier, "extrait", os.listdir(os.path.join(candidats, dossier, "extrait"))[0])
    with open(os.path.join(base, modele + ".json"), encoding="utf-8") as f:
        config = json.load(f)
    table, reglages = config["phoneme_id_map"], config["inference"]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session, charge = chrono(lambda: ort.InferenceSession(os.path.join(base, modele), options, providers=["CPUExecutionProvider"]))
    phonetiseur = Phonetiseur()

    def synthese(texte):
        ids = list(table["^"])
        for p in phonetiseur.phonemize(texte, lang="fr-fr"):
            if p in table:
                ids += table[p] + table["_"]
        ids += table["$"]
        sortie_audio = session.run(None, {"input": np.array([ids], dtype=np.int64), "input_lengths": np.array([len(ids)], dtype=np.int64),
                                          "scales": np.array([reglages["noise_scale"], reglages["length_scale"], reglages["noise_w"]], dtype=np.float32)})[0]
        return sortie_audio.squeeze()

    synthese("Bonjour.")
    echantillons, premier = chrono(lambda: synthese(PHRASE_15))
    frequence = config["audio"]["sample_rate"]
    ecrire(os.path.join(os.path.dirname(sortie), f"{dossier}.wav"), echantillons, frequence)
    return {"chargement_s": charge, "premier_son_s": premier, "audio_s": len(echantillons) / frequence}


noter("Piper siwis (medium)", lambda: piper("piper-fr-siwis-medium", "fr_FR-siwis-medium.onnx"))
noter("Piper gilles (low)", lambda: piper("piper-fr-gilles-low", "fr_FR-gilles-low.onnx"))


# ── Transcription : mêmes deux enregistrements pour les deux moteurs ──
def whisper():
    from faster_whisper import WhisperModel

    moteur, charge = chrono(lambda: WhisperModel(os.path.join(ACTIFS, "faster-whisper-small"), device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True))
    ligne = {"chargement_s": charge}
    for cle, echantillons in audio.items():
        texte, duree = chrono(lambda: " ".join(s.text for s in moteur.transcribe(echantillons, language="fr", beam_size=1, vad_filter=False)[0]).strip())
        ligne[cle] = {"duree_audio_s": len(echantillons) / 16000, "calcul_s": duree, "texte": texte}
    return ligne


def parakeet(fils):
    import sherpa_onnx

    base = os.path.join(candidats, "parakeet-v3-int8", "extrait")
    base = os.path.join(base, os.listdir(base)[0])
    moteur, charge = chrono(lambda: sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=os.path.join(base, "encoder.int8.onnx"), decoder=os.path.join(base, "decoder.int8.onnx"),
        joiner=os.path.join(base, "joiner.int8.onnx"), tokens=os.path.join(base, "tokens.txt"), num_threads=fils, model_type="nemo_transducer"))
    ligne = {"chargement_s": charge}
    for cle, echantillons in audio.items():
        def transcrire():
            flux = moteur.create_stream()
            flux.accept_waveform(16000, echantillons)
            moteur.decode_stream(flux)
            return flux.result.text.strip()
        transcrire()
        texte, duree = chrono(transcrire)
        ligne[cle] = {"duree_audio_s": len(echantillons) / 16000, "calcul_s": duree, "texte": texte}
    return ligne


noter("Whisper small int8, 2 fils (actuel)", whisper)
noter("Parakeet v3 int8, 2 fils", lambda: parakeet(2))
noter("Parakeet v3 int8, 4 fils", lambda: parakeet(4))

# ── Recherche : une question dans l'espace vectoriel ──
QUESTION = "Quels sont les effets indésirables fréquents de la clozapine chez le sujet âgé et quelle surveillance prévoir ?"


def vecteur(modele, jetons_fichier, prefixe, plafond, type_ids):
    import onnxruntime as ort
    from tokenizers import Tokenizer

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session, charge = chrono(lambda: ort.InferenceSession(modele, options, providers=["CPUExecutionProvider"]))
    jetons = Tokenizer.from_file(jetons_fichier)
    texte = prefixe + QUESTION * (24 if plafond > 128 else 1)

    def requete():
        ids = jetons.encode(texte).ids[:plafond]
        entrees = {"input_ids": ids, "attention_mask": [1] * len(ids), "token_type_ids": [0] * len(ids)}
        noms = [x.name for x in session.get_inputs()]
        return len(ids), session.run(None, {n: np.array([entrees[n]], dtype=np.int64) for n in noms if n in entrees})

    requete()
    (n, _), duree = chrono(requete)
    return {"chargement_s": charge, "jetons": n, "requete_s": duree}


noter("e5-base, 128 jetons (actuel)", lambda: vecteur(os.path.join(e5, "model.onnx"), os.path.join(e5, "tokenizer.json"), "query: ", 128, True))
noter("e5-base, 512 jetons (un passage)", lambda: vecteur(os.path.join(e5, "model.onnx"), os.path.join(e5, "tokenizer.json"), "passage: ", 512, True))
BGE = os.path.join(candidats, "bge-m3-int8")
noter("BGE-M3 int8, question", lambda: vecteur(os.path.join(BGE, "model_int8.onnx"), os.path.join(BGE, "tokenizer.json"), "", 128, False))
noter("BGE-M3 int8, un passage de 512 jetons", lambda: vecteur(os.path.join(BGE, "model_int8.onnx"), os.path.join(BGE, "tokenizer.json"), "", 512, False))
print("MESURES TERMINÉES")
