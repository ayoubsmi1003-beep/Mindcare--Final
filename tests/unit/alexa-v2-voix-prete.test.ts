import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({ acquire: vi.fn(), invoke: vi.fn() }));
vi.mock("@/services/micro-partage", () => ({ prendreMicro: boundary.acquire }));
vi.mock("@/services/db", () => ({ db: () => ({ invokeFunction: boundary.invoke }) }));
vi.mock("@/services/jarvis-voix", () => ({
  arreterLecture: vi.fn(), lireTexte: vi.fn(), enveloppeLecture: () => null,
  abonnerLecture: (abonne: (actif: boolean, source: null) => void) => { abonne(false, null); return () => {}; },
}));
vi.mock("@/services/alexa-turn", () => ({ envoyerTourAlexa: vi.fn() }));
vi.mock("@/services/alexa-navigation", () => ({ navigateAlexa: vi.fn() }));
vi.mock("@/services/patient-actif", () => ({ patientActifCourant: () => null, abonnerPatientActif: () => () => {} }));

import * as local from "@/services/alexa-local";
import { alexa } from "@/i18n/alexa";

const attendre = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function navigateur() {
  const installer = vi.fn();
  const piste = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("AudioContext", class {
    sampleRate = 48000; audioWorklet = { addModule: async () => {} }; destination = {};
    resume = async () => {}; close = async () => {};
    createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
  });
  vi.stubGlobal("AudioWorkletNode", class {
    constructor() { installer(); }
    port = { onmessage: null, close: vi.fn() }; connect = vi.fn(); disconnect = vi.fn();
  });
  boundary.acquire.mockResolvedValue({ ok: true, data: { flux: { getTracks: () => [piste] }, rendre: vi.fn() } });
  return { installer };
}

beforeEach(() => vi.clearAllMocks());
afterEach(async () => { local.arreterVoixLocale(); await attendre(); vi.unstubAllGlobals(); });

describe("moteurs rendus à la déconnexion", () => {
  it("une demande abandonnée compte comme occupé", async () => {
    const { CanalVoixNative } = await import("@/server/voice/protocole");
    const canal = new CanalVoixNative(() => {}, () => {});
    expect(canal.libre).toBe(true);
    const abandon = new AbortController();
    const id = "11111111-1111-4111-8111-111111111111";
    const demande = canal.demander({ id, sessionId: "a".repeat(64), runId: id, utteranceId: id, action: "tts", texte: "essai", langue: "fr" }, abandon.signal);
    abandon.abort();
    await expect(demande).rejects.toThrow("annulee");
    expect(canal.libre).toBe(false);
    canal.echouer();
  });
});

describe("le micro n’attend jamais les moteurs vocaux", () => {
  it("écoute pendant que la voix se prépare, puis l’annonce prête", async () => {
    const { installer } = navigateur();
    let pret!: (v: unknown) => void;
    boundary.invoke.mockImplementation((nom: string, args: { action: string }) =>
      nom === "jarvis-voice-session" && args.action === "prepare" ? new Promise((r) => { pret = r; }) : Promise.resolve({ ok: true, data: {} }));
    let raison: string | null = null;
    const quitter = local.abonnerVoixLocale((v) => { raison = v.raison; });
    await local.demarrerVoixLocale();
    await attendre();
    expect(installer).toHaveBeenCalledOnce();
    expect(raison).toBe(alexa.voixEcoutePreparation);
    pret({ ok: true, data: {} });
    await attendre();
    expect(raison).toBe(alexa.voixEcoute);
    quitter();
  });

  it("préparation en échec : la mention disparaît, le micro reste ouvert", async () => {
    navigateur();
    boundary.invoke.mockImplementation((nom: string, args: { action: string }) =>
      Promise.resolve(args.action === "prepare" ? { ok: false, error: { code: "indisponible" } } : { ok: true, data: {} }));
    let raison: string | null = null;
    const quitter = local.abonnerVoixLocale((v) => { raison = v.raison; });
    await local.demarrerVoixLocale();
    await attendre();
    expect(raison).toBe(alexa.voixEcoute);
    quitter();
  });

  it("voix refusée : le micro n’est pas pris", async () => {
    navigateur();
    boundary.invoke.mockResolvedValue({ ok: false, error: { code: "non-authentifie" } });
    await local.demarrerVoixLocale();
    expect(boundary.acquire).not.toHaveBeenCalled();
  });
});
