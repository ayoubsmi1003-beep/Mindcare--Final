/** Next appelle `register` une fois au démarrage du serveur. */
export async function register(): Promise<void> {
  if (process.env["NEXT_RUNTIME"] !== "nodejs") return;
  const { demarrerSuiviBoucle } = await import("./server/ops/boucle-evenements");
  demarrerSuiviBoucle();
}
