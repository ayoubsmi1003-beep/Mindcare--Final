-- Données SYNTHÉTIQUES ajoutées à une base 100 % synthétique : la copie d'évaluation, ou `mindcare` sur décision du
-- propriétaire (2026-12-03, redite le 2026-12-04 : « remplir toutes les informations manquantes en gardant l'existant »).
-- Rien d'existant n'est modifié sauf un champ VIDE. Dates relatives au jour du passage (Africa/Algiers), choix
-- déterministes (md5). Lancé par enrichir-eval.mjs dans une seule transaction, qui écrit la liste de tout ce qui est ajouté.

DO $$ BEGIN
  IF current_database() !~ '^mindcare(_eval(_[a-z0-9]+)?)?$' THEN RAISE EXCEPTION 'base refusée : %', current_database(); END IF;
  IF EXISTS (SELECT 1 FROM app.payments WHERE receipt_number LIKE 'EVAL-%') THEN RAISE EXCEPTION 'déjà enrichie'; END IF;
  IF EXISTS (SELECT 1 FROM app.patients WHERE is_synthetic IS NOT TRUE) THEN RAISE EXCEPTION 'refus : des dossiers non synthétiques existent'; END IF;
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

CREATE TEMP TABLE avant AS
  SELECT 'appointments' t, id FROM app.appointments UNION ALL SELECT 'consultations', id FROM app.consultations
  UNION ALL SELECT 'clinical_notes', id FROM app.clinical_notes UNION ALL SELECT 'payments', id FROM app.payments
  UNION ALL SELECT 'charges', id FROM app.charges UNION ALL SELECT 'diagnoses', id FROM app.diagnoses
  UNION ALL SELECT 'patient_treatments', id FROM app.patient_treatments UNION ALL SELECT 'prescriptions', id FROM app.prescriptions
  UNION ALL SELECT 'patient_allergy_events', id FROM app.patient_allergy_events UNION ALL SELECT 'patient_measurements', id FROM app.patient_measurements;
CREATE TEMP TABLE vides AS SELECT id, sex IS NULL AS sex, phone IS NULL AS phone, address IS NULL AS address, id_document_number IS NULL AS id_document_number,
  id_document_issuer IS NULL AS id_document_issuer, marital_status IS NULL AS marital_status, emergency_contact IS NULL AS emergency_contact FROM app.patients;

-- 1. Sexe (absent partout) : d'après le prénom, 3 % laissés vides pour les questions sur les dossiers incomplets.
UPDATE app.patients SET sex = CASE
    WHEN pg_temp.tirage('sexe' || id) < 3 THEN NULL
    WHEN split_part(lower(first_name), ' ', 1) IN ('abir','achouak','ahlem','amal','chahd','chahinaz','chahinez','chahrazad','chahrazed','chiraz','chiraze','dalal','dallal','djihane','djouher','dounyazad','elbatoul','farah','faten','ferial','ghefrane','ghezlane','ghizlane','hadjer','hanane','hayat','hayette','hind','ibtissam','ibtissem','ichrak','ihssen','ikram','ilham','imane','imen','inas','ines','insaf','kawther','keltoum','khedaoudj','lamis','lioubov','lyakout','malak','maram','mordjane','mouni','nadjat','nardjes','nariman','nihad','nour','nourhane','oum','oumelkhir','ouidad','ouissem','rabiah','ranime','riham','rym','sabah','salsabil','samah','saoussen','sarah','scherazade','selsabil','selssabil','siham','souad','soulef','tassadit','tesnime','tinhinane','wissal','wissam','zehour','zineb') THEN 'F'::app.sex
    WHEN split_part(lower(first_name), ' ', 1) IN ('mustapha','moustapha','moussa','aissa','hamza','yahia','zakaria','abdelbasset','abderrahmene','adel','ahcene','amine','aymene','azeddine','bedreddine','billel','djallel','djamel','faycel','hacene','hamada','hamouda','hocine','houcine','ihcene','imadeddine','kamel','khayreddine','mahieddine','mohcene','nacereddine','nedjmeddine','nedmeddine','norddine','nordine','noureddine','okba','osama','oussama','reda','redha','salaheddine','taha','takieddine','yacine','yahya','yassine','youghorta','zakarya','zine','zineddine','zinelabidine') THEN 'M'::app.sex
    WHEN split_part(lower(first_name), ' ', 1) ~ '(a|et|yem|iem|ene|el|ine)$' THEN 'F'::app.sex
    ELSE 'M'::app.sex END
  WHERE sex IS NULL AND cabinet_id = (SELECT cabinet_id FROM ctx);

-- 1b. Champs administratifs vides. Environ 3 % restent vides, pour les questions sur les dossiers incomplets.
CREATE FUNCTION pg_temp.nombre(cle text, modulo bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS $f$ SELECT (('x' || substr(md5(cle), 1, 8))::bit(32)::bigint) % modulo $f$;
CREATE FUNCTION pg_temp.un(cle text, v text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT v[1 + pg_temp.nombre(cle, array_length(v, 1))] $f$;
CREATE FUNCTION pg_temp.commune(id uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT pg_temp.un('commune' || id, ARRAY['Bab El Oued','Hydra','El Biar','Kouba','Hussein Dey','Bir Mourad Raïs','Ben Aknoun','Chéraga','Dar El Beïda','El Harrach','Birkhadem','Sidi M''Hamed']) $f$;
CREATE FUNCTION pg_temp.telephone(cle text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT pg_temp.un('prefixe' || cle, ARRAY['05','06','07']) || lpad(pg_temp.nombre(cle, 100000000)::text, 8, '0') $f$;

UPDATE app.patients SET phone = pg_temp.telephone('tel' || id) WHERE phone IS NULL AND pg_temp.tirage('sanstel' || id) >= 20;
UPDATE app.patients SET address = (1 + pg_temp.nombre('num' || id, 120)) || ' ' || pg_temp.un('rue' || id, ARRAY['rue Didouche Mourad','rue Larbi Ben M''hidi','boulevard Mohamed V','rue des Frères Bouadou','cité des Oliviers','rue Ahmed Ouaked','boulevard Krim Belkacem','cité 200 Logements']) || ', ' || pg_temp.commune(id) || ', Alger'
  WHERE address IS NULL AND pg_temp.tirage('sansadr' || id) >= 3;
UPDATE app.patients SET id_document_number = lpad(pg_temp.nombre('cni' || id, 1000000000)::text, 9, '0') WHERE id_document_number IS NULL AND pg_temp.tirage('sanscni' || id) >= 15;
UPDATE app.patients SET id_document_issuer = 'APC de ' || pg_temp.commune(id) WHERE id_document_issuer IS NULL AND id_document_number IS NOT NULL;
UPDATE app.patients SET marital_status = (CASE WHEN birth_date > current_date - interval '20 years' THEN 'celibataire'
    ELSE pg_temp.un('situation' || id, ARRAY['celibataire','celibataire','en_couple','marie','marie','marie','divorce','veuf']) END)::app.marital_status
  WHERE marital_status IS NULL AND pg_temp.tirage('sanssit' || id) >= 3;
UPDATE app.patients SET emergency_contact = jsonb_build_object('name', pg_temp.un('proche' || id, ARRAY['Amine','Samir','Karim','Yacine','Nadia','Fatima','Meriem','Sarah']) || ' ' || last_name,
    'relation', pg_temp.un('lien' || id, ARRAY['conjoint','parent','frère ou sœur','enfant']), 'phone', pg_temp.telephone('urgence' || id))
  WHERE emergency_contact IS NULL AND pg_temp.tirage('sansurg' || id) >= 3;

-- 2. Diagnostics : un principal pour chaque personne qui a des notes, d'après le thème de sa dernière note.
CREATE TEMP TABLE derniere AS
  SELECT DISTINCT ON (n.patient_id) n.patient_id, n.consultation_id, n.subjective, n.objective, n.assessment, n.plan, co.started_at
  FROM app.clinical_notes n JOIN app.consultations co ON co.id = n.consultation_id ORDER BY n.patient_id, co.started_at DESC, n.id;
CREATE TEMP TABLE pool AS
  SELECT p.id AS patient_id, coalesce(p.birth_date > current_date - interval '18 years', false) AS mineur,
    CASE WHEN pg_temp.tirage('psy' || p.id) < 3 AND (p.birth_date IS NULL OR p.birth_date <= current_date - interval '18 years') THEN 'F20.0' ELSE
    pg_temp.un('dx' || p.id, CASE
      WHEN d.assessment ILIKE '%sommeil%' THEN ARRAY['F51.0','F51.0','F51.0','F41.1']
      WHEN d.assessment ILIKE '%perte%' THEN ARRAY['F43.2','F43.2','F43.1','F32.1']
      WHEN d.assessment ILIKE '%travail et repos%' THEN ARRAY['F43.2','F32.1','F41.1','F43.2']
      WHEN d.assessment ILIKE '%consommation%' THEN ARRAY['F19.1','F19.1','F10.2','F31.3']
      WHEN d.assessment ILIKE '%fractionner%' THEN ARRAY['F41.2','F41.1','F32.1','F41.2']
      WHEN d.assessment ILIKE '%anticipatoires%' THEN ARRAY['F41.1','F41.1','F42.2','F43.1']
      WHEN d.assessment ILIKE '%activité appréciée%' THEN ARRAY['F32.1','F32.1','F33.1','F31.3']
      WHEN d.assessment ILIKE '%couple%' OR d.assessment ILIKE '%dialogue%' OR d.assessment ILIKE '%conflit%' THEN ARRAY['F43.2','F43.2','F41.2','F32.1']
      ELSE ARRAY['F41.2','F43.2','F41.1','F32.1'] END) END AS code,
    d.started_at
  FROM app.patients p JOIN derniere d ON d.patient_id = p.id
  WHERE p.is_active AND NOT EXISTS (SELECT 1 FROM app.diagnoses x WHERE x.patient_id = p.id);

INSERT INTO app.diagnoses (id, cabinet_id, practitioner_id, patient_id, code_system, code, label, is_primary, onset_date, resolved_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('dx' || patient_id)), c.cabinet_id, c.praticien, patient_id, 'CIM-10', code,
  CASE code WHEN 'F32.1' THEN 'Épisode dépressif moyen' WHEN 'F33.1' THEN 'Trouble dépressif récurrent' WHEN 'F31.3' THEN 'Trouble bipolaire'
    WHEN 'F20.0' THEN 'Schizophrénie paranoïde' WHEN 'F41.1' THEN 'Anxiété généralisée' WHEN 'F41.2' THEN 'Trouble anxieux et dépressif mixte'
    WHEN 'F43.1' THEN 'État de stress post-traumatique' WHEN 'F43.2' THEN 'Trouble de l''adaptation' WHEN 'F42.2' THEN 'Trouble obsessionnel compulsif'
    WHEN 'F51.0' THEN 'Insomnie non organique' WHEN 'F19.1' THEN 'Usage nocif de substances' WHEN 'F10.2' THEN 'Syndrome de dépendance à l''alcool' END,
  true, c.jour - (60 + pg_temp.tirage('debut' || patient_id) * 14),
  CASE WHEN pg_temp.tirage('resolu' || patient_id) < 12 THEN c.jour - pg_temp.tirage('fin' || patient_id) END, true
FROM pool, ctx c WHERE NOT (pool.mineur AND code IN ('F10.2','F31.3'));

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
  SELECT patient_id, rang, (CASE
      WHEN mineur AND code IN ('F32.1','F33.1','F41.1','F41.2','F42.2') THEN ARRAY['fluoxetine']
      WHEN mineur THEN NULL
      WHEN code = 'F32.1' THEN ARRAY['sertraline','mirtazapine'] WHEN code = 'F33.1' THEN ARRAY['venlafaxine','lamotrigine']
      WHEN code = 'F31.3' THEN ARRAY['depakine','quetiapine'] WHEN code = 'F20.0' THEN ARRAY['olanzapine','risperidone']
      WHEN code = 'F41.1' THEN ARRAY['escitalopram','lorazepam'] WHEN code = 'F41.2' THEN ARRAY['escitalopram']
      WHEN code = 'F43.1' THEN ARRAY['sertraline','paroxetine'] WHEN code = 'F42.2' THEN ARRAY['fluoxetine','aripiprazole']
      WHEN code = 'F51.0' THEN ARRAY['mirtazapine','lorazepam'] END)[rang] AS mol
  FROM pool, generate_series(1, 2) rang
  WHERE pg_temp.tirage('traite' || patient_id) < 70 AND (rang = 1 OR pg_temp.tirage('deux' || patient_id) < 35)
    AND NOT EXISTS (SELECT 1 FROM app.patient_treatments x WHERE x.patient_id = pool.patient_id);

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
  FROM ctx c, generate_series(-45, 45) d, generate_series(0, 6) n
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
FROM rdv r, ctx c
WHERE NOT EXISTS (SELECT 1 FROM app.appointments a WHERE a.practitioner_id = c.praticien AND a.starts_at = r.debut);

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
  (CASE WHEN s.t < 10 THEN 'draft' ELSE 'signed' END)::app.note_status, d.subjective, d.objective, d.assessment, d.plan,
  CASE WHEN s.t >= 10 THEN s.fin END, CASE WHEN s.t >= 10 THEN c.praticien END, true
FROM seances s JOIN derniere d ON d.patient_id = s.patient_id, ctx c;

-- 6. Un paiement par consultation close : 12 % en attente sur les 120 derniers jours, 1 % avant.
INSERT INTO app.payments (id, cabinet_id, practitioner_id, patient_id, consultation_id, receipt_number, amount_dzd, method, set_by, collected_by, collected_at, created_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('pm' || brut.id)), c.cabinet_id, c.praticien, co.patient_id, co.id,
  'EVAL-' || row_number() OVER (ORDER BY co.started_at, brut.id),
  (ARRAY[2000,2500,3000,3500,4000])[1 + pg_temp.tirage('prix' || brut.id) % 5], 'cash', c.praticien,
  CASE WHEN paye.oui THEN c.praticien END, CASE WHEN paye.oui THEN co.ended_at END, co.ended_at, true
FROM app.consultations co LEFT JOIN seances s ON pg_temp.v4(s.id) = co.id,
  LATERAL (SELECT coalesce(s.id, co.id) AS id) brut,
  LATERAL (SELECT pg_temp.tirage('paye' || brut.id) >= CASE WHEN co.started_at > now() - interval '120 days' THEN 12 ELSE 1 END AS oui) paye, ctx c
WHERE co.cabinet_id = c.cabinet_id AND co.status = 'closed' AND co.ended_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM app.payments x WHERE x.consultation_id = co.id);

-- 7. Charges du mois.
INSERT INTO app.charges (id, cabinet_id, practitioner_id, intitule, montant_dzd, categorie, type, frequence, date_charge, date_prochaine_echeance, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('ch' || v.intitule)), c.cabinet_id, c.praticien, v.intitule, v.montant, v.categorie::app.charge_categorie, v.type::app.charge_type,
  v.frequence::app.charge_frequence, date_trunc('month', c.jour)::date + v.j,
  CASE WHEN v.type = 'recurrente' THEN (date_trunc('month', c.jour) + interval '1 month')::date + v.j END, true
FROM ctx c, (VALUES ('Loyer du cabinet',60000,'local','recurrente','mensuelle',0), ('Secrétariat',45000,'personnel','recurrente','mensuelle',1),
  ('Abonnement logiciel',5000,'outils','recurrente','mensuelle',2), ('Réparation climatiseur',12000,'local','ponctuelle',NULL,3),
  ('Fournitures de bureau',3500,'autre','ponctuelle',NULL,4)) v(intitule, montant, categorie, type, frequence, j);

-- Les onze mois précédents : des dépenses passées, sans échéance à suivre.
INSERT INTO app.charges (id, cabinet_id, practitioner_id, intitule, montant_dzd, categorie, type, date_charge, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid('ch' || v.intitule || m)), c.cabinet_id, c.praticien, v.intitule, v.montant, v.categorie::app.charge_categorie, 'ponctuelle',
  (date_trunc('month', c.jour) - make_interval(months => m))::date + v.j, true
FROM ctx c, generate_series(1, 11) m, (VALUES ('Loyer du cabinet',60000,'local',0), ('Secrétariat',45000,'personnel',1), ('Abonnement logiciel',5000,'outils',2)) v(intitule, montant, categorie, j);

-- 7b. Poids et taille à la dernière consultation de chaque personne suivie.
INSERT INTO app.patient_measurements (id, cabinet_id, patient_id, practitioner_id, consultation_id, kind, value, unit, measured_at, is_synthetic)
SELECT pg_temp.v4(pg_temp.uid(v.kind || d.patient_id)), c.cabinet_id, d.patient_id, c.praticien, d.consultation_id, v.kind,
  CASE v.kind WHEN 'weight_kg' THEN CASE WHEN p.mineur THEN 28 ELSE 52 END + pg_temp.tirage('poids' || d.patient_id) % 40
    ELSE CASE WHEN p.mineur THEN 125 ELSE 152 END + pg_temp.tirage('taille' || d.patient_id) % 36 END, v.unite, d.started_at, true
FROM derniere d JOIN pool p ON p.patient_id = d.patient_id, ctx c, (VALUES ('weight_kg','kg'), ('height_cm','cm')) v(kind, unite);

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

SELECT 'ID', n.t, n.id FROM (
  SELECT 'appointments' t, id FROM app.appointments UNION ALL SELECT 'consultations', id FROM app.consultations
  UNION ALL SELECT 'clinical_notes', id FROM app.clinical_notes UNION ALL SELECT 'payments', id FROM app.payments
  UNION ALL SELECT 'charges', id FROM app.charges UNION ALL SELECT 'diagnoses', id FROM app.diagnoses
  UNION ALL SELECT 'patient_treatments', id FROM app.patient_treatments UNION ALL SELECT 'prescriptions', id FROM app.prescriptions
  UNION ALL SELECT 'patient_allergy_events', id FROM app.patient_allergy_events UNION ALL SELECT 'patient_measurements', id FROM app.patient_measurements) n
WHERE NOT EXISTS (SELECT 1 FROM avant a WHERE a.t = n.t AND a.id = n.id);
SELECT 'ID', 'patients.' || k.champ, v.id FROM vides v JOIN app.patients p USING (id),
  LATERAL (VALUES ('sex', v.sex AND p.sex IS NOT NULL), ('phone', v.phone AND p.phone IS NOT NULL), ('address', v.address AND p.address IS NOT NULL),
    ('id_document_number', v.id_document_number AND p.id_document_number IS NOT NULL), ('id_document_issuer', v.id_document_issuer AND p.id_document_issuer IS NOT NULL),
    ('marital_status', v.marital_status AND p.marital_status IS NOT NULL), ('emergency_contact', v.emergency_contact AND p.emergency_contact IS NOT NULL)) k(champ, rempli)
WHERE k.rempli;
