/**
 * Bibliothèque de phrases et de modèles de note de la praticienne.
 *
 * Logique PURE (aucune lecture de dossier, aucun réseau) + un adaptateur
 * `localStorage`. La cible « en base » est décrite dans
 * `docs/consultation-redesign-v2/PROPOSITION-PHRASES-EN-BASE.md` : elle se
 * branchera derrière `StockagePhrases` sans toucher les composants.
 */
import { z } from "zod";

import type { ChampSoap } from "@/services/consultations";

export const RUBRIQUES = ["subjective", "objective", "assessment", "plan"] as const satisfies readonly ChampSoap[];
export const LONGUEUR_MAX_PHRASE = 400;

const schemaRubrique = z.enum(RUBRIQUES);
const schemaPhrase = z.object({
  id: z.string().min(1).max(64),
  rubrique: schemaRubrique,
  texte: z.string().trim().min(1).max(LONGUEUR_MAX_PHRASE),
  usages: z.number().int().min(0).default(0),
});
const schemaModele = z.object({
  id: z.string().min(1).max(64),
  titre: z.string().trim().min(1).max(80),
  champs: z.object({
    subjective: z.string().max(2000).optional(),
    objective: z.string().max(2000).optional(),
    assessment: z.string().max(2000).optional(),
    plan: z.string().max(2000).optional(),
  }),
  usages: z.number().int().min(0).default(0),
});
const schemaBibliotheque = z.object({
  version: z.literal(2).default(2),
  phrases: z.array(schemaPhrase).max(500),
  modeles: z.array(schemaModele).max(100),
});

export type Phrase = z.infer<typeof schemaPhrase>;
export type Modele = z.infer<typeof schemaModele>;
export interface Bibliotheque {
  readonly phrases: readonly Phrase[];
  readonly modeles: readonly Modele[];
}

export interface StockagePhrases {
  lire(): Bibliotheque;
  ecrire(bibliotheque: Bibliotheque): void;
}

export const BIBLIOTHEQUE_VIDE: Bibliotheque = { phrases: [], modeles: [] };

/** Minuscules sans accents : « Anxiété » se trouve en tapant « anxi ». */
export function normaliser(texte: string): string {
  return texte.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr");
}

export function filtrer<T>(items: readonly T[], requete: string, texte: (item: T) => string): T[] {
  const q = normaliser(requete.trim());
  return q === "" ? [...items] : items.filter((item) => normaliser(texte(item)).includes(q));
}

/** Les plus utilisées d'abord ; à égalité, l'ordre choisi par la praticienne. */
export function classerParUsage<T extends { readonly usages: number }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.usages - a.item.usages || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * Le « / » en cours de frappe : un « / » en début de texte ou après un blanc,
 * suivi de caractères sans blanc, jusqu'au curseur. Une URL ou « et/ou »
 * ne déclenche rien.
 */
export function declencheurSlash(
  texte: string,
  curseur: number,
): { readonly debut: number; readonly requete: string } | null {
  const avant = texte.slice(0, curseur);
  const debut = avant.lastIndexOf("/");
  if (debut < 0) return null;
  const requete = avant.slice(debut + 1);
  if (/\s/u.test(requete)) return null;
  if (debut > 0 && !/\s/u.test(avant.charAt(debut - 1))) return null;
  return { debut, requete };
}

export interface ContexteVariables {
  readonly prenom?: string | null;
  readonly date: string;
  readonly age?: number | null;
}

/**
 * Variables réelles seulement. Une valeur inconnue laisse la balise visible
 * (`{age}`) : jamais de valeur inventée dans une note clinique.
 */
export function resoudreVariables(texte: string, ctx: ContexteVariables): string {
  const valeurs: Record<string, string | null> = {
    prenom: ctx.prenom != null && ctx.prenom.trim() !== "" ? ctx.prenom.trim() : null,
    date: ctx.date,
    age: ctx.age != null ? String(ctx.age) : null,
  };
  return texte.replace(/\{(prenom|date|age)\}/g, (balise, nom: string) => valeurs[nom] ?? balise);
}

export function exporterBibliotheque(b: Bibliotheque): string {
  return JSON.stringify({ version: 2, phrases: b.phrases, modeles: b.modeles }, null, 2);
}

export function importerBibliotheque(
  json: string,
): { readonly ok: true; readonly bibliotheque: Bibliotheque } | { readonly ok: false } {
  try {
    const lu = schemaBibliotheque.safeParse(JSON.parse(json));
    return lu.success ? { ok: true, bibliotheque: { phrases: lu.data.phrases, modeles: lu.data.modeles } } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Ancien format `mindcare.cockpit.favoris` : { subjective: string[], … }. */
export function depuisAnciensFavoris(brut: unknown, nouvelId: () => string): Bibliotheque {
  if (typeof brut !== "object" || brut === null) return BIBLIOTHEQUE_VIDE;
  const phrases: Phrase[] = [];
  for (const rubrique of RUBRIQUES) {
    const liste = (brut as Record<string, unknown>)[rubrique];
    if (!Array.isArray(liste)) continue;
    for (const texte of liste) {
      if (typeof texte === "string" && texte.trim() !== "") {
        phrases.push({ id: nouvelId(), rubrique, texte: texte.trim().slice(0, LONGUEUR_MAX_PHRASE), usages: 0 });
      }
    }
  }
  return { phrases, modeles: [] };
}

const CLE = "mindcare.cockpit.phrases.v2";
const CLE_ANCIENNE = "mindcare.cockpit.favoris";

const nouvelIdLocal = (): string => globalThis.crypto.randomUUID();

/** Stockage par poste : perdu si le profil du navigateur est effacé (voir la proposition en base). */
export const stockageLocal: StockagePhrases = {
  lire() {
    if (typeof window === "undefined") return BIBLIOTHEQUE_VIDE;
    try {
      const v2 = window.localStorage.getItem(CLE);
      if (v2 !== null) {
        const lu = importerBibliotheque(v2);
        return lu.ok ? lu.bibliotheque : BIBLIOTHEQUE_VIDE;
      }
      const ancien = window.localStorage.getItem(CLE_ANCIENNE);
      return ancien === null ? BIBLIOTHEQUE_VIDE : depuisAnciensFavoris(JSON.parse(ancien) as unknown, nouvelIdLocal);
    } catch {
      return BIBLIOTHEQUE_VIDE;
    }
  },
  ecrire(b) {
    try {
      window.localStorage.setItem(CLE, exporterBibliotheque(b));
    } catch {
      // Stockage indisponible : la bibliothèque vit en mémoire de session.
    }
  },
};

export function nouvelId(): string {
  return nouvelIdLocal();
}
