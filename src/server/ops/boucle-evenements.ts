import { monitorEventLoopDelay } from "node:perf_hooks";

import { releverActivite } from "./activite";
import { ecrireJournal } from "./journal-tournant";

interface Histogramme { readonly max: number; percentile(p: number): number }

/** Nanosecondes → millisecondes. La résolution du relevé (20 ms) est comprise dans les valeurs. */
export function ligneBoucle(h: Histogramme, activite: ReturnType<typeof releverActivite>) {
  const ms = (ns: number) => Math.round(ns / 1e6);
  return { p50Ms: ms(h.percentile(50)), p99Ms: ms(h.percentile(99)), maxMs: ms(h.max), ...activite };
}

let demarre = false;

/** Une ligne par minute dans `serveur-perf.jsonl` : le retard du processus qui répond à `/api/health`. */
export function demarrerSuiviBoucle(intervalleMs = 60_000): void {
  if (demarre || !process.env["MINDCARE_LOG_DIR"]) return;
  demarre = true;
  const histogramme = monitorEventLoopDelay({ resolution: 20 });
  histogramme.enable();
  setInterval(() => {
    ecrireJournal("serveur-perf.jsonl", ligneBoucle(histogramme, releverActivite()));
    histogramme.reset();
  }, intervalleMs).unref();
}
