// M1: planner-ab transport must mirror production node:http (no undici 300s headers cap).
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import test from "node:test";
import { posterJson } from "./planner-ab.mjs";

async function demarrer(delaiMs) {
  const serveur = createHttpServer((req, res) => {
    let corps = "";
    req.on("data", (c) => { corps += c; });
    req.on("end", () => setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ echo: JSON.parse(corps || "{}") }));
    }, delaiMs));
  });
  await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
  return { serveur, port: serveur.address().port };
}

test("posterJson: réponse lente parsée sans plafond d'en-tête à 300 s", async () => {
  const { serveur, port } = await demarrer(1200);
  try {
    const rep = await posterJson(port, "/v1/chat/completions", { question: "bonjour" }, AbortSignal.timeout(10_000));
    assert.equal(rep.statut, 200);
    assert.equal(rep.corps.echo.question, "bonjour");
  } finally { serveur.close(); }
});

test("posterJson: le signal d'abandon borne l'attente", async () => {
  const { serveur, port } = await demarrer(5000);
  try {
    await assert.rejects(posterJson(port, "/v1/chat/completions", {}, AbortSignal.timeout(150)));
  } finally { serveur.close(); }
});
