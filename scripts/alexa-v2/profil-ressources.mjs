// WP-H1 — mémoire et CPU par processus pendant un profil de charge. Aucune donnée patient, aucun accès base.
//   node scripts/alexa-v2/profil-ressources.mjs --profil <nom> [--duree 60] [--sortie .eval-out/ressources.jsonl]
// Échantillonne chaque seconde (une seule boucle PowerShell) : pic de mémoire de travail et CPU moyen par nom de
// processus, mémoire libre minimale du système. Une ligne JSON par profil, ajoutée au fichier de sortie.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const option = (nom, defaut) => (process.argv.includes(nom) ? process.argv[process.argv.indexOf(nom) + 1] : defaut);
const profil = option("--profil", "sans-nom"), duree = Number(option("--duree", "60")), sortie = option("--sortie", ".eval-out/ressources.jsonl");
// Les processus du cabinet : Next/Electron (node, electron, MindCare), modèle local, voix (python), base (Docker en dev).
const NOMS = ["node", "electron", "MindCare", "llama-server", "python", "pythonw", "postgres", "vmmem", "vmmemWSL", "com.docker.backend"];

export function resumer(echantillons, coeurs) {
  const parNom = {};
  for (const e of echantillons) for (const p of e.p) {
    const s = (parNom[p.n] ??= { pic: 0, cpuDebut: null, cpuFin: 0, tDebut: e.t, tFin: e.t });
    s.pic = Math.max(s.pic, p.ws);
    if (s.cpuDebut === null) { s.cpuDebut = p.cpu; s.tDebut = e.t; }
    s.cpuFin = p.cpu; s.tFin = e.t;
  }
  const processus = Object.fromEntries(Object.entries(parNom).map(([n, s]) => {
    const secondes = (s.tFin - s.tDebut) / 1000;
    return [n, { picMo: Math.round(s.pic / 2 ** 20), cpuPct: secondes > 0 ? Math.round((100 * (s.cpuFin - s.cpuDebut)) / secondes / coeurs) : null }];
  }));
  return { processus, libreMinMo: Math.min(...echantillons.map((e) => e.libre)) };
}

function echantillonner() {
  const noms = NOMS.map((n) => `'${n}'`).join(",");
  // Get-Process somme les instances d'un même nom à chaque seconde (CPU cumulé, mémoire additionnée).
  const script = `$out=@(); $fin=(Get-Date).AddSeconds(${duree}); while((Get-Date) -lt $fin){ $t=[DateTimeOffset]::Now.ToUnixTimeMilliseconds(); $libre=[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024); $p=Get-Process -Name ${noms} -ErrorAction SilentlyContinue | Group-Object Name | ForEach-Object { [pscustomobject]@{ n=$_.Name; ws=($_.Group|Measure-Object WorkingSet64 -Sum).Sum; cpu=($_.Group|Measure-Object CPU -Sum).Sum } }; $out+=[pscustomobject]@{ t=$t; libre=$libre; p=@($p) }; Start-Sleep -Milliseconds 1000 }; $out | ConvertTo-Json -Depth 4 -Compress`;
  const brut = execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 2 ** 20, timeout: (duree + 120) * 1000 });
  const lu = JSON.parse(brut);
  return (Array.isArray(lu) ? lu : [lu]).map((e) => ({ t: e.t, libre: e.libre, p: (Array.isArray(e.p) ? e.p : e.p ? [e.p] : []).map((x) => ({ n: x.n, ws: Number(x.ws), cpu: Number(x.cpu ?? 0) })) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/u, "$1"))) {
  // Auto-contrôle : deux échantillons synthétiques donnent le pic et un CPU de 50 % sur 2 cœurs.
  const test = resumer([{ t: 0, libre: 900, p: [{ n: "x", ws: 2 ** 20, cpu: 0 }] }, { t: 1000, libre: 800, p: [{ n: "x", ws: 3 * 2 ** 20, cpu: 1 }] }], 2);
  if (test.processus.x.picMo !== 3 || test.processus.x.cpuPct !== 50 || test.libreMinMo !== 800) throw new Error("auto-contrôle échoué");
  const coeurs = os.cpus().length;
  const ligne = { profil, duree, quand: new Date().toISOString(), machine: { cpu: os.cpus()[0]?.model, coeurs, ramGo: +(os.totalmem() / 2 ** 30).toFixed(1) }, ...resumer(echantillonner(), coeurs) };
  mkdirSync(path.dirname(sortie), { recursive: true });
  appendFileSync(sortie, `${JSON.stringify(ligne)}\n`);
  console.log(JSON.stringify(ligne, null, 1));
}
