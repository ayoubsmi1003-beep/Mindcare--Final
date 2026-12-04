import { describe, expect, it } from "vitest";

import { executePlan, type ExecuteContext } from "@/server/alexa/v2/execute";
import type { Plan } from "@/shared/alexa/v2/plan";

const period = { from: "2026-11-01T00:00:00+01:00", to: "2026-12-01T00:00:00+01:00" };
function context(data: unknown, text: string, calls: string[]) {
  return { db: { rpc: async (name: string) => { calls.push(name); return { ok: true, data: [data] }; } }, asOf: "2026-12-04T09:00:00Z",
    signal: new AbortController().signal, memory: { listIds: [] }, input: { text }, resolved: { ok: true, period } } as unknown as ExecuteContext;
}
const run = async (plan: Partial<Plan>, data: unknown, text: string) => {
  const calls: string[] = [];
  const said = await executePlan({ intent: "finance", subject: { ref: "none" }, ...plan } as Plan, context(data, text, calls));
  return { said, calls };
};

describe("alexa v2 finance", () => {
  it("totals charges with the overview rule, never with the charge list", async () => {
    const data = { du: "2026-11-01", au: "2026-11-30", composition: { revenus_par_type: [], charges_par_categorie: [{ cle: "local", libelle: "Local", montant: 230167, part_pct: 100 }] } };
    const { said, calls } = await run({ finance: "charges", output: "totals" }, data, "les charges de novembre");
    expect(calls).toEqual(["get_finance_overview"]);
    expect(said.lead).toContain("230167");
  });
  it("asks which « not paid » is meant for consultations", async () => {
    const { said, calls } = await run({ status: ["pending"] }, null, "les consultations non payées de novembre");
    expect(calls).toEqual([]);
    expect(said.lead).toContain("en attente, ou les consultations sans montant");
  });
  it("says which date a payment window used", async () => {
    const rows = { total: 2, rows: [], totals: {}, complete: true, offset: 0 };
    expect((await run({ status: ["collected"], output: "count" }, rows, "paiements encaissés en novembre")).said.lead).toContain("date d'encaissement");
    expect((await run({ status: ["pending"], output: "count" }, rows, "paiements en attente de novembre")).said.lead).toContain("date de saisie");
  });
});

describe("alexa v2 finance answers only what was asked", () => {
  const pulse = { revenu_periode: 9000, charges_periode: 4000, resultat_net_periode: 5000, nb_seances_periode: 3, panier_moyen: 3000, impayes_total: 700, impayes_count: 1, revenu_aujourdhui: 0, revenu_semaine: 0, revenu_mois: 9000, nb_charges_recurrentes: 2 };
  const data = { du: "2026-11-01", au: "2026-11-30", pulse };
  it.each([
    ["la caisse de novembre", "Encaissé : 9000 DZD, 3 paiements."],
    ["nombre de règlements en novembre", "3 paiements encaissés, pour 9000 DZD."],
    ["les dépenses de novembre", "Charges : 4000 DZD."],
    ["ce qui reste en novembre", "Reste après charges : 5000 DZD (encaissé 9000 DZD, charges 4000 DZD)."],
    ["les impayés", "Impayés, toutes dates : 700 DZD, 1 paiement."],
  ])("%s", async (text, lead) => {
    expect((await run({ finance: "overview", output: "totals" }, data, text)).said.lead).toBe(lead);
  });
});
