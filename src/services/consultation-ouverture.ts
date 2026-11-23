/**
 * L'ouverture de la consultation en UN aller-retour (`app.get_consultation_workspace`,
 * migration 231) — 06-PERF-BUDGET.md §3 : « un écran = un appel serveur ».
 *
 * La porte compose les portes d'origine avec les droits de l'appelante ; ce service
 * ne fait que convertir ses parties avec les MÊMES convertisseurs que les services
 * d'origine (`versConsultation`, `analyseDepuisLigne`, `paiementDepuisLigne`,
 * `espaceTravailDepuisBrut`) : une forme inattendue est refusée de la même façon
 * dans les deux chemins.
 *
 * Une partie `undefined` signifie « non fournie » : l'appelant la lit alors par sa
 * porte d'origine, avec sa propre gestion d'erreur. Cela couvre trois cas :
 *   · une lecture secondaire en échec (`indisponibles` côté SQL) ;
 *   · la porte absente (application déployée avant la migration 231) ;
 *   · une séance sans dossier rattaché.
 * L'ouverture ne peut donc ni masquer un refus, ni être plus fragile que cinq appels.
 */
import { db } from "./db";
import { getConsultation, versConsultation, type Consultation, type ConsultationRow } from "./consultations";
import { logFieldsFor } from "./errors";
import { paiementDepuisLigne, type Paiement } from "./finance";
import { analyseDepuisLigne, type AnalyseEnregistreeRow, type AnalyseSeance } from "./jarvis";
import { log } from "./log";
import { espaceTravailDepuisBrut, type PatientWorkspace } from "./patients";
import { err, ok, type Result } from "./result";

export interface OuvertureConsultation {
  /** `null` = introuvable OU hors périmètre (ADR-003 : volontairement indiscernables). */
  readonly seance: Consultation | null;
  /** `undefined` = non fournie, à lire par `chargerAnalyse`. `null` = aucune analyse. */
  readonly analyse?: AnalyseSeance | null;
  /** `undefined` = non fourni, à lire par `getConsultationPayment`. `null` = aucun paiement. */
  readonly paiement?: Paiement | null;
  /** `undefined` = non fourni, à lire par `getPatientWorkspace`. `null` = domaine inaccessible. */
  readonly dossier?: PatientWorkspace | null;
}

function estObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function getOuvertureConsultation(id: string): Promise<Result<OuvertureConsultation>> {
  const result = await db().rpc<unknown>("get_consultation_workspace", { p_id: id });

  if (!result.ok) {
    // Porte absente ou en échec : on retombe sur le chemin d'origine, qui dira l'erreur réelle.
    log.error("consultation.ouverture", logFieldsFor(result.error));
    const seule = await getConsultation(id);
    return seule.ok ? ok({ seance: seule.data }) : err(seule.error);
  }

  const brut = result.data[0];
  if (!estObjet(brut) || !("consultation" in brut)) {
    const seule = await getConsultation(id);
    return seule.ok ? ok({ seance: seule.data }) : err(seule.error);
  }

  const ligne = brut["consultation"];
  if (ligne === null || ligne === undefined) return ok({ seance: null });

  const indisponibles = new Set(
    Array.isArray(brut["indisponibles"]) ? brut["indisponibles"].filter((x): x is string => typeof x === "string") : [],
  );

  // Détails de travail : s'ils manquent, on les lit seuls (mêmes erreurs qu'avant).
  let seance: Consultation;
  if ("session_details" in brut && !indisponibles.has("session_details")) {
    seance = versConsultation(ligne as ConsultationRow, brut["session_details"]);
  } else {
    const seule = await getConsultation(id);
    if (!seule.ok) return err(seule.error);
    if (seule.data === null) return ok({ seance: null });
    seance = seule.data;
  }

  const partie = (cle: string): boolean => cle in brut && !indisponibles.has(cle);

  let dossier: PatientWorkspace | null | undefined;
  if (partie("workspace")) {
    const conv = espaceTravailDepuisBrut(brut["workspace"]);
    // Un dossier illisible n'est pas fourni : la page le relit et affiche SA propre erreur.
    if (conv.ok) dossier = conv.data;
  }

  return ok({
    seance,
    ...(partie("analysis") ? { analyse: analyseDepuisLigne(brut["analysis"] === null ? undefined : (brut["analysis"] as AnalyseEnregistreeRow)) } : {}),
    ...(partie("payment")
      ? { paiement: brut["payment"] === null ? null : paiementDepuisLigne(brut["payment"] as Parameters<typeof paiementDepuisLigne>[0]) }
      : {}),
    ...(dossier === undefined ? {} : { dossier }),
  });
}
