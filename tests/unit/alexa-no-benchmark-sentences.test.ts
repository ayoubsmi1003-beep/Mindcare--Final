import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Rule A: Alexa is never taught the benchmark. No C270 question may appear in the code or the tests, word for word (accents,
// case and punctuation aside), not even as a comment or a test example. Reads C270 only; the sealed holdout is never opened here.
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’]/gu, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
const cases = JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-clinical-conversational", "v4", "cases.json"), "utf8")) as { cases?: { id: string; turns: { say: string }[] }[] } | { id: string; turns: { say: string }[] }[];
const questions = (Array.isArray(cases) ? cases : cases.cases ?? []).flatMap((item) => item.turns.map((turn) => ({ id: item.id, said: fold(turn.say) })))
  .filter((question) => question.said.split(" ").length >= 4 && !question.said.includes("{"));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(?:ts|tsx|mjs)$/u.test(name) && !path.includes("alexa-c270") ? [path] : [];
  });
}

// Campagne « 555 » : les phrases dev en clair, les phrases scellées par les seules empreintes de leurs fragments de
// 6 mots (jamais déchiffrées ici). Les coïncidences avec du code écrit AVANT la campagne sont listées une fois.
const campagne = (nom: string) => JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-v2-555", nom), "utf8")) as unknown;

describe("no benchmark question in the code or the tests", () => {
  it("finds no new occurrence of the 555 campaign, open or sealed", async () => {
    const { recouvrements } = await import("../eval/alexa-v2-555/scelle.mjs");
    const dev = campagne("familles.dev.json") as { id: string; say: string }[];
    const anterieurs = new Set(campagne("recouvrements-anterieurs.json") as string[]);
    expect(dev.length).toBeGreaterThan(300);
    expect(recouvrements(dev, campagne("fragments-scelles.json") as string[]).filter((r: string) => !anterieurs.has(r))).toEqual([]);
  }, 120_000);

  it("finds no C270 question, word for word", () => {
    const found = ["src", join("tests", "unit"), join("tests", "integration")].flatMap((dir) => files(join(process.cwd(), dir)))
      .flatMap((path) => { const text = ` ${fold(readFileSync(path, "utf8"))} `; return questions.filter((question) => text.includes(` ${question.said} `)).map((question) => `${path} ${question.id}`); });
    expect(found).toEqual([]);
  });

  // The doctor set graded by hand (owner, 2026-12-04): Alexa learns to understand, never these sentences.
  // Short everyday phrasings that the older code and examples already held before the set was written are listed once; none may be added.
  const BEFORE_THE_SET = new Set([
    "src/i18n/alexa-routes.ts doc-ecran-032", "src/services/jarvis-identite.ts doc-agenda-019", "src/shared/alexa/intent-catalogue.ts doc-ecran-032",
    "src/shared/jarvis/lexique-multilingue.ts doc-agenda-019", "tests/unit/alexa-native-context-retention.test.ts doc-ecran-032",
    "tests/unit/alexa-patient-names.test.ts doc-ecran-043", "tests/unit/alexa-v2-general-gateway.test.ts doc-ecran-032",
    "tests/unit/alexa-v2-request-identity.test.ts doc-ecran-044", "tests/unit/alexa-v2-slots.test.ts doc-ecran-043",
    "tests/unit/jarvis-catalogue-synthese.test.ts doc-agenda-019", "tests/unit/jarvis-parefeu-mots.test.ts doc-agenda-019",
    "tests/unit/jarvis-routage-multilingue.test.ts doc-agenda-019", "tests/integration/alexa-local-semantic.live.test.ts doc-admin-001",
  ]);
  it("finds no new question of the doctor set, word for word", () => {
    const doctor = (JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-v2-docteur", "questions.json"), "utf8")) as { id: string; say: string }[])
      .map((q) => ({ id: q.id, said: fold(q.say) })).filter((q) => q.said.split(" ").length >= 3 && !q.said.includes("{"));
    const found = ["src", join("tests", "unit"), join("tests", "integration")].flatMap((dir) => files(join(process.cwd(), dir)))
      .flatMap((path) => { const text = ` ${fold(readFileSync(path, "utf8"))} `; return doctor.filter((q) => text.includes(` ${q.said} `)).map((q) => `${relative(process.cwd(), path).replace(/\\/gu, "/")} ${q.id}`); });
    expect(found.filter((f) => !BEFORE_THE_SET.has(f))).toEqual([]);
  });
  // Short everyday sentences that tests already held before HC-1 was written (its author never saw the code): coincidences, kept so new copies still fail.
  const HOLDOUT_BEFORE = new Set<string>([
    "src/i18n/alexa-v2.ts hc1-068",
    "src/server/alexa/case-synthesis.ts hc1-068",
    "src/server/alexa/clinical-narrative.ts hc1-068",
    "src/server/alexa/v2/clauses.ts hc1-057",
    "src/server/alexa/v2/cues.ts hc1-057",
    "src/server/alexa/v2/planner.ts hc1-039",
    "src/server/alexa/v2/planner.ts hc1-067",
    "src/server/alexa/v2/router.ts hc1-029",
    "src/server/alexa/v2/slots.ts hc1-047",
    "src/server/alexa/v2/slots.ts hc1-056",
    "src/server/alexa/v2/slots.ts hc1-068",
    "src/server/jarvis/contexte-seance.ts hc1-068",
    "src/services/jarvis-boucle.ts hc1-027",
    "src/services/jarvis-briefs.ts hc1-068",
    "src/services/jarvis-capacites.ts hc1-027",
    "src/services/jarvis-capacites.ts hc1-068",
    "src/services/jarvis-identite.ts hc1-008",
    "src/shared/alexa/intent-catalogue.ts hc1-009",
    "src/shared/alexa/intent-catalogue.ts hc1-039",
    "src/shared/alexa/intent-catalogue.ts hc1-040",
    "src/shared/alexa/intent-catalogue.ts hc1-047",
    "src/shared/alexa/intent-catalogue.ts hc1-057",
    "src/shared/alexa/intent-catalogue.ts hc1-067",
    "src/shared/alexa/intent-catalogue.ts hc1-068",
    "src/shared/alexa/patient-question.ts hc1-047",
    "src/shared/jarvis/lexique-multilingue.ts hc1-008",
    "tests/unit/alexa-agenda-frame.test.ts hc1-028",
    "tests/unit/alexa-consultation-context.test.ts hc1-040",
    "tests/unit/alexa-conversation-frame.test.ts hc1-040",
    "tests/unit/alexa-first-note.test.ts hc1-009",
    "tests/unit/alexa-first-note.test.ts hc1-068",
    "tests/unit/alexa-knowledge-quote-safety.test.ts hc1-068",
    "tests/unit/alexa-local-commands.test.ts hc1-040",
    "tests/unit/alexa-local-loop.test.ts hc1-040",
    "tests/unit/alexa-patient-names.test.ts hc1-039",
    "tests/unit/alexa-patient-names.test.ts hc1-067",
    "tests/unit/alexa-patient-parts-and-typos.test.ts hc1-040",
    "tests/unit/alexa-patient-question.test.ts hc1-040",
    "tests/unit/alexa-patient-question.test.ts hc1-047",
    "tests/unit/alexa-review-fixes.test.ts hc1-040",
    "tests/unit/alexa-review-fixes.test.ts hc1-068",
    "tests/unit/alexa-semantic-intent.test.ts hc1-040",
    "tests/unit/alexa-session-facts.test.ts hc1-040",
    "tests/unit/alexa-session-requests.test.ts hc1-040",
    "tests/unit/alexa-third-party-scope.test.ts hc1-040",
    "tests/unit/alexa-v2-appointments.test.ts hc1-057",
    "tests/unit/alexa-v2-cues.test.ts hc1-027",
    "tests/unit/alexa-v2-cues.test.ts hc1-045",
    "tests/unit/alexa-v2-cues.test.ts hc1-057",
    "tests/unit/alexa-v2-engine.test.ts hc1-027",
    "tests/unit/alexa-v2-engine.test.ts hc1-042",
    "tests/unit/alexa-v2-execute.test.ts hc1-057",
    "tests/unit/alexa-v2-patient-in-view.test.ts hc1-070",
    "tests/unit/alexa-v2-slots.test.ts hc1-039",
    "tests/unit/alexa-v2-slots.test.ts hc1-067",
    "tests/unit/jarvis-boucle-assembleur.test.ts hc1-027",
    "tests/unit/jarvis-boucle-routage.test.ts hc1-027",
    "tests/unit/jarvis-catalogue-synthese.test.ts hc1-008",
    "tests/unit/jarvis-catalogue-synthese.test.ts hc1-027",
    "tests/unit/jarvis-jev-pre-routage.test.ts hc1-040",
    "tests/unit/jarvis-outil-call-id.test.ts hc1-027",
    "tests/unit/jarvis-parefeu-mots.test.ts hc1-008",
    "tests/unit/jarvis-questions-matrice.test.ts hc1-040",
    "tests/unit/jarvis-routage-intentions.test.ts hc1-027",
    "tests/unit/jarvis-routage-multilingue.test.ts hc1-008",
    "tests/unit/jarvis-routage-multilingue.test.ts hc1-027",
    "tests/unit/resume-chronologie.test.ts hc1-068",
  ]);
  // HC-2 (2026-12-05 night), same rule: everyday phrasings older code already held are recorded, new copies fail.
  const HOLDOUT2_BEFORE = new Set<string>([
    "src/server/alexa/conversation-frame.ts hc2-030",
    "src/server/alexa/v2/planner.ts hc2-018",
    "src/shared/alexa/intent-catalogue.ts hc2-018",
    "src/shared/alexa/request-plan.ts hc2-061",
    "tests/unit/alexa-conversation-frame.test.ts hc2-030",
    "tests/unit/alexa-patient-names.test.ts hc2-018",
    "tests/unit/alexa-v2-consultation-quantities.test.ts hc2-061",
    "tests/unit/alexa-v2-natural-questions.test.ts hc2-061",
    "tests/unit/alexa-v2-slots.test.ts hc2-018",
  ]);
  it("finds no question of the blind hold-out HC-2, word for word", () => {
    const held = (JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-v2-holdout-2", "questions.json"), "utf8")) as { id: string; say: string }[])
      .map((q) => ({ id: q.id, said: fold(q.say) })).filter((q) => q.said.split(" ").length >= 3);
    const found = ["src", join("tests", "unit"), join("tests", "integration")].flatMap((dir) => files(join(process.cwd(), dir)))
      .flatMap((path) => { const text = ` ${fold(readFileSync(path, "utf8"))} `; return held.filter((q) => text.includes(` ${q.said} `)).map((q) => `${relative(process.cwd(), path).replace(/\\/gu, "/")} ${q.id}`); });
    expect(found.filter((f) => !HOLDOUT2_BEFORE.has(f))).toEqual([]);
  });
  it("finds no question of the blind hold-out HC-1, word for word (its authors never saw the code)", () => {
    const held = (JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-v2-holdout", "questions.json"), "utf8")) as { id: string; say: string }[])
      .map((q) => ({ id: q.id, said: fold(q.say) })).filter((q) => q.said.split(" ").length >= 3);
    const found = ["src", join("tests", "unit"), join("tests", "integration")].flatMap((dir) => files(join(process.cwd(), dir)))
      .flatMap((path) => { const text = ` ${fold(readFileSync(path, "utf8"))} `; return held.filter((q) => text.includes(` ${q.said} `)).map((q) => `${relative(process.cwd(), path).replace(/\\/gu, "/")} ${q.id}`); });
    expect(found.filter((f) => !HOLDOUT_BEFORE.has(f))).toEqual([]);
  });
});
