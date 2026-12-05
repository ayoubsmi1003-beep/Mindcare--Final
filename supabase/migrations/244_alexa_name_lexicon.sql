-- Alexa v2: audited read gate listing the names of the patients the CALLER may see, so the
-- Alexa server can build an in-memory phonetic index (never sent to a model or a log).
-- Same access rule as app.search_patients for a name list: can_see_admin() + RLS on app.patients
-- (owner: whole cabinet, practitioner: own patients, assistant: whole cabinet), one 'liste' audit row.
-- VOLATILE, not STABLE: the gate writes its audit row, like search_patients.
-- DOWN:
--   BEGIN;
--   DROP FUNCTION IF EXISTS app.alexa_name_lexicon();
--   DELETE FROM app.schema_migrations WHERE version='244_alexa_name_lexicon';
--   NOTIFY pgrst,'reload schema';
--   COMMIT;
BEGIN;
GRANT CREATE ON SCHEMA app TO app_gatekeeper;
CREATE OR REPLACE FUNCTION app.alexa_name_lexicon()
 RETURNS TABLE (patient_id uuid, first_name text, last_name text, archived boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app', 'audit', 'pg_catalog'
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(app.can_see_admin(),false) THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 PERFORM audit.log_read(NULL,'liste');
 -- RLS on app.patients (FORCE, gatekeeper is not BYPASSRLS) narrows further per role.
 RETURN QUERY SELECT p.id, p.first_name::text, p.last_name::text, NOT p.is_active
  FROM app.patients p WHERE p.cabinet_id = app.current_cabinet()
  ORDER BY p.last_name, p.first_name, p.id;
END $function$;

ALTER FUNCTION app.alexa_name_lexicon() OWNER TO app_gatekeeper;
REVOKE ALL ON FUNCTION app.alexa_name_lexicon() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.alexa_name_lexicon() TO authenticated;
REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
INSERT INTO app.schema_migrations(version) VALUES('244_alexa_name_lexicon') ON CONFLICT DO NOTHING;
NOTIFY pgrst,'reload schema';
COMMIT;
