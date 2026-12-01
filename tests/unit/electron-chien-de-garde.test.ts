import { afterEach, describe, expect, it, vi } from 'vitest';

import { creerChienDeGarde } from '../../electron/main/chien-de-garde';
import { creerSilenceReconnexion } from '@/components/silence-reconnexion';

describe('serveur vivant mais muet', () => {
  const nouveau = () => { let t = 0; const g = creerChienDeGarde({ maintenant: () => t }); return { g, sonder: (n: number) => Array.from({ length: n }, () => { t += 5_000; return g.echec(); }), saut: (ms: number) => { t += ms; } }; };

  it('signale une seule fois après 2 minutes sans réponse', () => {
    const { sonder } = nouveau();
    const avis = sonder(40);
    expect(avis.indexOf(true)).toBe(23);
    expect(avis.filter(Boolean)).toHaveLength(1);
  });

  it('une réponse remet le compte à zéro', () => {
    const { g, sonder, saut } = nouveau();
    sonder(20);
    saut(5_000);
    g.succes();
    expect(sonder(23)).not.toContain(true);
  });

  it('un PC endormi n’est pas un serveur bloqué', () => {
    const { sonder, saut } = nouveau();
    sonder(5);
    saut(3_600_000);
    expect(sonder(20)).not.toContain(true);
  });
});

describe('coupure brève du flux du cabinet', () => {
  afterEach(() => vi.useRealTimers());

  it('se tait pendant 10 s, annonce ensuite, une seule fois', () => {
    vi.useFakeTimers();
    const annoncer = vi.fn();
    const s = creerSilenceReconnexion(annoncer);
    s.coupure();
    vi.advanceTimersByTime(4_000);
    s.coupure();
    expect(s.enCours()).toBe(true);
    expect(annoncer).not.toHaveBeenCalled();
    vi.advanceTimersByTime(6_000);
    s.coupure();
    vi.advanceTimersByTime(60_000);
    expect(annoncer).toHaveBeenCalledTimes(1);
  });

  it('rétablie à temps : rien n’est jamais affiché', () => {
    vi.useFakeTimers();
    const annoncer = vi.fn();
    const s = creerSilenceReconnexion(annoncer);
    s.coupure();
    vi.advanceTimersByTime(8_000);
    s.retablie();
    vi.advanceTimersByTime(60_000);
    expect(annoncer).not.toHaveBeenCalled();
  });
});
