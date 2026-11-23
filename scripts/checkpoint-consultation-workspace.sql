-- checkpoint-consultation-workspace — preuve rejouable de la porte 231.
--
-- À exécuter sur une base de DÉVELOPPEMENT uniquement, avec la fixture synthétique
-- 091 (`Nadia Belkacem`, is_synthetic = true). La transaction est ANNULÉE à la fin.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/checkpoint-consultation-workspace.sql
--
-- Le script refuse si la porte rend autre chose que les portes qu'elle compose,
-- si elle laisse moins (ou plus) de traces d'audit que cinq appels séparés, si
-- une autre praticienne ou l'assistante lit la séance d'une praticienne, si une
-- séance inconnue rend autre chose que {"consultation": null}, si une lecture
-- secondaire en échec n'est pas isolée, ou si la porte n'est pas SECURITY INVOKER
-- et fermée à PUBLIC/anon.

BEGIN;

DO $$
DECLARE v_open uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.patients WHERE id = 'a1000000-0000-4000-8000-000000001016' AND is_synthetic) THEN
    RAISE EXCEPTION 'fixture 091 absente : Nadia Belkacem (synthétique) est requise';
  END IF;

  SELECT c.id INTO v_open FROM app.consultations c
   WHERE c.practitioner_id = '00000000-0000-0000-0000-0000000000a1'
     AND c.patient_id = 'a1000000-0000-4000-8000-000000001016'
   ORDER BY c.started_at DESC LIMIT 1;
  IF v_open IS NULL THEN
    INSERT INTO app.consultations (cabinet_id, practitioner_id, patient_id, started_at, status, is_synthetic)
    VALUES ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1',
            'a1000000-0000-4000-8000-000000001016', now(), 'open', true)
    RETURNING id INTO v_open;
  END IF;
  PERFORM set_config('evaluation.consultation', v_open::text, true);
END $$;

-- 1 · la porte est SECURITY INVOKER et fermée à PUBLIC et anon (en superutilisateur : lecture du catalogue)
DO $$
BEGIN
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'app.get_consultation_workspace(uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'ROUGE 1 : la porte est SECURITY DEFINER — elle doit s''exécuter avec les droits de l''appelante';
  END IF;
  IF has_function_privilege('anon', 'app.get_consultation_workspace(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ROUGE 1 : anon peut exécuter la porte';
  END IF;
  IF NOT has_function_privilege('authenticated', 'app.get_consultation_workspace(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ROUGE 1 : authenticated ne peut pas exécuter la porte';
  END IF;
  RAISE NOTICE 'VERT 1 · SECURITY INVOKER, fermée à anon, ouverte à authenticated';
END $$;

-- 2 · l'ouverture de la praticienne rend les mêmes données que les portes séparées, avec les mêmes traces
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_id    uuid := current_setting('evaluation.consultation')::uuid;
  v_pat   uuid := 'a1000000-0000-4000-8000-000000001016';
  v_b     jsonb;
  v_av    bigint; v_ap_b bigint; v_ap_s bigint;
  v_direct jsonb;
BEGIN
  -- Traces d'audit : la porte, puis IMMÉDIATEMENT les cinq portes d'origine, sans autre appel entre les deux mesures.
  SELECT count(*) INTO v_av FROM audit.log WHERE operation = 'select';
  v_b := app.get_consultation_workspace(v_id);
  SELECT count(*) INTO v_ap_b FROM audit.log WHERE operation = 'select';
  PERFORM * FROM app.get_consultation(v_id);
  PERFORM app.get_session_details(v_id);
  PERFORM * FROM app.get_consultation_analysis(v_id);
  PERFORM * FROM app.get_consultation_payment(v_id);
  PERFORM app.get_patient_workspace(v_pat);
  SELECT count(*) INTO v_ap_s FROM audit.log WHERE operation = 'select';
  IF (v_ap_b - v_av) <> (v_ap_s - v_ap_b) THEN
    RAISE EXCEPTION 'ROUGE 2 : traces d''audit — porte : %, cinq appels séparés : %', v_ap_b - v_av, v_ap_s - v_ap_b;
  END IF;
  IF (v_ap_b - v_av) = 0 THEN
    RAISE EXCEPTION 'ROUGE 2 : la porte n''a laissé AUCUNE trace d''audit';
  END IF;

  IF v_b->'consultation'->>'id' IS DISTINCT FROM v_id::text THEN
    RAISE EXCEPTION 'ROUGE 2 : la séance rendue n''est pas celle demandée (%)', v_b->'consultation';
  END IF;
  IF jsonb_array_length(v_b->'indisponibles') <> 0 THEN
    RAISE EXCEPTION 'ROUGE 2 : lectures indisponibles : %', v_b->'indisponibles';
  END IF;
  IF NOT (v_b ? 'session_details' AND v_b ? 'analysis' AND v_b ? 'payment' AND v_b ? 'workspace') THEN
    RAISE EXCEPTION 'ROUGE 2 : une partie manque : %', (SELECT array_agg(k) FROM jsonb_object_keys(v_b) k);
  END IF;

  -- les mêmes données que les portes d'origine (le dossier porte une heure de génération, écartée)
  v_direct := app.get_patient_workspace(v_pat);
  IF (v_b->'workspace') - 'genereA' IS DISTINCT FROM v_direct - 'genereA' THEN
    RAISE EXCEPTION 'ROUGE 2 : le dossier de la porte diffère de get_patient_workspace';
  END IF;
  -- « aucun détail » = JSON null dans la porte, NULL SQL dans la porte d'origine : même sens
  IF coalesce(v_b->'session_details', 'null'::jsonb) IS DISTINCT FROM coalesce(app.get_session_details(v_id), 'null'::jsonb) THEN
    RAISE EXCEPTION 'ROUGE 2 : session_details diffère de la porte d''origine';
  END IF;

  RAISE NOTICE 'VERT 2 · mêmes données, mêmes traces d''audit que cinq appels (% trace(s))', v_ap_b - v_av;
END $$;

-- 3 · séance inconnue : exactement {"consultation": null}, rien d'autre
DO $$
DECLARE v jsonb;
BEGIN
  v := app.get_consultation_workspace('00000000-0000-4000-8000-00000000dead');
  IF v IS DISTINCT FROM '{"consultation": null}'::jsonb THEN
    RAISE EXCEPTION 'ROUGE 3 : séance inconnue → %', v;
  END IF;
  RAISE NOTICE 'VERT 3 · séance inconnue = {"consultation": null}';
END $$;

-- 4 · hors périmètre : une autre praticienne et l'assistante reçoivent EXACTEMENT ce que reçoit get_consultation
DO $$
DECLARE
  v_id uuid := current_setting('evaluation.consultation')::uuid;
  v_sub text; v jsonb; v_direct boolean;
BEGIN
  FOREACH v_sub IN ARRAY ARRAY['00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3'] LOOP
    PERFORM set_config('request.jwt.claim.sub', v_sub, true);
    v_direct := EXISTS (SELECT 1 FROM app.get_consultation(v_id));
    -- LE cloisonnement lui-même, affirmé et non seulement comparé : ni une autre praticienne
    -- ni l'assistante ne lisent la séance d'une praticienne par la porte d'origine.
    IF v_direct THEN
      RAISE EXCEPTION 'ROUGE 4 : % lit la séance d''une autre praticienne (get_consultation)', v_sub;
    END IF;
    v := app.get_consultation_workspace(v_id);
    IF v_direct IS DISTINCT FROM (v->'consultation' IS NOT NULL AND v->'consultation' <> 'null'::jsonb) THEN
      RAISE EXCEPTION 'ROUGE 4 : % — la porte et get_consultation ne s''accordent pas (direct=%, porte=%)', v_sub, v_direct, v;
    END IF;
    IF NOT v_direct AND v IS DISTINCT FROM '{"consultation": null}'::jsonb THEN
      RAISE EXCEPTION 'ROUGE 4 : % hors périmètre mais la porte rend autre chose que {"consultation": null} : %', v_sub, v;
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  RAISE NOTICE 'VERT 4 · autre praticienne et assistante : même verdict que get_consultation';
END $$;

-- 5 · une lecture secondaire en échec est isolée, listée, et ne masque pas les autres
RESET ROLE;
CREATE OR REPLACE FUNCTION app.get_consultation_payment(p_consultation_id uuid)
RETURNS TABLE(payment_id uuid, receipt_number text, amount_dzd integer, collected_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$;
SET LOCAL ROLE authenticated;

DO $$
DECLARE v jsonb; v_id uuid := current_setting('evaluation.consultation')::uuid;
BEGIN
  v := app.get_consultation_workspace(v_id);
  IF v->'indisponibles' IS DISTINCT FROM '["payment"]'::jsonb THEN
    RAISE EXCEPTION 'ROUGE 5 : indisponibles attendu ["payment"], lu %', v->'indisponibles';
  END IF;
  IF v ? 'payment' THEN RAISE EXCEPTION 'ROUGE 5 : la partie en échec est présente'; END IF;
  IF NOT (v ? 'workspace' AND v ? 'session_details' AND v->'consultation' IS NOT NULL) THEN
    RAISE EXCEPTION 'ROUGE 5 : une panne secondaire a emporté les autres parties';
  END IF;
  RAISE NOTICE 'VERT 5 · lecture secondaire en échec isolée et listée';
END $$;

ROLLBACK;
