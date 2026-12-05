-- Migration 244: app.alexa_name_lexicon gives each role exactly the patients app.search_patients
-- gives it (population 'all'), writes ONE 'liste' audit row per call, and refuses a role without
-- patient access (no row, no audit). Everything is ROLLED BACK. Prints counts only, never a name.
--   docker exec -i mc-p3 psql -v ON_ERROR_STOP=1 -U postgres -d mindcare < scripts/checkpoint-alexa-name-lexicon.sql
BEGIN;
SET LOCAL statement_timeout='60s';
-- Fixture inside this rolled-back transaction (rule 8): five patients assigned to one practitioner, so the
-- practitioner case cannot pass on 0 = 0 = 0 (the eval data assigns nobody to a practitioner).
UPDATE app.patients SET practitioner_id=(SELECT id FROM app.profiles WHERE role='practitioner' ORDER BY id LIMIT 1)
 WHERE id IN (SELECT id FROM app.patients ORDER BY id LIMIT 5)
   AND EXISTS (SELECT 1 FROM app.profiles WHERE role='practitioner');
DO $$
DECLARE p record; got integer; arch integer; via_search integer; truth integer; truth_arch integer; a0 integer; a1 integer; tested text := '';
BEGIN
 FOR p IN SELECT DISTINCT ON (role) id, role, cabinet_id FROM app.profiles ORDER BY role, id LOOP
  SELECT count(*) INTO a0 FROM audit.log WHERE actor_id=p.id AND table_name='patients' AND changed_fields=ARRAY['liste'];
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  SET LOCAL ROLE authenticated;
  IF p.role IN ('owner','practitioner','assistant') THEN
   SELECT count(*), count(*) FILTER (WHERE archived) INTO got, arch FROM app.alexa_name_lexicon();
   via_search := (app.search_patients('{"mode":"count","population":"all"}',now())->>'total')::integer;
   RESET ROLE;
   SELECT count(*), count(*) FILTER (WHERE NOT is_active) INTO truth, truth_arch FROM app.patients
    WHERE cabinet_id=p.cabinet_id AND (p.role<>'practitioner' OR practitioner_id=p.id);
   SELECT count(*) INTO a1 FROM audit.log WHERE actor_id=p.id AND table_name='patients' AND changed_fields=ARRAY['liste'];
   RAISE NOTICE '% : lexicon=% search_patients=% direct=% archived=%/% audit+%', p.role, got, via_search, truth, arch, truth_arch, a1-a0;
   IF got<>via_search OR got<>truth OR arch<>truth_arch THEN RAISE EXCEPTION 'FAIL: % sees a different set', p.role; END IF;
   IF a1-a0<>1 THEN RAISE EXCEPTION 'FAIL: % call wrote % audit rows', p.role, a1-a0; END IF;
   IF got=0 THEN RAISE EXCEPTION 'FAIL: % sees nothing, nothing proven', p.role; END IF;
  ELSE
   BEGIN
    SELECT count(*) INTO got FROM app.alexa_name_lexicon();
    RAISE EXCEPTION 'FAIL: % read % names', p.role, got;
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
   RESET ROLE;
   SELECT count(*) INTO a1 FROM audit.log WHERE actor_id=p.id AND table_name='patients' AND changed_fields=ARRAY['liste'];
   IF a1<>a0 THEN RAISE EXCEPTION 'FAIL: refused call left an audit row'; END IF;
   RAISE NOTICE '% : refused (42501), 0 rows, audit+0', p.role;
  END IF;
  tested := tested || p.role || ' ';
 END LOOP;
 -- No identity at all.
 PERFORM set_config('request.jwt.claim.sub','',true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM app.alexa_name_lexicon(); RAISE EXCEPTION 'FAIL: anonymous call allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 IF tested NOT LIKE '%owner%' OR tested NOT LIKE '%assistant%' OR tested NOT LIKE '%patient%' THEN RAISE EXCEPTION 'FAIL: roles missing (%)', tested; END IF;
 RAISE NOTICE 'VERDICT OK — roles tested: %+ no identity', tested;
END $$;
ROLLBACK;
