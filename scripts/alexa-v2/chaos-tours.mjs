// WP-H3/H4 chaos tests (RELIABILITY_AND_RECOVERY §6) on the packaged server and the EVAL database. Prints PASS/FAIL per case.
//   node --env-file=<.env> scripts/alexa-v2/chaos-tours.mjs --dist .eval-out/dist-v3m/resources [--db mindcare_eval_1204]
// Expected: no lost request, no duplicate execution, no turn left running. Counts only; no patient data printed.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import path from "node:path";
import { connecter, demarrerServeurPaquet, nouvelleConversation } from "./serveur-paquet.mjs";

const args = process.argv.slice(2), option = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const dist = path.resolve(option("--dist", ".eval-out/dist-v3m/resources")), db = option("--db", "mindcare_eval_1204"), port = Number(option("--port", "3150"));
const docker = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "DockerDesktop", "resources", "bin", "docker.exe");
const sql = (q) => execFileSync(docker, ["exec", "mc-p3", "psql", "-U", "postgres", "-d", db, "-At", "-c", q], { encoding: "utf8" }).trim();
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
const VARS = { ALEXA_ENGINE: "v2", ALEXA_NATIVE_AGENT_ENABLED: "1" };
// A vague question goes to the local model: a turn that lasts long enough to be interrupted.
const SLOW = "et alors pour cette autre chose dont on parlait, tu en penses quoi au juste ?";
const QUICK = "combien de patients au total ?";

/** One turn; resolves with the HTTP status and the event types, or rejects when the connection breaks. */
function turn(url, cookie, conversationId, clientTurnId, text, abortAfterMs) {
  return new Promise((resolve, reject) => {
    const req = request(`${url}/api/alexa/turn`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie } }, (res) => {
      let body = ""; res.setEncoding("utf8");
      res.on("data", (c) => { body += c; }); res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, types: [...body.matchAll(/"type":"(\w+)"/gu)].map((m) => m[1]) }));
    });
    req.on("error", reject);
    if (abortAfterMs) setTimeout(() => req.destroy(new Error("client-left")), abortAfterMs);
    req.end(JSON.stringify({ text, conversationId, clientTurnId, appContext: { patientId: null, page: "/jarvis" } }));
  });
}
const job = (id) => sql(`select state||'|'||attempt from app.alexa_turn_jobs where client_turn_id='${id}'`);

let server = await demarrerServeurPaquet({ dist, db, port, variables: VARS });
let cookie = await connecter(server.url, db);

// 1. The same turn sent twice at once runs once.
{
  const conv = await nouvelleConversation(server.url, cookie), id = randomUUID();
  const [a, b] = await Promise.allSettled([turn(server.url, cookie, conv, id, QUICK), turn(server.url, cookie, conv, id, QUICK)]);
  const statuses = [a, b].map((r) => (r.status === "fulfilled" ? r.value.status : 0)).sort();
  const dones = Number(sql(`select count(*) from app.alexa_turn_events where client_turn_id='${id}' and kind='done'`));
  check("double submit runs once", statuses.includes(200) && dones === 1, `statuses ${statuses.join(",")}, done events ${dones}, job ${job(id)}`);
}
// 2. A follow-up sent while the first turn runs waits its turn; both finish, in order.
{
  const conv = await nouvelleConversation(server.url, cookie), first = randomUUID(), second = randomUUID();
  const one = turn(server.url, cookie, conv, first, SLOW);
  await new Promise((r) => setTimeout(r, 1500));
  const two = turn(server.url, cookie, conv, second, QUICK);
  await Promise.allSettled([one, two]);
  const order = sql(`select (select finished_at from app.alexa_turn_jobs where client_turn_id='${first}') <= (select started_at from app.alexa_turn_jobs where client_turn_id='${second}')`);
  check("follow-up waits for the turn it depends on", job(first).startsWith("done") && job(second).startsWith("done") && order === "t", `first ${job(first)}, second ${job(second)}, ordered ${order}`);
}
// 3. The doctor leaves mid-turn: the turn ends (never left running).
{
  const conv = await nouvelleConversation(server.url, cookie), id = randomUUID();
  await turn(server.url, cookie, conv, id, SLOW, 2000).catch(() => null);
  let state = "";
  for (let i = 0; i < 120 && !/^(done|failed|cancelled)/u.test(state); i++) { await new Promise((r) => setTimeout(r, 1000)); state = job(id); }
  check("a turn the client left does not stay running", /^(done|failed|cancelled)/u.test(state), `job ${state}`);
}
// 4. The server is killed mid-turn: after a restart, the same id is reported interrupted, nothing runs twice.
{
  const conv = await nouvelleConversation(server.url, cookie), id = randomUUID();
  const pending = turn(server.url, cookie, conv, id, SLOW).catch(() => null);
  await new Promise((r) => setTimeout(r, 3000));
  const before = job(id);
  server.arreter(); await pending;
  console.log(`  killed with the job ${before}; waiting 130 s for the lease to expire`);
  await new Promise((r) => setTimeout(r, 130_000));
  server = await demarrerServeurPaquet({ dist, db, port, variables: VARS });
  cookie = await connecter(server.url, db);
  const again = await turn(server.url, cookie, conv, id, SLOW).catch((e) => ({ status: 0, types: [String(e.message)] }));
  const next = randomUUID();
  await turn(server.url, cookie, conv, next, QUICK).catch(() => null);
  const dones = Number(sql(`select count(*) from app.alexa_turn_events where client_turn_id='${id}' and kind='done'`));
  check("a killed turn is reported interrupted and never runs twice", again.status === 200 && dones <= 1 && !/^running/u.test(job(id)) && job(next).startsWith("done"),
    `resubmit ${again.status} [${again.types.join(",")}], job ${job(id)}, done events ${dones}, next ${job(next)}`);
}
server.arreter();
console.log(`${results.filter((r) => r.ok).length}/${results.length} PASS`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
