-- Checkpoint 245 — Alexa durable turns. Run as postgres:
--   docker exec -i mc-p3 psql -U postgres -d <db> -v ON_ERROR_STOP=1 -f - < scripts/checkpoint-alexa-durable-turns.sql
-- Everything happens in one transaction that ROLLS BACK. Output: check names and booleans only.
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE ck(n serial, name text, ok boolean);
DO $$
DECLARE
  own uuid; asst uuid; cab uuid;
  conv uuid := gen_random_uuid(); conv2 uuid := gen_random_uuid();
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); t3 uuid := gen_random_uuid(); t4 uuid := gen_random_uuid(); conv3 uuid := gen_random_uuid();
  r jsonb; b boolean; i integer; e1 text; e2 text; err boolean;
  names text[] := '{}'; oks boolean[] := '{}';
BEGIN
  SELECT id, cabinet_id INTO own, cab FROM app.profiles WHERE role='owner' AND is_active ORDER BY id LIMIT 1;
  SELECT id INTO asst FROM app.profiles WHERE role='assistant' AND is_active AND cabinet_id=cab ORDER BY id LIMIT 1;
  names := names || 'fixture: owner and assistant found'::text; oks := oks || (own IS NOT NULL AND asst IS NOT NULL);
  INSERT INTO app.jarvis_conversations(id,cabinet_id,utilisateur_id) VALUES(conv,cab,own),(conv2,cab,asst),(conv3,cab,own);

  -- ── owner ────────────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claim.sub', own::text, true);
  PERFORM set_config('role', 'authenticated', true);
  names := names || 'claim t2 before enqueue'::text;
  oks := oks || ((app.claim_alexa_turn(conv,t2,'checkpoint','{}')->>'state') = 'claimed');

  names := names || 'enqueue 3 turns -> seq 1,2,3'::text;
  oks := oks || ((app.enqueue_alexa_turn(t1,conv)->>'seq')='1' AND (app.enqueue_alexa_turn(t2,conv,t1,'follow_up')->>'seq')='2'
                 AND (app.enqueue_alexa_turn(t3,conv)->>'seq')='3');
  r := app.enqueue_alexa_turn(t1,conv);
  names := names || 'enqueue same id twice -> same row'::text;
  oks := oks || (r->>'seq'='1' AND r->>'state'='queued' AND (SELECT count(*) FROM app.alexa_turn_jobs WHERE conversation_id=conv)=3);

  r := app.lease_next_alexa_turn(conv,'bootA');
  names := names || 'lease gives turn 1'::text; oks := oks || ((r->>'clientTurnId')::uuid = t1);
  names := names || 'lease refuses turn 2 while 1 runs'::text; oks := oks || (app.lease_next_alexa_turn(conv,'bootA') IS NULL);

  names := names || 'heartbeat: other lease owner false'::text; oks := oks || (NOT app.heartbeat_alexa_turn(t1,'bootB',1,'plan'));
  names := names || 'heartbeat: lease owner true'::text; oks := oks || app.heartbeat_alexa_turn(t1,'bootA',1,'plan');
  names := names || 'append: other lease owner refused'::text; oks := oks || (app.append_alexa_turn_event(t1,'bootB',1,'sentence','{"t":"x"}') IS NULL);
  names := names || 'append: lease owner seq 1,2,3'::text;
  oks := oks || (app.append_alexa_turn_event(t1,'bootA',1,'stage','{"s":"plan"}')=1
                 AND app.append_alexa_turn_event(t1,'bootA',1,'sentence','{"t":"a"}')=2
                 AND app.append_alexa_turn_event(t1,'bootA',1,'sentence','{"t":"b"}')=3);
  r := app.read_alexa_turn_events(t1,1);
  names := names || 'read after seq 1 -> only 2,3'::text;
  oks := oks || (r->>'state'='running' AND r->>'stage'='plan'
                 AND (SELECT array_agg((x->>'seq')::int ORDER BY o) FROM jsonb_array_elements(r->'events') WITH ORDINALITY a(x,o)) = ARRAY[2,3]);

  err := false;
  BEGIN PERFORM app.append_alexa_turn_event(t1,'bootA',1,'sentence',jsonb_build_object('t',repeat('x',16001)));
  EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'payload over 16000 bytes refused'::text; oks := oks || err;

  names := names || 'finish: other lease owner false'::text; oks := oks || (NOT app.finish_alexa_turn(t1,'bootB',1,'done'));
  names := names || 'finish: lease owner true'::text; oks := oks || app.finish_alexa_turn(t1,'bootA',1,'done');
  names := names || 'append after finish refused'::text; oks := oks || (app.append_alexa_turn_event(t1,'bootA',1,'done','{}') IS NULL);
  r := app.lease_next_alexa_turn(conv,'bootA');
  names := names || 'after finish, lease gives turn 2'::text; oks := oks || ((r->>'clientTurnId')::uuid = t2);

  -- simulated dead lease (superuser bypasses RLS)
  PERFORM set_config('role', 'postgres', true);
  UPDATE app.alexa_turn_jobs SET heartbeat_at = now() - interval '5 minutes' WHERE client_turn_id=t2;
  PERFORM set_config('role', 'authenticated', true);
  names := names || 'claim_alexa_turn: stale running job -> interrupted'::text;
  oks := oks || ((app.claim_alexa_turn(conv,t2,'checkpoint','{}')->>'state') = 'interrupted');
  names := names || 'heartbeat on expired lease false'::text; oks := oks || (NOT app.heartbeat_alexa_turn(t2,'bootA',1));
  r := app.lease_next_alexa_turn(conv,'bootA');
  names := names || 'expired turn interrupted, next lease gives turn 3'::text;
  oks := oks || ((r->>'clientTurnId')::uuid = t3 AND (SELECT state FROM app.alexa_turn_jobs WHERE client_turn_id=t2)='interrupted');
  r := app.enqueue_alexa_turn(t2,conv);
  names := names || 're-enqueue interrupted -> queued, attempt 2'::text;
  oks := oks || (r->>'state'='queued' AND (SELECT attempt FROM app.alexa_turn_jobs WHERE client_turn_id=t2)=2);
  names := names || 'lease refuses queued turn 2 while turn 3 runs live'::text; oks := oks || (app.lease_next_alexa_turn(conv,'bootA') IS NULL);

  -- 246 · fencing: reviewer scenario (same boot id, attempt 1 stalls, attempt 2 leased)
  PERFORM app.enqueue_alexa_turn(t4,conv3);
  r := app.lease_next_alexa_turn(conv3,'bootA');
  names := names || 'fencing: lease returns attempt 1'::text; oks := oks || ((r->>'clientTurnId')::uuid = t4 AND r->>'attempt'='1');
  names := names || 'fencing: attempt 1 appends seq 1'::text; oks := oks || (app.append_alexa_turn_event(t4,'bootA',1,'sentence','{"t":"old"}')=1);
  PERFORM set_config('role', 'postgres', true);
  UPDATE app.alexa_turn_jobs SET heartbeat_at = now() - interval '200 seconds' WHERE client_turn_id=t4;
  PERFORM set_config('role', 'authenticated', true);
  names := names || 'fencing: stale lease interrupted'::text;
  -- gate call and state read in separate statements: one statement keeps one snapshot.
  b := app.lease_next_alexa_turn(conv3,'bootA') IS NULL;
  oks := oks || (b AND (SELECT state FROM app.alexa_turn_jobs WHERE client_turn_id=t4)='interrupted');
  PERFORM app.enqueue_alexa_turn(t4,conv3);
  r := app.lease_next_alexa_turn(conv3,'bootA');
  names := names || 'fencing: requeued turn leased as attempt 2'::text; oks := oks || ((r->>'clientTurnId')::uuid = t4 AND r->>'attempt'='2');
  names := names || 'fencing: stale attempt-1 heartbeat refused'::text; oks := oks || (NOT app.heartbeat_alexa_turn(t4,'bootA',1));
  names := names || 'fencing: stale attempt-1 append refused'::text; oks := oks || (app.append_alexa_turn_event(t4,'bootA',1,'sentence','{"t":"x"}') IS NULL);
  names := names || 'fencing: stale attempt-1 finish refused'::text; oks := oks || (NOT app.finish_alexa_turn(t4,'bootA',1,'done'));
  names := names || 'fencing: attempt 2 heartbeat ok, append seq 2 (gapless across attempts)'::text;
  oks := oks || (app.heartbeat_alexa_turn(t4,'bootA',2,'plan') AND app.append_alexa_turn_event(t4,'bootA',2,'sentence','{"t":"new"}')=2);
  r := app.read_alexa_turn_events(t4,0);
  names := names || 'fencing: read returns current attempt only'::text;
  oks := oks || (r->>'attempt'='2' AND jsonb_array_length(r->'events')=1 AND (r->'events'->0->>'seq')='2');
  names := names || 'fencing: attempt 2 finishes'::text;
  b := app.finish_alexa_turn(t4,'bootA',2,'done');
  oks := oks || (b AND (SELECT state FROM app.alexa_turn_jobs WHERE client_turn_id=t4)='done');

  -- 246 · parent must be a turn of the same conversation and user
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),gen_random_uuid()); e2 := 'none'; EXCEPTION WHEN OTHERS THEN e2 := SQLSTATE || SQLERRM; END;
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),conv3,gen_random_uuid()); e1 := 'none'; EXCEPTION WHEN OTHERS THEN e1 := SQLSTATE || SQLERRM; END;
  names := names || 'parent: absent parent = generic error'::text; oks := oks || (e1 <> 'none' AND e1 = e2);
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),conv3,t1); e1 := 'none'; EXCEPTION WHEN OTHERS THEN e1 := SQLSTATE || SQLERRM; END;
  names := names || 'parent: other conversation = generic error'::text; oks := oks || (e1 = e2);
  names := names || 'parent: same conversation accepted'::text;
  oks := oks || ((app.enqueue_alexa_turn(gen_random_uuid(),conv3,t4)->>'seq')='2');

  -- direct DML refused for authenticated
  err := false; BEGIN INSERT INTO app.alexa_turn_jobs(client_turn_id,conversation_id,user_id,cabinet_id,seq) VALUES(gen_random_uuid(),conv,own,cab,99);
  EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct INSERT jobs refused'::text; oks := oks || err;
  err := false; BEGIN UPDATE app.alexa_turn_jobs SET stage='x' WHERE client_turn_id=t3; EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct UPDATE jobs refused'::text; oks := oks || err;
  err := false; BEGIN DELETE FROM app.alexa_turn_jobs WHERE client_turn_id=t3; EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct DELETE jobs refused'::text; oks := oks || err;
  err := false; BEGIN INSERT INTO app.alexa_turn_events(client_turn_id,seq,kind,payload) VALUES(t3,1,'stage','{}'); EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct INSERT events refused'::text; oks := oks || err;
  err := false; BEGIN UPDATE app.alexa_turn_events SET payload='{}' WHERE client_turn_id=t1; EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct UPDATE events refused'::text; oks := oks || err;
  err := false; BEGIN DELETE FROM app.alexa_turn_events WHERE client_turn_id=t1; EXCEPTION WHEN OTHERS THEN err := true; END;
  names := names || 'direct DELETE events refused'::text; oks := oks || err;

  -- ── another user (assistant) ─────────────────────────────────────────────
  PERFORM set_config('request.jwt.claim.sub', asst::text, true);
  names := names || 'assistant: read owner turn -> null'::text; oks := oks || (app.read_alexa_turn_events(t1) IS NULL);
  names := names || 'assistant: sees no job/event rows'::text;
  oks := oks || ((SELECT count(*) FROM app.alexa_turn_jobs WHERE conversation_id=conv)=0 AND (SELECT count(*) FROM app.alexa_turn_events)=0);
  names := names || 'assistant: cancel owner turn false'::text; oks := oks || (NOT app.cancel_alexa_turn(t3,'stop'));
  names := names || 'assistant: heartbeat/append/finish owner turn refused'::text;
  oks := oks || (NOT app.heartbeat_alexa_turn(t3,'bootA',1) AND app.append_alexa_turn_event(t3,'bootA',1,'stage','{}') IS NULL
                 AND NOT app.finish_alexa_turn(t3,'bootA',1,'done'));
  names := names || 'assistant: lease owner conversation -> null'::text; oks := oks || (app.lease_next_alexa_turn(conv,'bootA') IS NULL);
  BEGIN PERFORM app.enqueue_alexa_turn(t1,conv2); e1 := 'none'; EXCEPTION WHEN OTHERS THEN e1 := SQLSTATE || SQLERRM; END;
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),gen_random_uuid()); e2 := 'none'; EXCEPTION WHEN OTHERS THEN e2 := SQLSTATE || SQLERRM; END;
  names := names || 'assistant: reuse owner id = same error as absent'::text; oks := oks || (e1 <> 'none' AND e1 = e2);
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),conv2,t1); e1 := 'none'; EXCEPTION WHEN OTHERS THEN e1 := SQLSTATE || SQLERRM; END;
  names := names || 'assistant: owner turn as parent = same error as absent'::text; oks := oks || (e1 = e2);
  names := names || 'assistant: owner conversation = same error as absent'::text;
  BEGIN PERFORM app.enqueue_alexa_turn(gen_random_uuid(),conv); e1 := 'none'; EXCEPTION WHEN OTHERS THEN e1 := SQLSTATE || SQLERRM; END;
  oks := oks || (e1 = e2);

  -- ── owner again ──────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claim.sub', own::text, true);
  names := names || 'owner: cancel running turn 3'::text; oks := oks || app.cancel_alexa_turn(t3,'stop');
  names := names || 'owner: cancelled turn no longer heartbeats'::text; oks := oks || (NOT app.heartbeat_alexa_turn(t3,'bootA',1));

  PERFORM set_config('role', 'postgres', true);
  names := names || 'no DELETE privilege (authenticated, app_gatekeeper)'::text;
  oks := oks || NOT (has_table_privilege('authenticated','app.alexa_turn_jobs','DELETE') OR has_table_privilege('app_gatekeeper','app.alexa_turn_jobs','DELETE')
                  OR has_table_privilege('authenticated','app.alexa_turn_events','DELETE') OR has_table_privilege('app_gatekeeper','app.alexa_turn_events','DELETE'));
  names := names || 'RLS enabled and forced on both tables'::text;
  oks := oks || (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN ('app.alexa_turn_jobs'::regclass,'app.alexa_turn_events'::regclass));
  names := names || 'trg_audit wrote rows for the jobs'::text;
  oks := oks || ((SELECT count(*) FROM audit.log WHERE table_name='alexa_turn_jobs' AND actor_id=own AND (new_values->>'conversation_id')::uuid=conv) >= 3);

  FOR i IN 1..array_length(names,1) LOOP INSERT INTO ck(name,ok) VALUES(names[i],oks[i]); END LOOP;
END $$;
SELECT n, name, ok FROM ck ORDER BY n;
SELECT CASE WHEN bool_and(ok) THEN 'VERT' ELSE 'ROUGE' END AS verdict, count(*) FILTER (WHERE ok) AS passed, count(*) AS total FROM ck;
ROLLBACK;
