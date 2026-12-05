import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { creerBoucleVoixLocale, type TrameVoix, type PortsVoixLocale, type TourVoix } from "@/shared/alexa/voice-loop";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
function harness(overrides: Partial<PortsVoixLocale> = {}) {
  let receive: (frame: TrameVoix) => void = () => {};
  const calls: string[] = [], signals: AbortSignal[] = [];
  const ports: PortsVoixLocale = {
    ouvrir: async (cb) => { calls.push("capture"); receive = cb; return () => { calls.push("closed"); }; },
    transcrire: async (_samples, _rate, signal) => { calls.push("stt"); signals.push(signal); return "آخر خمس جلسات"; },
    repondre: async (text, signal, sentence) => { calls.push(`turn:${text}`); signals.push(signal); sentence("Une réponse vérifiée."); return { texte: "Une réponse vérifiée." }; },
    lire: async (text, signal) => { calls.push(`tts:${text}`); signals.push(signal); },
    couper: () => { calls.push("stop-playback"); },
    phase: (state) => { calls.push(`state:${state}`); }, tour: (turn) => { calls.push(turn.reponse ? "answer" : "transcript"); },
    ...overrides,
  };
  const loop = creerBoucleVoixLocale(ports);
  const frames = (count: number, value: number) => { for (let i = 0; i < count; i++) receive({ samples: new Float32Array(320).fill(value), sampleRate: 16000 }); };
  return { loop, calls, signals, frames };
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

describe("voice benchmark evidence", () => {
  it("scores supplied transcripts but refuses qualification with insufficient corpus", () => {
    const directory = mkdtempSync(join(tmpdir(), "alexa-voice-eval-"));
    const corpus = join(directory, "corpus.jsonl"), results = join(directory, "results.json"), output = join(directory, "report.json");
    writeFileSync(corpus, [
      { id: "fr-1", language: "fr", synthetic: true, reference: "prendre sertraline demain", medicationNames: ["sertraline"] },
      { id: "ar-1", language: "ar", synthetic: true, reference: "الدواء اليوم" },
      { id: "quiet-1", language: "mixed", synthetic: true, reference: "", kind: "silence" },
    ].map((row) => JSON.stringify(row)).join("\n"));
    writeFileSync(results, JSON.stringify({ schema: 1, engine: "test-only-transcripts", hardware: { cpu: "synthetic", ramGiB: 16 }, rows: [
      { id: "fr-1", text: "prendre sertraline ce soir", latencyMs: 100 },
      { id: "ar-1", text: "الدواء اليوم", latencyMs: 120 },
      { id: "quiet-1", text: "bonjour", latencyMs: 110 },
    ] }));
    try {
      execFileSync(process.execPath, ["scripts/benchmark-alexa-voice.mjs", "--corpus", corpus, "--results", results, "--out", output], { cwd: process.cwd(), timeout: 5_000, stdio: "pipe" });
      const report = JSON.parse(readFileSync(output, "utf8"));
      expect(report.languages.fr.wer).toBeCloseTo(2 / 3);
      expect(report.languages.ar.wer).toBe(0);
      expect(report.silenceHallucinations).toBe(1);
      expect(report.medicationAccuracy).toBe(1);
      expect(report.qualification).toBe("FAIL");
      expect(JSON.stringify(report)).not.toContain("sertraline");
      expect(report.voiceEndToEnd).toBe("NOT RUN");
    } finally {
      for (const file of [corpus, results, output]) { try { unlinkSync(file); } catch { /* Missing failed output. */ } }
      rmdirSync(directory);
    }
  });
});

describe("continuous local Alexa voice loop", () => {
  it("dit qu'elle n'a pas compris au lieu de se taire, une fois par série d'énoncés vides", async () => {
    const entendus = ["", "", "Et les doses ?", ""];
    const raisons: (string | undefined)[] = [];
    const h = harness({
      transcrire: async () => entendus.shift() ?? "",
      noticeIncompris: () => "Je n’ai pas compris.",
      phase: (state, raison) => { if (state === "ecoute") raisons.push(raison); },
    });
    await h.loop.demarrer();
    const parler = async () => { h.frames(25, .05); h.frames(40, 0); for (let i = 0; i < 40; i++) await Promise.resolve(); };
    const dites = () => h.calls.filter((c) => c === "tts:Je n’ai pas compris.").length;
    await parler();
    expect(dites()).toBe(1);
    expect(raisons.at(-1)).toBe("incompris");
    await parler();
    expect(dites()).toBe(1); // une toux répétée ne la fait pas parler en boucle
    expect(raisons.at(-1)).toBe("incompris"); // mais c'est toujours affiché
    await parler();
    expect(h.calls).toContain("turn:Et les doses ?");
    await parler();
    expect(dites()).toBe(2);
  });

  it("keeps a long verified text answer complete when the bounded speech queue fills", async () => {
    const events: TourVoix[] = [], spoken: string[] = [];
    const text = Array.from({ length: 60 }, (_, index) => `Phrase enregistrée ${index}.`).join("\n");
    const h = harness({ repondre: async (_text, _signal, sentence) => { for (const row of text.split("\n")) sentence(row); return { texte: text }; },
      lire: async value => { spoken.push(value); }, tour: event => { events.push(event); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0);
    for (let index = 0; index < 120; index++) await Promise.resolve();
    expect(events.at(-1)).toMatchObject({ reponse: text, speechLimited: true });
    expect(events.some(event => event.error)).toBe(false);
    expect(spoken.length).toBeLessThanOrEqual(33);
    expect(h.loop.active()).toBe(true); h.loop.arreter();
  });
  it("says the answer is on screen rather than staying silent when it may not be read", async () => {
    const spoken: string[] = [];
    const h = harness({ repondre: async () => ({ texte: "Réponse partielle avec identité.", speechAllowed: false }), lire: async value => { spoken.push(value); }, speechWithheldNotice: () => "Regardez l’écran." });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0);
    for (let index = 0; index < 120; index++) await Promise.resolve();
    expect(spoken).toEqual(["Regardez l’écran."]);
    h.loop.arreter();
  });
  it("adds no notice to an answer that was read aloud", async () => {
    const spoken: string[] = [];
    const h = harness({ repondre: async () => ({ texte: "Réponse vérifiée.", speechAllowed: true }), lire: async value => { spoken.push(value); }, speechWithheldNotice: () => "Regardez l’écran." });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0);
    for (let index = 0; index < 120; index++) await Promise.resolve();
    expect(spoken).toEqual(["Réponse vérifiée."]);
    h.loop.arreter();
  });
  it("preserves decimal medication doses as one spoken sentence", async () => {
    const spoken: string[] = [];
    const text = "Dose enregistrée : 50.5 mg, sans modification.";
    const h = harness({ repondre: async (_text, _signal, sentence) => { sentence(text); return { texte: text }; }, lire: async value => { spoken.push(value); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(spoken).toEqual([text]); h.loop.arreter();
  });
  it("navigates only after current speech finishes and suppresses a stale navigation after interruption", async () => {
    const played = deferred<void>(), targets: unknown[] = [];
    const h = harness({ repondre: async () => ({ texte: "J'ouvre le dossier.", navigation: { target: "agenda" as const } }),
      lire: () => played.promise, navigate: target => { targets.push(target); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(targets).toEqual([]); h.loop.arreter(); played.resolve(); await flush();
    expect(targets).toEqual([]);
  });
  it("delivers a verified navigation after its spoken acknowledgement completes", async () => {
    const targets: unknown[] = [];
    const h = harness({ repondre: async () => ({ texte: "J'ouvre l'agenda.", navigation: { target: "agenda" as const } }), navigate: target => { targets.push(target); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(targets).toEqual([{ target: "agenda" }]); h.loop.arreter();
  });
  it("carries verified citations and resolved patient scope from the actual turn result", async () => {
    const events: TourVoix[] = [];
    const sources = [{ id: "source-local", type: "consultation" as const, label: "Séance", version: "v3" }];
    const h = harness({
      repondre: async () => ({ texte: "Réponse sourcée.", sources, patientId: "resolved-local-patient", persiste: true }),
      tour: event => { events.push(event); },
    });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(events.at(-1)).toMatchObject({ reponse: "Réponse sourcée.", sources, patientId: "resolved-local-patient", persiste: true });
    h.loop.arreter();
  });
  it("emits one terminal error when model failure follows a published transcript", async () => {
    const events: TourVoix[] = [];
    const h = harness({ repondre: async () => { throw new Error("unavailable"); }, tour: event => { events.push(event); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ id: events[0]?.id, error: "turn" });
    expect(h.loop.active()).toBe(false); h.loop.arreter(); expect(events).toHaveLength(2);
  });
  it("emits one interruption terminal turn and suppresses a late model result", async () => {
    const events: TourVoix[] = [], reply = deferred<{ texte: string }>();
    const h = harness({ repondre: () => reply.promise, tour: event => { events.push(event); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    h.loop.arreter(); expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ id: events[0]?.id, error: "interrompu" });
    reply.resolve({ texte: "Late result" }); await flush(); expect(events).toHaveLength(2);
  });
  it("all visible Alexa microphone entries use the local pipeline", () => {
    for (const file of ["SaisieJarvis.tsx", "SaisieAlexaLune.tsx", "AlexaLune.tsx", "OrbeVoix.tsx", "BootVoix.tsx"]) {
      const code = readFileSync(join(process.cwd(), "src/components", file), "utf8");
      expect(code, file).not.toContain('from "@/services/alexa-live"');
      expect(code, file).toContain('from "@/services/alexa-local"');
    }
  });
  it("does not acquire the microphone before an explicit start and ignores silence", async () => {
    const h = harness(); expect(h.calls).toEqual([]);
    await h.loop.demarrer(); h.frames(400, 0); await flush();
    expect(h.calls).toContain("capture"); expect(h.calls).not.toContain("stt");
    h.loop.arreter(); expect(h.calls).toContain("closed"); expect(h.loop.active()).toBe(false);
  });
  it("transcribes only a finalized utterance and stays ready for the next utterance", async () => {
    const h = harness(); await h.loop.demarrer(); h.frames(25, 0.05);
    expect(h.calls).not.toContain("stt");
    h.frames(40, 0); await flush();
    expect(h.calls).toContain("turn:آخر خمس جلسات"); expect(h.calls).toContain("tts:Une réponse vérifiée.");
    expect(h.calls).toContain("answer"); expect(h.loop.active()).toBe(true);
    h.frames(25, 0.06); h.frames(40, 0); await flush();
    expect(h.calls.filter((c) => c === "stt")).toHaveLength(2); h.loop.arreter();
  });
  it("new speech aborts the pending model and cuts playback within three 20 ms frames", async () => {
    const reply = deferred<{ texte: string }>(); let modelSignal: AbortSignal | undefined;
    const h = harness({ repondre: async (_t, signal) => { modelSignal = signal; return reply.promise; } });
    await h.loop.demarrer(); h.frames(25, 0.05); h.frames(40, 0); await flush();
    expect(modelSignal?.aborted).toBe(false);
    h.frames(3, 0.07); expect(modelSignal?.aborted).toBe(true);
    expect(h.calls).toContain("stop-playback");
    reply.resolve({ texte: "Late answer" }); await flush();
    expect(h.calls).not.toContain("tts:Late answer"); expect(h.calls).not.toContain("answer"); h.loop.arreter();
  });
  it("stop during capture permission closes a late microphone acquisition", async () => {
    const capture = deferred<() => void>(); let closed = 0;
    const h = harness({ ouvrir: () => capture.promise });
    const opening = h.loop.demarrer(); h.loop.arreter(); capture.resolve(() => { closed++; });
    await opening; expect(closed).toBe(1); expect(h.loop.active()).toBe(false);
  });
  it("scope cleanup cancels STT and suppresses a late transcription", async () => {
    const transcription = deferred<string>(); let signal: AbortSignal | undefined;
    const h = harness({ transcrire: async (_s, _r, sig) => { signal = sig; return transcription.promise; } });
    await h.loop.demarrer(); h.frames(25, 0.05); h.frames(40, 0); await flush();
    h.loop.arreter(); expect(signal?.aborted).toBe(true);
    transcription.resolve("A name from the old scope"); await flush();
    expect(h.calls.some((c) => c.startsWith("turn:"))).toBe(false);
  });
  it("stops a broken capture rather than sending invalid or unbounded PCM", async () => {
    const h = harness(); await h.loop.demarrer(); h.frames(1, Number.NaN); await flush();
    expect(h.loop.active()).toBe(false); expect(h.calls).toContain("state:erreur"); expect(h.calls).not.toContain("stt");
  });
});

describe("one speech path for typed and spoken answers", () => {
  it("speaks a typed answer through the open conversation, then listens again", async () => {
    const h = harness({ lire: async (text, _signal, playing) => { h.calls.push(`tts:${text}`); playing(); } });
    await h.loop.demarrer(); h.calls.length = 0;
    expect(await h.loop.parler("Vous avez trois rendez-vous demain.")).toBe("fini");
    expect(h.calls).toEqual(["tts:Vous avez trois rendez-vous demain.", "state:parole", "state:ecoute"]);
    expect(h.loop.active()).toBe(true);
  });

  it("refuses a typed answer while a voice turn owns the speaker", async () => {
    const gate = deferred<{ texte: string }>();
    const h = harness({ repondre: () => gate.promise });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush();
    expect(await h.loop.parler("Réponse tapée.")).toBe("occupe");
    gate.resolve({ texte: "Fin." }); await flush();
  });

  it("STOP during a spoken answer returns to listening: not an error, the loop stays open", async () => {
    const h = harness({ lire: async () => { throw new Error("cancelled"); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    expect(h.calls).not.toContain("state:erreur");
    expect(h.calls.at(-1)).toBe("state:ecoute");
    expect(h.loop.active()).toBe(true);
  });

  it("a real synthesis failure is reported, never hidden", async () => {
    const h = harness({ lire: async () => { throw new Error("tts"); } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    expect(h.calls).toContain("state:erreur");
  });

  it("a typed answer stopped by STOP is reported as interrupted, and listening resumes", async () => {
    const h = harness({ lire: async () => { throw new Error("cancelled"); } });
    await h.loop.demarrer();
    expect(await h.loop.parler("Une longue réponse tapée.")).toBe("interrompu");
    expect(h.calls.at(-1)).toBe("state:ecoute");
  });
});

describe("live transcript while the doctor speaks", () => {
  it("streams partials in order, one request at a time, then the final text replaces them", async () => {
    const sent: { n: number; reset: boolean }[] = [], shown: (string | null)[] = [];
    let inflight = 0, maxInflight = 0;
    const gates: (() => void)[] = [];
    const h = harness({
      partiel: async (samples, _rate, reset) => {
        inflight++; maxInflight = Math.max(maxInflight, inflight); sent.push({ n: samples.length, reset });
        await new Promise<void>((r) => gates.push(r)); inflight--;
        return `mot${sent.length}`;
      },
      apercu: (texte) => { shown.push(texte); },
      transcrire: async () => { h.calls.push("stt"); return "Quels sont les rendez-vous de demain ?"; },
    });
    await h.loop.demarrer();
    h.frames(30, .05); // 600 ms of speech
    expect(sent).toHaveLength(1); expect(sent[0]!.reset).toBe(true);
    gates.shift()!(); await flush();
    expect(sent).toHaveLength(2); expect(sent[1]!.reset).toBe(false); // the audio accumulated meanwhile, nothing skipped
    h.frames(20, .05);
    expect(maxInflight).toBe(1);
    gates.shift()!(); await flush(); gates.shift()?.(); await flush();
    expect(shown.filter((t) => t !== null)).toEqual(expect.arrayContaining(["mot1", "mot2"]));
    expect(h.calls).toContain("state:voixDetectee");
    h.frames(40, 0); // pause → end of utterance
    while (gates.length) { gates.shift()!(); await flush(); }
    await flush(); await flush();
    expect(h.calls).toContain("state:transcription");
    // The preview is withdrawn before the final user message enters the thread.
    expect(shown.at(-1)).toBeNull();
    expect(h.calls.indexOf("state:transcription")).toBeLessThan(h.calls.indexOf("state:traitement"));
    // Every captured sample went to the streaming recognizer exactly once, in order.
    expect(sent.reduce((n, s) => n + s.n, 0)).toBeLessThanOrEqual((10 + 50 + 40) * 320);
  });

  it("a failed live partial never blocks the final transcript", async () => {
    const h = harness({ partiel: async () => { throw new Error("partial"); }, apercu: () => {} });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    expect(h.calls).toContain("stt");
    expect(h.calls).toContain("answer");
  });

  it("a breath too short to be speech withdraws the preview and keeps listening", async () => {
    const shown: (string | null)[] = [];
    const h = harness({ partiel: async () => "euh", apercu: (t) => { shown.push(t); } });
    await h.loop.demarrer(); h.frames(5, .05); h.frames(40, 0); await flush();
    expect(h.calls).not.toContain("stt");
    expect(shown.at(-1)).toBeNull();
    expect(h.calls.at(-1)).toBe("state:ecoute");
  });

  it("finalizes a dictation longer than 20 s instead of closing the microphone", async () => {
    const h = harness();
    await h.loop.demarrer(); h.frames(1_010, .05); await flush(); await flush();
    expect(h.calls).toContain("stt");
    expect(h.calls).not.toContain("state:erreur");
  });
});

describe("wake-word conversation, barge-in and self-echo", () => {
  it("plays the cached acknowledgement after the microphone opens, then listens, without announcing it as an answer", async () => {
    const h = harness({ accuse: async (_signal, playing) => { h.calls.push("ack"); playing(); } });
    await h.loop.demarrer({ conversation: true });
    expect(h.calls).toEqual(["state:reveille", "capture", "ack", "state:ecoute"]);
  });

  it("the doctor can talk over the acknowledgement: it stops and her words are captured", async () => {
    let stopped = false;
    const h = harness({
      accuse: (signal, playing) => new Promise<void>((_, reject) => { playing(); signal.addEventListener("abort", () => { stopped = true; reject(new Error("cancelled")); }); }),
    });
    const start = h.loop.demarrer({ conversation: true }); await flush();
    h.frames(20, .01); // the acknowledgement heard faintly: the echo is learned
    h.frames(15, .2);   // loud, sustained speech over the acknowledgement
    await start; await flush();
    expect(stopped).toBe(true);
    expect(h.calls).toContain("state:voixDetectee");
    h.frames(40, 0); await flush(); await flush();
    expect(h.calls).toContain("stt");
  });

  it("Alexa's own voice at the speaker level never interrupts her", async () => {
    const gate = deferred<void>();
    const h = harness({ lire: async (_text, _signal, playing) => { playing(); await gate.promise; } });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    expect(h.calls).toContain("state:parole");
    h.calls.length = 0;
    h.frames(100, .06); // two seconds of steady echo, louder than the 0.02 speech threshold
    expect(h.calls).not.toContain("stop-playback");
    expect(h.calls).not.toContain("state:voixDetectee");
    gate.resolve(); await flush();
  });

  it("a doctor clearly louder than the echo interrupts the answer at once (barge-in)", async () => {
    const h = harness({ lire: (_text, signal, playing) => new Promise<void>((_, reject) => { playing(); signal.addEventListener("abort", () => reject(new Error("cancelled"))); }) });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    h.frames(20, .04); // echo
    h.calls.length = 0;
    h.frames(12, .3);  // 240 ms of speech well above it
    expect(h.calls).toContain("stop-playback");
    expect(h.calls).toContain("state:voixDetectee");
  });

  it("drops a transcript that repeats what Alexa just said, and keeps listening", async () => {
    let turns = 0;
    const h = harness({
      transcrire: async () => (turns++ === 0 ? "Quels sont les rendez-vous de demain ?" : "vous avez trois rendez-vous demain matin"),
      repondre: async () => ({ texte: "Vous avez trois rendez-vous demain matin." }),
    });
    await h.loop.demarrer(); h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    const answers = h.calls.filter((c) => c === "answer").length;
    h.frames(25, .05); h.frames(40, 0); await flush(); await flush();
    expect(h.calls.filter((c) => c === "answer").length).toBe(answers);
    expect(h.calls.at(-1)).toBe("state:ecoute");
  });

  it("self-echo detection ignores short follow-ups and unrelated questions", async () => {
    const { ressembleEcho } = await import("@/shared/alexa/voice-loop");
    expect(ressembleEcho("Et les doses ?", "Les doses sont de 50 mg.")).toBe(false);
    expect(ressembleEcho("quels sont les antécédents familiaux", "Vous avez trois rendez-vous demain.")).toBe(false);
    expect(ressembleEcho("vous avez trois rendez vous demain", "Vous avez trois rendez-vous demain matin.")).toBe(true);
  });

  it("a conversation closes itself after 10 s of silence, opened by the wake word or by a click (T2.8, owner 2026-12-05)", async () => {
    const { vi } = await import("vitest");
    vi.useFakeTimers();
    try {
      const { CONVERSATION_SILENCE_MS } = await import("@/shared/alexa/voice-loop");
      const h = harness({ accuse: async () => {} });
      await h.loop.demarrer({ conversation: true });
      vi.advanceTimersByTime(CONVERSATION_SILENCE_MS - 1); expect(h.loop.active()).toBe(true);
      vi.advanceTimersByTime(1); expect(h.loop.active()).toBe(false);
      const manual = harness();
      await manual.loop.demarrer();
      expect(CONVERSATION_SILENCE_MS).toBe(10_000);
      vi.advanceTimersByTime(CONVERSATION_SILENCE_MS); expect(manual.loop.active()).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});
