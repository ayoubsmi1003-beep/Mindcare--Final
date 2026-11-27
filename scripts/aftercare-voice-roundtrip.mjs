// Proves local dictation end to end on the synthetic demo: Kokoro (local) speaks a recap sentence, the same
// audio goes to the local faster-whisper route the « Dicter » button uses, and the transcript is compared.
// Nothing leaves the machine. Usage: node scripts/aftercare-voice-roundtrip.mjs
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const demo = JSON.parse(readFileSync(".aftercare-demo.json", "utf8"));
const origin = new URL(demo.clinic).origin;
const phrase = process.argv[2] ?? "Le sommeil s'est stabilisé depuis le changement de dose. On garde la même dose et on se revoit dans six semaines.";
const login = await fetch(`${origin}/api/auth/sign-in`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: demo.login, password: "Demo-Aftercare-Synthetique-2026!" }) });
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get("set-cookie") ?? ""]).map(c => c.split(";")[0]).join("; ");
const post = (path, body) => fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });

const tts = await post("/api/jarvis/jarvis-voice-out", { texte: phrase, runId: randomUUID(), utteranceId: randomUUID() });
if (!tts.ok || !(tts.headers.get("content-type") ?? "").includes("audio/wav")) throw new Error(`TTS ${tts.status} ${(await tts.text()).slice(0, 200)}`);
const wav = Buffer.from(await tts.arrayBuffer());
const rate = wav.readUInt32LE(24), channels = wav.readUInt16LE(22), bits = wav.readUInt16LE(34);
let off = 12; while (off < wav.length && wav.toString("ascii", off, off + 4) !== "data") off += 8 + wav.readUInt32LE(off + 4);
const dataStart = off + 8, dataLen = wav.readUInt32LE(off + 4);
if (bits !== 16) throw new Error(`unexpected ${bits}-bit audio`);
const samples = new Int16Array(wav.buffer.slice(wav.byteOffset + dataStart, wav.byteOffset + dataStart + dataLen));
// Down-mix and resample to 16 kHz PCM16 (what the browser recorder sends).
const mono = channels === 1 ? samples : samples.filter((_, i) => i % channels === 0);
const outLen = Math.floor(mono.length * 16000 / rate), out = new Int16Array(outLen);
for (let i = 0; i < outLen; i++) { const x = i * rate / 16000, j = Math.floor(x), f = x - j; out[i] = Math.round((mono[j] ?? 0) * (1 - f) + (mono[j + 1] ?? mono[j] ?? 0) * f); }
const t0 = Date.now();
const stt = await post("/api/jarvis/jarvis-voice-in", { pcmBase64: Buffer.from(out.buffer).toString("base64"), sampleRate: 16000, runId: randomUUID(), utteranceId: randomUUID(), langue: "fr" });
const json = await stt.json();
const text = json?.data?.texte ?? json?.data?.text ?? json?.data?.transcript ?? JSON.stringify(json).slice(0, 300);
const words = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^a-z]+/).filter(w => w.length > 3);
const want = new Set(words(phrase)), got = new Set(words(String(text)));
const recall = [...want].filter(w => got.has(w)).length / want.size;
console.log(JSON.stringify({ tts: { rate, channels, seconds: +(mono.length / rate).toFixed(1) }, stt: stt.status, ms: Date.now() - t0, transcript: text, wordRecall: +recall.toFixed(2) }, null, 1));
if (!stt.ok || recall < 0.6) process.exit(1);
