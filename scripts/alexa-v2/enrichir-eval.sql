-- Données SYNTHÉTIQUES ajoutées à un CLONE d'évaluation (jamais `mindcare`, jamais livrées) : la base d'origine
-- n'a ni paiements, ni diagnostics, ni ordonnances, ni rendez-vous récents. Dates RELATIVES au jour du passage
-- (Africa/Algiers), choix déterministes (md5) : deux passes le même jour donnent la même base.
-- Une seule transaction (psql -1). Refus si déjà enrichie.

DO $$ BEGIN
  IF current_database() !~ '^mindcare_eval(_[a-z0-9]+)?$' THEN RAISE EXCEPTION 'base refusée : %', current_database(); END IF;
  IF EXISTS (SELECT 1 FROM app.payments WHERE receipt_number LIKE 'EVAL-%') THEN RAISE EXCEPTION 'déjà enrichie : repartir d''un clone neuf'; END IF;
END $$;

-- Tirage déterministe 0..99 et identifiant stable à partir d'une clé.
CREATE FUNCTION pg_temp.tirage(cle text) RETURNS int LANGUAGE sql IMMUTABLE AS $f$ SELECT (('x' || substr(md5(cle), 1, 7))::bit(28)::int) % 100 $f$;
CREATE FUNCTION pg_temp.uid(cle text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$ SELECT md5('eval|' || cle)::uuid $f$;
-- L'application ne crée que des UUID v4 et sa porte Alexa refuse les autres : les identifiants ENREGISTRÉS sont mis
-- à ce format. Les clés des tirages gardent la forme brute, pour que les mêmes données soient tirées.
CREATE FUNCTION pg_temp.v4(u uuid) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT overlay(overlay(replace(u::text, '-', '') placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid $f$;

CREATE TEMP TABLE ctx AS
  SELECT p.cabinet_id, u.id AS praticien, (now() AT TIME ZONE 'Africa/Algiers')::date AS jour
  FROM auth.users u JOIN app.profiles p ON p.id = u.id WHERE u.email = 'owner.dev@invalid.local';
-- Sans ce compte, tous les ajouts feraient 0 ligne et la passe « réussirait » quand même.
DO $$ BEGIN IF (SELECT count(*) FROM ctx) <> 1 THEN RAISE EXCEPTION 'compte d''évaluation introuvable'; END IF; END $$;

-- 1. Sexe (absent partout) : d'après le prénom, 3 % laissés vides pour les questions sur les dossiers incomplets.
UPDATE app.patients SET sex = CASE
    WHEN pg_temp.tirage('sexe' || id) < 3 THEN NULL
    WHEN split_part(lower(first_name), ' ', 1) IN ('mustapha','moustapha','moussa','aissa','hamza','yahia','zakaria') THEN 'M'::app.sex
    WHEN split_part(lower(first_name), ' ', 1) ~ '(a|et|yem|iem|ene|el|ine)$' THEN 'F'::app.sex
    ELSE 'M'::app.sex END
  WHERE sex IS NULL AND cabinet_id = (SELECT cabinet_id FROM ctx);

-- 2. Diagnostics : environ une personne sur huit.
CREATE TEMP TABLE pool AS
  SELECT p.id AS patient_id, 1 + pg_temp.tirage('dx' || p.id) % 8 AS groupe
  FROM app.patients p, ctx WHERE p.cabinet_id = ctx.cabinet_id AND p.is_active AND pg_temp.tirage('suivi' || p.id) < 13;

INSERT INTO app.diagnoses (id, cabinet_id, practitioner_id, patient_id, code_system, code, label, is_primary, onset_date, resolved_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('dx' || patient_id)), c.cabinet_id, c.praticien, patient_id, 'CIM-10',
  (ARRAY['F32.1','F33.1','F31.3','F20.0','F41.1','F43.1','F42.2','F51.0'])[groupe],
  (ARRAY['Épisode dépressif moyen','Trouble dépressif récurrent','Trouble bipolaire','Schizophrénie paranoïde',
         'Anxiété généralisée','État de stress post-traumatique','Trouble obsessionnel compulsif','Insomnie non organique'])[groupe],
  true, c.jour - (60 + pg_temp.tirage('debut' || patient_id) * 14),
  CASE WHEN pg_temp.tirage('resolu' || patient_id) < 12 THEN c.jour - pg_temp.tirage('fin' || patient_id) END, true
FROM pool, ctx c;

-- 3. Traitements : un ou deux par personne suivie, cohérents avec le groupe. Le catalogue n'a pas de lithium
--    thérapeutique : la bipolarité est traitée par Dépakine.
-- Toute molécule demandée doit exister au catalogue, sinon ses traitements disparaîtraient en silence.
CREATE TEMP TABLE molecules AS
  SELECT mol, (SELECT id FROM app.medications m WHERE m.is_active AND upper(m.inn) LIKE upper(mol) || '%' ORDER BY m.inn, m.id LIMIT 1) AS medication_id, dose
  FROM (VALUES ('sertraline','50'),('escitalopram','10'),('fluoxetine','20'),('venlafaxine','75'),('mirtazapine','15'),('depakine','500'),('lamotrigine','100'),('quetiapine','200'),('olanzapine','10'),('risperidone','2'),('clozapine','100'),
               ('aripiprazole','10'),('paroxetine','20'),('lorazepam','1')) v(mol, dose);

DO $$ BEGIN IF EXISTS (SELECT 1 FROM molecules WHERE medication_id IS NULL AND mol <> 'clozapine') THEN
  RAISE EXCEPTION 'molécule absente du catalogue : %', (SELECT string_agg(mol, ', ') FROM molecules WHERE medication_id IS NULL); END IF; END $$;

CREATE TEMP TABLE soins AS
  SELECT patient_id, rang, (CASE groupe
      WHEN 1 THEN ARRAY['sertraline','mirtazapine'] WHEN 2 THEN ARRAY['venlafaxine','lamotrigine'] WHEN 3 THEN ARRAY['depakine','quetiapine']
      WHEN 4 THEN ARRAY['olanzapine','risperidone'] WHEN 5 THEN ARRAY['escitalopram','lorazepam'] WHEN 6 THEN ARRAY['sertraline','paroxetine']
      WHEN 7 THEN ARRAY['fluoxetine','aripiprazole'] ELSE ARRAY['mirtazapine','lorazepam'] END)[rang] AS mol
  FROM pool, generate_series(1, 2) rang
  WHERE rang = 1 OR pg_temp.tirage('deux' || patient_id) < 35;

INSERT INTO app.patient_treatments (id, cabinet_id, practitioner_id, patient_id, medication_id, status, dose, dose_unit, frequency, start_date, stopped_at, stopped_reason, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('tt' || s.patient_id || s.rang)), c.cabinet_id, c.praticien, s.patient_id, m.medication_id,
  (CASE WHEN pg_temp.tirage('etat' || s.patient_id || s.rang) < 10 THEN 'stopped' WHEN pg_temp.tirage('etat' || s.patient_id || s.rang) < 15 THEN 'paused' ELSE 'active' END)::app.treatment_status,
  m.dose, 'mg', CASE WHEN pg_temp.tirage('freq' || s.patient_id) < 70 THEN 'une prise par jour' ELSE 'deux prises par jour' END,
  c.jour - (30 + pg_temp.tirage('depuis' || s.patient_id || s.rang) * 6),
  CASE WHEN pg_temp.tirage('etat' || s.patient_id || s.rang) < 10 THEN now() - make_interval(days => pg_temp.tirage('arret' || s.patient_id) % 60) END,
  (CASE WHEN pg_temp.tirage('etat' || s.patient_id || s.rang) < 10 THEN (ARRAY['inefficacite','effets_indesirables','amelioration'])[1 + pg_temp.tirage('motif' || s.patient_id) % 3] END)::app.stopped_reason,
  true
FROM soins s JOIN molecules m ON m.mol = s.mol, ctx c WHERE m.medication_id IS NOT NULL;

-- 4. Rendez-vous de J-45 à J+14 : 7 créneaux les jours ouvrés (dimanche-jeudi), 2 le samedi, aucun le vendredi
--    sauf aujourd'hui (toujours 4 au moins).
CREATE TEMP TABLE creneaux AS
  SELECT d AS ecart, n AS rang, ((c.jour + d) + (time '09:00' + n * interval '50 minutes')) AT TIME ZONE 'Africa/Algiers' AS debut
  FROM ctx c, generate_series(-45, 14) d, generate_series(0, 6) n
  WHERE n < CASE WHEN d = 0 THEN 7 WHEN extract(isodow FROM c.jour + d) = 5 THEN 0 WHEN extract(isodow FROM c.jour + d) = 6 THEN 2 ELSE 7 END;

CREATE TEMP TABLE rdv AS
  SELECT pg_temp.uid('rdv' || cr.ecart || '-' || cr.rang) AS id, cr.debut, cr.ecart, cr.rang,
    (SELECT patient_id FROM pool ORDER BY md5(patient_id::text || cr.ecart || '-' || cr.rang) LIMIT 1) AS patient_id,
    pg_temp.tirage('statut' || cr.ecart || '-' || cr.rang) AS t
  FROM creneaux cr;

INSERT INTO app.appointments (id, cabinet_id, practitioner_id, patient_id, starts_at, ends_at, status, source, kind, arrived_at, is_synthetic)
SELECT pg_temp.v4(r.id), c.cabinet_id, c.praticien, r.patient_id, r.debut, r.debut + interval '40 minutes',
  (CASE WHEN r.debut < now() - interval '45 minutes' THEN CASE WHEN r.t < 80 THEN 'completed' WHEN r.t < 91 THEN 'no_show' ELSE 'cancelled' END
        WHEN r.debut < now() THEN 'arrived'
        WHEN r.t < 70 THEN 'confirmed' ELSE 'requested' END)::app.appt_status,
  (ARRAY['phone','walk_in','assistant','doctor'])[1 + r.t % 4]::app.appt_source,
  (CASE WHEN r.t % 11 = 0 THEN 'premiere_consultation' WHEN r.t % 13 = 0 THEN 'renouvellement_ordonnance' ELSE 'suivi' END)::app.consult_kind,
  CASE WHEN r.debut < now() AND r.t < 80 THEN r.debut - interval '5 minutes' END, true
FROM rdv r, ctx c;

-- 5. Consultations des rendez-vous honorés, avec une note ; 10 % non signées.
CREATE TEMP TABLE seances AS
  SELECT pg_temp.uid('cs' || r.id) AS id, r.id AS appointment_id, r.patient_id, r.debut,
    r.debut + make_interval(mins => 30 + r.t % 16) AS fin, pg_temp.tirage('note' || r.id) AS t
  FROM rdv r JOIN app.appointments a ON a.id = pg_temp.v4(r.id) WHERE a.status = 'completed';

INSERT INTO app.consultations (id, cabinet_id, practitioner_id, patient_id, appointment_id, started_at, ended_at, status, is_synthetic)
SELECT pg_temp.v4(s.id), c.cabinet_id, c.praticien, s.patient_id, pg_temp.v4(s.appointment_id), s.debut, s.fin, 'closed', true
FROM seances s, ctx c;

INSERT INTO app.clinical_notes (id, cabinet_id, practitioner_id, patient_id, consultation_id, status, subjective, objective, assessment, plan, signed_at, signed_by, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('nt' || s.id)), c.cabinet_id, c.praticien, s.patient_id, pg_temp.v4(s.id),
  (CASE WHEN s.t < 10 THEN 'draft' ELSE 'signed' END)::app.note_status,
  (ARRAY['Sommeil amélioré, moins de réveils nocturnes.','Humeur toujours basse le matin.','Anxiété en diminution depuis deux semaines.',
         'Difficultés de concentration au travail.','Bonne tolérance du traitement.'])[1 + s.t % 5],
  (ARRAY['Contact de bonne qualité, discours cohérent.','Ralentissement modéré.','Calme et coopérant.'])[1 + s.t % 3],
  (ARRAY['Évolution favorable.','Stabilité clinique.','Rechute partielle des symptômes.'])[1 + s.t % 3],
  (ARRAY['Poursuite du traitement, revoir dans un mois.','Ajuster la posologie, revoir dans quinze jours.','Psychothérapie de soutien.'])[1 + s.t % 3],
  CASE WHEN s.t >= 10 THEN s.fin END, CASE WHEN s.t >= 10 THEN c.praticien END, true
FROM seances s, ctx c;

-- 6. Paiements des consultations des 120 derniers jours : 88 % encaissés, 12 % en attente (impayés).
INSERT INTO app.payments (id, cabinet_id, practitioner_id, patient_id, consultation_id, receipt_number, amount_dzd, method, set_by, collected_by, collected_at, created_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('pm' || brut.id)), c.cabinet_id, c.praticien, co.patient_id, co.id,
  'EVAL-' || row_number() OVER (ORDER BY co.started_at, brut.id),
  (ARRAY[2000,2500,3000,3500,4000])[1 + pg_temp.tirage('prix' || brut.id) % 5], 'cash', c.praticien,
  CASE WHEN pg_temp.tirage('paye' || brut.id) >= 12 THEN c.praticien END,
  CASE WHEN pg_temp.tirage('paye' || brut.id) >= 12 THEN co.ended_at END,
  co.ended_at, true
FROM app.consultations co LEFT JOIN seances s ON pg_temp.v4(s.id) = co.id,
  LATERAL (SELECT coalesce(s.id, co.id) AS id) brut, ctx c
WHERE co.cabinet_id = c.cabinet_id AND co.status = 'closed' AND co.ended_at IS NOT NULL AND co.started_at > now() - interval '120 days';

-- 7. Charges du mois.
INSERT INTO app.charges (id, cabinet_id, practitioner_id, intitule, montant_dzd, categorie, type, frequence, date_charge, date_prochaine_echeance, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('ch' || v.intitule)), c.cabinet_id, c.praticien, v.intitule, v.montant, v.categorie::app.charge_categorie, v.type::app.charge_type,
  v.frequence::app.charge_frequence, date_trunc('month', c.jour)::date + v.j,
  CASE WHEN v.type = 'recurrente' THEN (date_trunc('month', c.jour) + interval '1 month')::date + v.j END, true
FROM ctx c, (VALUES ('Loyer du cabinet',60000,'local','recurrente','mensuelle',0), ('Secrétariat',45000,'personnel','recurrente','mensuelle',1),
  ('Abonnement logiciel',5000,'outils','recurrente','mensuelle',2), ('Réparation climatiseur',12000,'local','ponctuelle',NULL,3),
  ('Fournitures de bureau',3500,'autre','ponctuelle',NULL,4)) v(intitule, montant, categorie, type, frequence, j);

-- 8. Ordonnances émises ces 90 derniers jours pour une partie des personnes traitées.
CREATE TEMP TABLE ordo AS
  SELECT pg_temp.uid('rx' || patient_id) AS id, patient_id, now() - make_interval(days => pg_temp.tirage('rxj' || patient_id) % 90) AS quand
  FROM pool WHERE pg_temp.tirage('rx' || patient_id) < 45;
INSERT INTO app.prescriptions (id, cabinet_id, practitioner_id, patient_id, prescribed_at, is_handwritten, is_synthetic, document_status)
SELECT pg_temp.v4(o.id), c.cabinet_id, c.praticien, o.patient_id, o.quand, false, true, 'issued' FROM ordo o, ctx c;
INSERT INTO app.prescription_lines (id, prescription_id, medication_id, dose, frequency_per_day, duration_days, position)
SELECT pg_temp.v4(pg_temp.uid('rxl' || o.id || t.id)), pg_temp.v4(o.id), t.medication_id, t.dose || ' mg', CASE WHEN t.frequency = 'une prise par jour' THEN 1 ELSE 2 END, 30,
  (row_number() OVER (PARTITION BY o.id ORDER BY t.id))::int
FROM ordo o JOIN app.patient_treatments t ON t.patient_id = o.patient_id AND t.status = 'active';

-- 9. Allergies connues.
INSERT INTO app.patient_allergy_events (id, cabinet_id, patient_id, practitioner_id, substance, substance_key, reaction, severity, event_kind, recorded_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('al' || patient_id)), c.cabinet_id, patient_id, c.praticien, v.s, lower(v.s), 'Éruption cutanée',
  (ARRAY['legere','moderee','severe'])[1 + pg_temp.tirage('grave' || patient_id) % 3]::app.allergy_severity, 'noted', now() - interval '200 days', true
FROM pool, ctx c, LATERAL (SELECT (ARRAY['Pénicilline','Aspirine','Sulfamides','Latex'])[1 + pg_temp.tirage('sub' || patient_id) % 4] AS s) v
WHERE pg_temp.tirage('allergie' || patient_id) < 15;

-- Aucun identifiant que l'application refuserait.
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM (SELECT id FROM app.appointments UNION ALL SELECT id FROM app.consultations UNION ALL SELECT id FROM app.clinical_notes
    UNION ALL SELECT id FROM app.payments UNION ALL SELECT id FROM app.prescriptions UNION ALL SELECT id FROM app.diagnoses UNION ALL SELECT id FROM app.patient_treatments) x
  WHERE id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  IF n > 0 THEN RAISE EXCEPTION '% identifiant(s) au mauvais format', n; END IF;
END $$;

SELECT 'jour', (SELECT jour FROM ctx)::text
UNION ALL SELECT 'diagnostics', count(*)::text FROM app.diagnoses
UNION ALL SELECT 'traitements actifs', count(*)::text FROM app.patient_treatments WHERE status = 'active'
UNION ALL SELECT 'rdv aujourd''hui', count(*)::text FROM app.appointments, ctx WHERE (starts_at AT TIME ZONE 'Africa/Algiers')::date = ctx.jour
UNION ALL SELECT 'rdv à venir', count(*)::text FROM app.appointments WHERE starts_at > now()
UNION ALL SELECT 'paiements', count(*)::text FROM app.payments
UNION ALL SELECT 'paiements en attente', count(*)::text FROM app.payments WHERE collected_at IS NULL
UNION ALL SELECT 'notes non signées', count(*)::text FROM app.clinical_notes WHERE status = 'draft'
UNION ALL SELECT 'ordonnances', count(*)::text FROM app.prescriptions
UNION ALL SELECT 'allergies', count(*)::text FROM app.patient_allergy_events
UNION ALL SELECT 'patients sans sexe', count(*)::text FROM app.patients WHERE sex IS NULL;
