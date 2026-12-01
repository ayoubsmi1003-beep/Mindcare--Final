// Livré avec le serveur (SCRIPTS_LIVRES) et lancé par src/server/ai-worker/processus.ts.
// Processus à part pour le calcul qui gelait le serveur : empreintes des modèles et plongements E5. Aucun réseau,
// aucune base, aucun secret : il reçoit des chemins, les empreintes épinglées et des textes, rend des empreintes et
// des vecteurs. Il revérifie les empreintes à CHAQUE chargement de modèle (premier appel et après une relance).
// La mise en lot et la moyenne doivent rester identiques à `knowledge/embeddings-secondaires.ts` (essai de parité).
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const TRONCATURE = 128;

export function encoderLot(tokenizer, textes) {
  const idPad = tokenizer.token_to_id("<pad>") ?? 0;
  const lignes = textes.map((texte) => {
    const enc = tokenizer.encode(texte);
    return { ids: [...enc.ids].slice(0, TRONCATURE), masque: [...enc.attention_mask].slice(0, TRONCATURE) };
  });
  const L = Math.max(0, ...lignes.map((l) => l.ids.length));
  return lignes.map((l) => ({
    ids: [...l.ids, ...Array(L - l.ids.length).fill(idPad)],
    masque: [...l.masque, ...Array(L - l.masque.length).fill(0)],
  }));
}

function normaliserL2(vecteur) {
  const norme = Math.sqrt(vecteur.reduce((s, v) => s + v * v, 0));
  if (!(norme > 0) || !Number.isFinite(norme)) throw new Error("vecteur-nul");
  return vecteur.map((v) => v / norme);
}

/** Moyenne pondérée par le masque puis L2, sur la tête 3D `last_hidden_state`. */
export async function inferer(Tensor, session, tokenizer, textes, dimensions) {
  if (!session.inputNames.includes("input_ids") || !session.inputNames.includes("attention_mask") || !session.outputNames.includes("last_hidden_state")) {
    throw new Error("graphe-inattendu");
  }
  const lignes = encoderLot(tokenizer, textes);
  const n = lignes.length, L = lignes[0]?.ids.length ?? 0;
  const ids = new BigInt64Array(n * L), masque = new BigInt64Array(n * L);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < L; j++) {
      ids[i * L + j] = BigInt(lignes[i].ids[j] ?? 0);
      masque[i * L + j] = BigInt(lignes[i].masque[j] ?? 0);
    }
  }
  const entrees = { input_ids: new Tensor("int64", ids, [n, L]), attention_mask: new Tensor("int64", masque, [n, L]) };
  if (session.inputNames.includes("token_type_ids")) entrees.token_type_ids = new Tensor("int64", new BigInt64Array(n * L), [n, L]);
  const tete = (await session.run(entrees)).last_hidden_state;
  const dims = tete?.dims ?? [];
  if (dims.length !== 3 || dims[2] !== dimensions) throw new Error("dimension-inattendue");
  return lignes.map((_, i) => {
    const somme = new Float64Array(dimensions);
    let total = 0;
    for (let j = 0; j < L; j++) {
      const poids = Number(masque[i * L + j]);
      if (poids === 0) continue;
      total += poids;
      for (let d = 0; d < dimensions; d++) somme[d] += Number(tete.data[(i * L + j) * dimensions + d]) * poids;
    }
    if (!(total > 0)) throw new Error("masque-vide");
    return normaliserL2(Array.from(somme, (v) => v / total));
  });
}

const modeles = new Map();

/** Un motif court et sans chemin, pour le serveur. */
const refus = (motif) => Object.assign(new Error(motif), { code: motif });

async function charger(dossier, empreintes) {
  const cle = JSON.stringify([dossier, empreintes]);
  if (!modeles.has(cle)) {
    modeles.set(cle, (async () => {
      const attendues = Object.entries(empreintes ?? {});
      if (!attendues.some(([nom]) => nom === "model.onnx")) throw refus("empreinte-absente");
      for (const [nom, attendu] of attendues) {
        if (await empreinte(join(dossier, nom)) !== attendu) throw refus("empreinte-invalide");
      }
      const ort = (await import("onnxruntime-node")).default ?? (await import("onnxruntime-node"));
      const { Tokenizer } = await import("@huggingface/tokenizers");
      const lire = (nom) => JSON.parse(readFileSync(join(dossier, nom), "utf8"));
      const tokenizer = new Tokenizer(lire("tokenizer.json"), lire("tokenizer_config.json"));
      const session = await ort.InferenceSession.create(join(dossier, "model.onnx"), { intraOpNumThreads: 2, executionProviders: ["cpu"] });
      return { ort, tokenizer, session };
    })());
    // Un chargement raté ne reste pas en mémoire : l'appel suivant réessaie.
    modeles.get(cle).catch(() => modeles.delete(cle));
  }
  return modeles.get(cle);
}

async function empreinte(chemin) {
  const condensat = createHash("sha256");
  for await (const morceau of createReadStream(chemin, { highWaterMark: 1024 * 1024 })) condensat.update(morceau);
  return condensat.digest("hex");
}

async function repondre(demande) {
  if (demande.type === "empreinte") return await empreinte(demande.chemin);
  if (demande.type === "vecteurs") {
    const { ort, tokenizer, session } = await charger(demande.dossier, demande.empreintes);
    // Aucun texte : le modèle est seulement vérifié et chargé.
    return demande.textes.length ? await inferer(ort.Tensor, session, tokenizer, demande.textes, demande.dimensions) : [];
  }
  throw new Error("demande-inconnue");
}

if (process.send && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Le serveur parti, le travailleur part avec lui.
  process.on("disconnect", () => process.exit(0));
  process.on("message", (demande) => {
    repondre(demande).then(
      (valeur) => process.send?.({ id: demande.id, ok: true, valeur }),
      // Le code ou le nom de l'erreur seulement : un message pourrait recopier un chemin ou un texte.
      (erreur) => process.send?.({ id: demande.id, ok: false, motif: String(erreur?.code ?? erreur?.name ?? "erreur").slice(0, 40) }),
    );
  });
}
