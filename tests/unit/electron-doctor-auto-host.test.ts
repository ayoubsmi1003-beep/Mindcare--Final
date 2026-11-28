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

import { tacheEnCoursSelonCsv } from '../../electron/main/recherche-cabinet';

// 2026-11-26 : « ne répond pas » affiché à 2 min pendant une première préparation de ~10 min.
describe('tacheEnCoursSelonCsv', () => {
  const ligne = (resultat: string) => `"DESKTOP-1JSTJBP","\MindCare-Clinic-Server","N/A","En cours","Interactif /Arrière-plan","26/11/2026 21:37:16","${resultat}","N/A","C:\Windows\System32\cmd.exe /d /s /c ""x"""`;
  it('reconnaît une tâche active par son code, quelle que soit la langue', () => {
    expect(tacheEnCoursSelonCsv(ligne('267009'))).toBe(true);
  });
  it('tâche arrêtée ou sortie illisible : pas de préparation en cours', () => {
    expect(tacheEnCoursSelonCsv(ligne('1'))).toBe(false);
    expect(tacheEnCoursSelonCsv(ligne('0'))).toBe(false);
    expect(tacheEnCoursSelonCsv('')).toBe(false);
  });
});
