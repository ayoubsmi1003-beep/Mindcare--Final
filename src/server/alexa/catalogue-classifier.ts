/**
 * Which closed read a request MEANS, judged by a classifier trained on the intent catalogue (and on spoken and typed variants
 * of it) over the e5 vector. It replaces the old judge of semantic-intent.ts (nearest centroid + a 0.6-1B model, 53 % at best).
 * Same guards as before: never a change, never a book question, a read only when the words say who or when; the read itself
 * is written by the frames' renderers and answered by its audited gate. Off unless ALEXA_MEANING=2.
 */
import { INTENT_CATALOGUE, type CatalogueIntent } from "@/shared/alexa/intent-catalogue";
import { readFamily } from "@/shared/alexa/patient-question";
import { asksForAChange, isClinicalKnowledgeQuestion } from "@/shared/alexa/request-contract";
import { vecteurRequeteSecondaireProduction } from "@/server/knowledge/vecteur-secondaire-production";
import { features, probabilities, routeText, SIZE, type Embed } from "./v2/router";
import weights from "./catalogue-weights.json";

let loaded: Float32Array | null = null;
function trained(): Float32Array | null {
  if (loaded) return loaded;
  if (weights.labels.join() !== INTENT_CATALOGUE.map((i) => i.id).join() || weights.size !== SIZE) return null;
  const bytes = Buffer.from(weights.data, "base64");
  loaded = Float32Array.from(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2), (v) => v * weights.scale);
  return loaded;
}

const PATIENT_MONEY = /\b(?:regl[ea]\w*|payee?s?|payer|paiements?|argent|montants?|dinars?|soldes?|dettes?|impaye\w*|encaiss\w*|factur\w*)\b/u;

export async function intentByClassifier(text: string, embed: Embed = vecteurRequeteSecondaireProduction): Promise<CatalogueIntent | null> {
  if (isClinicalKnowledgeQuestion(text) || asksForAChange(text)) return null;
  const family = readFamily(text);
  if (family === null) return null;
  const w = trained(), masked = routeText(text);
  if (!w || !masked) return null;
  const dense = await embed(masked);
  if (!dense) return null;
  let p = probabilities(features(masked, dense), w, INTENT_CATALOGUE.length);
  // One person or the practice: the other family is not offered.
  p = p.map((v, i) => ((INTENT_CATALOGUE[i]!.target.family === "patient") === (family === "patient") ? v : 0));
  const sum = p.reduce((a, b) => a + b, 0);
  if (!sum) return null;
  const best = p.indexOf(Math.max(...p)), intent = INTENT_CATALOGUE[best]!;
  if (p[best]! / sum < weights.confident) return null;
  if (intent.target.family === "patient" && PATIENT_MONEY.test(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())) return null;
  return intent;
}
