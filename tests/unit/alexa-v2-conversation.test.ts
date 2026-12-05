import { describe, expect, it, vi } from "vitest";

import { creerBoucleVoixLocale, estAuRevoir, estCorrection, type PortsVoixLocale, type TourVoix } from "@/shared/alexa/voice-loop";

describe("clôture et correction", () => {
  it.each(["Merci.", "Merci beaucoup Alexa", "Au revoir !", "D'accord, merci, au revoir.", "Parfait, merci.", "Alexa, merci.", "C'est bon.", "Ça ira, merci.", "Stop.", "C'est tout."])("« %s » clôt la conversation", (texte) => {
    expect(estAuRevoir(texte)).toBe(true);
  });
  it.each(["Merci de me montrer l'agenda de demain.", "Oui.", "Qui a dit merci ?", "Et le revoir quand ?", "Merci, et son prochain rendez-vous ?", "C'est bon pour l'ordonnance de demain ?", "Stop la sertraline ?"])("« %s » reste une demande", (texte) => {
    expect(estAuRevoir(texte)).toBe(false);
  });
  it("reconnaît une correction", () => {
    expect(estCorrection("Non, je voulais dire après-demain")).toBe(true);
    expect(estCorrection("Non, pas Karim, plutôt Amine")).toBe(true);
    expect(estCorrection("Non.")).toBe(false);
  });
});

function monter(textes: string[], options: Partial<PortsVoixLocale> = {}) {
  let recevoir!: Parameters<PortsVoixLocale["ouvrir"]>[0];
  const questions: string[] = [], dits: string[] = [], tours: TourVoix[] = [];
  const boucle = creerBoucleVoixLocale({
    ouvrir: async (r) => { recevoir = r; return () => {}; },
    transcrire: async () => textes.shift() ?? "",
    repondre: async (texte) => { questions.push(texte); return { texte: "Vous avez trois rendez-vous demain matin.", speechAllowed: true }; },
    lire: async (texte) => { dits.push(texte); },
    couper: () => {}, phase: () => {}, tour: (t) => { tours.push(t); },
    noticeAuRevoir: () => "Au revoir.",
    ...options,
  });
  const dire = async () => {
    for (let i = 0; i < 8; i++) recevoir({ samples: new Float32Array(1600).fill(0.2), sampleRate: 16000 });
    for (let i = 0; i < 12; i++) recevoir({ samples: new Float32Array(1600), sampleRate: 16000 });
    await new Promise((r) => setTimeout(r, 20));
  };
  return { boucle, dire, questions, dits, tours };
}

describe("fenêtre de conversation", () => {
  it("« au revoir » répond sur place, sans question au serveur, et repasse en veille", async () => {
    const h = monter(["Merci, au revoir."]);
    await h.boucle.demarrer(); await h.dire();
    await vi.waitFor(() => expect(h.boucle.active()).toBe(false));
    expect(h.questions).toEqual([]);
    expect(h.dits).toEqual(["Au revoir."]);
    expect(h.tours.at(-1)).toMatchObject({ reponse: "Au revoir.", porteIdentite: false });
  });
  it("pendant une consultation, un seul échange puis veille", async () => {
    const h = monter(["Quels rendez-vous demain ?"], { consultation: () => true });
    await h.boucle.demarrer(); await h.dire();
    await vi.waitFor(() => expect(h.boucle.active()).toBe(false));
    expect(h.questions).toHaveLength(1);
  });
  it("hors consultation, la conversation reste ouverte et une correction n'est pas prise pour un écho", async () => {
    const h = monter(["Quels rendez-vous demain ?", "Non, je voulais dire les rendez-vous de demain matin"]);
    await h.boucle.demarrer(); await h.dire(); await h.dire();
    await vi.waitFor(() => expect(h.questions).toHaveLength(2));
    expect(h.boucle.active()).toBe(true);
    h.boucle.arreter();
  });
});

describe("patience pendant un long tour (Q8)", () => {
  it("rassure toutes les 20 s tant que rien n'est dit, puis donne la réponse ; jamais en consultation", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      for (const consultation of [false, true]) {
        let finir!: () => void;
        const h = monter(["Quels rendez-vous demain ?"], {
          noticePatience: () => "Je cherche toujours…",
          consultation: () => consultation,
          repondre: () => new Promise((r) => { finir = () => r({ texte: "Trois rendez-vous.", speechAllowed: true }); }),
        });
        await h.boucle.demarrer(); await h.dire();
        await vi.waitFor(() => expect(finir).toBeTypeOf("function"));
        vi.advanceTimersByTime(45_000);
        finir();
        await vi.waitFor(() => expect(h.dits.at(-1)).toBe("Trois rendez-vous."));
        expect(h.dits.filter((d) => d === "Je cherche toujours…")).toHaveLength(consultation ? 0 : 2);
        h.boucle.arreter();
      }
    } finally { vi.useRealTimers(); }
  });
});
