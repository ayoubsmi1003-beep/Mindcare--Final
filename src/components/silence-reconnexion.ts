/**
 * Une coupure brève du flux (serveur occupé, Wi-Fi qui hésite) se répare sans rien dire : « Reconnexion » n'apparaît
 * qu'après le délai, si le flux n'est pas revenu entre-temps.
 */
export function creerSilenceReconnexion(annoncer: () => void, delaiMs = 10_000) {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  let annoncee = false;
  return {
    coupure(): void {
      if (minuteur !== undefined || annoncee) return;
      minuteur = setTimeout(() => { minuteur = undefined; annoncee = true; annoncer(); }, delaiMs);
    },
    retablie(): void {
      if (minuteur !== undefined) clearTimeout(minuteur);
      minuteur = undefined;
      annoncee = false;
    },
    /** Vrai tant que la coupure est tue : l'écran garde son état précédent. */
    enCours: (): boolean => minuteur !== undefined,
  };
}
