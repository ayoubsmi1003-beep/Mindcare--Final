import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { creerResumeSante } from "../../electron/main/journal-desktop";
import { releverActivite, suivre } from "../../src/server/ops/activite";
import { ligneBoucle } from "../../src/server/ops/boucle-evenements";
import { codeSur, erreursUtiles, suivreStderr } from "../../src/server/ops/erreurs-voix";
import { ecrireJournal } from "../../src/server/ops/journal-tournant";

const dossiers: string[] = [];
const dossier = () => { const d = mkdtempSync(path.join(tmpdir(), "mindcare-obs-")); dossiers.push(d); return d; };
afterEach(() => { delete process.env["MINDCARE_LOG_DIR"]; for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true }); });

const SECRET = "Madame Benali a des idées noires";

describe("journal tournant du serveur", () => {
  it("n'écrit rien sans dossier de journaux", () => {
    expect(() => ecrireJournal("serveur-perf.jsonl", { p99Ms: 1 })).not.toThrow();
  });

  it("garde au plus cinq fichiers", () => {
    const d = dossier();
    process.env["MINDCARE_LOG_DIR"] = d;
    for (let i = 0; i < 8; i++) {
      ecrireJournal("serveur-perf.jsonl", { tour: i }, 10);
    }
    expect(readdirSync(d).sort()).toEqual(["serveur-perf.jsonl", "serveur-perf.jsonl.1", "serveur-perf.jsonl.2", "serveur-perf.jsonl.3", "serveur-perf.jsonl.4"]);
    expect(JSON.parse(readFileSync(path.join(d, "serveur-perf.jsonl"), "utf8"))).toMatchObject({ tour: 7 });
  });
});

describe("erreurs des processus vocaux", () => {
  const trace = [
    `transcription: ${SECRET}`,
    "Traceback (most recent call last):",
    `  File "worker.py", line 3, in <module>  # ${SECRET}`,
    `ValueError: silence`,
    `RuntimeError: ${SECRET}`,
    `onnxruntime.capi.onnxruntime_pybind11_state.RuntimeException: [ONNXRuntimeError] : ${SECRET}`,
    `RuntimeError: configuration:role`,
    `Benali Error: ${SECRET}`,
  ].join("\n");

  it("ne garde que la classe et nos propres codes", () => {
    expect(erreursUtiles(trace)).toEqual([
      { classe: "ValueError", code: "silence" },
      { classe: "RuntimeError" },
      { classe: "RuntimeException" },
      { classe: "RuntimeError", code: "configuration:role" },
    ]);
  });

  it("n'écrit jamais le texte du flux dans voix.log, même coupé en morceaux", async () => {
    const d = dossier();
    process.env["MINDCARE_LOG_DIR"] = d;
    const flux = new PassThrough();
    suivreStderr(flux, "stt");
    for (let i = 0; i < trace.length; i += 7) flux.write(trace.slice(i, i + 7));
    flux.end("\n");
    await new Promise((r) => setImmediate(r));
    const journal = readFileSync(path.join(d, "voix.log"), "utf8");
    expect(journal).not.toContain("Benali");
    expect(journal).not.toContain("noires");
    expect(journal.trim().split("\n").map((l) => JSON.parse(l) as { classe: string }).map((l) => l.classe))
      .toEqual(["ValueError", "RuntimeError", "RuntimeException", "RuntimeError"]);
  });

  it("refuse tout code ou classe qui n'est pas dans la liste exacte", () => {
    expect(erreursUtiles("RuntimeError: timeout: samira-benali-suicidaire")).toEqual([{ classe: "RuntimeError" }]);
    expect(erreursUtiles("mod.FooWarning: regle-metier: patient-benali")).toEqual([{ classe: "autre" }]);
    expect(erreursUtiles("SamirBenaliError")).toEqual([{ classe: "autre" }]);
    expect(codeSur(new Error("langue-non-supportee: ahmed-benali-0555123456"))).toBe("inconnu");
    expect(codeSur(new Error("assets:health"))).toBe("assets:health");
  });

  it("jette la fin d'une ligne trop longue au lieu de la lire comme une ligne neuve", async () => {
    const d = dossier();
    process.env["MINDCARE_LOG_DIR"] = d;
    const flux = new PassThrough();
    suivreStderr(flux, "tts");
    flux.write("x".repeat(9000));
    flux.write("ValueError: silence\n");
    flux.end("ValueError: volume\n");
    await new Promise((r) => setImmediate(r));
    expect(readFileSync(path.join(d, "voix.log"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { code: string }).code)).toEqual(["volume"]);
  });

  it("réduit une erreur à un code connu", () => {
    expect(codeSur(new Error("timeout"))).toBe("timeout");
    expect(codeSur(new Error("configuration: modele"))).toBe("configuration: modele");
    expect(codeSur(new Error(SECRET))).toBe("inconnu");
    expect(codeSur(SECRET)).toBe("inconnu");
  });
});

describe("activité et boucle d'événements", () => {
  it("compte les travaux en cours et ceux lancés depuis le dernier relevé", async () => {
    releverActivite();
    let liberer!: () => void;
    const attente = suivre("recherche", () => new Promise<void>((r) => { liberer = r; }));
    await suivre("stt", async () => {});
    expect(releverActivite()).toEqual({ enCours: { recherche: 1 }, lances: { recherche: 1, stt: 1 } });
    liberer();
    await attente;
    await expect(suivre("tts", async () => { throw new Error("runtime"); })).rejects.toThrow("runtime");
    expect(releverActivite()).toEqual({ enCours: {}, lances: { tts: 1 } });
  });

  it("partage les compteurs entre deux chargements du module (instrumentation et routes de Next)", async () => {
    releverActivite();
    const routes = await import("../../src/server/ops/activite");
    vi.resetModules();
    const instrumentation = await import("../../src/server/ops/activite");
    expect(instrumentation.suivre).not.toBe(routes.suivre);
    await routes.suivre("recherche", async () => {});
    expect(instrumentation.releverActivite().lances).toEqual({ recherche: 1 });
  });

  it("rend des millisecondes lisibles", () => {
    const histogramme = { max: 912_345_678, percentile: (p: number) => (p === 50 ? 21_000_000 : 450_500_000) };
    expect(ligneBoucle(histogramme, { enCours: {}, lances: {} })).toEqual({ p50Ms: 21, p99Ms: 451, maxMs: 912, enCours: {}, lances: {} });
  });
});

describe("résumé de la sonde de santé du bureau", () => {
  it("écrit une ligne par minute, et chaque échec avec sa latence", () => {
    let maintenant = 0;
    const lignes: unknown[][] = [];
    const resume = creerResumeSante((...ligne) => lignes.push(ligne), () => maintenant);
    resume.succes(40);
    for (let i = 1; i < 12; i++) { maintenant = i * 5_000; resume.succes(10 + i); }
    expect(lignes).toEqual([["HEALTH_OK", 1, 40]]);
    maintenant = 60_000;
    resume.succes(900);
    expect(lignes).toEqual([["HEALTH_OK", 1, 40], ["HEALTH_OK", 12, 900]]);
    maintenant = 65_000;
    resume.succes(15);
    resume.echec("TIMEOUT", 15_001);
    expect(lignes.slice(2)).toEqual([["HEALTH_OK", 1, 15], ["TIMEOUT", undefined, 15_001]]);
  });
});

describe("journal du bureau", () => {
  it("tourne à 2 Mo en gardant cinq fichiers", async () => {
    const { journalDesktop } = await import("../../electron/main/journal-desktop");
    const d = dossier();
    const fichier = path.join(d, "desktop-lifecycle.jsonl");
    for (let i = 0; i < 7; i++) {
      journalDesktop(d, "HEALTH_OK", i, 12);
      writeFileSync(fichier, "x".repeat(2 * 1024 * 1024 + 1));
    }
    journalDesktop(d, "TIMEOUT", undefined, 15_000);
    expect(readdirSync(d)).toHaveLength(5);
    expect(JSON.parse(readFileSync(fichier, "utf8"))).toMatchObject({ evenement: "TIMEOUT", ms: 15_000 });
  });
});
