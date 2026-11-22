import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Garde « Â· » : un « · » (U+00B7) UTF-8 relu en Latin-1 donne « Â· »
 * (octets C3 82 C2 B7). Cela est arrivé dans un ancien PanneauHistorique
 * (commit e7b2bbf2, double-encodage à l'écriture du fichier) et s'affichait
 * « 08:25 Â· Praticienne 1 ». On garde la source propre, pas un `.replace`.
 */
const MOTIF = Buffer.from([0xc3, 0x82, 0xc2, 0xb7]);

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiers(chemin);
    return /\.(ts|tsx|css)$/.test(nom) ? [chemin] : [];
  });
}

describe("sources sans mojibake", () => {
  it("aucun fichier de src/ ne contient « Â· » (octets C3 82 C2 B7)", () => {
    const fautifs = fichiers("src").filter((f) => readFileSync(f).includes(MOTIF));
    expect(fautifs).toEqual([]);
  });
});
