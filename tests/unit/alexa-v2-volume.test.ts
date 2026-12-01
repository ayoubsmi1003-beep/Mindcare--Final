import { afterEach, describe, expect, it, vi } from "vitest";

import { definirVolumeVoix, lireVolumeVoix, reglerVolume } from "@/services/lecture-auto";

const wav = (valeurs: number[]): ArrayBuffer => {
  const tampon = new ArrayBuffer(44 + valeurs.length * 2), vue = new DataView(tampon);
  valeurs.forEach((v, i) => vue.setInt16(44 + i * 2, Math.round(v * 32767), true));
  return tampon;
};
const lire = (tampon: ArrayBuffer) => Array.from({ length: (tampon.byteLength - 44) / 2 }, (_, i) => new DataView(tampon).getInt16(44 + i * 2, true) / 32768);

afterEach(() => vi.unstubAllGlobals());

describe("volume de la voix", () => {
  it("fort amplifie, doux atténue, normal ne touche à rien, l'original reste intact", () => {
    const original = wav([0.1, -0.2]);
    expect(lire(reglerVolume(original, "fort"))[0]).toBeCloseTo(0.16, 2);
    expect(lire(reglerVolume(original, "doux"))[1]).toBeCloseTo(-0.1, 2);
    expect(reglerVolume(original, "normal")).toBe(original);
    expect(lire(original)[0]).toBeCloseTo(0.1, 3);
  });
  it("les pointes ne dépassent jamais -1 dBFS et gardent leur signe", () => {
    const [haut = 0, bas = 0] = lire(reglerVolume(wav([0.89, -0.89]), "fort"));
    expect(haut).toBeGreaterThan(0.8);
    expect(haut).toBeLessThanOrEqual(0.892);
    expect(bas).toBeLessThan(-0.8);
    expect(bas).toBeGreaterThanOrEqual(-0.892);
  });
  it("fort par défaut ; un stockage refusé ne casse rien", () => {
    expect(lireVolumeVoix()).toBe("fort");
    const memoire = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => memoire.get(k) ?? null, setItem: (k: string, v: string) => void memoire.set(k, v) } });
    definirVolumeVoix("doux");
    expect(lireVolumeVoix()).toBe("doux");
    vi.stubGlobal("window", { localStorage: { getItem: () => { throw new Error("refusé"); }, setItem: () => { throw new Error("refusé"); } } });
    expect(() => definirVolumeVoix("fort")).not.toThrow();
    expect(lireVolumeVoix()).toBe("fort");
  });
});
