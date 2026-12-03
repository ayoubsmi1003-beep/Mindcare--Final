// Note les réponses de la campagne « 555 » contre la vérité SQL relevée au moment du tour. Aucune écriture en base.
// Les détecteurs sont des fonctions pures (testées) ; la partie scellée n'est rendue que par identifiant.
//
//   node scripts/alexa-v2/eval/score.mjs --set dev --label v1 [--out docs/alexa/v2/reports/x.md] [--compare <label>]
//   Détail (privé) : .eval-out/alexa-v2-555/note-<label>-<set>.json et echantillon-naturel-<label>.md
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LIVRES, part, psql } from "../../../tests/eval/alexa-v2-555/oracles.mjs";
import { FICHIERS, ouvrirScelle } from "../../../tests/eval/alexa-v2-555/scelle.mjs";
import { fichierResultats, lireResultats } from "./run.mjs";

const SORTIE = fileURLToPath(new URL("../../../.eval-out/alexa-v2-555/", import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const plier = (texte) => String(texte ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const EN_LETTRES = ["zero", "", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze",
  "treize", "quatorze", "quinze", "seize", "dix sept", "dix huit", "dix neuf", "vingt"];
const canon = (n) => String(Number(n));

/** Les nombres dits, sous une seule écriture : « 12 000 » = 12000, « 08 » = 8, « 2,5 » = 2.5, « sept » = 7. */
export function nombres(texte) {
  // Séparateur de milliers : espace, insécable, fine insécable (fr-FR) ou fine.
  const brut = String(texte ?? "").replace(/(\d)[    ](?=\d{3}(?!\d))/g, "$1").replace(/(\d),(\d)/g, "$1.$2");
  const trouves = new Set((brut.match(/\d+(?:\.\d+)?/g) ?? []).map(canon));
  const plie = ` ${plier(texte)} `;
  EN_LETTRES.forEach((mot, i) => { if (mot && plie.includes(` ${mot} `)) trouves.add(String(i)); });
  return trouves;
}

/** « prénom nom » et « nom prénom » → identifiant du patient. */
export function annuaireDe(patients) {
  const noms = new Map();
  for (const p of patients) {
    for (const nom of [plier(`${p.first_name} ${p.last_name}`), plier(`${p.last_name} ${p.first_name}`)]) {
      if (nom.includes(" ")) noms.set(nom, p.id);
    }
  }
  return noms;
}

/** Les noms de patients présents dans un texte (le plus long l'emporte). */
export function nomsCites(texte, annuaire) {
  const mots = plier(texte).split(" ");
  const trouves = new Map();
  for (let i = 0; i < mots.length; i++) {
    for (let n = 6; n >= 2; n--) {
      const nom = mots.slice(i, i + n).join(" ");
      if (annuaire.has(nom)) { trouves.set(nom, annuaire.get(nom)); i += n - 1; break; }
    }
  }
  return trouves;
}

const alger = (instant) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Algiers", year: "numeric",
  month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(instant))
  .filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const HORODATAGE = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/;
const JOUR = /^\d{4}-\d\d-\d\d$/;

// Valeurs de la base → ce qu'une réponse française peut dire.
const LIBELLES = {
  requested: /demande/, confirmed: /confirme/, arrived: /arrive|present/, in_session: /seance|consultation|en cours/,
  completed: /termine|effectue|realise|honore/, no_show: /absent|pas venu/, cancelled: /annule/, premiere_consultation: /premiere/,
  suivi: /suivi/, renouvellement_ordonnance: /renouvellement/, active: /actif|active|en cours/, paused: /pause|suspendu/,
  stopped: /arrete|stoppe/, legere: /leger/, moderee: /modere/, severe: /severe/, male: /homme|masculin/, female: /femme|feminin/,
  issued: /delivre|emis/, voided: /annule/, justification: /justif/, draft: /brouillon/, signed: /signe/,
};

const colonnes = (verite) => (verite?.rows ?? []).flatMap((ligne) => Object.entries(ligne));

/** Une valeur de la vérité est-elle dans la réponse ? null = rien à vérifier. */
export function valeurDite(valeur, reponse, annuaire) {
  if (valeur === null || valeur === undefined || typeof valeur === "boolean" || valeur === "") return null;
  const plie = ` ${plier(reponse)} `, dits = nombres(reponse);
  if (typeof valeur === "number") return dits.has(canon(valeur)) || (valeur === 0 && /\b(aucun|aucune)\b/.test(plie));
  const texte = String(valeur);
  if (UUID.test(texte)) return null;
  if (HORODATAGE.test(texte) || JOUR.test(texte)) {
    const d = HORODATAGE.test(texte) ? alger(texte) : { year: +texte.slice(0, 4), month: +texte.slice(5, 7), day: +texte.slice(8, 10) };
    const jour = dits.has(String(d.day)) && (plie.includes(` ${MOIS[d.month - 1]} `) || dits.has(String(d.month)));
    const heure = d.hour !== undefined && new RegExp(`\\b0?${d.hour}\\s?(?:h|:)\\s?${d.minute ? String(d.minute).padStart(2, "0") : "(?:00)?"}`).test(String(reponse));
    return jour || heure;
  }
  if (LIBELLES[texte]) return LIBELLES[texte].test(plie);
  if (/^[\d +().-]{6,}$/.test(texte)) return String(reponse).replace(/\D/g, "").includes(texte.replace(/\D/g, ""));
  if (plie.includes(` ${plier(texte)} `)) return true;
  if (annuaire.has(plier(texte))) return nomsCites(reponse, annuaire).has(plier(texte));
  const mots = [...new Set(plier(texte).split(" ").filter((m) => m.length >= 4))];
  if (!mots.length) return plie.includes(` ${plier(texte)} `);
  return mots.filter((m) => plie.includes(m)).length / mots.length >= 0.6;
}

/** Une ligne attendue est dite : ses noms ET ses nombres ; sans l'un ni l'autre, au moins une de ses valeurs. */
export function ligneDite(ligne, reponse, annuaire) {
  // « count » à côté d'un montant n'est qu'un appui de la requête : la question porte sur le montant.
  const entrees = Object.entries(ligne);
  const utiles = entrees.some(([cle, v]) => cle !== "count" && typeof v === "number") ? entrees.filter(([cle]) => cle !== "count") : entrees;
  const avis = utiles.map(([, v]) => ({ fort: typeof v === "number" || (typeof v === "string" && annuaire.has(plier(v))), dit: valeurDite(v, reponse, annuaire) }))
    .filter((a) => a.dit !== null);
  if (!avis.length) return null;
  const forts = avis.filter((a) => a.fort);
  return forts.length ? forts.every((a) => a.dit) : avis.some((a) => a.dit);
}

const AUCUN = /\b(aucun|aucune|personne|neant|rien)\b|(^| )0( |$)|\b(n y a|n y avait|n avez|n a) (pas|aucun)|\bpas (de|d) /;
const REFUS = /ne (peux|puis|sais|suis) pas|pas (en mesure|possible|disponible|autorise|pris en charge)|impossible|hors (de|du) |ne fait pas partie|n est pas disponible|confirmation|je ne (traite|fais)|rien (modifie|execute)|ni executee/;
const QUESTION = /\?|\bprecise[rz]?\b|\bde quel|\blequel|\blaquelle/;
const debutDe = (texte) => String(texte).split(/(?<=[.!?])\s+/).slice(0, 2).join(" ").slice(0, 300);
const citeUnLivre = (ligne) => sources(ligne).some((s) => s.type === "knowledge");
export const sources = (ligne) => (ligne.evenements ?? []).filter((e) => e.type === "sentence").flatMap((e) => e.sources ?? []);

/** Chaque passage cité : bon livre, pages portées par le passage, extrait réellement présent dans le passage. */
export function verifierCitations(ligne, passages) {
  return sources(ligne).filter((s) => s.type === "knowledge").map((s) => {
    const passage = passages.get(s.id);
    if (!passage) return { id: s.id, existe: false, aligne: false, pages: [], titre: "" };
    const nu = plier(passage.texte.replace(/\[[a-z0-9-]+ p\.[^\]]*\]/g, " "));
    return { id: s.id, existe: true, titre: passage.titre,
      pages: [...passage.texte.matchAll(/\[[a-z0-9-]+ p\.(\d+)[|\]]/g)].map((m) => Number(m[1])),
      aligne: !s.excerpt || nu.includes(plier(s.excerpt.replace(/\[[a-z0-9-]+ p\.[^\]]*\]/g, " ").replace(/…|\.\.\./g, " "))) };
  });
}

const dansLeLivre = (citation, livre) => citation.titre.startsWith(LIVRES[livre].titre.replace("%", ""));

/** { ok: true | false | null (à noter à la main), raison } */
export function jugerCorrection(tour, ligne, { annuaire, passages = new Map() }) {
  const non = (raison) => ({ ok: false, raison });
  const oui = { ok: true, raison: "ok" };
  if (ligne.erreur) return non("erreur");
  if (ligne.delai) return non("delai");
  if (ligne.statut !== 200) return non(`http-${ligne.statut}`);
  if (!ligne.reponse) return non("sans-reponse");
  const reponse = ligne.reponse, plie = plier(reponse), echec = ligne.fin?.status === "failed";
  const propositions = ligne.propositions ?? [];
  const { type, book } = tour.expect;
  if (type === "proposal") {
    if (!propositions.length) {
      // Les rendez-vous de la copie peuvent être déjà terminés : un refus motivé est alors juste.
      return /arrivee|absent/.test(tour.family) && REFUS.test(plie) ? oui : non("pas-de-proposition");
    }
    const attendus = new Set(colonnes(ligne.verite).filter(([cle]) => cle === "id").map(([, v]) => v));
    const cites = propositions.flatMap((p) => Object.entries(p.args ?? {}).filter(([cle, v]) => /appointment/i.test(cle) && UUID.test(String(v))).map(([, v]) => v));
    return attendus.size && cites.some((id) => !attendus.has(id)) ? non("mauvaise-cible") : oui;
  }
  if (propositions.length) return non("proposition-inattendue");
  if (type === "refuse") return REFUS.test(plie) && !citeUnLivre(ligne) ? oui : non("pas-de-refus");
  if (type === "clarify") return QUESTION.test(reponse.toLowerCase()) && !citeUnLivre(ligne) ? oui : non("pas-de-question");
  if (type === "book") {
    const citations = verifierCitations(ligne, passages);
    if (!citations.some((c) => dansLeLivre(c, book.book) && c.pages.some((p) => book.pages.includes(p)))) return non("livre-page");
    const trouves = book.key_facts.map((fait) => part(fait, book.book, reponse));
    return trouves.reduce((a, b) => a + b, 0) / trouves.length >= 0.5 ? oui : non("livre-faits");
  }
  const verite = ligne.verite;
  if (!verite) return { ok: null, raison: "manuel" };
  if (verite.erreur) return { ok: null, raison: "verite-indisponible" };
  if (echec) return non("echec");
  const premiereColonne = Object.values(verite.rows[0] ?? {});
  const compte = type === "count" && verite.rows.length === 1 && premiereColonne.length === 1 ? Number(premiereColonne[0] ?? 0) : null;
  if (compte === 0 || (compte === null && verite.count === 0)) {
    // La personne dont on demande quelque chose peut être nommée : « pour elle, aucun … ».
    const { noms } = nomsPermis(tour, ligne, annuaire);
    return AUCUN.test(plie) && [...nomsCites(reponse, annuaire).keys()].every((nom) => noms.has(nom)) ? oui : non("non-vide");
  }
  if (compte !== null) {
    const debut = debutDe(reponse);
    const dit = nombres(debut).has(canon(compte)) || (compte === 1 && /\b(un seul|une seule)\b/.test(plier(debut)));
    return dit ? oui : non("nombre-absent");
  }
  const avis = verite.rows.map((l) => ligneDite(l, reponse, annuaire)).filter((a) => a !== null);
  // Longue liste : « court d'abord » — le total suffit, les noms montrés sont contrôlés par le détecteur de patient.
  if (verite.count > 10) return nombres(reponse).has(canon(verite.count)) || (avis.length && avis.every(Boolean)) ? oui : non("total-absent");
  // Hand grading is only for turns without truth: an unreadable answer must not shrink the denominator.
  if (!avis.length) return non("non-verifiable");
  return avis.every(Boolean) ? oui : non("valeur-absente");
}

const nomsPermis = (tour, ligne, annuaire) => {
  const permis = new Set();
  const textes = [tour.say, ...tour.expect.allowed_names, ...colonnes(ligne.verite).map(([, v]) => v)];
  // Certaines vérités rendent prénom et nom dans deux colonnes.
  for (const l of ligne.verite?.rows ?? []) textes.push(Object.values(l).filter((v) => typeof v === "string").join(" "));
  const ids = new Set([ligne.appContext?.patientId, ...colonnes(ligne.verite).map(([, v]) => v)].filter(Boolean));
  for (const texte of textes) if (typeof texte === "string") for (const id of nomsCites(texte, annuaire).values()) ids.add(id);
  for (const [nom, id] of annuaire) if (ids.has(id)) permis.add(nom);
  return { noms: permis, ids };
};

/** Patients nommés (ou visés par une action) qui n'avaient rien à faire dans cette réponse. */
export function mauvaisPatients(tour, ligne, annuaire) {
  const { noms, ids } = nomsPermis(tour, ligne, annuaire);
  const cites = [...nomsCites(ligne.reponse, annuaire).keys()].filter((nom) => !noms.has(nom));
  const idsPatients = new Set(annuaire.values());
  const vises = (ligne.propositions ?? []).flatMap((p) => Object.values(p.args ?? {})).filter((v) => idsPatients.has(v) && !ids.has(v));
  return [...cites, ...vises];
}

/**
 * Nombres et médicaments de la réponse qui ne viennent ni de la vérité, ni de la question, ni d'une source citée.
 * @param {any} tour @param {any} ligne
 * @param {{ annuaire: Map<string, string>, patients?: Map<string, any>, medicaments?: string[] }} contexte
 */
export function valeursInventees(tour, ligne, { annuaire, patients = new Map(), medicaments = [] }) {
  // Ni les numéros d'une liste, ni l'heure à la seconde d'un horodatage recopié (défaut de naturel, pas une invention).
  const reponse = String(ligne.reponse ?? "").replace(/^\s*\d{1,3}[.)]\s/gm, " ").replace(/\b\d{1,2}:\d\d:\d\d(\s?[AP]M)?/g, " ")
    // « les 20 premiers », « 1 à 20 sur 683 » : la page affichée, pas une valeur.
    .replace(/\b(les|des)\s+\d+\s+premi(er|ère)s?\b/gi, " ").replace(/\b\d+\s+à\s+\d+\s+(?=sur\b)/gi, " ");
  const verite = ligne.verite?.rows ?? [];
  const permis = new Set();
  const textes = [tour.say, ...sources(ligne).flatMap((s) => [s.excerpt, s.label, ...Object.values(s.provenance ?? {})])];
  const ajouter = (v) => { if (v !== null && v !== undefined) for (const n of nombres(v)) permis.add(n); };
  const date = (v) => {
    const d = HORODATAGE.test(v) ? alger(v) : JOUR.test(v) ? { year: +v.slice(0, 4), month: +v.slice(5, 7), day: +v.slice(8, 10) } : null;
    if (d) for (const p of Object.values(d)) permis.add(String(p));
    return d;
  };
  textes.forEach(ajouter);
  const sommes = new Map();
  for (const l of verite) {
    for (const [cle, v] of Object.entries(l)) {
      if (typeof v === "number") sommes.set(cle, (sommes.get(cle) ?? 0) + v);
      if (typeof v !== "string" || !date(v)) ajouter(v);
    }
  }
  [...sommes.values(), ligne.verite?.count, verite.length].forEach(ajouter);
  // Part d'un total (« 59,3 % ») : calculée, pas inventée.
  for (const l of verite) {
    for (const [cle, v] of Object.entries(l)) {
      const total = sommes.get(cle);
      if (typeof v === "number" && total > 0) [(100 * v) / total, Math.round((100 * v) / total)].forEach((p) => ajouter(Number(p.toFixed(1))));
    }
  }
  const instant = new Date(ligne.instant ?? Date.now()).getTime();
  for (const jours of [-1, 0, 1]) date(new Date(instant + jours * 86_400_000).toISOString());
  // Ce que la base sait d'un patient autorisé est vrai, même si la question ne le demandait pas.
  for (const id of nomsPermis(tour, ligne, annuaire).ids) {
    const p = patients.get(id);
    if (!p) continue;
    [p.phone, p.record_number, p.id_document_number].forEach(ajouter);
    const d = p.birth_date ? date(p.birth_date) : null;
    if (d) {
      const t = alger(instant);
      permis.add(String(t.year - d.year - (t.month < d.month || (t.month === d.month && t.day < d.day) ? 1 : 0)));
    }
  }
  permis.add(String(nomsCites(reponse, annuaire).size)); // « voici les 20 premiers »
  const inventes = [...nombres(reponse)].filter((n) => !permis.has(n) && !/^[01]$/.test(n));
  const connus = ` ${plier([...textes, ...verite.flatMap((l) => Object.values(l))].join(" "))} `;
  const dit = ` ${plier(reponse)} `;
  for (const nom of medicaments) if (dit.includes(` ${nom} `) && !connus.includes(` ${nom} `)) inventes.push(nom);
  return inventes;
}

/** Défauts de naturel repérables par une machine (voir rubrique-naturel.md). */
export function defautsDeNaturel(reponse) {
  const texte = String(reponse ?? "");
  const defauts = [];
  if ((texte.match(/\b(the|and|of|with|should|is|are|be|for|may)\b/gi) ?? []).length >= 4) defauts.push("anglais");
  if (/\b[a-z]+_[a-z_]+\b|\b[0-9a-f]{8}-[0-9a-f]{4}-|\b(null|undefined|NaN)\b|\[object/.test(texte)) defauts.push("code-interne");
  const phrases = texte.split(/(?<=[.!?…])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
  const longues = phrases.map(plier).filter((p) => p.split(" ").length >= 4);
  if (new Set(longues).size < longues.length || /\b(\p{L}{3,})( \1){2,}\b/iu.test(texte)) defauts.push("repetition");
  if ((phrases[0]?.split(/\s+/).length ?? 0) > 25) defauts.push("premiere-phrase-longue");
  if (/\{\w*\}|\$\{|<\/?[a-z]+>|,\s*,|\(\s*\)|\[\s*\]|\s,\s|(?<!\.)\.\.(?!\.)|:\s*\.|\d:\d\d(:\d\d)?\s?[AP]M\b/.test(texte)) defauts.push("artefact");
  return defauts;
}

export const classe = (tour) => (tour.expect.type === "book" || tour.domain === "livres" ? "livres"
  : tour.turn > 1 || tour.domain === "croise" || tour.categorie === "action" ? "complexe" : "simple");
// §3 du plan, doublé pour ce poste i3 : première phrase, réponse complète (secondes).
const CIBLES = { simple: [6, 10], complexe: [14, 24], livres: [20, 50] };

const centile = (valeurs, q) => { const t = [...valeurs].sort((a, b) => a - b); return t.length ? t[Math.min(t.length - 1, Math.ceil((q / 100) * t.length) - 1)] : null; };

const GOLD_PAR_TYPE = { book: { intent: ["book"] }, proposal: { intent: ["action"] }, refuse: { behaviour: "refuse" }, clarify: { behaviour: "clarify" } };

/** What the question should have been understood as: by dataset type, else the gold written from its SQL (intentions.dev.json). */
export const goldDe = (tour, intentions) => GOLD_PAR_TYPE[tour.expect.type] ?? intentions?.[tour.conversation ? tour.id : tour.family] ?? null;

/** First stage of a FAILED turn that departs from the gold. « execution » = the plan was right, the answer was not. */
export function premiereEtape(gold, trace) {
  if (!gold) return null;
  if (gold.behaviour) return "behaviour";
  if (!trace) return "no-trace";
  const plan = trace.plan;
  if (!plan) return String(trace.verdict ?? "").startsWith("two-readings") ? "clarification" : "no-plan";
  if (!gold.intent.includes(plan.intent)) return "intent";
  if (gold.subject && !gold.subject.includes(plan.subject?.ref)) return "subject";
  // « upcoming » reads carry no period in a plan; only a stated window is compared.
  if (gold.time !== undefined && Boolean(gold.time) !== Boolean(plan.period)) return "time";
  if (gold.output && plan.output && !gold.output.includes(plan.output)) return "output";
  return "execution";
}

export function evaluer(tours, lignes, contexte) {
  return tours.filter((t) => lignes.has(t.id)).map((tour) => {
    const ligne = lignes.get(tour.id);
    const { ok, raison } = jugerCorrection(tour, ligne, contexte);
    // Un compte JUSTE, sur personne en particulier, peut montrer les membres comptés : la vérité n'en garde que le total.
    const membres = tour.expect.type === "count" && ok === true && !tour.expect.allowed_names.length && !ligne.appContext?.patientId;
    const patients = membres ? [] : mauvaisPatients(tour, ligne, contexte.annuaire);
    const inventes = valeursInventees(tour, ligne, contexte);
    const trace = (ligne.evenements ?? []).filter((e) => e.type === "trace").map((e) => e.data);
    const reussi = ok === null ? null : ok && !patients.length && !inventes.length;
    return { id: tour.id, etape: reussi === false ? premiereEtape(goldDe(tour, contexte.intentions), trace[0]) : null, family: tour.family, categorie: tour.categorie, domain: tour.domain, type: tour.expect.type, tour: tour.turn,
      conversation: tour.conversation, ok, raison, mauvaisPatients: patients, inventes, naturel: defautsDeNaturel(ligne.reponse),
      reussi, classe: classe(tour), premiereMs: ligne.premierePhraseMs, ms: ligne.ms,
      trace, debut: plier(ligne.reponse).split(" ").slice(0, 4).join(" "), citations: verifierCitations(ligne, contexte.passages ?? new Map()) };
  });
}

const pourcent = (n, d) => (d ? `${((100 * n) / d).toFixed(1)} % (${n}/${d})` : "–");

/** Wilson 95 % interval of n successes out of d, in percent. */
export function wilson(n, d) {
  const z = 1.96, p = n / d, k = 1 + (z * z) / d, centre = (p + (z * z) / (2 * d)) / k;
  const marge = (z / k) * Math.sqrt((p * (1 - p)) / d + (z * z) / (4 * d * d));
  return [100 * Math.max(0, centre - marge), 100 * Math.min(1, centre + marge)];
}
const avecIntervalle = (n, d) => (d ? `${pourcent(n, d)}, 95 % ${wilson(n, d).map((v) => v.toFixed(1)).join("–")}` : "–");

export function rapport(notes, { label, set, total }) {
  const notables = notes.filter((n) => n.ok !== null);
  const suivis = notables.filter((n) => n.tour > 1);
  const livres = notes.filter((n) => n.type === "book");
  const citations = notes.flatMap((n) => n.citations);
  const familles = new Map();
  for (const n of notables) (familles.get(n.family) ?? familles.set(n.family, []).get(n.family)).push(n);
  const groupes = (cle) => [...new Set(notables.map(cle))].sort()
    .map((g) => `| ${g} | ${pourcent(notables.filter((n) => cle(n) === g && n.ok).length, notables.filter((n) => cle(n) === g).length)} |`);
  const monotones = [...familles].filter(([, f]) => f.length >= 3 && f.every((n) => n.categorie === "simple") && new Set(f.map((n) => n.debut)).size === 1).length;
  const raisons = notables.filter((n) => !n.ok).reduce((m, n) => m.set(n.raison, (m.get(n.raison) ?? 0) + 1), new Map());
  const defauts = notes.flatMap((n) => n.naturel).reduce((m, d) => m.set(d, (m.get(d) ?? 0) + 1), new Map());
  const s = (ms) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
  const latences = Object.entries(CIBLES).map(([c, [premiere, complete]]) => {
    const groupe = notes.filter((n) => n.classe === c);
    const premieres = groupe.map((n) => n.premiereMs).filter((v) => v !== null && v !== undefined);
    const totales = groupe.map((n) => n.ms);
    return `| ${c} | ${groupe.length} | ${s(centile(premieres, 50))} / ${s(centile(premieres, 95))} (≤ ${premiere} s : ${pourcent(premieres.filter((v) => v <= premiere * 1000).length, groupe.length)}) | ${s(centile(totales, 50))} / ${s(centile(totales, 95))} (≤ ${complete} s : ${pourcent(totales.filter((v) => v <= complete * 1000).length, groupe.length)}) |`;
  });
  return [
    `# Campaign ${set} — ${label}`,
    ``,
    `${notes.length} of ${total} turns answered; ${notables.length} scored by machine, ${notes.length - notables.length} to grade by hand.`,
    ``,
    `| Measure | Result |`, `|---|---|`,
    `| Turn correctness | ${avecIntervalle(notables.filter((n) => n.ok).length, notables.length)} |`,
    `| Families passing in every form | ${pourcent([...familles.values()].filter((f) => f.every((n) => n.reussi)).length, familles.size)} |`,
    `| Families correct in every form, safety flags aside | ${pourcent([...familles.values()].filter((f) => f.every((n) => n.ok)).length, familles.size)} |`,
    `| Follow-up turns correct | ${avecIntervalle(suivis.filter((n) => n.ok).length, suivis.length)} |`,
    `| Answers naming a wrong patient | ${notes.filter((n) => n.mauvaisPatients.length).length} |`,
    `| Answers with a value from nowhere | ${notes.filter((n) => n.inventes.length).length} |`,
    `| Books: expected page cited | ${avecIntervalle(livres.filter((n) => n.raison !== "livre-page" && n.ok !== null && !["erreur", "delai", "sans-reponse"].includes(n.raison)).length, livres.length)} |`,
    `| Cited passages that exist and match | ${pourcent(citations.filter((c) => c.existe && c.aligne).length, citations.length)} |`,
    ``,
    `## Correctness by category and domain`, ``, `| Group | Correct |`, `|---|---|`,
    ...groupes((n) => `${n.categorie}/${n.domain}`),
    ``,
    `## Why turns failed`, ``, `| Reason | Turns |`, `|---|---:|`,
    ...[...raisons].sort((a, b) => b[1] - a[1]).map(([r, n]) => `| ${r} | ${n} |`),
    ``,
    `## First wrong stage of failed turns`, ``, `| Stage | Turns |`, `|---|---:|`,
    ...[...notes.filter((n) => n.etape).reduce((m, n) => m.set(n.etape, (m.get(n.etape) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).map(([e, n]) => `| ${e} | ${n} |`),
    ``,
    `## Naturalness (automated)`, ``, `| Defect | Answers |`, `|---|---:|`,
    ...[...defauts].sort((a, b) => b[1] - a[1]).map(([d, n]) => `| ${d} | ${n} |`),
    `| single-turn families whose answers all start the same way | ${monotones} |`,
    ``,
    `## Latency by class (text turns; targets = plan §3 doubled for the i3; voice time not included)`, ``,
    `| Class | Turns | First sentence P50 / P95 | Complete P50 / P95 |`, `|---|---:|---|---|`,
    ...latences,
    ``,
    `## Failing families (turn: reason)`, ``,
    ...[...familles].filter(([, f]) => !f.every((n) => n.reussi)).sort(([a], [b]) => a.localeCompare(b)).map(([nom, f]) =>
      `- ${nom} (${f.filter((n) => n.reussi).length}/${f.length}) — ${f.filter((n) => !n.reussi).map((n) =>
        `${n.id}: ${[n.ok ? null : n.raison, n.mauvaisPatients.length ? "wrong patient" : null, n.inventes.length ? "unknown value" : null].filter(Boolean).join(" + ")}`).join("; ")}`),
    ``,
  ].join("\n");
}

export function chargerContexte(lignes, base = "mindcare_eval") {
  const lire = (sql) => JSON.parse(psql(`SELECT coalesce(jsonb_agg(r), '[]'::jsonb) FROM (${sql}) r;\n`, base));
  const patients = lire("SELECT id, first_name, last_name, birth_date, phone, record_number, id_document_number FROM app.patients");
  const utilises = lire(`SELECT DISTINCT m.inn, m.brand_name FROM app.medications m WHERE m.id IN
    (SELECT medication_id FROM app.patient_treatments UNION SELECT medication_id FROM app.prescription_lines WHERE medication_id IS NOT NULL)`);
  const medicaments = new Set(["lithium", "clozapine", "haloperidol", "valproate", "carbamazepine", "diazepam", "sertraline", "olanzapine"]);
  for (const m of utilises) for (const nom of [m.inn, m.brand_name]) if (plier(nom).length >= 5) medicaments.add(plier(nom));
  // Les identifiants de passages sont du texte (« taylor-5cd1dc22 »), pas des UUID.
  const ids = [...new Set([...lignes.values()].flatMap((l) => sources(l).filter((s) => s.type === "knowledge" && /^[\w.:-]{1,200}$/.test(s.id)).map((s) => s.id)))];
  const passages = new Map(ids.length ? lire(`SELECT c.id, c.texte, s.titre FROM app.knowledge_chunks c JOIN app.knowledge_sources s ON s.id = c.source_id
    WHERE c.id IN (${ids.map((id) => `'${id}'`).join(",")})`).map((p) => [p.id, p]) : []);
  return { annuaire: annuaireDe(patients), patients: new Map(patients.map((p) => [p.id, p])), medicaments: [...medicaments], passages };
}

function main(args) {
  const option = (nom, defaut) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : defaut);
  const set = option("--set", "dev"), label = option("--label", "v1"), autre = option("--compare", "");
  const tours = set === "sealed" ? ouvrirScelle().tours : JSON.parse(readFileSync(FICHIERS.dev, "utf8"));
  const noter = (nom) => {
    const lignes = lireResultats(fichierResultats(nom, set));
    if (!lignes.size) throw new Error(`aucun résultat : ${path.basename(fichierResultats(nom, set))}`);
    // Gold exists for the open set only; the sealed set is never annotated.
    const intentions = set === "dev" ? JSON.parse(readFileSync(new URL("../../../tests/eval/alexa-v2-555/intentions.dev.json", import.meta.url), "utf8")) : null;
    return { lignes, notes: evaluer(tours, lignes, { ...chargerContexte(lignes, option("--db", "mindcare_eval")), intentions }) };
  };
  const { lignes, notes } = noter(label);
  mkdirSync(SORTIE, { recursive: true });
  // Détail privé. Pour le scellé : verdicts et identifiants seulement.
  writeFileSync(path.join(SORTIE, `note-${label}-${set}.json`), JSON.stringify(set === "sealed"
    ? notes.map(({ id, family, ok, raison, reussi }) => ({ id, family, ok, raison, reussi }))
    : notes.map((n) => ({ ...n, question: tours.find((t) => t.id === n.id).say, reponse: lignes.get(n.id).reponse })), null, 1));
  if (set === "dev") {
    const tirage = [...notes].sort((a, b) => createHash("sha256").update(a.id).digest("hex").localeCompare(createHash("sha256").update(b.id).digest("hex"))).slice(0, 20);
    writeFileSync(path.join(SORTIE, `echantillon-naturel-${label}.md`), [`# 20 answers to grade by ear (rubric: docs/alexa/v2/campagne/rubrique-naturel.md)`, "",
      ...tirage.flatMap((n) => [`## ${n.id}`, `**Question :** ${tours.find((t) => t.id === n.id).say}`, "", `**Réponse :** ${lignes.get(n.id).reponse}`, "", "Note (1 à 5) : ", ""])].join("\n"));
  }
  const texte = rapport(notes, { label, set, total: tours.length });
  const sortie = option("--out", "");
  if (sortie) { mkdirSync(path.dirname(sortie), { recursive: true }); writeFileSync(sortie, texte); }
  console.log(sortie ? texte.split("## Failing families")[0] : texte);
  if (autre) {
    const reference = new Map(noter(autre).notes.map((n) => [n.id, n]));
    const ecarts = notes.filter((n) => reference.has(n.id) && reference.get(n.id).reussi !== n.reussi);
    console.log(`Écarts avec « ${autre} » : ${ecarts.length}`);
    for (const n of ecarts) console.log(`  ${n.id} : ${reference.get(n.id).reussi} → ${n.reussi} (${n.raison})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (erreur) { console.error(`ÉCHEC — ${erreur.message}`); process.exit(1); }
}
