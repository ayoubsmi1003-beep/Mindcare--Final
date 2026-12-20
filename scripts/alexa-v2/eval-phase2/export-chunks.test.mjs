// Page-marker parsing contract for the chunk exporter (markers written at ingestion: [book p.N]).
import assert from "node:assert/strict";
import test from "node:test";
import { pageDepuisMarqueur, livreDepuisId } from "./export-chunks.mjs";

test("pageDepuisMarqueur: marqueur simple, double page, absent, autre livre", () => {
  assert.equal(pageDepuisMarqueur("[stahl p.42] texte"), 42);
  assert.equal(pageDepuisMarqueur("début [maudsley-prescribing-guidelines-2021-taylor-14e p.7|8] fin"), 7);
  assert.equal(pageDepuisMarqueur("aucun marqueur ici"), null);
  assert.equal(pageDepuisMarqueur("[dsm5-fr-2015-elsevier p.100]"), 100);
});
test("livreDepuisId: mapping des trois ouvrages approuvés, inconnu = null", () => {
  assert.equal(livreDepuisId("dsm5-fr-2015-elsevier"), "dsm5");
  assert.equal(livreDepuisId("stahl-prescribers-guide-7e-cup"), "stahl");
  assert.equal(livreDepuisId("inconnu-123"), null);
});
