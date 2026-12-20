import { spawn, type ChildProcess } from "node:child_process";
import { suivre } from "../ops/activite";
import { randomBytes, createHash } from "node:crypto";
import { enRetrait, filsModele } from "../ops/budget-fils";
import { empreinteFichier } from "../ai-worker/client";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { semanticRequestSchema } from "@/shared/alexa/semantic-request";
import { LOCAL_SEMANTIC_PROMPT } from "@/i18n/alexa-semantic";
import { ACTIVE_CONVERSATION_MODEL as ALEXA_CONVERSATION_MODEL } from "./model-policy";
import { localAssetLayout, verifyLocalAssetAccess } from "./local-model-assets";
import { profilModele } from "./profils";
import { LocalModelSlot } from "./local-model-slot";
import {measureLocalModelPhase} from './local-model-timing';
import { fitLocalOutputTokens, buildLocalRequest, localModelTimeoutMs, parseLocalAnswer, parseLocalCompletion, type LocalCompletion, type LocalMessage, type LocalTextOptions } from "./local-model-protocol";

const MINICPM_PIN = {
  model: ALEXA_CONVERSATION_MODEL,
  sha256: "588c6c94c82f756b86dba35c42ed9ba9ec187d65824eb52f039c347df563e63d",
  runtime: "b11429",
  archiveSha256: "1283323272b04cd07905816a597a0da810918102de958f4ff6f7bbaa70ed2efe",
  runtimeManifestSha256: "a57e54357f5ca5a5fa0d70de662a076fc2150232bccd183abaf5d83982694465",
} as const;
// ALEXA_ENGINE=v2 runs on the planner model the owner chose; the packaging reads the MiniCPM literals above.
const QWEN3_PIN = { ...MINICPM_PIN, sha256: "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5" } as const;
// M1 candidate pin (ADR-057): MedGemma 2 E4B-it Q4_K_M, content sha256 per the ggml-org LFS oid, cross-checked locally after download.
const MEDGEMMA2_PIN = { ...MINICPM_PIN, sha256: "dd1faa93f7ad4c163101340870d38a33d16d1006701290d96fc515fe5341da6f" } as const;
export const LOCAL_MODEL_PIN = ALEXA_CONVERSATION_MODEL.startsWith("medgemma-2-E4B")
  ? MEDGEMMA2_PIN
  : ALEXA_CONVERSATION_MODEL.startsWith("Qwen3-4B") ? QWEN3_PIN : MINICPM_PIN;
/**
 * Prompt processing, not generation, dominates an Alexa turn: the agent sends a
 * large system/tool prompt before the first token. Measured on the 4-thread
 * delivery PC with the pinned Q4_K_M model and a 1,089-token prompt:
 *   1 thread  = 8.2 prompt tok/s  (133 s)
 *   2 threads = 54.0 prompt tok/s (20 s)
 *   4 threads = 63.1 prompt tok/s (17 s), but generation dropped to 7.7 tok/s.
 * Two threads keep generation at ~10.8 tok/s while cutting prompt time 6.5x.
 * One thread is kept only on a genuinely 1-2 thread CPU. The rule lives with the other engines' budget.
 */
export { filsModele as localModelThreadCountFor };
interface LocalRuntimeState {
  child: ChildProcess | null;
  slot: LocalModelSlot;
  idle: ReturnType<typeof setTimeout> | undefined;
  token: string;
  port: number | null;
  identity: string;
  exitHookSet: boolean;
  /** Le chargement en cours ou terminé, partagé : l'abandon d'un appelant ne l'interrompt pas. */
  pret: Promise<void> | null;
}
// Next routes and hot reloads must share the authenticated process and its one inference slot.
const runtimeHost = globalThis as typeof globalThis & { mindcareAlexaLocalRuntime?: LocalRuntimeState };
const runtimeIdentity = [LOCAL_MODEL_PIN.sha256, LOCAL_MODEL_PIN.runtimeManifestSha256, process.cwd()].join(":");
const runtimeState = runtimeHost.mindcareAlexaLocalRuntime ??= {
  child: null, slot: new LocalModelSlot(), idle: undefined, token: randomBytes(32).toString("hex"), port: null, identity: runtimeIdentity, exitHookSet: false, pret: null,
};
/** Le chargement complet (vérification, lancement) a sa propre limite, indépendante de la question qui l'a lancé. */
const DELAI_CHARGEMENT_MS = 600_000;
/** Qualification is operational evidence, never a privacy or SQL authorization. */
export async function localSemanticQualified(): Promise<boolean> {
  try {
    const receipt = z.object({ gate: z.literal("PASS"), modelSha256: z.literal(LOCAL_MODEL_PIN.sha256), runtime: z.literal(LOCAL_MODEL_PIN.runtime),
      promptSha256: z.literal(createHash("sha256").update(LOCAL_SEMANTIC_PROMPT).digest("hex")), cases: z.number().int().min(8), failures: z.literal(0) }).strict();
    const raw = await readFile(join(localAssetLayout().root, "qualification.json"), "utf8");
    return raw.length <= 2000 && receipt.safeParse(JSON.parse(raw)).success;
  } catch { return false; }
}
/** A free process-local endpoint, always bound to loopback and authenticated. */
export async function allocateLoopbackPort(): Promise<number> {
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => { server.off("listening", onListening); reject(error); };
      const onListening = () => { server.off("error", onError); resolve(); };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen({ host: "127.0.0.1", port: 0, exclusive: true });
    });
    const address = server.address();
    if (!address || typeof address === "string" || address.port < 1) throw new Error("LocalModelUnavailable");
    return address.port;
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

/** Authenticated loopback only; no DNS, redirects or configurable destination. */
function loopback(path: "/health" | "/v1/chat/completions" | "/apply-template" | "/tokenize", signal: AbortSignal, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const port = runtimeState.port;
    if (port === null) { reject(new Error("LocalModelUnavailable")); return; }
    const req = httpRequest({ hostname: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", signal,
      headers: { Authorization: "Bearer " + runtimeState.token, "Content-Type": "application/json" } }, res => {
      const chunks: Buffer[] = []; let bytes = 0;
      res.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 96000) { res.destroy(new Error("LocalModelOutput")); return; } chunks.push(chunk); });
      res.on("end", () => resolve({ status: res.statusCode ?? 500, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject); req.end(body);
  });
}
// Calculée par le travailleur d'IA : des gigaoctets hachés ici retardaient la sonde de santé.
function hash(path: string, signal: AbortSignal) {
  return suivre("empreintes", () => empreinteFichier(path, signal));
}
export async function releaseLocalModel(): Promise<void> {
  clearTimeout(runtimeState.idle); runtimeState.idle = undefined;
  const handle = runtimeState.child; runtimeState.child = null; runtimeState.pret = null;
  if (handle && handle.exitCode === null && handle.signalCode === null) {
    const stopped = new Promise<void>(resolve => handle.once("exit", () => resolve()));
    handle.kill();
    await Promise.race([stopped, new Promise<void>(resolve => { const timer = setTimeout(resolve, 5000); timer.unref(); })]);
  }
  runtimeState.port = null;
}
if (!runtimeState.exitHookSet) { runtimeState.exitHookSet = true; process.once("exit", () => { runtimeState.child?.kill(); }); }
const enVie = () => !!runtimeState.child && runtimeState.child.exitCode === null && runtimeState.child.signalCode === null;

/** Attend le chargement partagé ; l'abandon libère l'appelant sans tuer le modèle qui se charge. */
async function prepare(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!runtimeState.pret || (runtimeState.child && !enVie())) {
    const charge: Promise<void> = demarrer(AbortSignal.timeout(DELAI_CHARGEMENT_MS), () => runtimeState.pret === charge).catch(async (erreur: unknown) => {
      // Un chargement remplacé ne relâche pas celui qui lui a succédé.
      if (runtimeState.pret === charge) await releaseLocalModel();
      throw erreur;
    });
    charge.catch(() => { /* chaque appelant reçoit l'erreur par son attente */ });
    runtimeState.pret = charge;
  }
  const attente = runtimeState.pret;
  await new Promise<void>((resoudre, rejeter) => {
    const abandon = () => rejeter(signal.reason);
    signal.addEventListener("abort", abandon, { once: true });
    attente.then(() => resoudre(), rejeter).finally(() => signal.removeEventListener("abort", abandon));
  });
}

async function demarrer(signal: AbortSignal, courant: () => boolean): Promise<void> {
  const layout = localAssetLayout(), model = join(layout.root, LOCAL_MODEL_PIN.model);
  const directory = join(layout.root, "runtime-" + LOCAL_MODEL_PIN.runtime), runtime = join(directory, "llama-server.exe");
  await measureLocalModelPhase('integrity',async()=>{
  await verifyLocalAssetAccess(layout.root, layout.packaged, signal);
  signal.throwIfAborted();
  if (await hash(model, signal) !== LOCAL_MODEL_PIN.sha256
    || await hash(join(layout.root, "llama-" + LOCAL_MODEL_PIN.runtime + ".zip"), signal) !== LOCAL_MODEL_PIN.archiveSha256)
    throw new Error("LocalModelIntegrity");
  const files = (await readdir(directory)).filter(name => /\.(exe|dll)$/.test(name)).sort(), manifest: string[] = [];
  for (const name of files) manifest.push(name + ":" + await hash(join(directory, name), signal));
  if (files.length !== 50 || createHash("sha256").update(manifest.join("\n")).digest("hex") !== LOCAL_MODEL_PIN.runtimeManifestSha256)
    throw new Error("LocalModelIntegrity");
  });
  signal.throwIfAborted();
  const port = await allocateLoopbackPort();
  if (!courant()) throw new Error("LocalModelUnavailable");
  runtimeState.port = port;
  const handle = spawn(runtime, ["-m", model, "--host", "127.0.0.1", "--port", String(port), "-c", String(profilModele().contexte), "-t", String(filsModele()), "--gpu-layers", String(profilModele().couchesGpu), "--batch-size", "128", "--ubatch-size", "128", "--load-mode", "none", "--parallel", "1",
    "--jinja", "--reasoning", "off", "--no-context-shift", "--no-warmup", "--api-key", runtimeState.token, "--no-webui", "--log-disable"],
  { cwd: directory, windowsHide: true, stdio: "ignore",
    env: { NODE_ENV: "production", SystemRoot: process.env["SystemRoot"] ?? "C:\\Windows", WINDIR: process.env["WINDIR"] ?? "C:\\Windows", OMP_NUM_THREADS: String(filsModele()) } });
  enRetrait(handle.pid);
  runtimeState.child = handle;
  let failed = false; handle.once("error", () => { failed = true; });
  // Integrity, startup and inference share the caller's bounded deadline.
  await measureLocalModelPhase('startup',async()=>{for (;;) {
    signal.throwIfAborted();
    if (failed || handle.exitCode !== null || handle.signalCode !== null) throw new Error("LocalModelUnavailable");
    try {
      if ((await loopback("/health", AbortSignal.any([signal, AbortSignal.timeout(500)]))).status === 200) {
        const authenticated = await loopback("/tokenize", signal, JSON.stringify({content:"MindCare",add_special:false}));
        if (authenticated.status !== 200) throw new Error("LocalModelUnavailable");
        return;
      }
    } catch (error) { if (error instanceof Error && error.message === "LocalModelUnavailable") throw error; /* bounded local startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }});
}
let delaisConsecutifs = 0;
/** Local inference only. Callers retain their privacy admission and response validators. */
async function inferLocalRaw(messages: readonly LocalMessage[], options: LocalTextOptions = {}): Promise<string> {
  if (runtimeState.identity !== runtimeIdentity) throw new Error("LocalModelIntegrity");
  const requestBody = buildLocalRequest(messages, options);
  let body = JSON.stringify(requestBody);
  const timeout = localModelTimeoutMs(options);
  const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(Math.ceil(timeout))]);
  const releaseSlot = await measureLocalModelPhase('slot',()=>runtimeState.slot.acquire(signal));
  clearTimeout(runtimeState.idle);
  let charge = false;
  try {
    await prepare(signal);
    charge = true;
    await measureLocalModelPhase('context',async()=>{
    const template = await loopback("/apply-template", signal, body);
    if (template.status !== 200) throw new Error("LocalModelInput");
    const rendered = z.object({ prompt: z.string().max(64000) }).parse(JSON.parse(template.body));
    const tokenized = await loopback("/tokenize", signal, JSON.stringify({ content: rendered.prompt, add_special: true }));
    requestBody.max_tokens = fitLocalOutputTokens(JSON.parse(tokenized.body), requestBody.max_tokens, profilModele().contexte);
    body = JSON.stringify(requestBody);
    });
    const response = await measureLocalModelPhase('generation',()=>loopback("/v1/chat/completions", signal, body));
    signal.throwIfAborted();
    if (response.status !== 200) throw new Error("LocalModelUnavailable");
    delaisConsecutifs = 0;
    return response.body;
  } catch(error) {
    // Un abandon, une limite ou un dépassement ne touchent pas le modèle : il n'est relâché que s'il est tombé ou
    // ne répond plus (le recharger coûte des dizaines de secondes à la question suivante).
    // Pendant le chargement, rien à faire : il continue pour les suivants, et ses échecs le relâchent eux-mêmes.
    if (charge && !(error instanceof Error && error.message === "LocalModelContext") && runtimeState.child) {
      // Notre propre limite dépassée (pas l'abandon de l'appelant) : trois de suite = modèle bloqué.
      if (signal.aborted && !options.signal?.aborted) delaisConsecutifs += 1;
      if (delaisConsecutifs >= 3 || !(await repond())) { delaisConsecutifs = 0; await releaseLocalModel(); }
    }
    if(signal.aborted)throw signal.reason;
    if(error instanceof Error&&/^LocalModel(?:Input|Context|Integrity|AssetAccess|Timeout|Unavailable)$/.test(error.message))throw error;
    throw new Error("LocalModelUnavailable");
  }
  finally {
    const inactivite = localModelIdleMs(process.env["ALEXA_LOCAL_MODEL_IDLE_MS"]);
    if (charge && runtimeState.child && inactivite !== null) { runtimeState.idle = setTimeout(() => { void releaseLocalModel(); }, inactivite); runtimeState.idle.unref(); }
    releaseSlot();
  }
}
/** Déchargement pour inactivité : celui du profil, sauf valeur explicite (1 à 30 min). null = le modèle reste. */
export function localModelIdleMs(configured: string | undefined, profil = profilModele()): number | null {
  const value = Number(configured);
  return configured && Number.isInteger(value) && value >= 60_000 && value <= 1_800_000 ? value : profil.dechargementInactiviteMs;
}

async function repond(): Promise<boolean> {
  if (!enVie()) return false;
  try { return (await loopback("/health", AbortSignal.timeout(5_000))).status === 200; } catch { return false; }
}

/** Au démarrage du serveur : vérifie et charge le modèle, pour que la première question ne l'attende pas. */
export async function prechaufferModele(): Promise<void> {
  if (runtimeState.identity !== runtimeIdentity) return;
  await prepare(AbortSignal.timeout(DELAI_CHARGEMENT_MS));
}
export async function inferLocalText(messages: readonly LocalMessage[], options: LocalTextOptions = {}): Promise<string> {
  return parseLocalAnswer(await suivre("modele", () => inferLocalRaw(messages, options)));
}
export async function inferLocalCompletion(messages: readonly LocalMessage[], options: LocalTextOptions): Promise<LocalCompletion> {
  return parseLocalCompletion(await suivre("modele", () => inferLocalRaw(messages, options)));
}
export async function inferLocalSemantic(text: string, previous: unknown, signal: AbortSignal): Promise<unknown> {
  if (text.length > 4000) throw new Error("LocalModelInput");
  const content = await inferLocalText([
    { role: "system", content: LOCAL_SEMANTIC_PROMPT }, { role: "user", content: JSON.stringify({ request: text, previous }) },
  ], { maxOutputTokens: 350, jsonSchema: z.toJSONSchema(semanticRequestSchema), timeoutMs: 170000, signal });
  return JSON.parse(content);
}

