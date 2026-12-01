/** Next appelle `register` une fois au démarrage du serveur. */
export async function register(): Promise<void> {
  if (process.env["NEXT_RUNTIME"] !== "nodejs") return;
  const { prioriteNormale } = await import("./server/ops/budget-fils");
  prioriteNormale();
  // Serveur installé : le modèle est vérifié et chargé en arrière-plan, une fois le serveur lancé.
  if (process.env["MINDCARE_PACKAGED"] === "1") {
    setTimeout(() => {
      void import("./server/alexa/local-model").then((m) => m.prechaufferModele()).catch(() => { console.error("[alexa] préchargement du modèle impossible"); });
    }, 30_000).unref();
  }
  const { demarrerSuiviBoucle } = await import("./server/ops/boucle-evenements");
  demarrerSuiviBoucle();
}
