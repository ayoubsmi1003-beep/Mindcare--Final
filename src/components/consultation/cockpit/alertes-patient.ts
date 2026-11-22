import type { PatientWorkspace } from "@/services/patients";

/**
 * Alertes cliniques FACTUELLES, calculées uniquement à partir du dossier déjà
 * lu (`get_patient_workspace`) : aucune lecture de plus, aucune inférence.
 * Chaque alerte cite la donnée qui la déclenche.
 */
export interface AlertePatient {
  readonly cle: string;
  readonly texte: string;
}

function jourDe(iso: string): number {
  const [a, m, j] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(a ?? 1970, (m ?? 1) - 1, j ?? 1) / 86_400_000;
}

function dateFr(iso: string): string {
  const [a, m, j] = iso.slice(0, 10).split("-");
  return `${j ?? ""}/${m ?? ""}/${a ?? ""}`;
}

export function calculerAlertes(
  dossier: Pick<PatientWorkspace, "traitementsV2" | "clinique">,
  options: {
    /** « AAAA-MM-JJ » du jour, en Africa/Algiers (calculé par l'appelant). */
    readonly aujourdhui: string;
    readonly noteNonSignee: boolean;
    /** Jours avant l'échéance d'un traitement à partir desquels on prévient. */
    readonly seuilRenouvellement?: number;
  },
): readonly AlertePatient[] {
  const alertes: AlertePatient[] = [];
  const seuil = options.seuilRenouvellement ?? 7;
  const jour = jourDe(options.aujourdhui);

  for (const t of dossier.traitementsV2?.actifs ?? []) {
    const nom = t.brandName ?? t.medicationRaw ?? t.inn ?? "Traitement";
    if (t.dose === null || t.dose.trim() === "") {
      alertes.push({ cle: `dose:${t.id}`, texte: `${nom} : dose non renseignée` });
    }
    if (t.endDate !== null) {
      const reste = jourDe(t.endDate) - jour;
      if (reste < 0) {
        alertes.push({ cle: `fin:${t.id}`, texte: `${nom} : échéance dépassée (${dateFr(t.endDate)})` });
      } else if (reste <= seuil) {
        alertes.push({ cle: `fin:${t.id}`, texte: `${nom} : renouvellement à prévoir avant le ${dateFr(t.endDate)}` });
      }
    }
  }

  for (const e of dossier.clinique?.echelles ?? []) {
    if (e.delta !== null && e.delta > 0 && e.precedent !== null) {
      alertes.push({
        cle: `echelle:${e.scaleCode}`,
        texte: `${e.scaleName} : +${String(e.delta)} point(s) depuis le ${dateFr(e.precedent.date)}`,
      });
    }
  }

  if ((dossier.traitementsV2?.enPause.length ?? 0) > 0) {
    alertes.push({ cle: "pause", texte: `${String(dossier.traitementsV2?.enPause.length ?? 0)} traitement(s) en pause` });
  }

  if (options.noteNonSignee) alertes.push({ cle: "note", texte: "Note de séance non signée" });

  return alertes;
}
