#!/usr/bin/env node
// Aftercare V2 demo clinic — a THROWAWAY loopback cluster with 4 fictional patients and 90 days of signals.
// Never touches the cabinet database, never reads .env, never ships: the doctor tests the full loop today.
//   node scripts/aftercare-demo.mjs [--sanad-profile <uuid>] [--sanad-url http://127.0.0.1:<port>] [--port 3297] [--no-server]
// Prints the clinic URL. Type STOP (or Ctrl+C) to stop and delete everything.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { randomUUID, randomBytes } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const bin = process.env.AFTERCARE_TEST_PG_BIN ?? [path.join(root, "resources/pgsql/bin"), "E:/MindCare/alexa-v8-final/resources/pgsql/bin", "C:/Program Files/PostgreSQL/18/bin"].find(p => existsSync(path.join(p, "pg_ctl.exe")) || existsSync(path.join(p, "pg_ctl")));
if (!bin) throw new Error("PostgreSQL bin introuvable (AFTERCARE_TEST_PG_BIN).");
const exe = n => path.join(bin, process.platform === "win32" ? `${n}.exe` : n);
// --stop: ends a demo started in another terminal (server tree, cluster, temp folder).
if (process.argv.includes("--stop")) {
  const state = path.join(root, ".aftercare-demo.json");
  if (!existsSync(state)) { console.log("Aucune démo en cours."); process.exit(0); }
  const { pid, dataDir } = JSON.parse(readFileSync(state, "utf8"));
  try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch { /* already gone */ }
  if (dataDir && path.basename(path.dirname(dataDir)).startsWith("mindcare_aftercare_demo_")) { try { execFileSync(exe("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"], { stdio: "ignore", windowsHide: true }); } catch { /* stopped */ } rmSync(path.dirname(dataDir), { recursive: true, force: true }); }
  rmSync(state, { force: true }); console.log("Démo arrêtée, cluster jetable supprimé."); process.exit(0);
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PG|DATABASE_URL|MINDCARE.*DATABASE|AFTERCARE_|SANAD_/i.test(k)));
const dir = mkdtempSync(path.join(tmpdir(), "mindcare_aftercare_demo_")), data = path.join(dir, "data"), DB = "mindcare_aftercare_demo";
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej).listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const port = await freePort();
const psql = (sql, db = DB) => execFileSync(exe("psql"), ["-X", "-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", db, "-qAt", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 600000 });
const psqlFile = file => execFileSync(exe("psql"), ["-X", "-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", file], { encoding: "utf8", env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 600000 });
let started = false, server = null, sanad = null;
function stop(code = 0) {
  if (sanad?.stdin?.writable) sanad.stdin.write("STOP\n");
  if (server?.pid) { try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch { /* already gone */ } }
  if (started) { try { execFileSync(exe("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore", windowsHide: true }); } catch { /* already stopped */ } started = false; }
  if (path.basename(dir).startsWith("mindcare_aftercare_demo_")) rmSync(dir, { recursive: true, force: true });
  console.log("Démo arrêtée, cluster jetable supprimé."); process.exit(code);
}

// ── fictional story, deterministic ───────────────────────────────────────────────────────────────
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const algiers = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dayOf = (base, n) => { const d = new Date(base + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const at = (day, time) => `${day}T${time}:00+01:00`;
const q = v => `'${String(v).replaceAll("'", "''")}'`;
const CAB = "d0000000-0000-4000-8000-0000000000c1", DOC = "d1000000-0000-4000-8000-000000000001", RECEP = "d1000000-0000-4000-8000-000000000002";
/** profile: function (n) → {mood, sleep, miss} for day offset n ∈ [-89,0]. */
const patients = [
  { key: "lina", first: "Lina", last: "Démo", binding: "c0000000-0000-4000-8000-0000000000b1", portal: arg("sanad-profile", "e0000000-0000-4000-8000-000000000001"), seed: 7, change: -40, med: ["Sertraline", "50", "100"],
    day: (n, r) => { const after = n >= -28, p = r(); return { mood: after ? (p < .62 ? 3 : p < .9 ? 2 : 1) : n >= -40 ? (p < .35 ? 3 : p < .75 ? 2 : 1) : (p < .18 ? 3 : p < .62 ? 2 : 1), sleep: Math.round((after ? 6.6 + r() * 1.6 : 5 + r() * 1.8) * 2) / 2, skip: r() < .16, miss: r() < .08 }; } },
  { key: "yacine", first: "Yacine", last: "Démo", binding: "c0000000-0000-4000-8000-0000000000b2", portal: "e0000000-0000-4000-8000-000000000002", seed: 11, med: ["Escitalopram", "10"],
    day: (n, r) => { const late = n >= -9, p = r(); return { mood: late ? (p < .7 ? 1 : 2) : (p < .55 ? 3 : 2), sleep: Math.round((late ? 4.5 + r() * 1.2 : 6.8 + r() * 1.2) * 2) / 2, skip: r() < .12, miss: late ? r() < .45 : r() < .05, effect: n === -3 ? "Je me sens agité le soir et je dors très mal depuis quelques jours." : null }; } },
  { key: "amel", first: "Amel", last: "Démo", binding: "c0000000-0000-4000-8000-0000000000b3", portal: "e0000000-0000-4000-8000-000000000003", seed: 19, med: ["Lamotrigine", "100"],
    day: (n, r) => { const p = r(); return { mood: p < .5 ? 3 : p < .85 ? 2 : 1, sleep: Math.round((6.5 + r() * 1.4) * 2) / 2, skip: n > -9 || r() < .2, miss: r() < .06 }; } },
  { key: "sofiane", first: "Sofiane", last: "Démo", binding: "c0000000-0000-4000-8000-0000000000b4", portal: "e0000000-0000-4000-8000-000000000004", seed: 23, med: ["Quétiapine", "25"],
    day: (n, r) => { const p = r(), better = n >= -20; return { mood: better ? (p < .6 ? 3 : 2) : (p < .4 ? 3 : p < .85 ? 2 : 1), sleep: Math.round((better ? 7 + r() * 1.2 : 6.2 + r() * 1.2) * 2) / 2, skip: r() < .1, miss: r() < .04 }; } },
];
const moods = ["difficult", "mixed", "calm"], emotions = { 1: ["sad", "anxious"], 2: ["tired", "anxious"], 3: ["calm", "happy"] };

function clinicSql(today) {
  const s = [];
  s.push(`SELECT app.set_deployment_environment('cloud-dev','Démo Aftercare V2 — données fictives');`);
  s.push(`INSERT INTO app.cabinets(id,name) VALUES(${q(CAB)},'Cabinet de démonstration (fictif)');`);
  s.push(`INSERT INTO auth.users(id,email,encrypted_password) VALUES(${q(DOC)},'demo.docteure@aftercare.invalid',public.crypt('Demo-Aftercare-Synthetique-2026!',public.gen_salt('bf'))),(${q(RECEP)},'demo.accueil@aftercare.invalid',public.crypt('Demo-Aftercare-Synthetique-2026!',public.gen_salt('bf')));`);
  s.push(`INSERT INTO app.profiles(id,cabinet_id,role,full_name,is_active) VALUES(${q(DOC)},${q(CAB)},'owner','Dr Démo (fictive)',true),(${q(RECEP)},${q(CAB)},'assistant','Accueil démo',true);`);
  patients.forEach((p, i) => {
    const pid = `d2000000-0000-4000-8000-00000000000${i + 1}`, mid = `d7000000-0000-4000-8000-00000000000${i + 1}`, tid = `d8000000-0000-4000-8000-00000000000${i + 1}`;
    Object.assign(p, { pid, tid });
    s.push(`INSERT INTO app.patients(id,cabinet_id,practitioner_id,record_number,first_name,last_name,phone,is_synthetic) VALUES(${q(pid)},${q(CAB)},${q(DOC)},'DEMO-${i + 1}',${q(p.first)},${q(p.last)},'000000000${i}',true);`);
    s.push(`INSERT INTO app.medications(id,inn,brand_name) VALUES(${q(mid)},${q(p.med[0])},${q(p.med[0] + " (démo)")});`);
    s.push(`INSERT INTO app.patient_treatments(id,cabinet_id,practitioner_id,patient_id,medication_id,dose,dose_unit,frequency,timing,instructions,start_date,is_synthetic) VALUES(${q(tid)},${q(CAB)},${q(DOC)},${q(pid)},${q(mid)},${q(p.med[1])},'mg','Une fois par jour','["matin"]','Au petit-déjeuner.',${q(dayOf(today, -90))},true);`);
    s.push(`INSERT INTO app.appointments(id,cabinet_id,practitioner_id,patient_id,starts_at,ends_at,status,is_synthetic) VALUES(gen_random_uuid(),${q(CAB)},${q(DOC)},${q(pid)},${q(at(dayOf(today, i + 1), "10:30"))},${q(at(dayOf(today, i + 1), "11:00"))},'confirmed',true);`);
  });
  // Doctor-side gates, as the doctor: binding verification and treatment snapshots, exactly as in the app.
  // The snapshot's source version is read as superuser (private helper), then the doctor publishes it through the gate.
  patients.forEach((p, i) => s.push(`SELECT set_config('demo.v${i}',app.aftercare_snapshot_source(${q(p.pid)},'treatment',${q(p.tid)})->>'sourceVersion',false);`));
  s.push(`SELECT set_config('request.jwt.claim.sub',${q(DOC)},false); SET ROLE authenticated;`);
  patients.forEach((p, i) => {
    s.push(`SELECT app.verify_aftercare_binding(${q(p.binding)},${q(p.pid)},${q(p.portal)},'self','Démo : identité et consentement fictifs vérifiés',1,true);`);
    s.push(`SELECT 1 FROM app.publish_aftercare_clinical_snapshot(${q(p.binding)},'treatment',${q(p.tid)},current_setting('demo.v${i}'),0,'["08:00"]'::jsonb,false,gen_random_uuid(),true);`);
  });
  s.push(`RESET ROLE;`);
  // Back-date the first snapshots to the start of the story (fixture only; the gate stamps "now").
  s.push(`UPDATE app.aftercare_events SET envelope=jsonb_set(jsonb_set(envelope,'{effectiveAt}',to_jsonb(${q(at(dayOf(today, -90), "10:00"))}::text)),'{emittedAt}',to_jsonb(${q(at(dayOf(today, -90), "10:00"))}::text)) WHERE direction='outgoing';`);
  const lina = patients[0];
  s.push(`UPDATE app.patient_treatments SET dose='100' WHERE id=${q(lina.tid)};`);
  s.push(`SELECT set_config('demo.vl',app.aftercare_snapshot_source(${q(lina.pid)},'treatment',${q(lina.tid)})->>'sourceVersion',false);`);
  s.push(`SELECT set_config('request.jwt.claim.sub',${q(DOC)},false); SET ROLE authenticated;`);
  s.push(`SELECT 1 FROM app.publish_aftercare_clinical_snapshot(${q(lina.binding)},'treatment',${q(lina.tid)},current_setting('demo.vl'),1,'["08:00"]'::jsonb,false,gen_random_uuid(),true);`);
  s.push(`RESET ROLE;`);
  s.push(`UPDATE app.aftercare_events SET envelope=jsonb_set(envelope,'{effectiveAt}',to_jsonb(${q(at(dayOf(today, lina.change), "11:00"))}::text)) WHERE direction='outgoing' AND binding_id=${q(lina.binding)} AND (envelope->>'version')::int=2;`);
  // Patient signals, through the transport gate as the transport would deliver them.
  s.push(`SET ROLE mindcare_app;`);
  const env = (p, kind, body, when) => `SELECT app.ingest_aftercare_event(${q(CAB)},${q(JSON.stringify({ schemaVersion: 2, eventId: randomUUID(), patientId: p.portal, bindingId: p.binding, objectId: randomUUID(), version: 1, effectiveAt: when, emittedAt: when, source: "sanad", correlationId: randomUUID(), shareState: "shared", object: { kind, body } }))}::jsonb);`;
  for (const p of patients) {
    const r = rng(p.seed);
    for (let n = -89; n <= 0; n++) {
      const d = p.day(n, r), day = dayOf(today, n);
      if (!d.skip && n < 0) s.push(env(p, "checkin", { date: day, mood: moods[d.mood - 1], emotion: emotions[d.mood][r() < .5 ? 0 : 1], sleepHours: d.sleep, ...(d.effect ? { effects: d.effect } : {}) }, at(day, "21:30")));
      if (n < 0 || n === 0) s.push(env(p, "adherence", { treatmentId: p.tid, treatmentVersion: p === lina && n >= lina.change ? 2 : 1, scheduledAt: at(day, "08:00"), status: d.miss ? "forgotten" : "taken" }, at(day, "08:10")));
      if (d.effect) s.push(env(p, "adverse", { text: d.effect, treatmentId: p.tid }, at(day, "22:00")));
    }
  }
  s.push(env(patients[2], "journal", { format: "free", status: "saved", text: "Je n’ai pas eu le courage d’ouvrir l’application ces derniers jours. Tout va un peu trop vite au travail.", emotionTag: "tired" }, at(dayOf(today, -9), "23:10")));
  s.push(env(patients[1], "message", { category: "effect", text: "Bonjour docteure, depuis quelques jours je dors très mal. Est-ce que je dois continuer le traitement le soir ?", status: "sent", simulation: true }, at(dayOf(today, -1), "20:40")));
  s.push(`RESET ROLE;`);
  return s.join("\n");
}

try {
  execFileSync(exe("initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C", "--no-instructions", "--no-sync"], { stdio: "ignore", env, windowsHide: true });
  execFileSync(exe("pg_ctl"), ["-D", data, "-l", path.join(dir, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"], { stdio: "ignore", env, windowsHide: true }); started = true;
  psql(`CREATE DATABASE ${DB};`, "postgres");
  // Same order as electron/main/provisionnement.ts provisionnerBase (005 before 015, 005b after 073).
  const mig = readdirSync(path.join(root, "supabase/migrations")).filter(f => /^\d{3}.*\.sql$/.test(f)).sort();
  const files = [...mig.filter(f => f < "015_seed_data").map(f => `supabase/migrations/${f}`), "supabase/bootstrap/005_scales_fixed_ids.sql",
    ...mig.filter(f => f >= "015_seed_data" && f < "073_medication_catalog_enrich").map(f => `supabase/migrations/${f}`), "supabase/migrations/073_medication_catalog_enrich.sql",
    "supabase/bootstrap/005b_medications_fingerprints.sql", ...mig.filter(f => f > "073_medication_catalog_enrich.sql").map(f => `supabase/migrations/${f}`)];
  psqlFile(path.join(root, "supabase/bootstrap/000_platform_compat.sql"));
  psql("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mindcare_app') THEN CREATE ROLE mindcare_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION; END IF; END $$;");
  const t0 = Date.now();
  for (const f of files) psqlFile(path.join(root, f));
  console.log(`PASS ${files.length} migrations sur un cluster jetable (${Math.round((Date.now() - t0) / 1000)} s)`);
  psql("GRANT authenticated,anon TO mindcare_app; ALTER ROLE mindcare_app LOGIN NOINHERIT;");
  psqlFile(path.join(root, "resources/snapshot/purge-synthetic.sql"));
  // --with-sanad: the patient app starts first (its own throwaway cluster and 90-day story), so Lina's clinic binding
  // points at that fictional portal account and both apps share one HMAC key on loopback.
  const key = process.env.AFTERCARE_DEMO_BRIDGE_KEY ?? randomBytes(32).toString("hex"), web = Number(arg("port", "3297"));
  let portal = arg("sanad-url");
  if (process.argv.includes("--with-sanad")) {
    const sanadRoot = arg("sanad-root", [path.resolve(root, "../../../../sanad-aftercare-v2"), "E:/MindCare/sanad-aftercare-v2"].find(p => existsSync(path.join(p, "scripts/sanad-master-local.mjs"))));
    if (!sanadRoot) throw new Error("Dépôt Sanad introuvable (--sanad-root).");
    sanad = spawn(process.execPath, ["scripts/sanad-master-local.mjs", "--synthetic", "--demo"], { cwd: sanadRoot, windowsHide: true, stdio: ["pipe", "pipe", "inherit"], env: { ...env, SANAD_LINK_BRIDGE_KEY: key, SANAD_LINK_CLINIC_PORT: String(web), SANAD_CLINIC_ROOT: root } });
    const runtime = await new Promise((resolve, reject) => { let buf = ""; sanad.stdout.on("data", c => { process.stdout.write(c); buf += c; const m = buf.match(/SYNTHETIC_BROWSER_RUNTIME ({.*})/); if (m) resolve(JSON.parse(m[1])); }); sanad.once("exit", () => reject(new Error("Sanad n'a pas démarré."))); });
    patients[0].portal = runtime.profileId; portal = new URL(runtime.portal).origin;
    console.log(`SANAD_DEMO_URL=${runtime.portal}`);
  }
  const today = algiers(), sqlPath = path.join(dir, "demo.sql");
  writeFileSync(sqlPath, "BEGIN;\n" + clinicSql(today) + "\nCOMMIT;\n");
  psqlFile(sqlPath);
  // The patient app already holds these snapshots (its own demo story): mark them delivered so no conflicting copy is sent.
  if (portal) psql("UPDATE app.aftercare_events SET delivered_at=now(),status='applied' WHERE direction='outgoing';");
  const counts = psql("SELECT (SELECT count(*) FROM app.aftercare_bindings)||' liaisons, '||(SELECT count(*) FROM app.aftercare_objects WHERE source='sanad')||' signaux patients';").trim();
  console.log(`PASS démo : ${counts}`);
  if (process.argv.includes("--no-server")) stop(0);
  server = spawn(process.execPath, [path.join(root, "scripts/start-aftercare-qualification.mjs")], { cwd: root, windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
    env: { ...env, NEXT_TELEMETRY_DISABLED: "1", AFTERCARE_NATIVE_QUALIFICATION: "synthetic", AFTERCARE_DEMO: "synthetic", MINDCARE_LIVE_CHECK: "1", AFTERCARE_CLINIC_PORT: String(web), HOSTNAME: "127.0.0.1",
      MINDCARE_DATABASE_URL: `postgresql://mindcare_app@127.0.0.1:${port}/${DB}`,
      // Local voice (dictation): the worktree has the models but not the Python runtime; use the main checkout's.
      ...(() => { const v = process.env.ALEXA_VOICE_ROOT ?? [path.join(root, "resources/voix"), "E:/MindCare/alexa-v8-final/resources/voix"].find(p => existsSync(path.join(p, "python", "python.exe"))); return v ? { ALEXA_VOICE_ROOT: v } : {}; })(),
      ...(portal ? { AFTERCARE_ENABLED: "synthetic", AFTERCARE_BRIDGE_URL: `${portal}/api/sanad/bridge`, AFTERCARE_BRIDGE_KEY: key, AFTERCARE_CLINIC_ID: CAB } : {}) } });
  writeFileSync(path.join(root, ".aftercare-demo.json"), JSON.stringify({ clinic: `http://127.0.0.1:${web}/suivi`, login: "demo.docteure@aftercare.invalid", reception: "demo.accueil@aftercare.invalid", note: "Mot de passe fictif : voir scripts/aftercare-demo.mjs (données synthétiques uniquement)", pid: process.pid, pgPort: port, dataDir: data }, null, 2));
  console.log(`AFTERCARE_DEMO_URL=http://127.0.0.1:${web}/suivi`);
  process.once("SIGINT", () => stop(0)); process.stdin.setEncoding("utf8"); process.stdin.on("data", c => { if (String(c).includes("STOP")) stop(0); });
  server.once("exit", () => stop(0));
} catch (e) {
  console.error("Démo impossible :", e.message?.split("\n").slice(0, 6).join(" | "));
  stop(1);
}
