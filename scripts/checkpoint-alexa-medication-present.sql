-- Migration 247: medication 'present' on app.search_patients. For the owner, present + missing = all
-- active patients and present = a direct count of active patients with an active treatment; every role
-- refused for 'missing' is refused for 'present' with the same SQLSTATE. ROLLED BACK. Counts only.
--   docker exec -i mc-p3 psql -v ON_ERROR_STOP=1 -U postgres -d <db> < scripts/checkpoint-alexa-medication-present.sql
BEGIN;
SET LOCAL statement_timeout='600s';
DO $$
DECLARE p record; pres integer; miss integer; total integer; truth integer; st_p text; st_m text; tested text := '';
BEGIN
 FOR p IN SELECT DISTINCT ON (role) id, role, cabinet_id FROM app.profiles ORDER BY role, id LOOP
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  SET LOCAL ROLE authenticated;
  IF p.role='owner' THEN
   pres  := (app.search_patients('{"mode":"count","filters":[{"field":"medication","op":"present","value":null}]}',now())->>'total')::integer;
   miss  := (app.search_patients('{"mode":"count","filters":[{"field":"medication","op":"missing","value":null}]}',now())->>'total')::integer;
   total := (app.search_patients('{"mode":"count"}',now())->>'total')::integer;
   RESET ROLE;
   SELECT count(*) INTO truth FROM app.patients pt WHERE pt.cabinet_id=p.cabinet_id AND pt.is_active
    AND EXISTS(SELECT 1 FROM app.patient_treatments t WHERE t.patient_id=pt.id AND t.status='active');
   RAISE NOTICE 'owner : present=% missing=% all_active=% direct_present=%', pres, miss, total, truth;
   IF pres+miss<>total THEN RAISE EXCEPTION 'FAIL: present+missing<>all active'; END IF;
   IF pres<>truth THEN RAISE EXCEPTION 'FAIL: present<>direct count'; END IF;
   IF pres=0 OR miss=0 THEN RAISE EXCEPTION 'FAIL: a side is empty, nothing proven'; END IF;
  ELSE
   st_p := 'allowed'; st_m := 'allowed';
   BEGIN PERFORM app.search_patients('{"mode":"count","filters":[{"field":"medication","op":"present","value":null}]}',now());
   EXCEPTION WHEN OTHERS THEN st_p := SQLSTATE; END;
   BEGIN PERFORM app.search_patients('{"mode":"count","filters":[{"field":"medication","op":"missing","value":null}]}',now());
   EXCEPTION WHEN OTHERS THEN st_m := SQLSTATE; END;
   RESET ROLE;
   RAISE NOTICE '% : present=% missing=%', p.role, st_p, st_m;
   IF st_p<>st_m OR st_p<>'42501' THEN RAISE EXCEPTION 'FAIL: % not refused alike', p.role; END IF;
  END IF;
  tested := tested || p.role || ' ';
 END LOOP;
 IF tested NOT LIKE '%owner%' OR tested NOT LIKE '%assistant%' THEN RAISE EXCEPTION 'FAIL: roles missing (%)', tested; END IF;
 RAISE NOTICE 'VERDICT OK — roles tested: %', tested;
END $$;
ROLLBACK;
