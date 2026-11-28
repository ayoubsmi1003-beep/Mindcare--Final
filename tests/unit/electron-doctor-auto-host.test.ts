import { describe, expect, it } from 'vitest';
import { initialiserHoteDocteur } from '../../electron/main/recherche-cabinet';

describe('doctor delivery first launch', () => {
  it('starts the doctor host only on a truly unconfigured PC with the doctor marker', () => {
    expect(initialiserHoteDocteur(true, false, false, false)).toBe(true);
    expect(initialiserHoteDocteur(false, false, false, false)).toBe(false);
    expect(initialiserHoteDocteur(true, true, false, false)).toBe(false);
    expect(initialiserHoteDocteur(true, false, true, false)).toBe(false);
    expect(initialiserHoteDocteur(true, false, false, true)).toBe(false);
  });

  it('repairs a missing task only for an already trusted doctor host with its data cluster present', () => {
    expect(initialiserHoteDocteur(true, true, true, true, false)).toBe(true);
    expect(initialiserHoteDocteur(true, true, true, true, true)).toBe(false);
    expect(initialiserHoteDocteur(true, true, false, true, false)).toBe(false);
    expect(initialiserHoteDocteur(true, true, true, false, false)).toBe(false);
  });
});

import { battementFrais, cheminBattementServeur } from '../../electron/main/recherche-cabinet';

// 2026-11-28 : « ne répond pas » pendant une préparation vivante ; le signal vient désormais du serveur lui-même.
describe('battementFrais', () => {
  const maintenant = Date.parse('2026-11-28T22:30:00Z');
  it('un battement récent signifie que le serveur travaille encore', () => {
    expect(battementFrais(maintenant - 14_000, maintenant)).toBe(true);
    expect(battementFrais(maintenant - 119_000, maintenant)).toBe(true);
  });
  it('deux minutes sans battement : serveur arrêté, écran Réparer', () => {
    expect(battementFrais(maintenant - 120_000, maintenant)).toBe(false);
    expect(battementFrais(Number.NaN, maintenant)).toBe(false);
  });
  it('une date absurdement future (horloge déréglée) ne bloque pas l’écran de reprise', () => {
    expect(battementFrais(maintenant + 3_600_000, maintenant)).toBe(false);
  });
  it('le fichier vit à la racine des données du cabinet', () => {
    expect(cheminBattementServeur('C:\\ProgramData\\MindCare')).toMatch(/MindCare[\\/]serveur-demarrage\.battement$/);
  });
});
