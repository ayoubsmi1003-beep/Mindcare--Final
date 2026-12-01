import { describe, expect, it, vi } from 'vitest';
import { creerSessionSondeCabinet, essayerConnexionCabinetConnu, creerStabiliteSondeCabinet, origineSondeCabinet } from '../../electron/main/connexion-cabinet';

describe('health probe origin selection', () => {
  it('uses the loopback application origin on the doctor host', () => {
    expect(origineSondeCabinet('host', 'https://doctor.local:43118', 'http://127.0.0.1:43117'))
      .toBe('http://127.0.0.1:43117');
  });

  it('keeps the pinned cabinet origin on assistant clients', () => {
    expect(origineSondeCabinet('client', 'https://doctor.local:43118', 'http://127.0.0.1:43117'))
      .toBe('https://doctor.local:43118');
  });
});

describe('connexion d’un poste déjà approuvé', () => {
  it('essaie directement l’origine approuvée avant de demander une découverte réseau', async () => {
    const connecter = vi.fn(async () => undefined);

    await expect(essayerConnexionCabinetConnu({ origin: 'https://cabinet.local:43118' }, connecter)).resolves.toBe(true);
    expect(connecter).toHaveBeenCalledExactlyOnceWith('https://cabinet.local:43118');
  });

  it('n’invente pas de connexion quand aucune origine approuvée n’est enregistrée', async () => {
    const connecter = vi.fn(async () => undefined);

    await expect(essayerConnexionCabinetConnu(undefined, connecter)).resolves.toBe(false);
    expect(connecter).not.toHaveBeenCalled();
  });

  it('retourne au parcours de récupération si la connexion directe échoue', async () => {
    const connecter = vi.fn(async () => { throw new Error('poste médecin indisponible'); });

    await expect(essayerConnexionCabinetConnu({ origin: 'https://cabinet.local:43118' }, connecter)).resolves.toBe(false);
    expect(connecter).toHaveBeenCalledExactlyOnceWith('https://cabinet.local:43118');
  });
});

describe('sonde réseau du cabinet', () => {
  it('utilise une session Electron non persistante isolée du renderer', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, text: async () => '{"ok":true}' }));
    const fromPartition = vi.fn(() => ({ fetch }));
    const sessionSonde = creerSessionSondeCabinet(fromPartition);
    const signal = AbortSignal.timeout(500);
    const init = { redirect: 'error' as const, credentials: 'omit' as const, headers: { 'Cache-Control': 'no-store' }, signal };

    await expect(sessionSonde.fetch('https://cabinet.local:43118/api/health', init)).resolves.toMatchObject({ ok: true });
    expect(fromPartition).toHaveBeenCalledExactlyOnceWith('mindcare-clinic-health', { cache: false });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://cabinet.local:43118/api/health', init);
  });
});

describe('stabilité de la sonde réseau du cabinet', () => {
  // Règle changée par le plan Alexa v2 (T2.4) : 3 échecs ET 20 s sans réponse (avant : 2 échecs).
  const horloge = () => { let t = 0; return { maintenant: () => t, avancer: (ms: number) => { t += ms; } }; };
  /** Une sonde toutes les 5 s, comme l'application. */
  const echecs = (s: ReturnType<typeof creerStabiliteSondeCabinet>, h: ReturnType<typeof horloge>, n: number) =>
    Array.from({ length: n }, () => { h.avancer(5_000); return s.echec(); });
  const nouvelle = () => { const h = horloge(); return { h, s: creerStabiliteSondeCabinet(h.maintenant) }; };

  it('ignore des échecs isolés ou courts', () => {
    const { h, s } = nouvelle();
    expect(echecs(s, h, 2)).toEqual([false, false]);
    expect(s.succes()).toBe(false);
    expect(echecs(s, h, 3)).toEqual([false, false, false]);
  });

  it('affiche la reconnexion après 3 échecs et 20 s sans réponse, une seule fois', () => {
    const { h, s } = nouvelle();
    expect(echecs(s, h, 6)).toEqual([false, false, false, true, false, false]);
  });

  it('des échecs lents comptent : 3 sondes de 15 s suffisent', () => {
    const { h, s } = nouvelle();
    expect([1, 2, 3].map(() => { h.avancer(15_000); return s.echec(); })).toEqual([false, false, true]);
  });

  it('attend deux succès consécutifs avant de réafficher l’application, et recommence après un échec', () => {
    const { h, s } = nouvelle();
    echecs(s, h, 4);
    expect(s.succes()).toBe(false);
    expect(echecs(s, h, 1)).toEqual([false]);
    expect(s.succes()).toBe(false);
    expect(s.succes()).toBe(true);
    expect(s.succes()).toBe(false);
  });

  it('au réveil du PC : 30 s de grâce, puis la règle repart de zéro', () => {
    const { h, s } = nouvelle();
    echecs(s, h, 2);
    h.avancer(3_600_000);
    s.reprise();
    expect(echecs(s, h, 5)).toEqual([false, false, false, false, false]);
    expect(echecs(s, h, 6)).toContain(true);
  });
});
