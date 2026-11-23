-- 231_consultation_workspace — UNE porte pour l'ouverture de l'écran Consultation.
--
-- 06-PERF-BUDGET.md §3 : « Un écran = un appel serveur ». L'ouverture de la
-- consultation enchaînait cinq lectures (séance, détails, analyse, paiement,
-- dossier patient), chacune après la précédente. Cette porte les rend en un
-- seul aller-retour.
--
-- ⚠️ AUCUNE TABLE, AUCUNE COLONNE, AUCUN TYPE N'EST CRÉÉ, ET AUCUN DROIT N'EST
-- ÉLARGI. La porte COMPOSE les portes existantes — `get_consultation`,
-- `get_session_details`, `get_consultation_analysis`, `get_consultation_payment`,
-- `get_patient_workspace` — et ne lit aucune table elle-même.
--
-- · SECURITY INVOKER : elle s'exécute avec les droits de l'appelante. Chaque
--   porte appelée applique SON périmètre (cloisonnement par praticien, rôle,
--   RLS) et écrit SA trace d'audit, exactement comme lors de cinq appels
--   séparés. Rien n'est contourné, rien n'est élevé (règle 4 de CLAUDE.md).
-- · « Introuvable » et « hors périmètre » restent indiscernables (ADR-003) :
--   `get_consultation` rend zéro ligne dans les deux cas, la porte rend alors
--   `{"consultation": null}` et ne lit RIEN d'autre.
-- · Les lectures secondaires sont ISOLÉES : si l'une échoue, elle est listée
--   dans `indisponibles` (avec le seul code SQLSTATE, jamais une donnée) et
--   l'application la relit par sa porte d'origine — l'erreur réelle s'affiche
--   alors comme avant. La porte ne masque donc jamais un refus : elle ne fait
--   que ne pas s'effondrer.
-- · Une lecture sans donnée (pas d'analyse, pas de paiement) rend `null` ;
--   une lecture non tentée ou en échec est ABSENTE ou listée : l'application
--   distingue « rien » de « inconnu ».

BEGIN;

CREATE OR REPLACE FUNCTION app.get_consultation_workspace(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = app, pg_catalog
AS $$
DECLARE
  c        record;
  sortie   jsonb;
  partie   jsonb;
  indispo  text[] := ARRAY[]::text[];
BEGIN
  -- La porte d'origine journalise l'ouverture de dossier AVANT de lire.
  SELECT * INTO c FROM app.get_consultation(p_id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('consultation', NULL);
  END IF;

  sortie := jsonb_build_object('consultation', to_jsonb(c));

  BEGIN
    sortie := sortie || jsonb_build_object('session_details', app.get_session_details(p_id));
  EXCEPTION WHEN OTHERS THEN
    indispo := array_append(indispo, 'session_details');
    RAISE WARNING 'get_consultation_workspace : session_details indisponible (SQLSTATE %)', SQLSTATE;
  END;

  BEGIN
    SELECT to_jsonb(a) INTO partie FROM app.get_consultation_analysis(p_id) AS a LIMIT 1;
    sortie := sortie || jsonb_build_object('analysis', partie);
  EXCEPTION WHEN OTHERS THEN
    indispo := array_append(indispo, 'analysis');
    RAISE WARNING 'get_consultation_workspace : analysis indisponible (SQLSTATE %)', SQLSTATE;
  END;

  BEGIN
    SELECT to_jsonb(p) INTO partie FROM app.get_consultation_payment(p_id) AS p LIMIT 1;
    sortie := sortie || jsonb_build_object('payment', partie);
  EXCEPTION WHEN OTHERS THEN
    indispo := array_append(indispo, 'payment');
    RAISE WARNING 'get_consultation_workspace : payment indisponible (SQLSTATE %)', SQLSTATE;
  END;

  -- Une séance sans dossier rattaché n'a pas de dossier à lire.
  IF c.patient_id IS NOT NULL THEN
    BEGIN
      sortie := sortie || jsonb_build_object('workspace', app.get_patient_workspace(c.patient_id));
    EXCEPTION WHEN OTHERS THEN
      indispo := array_append(indispo, 'workspace');
      RAISE WARNING 'get_consultation_workspace : workspace indisponible (SQLSTATE %)', SQLSTATE;
    END;
  END IF;

  RETURN sortie || jsonb_build_object('indisponibles', to_jsonb(indispo));
END
$$;

REVOKE ALL ON FUNCTION app.get_consultation_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.get_consultation_workspace(uuid) TO authenticated;

COMMENT ON FUNCTION app.get_consultation_workspace(uuid) IS
  'Ouverture de la consultation en un aller-retour : compose get_consultation, get_session_details, get_consultation_analysis, get_consultation_payment et get_patient_workspace, avec les droits de l''appelante. Une lecture secondaire en échec est listée dans « indisponibles » et relue par sa porte d''origine.';

INSERT INTO app.schema_migrations(version)
VALUES ('231_consultation_workspace')
ON CONFLICT DO NOTHING;

COMMIT;
