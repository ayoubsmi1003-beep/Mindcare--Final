/**
 * Le fil de conversation Jarvis — V-JARVIS-CORE.
 *
 * PARTAGÉ par le panneau latéral et l'écran plein `/jarvis` : les mêmes bulles,
 * les mêmes mentions, le même rendu des états. Une seule façon d'afficher une
 * réponse interrompue ou un échec de persistance — deux surfaces qui diraient
 * la même chose autrement seraient deux vérités.
 *
 * ═══ CE COMPOSANT NE DÉCIDE RIEN ═══
 * Il reçoit l'état publié par `services/conversation.ts` et appelle deux gestes
 * (`interrompre`, lecture voix). Aucun service de données ici.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AvatarAlexa } from "@/components/ui/avatar-alexa";
import {AlexaAnswerText} from './AlexaAnswerText';
import { agentCopy } from "@/i18n/alexa-agent";
import { alexa } from "@/i18n/alexa";
import { fr } from "@/i18n/fr";
import Link from "next/link";
import { envoyer, marquerTourLu, type EtatConversationPublique } from "@/services/conversation";
import {
  definirPreferenceLectureAuto,
  definirVolumeVoix,
  lireVolumeVoix,
  VOLUMES_VOIX,
  type VolumeVoix,
  lirePreferenceLectureAuto,
  texteALire,
} from "@/services/lecture-auto";
import {
  abonnerLecture,
  arreterLecture,
  estLectureInterrompue,
  lireTexteLong,
} from "@/services/jarvis-voix";
import { abonnerApercuVoix } from "@/services/alexa-local";
import { abonnerActivite, abonnerCapture, captureActive } from "@/services/voice-activity";

import { Icone } from "./ui/Icones";

export function FilJarvis({
  etat,
  compact = false,
}: {
  readonly etat: EtatConversationPublique;
  /** true dans le panneau : bulles un peu plus denses, pas d'amorce. */
  readonly compact?: boolean;
}): React.JSX.Element {
  const finRef = useRef<HTMLDivElement | null>(null);
  const [lectureId, setLectureId] = useState<string | null>(null);
  // Lecture automatique GLOBALE (spec voix 2026-10-24 §2.4) : défaut ON,
  // préférence persistée en localStorage (pas clinique), chaînes alexa.ts.
  // ⚠️ L'AUTO-LECTURE VIT DANS `AlexaAutoRead`, MONTÉ DANS `BootVoix` : ce
  // composant n'existe que dans le panneau, et une réponse lue seulement
  // panneau ouvert était le défaut C1 de la revue finale.
  const [lectureAuto, setLectureAuto] = useState<boolean>(() => lirePreferenceLectureAuto());
  /** Une autre machine possède le micro : le geste manuel attend son tour. */
  const [capture, setCapture] = useState<boolean>(() => captureActive());
  /** Dernière lecture en échec — le texte et l'identité restent pour « Relire ». */
  const [erreurLecture, setErreurLecture] = useState<{
    readonly id: string;
    readonly texte: string;
    readonly porteUneIdentite: boolean;
    readonly motif: string;
  } | null>(null);

  useEffect(() => abonnerActivite(() => setCapture(captureActive())), []);
  const [apercuVoix, setApercuVoix] = useState<string | null>(null);
  useEffect(() => abonnerApercuVoix(setApercuVoix), []);
  // Une capture qui commence coupe la lecture manuelle en cours. La lecture
  // elle-même ne notifie pas `abonnerCapture` : pas d'auto-interruption.
  useEffect(() => abonnerCapture(() => {
    if (captureActive()) {
      arreterLecture();
      setLectureId(null);
    }
  }), []);
  useEffect(() => (
    abonnerLecture((active) => {
      if (!active) setLectureId(null);
    })
  ), []);

  // Le fil suit la parole : ancré en bas à chaque tour nouveau ou fragment.
  useEffect(() => {
    finRef.current?.scrollIntoView({ block: "end" });
  }, [etat.tours, etat.etat]);

  const [volume, setVolume] = useState<VolumeVoix>(() => lireVolumeVoix());
  // Une demande (souvent dictée) que la praticienne corrige avant de la renvoyer.
  const [edition, setEdition] = useState<{ readonly id: string; readonly texte: string } | null>(null);

  const basculerLectureAuto = useCallback(() => {
    arreterLecture();
    setLectureId(null);
    setLectureAuto((prev) => {
      definirPreferenceLectureAuto(!prev);
      return !prev;
    });
  }, []);

  // Toute nouvelle demande coupe la lecture en cours (spec §2.4).
  const fluxEnCoursAvantLecture =
    (etat.etat === "envoi" || etat.etat === "flux");
  useEffect(() => {
    if (fluxEnCoursAvantLecture) {
      arreterLecture();
      setLectureId(null);
    }
  }, [fluxEnCoursAvantLecture]);

  /**
   * ⚠️ `porteUneIdentite` DÉCIDE DE LA ROUTE DE LA VOIX, et il n'est pas
   * facultatif : quand la réponse nomme un dossier, la synthèse reste LOCALE.
   * Le texte reçu ici est déjà rendu — les jetons ont été remplacés par les
   * vrais noms — donc plus rien dans la chaîne ne permettrait de le deviner.
   * C'est `conversation.ts` qui l'a capturé au moment du rendu.
   */
  const relire = useCallback(async (id: string, texte: string, porteUneIdentite: boolean) => {
    if (lectureId === id) {
      arreterLecture();
      setLectureId(null);
      return;
    }
    // ⚠️ AUCUN SON NE DÉMARRE PENDANT UNE CAPTURE. Le micro du réveil ou
    // d'une dictée est ouvert : la synthèse s'y enregistrerait. La lecture en
    // cours, elle, n'est PAS une capture : cliquer « Relire » sur une autre
    // bulle remplace A par B, comportement voulu de `lireTexte`.
    if (captureActive()) {
      setErreurLecture({ id, texte, porteUneIdentite, motif: fr.jarvis.voix.dejaEnCours });
      return;
    }
    setLectureId(id);
    setErreurLecture(null);
    // Une réponse lue manuellement ne sera pas relue par le lecteur global.
    marquerTourLu(id);
    const r = await lireTexteLong(texte, porteUneIdentite, () => captureActive());
    if (!r.ok) {
      setLectureId(null);
      // Arrêt volontaire / lecture remplacée : aucune erreur à afficher.
      if (!estLectureInterrompue(r.error)) {
        setErreurLecture({ id, texte, porteUneIdentite, motif: fr.jarvis.voix.indisponible });
      }
    }
  }, [lectureId]);

  const dernierTour = etat.tours[etat.tours.length - 1];
  const fluxEnCours =
    (etat.etat === "envoi" || etat.etat === "flux") &&
    (dernierTour === undefined || dernierTour.role !== "systeme");

  return (
    <>
      {/* Interrupteur muet persistant (spec §2.4) : Alexa répond à voix haute par défaut. */}
      <div className="flex items-center justify-end gap-2">
        <label className="flex items-center gap-2 font-ui text-label text-ink-500">
          <span>{alexa.volumeVoix}</span>
          <select
            value={volume}
            onChange={(e) => {
              const choisi = VOLUMES_VOIX.find((v) => v === e.target.value) ?? "fort";
              definirVolumeVoix(choisi);
              setVolume(choisi);
            }}
            className="min-h-target cursor-pointer rounded-lg border border-rule bg-card px-2 font-ui text-label text-ink-900"
          >
            {VOLUMES_VOIX.map((v) => <option key={v} value={v}>{alexa.volumes[v]}</option>)}
          </select>
        </label>
        <button
          type="button"
          onClick={basculerLectureAuto}
          aria-pressed={lectureAuto}
          aria-label={lectureAuto ? alexa.lectureAutoCouper : alexa.lectureAutoActiver}
          title={lectureAuto ? alexa.lectureAutoCouper : alexa.lectureAutoActiver}
          className="inline-flex min-h-target shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border-0 bg-transparent px-3 font-ui text-label text-ink-500 transition duration-quick ease-soft hover:bg-sunken hover:text-ink-900"
        >
          <Icone nom="audio" taille={16} />
          <span>{lectureAuto ? alexa.lectureAutoCouper : alexa.lectureAutoActiver}</span>
        </button>
      </div>
      {erreurLecture !== null && (
        <div
          role="status"
          className="flex items-center justify-end gap-2 pl-1 font-ui text-label text-attention-ink"
        >
          <span>{erreurLecture.motif}</span>
          <button
            type="button"
            onClick={() => void relire(erreurLecture.id, erreurLecture.texte, erreurLecture.porteUneIdentite)}
            className="inline-flex min-h-target cursor-pointer items-center border-0 bg-transparent p-0 font-ui text-label text-action-600 underline underline-offset-4"
          >
            {fr.jarvis.flux.relire}
          </button>
        </div>
      )}
    <div className="flex flex-col gap-3" role="log" aria-live="polite" aria-label={fr.jarvis.titre}>
      {etat.tours.length === 0 && !fluxEnCours && (
        <div className="grid justify-items-center gap-4 px-4 py-10 text-center">
          <AvatarAlexa taille="lg" diametre={132} />
          <p className="m-0 font-ui text-body text-ink-700" style={{ maxWidth: "28ch" }}>
            {fr.jarvis.invite}
          </p>
          {/* ⚠️ LES AMORCES NE SONT PLUS RENDUES ICI, ET C'EST UNE CORRECTION
              VUE À L'ÉCRAN. L'écran Alexa les affichait DEUX FOIS : cette
              liste, en texte inerte au milieu du fil, et les pastilles
              cliquables sous le fil, qui elles remplissent le champ. Deux
              exemplaires de la même phrase, à quatre cents pixels l'un de
              l'autre, dont un seul répond au clic — on essaie forcément le
              mauvais. Une seule copie survit : celle qui fait quelque chose,
              dans `app/jarvis/page.tsx`.

              `compact` (le panneau latéral) n'en montrait déjà aucune ; le
              comportement des deux surfaces est donc désormais le même. */}
        </div>
      )}

      {etat.tours.map((tour) => {
        if (tour.role === "humain") {
          const occupe = etat.etat === "envoi" || etat.etat === "flux";
          if (edition?.id === tour.id) {
            return (
              <form
                key={tour.id}
                className="flex flex-col items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const texte = edition.texte.trim();
                  if (!texte || occupe) return;
                  setEdition(null);
                  arreterLecture();
                  void envoyer(texte);
                }}
              >
                <textarea
                  autoFocus
                  rows={2}
                  aria-label={alexa.modifierDemande}
                  value={edition.texte}
                  onChange={(e) => setEdition({ id: tour.id, texte: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Escape") setEdition(null); }}
                  className="w-full rounded-lg border border-rule bg-card px-3 py-2 font-ui text-body text-ink-900"
                  style={{ maxWidth: compact ? "var(--bulle-humain-max)" : "42rem" }}
                />
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEdition(null)} className="min-h-target cursor-pointer rounded-full border-0 bg-transparent px-3 font-ui text-label text-ink-500 hover:bg-sunken">
                    {alexa.annulerModification}
                  </button>
                  <button type="submit" disabled={occupe || !edition.texte.trim()} className="min-h-target cursor-pointer rounded-full border-0 bg-action-600 px-4 font-ui text-label text-paper disabled:cursor-default disabled:opacity-50">
                    {alexa.renvoyer}
                  </button>
                </div>
              </form>
            );
          }
          return (
            <div key={tour.id} className="flex items-end justify-end gap-1">
              {!occupe && tour.texte.trim() !== "" && (
                <button
                  type="button"
                  onClick={() => setEdition({ id: tour.id, texte: tour.texte })}
                  aria-label={alexa.modifierDemande}
                  title={alexa.modifierDemande}
                  className="inline-flex min-h-target shrink-0 cursor-pointer items-center rounded-full border-0 bg-transparent px-2 font-ui text-label text-ink-500 hover:bg-sunken hover:text-ink-900"
                >
                  {alexa.modifier}
                </button>
              )}
              <p
                className="m-0 whitespace-pre-wrap rounded-lg rounded-br-sm bg-action-600 px-4 py-3 font-ui text-body text-paper shadow-lift1"
                style={{ maxWidth: compact ? "var(--bulle-humain-max)" : "42rem" }}
              >
                {tour.texte}
              </p>
            </div>
          );
        }

        if (tour.role === "systeme") {
          return (
            <p
              key={tour.id}
              className="m-0 whitespace-pre-wrap px-2 text-center font-ui text-label italic text-ink-500"
            >
              {tour.texte}
            </p>
          );
        }

        // ── Bulle Jarvis ──
        const enLecture = lectureId === tour.id;
        const lisible = !tour.interrompu && !etat.erreur && !capture && tour.texte.trim().length > 0;
        return (
          <div key={tour.id} className="flex flex-col gap-1">
            {tour.registre === "connaissance-generale" && (
              <span className="inline-flex items-center gap-1 pl-1 font-ui text-label tracking-label text-ai-600">
                <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                  <AvatarAlexa taille="sm" diametre={16} />
                </span>
                {fr.jarvis.registreConnaissance}
              </span>
            )}
            {/* M07 — preuves gouvernées : titre + section + version (données
                C4, jamais d'identifiant). Absentes = réponse sans source. */}
            {(tour.preuves ?? []).map((preuve) => (
              <span
                key={`${preuve.titre}-${preuve.version}-${preuve.section ?? "?"}`}
                className="pl-1 font-ui text-label tracking-label text-ink-500"
              >
                {preuve.titre}
                {preuve.section === null ? "" : ` · ${preuve.section}`} · v{preuve.version}
              </span>
            ))}
            {(tour.alexaSources?.length ?? 0) > 0 ? (
              <details className="pl-1 font-ui text-label text-ink-500">
                <summary className="cursor-pointer">{fr.patients.resume.sources}</summary>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[...new Map(tour.alexaSources?.map(source => [JSON.stringify([source.type,source.id,source.provenance?.['paymentId'],source.provenance?.['draftId']]), source])).values()].map(source => {
                    const href = source.provenance?.["draftId"] ? "/documents?draft="+encodeURIComponent(String(source.provenance["draftId"])) : source.type === "patient" ? "/patients/"+encodeURIComponent(source.id) : source.type==="document" ? "/documents?document="+encodeURIComponent(source.id) : source.type === "consultation" ? `/consultation/${encodeURIComponent(source.id)}` : source.type === "appointment" ? "/agenda" : (source.type === "treatment" || source.type === "diagnostic" || source.type === "scale") && tour.sourcePatientId ? `/patients/${encodeURIComponent(tour.sourcePatientId)}` : null;
                    return <div key={JSON.stringify([source.type,source.id,source.provenance?.['paymentId'],source.provenance?.['draftId']])}>{href ? source.type==='document'?<a className="underline underline-offset-4" href={href}>{source.label}</a>:<Link className="underline underline-offset-4" href={href}>{source.label}</Link> : <span>{source.label}</span>}{source.excerpt ? <blockquote className="mt-1 whitespace-pre-wrap border-l border-rule pl-2">{source.excerpt}</blockquote> : null}</div>;
                  })}
                </div>
              </details>
            ) : null}
            {tour.alexaStatus?<span role="status" className="pl-1 font-ui text-label text-ink-500">{agentCopy[/\p{Script=Arabic}/u.test(tour.texte)?"ar":"fr"][tour.alexaStatus==="cancelled"?"cancelled":tour.alexaStatus]}</span>:null}
            {tour.alexaParts?.length?<details className="pl-1 font-ui text-label text-ink-700"><summary>{agentCopy[/\p{Script=Arabic}/u.test(tour.texte)?"ar":"fr"].partTitle}</summary>{tour.alexaParts.map(p=><div key={p.id}>{p.goal} — {agentCopy[/\p{Script=Arabic}/u.test(tour.texte)?"ar":"fr"].outcomes[p.status]}{p.reason?' · '+p.reason:''}</div>)}</details>:null}
            <div className="flex items-end gap-1">
              <p
                className={[
                  "m-0 whitespace-pre-wrap rounded-lg rounded-tl-sm border border-rule bg-card px-4 py-3 font-ui text-body text-ink-900 shadow-lift1",
                  tour.texte === "" ? "hidden" : "",
                ].join(" ")}
                style={{ maxWidth: compact ? "var(--bulle-jarvis-max)" : "46rem" }}
              >
                <AlexaAnswerText text={tour.texte} blocks={tour.alexaBlocks}/>
                {tour.interrompu === true && tour.alexaStatus === "cancelled" && (
                  <span className="ml-2 font-ui text-label italic text-ink-500">
                    {fr.jarvis.flux.interrompue}
                  </span>
                )}
              </p>
              {/* Lecture vocale PAR BULLE — geste explicite, un seul son. */}
              {lisible && (
                <button
                  type="button"
                  onClick={() => void relire(tour.id, texteALire(tour), tour.porteUneIdentite === true)}
                  aria-label={enLecture ? fr.jarvis.flux.stopLecture : fr.jarvis.flux.relire}
                  title={enLecture ? fr.jarvis.flux.stopLecture : fr.jarvis.flux.relire}
                  aria-pressed={enLecture}
                  className="inline-flex min-h-target min-w-target shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-500 transition duration-quick ease-soft hover:bg-sunken hover:text-ink-900"
                >
                  <Icone nom={enLecture ? "croix" : "audio"} taille={16} />
                </button>
              )}
            </div>
              {/* La porte a refusé l'écriture : dit UNE fois, sous la bulle. */}
            {tour.persiste === false && (
              <p className="m-0 pl-1 font-ui text-label text-attention-ink">
                {fr.jarvis.flux.nonPersistee}
              </p>
            )}
          </div>
        );
      })}

      {apercuVoix !== null && (
        /* Live transcript while she speaks: provisional (dashed, muted, italic),
           replaced by the user's message once Whisper writes the final text. */
        <div className="flex justify-end" data-testid="apercu-voix">
          <p
            aria-label={fr.jarvis.voix.reveil.etats.voixDetectee}
            className="m-0 whitespace-pre-wrap rounded-lg rounded-br-sm border border-dashed border-action-600 bg-transparent px-4 py-3 font-ui text-body italic text-ink-700"
            style={{ maxWidth: compact ? "var(--bulle-humain-max)" : "42rem" }}
          >
            {apercuVoix}
          </p>
        </div>
      )}

      {fluxEnCours && (
        /* Trois points qui respirent — §4 règle 5 : opacité seule, rien ne bouge.
           Mission §12 : la mention d'étape (§12, sans donnée) remplace le
           silence pendant qu'une capacité tourne ; sinon le libellé générique. */
        <div role="status" className="flex flex-col gap-1">
          <span className="sr-only">{etat.etapeEnCours ?? fr.jarvis.reflechit}</span>
          <span
            aria-hidden="true"
            className="inline-flex w-20 items-center justify-center gap-1 rounded-lg rounded-tl-sm border border-rule bg-card px-4 py-3 shadow-lift1"
          >
            <span className="h-2 w-2 animate-respire rounded-full bg-ai-500" />
            <span className="h-2 w-2 animate-respire rounded-full bg-ai-500" />
            <span className="h-2 w-2 animate-respire rounded-full bg-ai-500" />
          </span>
          {etat.etapeEnCours !== null && (
            <span className="pl-1 font-ui text-label italic text-ink-500">
              {etat.etapeEnCours}
            </span>
          )}
        </div>
      )}

      <div ref={finRef} />
    </div>
    </>
  );
}

