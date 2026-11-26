import { describe, expect, it } from 'vitest';
import { compteUtilisateurPourAcl } from '../../electron/main/provisionnement';

// 2026-11-26 : sous la tâche SYSTEM, USERNAME = « NOMPC$ » ; icacls 1332 tuait le premier lancement.
describe('compteUtilisateurPourAcl', () => {
  it('ignore le compte machine de SYSTEM', () => {
    expect(compteUtilisateurPourAcl('DESKTOP-1JSTJBP$')).toBe('');
  });
  it('garde un utilisateur ordinaire et tolère l’absence', () => {
    expect(compteUtilisateurPourAcl('ABC Informatique')).toBe('ABC Informatique');
    expect(compteUtilisateurPourAcl(undefined)).toBe('');
  });
});

import { masquerDetailDemarrage } from '../../electron/main/journal-desktop';

// Revue de sécurité 2026-11-26 : aucune valeur SQL ni ligne de postgres.log dans demarrage-erreur.txt.
describe('masquerDetailDemarrage', () => {
  it('coupe STATEMENT et l’extrait de postgres.log, masque les littéraux', () => {
    const sortie = masquerDetailDemarrage(
      "psql a échoué : ERROR: x in search_patients('Benali Amina') | postgres.log: STATEMENT: SELECT 'Benali'",
    );
    expect(sortie).not.toContain('Benali');
    expect(sortie).toContain('ERROR: x');
  });
  it('coupe les libellés français et garde les apostrophes du message', () => {
    const sortie = masquerDetailDemarrage("l'empreinte de base.dump ne correspond pas\nDÉTAIL : La ligne en échec contient (1, Benali, Amina)");
    expect(sortie).toContain("l'empreinte de base.dump");
    expect(sortie).not.toContain('Benali');
  });
  it('masque les valeurs entre guillemets doubles', () => {
    expect(masquerDetailDemarrage('invalid input "Amina"')).toBe('invalid input «…»');
  });
});
