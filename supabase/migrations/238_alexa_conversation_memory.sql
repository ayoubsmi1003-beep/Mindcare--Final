-- Alexa v2 (ADR-045): the conversation memory survives screen changes and restarts.
-- No new table: the memory is a key of the turn metadata already written by complete_jarvis_turn.
-- Read only by its author, same conversation, same Algiers day, at most 8 hours old, any page.
BEGIN;
GRANT CREATE ON SCHEMA app TO app_gatekeeper;

CREATE OR REPLACE FUNCTION app.get_alexa_conversation_memory(p_conversation_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=app,pg_catalog AS $$
DECLARE v jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app.jarvis_conversations
   WHERE id=p_conversation_id AND utilisateur_id=auth.uid() AND cabinet_id=app.current_cabinet()) THEN
  RETURN NULL;
 END IF;
 SELECT j.outil->'memoryV2' INTO v
   FROM app.jarvis_messages j
  WHERE j.conversation_id=p_conversation_id AND j.role='jarvis' AND j.outil ? 'memoryV2'
    AND j.created_at>now()-interval '8 hours'
    AND j.created_at>=date_trunc('day',now() AT TIME ZONE 'Africa/Algiers') AT TIME ZONE 'Africa/Algiers'
  ORDER BY j.rang DESC LIMIT 1;
 RETURN v;
END $$;

ALTER FUNCTION app.get_alexa_conversation_memory(uuid) OWNER TO app_gatekeeper;
REVOKE ALL ON FUNCTION app.get_alexa_conversation_memory(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.get_alexa_conversation_memory(uuid) TO authenticated;

REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
NOTIFY pgrst, 'reload schema';
INSERT INTO app.schema_migrations(version) VALUES('238_alexa_conversation_memory') ON CONFLICT DO NOTHING;
COMMIT;
