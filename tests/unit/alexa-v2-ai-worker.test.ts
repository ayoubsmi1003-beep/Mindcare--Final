import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { empreinteFichier, vecteursDistants } from "@/server/ai-worker/client";
import { arreterTravailleur, demander, pidTravailleur } from "@/server/ai-worker/processus";
import { inferenceSecondaireDepuisSession } from "@/server/knowledge/embeddings-secondaires";
import { creerChargeurSecondaire } from "@/server/knowledge/vecteur-secondaire-production";
import { inferer } from "../../scripts/travailleur-ia.mjs";

const dossier = mkdtempSync(path.join(os.tmpdir(), "mc-ia-"));
const fichier = path.join(dossier, "actif.bin");
const contenu = Buffer.alloc(3 * 1024 * 1024, 7);
writeFileSync(fichier, contenu);
const attendu = createHash("sha256").update(contenu).digest("hex");

afterAll(() => {
  arreterTravailleur();
  rmSync(dossier, { recursive: true, force: true });
});

describe("travailleur d’IA", () => {
  it("rend l’empreinte d’un fichier depuis un autre processus", async () => {
    expect(await empreinteFichier(fichier)).toBe(attendu);
    expect(pidTravailleur()).toBeDefined();
    expect(pidTravailleur()).not.toBe(process.pid);
  }, 30_000);

  it("refuse un fichier illisible sans citer son chemin", async () => {
    const erreur = await demander({ type: "empreinte", chemin: path.join(dossier, "absent.bin") }).then(() => null, (e: Error) => e);
    expect(erreur?.message).toBe("travailleur : ENOENT");
    await expect(empreinteFichier(path.join(dossier, "absent.bin"))).rejects.toThrow();
  }, 30_000);

  it("après un arrêt brutal : l’empreinte reste calculée, puis le travailleur revient", async () => {
    const premier = pidTravailleur()!;
    process.kill(premier);
    await new Promise((r) => setTimeout(r, 500));
    // Pendant la pause avant relance, la vérification se fait dans le serveur : jamais sautée.
    expect(await empreinteFichier(fichier)).toBe(attendu);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await demander({ type: "empreinte", chemin: fichier })).toBe(attendu);
    expect(pidTravailleur()).not.toBe(premier);
  }, 30_000);

  it("un travailleur bloqué est tué : la demande échoue, l’empreinte reste calculée", async () => {
    await demander({ type: "empreinte", chemin: fichier });
    const premier = pidTravailleur();
    // Un « fichier » qui s'ouvre et ne rend jamais rien : le travailleur reste bloqué dessus.
    const tuyau = `\\\\.\\pipe\\mc-essai-${process.pid}`;
    const serveur = createServer(() => {});
    await new Promise<void>((r) => serveur.listen(tuyau, () => r()));
    try {
      await expect(demander({ type: "empreinte", chemin: tuyau }, undefined, 1_000)).rejects.toThrow("travailleur-arrete");
    } finally {
      serveur.close();
    }
    expect(pidTravailleur()).not.toBe(premier);
    expect(await empreinteFichier(fichier)).toBe(attendu);
  }, 30_000);

  it("ne charge jamais un modèle dont l’empreinte n’est pas celle attendue", async () => {
    arreterTravailleur();
    writeFileSync(path.join(dossier, "model.onnx"), "pas le bon modèle");
    const demande = (empreintes: Record<string, string>) => demander({ type: "vecteurs", dossier, empreintes, textes: [], dimensions: 4 });
    await expect(demande({ "model.onnx": "0".repeat(64) })).rejects.toThrow("empreinte-invalide");
    await expect(demande({})).rejects.toThrow("empreinte-absente");
  }, 30_000);

  it("un abandon est respecté", async () => {
    const abandon = new AbortController();
    abandon.abort(new Error("stop"));
    await expect(empreinteFichier(fichier, abandon.signal)).rejects.toThrow("stop");
  });

  it("calcule les mêmes vecteurs que le code du serveur", async () => {
    // Découpeur et modèle factices : seul le calcul autour est comparé.
    const tokenizer = {
      token_to_id: () => 1,
      encode: (t: string) => ({ ids: [...t].map((c) => c.charCodeAt(0) % 97), attention_mask: [...t].map(() => 1) }),
    };
    class Tensor { constructor(readonly type: string, readonly data: BigInt64Array, readonly dims: readonly number[]) {} }
    const session = {
      inputNames: ["input_ids", "attention_mask", "token_type_ids"],
      outputNames: ["last_hidden_state"],
      run: async (entrees: Record<string, unknown>) => {
        const ids = (entrees["input_ids"] as Tensor);
        const [n, L] = ids.dims as [number, number];
        const data = Array.from({ length: n * L * 4 }, (_, k) => Number(ids.data[Math.floor(k / 4)]) + (k % 4) + 1);
        return { last_hidden_state: { data, dims: [n, L, 4] } };
      },
    };
    const textes = ["query: un essai court", "query: un texte nettement plus long ".repeat(8), "query: deux"];
    const serveur = await inferenceSecondaireDepuisSession({ Tensor }, session, tokenizer, { dimensions: 4 })(textes);
    expect(await inferer(Tensor, session, tokenizer, textes, 4)).toEqual(serveur);
  });
});

// Avec le vrai modèle de recherche de ce poste (MINDCARE_LIVE_MODEL=1) : mêmes vecteurs, calculés ailleurs.
describe.skipIf(!process.env["MINDCARE_LIVE_MODEL"])("E5 réel", () => {
  it("donne le même vecteur dans le travailleur que dans le serveur", async () => {
    const { existsSync, readFileSync, createReadStream } = await import("node:fs");
    const ort = await import("onnxruntime-node");
    const { Tokenizer } = await import("@huggingface/tokenizers");
    const Decoupeur: new (j: unknown, c: unknown) => never = Tokenizer as never;
    const base = {
      racine: process.cwd(),
      lireEnv: (n: string) => (n === "KNOWLEDGE_VECTOR_RECETTE" ? "e5-base" : undefined),
      existe: (c: string) => existsSync(c),
      ouvrirLecture: (c: string) => createReadStream(c),
      lireFichier: (c: string) => readFileSync(c, "utf8"),
      dossierLocalAppData: process.env["LOCALAPPDATA"],
      importerBinaires: async () => ({
        ort: ort as never,
        creerTokenizer: (j: unknown, c: unknown) => new Decoupeur(j, c),
        creerSession: (c: string) => ort.InferenceSession.create(c, { intraOpNumThreads: 2, executionProviders: ["cpu"] }) as never,
      }),
    };
    const ici = creerChargeurSecondaire(base);
    const ailleurs = creerChargeurSecondaire({ ...base, distant: vecteursDistants });
    const question = "Surveillance biologique d’un traitement au long cours";
    const [a, b] = [await ici.vecteurRequete(question), await ailleurs.vecteurRequete(question)];
    expect(a).toHaveLength(768);
    expect(b).toHaveLength(768);
    a!.forEach((v, i) => expect(b![i]).toBeCloseTo(v, 6));
  }, 300_000);
});
