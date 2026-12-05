import { describe, expect, it } from "vitest";
import { decide, frenchKey, identity, scoreAll, tokens, type LexiconRow } from "@/server/alexa/name-index";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, first: string, last: string, archived = false): LexiconRow => ({ patient_id: id(n), first_name: first, last_name: last, archived });
const roster = [
  row(1, "Mohamed", "Zerbouti"), row(2, "Mehdi", "Taghlit"), row(3, "Chafia", "Boukerzaza"), row(4, "Belkacem", "Ould Hamou"),
  row(5, "Nour El Houda", "Ait-Ferhat"), row(6, "Karim", "Zerbouti"), row(7, "Karim", "Zerbouti"), row(8, "Samir", "Kechroud"),
  row(9, "Samira", "Kechroud"), row(10, "Lyes", "Haddouche", true),
];
const T = { tau: 0.85, margin: 0.1 };

describe("name index keys", () => {
  it("gives French spellings of one sound the same key", () => {
    expect(frenchKey("chafia")).toBe(frenchKey("shafia"));
    expect(frenchKey("boukerzaza")).toBe(frenchKey("boukerzazza"));
    expect(frenchKey("haddouche")).toBe(frenchKey("hadouch"));
  });
  it("splits and joins compound names", () => {
    expect(tokens("Ould Hamou")).toEqual(["ould", "hamou", "ouldhamou"]);
    expect(tokens("Ait-Ferhat")).toContain("aitferhat");
  });
});

describe("name identity score", () => {
  it("ranks exact, transliterated and sound-alike names, in that order", () => {
    const exact = identity("mohamed zerbouti", "Mohamed", "Zerbouti");
    const variant = identity("mouhamed zerbouti", "Mohamed", "Zerbouti");
    const sound = identity("mohamed zerbouty", "Mohamed", "Zerbouti");
    expect(exact).toBe(1);
    expect(variant).toBeLessThan(exact);
    expect(sound).toBeGreaterThan(0.85);
  });
  it("accepts a reversed order, a compound said as one word, and a missing vowel", () => {
    expect(identity("zerbouti mohamed", "Mohamed", "Zerbouti")).toBe(1);
    expect(identity("belkacem ouldhamou", "Belkacem", "Ould Hamou")).toBe(1);
    expect(identity("belkassem ould hamou", "Belkacem", "Ould Hamou")).toBeGreaterThan(0.9);
    expect(identity("chafia boukrzaza", "Chafia", "Boukerzaza")).toBeGreaterThan(0.6);
  });
  it("halves the score when a spoken word matches nothing", () => {
    expect(identity("mohamed zerbouti lounici", "Mohamed", "Zerbouti")).toBeLessThan(0.5);
  });
});

describe("name decision", () => {
  it("resolves one clear name, never an archived one", () => {
    expect(decide(scoreAll(roster, "mouhamed zerbouti"), T)).toMatchObject({ kind: "resolved", patientId: id(1) });
    expect(decide(scoreAll(roster, "lyes haddouche"), T)).toMatchObject({ kind: "absent" });
  });
  it("always asks between two patients of the same name", () => {
    const d = decide(scoreAll(roster, "karim zerbouti"), T);
    expect(d).toMatchObject({ kind: "ask", rule: "homonym" });
  });
  it("asks between close names, and lets the patient in view break only a tie among strong candidates", () => {
    const close = scoreAll(roster, "samir kechroud");
    expect(decide(close, T).kind).toBe("resolved");
    const tie = scoreAll(roster, "kechroud");
    expect(decide(tie, T)).toMatchObject({ kind: "ask" });
    expect(decide(tie, T, new Set([id(9)]))).toMatchObject({ kind: "resolved", patientId: id(9), rule: "context-tie" });
    expect(decide(scoreAll(roster, "taghlit"), T, new Set([id(9)]))).toMatchObject({ kind: "resolved", patientId: id(2) });
  });
  it("finds nobody for a name nobody carries", () => {
    expect(decide(scoreAll(roster, "brahim lounici"), T)).toMatchObject({ kind: "absent" });
  });
});
