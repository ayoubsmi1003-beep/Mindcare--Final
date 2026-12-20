// Smoke harness contracts: GGUF header metadata reader (proves architecture/params
// from the file itself, e.g. settles the Nemotron-3-Nano conflict) + tolerant JSON
// plan extraction. No model inference in this test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openSync, readSync, closeSync } from "node:fs";
import test from "node:test";
import { parseGgufHeader, extractJson, parseMemoireSortie } from "./smoke-llama.mjs";

test("GGUF header: architecture lue dans le fichier réel Qwen3-4B du dépôt", () => {
  const chemin = new URL("../../../resources/alexa/local-model/Qwen3-4B-Q4_K_M.gguf", import.meta.url).pathname.replace(/^\//, "");
  const fd = openSync(chemin, "r");
  const buf = Buffer.alloc(1024 * 1024);
  const n = readSync(fd, buf, 0, buf.length, 0);
  closeSync(fd);
  const meta = parseGgufHeader(buf.subarray(0, n));
  assert.equal(meta.magic, "GGUF");
  assert.equal(meta.kv["general.architecture"], "qwen3");
  assert.ok(meta.kv["general.name"]?.includes("Qwen3"), meta.kv["general.name"]);
});

test("parseMemoireSortie: 'workingSet64,privateMemorySize64' -> Mo arrondis; entrée illisible -> null", () => {
  assert.deepEqual(parseMemoireSortie("3145728,10485760"), { workingSetMo: 3, commitMo: 10 });
  assert.equal(parseMemoireSortie(""), null);
  assert.equal(parseMemoireSortie("abc"), null);
});

test("extractJson: fence, texte autour, JSON invalide rejeté proprement", () => {
  assert.deepEqual(extractJson('```json\n{"intent":"agenda"}\n```'), { intent: "agenda" });
  assert.deepEqual(extractJson('Voici : {"intent":"book"} fin'), { intent: "book" });
  assert.equal(extractJson("pas de json ici"), null);
  assert.equal(extractJson('{"intent":}'), null);
});
