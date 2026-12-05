import { ecrireJournal } from "@/server/ops/journal-tournant";

/**
 * WP-H6 — one line per v2 turn in `alexa-tours.jsonl` (rotating, MINDCARE_LOG_DIR): the turn id, each stage with its
 * duration, the outcome code, and whether the memory and the event log were written. Codes and numbers ONLY: no question,
 * no answer, no name, no drug (OBSERVABILITY_AND_DIAGNOSTICS; règle 1). `scripts/alexa-v2/diagnostic-tour.mjs` reads it.
 */
const CODE = /^[a-z0-9_:-]{1,40}$/u;
export class StageClock {
  private readonly started = Date.now();
  private readonly stages: { stage: string; at: number }[] = [];
  mark(stage: string): void { if (CODE.test(stage)) this.stages.push({ stage, at: Date.now() - this.started }); }
  /** The record written for the turn; every free-text field is refused before it can reach the log. */
  record(turn: string, fields: { readonly outcome: string; readonly status: string; readonly persisted: boolean; readonly lostEvents: number; readonly attempt: number | null }): Record<string, unknown> {
    const total = Date.now() - this.started;
    const stages = this.stages.map((s, i) => ({ s: s.stage, ms: (this.stages[i + 1]?.at ?? total) - s.at }));
    return { t: new Date().toISOString(), turn, engine: "v2", ms: total, stages, outcome: CODE.test(fields.outcome) ? fields.outcome : "other",
      status: CODE.test(fields.status) ? fields.status : "other", persisted: fields.persisted, lostEvents: fields.lostEvents, attempt: fields.attempt };
  }
}
export const writeStageRecord = (record: Record<string, unknown>): void => ecrireJournal("alexa-tours.jsonl", record);
