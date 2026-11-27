import { describe, expect, it } from "vitest";
import { agentExecutor } from "@/server/alexa/agent-tools";
import { aftercareBriefRead, aftercareBriefingRead, aftercareRadarRead, aftercareUnreadRead } from "@/server/alexa/practice-reads";
import { frenchRequestAdmission } from "@/shared/alexa/request-contract";
import { ALEXA_CAPABILITIES } from "@/shared/alexa/capabilities";

const asOf = "2026-11-27T10:00:00+01:00";
const view = (text: string) => frenchRequestAdmission(text, false, asOf);
const row = (first: string, over: Record<string, unknown> = {}) => ({ patient_id: crypto.randomUUID(), first_name: first, last_name: "Démo", binding_id: crypto.randomUUID(), reasons: [], attention: 0, difficult_recent: 0, doses_missed: 0, unread: 0, days_silent: 1, sleep_recent: "7.2", sleep_baseline: "7.1", ...over });

describe("« Qui a besoin de moi ? » — exact sentences only", () => {
  it.each(["Alexa, qui a besoin de moi cette semaine ?", "Qui a besoin de moi ?", "Quels patients ont besoin de moi ?", "Montre mon radar", "Affiche le radar du suivi", "Le suivi entre les séances"])("radar: %s", text => {
    expect(view(text)).toMatchObject({ tools: ["query_app"], applicationView: "aftercare_radar" });
  });
  it.each(["Qui a besoin de moi pour Karim ?", "Radar de Nadia", "Envoie le radar à Karim", "Qui a besoin de moi et ouvre l agenda", "Supprime le radar", "Qui a besoin de moi le mois dernier ?"])("not the radar: %s", text => {
    expect(view(text).applicationView).not.toBe("aftercare_radar");
  });
  it("is a clinical read only: reception never gets it", () => {
    const cap = ALEXA_CAPABILITIES.find(c => c.id === "aftercare.radar");
    expect(cap).toMatchObject({ mode: "read", gates: ["list_aftercare_radar"] });
    expect(cap?.roles).not.toContain("assistant");
  });
});

describe("radar read", () => {
  it("words the gate's reason codes, ranks by attention and never diagnoses", () => {
    const { text, data, empty } = aftercareRadarRead([
      row("Amel", { reasons: ["silence", "unread"], attention: 2.2, days_silent: 9, unread: 1 }),
      row("Yacine", { reasons: ["mood_drop", "difficult_days", "sleep_drop", "missed_doses", "effects"], attention: 12, difficult_recent: 6, doses_missed: 4, sleep_recent: "5", sleep_baseline: "7.4" }),
      row("Sofiane", { reasons: ["improving"], attention: -0.5 }),
      row("Lina"),
    ], { days: 7 });
    expect(empty).toBe(false);
    expect(text.split("\n")[0]).toBe("2 patients sur 4 à regarder en priorité (7 derniers jours, chacun comparé à lui-même) :");
    expect(text).toContain("1. Yacine Démo — humeur plus basse que ses semaines précédentes, 6 journées notées difficiles, sommeil à 5 h contre 7,4 h d’habitude, 4 prises oubliées, un effet signalé.");
    expect(text).toContain("2. Amel Démo — plus de point du jour depuis 9 jours, 1 partage non lu.");
    expect(text).not.toContain("Sofiane");
    expect(text).toMatch(/ni un diagnostic ni une surveillance en temps réel/u);
    expect(text).not.toMatch(/\bscore\b|\bnormal\b|\bmoyenne de la population\b/iu);
    expect(data).toMatchObject({ total: 4, flagged: 2, patients: ["Yacine Démo", "Amel Démo"] });
  });
  it("says so when everyone is within their own habits, and when nobody is linked", () => {
    expect(aftercareRadarRead([row("Lina"), row("Sofiane", { reasons: ["improving"] })], { days: 14 }).text).toContain("personne ne s’écarte de ses propres habitudes");
    expect(aftercareRadarRead([], { days: 14 })).toMatchObject({ empty: true });
  });
});

describe("the radar gate is reached only by the exact sentence", () => {
  const run = async (text: string) => {
    const gates: string[] = [];
    const db = { rpc: (gate: string) => { gates.push(gate); return Promise.resolve({ ok: true, data: [row("Yacine", { reasons: ["missed_doses"], doses_missed: 2, attention: 2 })] }); } };
    const knowledge = {};
    const exec = agentExecutor({ text, conversationId: crypto.randomUUID(), clientTurnId: crypto.randomUUID(), appContext: { patientId: null, page: "/jarvis" } }, db as never, knowledge as never);
    const result = await exec({ id: "r", name: "query_app", args: { partIds: ["requested_1"], view: "aftercare_radar" } }, asOf, [], new AbortController().signal);
    return { gates, result };
  };
  it("week → 7 days, answer from the gate", async () => {
    const { gates, result } = await run("Alexa, qui a besoin de moi cette semaine ?");
    expect(gates).toEqual(["list_aftercare_radar"]);
    expect(result.text).toContain("7 derniers jours");
    expect(result.text).toContain("Yacine Démo — 2 prises oubliées");
  });
  it.each(["Radar de Nadia", "Qui a besoin de moi pour Karim ?"])("planner offering the radar for %s is refused without calling the gate", async text => {
    const { gates, result } = await run(text);
    expect(result.status).toBe("unsupported");
    expect(gates).toEqual([]);
  });
});

describe("« Quels messages aftercare je n'ai pas lus ? »", () => {
  it.each(["Quels messages aftercare je n'ai pas lus ?", "Mes partages non lus", "Alexa, quels messages des patients que je n ai pas lus ?"])("unread: %s", text => {
    expect(view(text)).toMatchObject({ tools: ["query_app"], applicationView: "aftercare_radar" });
  });
  it.each(["Lis les messages non lus de Karim", "Réponds aux messages non lus", "Supprime les messages non lus"])("not the unread list: %s", text => {
    expect(view(text).applicationView).not.toBe("aftercare_radar");
  });
  it("names and counts only, never the content, and says why", () => {
    const { text, data } = aftercareUnreadRead([row("Amel", { unread: 1 }), row("Yacine", { unread: 2 }), row("Lina")]);
    expect(text.split("\n")).toEqual(["3 partages non lus, de 2 patients :", "— Yacine Démo : 2", "— Amel Démo : 1", "Je ne lis pas leur contenu : ouvrez-les dans Suivi, c’est votre ouverture qui compte comme lecture."]);
    expect(data).toMatchObject({ total: 3 });
    expect(aftercareUnreadRead([row("Lina")])).toMatchObject({ empty: true });
  });
});

describe("« Prépare-moi ma prochaine patiente »", () => {
  const slot = { patient_id: "p-lina", first_name: "Lina", last_name: "Démo", starts_at: "2026-11-28T09:30:00Z" };
  it.each(["Alexa, prépare-moi ma prochaine patiente", "Prépare moi mon prochain patient.", "Briefe-moi sur ma prochaine séance"])("brief: %s", text => {
    expect(view(text)).toMatchObject({ tools: ["query_app"], applicationView: "aftercare_brief" });
  });
  it.each(["Prépare-moi une ordonnance pour ma prochaine patiente", "Prépare-moi la prochaine patiente et envoie-lui un message", "Prépare un message pour ma prochaine patiente"])("not the brief: %s", text => {
    expect(view(text).applicationView).not.toBe("aftercare_brief");
  });
  it("who, when, her own-baseline reasons, and a shared brief announced but never read", () => {
    const { text } = aftercareBriefRead(slot, [row("Lina", { patient_id: "p-lina", reasons: ["improving", "unread"], unread: 1 })], { tomorrow: true });
    expect(text.split("\n")).toEqual([
      "Prochaine séance : Lina Démo, demain à 10:30.",
      "Sur les 14 derniers jours, comparé à ses semaines précédentes : mieux que ses semaines précédentes.",
      "1 partage non lu, dont peut-être son brief « Avant ma séance » : ouvrez-le dans l’onglet Suivi de la consultation.",
      "Ce classement ordonne l’attention à partir de ce que les patients ont partagé ; ce n’est ni un diagnostic ni une surveillance en temps réel.",
    ]);
  });
  it("says so when nobody is booked, or when the patient isn't linked", () => {
    expect(aftercareBriefRead(null, [], { tomorrow: false })).toMatchObject({ empty: true, text: "Aucune séance à venir aujourd’hui ni demain." });
    expect(aftercareBriefRead(slot, [], { tomorrow: false }).text).toContain("Pas de suivi entre les séances lié pour ce patient.");
  });
  it("reads today's then tomorrow's board, then the radar — nothing else", async () => {
    const gates: string[] = [];
    const db = { rpc: (gate: string, args: { p_day?: string }) => { gates.push(gate); return Promise.resolve({ ok: true, data: gate === "dashboard_today" ? [{ suivant: args.p_day === "2026-11-28" ? slot : null }] : [row("Lina", { patient_id: "p-lina" })] }); } };
    const knowledge = {};
    const exec = agentExecutor({ text: "Prépare-moi ma prochaine patiente", conversationId: crypto.randomUUID(), clientTurnId: crypto.randomUUID(), appContext: { patientId: null, page: "/jarvis" } }, db as never, knowledge as never);
    const result = await exec({ id: "b", name: "query_app", args: { partIds: ["requested_1"], view: "aftercare_brief" } }, asOf, [], new AbortController().signal);
    expect(gates).toEqual(["dashboard_today", "dashboard_today", "list_aftercare_radar"]);
    expect(result.text).toContain("Lina Démo, demain à 10:30");
  });
});

describe("« Mon briefing du matin »", () => {
  const slot = (id: string, first: string, iso: string) => ({ patient_id: id, first_name: first, last_name: "Démo", starts_at: iso });
  it.each(["Alexa, mon briefing du matin", "Donne-moi le point du jour", "Mon brief de la journée"])("briefing: %s", text => {
    expect(view(text)).toMatchObject({ tools: ["query_app"], applicationView: "aftercare_briefing" });
  });
  it.each(["Mon briefing du matin pour Karim", "Envoie mon briefing du matin", "Point du jour de Lina"])("not the briefing: %s", text => {
    expect(view(text).applicationView).not.toBe("aftercare_briefing");
  });
  it("agenda in order with each patient's own signals, then flagged patients outside the agenda", () => {
    const { text, data } = aftercareBriefingRead(
      [slot("p-lina", "Lina", "2026-11-27T08:30:00Z"), slot("p-karim", "Karim", "2026-11-27T10:00:00Z")],
      [row("Lina", { patient_id: "p-lina", reasons: ["improving"] }), row("Yacine", { patient_id: "p-yacine", reasons: ["mood_drop", "missed_doses"], doses_missed: 3, attention: 5 }), row("Amel", { patient_id: "p-amel", reasons: ["unread"], unread: 1 })],
    );
    expect(text.split("\n").slice(0, 4)).toEqual([
      "Aujourd’hui, 2 rendez-vous :",
      "09:30 — Lina Démo : mieux que ses semaines précédentes.",
      "11:00 — Karim Démo : pas de suivi lié.",
      "Hors agenda, 1 patient à regarder : Yacine Démo.",
    ]);
    expect(data).toMatchObject({ appointments: 2, outside: 1 });
  });
});
