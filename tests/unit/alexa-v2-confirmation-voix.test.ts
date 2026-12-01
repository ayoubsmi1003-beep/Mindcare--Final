import { describe, expect, it, vi } from "vitest";

import { creerBoucleVoixLocale, decisionDite, type PortsVoixLocale } from "@/shared/alexa/voice-loop";

describe("oui / non entiers", () => {
  it.each(["Oui.", "oui, confirme", "Vas-y", "Je confirme", "Oui Alexa"])("« %s » vaut oui", (t) => expect(decisionDite(t)).toBe("oui"));
  it.each(["Non.", "Annule", "Non merci", "Laisse tomber"])("« %s » vaut non", (t) => expect(decisionDite(t)).toBe("non"));
  it.each(["Oui mais à dix heures", "Non, je voulais dire demain", "Annule la séance d’essai du mardi", "Ok", "Est-ce confirmé ?"])("« %s » reste une demande", (t) => expect(decisionDite(t)).toBeNull());
});

function monter(textes: string[], options: Partial<PortsVoixLocale>) {
  let recevoir!: Parameters<PortsVoixLocale["ouvrir"]>[0];
  const questions: string[] = [], dits: string[] = [], lue = vi.fn();
  const boucle = creerBoucleVoixLocale({
    ouvrir: async (r) => { recevoir = r; return () => {}; },
    transcrire: async () => textes.shift() ?? "",
    repondre: async (texte) => { questions.push(texte); return { texte: "Je prépare.", speechAllowed: true, apres: "Voulez-vous que je le fasse ?", apresLu: lue }; },
    lire: async (texte) => { dits.push(texte); },
    couper: () => {}, phase: () => {}, tour: () => {},
    ...options,
  });
  const dire = async () => {
    for (let i = 0; i < 8; i++) recevoir({ samples: new Float32Array(1600).fill(0.2), sampleRate: 16000 });
    for (let i = 0; i < 12; i++) recevoir({ samples: new Float32Array(1600), sampleRate: 16000 });
    await new Promise((r) => setTimeout(r, 20));
  };
  return { boucle, dire, questions, dits, lue };
}

describe("boucle vocale", () => {
  it("la carte est lue après la réponse, puis « oui » est tranché sur place, sans le serveur", async () => {
    const decider = vi.fn(async () => "C’est fait.");
    const h = monter(["Cale une séance d’essai.", "Oui."], { decisionCarte: decider });
    await h.boucle.demarrer(); await h.dire();
    await vi.waitFor(() => expect(h.dits).toEqual(["Je prépare.", "Voulez-vous que je le fasse ?"]));
    await vi.waitFor(() => expect(h.lue).toHaveBeenCalledTimes(1));
    await h.dire();
    await vi.waitFor(() => expect(h.dits.at(-1)).toBe("C’est fait."));
    expect(decider).toHaveBeenCalledWith("oui");
    expect(h.questions).toEqual(["Cale une séance d’essai."]);
    h.boucle.arreter();
  });
  it("sans carte ouverte, « oui » part comme une demande ordinaire", async () => {
    const h = monter(["Oui."], { decisionCarte: async () => null });
    await h.boucle.demarrer(); await h.dire();
    await vi.waitFor(() => expect(h.questions).toEqual(["Oui."]));
    h.boucle.arreter();
  });
  it("un « oui » entendu pendant qu'Alexa parle ne confirme rien", async () => {
    const decider = vi.fn(async () => "C’est fait.");
    let finir!: () => void;
    const h = monter(["Cale une séance d’essai.", "Oui."], {
      decisionCarte: decider,
      lire: (_texte, signal, playing) => new Promise<void>((ok, echec) => { playing(); finir = ok; signal.addEventListener("abort", () => echec(new Error("cancelled"))); }),
    });
    await h.boucle.demarrer(); await h.dire();
    await vi.waitFor(() => expect(finir).toBeDefined());
    for (let i = 0; i < 30; i++) await h.dire();
    expect(decider).not.toHaveBeenCalled();
    expect(h.lue).not.toHaveBeenCalled();
    h.boucle.arreter();
  });
});
