import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mettreAJourBase, type PortsMiseAJour } from "../../electron/main/mise-a-jour-base";
import { descellerSecretMachine, scellerSecretMachine } from "../../electron/main/secret-machine";

const dossiers: string[] = [];
afterEach(() => { for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true }); });

function ports(echec: Partial<Record<"sauvegarder" | "verifierSauvegarde" | string, boolean>> = {}) {
  const appels: string[] = [];
  const p: PortsMiseAJour = {
    sauvegarder: vi.fn(async (f: string) => { appels.push("dump"); if (echec.sauvegarder) throw new Error("x"); writeFileSync(f, "archive"); }),
    verifierSauvegarde: vi.fn(async () => { appels.push("list"); if (echec.verifierSauvegarde) throw new Error("x"); }),
    appliquer: vi.fn(async (f: string) => { const v = path.basename(f, ".sql"); appels.push(v); if (echec[v]) throw new Error("x"); }),
  };
  return { p, appels };
}

function dossier(): string { const d = mkdtempSync(path.join(tmpdir(), "mc-maj-")); dossiers.push(d); return d; }

describe("mise à jour sûre d'un cabinet installé (ADR-043)", () => {
  it("sauvegarde, vérifie, puis applique les migrations manquantes dans l'ordre", async () => {
    const d = dossier(), { p, appels } = ports();
    const r = await mettreAJourBase(["247_b", "246_a"], "/m", path.join(d, "backups"), p);
    expect(appels).toEqual(["dump", "list", "246_a", "247_b"]);
    expect(r.appliquees).toEqual(["246_a", "247_b"]);
    expect(readFileSync(`${r.sauvegarde}.sha256`, "utf8")).toContain(r.sha256);
  });
  it("n'applique rien si la sauvegarde échoue", async () => {
    for (const etape of ["sauvegarder", "verifierSauvegarde"]) {
      const { p, appels } = ports({ [etape]: true });
      await expect(mettreAJourBase(["246_a"], "/m", path.join(dossier(), "b"), p)).rejects.toThrow(/sauvegarde préalable/u);
      expect(appels).not.toContain("246_a");
    }
  });
  it("refuse sur une migration en échec et garde la sauvegarde", async () => {
    const d = dossier(), { p, appels } = ports({ "247_b": true });
    await expect(mettreAJourBase(["246_a", "247_b", "248_c"], "/m", d, p)).rejects.toThrow(/247_b \(1\/3 appliquées\)/u);
    expect(appels).not.toContain("248_c");
    const archive = (p.sauvegarder as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(existsSync(archive)).toBe(true);
  });
});

it.skipIf(process.platform !== "win32")("scelle puis descelle un secret machine (DPAPI) ; le fichier ne contient pas le clair", async () => {
  const d = dossier(), f = path.join(d, "s.dpapi");
  await scellerSecretMachine(f, "synthetic-secret-value");
  expect(readFileSync(f).toString("latin1")).not.toContain("synthetic-secret-value");
  expect(await descellerSecretMachine(f)).toBe("synthetic-secret-value");
}, 30_000);
