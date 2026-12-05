-- 245 — Alexa durable turns (ADR-055, docs/alexa/transformation/RELIABILITY_AND_RECOVERY.md §2;
-- the plan called it 240). Owner-approved 2026-12-05.
-- A turn is a job: FIFO per conversation, one running turn per conversation under a lease
-- (lease_owner = server boot id, heartbeat every 10 s, lease 120 s), an event log the client
-- re-attaches to with after_seq. Every write goes through a gate; authenticated only reads its
-- own rows. claim_alexa_turn keeps its signature; it now also answers 'interrupted' for a job
-- whose lease died (same body as 189 otherwise).
-- DOWN:
--   BEGIN;
--   GRANT CREATE ON SCHEMA app TO app_gatekeeper;
--   CREATE OR REPLACE FUNCTION app.claim_alexa_turn(p_conversation_id uuid,p_client_turn_id uuid,p_demande text,p_context text)
--   RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
--   DECLARE c uuid; h app.jarvis_messages%ROWTYPE; j app.jarvis_messages%ROWTYPE; ctx jsonb;
--   BEGIN
--    IF length(p_demande) NOT BETWEEN 1 AND 4000 OR length(p_context)>1000 OR jsonb_typeof(p_context::jsonb)<>'object' THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
--    ctx:=p_context::jsonb;
--    SELECT id INTO c FROM app.jarvis_conversations WHERE id=p_conversation_id AND utilisateur_id=auth.uid() FOR UPDATE;
--    IF c IS NULL THEN RETURN jsonb_build_object('state','unavailable'); END IF;
--    SELECT * INTO h FROM app.jarvis_messages WHERE client_turn_id=p_client_turn_id AND role='humain';
--    IF h.id IS NOT NULL THEN
--     IF h.conversation_id<>c OR h.contenu<>p_demande OR h.outil IS DISTINCT FROM ctx THEN RETURN jsonb_build_object('state','conflict'); END IF;
--     SELECT * INTO j FROM app.jarvis_messages WHERE conversation_id=c AND client_turn_id=p_client_turn_id AND role='jarvis';
--     IF j.id IS NULL THEN RETURN jsonb_build_object('state',CASE WHEN h.created_at<now()-interval '7 minutes' THEN 'interrupted' ELSE 'pending' END); END IF;
--     RETURN jsonb_build_object('state','replay','answer',j.contenu,'metadata',j.outil);
--    END IF;
--    INSERT INTO app.jarvis_messages(conversation_id,client_turn_id,role,contenu,outil) VALUES(c,p_client_turn_id,'humain',p_demande,ctx);
--    UPDATE app.jarvis_conversations SET last_message_at=now() WHERE id=c;
--    RETURN jsonb_build_object('state','claimed');
--   END $$;
--   REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
--   DROP FUNCTION IF EXISTS app.enqueue_alexa_turn(uuid,uuid,uuid,text);
--   DROP FUNCTION IF EXISTS app.lease_next_alexa_turn(uuid,text);
--   DROP FUNCTION IF EXISTS app.heartbeat_alexa_turn(uuid,text,text);
--   DROP FUNCTION IF EXISTS app.append_alexa_turn_event(uuid,text,text,jsonb);
--   DROP FUNCTION IF EXISTS app.finish_alexa_turn(uuid,text,text,text);
--   DROP FUNCTION IF EXISTS app.cancel_alexa_turn(uuid,text);
--   DROP FUNCTION IF EXISTS app.read_alexa_turn_events(uuid,integer);
--   DROP TABLE IF EXISTS app.alexa_turn_events;
--   DROP TABLE IF EXISTS app.alexa_turn_jobs;
--   DELETE FROM app.schema_migrations WHERE version='245_alexa_durable_turns';
--   NOTIFY pgrst,'reload schema';
--   COMMIT;
BEGIN;
GRANT CREATE ON SCHEMA app TO app_gatekeeper;

-- ───────────────────────────────────────────────────────────────────────────
-- 1 · Tables (CHECK constraints, no new enum type)
-- ───────────────────────────────────────────────────────────────────────────
CREATE TABLE app.alexa_turn_jobs (
    client_turn_id        uuid PRIMARY KEY,
    conversation_id       uuid NOT NULL,
    user_id               uuid NOT NULL,
    cabinet_id            uuid NOT NULL,
    seq                   integer NOT NULL CHECK (seq >= 1),
    parent_client_turn_id uuid,
    dialogue_act          text CHECK (length(dialogue_act) <= 40),
    state                 text NOT NULL DEFAULT 'queued'
                          CHECK (state IN ('queued','running','done','failed','cancelled','interrupted')),
    stage                 text CHECK (length(stage) <= 40),
    attempt               integer NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 10),
    lease_owner           text CHECK (length(lease_owner) <= 80),
    heartbeat_at          timestamptz,
    queued_at             timestamptz NOT NULL DEFAULT now(),
    started_at            timestamptz,
    finished_at           timestamptz,
    cancel_reason         text CHECK (cancel_reason IN ('stop','correction','replacement')),
    failure_code          text CHECK (length(failure_code) <= 60),
    CONSTRAINT alexa_turn_jobs_conversation_seq UNIQUE (conversation_id, seq)
);

CREATE TABLE app.alexa_turn_events (
    client_turn_id  uuid NOT NULL REFERENCES app.alexa_turn_jobs(client_turn_id),
    seq             integer NOT NULL CHECK (seq >= 1),
    kind            text NOT NULL CHECK (kind IN ('stage','sentence','proposal','done','progress')),
    payload         jsonb NOT NULL CHECK (octet_length(payload::text) <= 16000),
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (client_turn_id, seq)
);

ALTER TABLE app.alexa_turn_jobs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.alexa_turn_jobs   FORCE  ROW LEVEL SECURITY;
ALTER TABLE app.alexa_turn_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.alexa_turn_events FORCE  ROW LEVEL SECURITY;

-- Default privileges (001) would grant full DML to authenticated: reads only, writes via gates.
REVOKE ALL ON app.alexa_turn_jobs, app.alexa_turn_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON app.alexa_turn_jobs, app.alexa_turn_events TO authenticated;
GRANT INSERT, UPDATE ON app.alexa_turn_jobs TO app_gatekeeper;
GRANT INSERT ON app.alexa_turn_events TO app_gatekeeper;

-- app_gatekeeper is a member of authenticated: the read policies bind the gates too, so a gate
-- only ever sees and writes the caller's own turns.
CREATE POLICY alexa_turn_jobs_owner_read ON app.alexa_turn_jobs FOR SELECT TO authenticated
    USING (user_id = auth.uid() AND cabinet_id = app.current_cabinet());
CREATE POLICY alexa_turn_jobs_gate_insert ON app.alexa_turn_jobs FOR INSERT TO app_gatekeeper
    WITH CHECK (user_id = auth.uid() AND cabinet_id = app.current_cabinet());
CREATE POLICY alexa_turn_jobs_gate_update ON app.alexa_turn_jobs FOR UPDATE TO app_gatekeeper
    USING (user_id = auth.uid() AND cabinet_id = app.current_cabinet())
    WITH CHECK (user_id = auth.uid() AND cabinet_id = app.current_cabinet());
CREATE POLICY alexa_turn_events_owner_read ON app.alexa_turn_events FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM app.alexa_turn_jobs j WHERE j.client_turn_id = alexa_turn_events.client_turn_id));
CREATE POLICY alexa_turn_events_gate_insert ON app.alexa_turn_events FOR INSERT TO app_gatekeeper
    WITH CHECK (EXISTS (SELECT 1 FROM app.alexa_turn_jobs j WHERE j.client_turn_id = alexa_turn_events.client_turn_id));

CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON app.alexa_turn_jobs
    FOR EACH ROW EXECUTE FUNCTION audit.track();

-- ───────────────────────────────────────────────────────────────────────────
-- 2 · Gates — périmètre · verrou · transition · écriture · trace (trg_audit)
-- A live lease: state running, heartbeat within 120 s.
-- ───────────────────────────────────────────────────────────────────────────
CREATE FUNCTION app.enqueue_alexa_turn(p_client_turn_id uuid, p_conversation_id uuid,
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

CREATE FUNCTION app.lease_next_alexa_turn(p_conversation_id uuid, p_lease_owner text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE c uuid; t app.alexa_turn_jobs%ROWTYPE;
BEGIN
 IF p_conversation_id IS NULL OR length(p_lease_owner) NOT BETWEEN 1 AND 80 THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 SELECT id INTO c FROM app.jarvis_conversations
  WHERE id=p_conversation_id AND utilisateur_id=auth.uid() AND cabinet_id=app.current_cabinet() FOR UPDATE;
 IF c IS NULL THEN RETURN NULL; END IF;
 -- A dead lease (no heartbeat for 120 s, or another boot) is interrupted before anything runs.
 UPDATE app.alexa_turn_jobs SET state='interrupted', finished_at=now()
  WHERE conversation_id=c AND state='running'
    AND (heartbeat_at IS NULL OR heartbeat_at < now()-interval '120 seconds' OR lease_owner IS DISTINCT FROM p_lease_owner);
 IF EXISTS (SELECT 1 FROM app.alexa_turn_jobs WHERE conversation_id=c AND state='running') THEN RETURN NULL; END IF;
 SELECT * INTO t FROM app.alexa_turn_jobs WHERE conversation_id=c AND state='queued' ORDER BY seq LIMIT 1 FOR UPDATE;
 IF t.client_turn_id IS NULL THEN RETURN NULL; END IF;
 UPDATE app.alexa_turn_jobs SET state='running', started_at=now(), heartbeat_at=now(), lease_owner=p_lease_owner
  WHERE client_turn_id=t.client_turn_id RETURNING * INTO t;
 RETURN jsonb_build_object('clientTurnId',t.client_turn_id,'seq',t.seq,'attempt',t.attempt,
   'parentClientTurnId',t.parent_client_turn_id,'dialogueAct',t.dialogue_act,'state',t.state);
END $$;

CREATE FUNCTION app.heartbeat_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_stage text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
BEGIN
 IF length(p_stage) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
 UPDATE app.alexa_turn_jobs SET heartbeat_at=now(), stage=coalesce(p_stage,stage)
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
    AND heartbeat_at >= now()-interval '120 seconds';
 RETURN FOUND;
END $$;

CREATE FUNCTION app.append_alexa_turn_event(p_client_turn_id uuid, p_lease_owner text, p_kind text, p_payload jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('stage','sentence','proposal','done','progress') OR p_payload IS NULL
    OR octet_length(p_payload::text) > 16000 THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 -- The job row lock serialises appends of one turn: event seq stays gapless.
 PERFORM 1 FROM app.alexa_turn_jobs
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
    AND heartbeat_at >= now()-interval '120 seconds' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(max(seq),0)+1 INTO n FROM app.alexa_turn_events WHERE client_turn_id=p_client_turn_id;
 INSERT INTO app.alexa_turn_events(client_turn_id,seq,kind,payload) VALUES(p_client_turn_id,n,p_kind,p_payload);
 RETURN n;
END $$;

CREATE FUNCTION app.finish_alexa_turn(p_client_turn_id uuid, p_lease_owner text, p_state text, p_failure_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('done','failed') OR length(p_failure_code) NOT BETWEEN 1 AND 60
    OR (p_state='done' AND p_failure_code IS NOT NULL) THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 UPDATE app.alexa_turn_jobs SET state=p_state, failure_code=p_failure_code, finished_at=now()
  WHERE client_turn_id=p_client_turn_id AND state='running' AND lease_owner=p_lease_owner
    AND heartbeat_at >= now()-interval '120 seconds';
 RETURN FOUND;
END $$;

CREATE FUNCTION app.cancel_alexa_turn(p_client_turn_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
BEGIN
 IF p_reason IS NULL OR p_reason NOT IN ('stop','correction','replacement') THEN
  RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023';
 END IF;
 UPDATE app.alexa_turn_jobs SET state='cancelled', cancel_reason=p_reason, finished_at=now()
  WHERE client_turn_id=p_client_turn_id AND state IN ('queued','running');
 RETURN FOUND;
END $$;

CREATE FUNCTION app.read_alexa_turn_events(p_client_turn_id uuid, p_after_seq integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE t app.alexa_turn_jobs%ROWTYPE;
BEGIN
 IF p_after_seq IS NULL OR p_after_seq < 0 THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM app.alexa_turn_jobs WHERE client_turn_id=p_client_turn_id;
 IF t.client_turn_id IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('state',t.state,'stage',t.stage,'attempt',t.attempt,'events',coalesce(
   (SELECT jsonb_agg(jsonb_build_object('seq',e.seq,'kind',e.kind,'payload',e.payload) ORDER BY e.seq)
      FROM (SELECT * FROM app.alexa_turn_events WHERE client_turn_id=t.client_turn_id AND seq>p_after_seq
             ORDER BY seq LIMIT 200) e),'[]'::jsonb));
END $$;

ALTER FUNCTION app.enqueue_alexa_turn(uuid,uuid,uuid,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.lease_next_alexa_turn(uuid,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.heartbeat_alexa_turn(uuid,text,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.append_alexa_turn_event(uuid,text,text,jsonb) OWNER TO app_gatekeeper;
ALTER FUNCTION app.finish_alexa_turn(uuid,text,text,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.cancel_alexa_turn(uuid,text) OWNER TO app_gatekeeper;
ALTER FUNCTION app.read_alexa_turn_events(uuid,integer) OWNER TO app_gatekeeper;
REVOKE ALL ON FUNCTION app.enqueue_alexa_turn(uuid,uuid,uuid,text), app.lease_next_alexa_turn(uuid,text),
  app.heartbeat_alexa_turn(uuid,text,text), app.append_alexa_turn_event(uuid,text,text,jsonb),
  app.finish_alexa_turn(uuid,text,text,text), app.cancel_alexa_turn(uuid,text),
  app.read_alexa_turn_events(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.enqueue_alexa_turn(uuid,uuid,uuid,text), app.lease_next_alexa_turn(uuid,text),
  app.heartbeat_alexa_turn(uuid,text,text), app.append_alexa_turn_event(uuid,text,text,jsonb),
  app.finish_alexa_turn(uuid,text,text,text), app.cancel_alexa_turn(uuid,text),
  app.read_alexa_turn_events(uuid,integer) TO authenticated;

-- ───────────────────────────────────────────────────────────────────────────
-- 3 · claim_alexa_turn: same signature and body as 189 except the marked line
-- ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app.claim_alexa_turn(p_conversation_id uuid,p_client_turn_id uuid,p_demande text,p_context text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE c uuid; h app.jarvis_messages%ROWTYPE; j app.jarvis_messages%ROWTYPE; ctx jsonb;
BEGIN
 IF length(p_demande) NOT BETWEEN 1 AND 4000 OR length(p_context)>1000 OR jsonb_typeof(p_context::jsonb)<>'object' THEN RAISE EXCEPTION 'Invalid turn' USING ERRCODE='22023'; END IF;
 ctx:=p_context::jsonb;
 SELECT id INTO c FROM app.jarvis_conversations WHERE id=p_conversation_id AND utilisateur_id=auth.uid() FOR UPDATE;
 IF c IS NULL THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT * INTO h FROM app.jarvis_messages WHERE client_turn_id=p_client_turn_id AND role='humain';
 IF h.id IS NOT NULL THEN
  IF h.conversation_id<>c OR h.contenu<>p_demande OR h.outil IS DISTINCT FROM ctx THEN RETURN jsonb_build_object('state','conflict'); END IF;
  SELECT * INTO j FROM app.jarvis_messages WHERE conversation_id=c AND client_turn_id=p_client_turn_id AND role='jarvis';
  -- 245: a durable job that is interrupted, or running without a heartbeat for 120 s, is interrupted.
  IF j.id IS NULL THEN RETURN jsonb_build_object('state',CASE WHEN h.created_at<now()-interval '7 minutes' OR EXISTS(SELECT 1 FROM app.alexa_turn_jobs t WHERE t.client_turn_id=p_client_turn_id AND (t.state='interrupted' OR (t.state='running' AND t.heartbeat_at<now()-interval '120 seconds'))) THEN 'interrupted' ELSE 'pending' END); END IF;
  RETURN jsonb_build_object('state','replay','answer',j.contenu,'metadata',j.outil);
 END IF;
 INSERT INTO app.jarvis_messages(conversation_id,client_turn_id,role,contenu,outil) VALUES(c,p_client_turn_id,'humain',p_demande,ctx);
 UPDATE app.jarvis_conversations SET last_message_at=now() WHERE id=c;
 RETURN jsonb_build_object('state','claimed');
END $$;

REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
INSERT INTO app.schema_migrations(version) VALUES('245_alexa_durable_turns') ON CONFLICT DO NOTHING;
NOTIFY pgrst,'reload schema';
COMMIT;
