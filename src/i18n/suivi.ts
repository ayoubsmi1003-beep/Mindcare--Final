const raisons: Record<string, string> = {
  mood_drop: "Humeur en baisse par rapport à ses semaines précédentes",
  difficult_days: "Plusieurs journées difficiles",
  sleep_drop: "Sommeil plus court que d’habitude",
  missed_doses: "Prises oubliées",
  effects: "Effet signalé",
  silence: "Plus de point du jour depuis une semaine",
  unread: "Partages non lus",
  improving: "Mieux que ses semaines précédentes",
};
const courtes: Record<string, string> = { mood_drop: "Humeur ↓", difficult_days: "Jours difficiles", sleep_drop: "Sommeil ↓", missed_doses: "Oublis", effects: "Effet", silence: "Silence", unread: "Non lu", improving: "Mieux ↑" };

/** Écran « Suivi entre les séances » (Aftercare V2). Français seul, comme toute l'app praticienne. */
export const suivi = {
  titre: "Suivi entre les séances",
  sousTitre: "Qui a besoin de moi — chaque patient comparé à lui-même",
  periode: (n: number) => `${n} jours`,
  periodes: "Période observée",
  chargement: "Lecture des signaux partagés…",
  erreur: "Le suivi est indisponible pour le moment.",
  reessayer: "Réessayer",
  vide: {
    titre: "Aucun patient lié pour l’instant",
    texte: "Quand un patient relie son application Sanad au cabinet, ses points du jour et ses prises partagés apparaissent ici, classés par changement par rapport à ses propres semaines.",
    action: "Ouvrir les patients",
  },
  tuiles: { lies: "Patients liés", points: "Points du jour reçus", prises: "Prises notées", nonLus: "Partages non lus", manquees: (n: number) => `${n} oubliée${n > 1 ? "s" : ""}` },
  radar: { titre: "Radar · qui a besoin de moi", colonnes: { patient: "Patient", pourquoi: "Pourquoi", tendance: "14 jours", humeur: "Humeur", sommeil: "Sommeil" }, rien: "Rien de notable — dans ses habitudes", ouvrir: "Voir le détail" },
  raisons,
  courtes,
  graphe: {
    titre: "Humeur et sommeil, avec les changements de traitement",
    niveaux: ["Difficile", "Mitigé", "Serein"] as const,
    pasDePoint: "Pas de point ce jour",
    sommeil: (h: number) => `Sommeil ${h.toLocaleString("fr-DZ")} h`,
    prises: (a: number, b: number) => `${a}/${b} prises`,
    legendeHumeur: "Humeur (moyenne 7 j)", legendeSommeil: "Sommeil (moyenne 7 j)", legendeTraitement: "Changement publié",
    changement: (nom: string, dose: string) => `${nom} ${dose}`.trim(),
  },
  detail: {
    titre: "Ce que montrent ses propres données",
    aide: "Lecture seule. Rien n’est versé au dossier officiel sans votre geste.",
    question: "Le changement a-t-il aidé ?",
    avant: "14 j avant", apres: "depuis",
    effets: "Effets signalés", aucunEffet: "Aucun effet signalé sur la période.",
    dossier: "Ouvrir son espace Aftercare", mission: "Prescrire une mission",
    choisir: "Choisissez un patient dans le radar.",
  },
  grille: { titre: "Régularité des prises · 13 semaines", rien: "rien de noté" },
  heures: (iso: string) => new Intl.DateTimeFormat("fr-DZ", { timeZone: "Africa/Algiers", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)),
} as const;
