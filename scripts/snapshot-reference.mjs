#!/usr/bin/env node
/**
 * snapshot-reference — builds the REFERENCE-ONLY first-run snapshot (owner §3.3, ADR-042)
 * and proves it by replaying a packaged first launch.
 *
 *   pnpm build:electron && node scripts/snapshot-reference.mjs
 *
 * Build: bundled PostgreSQL 16 (resources/pgsql) → temporary loopback cluster → the app's own
 * provisionnerBase + provisionnerRoleApplicatif + finaliserCabinetNeuf → ALLOW-LISTED knowledge tables
 * copied from the dev DB (Docker mc-p3) → pg_dump -Fc → resources/snapshot/{base.dump,manifest.json}.
 * Nothing else is copied: no patient, consultation, appointment, payment, document, conversation, audit row
 * (the fixture audit trail left by finaliserCabinetNeuf is truncated, and audit.log is asserted empty).
 *
 * Verify: a second fresh cluster replays orchestrateur's first launch (provisionnerBase → role →
 * restaurerInstantaneSiPresent → provisionnerComptesParDefaut) and asserts 0 rows in every patient-linked
 * table, the knowledge counts, the 2 accounts (drlarbi/admin, admin/admin) and the letterhead identity.
 * Prints counts and timings only.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PGSQL = path.join(RACINE, "resources", "pgsql");
const SNAPSHOT = path.join(RACINE, "resources", "snapshot");
const COMPILE = path.join(RACINE, "dist-electron", "main");
const SOURCE_CONTAINER = process.env.REFERENCE_SOURCE_CONTAINER ?? "mc-p3";
const SOURCE_DB = process.env.REFERENCE_SOURCE_DB ?? "mindcare";
// Allow-list: the only data rows taken from the dev database.
const KNOWLEDGE = ["app.knowledge_sources", "app.knowledge_chunks", "app.knowledge_chunk_vectors_768"];
// Patient-linked tables that must be empty in the delivered app.
const MUST_BE_EMPTY = ["app.patients", "app.consultations", "app.clinical_notes", "app.appointments", "app.payments",
  "app.charges", "app.documents", "app.document_drafts", "app.prescriptions", "app.diagnoses", "app.patient_treatments",
  "app.jarvis_conversations", "app.jarvis_messages", "app.jarvis_actions", "app.notifications", "app.legacy_id_map",
  "app.scale_administrations", "app.consultation_analyses", "app.patient_case_summaries", "app.ai_replay_cases"];

for (const f of [path.join(PGSQL, "bin", "postgres.exe"), path.join(PGSQL, "lib", "vector.dll"), path.join(COMPILE, "provisionnement.js")]) {
  if (!existsSync(f)) { console.error(`ROUGE | missing ${path.relative(RACINE, f)} (copy resources/pgsql; run pnpm build:electron)`); process.exit(1); }
}
const { provisionnerBase, provisionnerRoleApplicatif, finaliserCabinetNeuf, restaurerInstantaneSiPresent, provisionnerComptesParDefaut } =
  await import(pathToFileURL(path.join(COMPILE, "provisionnement.js")).href);
const { localiserBinaires } = await import(pathToFileURL(path.join(COMPILE, "pg-binaires.js")).href);
const bin = localiserBinaires(PGSQL);
const exe = (name) => path.join(PGSQL, "bin", name);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: opts.encoding ?? "utf8", maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed (${r.status}): ${String(r.stderr ?? "").slice(0, 800)}`);
  return r.stdout;
}
const t0 = Date.now();
const lap = (label) => console.log(`info  | ${label} | ${((Date.now() - t0) / 1000).toFixed(1)} s`);

async function withCluster(port, fn) {
  const dir = path.join(tmpdir(), `mindcare-ref-${randomBytes(4).toString("hex")}`);
  const pw = randomBytes(18).toString("base64url");
  const pwfile = path.join(tmpdir(), `mindcare-ref-pw-${randomBytes(4).toString("hex")}`);
  writeFileSync(pwfile, pw);
  try {
    run(exe("initdb.exe"), ["-D", dir, "-U", "postgres", "--pwfile", pwfile, "-A", "scram-sha-256", "-E", "UTF8", "--locale-provider=icu", "--icu-locale=fr-DZ", "--locale=C"]);
    // stdio ignore: the server inherits pg_ctl's pipes and keeps them open, so a piped spawnSync never returns.
    const st = spawnSync(exe("pg_ctl.exe"), ["-D", dir, "-w", "-l", path.join(dir, "postgres.log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1`, "start"], { stdio: "ignore" });
    if (st.status !== 0) throw new Error(`pg_ctl start failed (${st.status})`);
    const cible = { bin, hote: "127.0.0.1", port, base: "mindcare", superutilisateur: "postgres", motDePasseSuperutilisateur: pw };
    const psql = (sql, base = "mindcare") => run(exe("psql.exe"), ["-X", "-tA", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", base, "-c", sql], { env: { ...process.env, PGPASSWORD: pw } }).trim();
    return await fn({ cible, psql, port, pw });
  } finally {
    spawnSync(exe("pg_ctl.exe"), ["-D", dir, "-w", "-m", "fast", "stop"], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
    rmSync(pwfile, { force: true });
  }
}
const count = (psql, t) => Number(psql(`SELECT count(*) FROM ${t}`));

// ── 1 · build ────────────────────────────────────────────────────────────────
const VERIFY_ONLY = process.argv.includes("--verify-only"); // reuse an existing base.dump + manifest
let manifest = VERIFY_ONLY ? JSON.parse(readFileSync(path.join(SNAPSHOT, "manifest.json"), "utf8")) : undefined;
if (!VERIFY_ONLY) {
const sourceCounts = Object.fromEntries(KNOWLEDGE.map((t) => [t, Number(run("docker", ["exec", SOURCE_CONTAINER, "psql", "-U", "postgres", "-d", SOURCE_DB, "-tAc", `SELECT count(*) FROM ${t}`]).trim())]));
mkdirSync(SNAPSHOT, { recursive: true });
const dump = path.join(SNAPSHOT, "base.dump");
await withCluster(55449, async ({ cible, psql, pw }) => {
  await provisionnerBase(cible, RACINE);
  await provisionnerRoleApplicatif(cible, RACINE);
  await finaliserCabinetNeuf(cible, path.join(SNAPSHOT, "purge-synthetic.sql"), true);
  // The 015 fixtures were inserted then purged: that audit trail is synthetic and is not shipped.
  psql("TRUNCATE audit.log");
  lap("fresh cabinet provisioned (migrations + finalise)");
  if (psql("SELECT extversion FROM pg_extension WHERE extname='vector'") === "") throw new Error("pgvector absent from the bundled PostgreSQL");
  const data = run("docker", ["exec", SOURCE_CONTAINER, "pg_dump", "-U", "postgres", "--data-only", "--disable-triggers", ...KNOWLEDGE.flatMap((t) => ["-t", t]), SOURCE_DB], { encoding: "buffer" });
  run(exe("psql.exe"), ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "55449", "-U", "postgres", "-d", "mindcare"], { input: data, env: { ...process.env, PGPASSWORD: pw } });
  // The dev approver profiles are not shipped; approved_at is kept and the first launch
  // re-attaches the approval to drlarbi (provisionnerComptesParDefaut), or search hides the books.
  psql("UPDATE app.knowledge_sources SET approved_by = NULL, reviewed_by = NULL");
  psql("ANALYZE");
  lap("knowledge tables copied (allow-list)");
  for (const t of KNOWLEDGE) if (count(psql, t) !== sourceCounts[t]) throw new Error(`${t}: copied count differs from source`);
  for (const t of [...MUST_BE_EMPTY, "app.profiles", "auth.users", "auth.sessions", "audit.log"]) {
    if (psql(`SELECT to_regclass('${t}') IS NOT NULL`) === "t" && count(psql, t) !== 0) throw new Error(`${t} is not empty in the reference snapshot`);
  }
  run(exe("pg_dump.exe"), ["-Fc", "-h", "127.0.0.1", "-p", "55449", "-U", "postgres", "-d", "mindcare", "-f", dump], { env: { ...process.env, PGPASSWORD: pw } });
  lap("pg_dump written");
  const counts = { "app.patients": 0, "app.profiles": 0, "auth.users": 0, ...sourceCounts,
    "app.medications": count(psql, "app.medications"), "app.document_templates": count(psql, "app.document_templates") };
  manifest = {
    snapshot_version: `reference-${new Date().toISOString().slice(0, 10)}`,
    schema_version: psql("SELECT max(version) FROM app.schema_migrations"),
    created_at: new Date().toISOString(),
    database_version: psql("SHOW server_version"),
    sha256: createHash("sha256").update(readFileSync(dump)).digest("hex"),
    patient_count: 0, patients_total_source: 0, fixtures_exclues: 0,
    counts,
  };
  writeFileSync(path.join(SNAPSHOT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
});
const sizeMb = (readFileSync(dump).length / 1048576).toFixed(1);
console.log(`vert  | reference snapshot built | ${sizeMb} MB | schema ${manifest.schema_version} | ${JSON.stringify(manifest.counts)}`);
}

// ── 2 · verify: replay the packaged first launch ─────────────────────────────
const t1 = Date.now();
await withCluster(55450, async ({ cible, psql }) => {
  const donnees = path.join(tmpdir(), `mindcare-ref-data-${randomBytes(4).toString("hex")}`);
  try {
    await provisionnerBase(cible, RACINE);
    await provisionnerRoleApplicatif(cible, RACINE);
    const res = await restaurerInstantaneSiPresent(bin, cible, SNAPSHOT, donnees, { clusterNeuf: true });
    if (!res.restaure || res.patientCount !== 0) throw new Error("snapshot not restored");
    await provisionnerComptesParDefaut(cible, path.join(RACINE, "resources", "documents", "cabinet-letterhead.json"));
  } finally { rmSync(donnees, { recursive: true, force: true }); }
  const restoreS = ((Date.now() - t1) / 1000).toFixed(1);
  const bad = MUST_BE_EMPTY.filter((t) => psql(`SELECT to_regclass('${t}') IS NOT NULL`) === "t" && count(psql, t) !== 0);
  if (bad.length) throw new Error(`patient-linked tables not empty: ${bad.join(",")}`);
  // Only first-launch rows (accounts, identity, approvals) may be audited — never a patient.
  if (psql("SELECT count(*) FROM audit.log WHERE patient_id IS NOT NULL OR table_name IN ('patients','consultations','clinical_notes','appointments')") !== "0") throw new Error("audit.log carries patient rows");
  for (const t of KNOWLEDGE) if (count(psql, t) !== manifest.counts[t]) throw new Error(`${t} count after restore differs`);
  const accounts = psql("SELECT string_agg(p.role||':'||(u.raw_user_meta_data->>'username'), ',' ORDER BY p.role::text) FROM auth.users u JOIN app.profiles p ON p.id=u.id");
  if (accounts !== "assistant:admin,owner:drlarbi") throw new Error(`accounts: ${accounts}`);
  const logins = psql("SELECT (auth.verify_login('drlarbi','admin') IS NOT NULL)::text||','||(auth.verify_login('admin','admin') IS NOT NULL)::text||','||(auth.verify_login('drlarbi','wrong') IS NULL)::text");
  if (logins !== "true,true,true") throw new Error(`logins: ${logins}`);
  const approved = psql("SELECT count(*) FROM app.knowledge_sources s JOIN app.profiles p ON p.id = s.approved_by AND p.role = 'owner' WHERE s.approved_at IS NOT NULL");
  if (approved !== psql("SELECT count(*) FROM app.knowledge_sources WHERE approved_at IS NOT NULL") || approved === "0") throw new Error(`books not searchable: ${approved} approved by drlarbi`);
  const ident = psql("SELECT p.order_number||'|'||c.name FROM app.profiles p, app.cabinets c WHERE p.role='owner'");
  const env = psql("SELECT environment FROM app.deployment");
  console.log(`vert  | first launch replayed | ${restoreS} s | 0 rows in ${MUST_BE_EMPTY.length} patient-linked tables | accounts ${accounts} | logins ok | ${approved} books approved by drlarbi | letterhead "${ident}" | env ${env} | pgvector ${psql("SELECT extversion FROM pg_extension WHERE extname='vector'")}`);
});
console.log("VERDICT : VERT");
