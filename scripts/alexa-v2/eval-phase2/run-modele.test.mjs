// M1: the eval runner selects the v2 model file/env by explicit candidate id only.
import assert from "node:assert/strict";
import test from "node:test";
import { modeleRequisV2, variablesModele } from "../serveur-paquet.mjs";

test("variablesModele: candidat explicite -> env, tout le reste -> Qwen par défaut", () => {
  assert.deepEqual(variablesModele("medgemma-2-e4b-it-q4km"), { ALEXA_V2_MODEL_ID: "medgemma-2-e4b-it-q4km" });
  assert.deepEqual(variablesModele(""), {});
  assert.deepEqual(variablesModele("inconnu"), {});
});

test("modeleRequisV2: le fichier exigé suit la même sélection", () => {
  assert.equal(modeleRequisV2("medgemma-2-e4b-it-q4km"), "medgemma-2-E4B-it-Q4_K_M.gguf");
  assert.equal(modeleRequisV2(""), "Qwen3-4B-Q4_K_M.gguf");
  assert.equal(modeleRequisV2("inconnu"), "Qwen3-4B-Q4_K_M.gguf");
});
