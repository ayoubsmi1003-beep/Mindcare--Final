// « Docteur » set: the questions the owner cares about (2026-12-04): admin and patient questions, patient and consultation
// screens, garbled names confirmed by « oui », groups of patients, books never named. No actions, documents or unpaid
// sessions. Graded by a person reading each answer beside the SQL truth the runner records. Synthetic data only.
//   node tests/eval/alexa-v2-docteur/fabriquer.mjs   → questions.json
import { readFileSync, writeFileSync } from "node:fs";

const CAB = "'00000000-0000-0000-0000-000000000001'";
const P = {
  S: { id: "7d873ba2-f3a5-41de-9fbc-2c0e5a7f6682", c: "0a3c14a6-abcd-4382-8098-f2f629d0a6d1" },
  K: { id: "b970bec1-0cef-4a00-a477-54b1eac3708d", c: "b5fbbd97-2107-4731-a0cf-4da5fe0e0e7c" },
  A: { id: "777fb639-13ab-4afc-8946-92a13c432113", c: "426750d7-4eb5-45e7-a57e-c0e26179e875" },
  O: { id: "6b5349f8-3468-482c-8a61-5061fbdc539e", c: "81dbb496-ec10-41bd-89b4-3d4231a34abe" },
  T: { id: "06a7c8a7-1ea3-4808-9708-d65e2e0cdb59", c: "37231a0c-4821-45bf-a8a0-78343877c1cb" },
  B: { id: "c06a6e2c-1881-4e26-8832-995d12b4c3a7", c: "f18cc6f0-72fa-48f9-a0d4-4d7df0b260b1" },
  M: { id: "721db8ba-778f-47ba-9582-383a3d8625a5" },
  Z: { id: "f231e9d6-95e9-4e17-9ef5-083d03d7094b" },
};
const global = { page: "jarvis", patientId: null };
const dossier = (k) => ({ page: "patient", patientId: P[k].id });
const consult = (k) => ({ page: "consultation", patientId: P[k].id, consultationId: P[k].c });

const patients = (where) => `select count(*) over () total, p.first_name, p.last_name from app.patients p where p.cabinet_id=${CAB} and ${where} order by p.last_name, p.first_name`;
const of = (k, sql) => sql.replaceAll("$P", `'${P[k].id}'`);
const TRT = "select m.inn, m.brand_name, t.dose, t.dose_unit, t.frequency, t.status, t.start_date from app.patient_treatments t join app.medications m on m.id=t.medication_id where t.patient_id=$P order by t.status, t.start_date";
const DX = "select code, label, resolved_at from app.diagnoses where patient_id=$P";
const ALG = "select substance, reaction, severity from app.patient_allergy_events where patient_id=$P";
const LAST = "select (c.started_at at time zone 'Africa/Algiers')::date d, n.subjective, n.assessment, n.plan from app.consultations c left join app.clinical_notes n on n.consultation_id=c.id where c.patient_id=$P order by c.started_at desc limit 1";
const NB = "select count(*) n, max(started_at at time zone 'Africa/Algiers')::date derniere from app.consultations where patient_id=$P";
const NEXT = "select (starts_at at time zone 'Africa/Algiers') quand, status from app.appointments where patient_id=$P and starts_at>:as_of and status in ('requested','confirmed') order by starts_at limit 1";
const ID = "select first_name, last_name, phone, address, marital_status, sex, birth_date, date_part('year', age(birth_date)) age from app.patients where id=$P";
const POIDS = "select kind, value, unit, measured_at::date from app.patient_measurements where patient_id=$P order by measured_at desc limit 2";
const JOUR = (decal) => `select (a.starts_at at time zone 'Africa/Algiers')::time h, a.status, p.first_name, p.last_name from app.appointments a left join app.patients p on p.id=a.patient_id where a.cabinet_id=${CAB} and (a.starts_at at time zone 'Africa/Algiers')::date = (:as_of at time zone 'Africa/Algiers')::date + ${decal} order by a.starts_at`;
const COHORTE = (dx, extra = "true") => patients(`exists(select 1 from app.diagnoses d where d.patient_id=p.id and d.resolved_at is null and d.code in (${dx})) and ${extra}`);
const SOUS = (inn) => `exists(select 1 from app.patient_treatments t join app.medications m on m.id=t.medication_id where t.patient_id=p.id and t.status='active' and lower(m.inn) like '${inn}%')`;

const tours = [];
let conv = 0;
/** One question, or a conversation when several steps are given: [say, oracle | {facts}, screen?]. */
function q(groupe, ecran, ...etapes) {
  const conversation = etapes.length > 1 ? `c${++conv}` : null;
  etapes.forEach(([say, verite, autre], i) => {
    const id = `doc-${groupe}-${String(tours.length + 1).padStart(3, "0")}`;
    const appContext = autre ?? ecran;
    tours.push({ id, categorie: groupe, family: id, domain: groupe, conversation, turn: i + 1, page: appContext.page, appContext, say,
      expect: typeof verite === "string" ? { type: "answer", oracle: verite } : { type: "book", ...verite } });
  });
}

// ── Administrative questions on the whole practice ─────────────────────────────
q("admin", global, ["Combien de patients n'ont pas de numéro de téléphone ?", patients("p.phone is null")]);
q("admin", global, ["Les patients qu'on ne peut pas appeler faute de numéro, c'est qui ?", patients("p.phone is null")]);
q("admin", global, ["conbien de pasient san telefone", patients("p.phone is null")]);
q("admin", global, ["Combien de dossiers n'ont pas de carte d'identité ?", patients("p.id_document_number is null")]);
q("admin", global, ["Montre-moi les patients sans pièce d'identité enregistrée.", patients("p.id_document_number is null")]);
q("admin", global, ["Il y a combien de femmes dans ma patientèle ?", patients("p.sex='F'")], ["Et d'hommes ?", patients("p.sex='M'")]);
q("admin", global, ["J'ai combien de patients mineurs ?", patients("p.birth_date > current_date - interval '18 years'")], ["Parmi eux, combien de filles ?", patients("p.birth_date > current_date - interval '18 years' and p.sex='F'")]);
q("admin", global, ["Les plus de soixante-dix ans, ils sont combien ?", patients("p.birth_date <= current_date - interval '71 years'")]);
q("admin", global, ["Quels dossiers n'ont pas d'adresse ?", patients("p.address is null")]);
q("admin", global, ["Qui n'a pas le sexe renseigné ?", patients("p.sex is null")]);
q("admin", global, ["J'ai combien de patients en tout ?", patients("true")]);
q("admin", global, ["Combien de mes patients sont mariés ?", patients("p.marital_status='marie'")]);
q("admin", global, ["Combien de personnes ont une allergie connue ?", patients("exists(select 1 from app.patient_allergy_events a where a.patient_id=p.id)")]);
q("admin", global, ["Il me manque un contact d'urgence chez qui ?", patients("p.emergency_contact is null")]);
q("admin", global, ["Qui s'appelle Daoud ?", patients("lower(p.last_name)='daoud'")], ["Parmi eux, lequel est le plus jeune ?", patients("lower(p.last_name)='daoud' order by p.birth_date desc limit 1 --")]);

// ── Agenda and activity ───────────────────────────────────────────────────────
q("agenda", global, ["Qui vient aujourd'hui ?", JOUR(0)]);
q("agenda", global, ["C'est quoi mon programme de demain ?", JOUR(1)], ["Lesquels ne sont pas encore confirmés ?", JOUR(1)]);
q("agenda", global, ["Combien de rendez-vous la semaine prochaine ?", `select count(*) n from app.appointments where cabinet_id=${CAB} and starts_at >= date_trunc('week', :as_of + interval '1 day') + interval '6 days' and starts_at < date_trunc('week', :as_of + interval '1 day') + interval '13 days'`]);
q("agenda", global, ["Qui ne s'est pas présenté cette semaine ?", `select p.first_name, p.last_name, a.starts_at from app.appointments a join app.patients p on p.id=a.patient_id where a.cabinet_id=${CAB} and a.status='no_show' and a.starts_at > :as_of - interval '7 days'`]);
q("agenda", global, ["Combien de consultations ai-je faites ce mois-ci ?", `select count(*) n from app.consultations where cabinet_id=${CAB} and started_at >= date_trunc('month', :as_of)`], ["Et le mois dernier ?", `select count(*) n from app.consultations where cabinet_id=${CAB} and started_at >= date_trunc('month', :as_of) - interval '1 month' and started_at < date_trunc('month', :as_of)`]);
q("agenda", global, ["Qui ai-je vu en consultation hier ?", `select p.first_name, p.last_name from app.consultations c join app.patients p on p.id=c.patient_id where c.cabinet_id=${CAB} and (c.started_at at time zone 'Africa/Algiers')::date = (:as_of at time zone 'Africa/Algiers')::date - 1`]);
q("agenda", global, ["Le premier rendez-vous de demain, c'est à quelle heure ?", JOUR(1)]);

// ── On a consultation or patient screen: no name is said ──────────────────────
q("ecran", consult("S"), ["Résume-moi sa dernière consultation.", of("S", LAST)], ["Qu'est-ce qu'il prend comme traitement ?", of("S", TRT)], ["Il a des allergies ?", of("S", ALG)], ["Et son diagnostic, c'est quoi ?", of("S", DX)]);
q("ecran", consult("S"), ["Son numéro de téléphone ?", of("S", ID)]);
q("ecran", consult("S"), ["Quand est son prochain rendez-vous ?", of("S", NEXT)]);
q("ecran", consult("S"), ["Combien de fois il est venu me voir ?", of("S", NB)]);
q("ecran", consult("A"), ["Fais-moi le point sur lui avant que je commence.", of("A", LAST)], ["Il est sous quoi en ce moment ?", of("A", TRT)], ["Depuis quand ?", of("A", TRT)], ["Quelle dose exactement ?", of("A", TRT)]);
q("ecran", dossier("K"), ["Qu'est-ce que j'avais prévu la dernière fois ?", of("K", LAST)]);
q("ecran", dossier("K"), ["Sa dernière visite remonte à quand ?", of("K", NB)]);
q("ecran", dossier("K"), ["Elle habite où ?", of("K", ID)], ["Elle est mariée ?", of("K", ID)], ["Quel âge a-t-elle ?", of("K", ID)]);
q("ecran", dossier("K"), ["Résumé de la dernière consultation.", of("K", LAST)]);
q("ecran", consult("T"), ["Son poids, il a été noté ?", of("T", POIDS)]);
q("ecran", consult("T"), ["resumé son dernier consultation", of("T", LAST)]);
q("ecran", consult("T"), ["Et Karima Khelifi, elle prend quoi ?", of("K", TRT)], ["Revenons à ma patiente : son diagnostic ?", of("T", DX)]);
q("ecran", consult("O"), ["Le traitement du patient, rappelle-le-moi.", of("O", TRT)]);
q("ecran", consult("O"), ["Il a une prise de rendez-vous à venir ?", of("O", NEXT)]);
q("ecran", consult("O"), ["Qu'est-ce que j'ai écrit dans l'évaluation la dernière fois ?", of("O", LAST)]);

// ── A patient named from anywhere, sometimes badly heard ──────────────────────
q("nom", global, ["Quel est le diagnostic de Belkacem Ouarous ?", of("O", DX)], ["Et il est sous traitement ?", of("O", TRT)]);
q("nom", global, ["Mme Fatma Toulait, elle a quel âge ?", of("T", ID)]);
q("nom", global, ["Le traitement de Boussad Saim ?", of("Z", TRT)]);
q("nom", global, ["Le dernier rendez-vous de Karima Khelifi, c'était quand ?", of("K", NB)]);
q("nom", global, ["Donne-moi le téléphone de Karima Khelfi.", of("K", ID)], ["Oui.", of("K", ID)]);
q("nom", global, ["Le traitement de Bilal Daoud ?", of("B", TRT)], ["Oui c'est lui.", of("B", TRT)]);
q("nom", global, ["Résume le dossier de Said Arab.", of("S", LAST)], ["Oui.", of("S", LAST)]);
q("nom", global, ["Ahmed Al Abbasi, il a des allergies ?", of("A", ALG)], ["Oui, c'est bien lui.", of("A", ALG)]);
q("nom", global, ["Combien de consultations pour Mechemache ?", of("M", NB)], ["Son diagnostic ?", of("M", DX)]);
q("nom", global, ["Belkacem Ouaros, son prochain rendez-vous ?", of("O", NEXT)], ["oui", of("O", NEXT)]);
q("nom", global, ["Je voudrais le numéro de Fatima Toulait.", of("T", ID)], ["Oui c'est elle.", of("T", ID)]);
q("nom", global, ["Parle-moi de Karima.", patients("lower(p.first_name)='karima'")]);

// ── Groups of patients ────────────────────────────────────────────────────────
q("groupe", global, ["Combien de patients bipolaires j'ai ?", COHORTE("'F31.3'")], ["Lesquels sont sans aucun traitement actif ?", COHORTE("'F31.3'", "not exists(select 1 from app.patient_treatments t where t.patient_id=p.id and t.status='active')")]);
q("groupe", global, ["Mes patients schizophrènes, ils sont combien ?", COHORTE("'F20.0'")], ["Parmi eux, qui est sous olanzapine ?", COHORTE("'F20.0'", SOUS("olanzapine"))]);
q("groupe", global, ["Quels patients prennent de la sertraline ?", patients(SOUS("sertraline"))]);
q("groupe", global, ["Les patients avec un épisode dépressif moyen sous sertraline, qui sont-ils ?", COHORTE("'F32.1'", SOUS("sertraline"))]);
q("groupe", global, ["Combien de troubles anxieux dans ma patientèle ?", COHORTE("'F41.1','F41.2'")]);
q("groupe", global, ["Des stress post-traumatiques pas revus depuis trois mois ?", COHORTE("'F43.1'", "not exists(select 1 from app.consultations c where c.patient_id=p.id and c.started_at > :as_of - interval '3 months')")]);
q("groupe", global, ["Qui est allergique à la pénicilline ?", patients("exists(select 1 from app.patient_allergy_events a where a.patient_id=p.id and a.substance ilike 'p%nicilline')")]);
q("groupe", global, ["Combien de patients sous lorazépam ?", patients(SOUS("lorazepam"))]);
q("groupe", global, ["Les insomniaques, il y en a combien ?", COHORTE("'F51.0'")]);

// ── Books, never named. facts: what a right passage must say (folded, no accents). ──
const livre = (say, ...facts) => [say, { facts }];
q("livre", global, livre("Combien de temps doivent durer les idées délirantes pour parler de trouble délirant ?", "au moins 1 mois"));
q("livre", global, livre("Tu peux me rappeler ce qui définit un trouble schizoaffectif ?", "periode ininterrompue de maladie"));
q("livre", global, livre("Le trouble psychotique bref, ça dure combien ?", "au moins un jour mais moins d'un mois"));
q("livre", global, livre("Critères du trouble de conversion", "motricite volontaire ou des fonctions sensorielles"));
q("livre", global, livre("C'est quoi exactement le pica ?", "substances non nutritives"));
q("livre", global, livre("Quels signes pour un syndrome des jambes sans repos ?", "besoin pressant de bouger les jambes"));
q("livre", global, livre("Sur quelle durée doivent s'étendre les oscillations de l'humeur pour une cyclothymie ?", "au moins 2 ans"));
q("livre", global, livre("Les critères de l'épisode maniaque, c'est quoi ?", "au moins une semaine"), livre("Et pour l'hypomanie ?", "au moins 4 jours"));
q("livre", global, livre("À partir de quand on parle de trouble panique ?", "attaques de panique recurrentes"));
q("livre", global, livre("Les critères d'un état de stress post-traumatique ?", "exposition a la mort", "plus d'un mois"));
q("livre", global, livre("Quelle posologie de lorazépam chez le sujet âgé ?", "1-2 mg/day", "elderly"));
q("livre", global, livre("La sertraline dans la dépression, on démarre à combien ?", "initial 50 mg/day"), livre("Et la dose maximale ?", "200 mg"));
q("livre", global, livre("Quel bilan avant de mettre quelqu'un sous lithium ?", "egfr", "thyroid"));
q("livre", global, livre("À quel taux de neutrophiles faut-il arrêter la clozapine ?", "neutrophil"));
q("livre", global, livre("La venlafaxine peut-elle faire monter la tension ?", "blood pressure"));
q("livre", global, livre("Les effets secondaires les plus fréquents de l'olanzapine ?", "weight gain"));
q("livre", global, livre("En combien de temps la fluoxétine commence à agir ?", "weeks"));
q("livre", global, livre("Le valproate chez une femme en âge d'avoir des enfants, que faut-il faire ?", "pregnan"));
q("livre", global, livre("Quelle posologie habituelle pour la quétiapine dans la schizophrénie ?", "mg/day"));
q("livre", global, livre("Comment surveiller un patient sous antipsychotique atypique ?", "glucose"));

// ── C270 (the questions the owner liked), pointed at today's patients ─────────
// Its role letters, resolved once by SQL on the filled copy (same rules as C270's generate-oracles).
const R = (id, nom, c) => ({ id, nom, c });
const ROLES = {
  R1: R("00507277-2cb4-4ad1-a828-8cf1a7d15e0e", "mohamed taki eddine araibia", "191b76cc-06a5-4363-aa5e-102e4ee26b93"),
  R2: R("53b4d04d-a6e4-44eb-bf8b-845046ae1b08", "sofiane ghiles tribeche", "048de019-7e7d-4f75-a492-b4d950363654"),
  R3: R("70ef970a-cef1-42b2-b7e3-52aaaf83cb6b", "yacine benyahia", "378e4f7e-7d61-421c-835f-a91039a6cb7c"),
  R4: R("342b9240-83a6-4354-9435-4a88bee9b780", "yacine boughanem", "f03a803c-0e60-4325-8baf-1e9e98244a81"),
  R5: R("0608ef71-5408-488f-820b-a54a68f29326", "mohamed lamine belaradj", "98b3d39e-9228-4173-8b9d-7c4cdaa179c2"),
  R6: R("570aeccf-96df-4aa5-a4db-3feb03b8e82f", "mohamed said ayadi", "7e08595d-277f-49e3-8df8-ac19495ffb40"),
  R7: R("1ebed9c2-9a48-4e16-a2af-0349efbb8170", "ali sebiat", "fc6c6c33-dbb7-4b6d-a442-ba12fedf075f"),
  R8: R("2e02124b-6391-44e8-882c-70168f441a0a", "mourad moulai", "e8fe42bb-712c-45ca-ab72-3aa9d08eb65f"),
  R9: R("a22cc0df-2d03-403a-b06b-8c0647c28ec4", "mohamed djaadoui", "c7b823f0-6b7c-447b-a4dd-716416fb0d91"),
  R10: R("7043cf19-be6a-4d27-be0d-d018baeb6ae9", "mohamed islam boumedjane", "10d3c659-4f00-4af3-ad29-276e203f403c"),
  T1: R("594d7f8f-d706-41d6-89f3-893c55fd8e9d", "mohamed amir guerrache", "607ef61f-d432-4479-a3ec-a0ee50dc2243"),
  T2: R("a2caa5b8-a70d-42de-b18b-430b2da17a9e", "mohamed elbachir oulekhiari", "61e80f6c-8305-4cde-8b50-af1c76d61bea"),
  T3: R("7703f355-8224-44a2-9e9d-840e706cffef", "yacine koudil", "ec2ff77c-6648-44fc-a5a0-efa11f09e10d"),
  T4: R("f3f8e494-f5e2-432e-897e-3da3c2b4b417", "mohamed hamoudi", "2494bd44-5c86-4cf8-a691-e3c718410fa5"),
  T5: R("4e709663-389a-4fd1-944c-719b93423c06", "mohamed abdellaoui", "6cc9e05b-44a1-4e46-a0fb-36e2cb15278f"),
  N1: R("f7fef3d8-a03a-45cd-8ddc-6193ec84c3b1", "mohamed bensaibi", "bad65225-bcbb-4bef-a141-c4de7e4e2689"),
  Z1: R("ad1a485e-b7a1-4a98-aa08-1791482af222", "fatma zohra absi"),
  U1: R("8b3894fe-7238-405b-9b9e-fdf029107dd7", "mourad tamazouzt", "5a1ba12d-97e3-41e8-a52d-3ff3e0f89fa6"),
  U2: R("b8998479-168a-42f2-a1b8-308e8b2cd49a", "samir hamadouche", "75681417-52d8-441e-8190-54066db79acd"),
  S1: R("594d7f8f-d706-41d6-89f3-893c55fd8e9d", "mohamed amir guerrache", "607ef61f-d432-4479-a3ec-a0ee50dc2243"),
  SA: R("5bf604cd-09db-4653-afae-a79913be866c", "mechkour abdelkader"),
  SB: R("6dce7903-d0f0-424b-8f08-ed5e3c141734", "abdelkader mechekour"),
  HA: R("81c1dfca-0fb0-4d4a-bba0-887692dbf0cf", "kouider smaili"),
  HB: R("5a0519b1-2eb5-4e8e-bb0d-7fa02bf40f49", "kouider tabarli"),
  DA: R("7b6ec3bd-dd98-43cb-a015-85ec8d7e718e", "ahmed abdelhakim larkat"),
  DB: R("2c2c6bd2-72aa-4530-9dbd-d0830d0f37e1", "ahmed abdelhakim larkat"),
};
/** Everything a record holds, as one JSON cell: enough to grade any question about that patient by eye. */
const DOSSIER = (id) => `select jsonb_build_object(
 'identite', (select to_jsonb(x) from (select first_name, last_name, sex, birth_date, date_part('year', age(birth_date)) age, phone, address, marital_status, id_document_number from app.patients where id='${id}') x),
 'diagnostics', (select jsonb_agg(code||' '||label||case when resolved_at is null then '' else ' (resolu)' end) from app.diagnoses where patient_id='${id}'),
 'traitements', (select jsonb_agg(m.inn||' '||coalesce(t.dose,'')||' '||coalesce(t.dose_unit,'')||' '||coalesce(t.frequency,'')||' '||t.status||' depuis '||t.start_date) from app.patient_treatments t join app.medications m on m.id=t.medication_id where t.patient_id='${id}'),
 'allergies', (select jsonb_agg(substance||' '||severity) from app.patient_allergy_events where patient_id='${id}'),
 'mesures', (select jsonb_agg(kind||' '||value||' '||unit) from app.patient_measurements where patient_id='${id}'),
 'echelles', (select count(*) from app.scale_administrations where patient_id='${id}'),
 'consultations', (select jsonb_build_object('total', count(*), 'en_2025', count(*) filter (where started_at >= '2025-01-01' and started_at < '2026-01-01'), 'en_2026', count(*) filter (where started_at >= '2026-01-01'), 'premiere', min(started_at)::date, 'dates', (array_agg(started_at::date order by started_at desc))[1:5]) from app.consultations where patient_id='${id}'),
 'dernieres_notes', (select jsonb_agg(x) from (select (c.started_at at time zone 'Africa/Algiers')::date d, n.subjective, n.objective, n.assessment, n.plan from app.consultations c left join app.clinical_notes n on n.consultation_id=c.id where c.patient_id='${id}' order by c.started_at desc limit 3) x),
 'premiere_note', (select jsonb_build_object('d', c.started_at::date, 'subjective', n.subjective, 'plan', n.plan) from app.consultations c join app.clinical_notes n on n.consultation_id=c.id where c.patient_id='${id}' order by c.started_at limit 1),
 'rendez_vous_a_venir', (select jsonb_agg(x) from (select (starts_at at time zone 'Africa/Algiers') quand, status from app.appointments where patient_id='${id}' and starts_at > :as_of order by starts_at limit 3) x)) dossier`;
const AGENDA = `select (a.starts_at at time zone 'Africa/Algiers')::date jour, a.status, count(*) n, min((a.starts_at at time zone 'Africa/Algiers')::time) premiere, string_agg(p.first_name||' '||p.last_name, ', ' order by a.starts_at) qui from app.appointments a left join app.patients p on p.id=a.patient_id where a.cabinet_id=${CAB} and a.starts_at between :as_of - interval '8 days' and :as_of + interval '9 days' group by 1,2 order by 1,2`;

const { cases } = JSON.parse(readFileSync(new URL("../alexa-clinical-conversational/v4/cases.json", import.meta.url), "utf8"));
const ecranDe = (page) => page.type === "global" ? global
  : page.type === "patient" ? { page: "patient", patientId: ROLES[page.role].id }
  : { page: "consultation", patientId: ROLES[page.role].id, consultationId: ROLES[page.role].c };
const roles = (t) => [t.expect.r, ...(t.expect.decoys ?? [])].filter(Boolean);
/** A C270 case is usable when every role in it exists here, and it asks nothing the owner dropped (signatures, money). */
const usable = (x) => x.db === "main"
  && x.turns.every((t) => !/^(note_signed|n_)/.test(t.expect.k) && [...t.say.matchAll(/\{(\w+)(?:\.\w+)?\}/g)].every((m) => ROLES[m[1]]) && roles(t).every((r) => ROLES[r]))
  && (x.page.type === "global" || (ROLES[x.page.role] && (x.page.type !== "consultation" || ROLES[x.page.role].c)));
/** Appends whole C270 cases of one domain until `jusqua` questions of it are in. */
function c270(domaine, liste, jusqua) {
  let n = 0;
  for (const x of liste.filter(usable)) {
    if (n >= jusqua) break;
    const ecran = ecranDe(x.page);
    let personne = x.page.role;
    q(`c270-${domaine}`, ecran, ...x.turns.map((t) => {
      // « {R3} » and « {R3.plain} » are the name as written; « {HA.first} » is its first name only.
      const say = t.say.replace(/\{(\w+)(?:\.(\w+))?\}/g, (_, r, part) => (part === "first" ? ROLES[r].nom.split(" ")[0] : ROLES[r].nom));
      if (t.expect.k === "book") return [say, { facts: t.expect.quoteFacts ?? t.expect.alts?.[0]?.textAll ?? [] }];
      personne = t.expect.r ?? t.say.match(/\{(\w+)(?:\.\w+)?\}/)?.[1] ?? personne;
      if (domaine === "agenda" || /^a_/.test(t.expect.k)) return [say, AGENDA];
      if (t.expect.decoys) return [say, `select jsonb_build_array(${[...new Set(roles(t))].map((r) => `(${DOSSIER(ROLES[r].id)})`).join(",")}) dossiers`];
      return [say, personne ? DOSSIER(ROLES[personne].id) : AGENDA];
    }));
    n += x.turns.length;
  }
}
const du = (domaine) => cases.filter((x) => x.domain === domaine);
c270("patient", du("patient"), 40);
c270("contexte", du("context"), 24);
// Books: one in three, so the three books and many topics are all there; never named in C270.
const livres = du("book");
c270("livre", livres.filter((_, i) => i % 3 === 0), 27);
// Whatever is left to 200: other wordings of the same needs.
c270("variation", du("variation"), 200 - tours.length);
c270("livre", livres.filter((_, i) => i % 3 === 1), 200 - tours.length);

writeFileSync(new URL("./questions.json", import.meta.url), `${JSON.stringify(tours, null, 1)}\n`);
console.log(tours.length, "questions;", conv, "conversations");
