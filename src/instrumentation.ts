/** Next appelle `register` une fois au démarrage du serveur. */
export async function register(): Promise<void> {
  if (process.env["NEXT_RUNTIME"] !== "nodejs") return;
  const { prioriteNormale } = await import("./server/ops/budget-fils");
  prioriteNormale();
  // Serveur installé : voix puis modèle, vérifiés et chargés en arrière-plan une fois le serveur lancé. La voix
  // d'abord : c'est elle que le micro attend.
  if (process.env["MINDCARE_PACKAGED"] === "1") {
    setTimeout(() => {
      void (async () => {
        if (process.env["ALEXA_LOCAL_VOICE"] !== "false") {
          await Promise.all([
            import("./server/voice/runtime").then((m) => m.prechaufferVoix()),
            import("./server/voice/wake-runtime").then((m) => m.prechaufferReveil()),
          ]).catch(() => { console.error("[alexa] préparation de la voix impossible"); });
        }
        await import("./server/alexa/local-model").then(async (m) => { await m.prechaufferModele(); if (process.env["ALEXA_ENGINE"] === "v2") { await (await import("./server/alexa/v2/router")).classify("bonjour").catch(() => null); await (await import("./server/alexa/v2/planner")).warmPlanner(AbortSignal.timeout(180000)); } }).catch(() => { console.error("[alexa] préchargement du modèle impossible"); });
      })();
    }, 30_000).unref();
  }
  const { demarrerSuiviBoucle } = await import("./server/ops/boucle-evenements");
  demarrerSuiviBoucle();
}
