// Sonde de santé au rythme de l'application de bureau : un tour toutes les 5 s, sauté si le précédent court
// encore. Chaque latence est gardée, pour juger après coup aux deux budgets (3 s : version installée chez la
// médecin ; 15 s : code actuel). « Bandeau » = deux échecs de suite, comme electron/main/connexion-cabinet.ts.
//
//   node scripts/alexa-v2/sonde-sante.mjs --url http://127.0.0.1:3100 --duree 600 [--sortie f.json]
//   node scripts/alexa-v2/sonde-sante.mjs --self-test
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";

const PERIODE_MS = 5_000;
const BUDGET_MAX_MS = 15_000;

export async function sonder(url, dureeMs) {
  const releves = [];
  const debut = Date.now();
  let occupe = false;
  await new Promise((fin) => {
    const tour = async () => {
      if (occupe) return;
      occupe = true;
      const t = Date.now();
      let ms = null;
      try {
        const reponse = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(BUDGET_MAX_MS), cache: "no-store" });
        if (reponse.ok && (await reponse.text()) === '{"ok":true}') ms = Date.now() - t;
      } catch { /* ms reste null : pas de réponse */ }
      releves.push({ t: t - debut, ms, libreMo: Math.round(os.freemem() / 1024 ** 2) });
      occupe = false;
    };
    const minuteur = setInterval(() => {
      if (Date.now() - debut >= dureeMs) { clearInterval(minuteur); fin(); return; }
      void tour();
    }, PERIODE_MS);
    void tour();
  });
  return releves;
}

export function resumer(releves) {
  const bilan = (budget) => {
    let echecs = 0, suite = 0, bandeaux = 0;
    for (const { ms } of releves) {
      if (ms === null || ms > budget) { echecs += 1; suite += 1; if (suite === 2) bandeaux += 1; }
      else suite = 0;
    }
    return { echecs, bandeaux };
  };
  const latences = releves.map((r) => r.ms ?? BUDGET_MAX_MS).sort((a, b) => a - b);
  const centile = (p) => latences[Math.min(latences.length - 1, Math.floor((p / 100) * latences.length))] ?? 0;
  return { sondes: releves.length, p50Ms: centile(50), p95Ms: centile(95), maxMs: latences.at(-1) ?? 0,
    a3s: bilan(3_000), a15s: bilan(BUDGET_MAX_MS), libreMinMo: Math.min(...releves.map((r) => r.libreMo)) };
}

function selfTest() {
  const releves = [10, 3500, null, 20, 4000, 30, 3100, 3200, 3300].map((ms) => ({ t: 0, ms, libreMo: 100 }));
  const r = resumer(releves);
  assert.deepEqual(r.a3s, { echecs: 6, bandeaux: 2 }); // 3500+null, puis la série de trois
  assert.deepEqual(r.a15s, { echecs: 1, bandeaux: 0 }); // seule l'absence de réponse
  assert.equal(r.maxMs, 15_000);
  console.log("self-test OK");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (nom) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : undefined);
  if (process.argv.includes("--self-test")) selfTest();
  else {
    const releves = await sonder(option("--url") ?? "http://127.0.0.1:3100", Number(option("--duree") ?? 600) * 1000);
    const sortie = option("--sortie");
    if (sortie) writeFileSync(sortie, JSON.stringify(releves));
    console.log(JSON.stringify(resumer(releves)));
  }
}
