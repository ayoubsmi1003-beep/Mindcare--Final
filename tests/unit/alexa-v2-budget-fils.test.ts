import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import { describe, expect, it } from "vitest";

import { enRetrait, filsModele, filsSynthese, filsWhisper } from "@/server/ops/budget-fils";

describe("budget des fils de calcul", () => {
  // Le poste de développement (i3 : 4 processeurs logiques) et le cabinet (i7 4 cœurs : 8), et plus grand.
  it.each([4, 6, 8, 12, 16, 32])("laisse un processeur logique libre (%i)", (coeurs) => {
    expect(filsModele(coeurs) + filsSynthese(coeurs)).toBeLessThanOrEqual(coeurs - 1);
    expect(filsWhisper(coeurs)).toBeLessThanOrEqual(coeurs - 1);
    for (const fils of [filsModele(coeurs), filsSynthese(coeurs), filsWhisper(coeurs)]) expect(fils).toBeGreaterThanOrEqual(1);
  });

  it("garde les réglages mesurés sur les deux postes", () => {
    expect([filsModele(4), filsSynthese(4), filsWhisper(4)]).toEqual([2, 1, 2]);
    expect([filsModele(8), filsSynthese(8), filsWhisper(8)]).toEqual([4, 3, 4]);
  });
});

describe("priorité", () => {
  it("met un moteur d'IA sous la normale", async () => {
    const enfant = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "ignore", windowsHide: true });
    try {
      await new Promise((resolve) => enfant.once("spawn", resolve));
      enRetrait(enfant.pid);
      expect(os.getPriority(enfant.pid)).toBe(os.constants.priority.PRIORITY_BELOW_NORMAL);
    } finally {
      enfant.kill();
    }
  });

  it("la tâche du serveur de cabinet est inscrite en priorité normale", () => {
    const script = readFileSync("scripts/configurer-cabinet.ps1", "utf8");
    expect(script).toMatch(/New-ScheduledTaskSettingsSet -Priority 4 /u);
  });
});
