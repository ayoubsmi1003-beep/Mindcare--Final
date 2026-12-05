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
  it("finds no question of the blind hold-out HC-1, word for word (its authors never saw the code)", () => {
    const held = (JSON.parse(readFileSync(join(process.cwd(), "tests", "eval", "alexa-v2-holdout", "questions.json"), "utf8")) as { id: string; say: string }[])
      .map((q) => ({ id: q.id, said: fold(q.say) })).filter((q) => q.said.split(" ").length >= 3);
    const found = ["src", join("tests", "unit"), join("tests", "integration")].flatMap((dir) => files(join(process.cwd(), dir)))
      .flatMap((path) => { const text = ` ${fold(readFileSync(path, "utf8"))} `; return held.filter((q) => text.includes(` ${q.said} `)).map((q) => q.id); });
    expect(found).toEqual([]);
  });
});
