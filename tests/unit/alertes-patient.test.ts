import { describe, expect, it } from "vitest";

import { calculerAlertes } from "@/components/consultation/cockpit/alertes-patient";
import { extrait } from "@/components/consultation/resume-seance";
import type { EchelleResume, PatientWorkspace, TraitementV2 } from "@/services/patients";

const traitement = (p: Partial<TraitementV2>): TraitementV2 => ({
  id: "t1",
  status: "active" as const,
  dose: "50",
  doseUnit: "mg",
  frequency: null,
  timing: [],
  instructions: null,
  startDate: "2026-01-01",
  endDate: null,
  stoppedAt: null,
  stoppedReason: null,
  currentVersion: 1,
  createdAt: "",
  updatedAt: null,
  medicationId: "m1",
  medicationRaw: null,
  brandName: "ZOLOFT 50 mg cp",
  form: null,
  strength: null,
  inn: null,
  ...p,
});

function dossier(p: { actifs?: TraitementV2[]; enPause?: TraitementV2[]; echelles?: EchelleResume[] }): Pick<PatientWorkspace, "traitementsV2" | "clinique"> {
  return {
    traitementsV2: { actifs: p.actifs ?? [], enPause: p.enPause ?? [], arretesRecents: [], totalActifs: 0, total: 0 },
    clinique: { diagnostics: [], echelles: p.echelles ?? [], derniereConsultation: null, nombreConsultations: 0 },
  };
}

const opt = { aujourdhui: "2026-11-22", noteNonSignee: false };

describe("calculerAlertes", () => {
  it("ne dit rien quand tout est en ordre", () => {
    expect(calculerAlertes(dossier({ actifs: [traitement({})] }), opt)).toEqual([]);
  });
  it("signale une dose manquante et nomme le traitement en entier", () => {
    const a = calculerAlertes(dossier({ actifs: [traitement({ dose: null })] }), opt);
    expect(a.map((x) => x.texte)).toEqual(["ZOLOFT 50 mg cp : dose non renseignée"]);
  });
  it("prévient d'un renouvellement proche, et d'une échéance dépassée", () => {
    const proche = calculerAlertes(dossier({ actifs: [traitement({ endDate: "2026-11-25" })] }), opt);
    expect(proche[0]?.texte).toContain("renouvellement à prévoir avant le 25/11/2026");
    const passe = calculerAlertes(dossier({ actifs: [traitement({ endDate: "2026-11-20" })] }), opt);
    expect(passe[0]?.texte).toContain("échéance dépassée");
    expect(calculerAlertes(dossier({ actifs: [traitement({ endDate: "2027-01-01" })] }), opt)).toEqual([]);
  });
  it("signale une échelle en hausse avec la date de comparaison, jamais une baisse", () => {
    const e = (delta: number): EchelleResume => ({
      scaleCode: "PHQ9",
      scaleName: "PHQ-9",
      dernier: { score: 12, date: "2026-11-01", interpretation: null },
      precedent: { score: 8, date: "2026-10-01" },
      delta,
    });
    expect(calculerAlertes(dossier({ echelles: [e(4)] }), opt)[0]?.texte).toBe("PHQ-9 : +4 point(s) depuis le 01/10/2026");
    expect(calculerAlertes(dossier({ echelles: [e(-3)] }), opt)).toEqual([]);
  });
  it("signale une note non signée", () => {
    expect(calculerAlertes(dossier({}), { ...opt, noteNonSignee: true }).map((x) => x.cle)).toEqual(["note"]);
  });
});

describe("extrait", () => {
  it("garde un texte court tel quel et coupe un long texte à un mot", () => {
    expect(extrait("Court.")).toBe("Court.");
    const long = "mot ".repeat(100);
    const c = extrait(long, 50);
    expect(c.endsWith("…")).toBe(true);
    expect(c.length).toBeLessThanOrEqual(51);
    expect(c.slice(0, -1).endsWith("mo")).toBe(false);
  });
});
