import { beforeEach, describe, expect, it, vi } from "vitest";

// L'ouverture de la consultation en un aller-retour (migration 231) : conversions et repli.
vi.setConfig({ testTimeout: 60000 });
const frontiere = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/services/db", () => ({ db: () => ({ rpc: frontiere.rpc }) }));

const ID = "a1000000-0000-4000-8000-000000003161";

const ligneSeance = {
  id: ID,
  status: "open",
  started_at: "2026-11-23T09:00:00+00:00",
  ended_at: null,
  raw_notes: null,
  appointment_id: null,
  appointment_kind: "suivi",
  patient_id: "a1000000-0000-4000-8000-000000001016",
  record_number: "P-1016",
  first_name: "Nadia",
  last_name: "Belkacem",
  practitioner_id: "00000000-0000-0000-0000-0000000000a1",
  practitioner_name: "Praticienne 1",
  note_id: "n1",
  note_status: "draft",
  subjective: "S",
  objective: null,
  assessment: null,
  plan: null,
  signed_at: null,
  signer_name: null,
  lock_after: null,
};

const ouvrir = async () => (await import("@/services/consultation-ouverture")).getOuvertureConsultation(ID);

beforeEach(() => {
  vi.resetModules();
  frontiere.rpc.mockReset();
});

describe("getOuvertureConsultation", () => {
  it("convertit toutes les parties d'UN seul appel", async () => {
    frontiere.rpc.mockResolvedValueOnce({
      ok: true,
      data: [
        {
          consultation: ligneSeance,
          session_details: null,
          analysis: null,
          payment: { payment_id: "p1", receipt_number: "R-1", amount_dzd: 5000, collected_at: null, created_at: "2026-11-23T09:01:00+00:00" },
          workspace: null,
          indisponibles: [],
        },
      ],
    });
    const r = await ouvrir();
    expect(frontiere.rpc).toHaveBeenCalledTimes(1);
    expect(frontiere.rpc).toHaveBeenCalledWith("get_consultation_workspace", { p_id: ID });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.seance?.id).toBe(ID);
    expect(r.data.seance?.note?.soap.subjective).toBe("S");
    expect(r.data.seance?.sessionDetails).toBeNull();
    expect(r.data.analyse).toBeNull();
    expect(r.data.paiement?.montantDzd).toBe(5000);
    // « inaccessible » (null) est fourni et distinct de « non fourni » (undefined)
    expect(r.data.dossier).toBeNull();
  });

  it("séance introuvable ou hors périmètre : rien d'autre n'est lu", async () => {
    frontiere.rpc.mockResolvedValueOnce({ ok: true, data: [{ consultation: null }] });
    const r = await ouvrir();
    expect(r.ok && r.data.seance).toBeNull();
    expect(frontiere.rpc).toHaveBeenCalledTimes(1);
  });

  it("une lecture secondaire indisponible n'est PAS fournie (l'appelant la lit par sa porte)", async () => {
    frontiere.rpc.mockResolvedValueOnce({
      ok: true,
      data: [{ consultation: ligneSeance, session_details: null, analysis: null, workspace: null, indisponibles: ["payment"] }],
    });
    const r = await ouvrir();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect("paiement" in r.data).toBe(false);
    expect(r.data.analyse).toBeNull();
  });

  it("des détails indisponibles : la séance est relue par les portes d'origine", async () => {
    frontiere.rpc
      .mockResolvedValueOnce({ ok: true, data: [{ consultation: ligneSeance, indisponibles: ["session_details"] }] })
      .mockResolvedValueOnce({ ok: true, data: [ligneSeance] }) // get_consultation
      .mockResolvedValueOnce({ ok: true, data: [null] }); // get_session_details
    const r = await ouvrir();
    expect(r.ok && r.data.seance?.id).toBe(ID);
    expect(frontiere.rpc.mock.calls.map((c) => c[0])).toEqual(["get_consultation_workspace", "get_consultation", "get_session_details"]);
  });

  it("porte absente (application déployée avant la migration 231) : repli sur le chemin d'origine", async () => {
    frontiere.rpc
      .mockResolvedValueOnce({ ok: false, error: { code: "regle-metier", message: "absente" } })
      .mockResolvedValueOnce({ ok: true, data: [ligneSeance] })
      .mockResolvedValueOnce({ ok: true, data: [null] });
    const r = await ouvrir();
    expect(r.ok && r.data.seance?.id).toBe(ID);
    expect(r.ok && "analyse" in r.data).toBe(false);
  });

  it("une erreur réelle du chemin d'origine est rendue, pas masquée", async () => {
    frontiere.rpc
      .mockResolvedValueOnce({ ok: false, error: { code: "hors-ligne", message: "x" } })
      .mockResolvedValueOnce({ ok: false, error: { code: "hors-ligne", message: "hors ligne" } });
    const r = await ouvrir();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("hors-ligne");
  });
});
