export const alexaV2Copy = {
  whichPatient: "De quel patient parlez-vous ?",
  nameNotHeard: "Je n’ai pas bien saisi le nom. Pouvez-vous le redire ?",
  noSuchPatient: "Je ne trouve aucun patient à ce nom.",
  didYouMean: (names: readonly string[]) => `Voulez-vous dire ${names.join(" ou ")} ?`,
  pageOrFocus: "Parlez-vous du patient affiché ou de celui dont nous parlions ?",
  noList: "Je n’ai pas de liste en cours. Quels patients voulez-vous ?",
  noSuchRank: (size: number) => `La liste ne compte que ${size} patient${size > 1 ? "s" : ""}.`,
  whichPeriod: "Pour quelle période ?",
  unavailable: "Je ne peux pas lire cela pour le moment.",
  noMatch: "Aucun patient ne correspond.",
  emptyRecord: "Rien n’est encore enregistré dans ce dossier.",
} as const;
