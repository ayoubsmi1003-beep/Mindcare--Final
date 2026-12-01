/**
 * Example questions the v2 router learns from (scripts: tests/unit/alexa-v2-router-train.test.ts).
 * Written for this file; they must never come from a campaign (tests/unit/alexa-no-benchmark-sentences).
 * Marks: {de} = « de <patient> », {p} = « <patient> », {lui} = « il/elle ». Each is also tried empty or as a pronoun.
 * After any change, retrain: MINDCARE_TRAIN_ROUTER=1 pnpm vitest run alexa-v2-router-train
 */
const baseExamples = {
  patient_summary: [
    "résume le dossier {de}", "fais-moi le point sur {p}", "où on en est avec {p}", "parle-moi {de}", "donne-moi un aperçu du cas {de}",
    "qu'est-ce qu'on sait sur {p}", "synthèse du suivi {de}", "rappelle-moi le contexte {de}", "c'est quoi son histoire", "un résumé clinique {de}",
    "je veux revoir le cas {de} avant de le recevoir", "brief rapide sur {p}", "comment ça se passe pour {p}", "que dois-je savoir avant de voir {p}",
    "présente-moi {p}", "récapitule la situation {de}",
  ],
  patient_treatments: [
    "quel est le traitement {de}", "qu'est-ce que {lui} prend en ce moment", "ses médicaments actuels", "la posologie {de}", "{p} est sous quoi",
    "quelle dose prend {p}", "liste des médicaments {de}", "qu'est-ce que je lui ai prescrit", "quels sont ses traitements en cours", "{lui} prend toujours ses cachets lesquels",
    "rappelle-moi ce qu'{lui} avale chaque jour", "traitement médicamenteux {de}", "à quelle dose est-{lui}", "quels psychotropes prend {p}", "son ordonnance habituelle contient quoi",
  ],
  patient_medtimeline: [
    "historique des traitements {de}", "comment son traitement a évolué", "quels médicaments {lui} a déjà essayés", "chronologie des prescriptions {de}",
    "quand est-ce qu'on a changé sa dose", "les anciens traitements {de}", "depuis quand {lui} prend ce médicament", "les changements de molécule chez {p}",
    "qu'est-ce qu'on a arrêté chez {p}", "parcours médicamenteux {de}",
  ],
  patient_diagnoses: [
    "quel est le diagnostic {de}", "{lui} souffre de quoi", "qu'est-ce qu'{lui} a comme trouble", "les diagnostics posés pour {p}", "de quelle maladie est atteint {p}",
    "pour quoi est-{lui} suivi", "diagnostic principal {de}", "quels troubles avons-nous notés chez {p}", "c'est quoi sa pathologie", "{p} est suivi pour quel problème",
    "rappelle son diagnostic", "comorbidités {de}", "qu'est-ce qu'on a retenu comme diagnostic",
  ],
  patient_history: [
    "les dernières consultations {de}", "qu'est-ce qui s'est dit la dernière fois", "la dernière séance {de}", "quand est-{lui} venu pour la dernière fois",
    "historique des visites {de}", "notes des précédentes séances {de}", "que s'est-il passé au dernier entretien", "ses trois dernières visites",
    "combien de fois {lui} est venu et ce qu'on a dit", "relis-moi le compte rendu de la dernière fois", "comment {lui} allait à la dernière consultation",
    "les antécédents de suivi {de}", "ce que j'ai écrit la dernière fois sur {p}", "résume les deux dernières séances {de}",
  ],
  patient_current: [
    "la consultation en cours", "qu'est-ce qu'on a noté aujourd'hui pour ce patient", "la séance actuelle {de}", "les notes de la consultation ouverte",
    "où en est la séance d'aujourd'hui", "ce que j'ai déjà écrit maintenant", "contenu de la consultation ouverte", "la visite en train de se faire",
  ],
  patient_profile: [
    "quel est son numéro de téléphone", "l'adresse {de}", "quel âge a {p}", "quand est né {p}", "la date de naissance {de}", "comment contacter {p}",
    "ses coordonnées", "informations administratives {de}", "la carte d'identité {de}", "{lui} habite où", "profession {de}", "est-{lui} marié",
    "le groupe sanguin et les infos personnelles {de}", "fiche d'identité {de}", "je dois appeler {p}, donne-moi le numéro",
  ],
  patient_scales: [
    "ses scores aux échelles", "le dernier score de Hamilton {de}", "résultats des questionnaires {de}", "comment évolue son PHQ-9", "les échelles passées par {p}",
    "score de dépression {de}", "test d'anxiété {de} ça donne quoi", "évaluation psychométrique {de}", "{lui} a combien au dernier test",
  ],
  patient_allergies: [
    "est-ce qu'{lui} a des allergies", "les allergies {de}", "à quoi est allergique {p}", "{lui} supporte mal quel médicament par allergie",
    "contre-indications par allergie {de}", "allergies connues {de}", "y a-t-il une allergie chez {p}",
  ],
  patient_adverse: [
    "les effets secondaires signalés par {p}", "effets indésirables {de}", "{lui} a eu des problèmes avec ses médicaments", "quels effets {lui} a ressentis sous traitement",
    "tolérance du traitement {de}", "événements indésirables notés pour {p}", "{lui} s'est plaint de quoi avec ce médicament",
  ],
  patient_adherence: [
    "est-ce qu'{lui} prend bien son traitement", "l'observance {de}", "{lui} oublie ses médicaments", "suivi de la prise du traitement {de}",
    "{p} est-il régulier avec ses comprimés", "adhésion thérapeutique {de}", "{lui} respecte la prescription",
  ],
  patient_measurements: [
    "son poids", "les mesures {de}", "la tension {de}", "évolution du poids de {p}", "dernier bilan biologique {de}", "ses constantes",
    "la glycémie de {p}", "taille poids et IMC {de}", "les dosages sanguins {de}",
  ],
  appointments: [
    "qui est prévu aujourd'hui", "mes rendez-vous de demain", "le programme de la journée", "qui vient cet après-midi", "est-ce que j'ai du monde jeudi",
    "quand revient {p}", "le prochain rendez-vous {de}", "qui est le prochain patient", "combien de rendez-vous cette semaine", "l'agenda de lundi prochain",
    "qui a annulé aujourd'hui", "les patients qui ne sont pas venus hier", "les rendez-vous manqués ce mois", "qui attend d'être confirmé",
    "à quelle heure vient {p}", "y a-t-il un créneau pris vendredi matin", "ma journée de demain ça donne quoi", "planning de la semaine prochaine",
    "qui je reçois ce matin", "les absents de la semaine passée", "combien de patients j'attends demain", "est-ce que {p} a un rendez-vous",
  ],
  consultations: [
    "combien de consultations ce mois", "les séances de la semaine dernière", "les consultations non signées", "quelles séances sont encore ouvertes",
    "nombre de consultations depuis janvier", "les entretiens terminés hier", "mes consultations d'aujourd'hui", "j'ai fait combien de séances en mars",
    "les comptes rendus à signer", "séances non clôturées", "les consultations de ce patient cette année", "qui a été consulté lundi",
    "total des visites réalisées l'an dernier", "les séances sans signature",
  ],
  documents: [
    "les ordonnances {de}", "les certificats délivrés cette semaine", "combien d'ordonnances ce mois", "les documents {de}", "quels certificats ai-je signés hier",
    "les brouillons de documents", "retrouve le certificat médical {de}", "liste des attestations émises", "les justificatifs de présence faits aujourd'hui",
    "est-ce qu'on lui a déjà fait un certificat", "documents annulés ce mois", "quelles ordonnances ont été rédigées", "ses courriers et certificats",
  ],
  patients: [
    "combien de patients avons-nous", "liste des femmes de plus de quarante ans", "les patients sans numéro de téléphone", "qui n'a pas de carte d'identité",
    "les enfants suivis au cabinet", "quels patients nous doivent de l'argent", "les patients pas venus depuis six mois", "les dossiers jamais consultés",
    "montre-moi tous les hommes", "nombre de patients archivés", "les nouveaux patients de ce mois", "parmi eux lesquels ont moins de trente ans",
    "cherche les patients qui s'appellent Benali", "les fiches incomplètes", "quels patients n'ont pas de date de naissance", "effectif total de la patientèle",
    "les patients vus la semaine dernière", "ceux qui ont des impayés les plus gros d'abord", "combien d'hommes et de femmes", "les malades de plus de soixante ans",
    "qui parmi mes patients n'est jamais revenu",
  ],
  finance: [
    "combien on a encaissé ce mois", "les recettes de la semaine", "le chiffre d'affaires de l'année", "quel est le bilan financier", "les dépenses du cabinet",
    "combien coûtent les charges", "le loyer et les frais ce mois", "est-ce qu'on a gagné plus que le mois dernier", "résultat net du mois", "évolution des revenus",
    "répartition des recettes", "la caisse d'aujourd'hui", "combien j'ai gagné hier", "la situation financière", "comparaison des encaissements avec février",
    "combien reste à encaisser au total",
  ],
  payments: [
    "les paiements en attente", "qui n'a pas encore réglé sa consultation", "liste des règlements du jour", "les paiements encaissés cette semaine",
    "est-ce que {p} a payé", "les consultations sans tarif", "les reçus annulés", "montre les derniers versements", "combien {p} a réglé",
    "les factures non payées", "les honoraires en suspens", "ses paiements",
  ],
  app_statistics: [
    "les statistiques du cabinet", "montre-moi les chiffres d'activité", "analyse de l'activité ce mois", "tableau des indicateurs",
    "comment va l'activité par rapport au mois passé", "des stats sur la fréquentation", "taux d'absence aux rendez-vous", "rapport d'activité mensuel",
  ],
  app_reception: [
    "qui est dans la salle d'attente", "la file d'attente à l'accueil", "qui est arrivé", "que fait l'accueil en ce moment", "des demandes à la réception",
    "est-ce que quelqu'un attend", "combien de personnes patientent", "les arrivées signalées par la secrétaire",
  ],
  app_notifications: [
    "est-ce que j'ai des notifications", "les alertes non lues", "quoi de neuf à signaler", "y a-t-il des avertissements", "montre les notifications", "des rappels en attente pour moi",
  ],
  app_messages: [
    "les messages internes", "est-ce que la secrétaire m'a écrit", "lis les messages de l'accueil", "j'ai des messages", "qu'est-ce qu'on m'a envoyé au cabinet", "ma messagerie interne",
  ],
  app_medication: [
    "cherche olanzapine dans le catalogue des médicaments", "quelles présentations de sertraline existent", "ce médicament existe en quel dosage",
    "catalogue des médicaments pour rispéridone", "formes disponibles de ce produit en pharmacie", "nom commercial de la quétiapine dans notre liste",
    "quels patients ont un traitement à surveiller", "charge de suivi des traitements au cabinet",
  ],
  app_aftercare: [
    "qui dois-je relancer après la consultation", "les patients à risque à suivre entre les séances", "le radar du suivi à domicile",
    "qui n'a pas donné de nouvelles depuis sa visite", "suivi post consultation à surveiller", "alertes du suivi entre deux rendez-vous",
  ],
  app_cabinet: [
    "les informations du cabinet", "quelle est l'adresse du cabinet", "mes informations de praticien", "l'état du système", "est-ce que la sauvegarde est à jour",
    "les paramètres actuels de l'application", "quelle version du logiciel", "tout fonctionne bien sur le serveur",
  ],
  book: [
    "que disent les livres sur le sevrage des benzodiazépines", "d'après la littérature comment surveiller la clozapine", "quels sont les effets indésirables du lithium",
    "posologie recommandée de la sertraline chez l'adulte", "critères diagnostiques de l'épisode dépressif majeur", "conduite à tenir devant un syndrome malin des neuroleptiques",
    "interactions entre fluoxétine et tramadol", "traitement de première intention du trouble panique", "cherche dans les ouvrages la définition de la catatonie",
    "quelle est la demi-vie du diazépam", "peut-on donner du valproate pendant la grossesse", "surveillance biologique sous lithium", "comment traiter l'insomnie chez le sujet âgé",
    "que recommande le Maudsley pour la schizophrénie résistante", "signes d'intoxication au lithium", "différence entre trouble bipolaire de type un et deux",
    "quels antidépresseurs allongent le QT", "comment passer d'un antipsychotique à un autre",
  ],
  action: [
    "prends un rendez-vous pour {p} demain à dix heures", "retire le rendez-vous {de} de l'agenda", "décale son rendez-vous à jeudi", "note que {p} est arrivé",
    "enregistre le paiement de {p}", "mets le tarif de la consultation à trois mille", "clôture la consultation", "prépare une ordonnance pour {p}",
    "fais un certificat médical {de}", "arrête son traitement", "augmente la dose {de}", "suspends l'olanzapine", "ajoute une charge de loyer",
    "envoie un message à la secrétaire", "imprime le dernier certificat", "ajoute un rendez-vous vendredi", "reporte la séance de demain",
    "marque la consultation comme payée", "rédige un justificatif de présence",
  ],
  navigate: [
    "ouvre l'agenda", "va sur la page des patients", "affiche les documents", "emmène-moi aux finances", "retour à l'accueil", "ouvre le dossier {de}",
    "montre-moi le tableau de bord", "ouvre les paramètres", "va dans la comptabilité", "bascule sur le planning", "ouvre sa fiche", "page de l'assistant",
  ],
  general: [
    "bonjour", "merci beaucoup", "comment vas-tu", "qui es-tu", "qu'est-ce que tu sais faire", "au revoir", "bonne journée", "quelle heure est-il",
    "raconte-moi une blague", "quelle est la capitale du Japon", "tu peux m'aider", "c'est gentil", "salut Alexa",
  ],
  unclear: ["euh", "hmm", "alors voilà", "attends un instant", "je réfléchis", "heu bon", "zut", "pfff", "ah oui", "enfin bref", "pardon ?", "tiens donc", "bof", "ça alors", "mmm"],
} as const;
export type RouteLabel = keyof typeof baseExamples;

/** A second batch with other words: slang, short dictated forms, synonyms, missing verbs. */
const moreExamples: Record<RouteLabel, readonly string[]> = {
  patient_summary: ["l'essentiel sur {p}", "{p} globalement", "ce qu'il faut retenir {de}", "tour d'horizon du patient", "je reçois {p} dans deux minutes, rafraîchis-moi la mémoire", "situation actuelle {de}", "état général du suivi {de}", "que devient {p}", "le cas {de} en deux mots", "donne-moi tout sur {p}", "elle en est où", "vue d'ensemble {de}"],
  patient_treatments: ["cachets {de}", "que prend {p} le matin et le soir", "ses molécules en cours", "prescription actuelle {de}", "il est traité avec quoi", "les médicaments que je lui ai donnés", "dose journalière {de}", "{p} sous antidépresseur lequel", "il prend des gélules ou des comprimés", "le traitement de fond {de}", "quelle est la prise en charge médicamenteuse {de}", "elle est sous quoi comme traitement"],
  patient_medtimeline: ["les médicaments qu'on a essayés avant {de}", "les switchs de traitement {de}", "ce qu'on lui a donné au fil du temps", "frise des traitements {de}", "l'évolution des posologies {de}", "avant ce médicament il prenait quoi", "quelle molécule a précédé celle-ci", "tous les traitements passés {de}"],
  patient_diagnoses: ["motif du suivi {de}", "quelle maladie a {p}", "pathologie {de}", "le trouble principal {de}", "de quoi souffre-t-il", "étiquette diagnostique {de}", "ce qu'on a diagnostiqué chez {p}", "il est suivi pour dépression ou autre chose", "qu'est-ce qu'il a exactement", "noms des troubles notés {de}", "elle a quelle maladie"],
  patient_history: ["comment s'est passée sa dernière visite", "le compte rendu de la séance précédente {de}", "dernières notes écrites {de}", "tout ce qu'on s'est dit lors des visites passées", "les entretiens précédents {de}", "combien de séances {lui} a faites", "la dernière fois qu'on l'a vu", "retour sur la séance d'avant", "relis mes notes sur {p}", "son passé de consultations", "il est venu quand pour la dernière fois"],
  patient_current: ["la séance ouverte maintenant", "les notes en cours", "consultation du moment {de}", "ce qui est écrit dans la visite actuelle", "montre la note de l'entretien en cours", "où j'en suis dans le compte rendu d'aujourd'hui"],
  patient_profile: ["téléphone {de}", "l'âge {de}", "contact {de}", "où habite {p}", "son numéro", "sa date de naissance", "joindre {p}", "adresse et téléphone {de}", "carte d'identité renseignée {de}", "sa situation familiale", "quelle est sa profession", "né quand", "il a combien d'années", "coordonnées de la patiente"],
  patient_scales: ["résultat des tests passés {de}", "ses scores", "comment a évolué son score d'anxiété", "dernières échelles remplies {de}", "note au questionnaire de {p}", "il a combien à l'échelle de dépression", "évolution des évaluations {de}", "les cotations {de}"],
  patient_allergies: ["allergie {de}", "il est allergique à quelque chose", "intolérances connues {de}", "les allergènes {de}", "y a-t-il une contre-indication allergique {de}", "elle supporte pas quoi"],
  patient_adverse: ["effets secondaires {de}", "il a mal supporté quoi", "réactions au traitement {de}", "gênes causées par ses médicaments", "a-t-elle eu des effets indésirables", "ce qui l'a gêné avec le traitement", "toxicité ou mauvaise tolérance {de}"],
  patient_adherence: ["prend-il bien ses médicaments", "régularité de la prise {de}", "il suit son traitement correctement", "oublis de comprimés {de}", "observance thérapeutique", "elle arrête ses cachets sans prévenir", "est-ce qu'{lui} respecte sa prescription"],
  patient_measurements: ["poids {de}", "tension artérielle {de}", "les valeurs mesurées {de}", "bilan sanguin {de}", "son IMC", "a-t-{lui} pris du poids", "analyses biologiques {de}", "résultats de la prise de sang"],
  appointments: ["agenda d'aujourd'hui", "qui passe demain", "qui est au programme cet après-midi", "prochain rendez-vous", "est-ce que je suis libre jeudi", "créneaux occupés mardi", "mes patients de lundi", "les annulations de la semaine", "rendez-vous non honorés", "combien de personnes viennent aujourd'hui", "à quelle heure est mon premier patient", "à qui le tour", "combien de rdv demain", "agenda de la semaine passée", "qui a séché hier", "le planning de ce matin", "qui reste à voir aujourd'hui", "qui n'est pas venu à son rendez-vous"],
  consultations: ["nombre de séances en novembre", "consultations faites hier", "mes entretiens d'aujourd'hui", "séances à terminer", "visites réalisées depuis le début de l'année", "les comptes rendus pas encore signés", "consultations ouvertes pas fermées", "combien de patients vus ce mois", "total des séances de la semaine passée", "séances en attente de signature", "j'ai vu combien de monde en octobre", "activité en consultations de lundi"],
  documents: ["ordonnances rédigées aujourd'hui", "certificats faits ce mois", "les papiers {de}", "attestations délivrées", "quels documents a reçu {p}", "nombre de certificats médicaux cette année", "justificatifs délivrés hier", "les prescriptions du mois", "mes brouillons en attente", "les écrits officiels {de}", "ordonnances annulées", "dernier document émis {de}"],
  patients: ["combien de patients", "la patientèle en nombre", "tous les messieurs", "toutes les femmes", "les patientes de moins de trente ans", "ceux qui doivent de l'argent", "patients sans téléphone", "les dossiers sans carte d'identité", "liste des enfants", "patients archivés", "nouveaux dossiers du mois", "lesquels de ces patients n'ont pas de numéro", "dossiers sans date de naissance", "gens pas revenus depuis un an", "les plus gros impayés", "les patients de plus de cinquante ans", "nombre de dossiers actifs", "qui n'a jamais consulté", "montre les patients dont la fiche est incomplète", "les femmes seulement"],
  finance: ["recettes du mois", "chiffre d'affaires", "combien j'ai encaissé cette semaine", "le gain de la semaine", "ce qu'on a gagné en novembre", "dépenses du mois", "les frais du cabinet", "le loyer", "quels sont mes revenus", "situation de la caisse", "bénéfice du mois", "est-ce que ça rapporte plus que le mois passé", "entrées d'argent hier", "combien de sous sont rentrés", "les charges fixes", "où va l'argent du cabinet", "comparatif des recettes", "ma comptabilité du mois"],
  payments: ["paiements du jour", "qui doit encore payer sa séance", "règlements en attente", "versements reçus", "séances impayées", "a-t-{lui} réglé sa dernière consultation", "consultations sans prix", "les paiements non encaissés", "reçus du jour", "ses honoraires restent dus", "les règlements annulés", "montant encaissé aujourd'hui par patient"],
  app_statistics: ["stats du cabinet", "indicateurs d'activité", "les chiffres du mois en général", "évolution de l'activité", "analyse statistique", "tableau de bord des chiffres", "performances du cabinet", "taux de présence des patients"],
  app_reception: ["qui est arrivé à l'accueil", "salle d'attente", "les gens qui attendent", "file d'attente", "qui patiente dehors", "activité de la secrétaire en ce moment", "les demandes de rendez-vous reçues à l'accueil", "combien attendent"],
  app_notifications: ["mes notifications", "alertes", "qu'est-ce qui m'attend dans les notifications", "rien d'urgent à signaler", "les rappels", "y a-t-il du nouveau", "avertissements en cours"],
  app_messages: ["messagerie interne", "messages reçus", "ai-je un message de l'accueil", "mes courriers internes", "qu'est-ce que la secrétaire m'a écrit", "lis mes messages", "des messages non lus"],
  app_medication: ["catalogue de médicaments", "cherche ce médicament dans la liste", "dosages disponibles de la sertraline", "formes galéniques de la quétiapine", "existe-t-il de la lamotrigine en gélule", "trouve la molécule dans notre base", "suivi des traitements du cabinet", "médicaments à surveiller chez les patients"],
  app_aftercare: ["suivi après consultation", "les patients à rappeler", "qui a besoin d'une relance", "radar de suivi", "patients à surveiller entre deux séances", "alertes de suivi à domicile", "ceux dont on n'a pas de nouvelles après la séance", "les points d'attention du suivi"],
  app_cabinet: ["infos du cabinet", "état du serveur", "version de l'application", "la sauvegarde est-elle faite", "configuration du système", "mes informations de médecin", "est-ce que le logiciel marche bien", "adresse du cabinet"],
  book: ["selon la littérature", "dans les livres que dit-on de la clozapine", "recommandations sur le traitement du trouble bipolaire", "quel est le mécanisme d'action du lithium", "que dit le manuel sur la catatonie", "conduite à tenir face à une crise suicidaire", "durée du traitement antidépresseur après un épisode", "comment arrêter progressivement un benzodiazépine", "effets du valproate chez la femme enceinte", "surveillance d'un traitement par clozapine", "signes du syndrome sérotoninergique", "quelle est la dose maximale de quétiapine", "contre-indications de la fluoxétine", "définition du trouble de la personnalité borderline", "comment traiter l'agitation aiguë", "que sait-on sur la kétamine dans la dépression résistante", "cherche dans les ouvrages", "dans quel livre parle-t-on de l'ECT"],
  action: ["fixe un rendez-vous pour {p}", "supprime le rendez-vous de demain", "change l'heure de son rendez-vous", "{p} vient d'arriver", "note le paiement", "ferme la consultation", "crée une ordonnance {de}", "fais un certificat", "mets fin à son traitement", "ajoute le loyer dans les charges", "préviens la secrétaire par message", "décale le rendez-vous à la semaine prochaine", "imprime l'ordonnance", "annule la séance de jeudi", "baisse la dose {de}", "remets-le sous le même traitement", "inscris un nouveau rendez-vous lundi à neuf heures"],
  navigate: ["va à l'agenda", "ouvre la liste des patients", "aller aux documents", "page finances", "retourne à l'accueil", "ouvre la fiche de {p}", "montre le dossier {de}", "affiche le planning", "écran des paramètres", "ouvre la comptabilité", "accueil", "ouvre l'assistant"],
  general: ["bonsoir", "ça va", "merci", "je te remercie", "à demain", "tu es là", "t'es qui toi", "bravo", "c'est parfait", "quel jour sommes-nous", "peux-tu me parler un peu", "combien font sept fois huit", "explique-moi ce qu'est une API"],
  unclear: ["hein", "euh je voulais demander quelque chose", "ben voilà", "tu vois ce que je veux dire", "ça dépend", "mouais", "alors alors", "je cherche un truc", "heu", "ok ok", "voyons voir", "comment dire"],
};
export const routeExamples: Record<RouteLabel, readonly string[]> = Object.fromEntries(
  (Object.keys(baseExamples) as RouteLabel[]).map((label) => [label, [...baseExamples[label], ...moreExamples[label]]]),
) as unknown as Record<RouteLabel, readonly string[]>;
