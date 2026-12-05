-- 246 — Alexa durable turns: fencing token (security review of 245, BLOCKING: double execution).
-- 245 checked a lease by (client_turn_id, lease_owner) only: after a restart under the same boot id,
-- a stalled attempt-1 worker could heartbeat, append and finish the attempt-2 run. The attempt
-- number is now the fencing token: heartbeat/append/finish require attempt = p_attempt.
-- Events carry their attempt; seq stays gapless per turn across attempts, and the re-attach read
-- returns only the CURRENT attempt's events. enqueue: the parent must be a turn of the same
-- conversation and user (RLS), else the generic error.
-- DOWN:
--   BEGIN;
--   GRANT CREATE ON SCHEMA app TO app_gatekeeper;
--   DROP FUNCTION app.heartbeat_alexa_turn(uuid,text,integer,text);
--   DROP FUNCTION app.append_alexa_turn_event(uuid,text,integer,text,jsonb);
--   DROP FUNCTION app.finish_alexa_turn(uuid,text,integer,text,text);
--   ALTER TABLE app.alexa_turn_events DROP COLUMN attempt;
--   CREATE FUNCTION app.heartbeat_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_stage text DEFAULT NULL)
--   RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
--   BEGIN
--    IF length(p_stage) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
--    UPDATE app.alexa_turn_jobs SET heartbeat_at=now(), stage=coalesce(p_stage,stage)
--     WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
--       AND heartbeat_at >= now()-interval '120 seconds';
--    RETURN FOUND;
--   END $$;
--   CREATE FUNCTION app.append_alexa_turn_event(p_client_turn_id uuid, p_lease_owner text, p_kind text, p_payload jsonb)
--   RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
--   DECLARE n integer;
--   BEGIN
--    IF p_kind IS NULL OR p_kind NOT IN ('stage','sentence','proposal','done','progress') OR p_payload IS NULL
--       OR octet_length(p_payload::text) > 16000 THEN
--     RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
--    END IF;
--    PERFORM 1 FROM app.alexa_turn_jobs
--     WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
--       AND heartbeat_at >= now()-interval '120 seconds' FOR UPDATE;
--    IF NOT FOUND THEN RETURN NULL; END IF;
--    SELECT coalesce(max(seq),0)+1 INTO n FROM app.alexa_turn_events WHERE client_turn_id=p_client_turn_id;
--    INSERT INTO app.alexa_turn_events(client_turn_id,seq,kind,payload) VALUES(p_client_turn_id,n,p_kind,p_payload);
--    RETURN n;
--   END $$;
--   CREATE FUNCTION app.finish_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_state text, p_failure_code text DEFAULT NULL)
--   RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
--   BEGIN
--    IF p_state IS NULL OR p_state NOT IN ('done','failed') OR length(p_failure_code) NOT BETWEEN 1 AND 60
--       OR (p_state='done' AND p_failure_code IS NOT NULL) THEN
--     RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
--    END IF;
--    UPDATE app.alexa_turn_jobs SET state=p_state, failure_code=p_failure_code, finished_at=now()
--     WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
--       AND heartbeat_at >= now()-interval '120 seconds';
--    RETURN FOUND;
--   END $$;
--   ALTER FUNCTION app.heartbeat_alexa_turn(uuid,text,text) OWNER TO app_gatekeeper;
--   ALTER FUNCTION app.append_alexa_turn_event(uuid,text,text,jsonb) OWNER TO app_gatekeeper;
--   ALTER FUNCTION app.finish_alexa_turn(uuid,text,text,text) OWNER TO app_gatekeeper;
--   REVOKE ALL ON FUNCTION app.heartbeat_alexa_turn(uuid,text,text), app.append_alexa_turn_event(uuid,text,text,jsonb),
--     app.finish_alexa_turn(uuid,text,text,text) FROM PUBLIC;
--   GRANT EXECUTE ON FUNCTION app.heartbeat_alexa_turn(uuid,text,text), app.append_alexa_turn_event(uuid,text,text,jsonb),
--     app.finish_alexa_turn(uuid,text,text,text) TO authenticated;
--   -- enqueue_alexa_turn and read_alexa_turn_events: re-run their CREATE OR REPLACE bodies from 245 §2
--   -- (identical text, without the 246-marked lines).
--   REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
--   DELETE FROM app.schema_migrations WHERE version='246_alexa_turn_fencing';
--   NOTIFY pgrst,'reload schema';
--   COMMIT;
BEGIN;
GRANT CREATE ON SCHEMA app TO app_gatekeeper;

-- 1 · Events carry the attempt that wrote them.
ALTER TABLE app.alexa_turn_events ADD COLUMN attempt integer CHECK (attempt BETWEEN 1 AND 10);
UPDATE app.alexa_turn_events e SET attempt = j.attempt FROM app.alexa_turn_jobs j WHERE j.client_turn_id = e.client_turn_id;
ALTER TABLE app.alexa_turn_events ALTER COLUMN attempt SET NOT NULL;

-- 2 · Fenced writer gates (nothing calls the 245 signatures yet).
DROP FUNCTION app.heartbeat_alexa_turn(uuid,text,text);
DROP FUNCTION app.append_alexa_turn_event(uuid,text,text,jsonb);
DROP FUNCTION app.finish_alexa_turn(uuid,text,text,text);

CREATE FUNCTION app.heartbeat_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_attempt integer, p_stage text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
BEGIN
 IF p_attempt IS NULL OR length(p_stage) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
 UPDATE app.alexa_turn_jobs SET heartbeat_at=now(), stage=coalesce(p_stage,stage)
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner AND attempt=p_attempt
    AND heartbeat_at >= now()-interval '120 seconds';
 RETURN FOUND;
END $$;

CREATE FUNCTION app.append_alexa_turn_event(p_client_turn_id uuid, p_lease_owner text, p_attempt integer, p_kind text, p_payload jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_attempt IS NULL OR p_kind IS NULL OR p_kind NOT IN ('stage','sentence','proposal','done','progress') OR p_payload IS NULL
    OR octet_length(p_payload::text) > 16000 THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 -- The job row lock serialises appends of one turn: event seq stays gapless across attempts.
 PERFORM 1 FROM app.alexa_turn_jobs
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner AND attempt=p_attempt
    AND heartbeat_at >= now()-interval '120 seconds' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(max(seq),0)+1 INTO n FROM app.alexa_turn_events WHERE client_turn_id=p_client_turn_id;
 INSERT INTO app.alexa_turn_events(client_turn_id,seq,attempt,kind,payload) VALUES(p_client_turn_id,n,p_attempt,p_kind,p_payload);
 RETURN n;
END $$;

CREATE FUNCTION app.finish_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_attempt integer, p_state text, p_failure_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
BEGIN
 IF p_attempt IS NULL OR p_state IS NULL OR p_state NOT IN ('done','failed') OR length(p_failure_code) NOT BETWEEN 1 AND 60
    OR (p_state='done' AND p_failure_code IS NOT NULL) THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 UPDATE app.alexa_turn_jobs SET state=p_state, failure_code=p_failure_code, finished_at=now()
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner AND attempt=p_attempt
    AND heartbeat_at >= now()-interval '120 seconds';
 RETURN FOUND;
END $$;

ALTER FUNCTION app.heartbeat_alexa_turn(uuid,text,integer,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.append_alexa_turn_event(uuid,text,integer,text,jsonb) OWNER TO app_gatekeeper;
ALTER FUNCTION app.finish_alexa_turn(uuid,text,integer,text,text) OWNER TO app_gatekeeper;
REVOKE ALL ON FUNCTION app.heartbeat_alexa_turn(uuid,text,integer,text), app.append_alexa_turn_event(uuid,text,integer,text,jsonb),
  app.finish_alexa_turn(uuid,text,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.heartbeat_alexa_turn(uuid,text,integer,text), app.append_alexa_turn_event(uuid,text,integer,text,jsonb),
  app.finish_alexa_turn(uuid,text,integer,text,text) TO authenticated;

-- 3 · Re-attach reads the current attempt only. Same body as 245 except the marked line.
CREATE OR REPLACE FUNCTION app.read_alexa_turn_events(p_client_turn_id uuid, p_after_seq integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE t app.alexa_turn_jobs%ROWTYPE;
BEGIN
 IF p_after_seq IS NULL OR p_after_seq < 0 THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM app.alexa_turn_jobs WHERE client_turn_id=p_client_turn_id;
 IF t.client_turn_id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('state',t.state,'stage',t.stage,'attempt',t.attempt,'events',coalesce(
   (SELECT jsonb_agg(jsonb_build_object('seq',e.seq,'kind',e.kind,'payload',e.payload) ORDER BY e.seq)
      FROM (SELECT * FROM app.alexa_turn_events WHERE client_turn_id=t.client_turn_id AND seq>p_after_seq
              AND attempt=t.attempt   -- 246
             ORDER BY seq LIMIT 200) e),'[]'::jsonb));
END $$;

-- 4 · enqueue: the parent is a turn of the same conversation and user. Same body as 245 except the marked lines.
CREATE OR REPLACE FUNCTION app.enqueue_alexa_turn(p_client_turn_id uuid, p_conversation_id uuid,
    p_parent uuid DEFAULT NULL, p_dialogue_act text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE c uuid; t app.alexa_turn_jobs%ROWTYPE; n integer;
BEGIN
 IF p_client_turn_id IS NULL OR p_conversation_id IS NULL OR p_parent = p_client_turn_id
    OR length(p_dialogue_act) NOT BETWEEN 1 AND 40 THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 -- Serialises every enqueue of the conversation: seq stays gapless (no SEQUENCE).
 SELECT id INTO c FROM app.jarvis_conversations
  WHERE id=p_conversation_id AND utilisateur_id=auth.uid() AND cabinet_id=app.current_cabinet() FOR UPDATE;
 IF c IS NULL THEN RAISE EXCEPTION 'Turn unavailable' USING ERRCODE='42501'; END IF;
 -- 246: RLS limits the lookup to the caller's turns; absent, foreign or other conversation = same error.
 IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app.alexa_turn_jobs WHERE client_turn_id=p_parent AND conversation_id=c) THEN
  RAISE EXCEPTION 'Turn unavailable' USING ERRCODE='42501';
 END IF;
 SELECT * INTO t FROM app.alexa_turn_jobs WHERE client_turn_id=p_client_turn_id FOR UPDATE;
 IF t.client_turn_id IS NOT NULL THEN
  IF t.conversation_id<>c THEN RAISE EXCEPTION 'Turn unavailable' USING ERRCODE='42501'; END IF;
  -- Restart (§3): the client re-submits an interrupted id; it runs again as attempt + 1.
  IF t.state='interrupted' THEN
   UPDATE app.alexa_turn_jobs SET state='queued', attempt=t.attempt+1, stage=NULL, lease_owner=NULL,
          heartbeat_at=NULL, started_at=NULL, finished_at=NULL, queued_at=now()
    WHERE client_turn_id=p_client_turn_id RETURNING * INTO t;
  END IF;
  RETURN jsonb_build_object('seq',t.seq,'state',t.state);
 END IF;
 SELECT coalesce(max(seq),0)+1 INTO n FROM app.alexa_turn_jobs WHERE conversation_id=c;
 INSERT INTO app.alexa_turn_jobs(client_turn_id,conversation_id,user_id,cabinet_id,seq,parent_client_turn_id,dialogue_act)
 VALUES(p_client_turn_id,c,auth.uid(),app.current_cabinet(),n,p_parent,p_dialogue_act)
 ON CONFLICT (client_turn_id) DO NOTHING RETURNING * INTO t;
 -- Conflict with a row the caller cannot see = another user's id: same answer as "absent".
 IF t.client_turn_id IS NULL THEN RAISE EXCEPTION 'Turn unavailable' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('seq',t.seq,'state',t.state);
END $$;

REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
INSERT INTO app.schema_migrations(version) VALUES('246_alexa_turn_fencing') ON CONFLICT DO NOTHING;
NOTIFY pgrst,'reload schema';
COMMIT;
