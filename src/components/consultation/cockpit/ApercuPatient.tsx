"use client";

import { dateCivile } from "@/components/patients/format";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import type { PatientWorkspace } from "@/services/patients";

import { calculerAlertes } from "./alertes-patient";

const t = frConsultationCockpit.apercu;

function dateCourte(iso: string): string {
  return dateCivile(iso.slice(0, 10)) ?? iso.slice(0, 10);
}

function Rubrique({ titre, children }: { readonly titre: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="m-0 font-ui text-label font-bold uppercase tracking-eyebrow text-ink-500">{titre}</h3>
      {children}
    </section>
  );
}

/**
 * Aperçu patient : ce qu'on veut voir d'un coup d'œil, UNIQUEMENT à partir du
 * dossier déjà lu au montage (aucune lecture de plus, aucune donnée inventée).
 * Une rubrique sans donnée dit pourquoi et comment la remplir.
 */
export function ApercuPatient({
  dossier,
  noteNonSignee,
  onVoirSeances,
}: {
  readonly dossier: PatientWorkspace;
  readonly noteNonSignee: boolean;
  readonly onVoirSeances: () => void;
}): React.JSX.Element {
  const aujourdhui = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers" }).format(new Date());
  const alertes = calculerAlertes(dossier, { aujourdhui, noteNonSignee });
  const derniere = dossier.clinique?.derniereConsultation ?? null;
  const prochain = dossier.agenda.prochainRendezVous;
  const actifs = dossier.traitementsV2?.actifs ?? [];
  const echelles = dossier.clinique?.echelles ?? [];

  return (
    <div className="flex flex-col gap-5">
      <Rubrique titre={t.alertes}>
        {alertes.length === 0 ? (
          <p className="m-0 font-ui text-label text-ink-500">{t.aucuneAlerte}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {alertes.map((a) => (
              <li
                key={a.cle}
                className="flex items-start gap-2 rounded-xl border border-attention bg-attention-bg px-3 py-2 font-ui text-label font-medium text-attention-ink"
              >
                <span aria-hidden="true" className="shrink-0">
                  ●
                </span>
                <span className="break-words">{a.texte}</span>
              </li>
            ))}
          </ul>
        )}
      </Rubrique>

      <Rubrique titre={t.derniere}>
        {derniere === null ? (
          <p className="m-0 font-ui text-label text-ink-500">{t.aucuneSeance}</p>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="m-0 break-words font-ui text-body font-semibold text-ink-900">
              {dateCourte(derniere.startedAt)}
              {derniere.practitionerName === null ? "" : ` · ${derniere.practitionerName}`}
            </p>
            <div>
              <button
                type="button"
                onClick={onVoirSeances}
                className="inline-flex min-h-target items-center font-ui text-label font-semibold text-action-700 underline-offset-4 outline-none hover:underline focus-visible:outline focus-visible:outline-action-600 focus-visible:outline-offset"
              >
                {t.lire}
              </button>
            </div>
          </div>
        )}
      </Rubrique>

      <Rubrique titre={t.prochain}>
        <p className="m-0 font-ui text-body text-ink-900">
          {prochain === null ? t.aucunRdv : `${dateCourte(prochain.startsAt)} · ${prochain.startsAt.slice(11, 16)}`}
        </p>
      </Rubrique>

      <Rubrique titre={t.traitements}>
        {actifs.length === 0 ? (
          <p className="m-0 font-ui text-label text-ink-500">{t.aucunTraitement}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {actifs.map((x) => (
              <li key={x.id} className="flex flex-col">
                <span className="break-words font-ui text-body font-semibold text-ink-900">
                  {x.brandName ?? x.medicationRaw ?? x.inn ?? ""}
                </span>
                <span className="font-ui text-label tabular-nums text-ink-500">
                  {[[x.dose, x.doseUnit].filter((m) => m !== null && m !== "").join(" "), `${t.depuis} ${dateCourte(x.startDate)}`]
                    .filter((m) => m !== "")
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Rubrique>

      <Rubrique titre={t.echelles}>
        {echelles.length === 0 ? (
          <p className="m-0 font-ui text-label text-ink-500">{t.aucuneEchelle}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {echelles.map((e) => (
              <li key={e.scaleCode} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="break-words font-ui text-body font-medium text-ink-900">{e.scaleName}</span>
                <span className="font-ui text-label tabular-nums text-ink-700">
                  {e.dernier.score === null ? "—" : String(e.dernier.score)}
                  {e.delta === null || e.delta === 0 ? "" : ` (${e.delta > 0 ? "+" : ""}${String(e.delta)})`}
                  {` · ${dateCourte(e.dernier.date)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Rubrique>
    </div>
  );
}
