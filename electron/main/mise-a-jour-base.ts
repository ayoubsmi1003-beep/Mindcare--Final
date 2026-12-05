/**
 * Safe update of an installed cabinet (ADR-043): backup first, verified, then the
 * missing migrations in order. Any failure stops before READY and the backup is kept.
 * Each migration file carries its own BEGIN/COMMIT and its schema_migrations row.
 */
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface PortsMiseAJour {
  /** `pg_dump -Fc` into this file, as superuser. */
  sauvegarder(fichier: string): Promise<void>;
  /** `pg_restore --list` on this file: proves the archive is readable. */
  verifierSauvegarde(fichier: string): Promise<void>;
  /** `psql -v ON_ERROR_STOP=1 -f` on one migration file. */
  appliquer(fichierMigration: string): Promise<void>;
}

export interface ResultatMiseAJour {
  readonly sauvegarde: string;
  readonly sha256: string;
  readonly appliquees: readonly string[];
}

export async function mettreAJourBase(
  manquantes: readonly string[],
  dossierMigrations: string,
  dossierSauvegardes: string,
  ports: PortsMiseAJour,
  maintenant: Date = new Date(),
): Promise<ResultatMiseAJour> {
  const ordre = [...manquantes].sort();
  mkdirSync(dossierSauvegardes, { recursive: true });
  const sauvegarde = path.join(dossierSauvegardes, `avant-mise-a-jour-${maintenant.toISOString().replace(/[:.]/g, "-")}.dump`);
  try {
    await ports.sauvegarder(sauvegarde);
    await ports.verifierSauvegarde(sauvegarde);
  } catch {
    throw new Error("Mise à jour refusée : la sauvegarde préalable de la base a échoué. Aucune modification n'a été faite.");
  }
  // Read in one go: the file is a database dump of a cabinet (tens of MB), not gigabytes.
  const sha256 = createHash("sha256").update(readFileSync(sauvegarde)).digest("hex");
  writeFileSync(`${sauvegarde}.sha256`, `${sha256}  ${path.basename(sauvegarde)}\n`, "utf8");
  const appliquees: string[] = [];
  for (const version of ordre) {
    try {
      await ports.appliquer(path.join(dossierMigrations, `${version}.sql`));
    } catch {
      throw new Error(`Mise à jour interrompue à ${version} (${appliquees.length}/${ordre.length} appliquées). Sauvegarde conservée : ${path.basename(sauvegarde)}.`);
    }
    appliquees.push(version);
  }
  return { sauvegarde, sha256, appliquees };
}
