/**
 * Reçus d'empreinte : un fichier de modèle de plusieurs gigaoctets n'est haché qu'une fois par version. Le reçu
 * retient le chemin, la taille et les dates du fichier ; tout écart fait recalculer. Ces métadonnées peuvent être
 * remises par quiconque peut écrire le fichier : les reçus ne sont donc utilisés QUE lorsque le serveur tourne sous
 * le compte système et que le fichier est sous « Program Files » (cabinet installé : les droits d'écriture des
 * fichiers du modèle sont vérifiés avant chaque chargement ; ceux de la voix reposent sur les droits de Program
 * Files). Partout ailleurs, tout est recalculé. La comparaison avec la valeur épinglée reste chez l'appelant.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export interface Recu { readonly taille: number; readonly modifie: number; readonly change: number; readonly sha256: string }

let compteSysteme: Promise<boolean> | null = null;
function estCompteSysteme(): Promise<boolean> {
  return (compteSysteme ??= new Promise((resoudre) => {
    execFile(join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "whoami.exe"), ["/user", "/fo", "csv", "/nh"],
      { windowsHide: true, timeout: 20_000 }, (erreur, sortie) => resoudre(!erreur && String(sortie).includes('"S-1-5-18"')));
  }));
}

/** Le fichier est-il là où seul un administrateur peut écrire, lu par un serveur du compte système ? */
export function recusAdmis(chemin: string, systeme: boolean, programmes = process.env["ProgramFiles"]): boolean {
  return systeme && !!programmes && resolve(chemin).toLowerCase().startsWith(`${resolve(programmes).toLowerCase()}\\`);
}

const admettre = async (chemin: string) => recusAdmis(chemin, await estCompteSysteme());

function fichierRecus(): string | null {
  const dossier = process.env["MINDCARE_PRIVATE_DIR"];
  return dossier && isAbsolute(dossier) && existsSync(dossier) ? join(dossier, "empreintes-modeles.json") : null;
}

async function lire(fichier: string): Promise<Record<string, Recu>> {
  try {
    const valeur = JSON.parse(await readFile(fichier, "utf8")) as unknown;
    return typeof valeur === "object" && valeur !== null ? valeur as Record<string, Recu> : {};
  } catch { return {}; }
}

let ecriture: Promise<void> = Promise.resolve();

/** L'empreinte d'un fichier, reprise du reçu s'il est admis et décrit exactement le fichier présent, calculée sinon. */
export async function avecRecu(chemin: string, calculer: () => Promise<string>, admis = admettre): Promise<string> {
  const fichier = fichierRecus();
  if (!fichier || !(await admis(chemin))) return calculer();
  const avant = await stat(chemin);
  const recu = (await lire(fichier))[chemin];
  if (recu && recu.taille === avant.size && recu.modifie === avant.mtimeMs && recu.change === avant.ctimeMs && /^[0-9a-f]{64}$/u.test(recu.sha256)) {
    return recu.sha256;
  }
  const sha256 = await calculer();
  const apres = await stat(chemin);
  // Un fichier modifié pendant le calcul n'a pas de reçu.
  if (apres.size === avant.size && apres.mtimeMs === avant.mtimeMs && apres.ctimeMs === avant.ctimeMs) {
    ecriture = ecriture.then(async () => {
      const tous = await lire(fichier);
      tous[chemin] = { taille: apres.size, modifie: apres.mtimeMs, change: apres.ctimeMs, sha256 };
      await writeFile(`${fichier}.tmp`, JSON.stringify(tous), "utf8");
      await rename(`${fichier}.tmp`, fichier);
    }).catch(() => { /* sans reçu, le prochain démarrage recalcule */ });
    await ecriture;
  }
  return sha256;
}
