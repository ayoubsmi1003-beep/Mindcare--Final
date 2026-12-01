import { describe, expect, it, vi } from "vitest";

import { alexa } from "@/i18n/alexa";
import { paroleDiscrete, reponseInachevee } from "@/shared/alexa/parole";
import { appendLinkedAnswerLine, type AlexaAnswerBlock } from "@/shared/alexa/answer-links";
import { creerBoucleVoixLocale, type PortsVoixLocale } from "@/shared/alexa/voice-loop";
import { fautLireAuto, texteALire } from "@/services/lecture-auto";

const COURANT = "11111111-1111-4111-8111-111111111111", AUTRE = "22222222-2222-4222-8222-222222222222";
const source = (id: string, label: string) => ({ id, type: "patient" as const, label });
const liste = (noms: [string, string][], entete: string): AlexaAnswerBlock => {
  const bloc: AlexaAnswerBlock = { text: entete };
  for (const [nom, id] of noms) appendLinkedAnswerLine(bloc, nom, " : à 9 h", { kind: "patient", id });
  return bloc;
};

describe("voix discrète pendant une consultation", () => {
  it("même le patient de la consultation n’est pas nommé", () => {
    expect(paroleDiscrete([{ text: "Pour Zoé Testard, le téléphone est enregistré." }], [source(COURANT, "Zoé Testard")], true))
      .toBe("Pour le patient, le téléphone est enregistré.");
  });
  it.each([
    ["nom absent des sources", "Prochain rendez-vous : Marc Fictif à 10 h."],
    ["second nom en texte libre", "Après Zoé Testard vient Marc Fictif."],
  ])("%s : renvoie à l’écran", (_cas, texte) => {
    expect(paroleDiscrete([{ text: texte }], [source(COURANT, "Zoé Testard")], true)).toBe(alexa.parolePrivee);
  });
  it.each([
    ["ordre inversé en capitales", "Le dossier de FICTIF Marc est complet.", "Marc Fictif"],
    ["nom de famille seul", "Le dossier de Mme Fictif est complet.", "Marc Fictif"],
    ["accents différents", "Le dossier de Zoé est complet.", "Zoe Testard"],
  ])("%s : le nom n’est jamais dit", (_cas, texte, label) => {
    expect(paroleDiscrete([{ text: texte }], [source(AUTRE, label)], true)).not.toMatch(/fictif|marc|zoé|testard/iu);
  });
  it("un texte en arabe n’est pas lu : aucun nom n’y est repérable", () => {
    expect(paroleDiscrete([{ text: "موعد كريم غدا." }], [{ id: "q", type: "query", label: "x" }], true)).toBe(alexa.parolePrivee);
  });
  it("un total sans nom reste dit", () => {
    expect(paroleDiscrete([{ text: "Vous avez 3 rendez-vous aujourd’hui." }], [{ id: "q", type: "query", label: "x" }], true))
      .toBe("Vous avez 3 rendez-vous aujourd’hui.");
  });
  it("un autre patient devient « le patient »", () => {
    const parole = paroleDiscrete([liste([["Marc Fictif", AUTRE]], "1 rendez-vous.")], [], true);
    expect(parole).not.toContain("Marc Fictif");
    expect(parole).toContain(alexa.unPatient);
  });
  it("une liste d’autres patients ne dit que le total", () => {
    const bloc = liste([["Nom Un", AUTRE], ["Nom Deux", AUTRE], ["Nom Trois", AUTRE], ["Nom Quatre", AUTRE]], "4 rendez-vous prévus.");
    expect(paroleDiscrete([bloc], [], true)).toBe(`4 rendez-vous prévus. ${alexa.detailEcran}`);
  });
  it("des noms sans aucune provenance ne sont pas lus", () => {
    expect(paroleDiscrete([{ text: "Lequel ? Marc Fictif ou Nom Deux." }], [], true)).toBe(alexa.parolePrivee);
  });
  it("une liste sur plusieurs lignes sans lien : la première ligne seulement", () => {
    const parole = paroleDiscrete([{ text: "2 résultats\nMarc Fictif\nNom Deux" }], [{ id: "q", type: "query", label: "x" }], true);
    expect(parole).toBe(`2 résultats ${alexa.detailEcran}`);
  });
  it("un contenu sans patient (livres, aide) est lu tel quel", () => {
    expect(paroleDiscrete([{ text: "Passage du livre.\nSuite." }], [], false)).toBe("Passage du livre.\nSuite.");
  });
});

describe("toute réponse est lue", () => {
  const tour = { id: "t", role: "jarvis" as const, texte: "Réponse partielle.", alexaStatus: "partial" };
  const opts = { lectureAuto: true, dejaLu: false, conversationChargee: true };
  it("incomplète : lue avec la mention ; annulée : muette", () => {
    expect(fautLireAuto(tour, opts)).toBe(true);
    expect(texteALire(tour)).toBe(`Réponse partielle. ${alexa.voixPartielle}`);
    expect(fautLireAuto({ ...tour, alexaStatus: "failed" }, opts)).toBe(true);
    expect(fautLireAuto({ ...tour, alexaStatus: "cancelled" }, opts)).toBe(false);
  });
  it("pendant une consultation, la version discrète est décidée au moment de lire", () => {
    const ancien = { ...tour, alexaStatus: "completed", texte: "Prochain rendez-vous : Marc Fictif." };
    expect(texteALire(ancien)).toBe(ancien.texte);
    vi.stubGlobal("window", { location: { pathname: "/consultation/abc" } });
    expect(texteALire(ancien)).toBe(alexa.parolePrivee);
    expect(texteALire({ ...ancien, porteUneIdentite: false })).toBe(alexa.parolePrivee);
    vi.unstubAllGlobals();
  });
  it("un passage de livre n’est pas annoncé comme inachevé", () => {
    const livre = [{ id: "l", type: "knowledge" as const, label: "Livre" }];
    expect(reponseInachevee("partial", [{ status: "budget_limited" }], livre)).toBe(false);
    expect(reponseInachevee("partial", [{ status: "answered" }], undefined)).toBe(false);
    expect(reponseInachevee("partial", [{ status: "failed" }], undefined)).toBe(true);
  });
});

describe("boucle vocale : les phrases sont lues dès leur arrivée", () => {
  it("la première phrase est lue avant la fin de la réponse, sans être répétée", async () => {
    const dit: string[] = [];
    let finir!: () => void;
    const attente = new Promise<void>((r) => { finir = r; });
    let recevoir!: Parameters<PortsVoixLocale["ouvrir"]>[0];
    const ports: Partial<PortsVoixLocale> = {
      ouvrir: async (r) => { recevoir = r; return () => {}; },
      transcrire: async () => ({ texte: "question", utteranceId: crypto.randomUUID() }),
      repondre: async (_t, _s, phrase) => { phrase("Première phrase."); await attente; phrase("Seconde phrase."); return { texte: "Première phrase.\nSeconde phrase.", speechAllowed: true, status: "partial" }; },
      navigate: () => {}, lire: async (texte) => { dit.push(texte); }, couper: () => {}, phase: () => {}, tour: () => {},
      noticePartielle: () => "Inachevé.",
    };
    const boucle = creerBoucleVoixLocale(ports as PortsVoixLocale);
    await boucle.demarrer();
    const parole = new Float32Array(1600).fill(0.2), silence = new Float32Array(1600);
    for (let i = 0; i < 8; i++) recevoir({ samples: parole, sampleRate: 16000 });
    for (let i = 0; i < 30; i++) recevoir({ samples: silence, sampleRate: 16000 });
    await vi.waitFor(() => expect(dit).toEqual(["Première phrase."]));
    finir();
    await vi.waitFor(() => expect(dit).toEqual(["Première phrase.", "Seconde phrase.", "Inachevé."]));
    boucle.arreter();
  });
});
