import { describe, expect, it } from "vitest";
import { cuedPlan } from "@/server/alexa/v2/cues";

const none = { pagePatient: false }, page = { pagePatient: true };

describe("alexa v2 cues", () => {
  it("looks a written number up, however the question was filed", () => {
    expect(cuedPlan("un message du 0550 12 34 56, de qui est-ce", undefined, none)).toMatchObject({ intent: "patients", phone: "0550123456" });
  });
  it("reads the next appointment of the patient meant", () => {
    expect(cuedPlan("et son prochain rdv ?", undefined, page)).toEqual({ intent: "agenda", subject: { ref: "page" }, output: "detail" });
    expect(cuedPlan("il reviendra quand", undefined, none)).toMatchObject({ subject: { ref: "focus" } });
    expect(cuedPlan("le prochain rendez-vous", undefined, none)).toMatchObject({ subject: { ref: "none" } });
    const named = { intent: "patient", subject: { ref: "named", name: "Nadir" } } as const;
    expect(cuedPlan("prochain rendez-vous de Nadir", named, none)).toMatchObject({ subject: { ref: "named", name: "Nadir" } });
  });
  it("leaves changes and other questions alone", () => {
    expect(cuedPlan("déplace son prochain rendez-vous à jeudi", undefined, page)).toBeNull();
    expect(cuedPlan("qui vient demain", undefined, none)).toBeNull();
  });
});
