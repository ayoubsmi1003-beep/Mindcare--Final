import { afterEach, expect, it, vi } from "vitest";
import { clearAlexaConversation, envoyerTourAlexa } from "@/services/alexa-turn";

const log = vi.hoisted(() => ({ reads: 0 }));
vi.mock("@/services/db", async () => {
  const { httpDbPort } = await import("@/services/db/http");
  return { db: () => ({
    rpc: async () => ({ ok: true, data: ["local-conversation"] }),
    invokeFunctionStream: httpDbPort.invokeFunctionStream,
    // The turn's own log once it has ended: the sentence already heard, the next one, and the end.
    invokeFunction: async (name: string) => {
      log.reads++;
      if (name !== "alexa-turn-reattach") return { ok: false, error: { code: "x" } };
      return { ok: true, data: { state: "done", events: [
        { kind: "sentence", payload: { type: "sentence", text: "Première phrase.", kind: "fact", sources: [] } },
        { kind: "sentence", payload: { type: "sentence", text: "Seconde phrase.", kind: "fact", sources: [] } },
        { kind: "done", payload: { type: "done", patientId: null, limited: false, persiste: true, status: "completed" } },
      ] } };
    },
  }) };
});
afterEach(() => { clearAlexaConversation(); vi.unstubAllGlobals(); });

it("finishes a turn from its own log after the stream breaks, without repeating what was heard", async () => {
  vi.stubGlobal("window", { location: { pathname: "/jarvis" } });
  vi.stubGlobal("fetch", async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: "sentence", text: "Première phrase.", kind: "fact", sources: [] })}\n\n`));
      controller.error(new TypeError("network"));
    },
  })));
  const heard: string[] = [];
  const result = await envoyerTourAlexa("une question", undefined, { onPhrase: (t) => heard.push(t) });
  expect(heard).toEqual(["Première phrase.", "Seconde phrase."]);
  expect(result.texte).toBe("Première phrase.\nSeconde phrase.");
  expect(log.reads).toBe(1);
});
