/**
 * Lecture automatique des réponses texte d'Alexa — spécification du
 * 2026-10-24 (`docs/superpowers/specs/2026-10-24-alexa-voice-design.md`
 * §2.4, §5, §5b).
 *
 * GLOBALE : chaque réponse texte se lit, mains-libres ON comme OFF.
 * Règles conservées :
 * · le corps de réponse seul est lisible (preuves, sources, cartes,
 *   statuts, erreurs et interruptions exclus — décidé par l'appelant via
 *   le texte qu'il passe, comme la lecture manuelle par bulle) ;
 * · la voix est locale: un texte à identité est lu comme les autres, sans
 *   franchir de fournisseur tiers ;
 * · jamais de lecture d'historique au chargement : seules les réponses
 *   arrivées APRÈS le montage sont candidates ;
 * · toute nouvelle demande coupe la lecture en cours (appelant : sur
 *   `envoi`, via `arreterLecture`) ;
 * · préférence muette persistée en `localStorage` (pas clinique, OK),
 *   défaut ON (réponse toujours à voix haute, demande du 2026-10-25).
 */

import { alexa } from "@/i18n/alexa";
import type { AlexaAnswerBlock } from "@/shared/alexa/answer-links";
import { paroleDiscrete, reponseInachevee } from "@/shared/alexa/parole";
import type { AlexaSource } from "@/shared/alexa/turn";

export interface CandidatLectureAuto {
  readonly id: string;
  readonly role: "humain" | "jarvis" | "systeme";
  readonly texte: string;
  readonly porteUneIdentite?: boolean;
  readonly alexaBlocks?: readonly AlexaAnswerBlock[];
  readonly alexaSources?: readonly AlexaSource[];
  readonly alexaParts?: readonly { readonly status: string }[];
  readonly interrompu?: boolean;
  /** Statut terminal du tour natif : seul `completed` est lisible. */
  readonly alexaStatus?: string;
  /** A voice loop already spoke this turn; the UI must not play it twice. */
  readonly dejaParlee?: boolean;
}

const CLE_PREFERENCE = "mindcare.alexa.lecture-auto";
const abonnesPreference = new Set<(active: boolean) => void>();

/** Préférence persistée. Défaut ON : Alexa répond toujours à voix haute. */
export function lirePreferenceLectureAuto(): boolean {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return true;
  try {
    return window.localStorage.getItem(CLE_PREFERENCE) !== "0";
  } catch {
    return true;
  }
}

export function definirPreferenceLectureAuto(active: boolean): void {
  if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
    try {
      window.localStorage.setItem(CLE_PREFERENCE, active ? "1" : "0");
    } catch {
      // Préférence seule : un stockage indisponible ne bloque pas la lecture.
    }
  }
  for (const abonne of abonnesPreference) abonne(active);
}

/**
 * Le lecteur global vit dans `BootVoix`, le bouton muet dans `FilJarvis` :
 * sans abonnement, couper le son dans le panneau laisserait le lecteur global
 * parler. Le fait est publié, pas supposé.
 */
export function abonnerPreferenceLectureAuto(abonne: (active: boolean) => void): () => void {
  abonnesPreference.add(abonne);
  abonne(lirePreferenceLectureAuto());
  return () => {
    abonnesPreference.delete(abonne);
  };
}

export type VolumeVoix = "fort" | "normal" | "doux";
export const VOLUMES_VOIX: readonly VolumeVoix[] = ["fort", "normal", "doux"];
const CLE_VOLUME = "mindcare:alexa:volume-voix";
const GAINS: Record<VolumeVoix, number> = { fort: 1.6, normal: 1, doux: 0.5 };

/** Réglage de confort propre à ce poste. Défaut : fort. */
export function lireVolumeVoix(): VolumeVoix {
  try {
    const lu = window.localStorage.getItem(CLE_VOLUME);
    return VOLUMES_VOIX.find((v) => v === lu) ?? "fort";
  } catch {
    return "fort";
  }
}

export function definirVolumeVoix(volume: VolumeVoix): void {
  try {
    window.localStorage.setItem(CLE_VOLUME, volume);
  } catch {
    // Préférence seule : sans stockage, la voix reste au volume par défaut.
  }
}

/**
 * Applique le volume au WAV PCM16 lui-même (aucun AudioContext qui, suspendu, rendrait la voix muette, et l'écho mesuré
 * par le micro suit le son réel). Les pointes sont arrondies et ne dépassent jamais -1 dBFS.
 */
export function reglerVolume(tampon: ArrayBuffer, volume: VolumeVoix = lireVolumeVoix()): ArrayBuffer {
  const gain = GAINS[volume];
  if (gain === 1 || tampon.byteLength <= 44) return tampon;
  const copie = tampon.slice(0), vue = new DataView(copie), genou = 0.63, plafond = 0.891;
  for (let o = 44; o + 1 < copie.byteLength; o += 2) {
    let v = (vue.getInt16(o, true) / 32768) * gain;
    const niveau = Math.abs(v);
    if (niveau > genou) v = Math.sign(v) * (genou + (plafond - genou) * Math.tanh((niveau - genou) / (plafond - genou)));
    vue.setInt16(o, Math.round(v * 32767), true);
  }
  return copie;
}

/**
 * Le texte que la voix dit pour ce tour, décidé AU MOMENT de lire : une réponse demandée avant la consultation, ou
 * relue depuis l'historique, est discrète elle aussi.
 */
export function texteALire(tour: CandidatLectureAuto): string {
  const consultation = typeof window !== "undefined" && window.location.pathname.startsWith("/consultation/");
  // Hors d'un tour Alexa (pas de sources), « aucune identité » n'est pas une preuve : on ne s'y fie pas.
  const texte = consultation
    ? paroleDiscrete(tour.alexaBlocks?.length ? tour.alexaBlocks : [{ text: tour.texte }], tour.alexaSources ?? [],
      tour.porteUneIdentite !== false || tour.alexaSources === undefined)
    : tour.texte;
  return reponseInachevee(tour.alexaStatus, tour.alexaParts, tour.alexaSources) ? `${texte} ${alexa.voixPartielle}` : texte;
}

/**
 * La réponse est-elle candidate à la lecture automatique ?
 * Pur et synchrone — testé sans micro ni réseau.
 */
export function fautLireAuto(
  tour: CandidatLectureAuto,
  opts: { readonly lectureAuto: boolean; readonly dejaLu: boolean; readonly conversationChargee: boolean },
): boolean {
  if (!opts.lectureAuto) return false;
  if (opts.dejaLu) return false;
  // Jamais d'historique au chargement : seules les réponses arrivées après
  // le montage du fil sont lues.
  if (!opts.conversationChargee) return false;
  if (tour.role !== "jarvis") return false;
  if (tour.interrompu === true) return false;
  // Toute réponse est lue (clarification, confirmation, incomplète ou échec, avec la mention d'inachèvement) ;
  // seul un tour annulé par la praticienne reste muet. `conversation.ts` porte le statut ; on ne le devine pas.
  if (tour.alexaStatus === "cancelled") return false;
  if (tour.dejaParlee === true) return false;
  // La synthèse est locale: un nom de dossier ne franchit plus de frontière
  // fournisseur. Il n'y a donc plus de raison de rendre la réponse muette.
  // Une réponse longue n'est plus tue non plus : `lireTexteLong` la découpe.
  const texte = tour.texte.trim();
  if (texte === "") return false;
  return true;
}

/**
 * Le dernier tour Jarvis qui n'appartient PAS à l'historique chargé et qui n'a
 * pas encore été lu. L'historique est identifié par ses IDs — jamais par le
 * moment où le chargement se termine : une réponse tapée pendant la requête
 * d'historique reste donc lisible.
 */
export function choisirTourAuto(
  tours: readonly CandidatLectureAuto[],
  idsHistoriques: ReadonlySet<string>,
  idsLus: ReadonlySet<string>,
  opts: { readonly lectureAuto: boolean; readonly conversationChargee: boolean },
): CandidatLectureAuto | null {
  for (let index = tours.length - 1; index >= 0; index -= 1) {
    const tour = tours[index];
    if (tour === undefined) continue;
    if (idsHistoriques.has(tour.id) || idsLus.has(tour.id)) continue;
    if (!fautLireAuto(tour, {
      lectureAuto: opts.lectureAuto,
      dejaLu: false,
      conversationChargee: opts.conversationChargee,
    })) continue;
    return tour;
  }
  return null;
}
