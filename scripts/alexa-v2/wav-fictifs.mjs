// Audio de test SYNTHÉTIQUE : une phrase neutre dite par la voix locale, à trois niveaux (-12, -24, -36 dBFS
// sur la parole), en WAV 48 kHz mono avec 1,5 s de silence avant et 4 s après (pour un faux micro de navigateur).
//
//   node scripts/alexa-v2/wav-fictifs.mjs [--resources <resources empaquetées>] [--phrase "..."]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
export const NIVEAUX = [-12, -24, -36, -42, -48];
export const PHRASE = "Combien de rendez-vous avons-nous aujourd'hui ?";
export const dossierWav = path.join(RACINE, ".eval-out", "alexa-v2", "wav");
export const cheminWav = (niveau) => path.join(dossierWav, `phrase${niveau}dBFS.wav`);

const PYTHON = `
import os, sys, wave
sys.path.insert(0, sys.argv[1])
garde = os.add_dll_directory(sys.argv[1]) if sys.platform == "win32" else None
import numpy as np
from kokoro_onnx import Kokoro
actifs, phrase, sortie = sys.argv[2], sys.argv[3], sys.argv[4]
kokoro = Kokoro(os.path.join(actifs, "kokoro-v1.0.fp16.onnx"), os.path.join(actifs, "voices-v1.0.bin"))
echantillons, frequence = kokoro.create(phrase, voice="ff_siwis", speed=1.0, lang="fr-fr")
parole = np.interp(np.arange(int(len(echantillons) * 48000 / frequence)) / 48000, np.arange(len(echantillons)) / frequence, echantillons)
rms = float(np.sqrt(np.mean(parole[np.abs(parole) > 0.01] ** 2)))
for niveau in [int(x) for x in sys.argv[5:]]:
    signal = np.clip(parole * (10 ** (niveau / 20) / rms), -1, 1)
    tout = np.concatenate([np.zeros(72000), signal, np.zeros(192000)])
    with wave.open(os.path.join(sortie, f"phrase{niveau}dBFS.wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(48000)
        w.writeframes((tout * 32767).astype("<i2").tobytes())
    print(f"niveau {niveau} dBFS : crete {20 * np.log10(np.max(np.abs(signal))):.1f} dBFS, parole {len(signal) / 48000:.1f} s")
`;

export function genererWav(resources = path.join(RACINE, ".eval-out", "dist-obs2", "resources"), phrase = PHRASE, sortie = dossierWav) {
  const voix = path.join(resources, "voix");
  if (!existsSync(path.join(voix, "python", "python.exe"))) throw new Error(`pas de voix empaquetée dans ${voix}`);
  mkdirSync(sortie, { recursive: true });
  return execFileSync(path.join(voix, "python", "python.exe"), ["-I", "-B", "-X", "utf8", "-c", PYTHON,
    path.join(voix, "packages"), path.join(voix, "assets"), phrase, sortie, ...NIVEAUX.map(String)], { encoding: "utf8", timeout: 600_000 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (nom) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : undefined);
  console.log(genererWav(option("--resources"), option("--phrase")).trim());
}
