-- 248 — Alexa: a long live turn is never 'interrupted' (owner Q8, 2026-12-05: correctness over speed).
-- 245's claim_alexa_turn answered 'interrupted' for any turn older than 7 minutes, even one whose durable
-- job still heartbeats every 10 s; a re-submission would then restart it as attempt + 1 beside the live run.
-- Same signature and body as 245 except the marked line: a job heartbeating within 120 s answers 'pending'.
-- DOWN: re-run the claim_alexa_turn block of 245, then
--   DELETE FROM app.schema_migrations WHERE version='248_alexa_claim_live_turn';
BEGIN;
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
  -- 248: a job still heartbeating (within 120 s) is live however old the turn is: 'pending', never 'interrupted'.
  IF j.id IS NULL THEN RETURN jsonb_build_object('state',CASE WHEN EXISTS(SELECT 1 FROM app.alexa_turn_jobs t WHERE t.client_turn_id=p_client_turn_id AND t.state IN ('queued','running') AND t.heartbeat_at>=now()-interval '120 seconds') THEN 'pending' WHEN h.created_at<now()-interval '7 minutes' OR EXISTS(SELECT 1 FROM app.alexa_turn_jobs t WHERE t.client_turn_id=p_client_turn_id AND (t.state='interrupted' OR (t.state='running' AND t.heartbeat_at<now()-interval '120 seconds'))) THEN 'interrupted' ELSE 'pending' END); END IF;
  RETURN jsonb_build_object('state','replay','answer',j.contenu,'metadata',j.outil);
 END IF;
 INSERT INTO app.jarvis_messages(conversation_id,client_turn_id,role,contenu,outil) VALUES(c,p_client_turn_id,'humain',p_demande,ctx);
 UPDATE app.jarvis_conversations SET last_message_at=now() WHERE id=c;
 RETURN jsonb_build_object('state','claimed');
END $$;

INSERT INTO app.schema_migrations(version) VALUES('248_alexa_claim_live_turn') ON CONFLICT DO NOTHING;
NOTIFY pgrst,'reload schema';
COMMIT;
