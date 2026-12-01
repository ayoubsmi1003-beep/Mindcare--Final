-- Migration 238: the memory is read by its author only, whatever the role. Everything is rolled back.
--   docker exec -i mc-p3 psql -v ON_ERROR_STOP=1 -U postgres -d mindcare_eval < scripts/checkpoint-alexa-memory.sql
BEGIN;
DO $$
DECLARE p record; other record; conv uuid; got jsonb; n integer := 0;
BEGIN
 FOR p IN SELECT DISTINCT ON (role) id, role, cabinet_id FROM app.profiles ORDER BY role, id LOOP
  n := n + 1;
  INSERT INTO app.jarvis_conversations(cabinet_id,utilisateur_id) VALUES(p.cabinet_id,p.id) RETURNING id INTO conv;
  INSERT INTO app.jarvis_messages(conversation_id,client_turn_id,role,contenu,outil)
   VALUES(conv,gen_random_uuid(),'jarvis','x',jsonb_build_object('memoryV2',jsonb_build_object('listIds','[]'::jsonb)));
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  SET LOCAL ROLE authenticated;
  got := app.get_alexa_conversation_memory(conv);
  IF got IS NULL THEN RAISE EXCEPTION 'FAIL: % does not read its own memory', p.role; END IF;
  RESET ROLE;
  FOR other IN SELECT id, role FROM app.profiles WHERE id<>p.id LOOP
   PERFORM set_config('request.jwt.claim.sub',other.id::text,true);
   SET LOCAL ROLE authenticated;
   IF app.get_alexa_conversation_memory(conv) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: % reads the memory of %', other.role, p.role; END IF;
   RESET ROLE;
  END LOOP;
  -- An older turn than 8 hours is forgotten.
  UPDATE app.jarvis_messages SET created_at=now()-interval '9 hours' WHERE conversation_id=conv;
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  SET LOCAL ROLE authenticated;
  IF app.get_alexa_conversation_memory(conv) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: stale memory returned'; END IF;
  RESET ROLE;
  RAISE NOTICE 'OK role %', p.role;
 END LOOP;
 IF n < 2 THEN RAISE EXCEPTION 'FAIL: fewer than two roles to test'; END IF;
END $$;
ROLLBACK;
