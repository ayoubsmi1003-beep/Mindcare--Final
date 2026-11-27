"use client";

import type { ChampSoap } from "@/services/consultations";
import { useState } from "react";

import {
  BlocErreur,
  Bouton,
  EtatVide,
  Onglets,
  PanneauOnglet,
  PastilleIcone,
  SectionPliable,
  Squelette,
} from "@/components/ui";
import { PanneauHistorique } from "@/components/consultation/PanneauHistorique";
import { CourbeEchelles } from "@/components/consultation/cockpit/CourbeEchelles";
import { ApercuPatient } from "@/components/consultation/cockpit/ApercuPatient";
import { DepuisDerniere } from "@/components/consultation/cockpit/DepuisDerniere";
import { dateCivile } from "@/components/patients/format";
import { PanneauTraitements } from "@/components/patients/PanneauTraitements";
import { SuiviConsultation } from "@/components/suivi/SuiviConsultation";
import { fr } from "@/i18n/fr";
import { frConsultationCockpit } from "@/i18n/consultation-cockpit";
import type { PatientWorkspace } from "@/services/patients";

function dateCourte(iso: string): string {
  return dateCivile(iso.slice(0, 10)) ?? iso.slice(0, 10);
}

function AppercuTraitement({
  dossier,
  patientId,
  onRefresh,
}: {
  readonly dossier: PatientWorkspace;
  readonly patientId: string;
  readonly onRefresh: () => void;
}): React.JSX.Element {
  const cockpit = fr.consultation.cockpit;
  const [ouvert, setOuvert] = useState(false);
  const actif = dossier.traitementsV2?.actifs[0] ?? null;
  const total = dossier.traitementsV2?.totalActifs ?? 0;

  return (
    <div className="flex flex-col gap-3">
      {actif === null ? (
        <EtatVide message={cockpit.traitementVide} icone="traitements" />
      ) : (
        <div className="flex items-center gap-3">
          <PastilleIcone nom="traitements" ton="info" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="break-words font-ui text-body font-semibold text-ink-900">
              {actif.brandName ?? actif.medicationRaw ?? actif.inn ?? ""}
            </span>
            <span className="font-ui text-label tabular-nums text-ink-500">
              {[actif.dose, actif.doseUnit].filter((m) => m !== null).join(" ")}
              {total > 1 ? ` · +${String(total - 1)}` : ""}
              {" · "}
              {dateCourte(actif.startDate)}
            </span>
          </div>
        </div>
      )}
      <div>
        <Bouton rang="discret" onClick={() => setOuvert((v) => !v)} deploye={ouvert}>
          {cockpit.traitementModifier}
        </Bouton>
      </div>
      {ouvert ? (
        <PanneauTraitements
          traitements={dossier.traitements}
          traitementsV2={dossier.traitementsV2}
          patientId={patientId}
          onRefresh={onRefresh}
        />
      ) : null}
    </div>
  );
}

type OngletRail = "apercu" | "seances" | "traitements" | "echelles" | "suivi";

/**
 * Le tiroir patient — un contexte à la demande, pas une pile de cartes.
 *
 * Quatre onglets : Aperçu (alertes factuelles, tirées du dossier DÉJÀ lu),
 * Séances (liste compacte, lue seulement à l'ouverture de l'onglet : budget
 * d'ouverture de `06-PERF-BUDGET.md`), Traitements, Échelles. Replié ou
 * déplié, l'état est mémorisé par la page (`mindcare.cockpit.rail`).
 */
export function RailContexte({
  ouvert,
  onBasculer,
  dossier,
  erreurDossier,
  onCharger,
  onReessayer,
  patientId,
  consultationActuelleId,
  jarvis,
  onReprendre,
  noteNonSignee = false,
}: {
  readonly ouvert: boolean;
  readonly onBasculer: () => void;
  readonly dossier: PatientWorkspace | null | undefined;
  readonly erreurDossier: string | undefined;
  readonly onCharger: () => void;
  readonly onReessayer: () => void;
  readonly patientId: string | null;
  readonly consultationActuelleId: string;
  readonly jarvis: React.ReactNode;
  /** « Reprendre le plan » / « Copier » : insère dans la note en cours. */
  readonly onReprendre?: (champ: ChampSoap, texte: string) => void;
  readonly noteNonSignee?: boolean;
}): React.JSX.Element {
  const cockpit = fr.consultation.cockpit;
  const t = frConsultationCockpit.tiroir;
  const [onglet, setOnglet] = useState<OngletRail>("apercu");

  return (
    <aside aria-label={cockpit.railTitre} className="flex w-full flex-col gap-3">
      <div>
        <Bouton rang="discret" taille="compact" onClick={onBasculer} deploye={ouvert}>
          {ouvert ? cockpit.railReplier : cockpit.railDeplier}
        </Bouton>
      </div>
      {ouvert ? (
        <div className="flex flex-col gap-3">
          {erreurDossier !== undefined ? (
            <BlocErreur
              message={erreurDossier}
              action={<Bouton onClick={onReessayer}>{fr.actions.reessayer}</Bouton>}
            />
          ) : dossier === undefined ? (
            // UN SEUL GESTE DE CHARGEMENT : la bande patient porte l'état
            // partagé — le rail dit l'attente au lieu de la dupliquer.
            <div className="flex flex-col gap-2 rounded-2xl border border-dashed border-ink-300 bg-layer-surface p-4">
              <Squelette lignes={4} />
              <p className="m-0 font-ui text-body text-ink-500">{cockpit.railAttente}</p>
            </div>
          ) : dossier === null ? (
            <EtatVide message={cockpit.contexteInaccessible} icone="patients" />
          ) : (
            <section className="flex flex-col rounded-2xl border border-rule bg-card shadow-douce">
              <Onglets
                onglets={[
                  { cle: "rail-apercu", libelle: t.apercu },
                  { cle: "rail-seances", libelle: t.seances },
                  { cle: "rail-traitements", libelle: t.traitements },
                  { cle: "rail-echelles", libelle: t.echelles },
                  { cle: "rail-suivi", libelle: t.suivi },
                ]}
                actif={`rail-${onglet}`}
                onChanger={(cle) => setOnglet(cle.slice(5) as OngletRail)}
                etiquette={t.etiquette}
                dense
              />
              <div className="p-4">
                <PanneauOnglet cle={`rail-${onglet}`} compact>
                  {onglet === "apercu" ? (
                    <ApercuPatient
                      dossier={dossier}
                      noteNonSignee={noteNonSignee}
                      onVoirSeances={() => setOnglet("seances")}
                    />
                  ) : onglet === "seances" ? (
                    patientId === null ? (
                      <EtatVide message={cockpit.contexteInaccessible} icone="patients" />
                    ) : (
                      <PanneauHistorique
                        patientId={patientId}
                        consultationActuelleId={consultationActuelleId}
                        compact
                        {...(onReprendre === undefined ? {} : { onReprendre })}
                      />
                    )
                  ) : onglet === "traitements" ? (
                    patientId === null ? (
                      <EtatVide message={cockpit.contexteInaccessible} icone="traitements" />
                    ) : (
                      <AppercuTraitement dossier={dossier} patientId={patientId} onRefresh={onReessayer} />
                    )
                  ) : onglet === "suivi" ? (
                    patientId === null ? (
                      <EtatVide message={cockpit.contexteInaccessible} icone="patients" />
                    ) : (
                      <SuiviConsultation patientId={patientId} />
                    )
                  ) : (
                    <div className="flex flex-col gap-3">
                      <CourbeEchelles echelles={dossier.clinique?.echelles ?? []} />
                      <SectionPliable titre={frConsultationCockpit.reperesDossier} replieParDefaut>
                        <DepuisDerniere espace={dossier} />
                      </SectionPliable>
                    </div>
                  )}
                </PanneauOnglet>
              </div>
            </section>
          )}
          {jarvis}
          {/* Bumper : l'orbe flottant ne doit jamais recouvrir le dernier
              contenu du rail — même patron que la barre de consultation. */}
          <div aria-hidden="true" className="h-24" />
        </div>
      ) : null}
    </aside>
  );
}
