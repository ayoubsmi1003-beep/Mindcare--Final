// M1: mc-p3 publishes 127.0.0.1:54441 today while the historic env URL says 55441;
// urlClone must accept both loopback ports and target the published one.
import assert from "node:assert/strict";
import test from "node:test";
import { urlClone } from "../serveur-paquet.mjs";

test("urlClone: port historique 55441 normalisé vers le port publié du clone", () => {
  process.env.MINDCARE_DATABASE_URL = "postgresql://mindcare_app:synthetic@localhost:55441/mindcare?sslmode=disable";
  const url = new URL(urlClone("mindcare_eval_m120261221"));
  assert.equal(url.port, "54441");
  assert.equal(url.pathname, "/mindcare_eval_m120261221");
  assert.equal(url.username, "mindcare_app");
});

test("urlClone: port publié accepté tel quel; port inconnu refusé", () => {
  process.env.MINDCARE_EVAL_DB_PORT = "54441";
  process.env.MINDCARE_DATABASE_URL = "postgresql://mindcare_app:synthetic@localhost:54441/mindcare";
  assert.equal(new URL(urlClone("mindcare_eval")).port, "54441");
  process.env.MINDCARE_DATABASE_URL = "postgresql://mindcare_app:synthetic@localhost:9999/mindcare";
  assert.throws(() => urlClone("mindcare_eval"), /inattendue/);
});
