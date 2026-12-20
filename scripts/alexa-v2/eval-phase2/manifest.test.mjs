// Stage 0 contract: exactly 45 RAG + 55 application scored turns, verbatim from
// existing campaigns, deduplicated across sources, conversations never split,
// shortage reported instead of inventing questions. Fixture texts are invented
// here (never campaign sentences).
import assert from "node:assert/strict";
import test from "node:test";
import { selectManifest } from "./manifest.mjs";

const tour = (id, domain, say, extra = {}) => ({
  id, categorie: "simple", family: `fam-${domain}`, domain, conversation: null, turn: 1,
  page: "/", appContext: {}, say,
  expect: domain.includes("livre") ? { type: "book", book: { book: "stahl", pages: [1], key_facts: ["x"] } } : { type: "count", oracle: "SELECT 1" },
  ...extra,
});
const conv = (prefix, domain, n) => Array.from({ length: n }, (_, i) =>
  tour(`${prefix}-${i + 1}`, domain, `question ${prefix} tour ${i + 1}`, { conversation: prefix, turn: i + 1 }));

// Pools: 60 single livre turns, 100 app singles (10 families worth), 12 conversations of 4 app turns.
const fam = [
  ...Array.from({ length: 60 }, (_, i) => tour(`liv-${i}`, "livres", `question livre numero ${i}`)),
  ...Array.from({ length: 100 }, (_, i) => tour(`app-${i}`, i % 5 ? "patients" : "agenda", `question app numero ${i}`)),
  ...conv("conv-a", "patients", 4), ...conv("conv-b", "agenda", 4),
];
// The docteur source repeats 5 folded livre questions (accents/case differ) + adds 10 fresh.
const doc = [
  ...Array.from({ length: 5 }, (_, i) => tour(`doc-liv-${i}`, "livre", `QUESTION LIVRE NUMERO ${i} !`)),
  ...Array.from({ length: 10 }, (_, i) => tour(`doc-fresh-${i}`, "livre", `question livre docteur ${i}`)),
];

test("exacte répartition 45/55, dédupliqué, conversations entières, déterministe", () => {
  const sources = [
    { tag: "f", name: "familles", tours: fam, seen: false },
    { tag: "d", name: "docteur", tours: doc, seen: true },
  ];
  const a = selectManifest(sources);
  assert.equal(a.counts.rag, 45);
  assert.equal(a.counts.app, 55);
  assert.equal(a.items.length, 100);
  assert.equal(new Set(a.items.map((x) => x.saySha256)).size, 100, "aucun doublon de texte");
  // conversations jamais coupées : si un tour conv-a est là, les 4 y sont.
  for (const c of ["conv-a", "conv-b"]) {
    const n = a.items.filter((x) => x.conversation?.endsWith(c)).length;
    assert.ok(n === 0 || n === 4, `${c} coupée (${n})`);
  }
  const b = selectManifest(sources);
  assert.deepEqual(a.items.map((x) => x.newId), b.items.map((x) => x.newId), "sélection déterministe");
  assert.equal(a.shortage, null);
});

test("pénurie RAG rapportée, jamais comblée par invention", () => {
  const petit = [{ tag: "f", name: "familles", tours: fam.slice(0, 10), seen: false }];
  const r = selectManifest(petit);
  assert.ok(r.counts.rag < 45);
  assert.equal(r.shortage.rag, 45 - r.counts.rag);
});

test("les tours retenus gardent say/expect d'origine (verbeux, inchangés)", () => {
  const sources = [{ tag: "f", name: "familles", tours: fam, seen: false }, { tag: "d", name: "docteur", tours: doc, seen: true }];
  const r = selectManifest(sources);
  const byNewId = new Map(r.tours.map((t) => [t.id, t]));
  for (const item of r.items) {
    const t = byNewId.get(item.newId);
    assert.ok(t, item.newId);
    assert.equal(t.say, item.say);
    assert.deepEqual(t.expect, item.expect);
  }
});
