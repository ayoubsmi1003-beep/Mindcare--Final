// Trains the router weights from src/i18n/alexa-routes.ts with the real e5 model, then checks held-out wordings.
//   MINDCARE_TRAIN_ROUTER=1 pnpm vitest run alexa-v2-router-train
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { routeExamples, type RouteLabel } from "@/i18n/alexa-routes";
import { INTENT_CATALOGUE } from "@/shared/alexa/intent-catalogue";
import { features, LABELS, probabilities, routeText, SIZE } from "@/server/alexa/v2/router";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";

// Wordings kept out of the examples, one or two per route. Never taken from a campaign.
const HELD: readonly (readonly [RouteLabel, string])[] = [
  ["patient_summary", "briefe-moi sur Karim Haddad avant qu'il entre"], ["patient_summary", "elle en est où globalement"],
  ["patient_treatments", "il avale quoi comme comprimés en ce moment"], ["patient_treatments", "rappelle les doses de cette patiente"],
  ["patient_medtimeline", "on lui a changé de molécule combien de fois"], ["patient_diagnoses", "de quel mal est-il atteint selon nos notes"],
  ["patient_history", "raconte-moi notre dernier entretien"], ["patient_current", "qu'ai-je tapé pendant la séance de maintenant"],
  ["patient_profile", "j'ai besoin de joindre cette dame, son contact"], ["patient_scales", "combien avait-il au questionnaire de dépression"],
  ["patient_allergies", "une molécule à éviter pour cause d'allergie chez lui"], ["patient_adverse", "elle a mal toléré quelque chose"],
  ["patient_adherence", "est-il sérieux avec la prise de ses gélules"], ["patient_measurements", "elle a grossi depuis qu'on la pèse"],
  ["appointments", "je vois qui après-demain"], ["appointments", "des gens m'ont-ils posé un lapin cette semaine"], ["appointments", "ma matinée de dimanche est chargée"],
  ["consultations", "il me reste des comptes rendus à signer"], ["consultations", "volume d'entretiens réalisés en octobre"],
  ["documents", "j'ai pondu combien d'attestations ce mois-ci"], ["documents", "retrouve-moi les prescriptions rédigées hier"],
  ["patients", "dénombre les messieurs de moins de vingt-cinq ans"], ["patients", "sors la liste des gens qui nous doivent de l'argent"], ["patients", "lesquels n'ont aucun portable enregistré"],
  ["finance", "ça a rapporté quoi la semaine passée"], ["finance", "où partent nos sous en frais fixes"], ["payments", "quelles séances restent à régler"],
  ["app_statistics", "donne la photographie chiffrée de notre activité"], ["app_reception", "il y a du monde qui patiente devant"],
  ["app_notifications", "quelque chose de nouveau m'est signalé"], ["app_messages", "ma secrétaire m'a laissé un mot"],
  ["app_medication", "en quels grammages trouve-t-on la mirtazapine chez nous"], ["app_aftercare", "quels suivis à domicile m'inquiètent"],
  ["app_cabinet", "le logiciel va bien, sauvegardes comprises"], ["book", "selon les manuels que faire face à une akathisie"],
  ["book", "quel bilan avant d'instaurer un thymorégulateur"], ["action", "cale-moi Sonia Mansouri mardi à onze heures"],
  ["action", "efface le créneau de cet après-midi"], ["navigate", "mène-moi à l'écran de la comptabilité"], ["navigate", "affiche la page agenda"],
  ["general", "coucou, ça va"], ["general", "merci pour ton aide"], ["unclear", "le machin de tout à l'heure"],
];

// The project's own paraphrase catalogue (written by other authors, so a different voice) joins the training.
const CATALOGUE_ROUTE: Record<string, RouteLabel> = {
  "patient.summary": "patient_summary", "patient.history": "patient_history", "patient.count": "patient_history", "patient.lastdate": "patient_history",
  "patient.firstdate": "patient_history", "patient.lastnote": "patient_history", "patient.prev": "patient_history", "patient.treatments": "patient_treatments",
  "patient.treatchanges": "patient_medtimeline", "patient.nextappt": "appointments", "patient.documents": "documents", "patient.scales": "patient_scales",
  "patient.diagnoses": "patient_diagnoses", "patient.identity": "patient_profile", "agenda.count": "appointments", "agenda.list": "appointments",
  "agenda.cancelled": "appointments", "agenda.next": "appointments", "agenda.first": "appointments", "agenda.last": "appointments", "agenda.free": "appointments",
  "agenda.pastcount": "consultations", "finance.revenue": "finance", "finance.expenses": "finance", "finance.net": "finance", "finance.outstanding": "finance",
  activity: "app_statistics",
};
const NAMES = ["Karim Benali", "Sara Mebarki", "Yacine Cherif", "Mme Haddad", "benkhaled"];
const OPEN = ["", "", "", "dis-moi ", "peux-tu me dire ", "je voudrais ", "j'aimerais savoir ", "donne-moi ", "alors ", "est-ce que tu peux me sortir "];
let seed = 7;
const pick = <T,>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length]!;

// Spoken and typed styles the doctor really uses: slips, bare keywords, a reordered sentence, dictation noise.
const typo = (text: string) => text.split(" ").map((w) => {
  if (w.length < 5 || pick([0, 1, 2]) !== 0) return w;
  const i = 1 + (pick([1, 2, 3, 4, 5, 6]) % (w.length - 2));
  return pick(["swap", "drop", "double", "plain"]) === "swap" ? w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)
    : pick(["a", "b"]) === "a" ? w.slice(0, i) + w.slice(i + 1) : w.slice(0, i) + w[i] + w.slice(i);
}).join(" ");
const FILLER = /\b(?:est-ce que|qu'est-ce que|peux-tu me|pouvez-vous me|je voudrais savoir|j'aimerais savoir|dis-moi|donne-moi|s'il te plaît|alors|maintenant|toi|me|moi)\b/gu;
const abrupt = (text: string) => text.replace(FILLER, " ").replace(/\b(?:le|la|les|l'|un|une|des|du|de la|d')\s?/gu, " ").replace(/\s+/gu, " ").trim();
const reorder = (text: string) => {
  const cut = /^(.{8,}?)\s+(pour|de|du|des|à|au|en|sur|cette|ce|demain|aujourd'hui|hier)\s+(.+)$/u.exec(text);
  return cut ? `${cut[2]} ${cut[3]}, ${cut[1]}` : text;
};
const dictated = (text: string) => `${pick(["euh", "alors", "bon", "voilà", "dis"])} ${text.replace(/[?,.]/gu, "")}`;

/** Each example said with a name, a pronoun or nothing, with and without an opening. */
function expand(example: string): string[] {
  const fill = (name: string) => example
    .replace("{de}", pick([`de ${name}`, "de ce patient", "de la patiente", ""]))
    .replace("{p}", pick([name, "ce patient", "cette dame", "il"]))
    .replace("{lui}", pick(["il", "elle"]));
  const whole = fill(pick(NAMES));
  const variants = [whole, typo(whole), abrupt(whole), reorder(whole), dictated(whole), fill(pick(NAMES)), `${pick(OPEN)}${fill(pick(NAMES))}`, `${pick(OPEN)}${fill(pick(NAMES))}${pick(["", " s'il te plaît", " ?", " maintenant"])}`];
  return [...new Set(variants.map(routeText).filter(Boolean))];
}

describe.runIf(process.env["MINDCARE_TRAIN_ROUTER"] === "1")("alexa v2 router training", () => {
  it("trains from the examples and writes the weights", async () => {
    process.env["KNOWLEDGE_VECTOR_RECETTE"] = "e5-base";
    process.env["KNOWLEDGE_VECTOR"] = "1";
    const embed = async (text: string) => {
      const v = await vecteurRequeteSecondaireProduction(text);
      if (!v) throw new Error("e5 unavailable");
      return v;
    };
    const rows: { x: Float32Array; y: number }[] = [];
    for (const intent of INTENT_CATALOGUE) {
      const label = CATALOGUE_ROUTE[intent.id];
      if (!label) continue;
      for (const example of intent.examples) {
        const text = routeText(example.replace("[X]", pick(NAMES)));
        if (text) rows.push({ x: features(text, await embed(text)), y: LABELS.indexOf(label) });
      }
    }
    for (const [label, examples] of Object.entries(routeExamples)) {
      for (const text of examples.flatMap(expand)) rows.push({ x: features(text, await embed(text)), y: LABELS.indexOf(label as RouteLabel) });
      process.stdout.write(`${label} ${rows.length}\n`);
    }
    // Softmax regression, Adam, balanced per class.
    const L = LABELS.length, w = new Float32Array(L * SIZE), m = new Float32Array(w.length), v = new Float32Array(w.length), g = new Float32Array(w.length);
    const counts = new Array<number>(L).fill(0);
    for (const row of rows) counts[row.y]!++;
    const nonzero = rows.map((r) => [...r.x.keys()].filter((i) => r.x[i]));
    const order = [...rows.keys()];
    let step = 0;
    for (let epoch = 0; epoch < 14; epoch++) {
      for (let i = order.length - 1; i > 0; i--) { const j = (seed = (seed * 48271) % 2147483647) % (i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
      for (let start = 0; start < order.length; start += 64) {
        const batch = order.slice(start, start + 64);
        g.fill(0);
        for (const n of batch) {
          const { x, y } = rows[n]!, p = probabilities(x, w, L), weight = rows.length / (L * counts[y]!) / batch.length;
          for (let l = 0; l < L; l++) {
            const d = (p[l]! - (l === y ? 1 : 0)) * weight;
            for (const i of nonzero[n]!) g[l * SIZE + i]! += d * x[i]!;
          }
        }
        step++;
        for (let k = 0; k < w.length; k++) {
          const gk = g[k]! + 0.0005 * w[k]!;
          m[k] = 0.9 * m[k]! + 0.1 * gk; v[k] = 0.999 * v[k]! + 0.001 * gk * gk;
          w[k]! -= 0.03 * (m[k]! / (1 - 0.9 ** step)) / (Math.sqrt(v[k]! / (1 - 0.999 ** step)) + 1e-8);
        }
      }
    }
    const scale = w.reduce((a, b) => Math.max(a, Math.abs(b)), 0) / 32767;
    const packed = Int16Array.from(w, (n) => Math.round(n / scale));
    const quantized = Float32Array.from(packed, (n) => n * scale);

    const results: { right: boolean; p: number }[] = [];
    for (const [label, question] of HELD) {
      const text = routeText(question), p = probabilities(features(text, await embed(text)), quantized, L);
      const best = p.indexOf(Math.max(...p));
      results.push({ right: LABELS[best] === label, p: p[best]! });
      if (LABELS[best] !== label) process.stdout.write(`NO ${label} -> ${LABELS[best]} ${p[best]!.toFixed(2)} | ${question}\n`);
    }
    // The trust threshold: the lowest at which trusted answers are at least 92 % right.
    let confident = 0.95;
    for (let t = 0.2; t <= 0.95; t += 0.05) {
      const kept = results.filter((r) => r.p >= t);
      if (kept.length && kept.filter((r) => r.right).length / kept.length >= 0.92) { confident = Number(t.toFixed(2)); break; }
    }
    const right = results.filter((r) => r.right).length, kept = results.filter((r) => r.p >= confident);
    process.stdout.write(`held-out ${right}/${HELD.length}; trusted at ${confident}: ${kept.filter((r) => r.right).length}/${kept.length}; examples ${rows.length}\n`);
    writeFileSync(path.resolve("src/server/alexa/v2/router-weights.json"),
      JSON.stringify({ labels: LABELS, size: SIZE, scale, confident, data: Buffer.from(packed.buffer).toString("base64") }));
    expect(right / HELD.length).toBeGreaterThan(0.5);
  }, 3_600_000);
});
