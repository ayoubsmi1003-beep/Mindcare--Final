-- ADR-aftercare-master, forward 237 (Aftercare V2, 2026-11-27).
-- 1. The patient's daily signals can reach the clinic: incoming kinds checkin, adherence, adverse.
--    They stay untrusted patient submissions, separate from the official record, like every incoming kind.
-- 2. Two audited clinical READ gates order the doctor's attention; they never diagnose and never write:
--    list_aftercare_radar  — each linked patient against their OWN baseline, with reason codes;
--    get_aftercare_series  — one patient's daily mood/sleep/doses plus the treatment snapshots she was sent.
-- No new table, column, type or enum value. Reception sees nothing: RLS on aftercare_* decides (rule 4).
BEGIN;
GRANT CREATE ON SCHEMA app TO app_gatekeeper;

-- 1a. Body validation for the new kinds; every other kind still goes through the 228 validator.
ALTER FUNCTION app.aftercare_validate_body(text,jsonb,text) RENAME TO aftercare_validate_body_228;
CREATE FUNCTION app.aftercare_validate_body(p_kind text,p_body jsonb,p_source text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,app AS $$
DECLARE k text; item jsonb;
BEGIN
 IF p_source='sanad' AND p_kind IN ('checkin','adherence','adverse') THEN
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>20000 THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
  IF p_kind='checkin' THEN
   IF NOT p_body?'date' OR jsonb_typeof(p_body->'date')<>'string' OR p_body->>'date' !~ '^\d{4}-\d{2}-\d{2}$'
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('date','mood','anxiety','stress','energy','sleepHours','sleepQuality','emotion','intensity','contextTags','effects','note')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   BEGIN PERFORM (p_body->>'date')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'AftercareInvalidBody'; END;
   -- A check-in carries at least one signal besides its date.
   IF NOT p_body ?| ARRAY['mood','anxiety','stress','energy','sleepHours','sleepQuality','emotion','intensity','contextTags','effects','note'] THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'mood' AND (jsonb_typeof(p_body->'mood')<>'string' OR p_body->>'mood' NOT IN ('difficult','mixed','calm')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   FOREACH k IN ARRAY ARRAY['anxiety','stress','energy'] LOOP
    IF p_body?k AND (jsonb_typeof(p_body->k)<>'string' OR p_body->>k NOT IN ('low','medium','high')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   END LOOP;
   IF p_body?'sleepHours' AND (jsonb_typeof(p_body->'sleepHours')<>'number' OR (p_body->>'sleepHours')::numeric NOT BETWEEN 0 AND 24) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'sleepQuality' AND (jsonb_typeof(p_body->'sleepQuality')<>'string' OR p_body->>'sleepQuality' NOT IN ('poor','fair','restful')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'emotion' AND (jsonb_typeof(p_body->'emotion')<>'string' OR p_body->>'emotion' NOT IN ('happy','calm','excited','tired','sad','anxious')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'intensity' AND (jsonb_typeof(p_body->'intensity')<>'number' OR p_body->>'intensity' !~ '^[1-5]$') THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'contextTags' THEN
    IF jsonb_typeof(p_body->'contextTags')<>'array' OR jsonb_array_length(p_body->'contextTags')>6 THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
    FOR item IN SELECT * FROM jsonb_array_elements(p_body->'contextTags') LOOP
     IF jsonb_typeof(item)<>'string' OR item#>>'{}' NOT IN ('work','family','health','social','rest','other') THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
    END LOOP;
   END IF;
   FOREACH k IN ARRAY ARRAY['effects','note'] LOOP
    IF p_body?k AND (jsonb_typeof(p_body->k)<>'string' OR length(p_body->>k)>6000) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   END LOOP;
  ELSIF p_kind='adherence' THEN
   IF NOT p_body?&ARRAY['treatmentId','treatmentVersion','status']
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('treatmentId','treatmentVersion','scheduledAt','status','reason'))
      OR jsonb_typeof(p_body->'treatmentVersion')<>'number' OR p_body->>'treatmentVersion' !~ '^[1-9][0-9]{0,9}$'
      OR jsonb_typeof(p_body->'status')<>'string' OR p_body->>'status' NOT IN ('taken','forgotten','not_taken') THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   PERFORM (p_body->>'treatmentId')::uuid;
   IF p_body?'scheduledAt' THEN
    IF jsonb_typeof(p_body->'scheduledAt')<>'string' OR p_body->>'scheduledAt' !~ '(Z|[+-]\d{2}:\d{2})$' THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
    PERFORM (p_body->>'scheduledAt')::timestamptz;
   END IF;
   IF p_body?'reason' AND (jsonb_typeof(p_body->'reason')<>'string' OR length(p_body->>'reason')>6000) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
  ELSE
   IF NOT p_body?'text' OR jsonb_typeof(p_body->'text')<>'string' OR length(btrim(p_body->>'text')) NOT BETWEEN 1 AND 6000
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('text','treatmentId')) THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
   IF p_body?'treatmentId' THEN PERFORM (p_body->>'treatmentId')::uuid; END IF;
  END IF;
  RETURN;
 END IF;
 PERFORM app.aftercare_validate_body_228(p_kind,p_body,p_source);
END $$;
REVOKE ALL ON FUNCTION app.aftercare_validate_body(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app.aftercare_validate_body(text,jsonb,text) TO app_gatekeeper,aftercare_transport;

-- 1b. Same ingest gate as 227, with the three daily-signal kinds admitted. Owner and grants are preserved by REPLACE.
CREATE OR REPLACE FUNCTION app.ingest_aftercare_event(p_clinic uuid,p_envelope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
DECLARE b app.aftercare_bindings; o app.aftercare_objects; e app.aftercare_events; v_body jsonb; v_object_id uuid; v_event_id uuid; v_request_id uuid; v integer; kind text; state text; h text; outcome text='applied'; effective timestamptz;
BEGIN
 IF jsonb_typeof(p_envelope) IS DISTINCT FROM 'object' OR octet_length(p_envelope::text)>60000 OR NOT p_envelope ?& ARRAY['schemaVersion','eventId','patientId','bindingId','objectId','version','effectiveAt','emittedAt','source','correlationId','shareState','object'] OR (SELECT count(*) FROM jsonb_object_keys(p_envelope))<>12 OR p_envelope->'schemaVersion'<>'2'::jsonb OR p_envelope->>'source'<>'sanad' OR jsonb_typeof(p_envelope->'version')<>'number' OR p_envelope->>'version' !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'AftercareInvalidEnvelope'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_envelope) f WHERE f.key NOT IN ('schemaVersion','version','object') AND jsonb_typeof(f.value)<>'string') THEN RAISE EXCEPTION 'AftercareInvalidEnvelope'; END IF;
 v_event_id=(p_envelope->>'eventId')::uuid; v_request_id=(p_envelope->>'correlationId')::uuid; v_object_id=(p_envelope->>'objectId')::uuid; v=(p_envelope->>'version')::integer;
 IF p_envelope->>'effectiveAt' !~ '(Z|[+-]\d{2}:\d{2})$' OR p_envelope->>'emittedAt' !~ '(Z|[+-]\d{2}:\d{2})$' THEN RAISE EXCEPTION 'AftercareInvalidEnvelope'; END IF;
 effective=(p_envelope->>'effectiveAt')::timestamptz; PERFORM (p_envelope->>'emittedAt')::timestamptz;
 IF jsonb_typeof(p_envelope->'object')<>'object' OR NOT (p_envelope->'object') ?& ARRAY['kind','body'] OR (SELECT count(*) FROM jsonb_object_keys(p_envelope->'object'))<>2 OR jsonb_typeof(p_envelope->'object'->'kind')<>'string' THEN RAISE EXCEPTION 'AftercareInvalidEnvelope'; END IF;
 kind=p_envelope->'object'->>'kind'; v_body=p_envelope->'object'->'body'; state=p_envelope->>'shareState';
 IF kind NOT IN ('journal','preparation','message','report','missionResponse','blueprint','personalEvent','letter','atlas','roomSession','checkin','adherence','adverse') OR state NOT IN ('shared','revoked') THEN RAISE EXCEPTION 'AftercareInvalidKind'; END IF;
 IF state='shared' THEN PERFORM app.aftercare_validate_body(kind,v_body,'sanad'); ELSIF v_body IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'AftercareInvalidBody'; END IF;
 SELECT * INTO b FROM app.aftercare_bindings WHERE id=(p_envelope->>'bindingId')::uuid AND cabinet_id=p_clinic AND portal_patient_id=(p_envelope->>'patientId')::uuid AND revoked_at IS NULL FOR UPDATE;
 IF b.id IS NULL THEN RAISE EXCEPTION 'AftercareUnavailable'; END IF;
 h=encode(sha256(convert_to(p_envelope::text,'UTF8')),'hex');
 SELECT * INTO e FROM app.aftercare_events WHERE id=v_event_id OR (binding_id=b.id AND direction='incoming' AND request_id=v_request_id);
 IF FOUND THEN
  IF e.id<>v_event_id OR e.binding_id<>b.id OR e.direction<>'incoming' OR e.request_id<>v_request_id OR e.digest<>h THEN RAISE EXCEPTION 'AftercareConflict'; END IF;
  RETURN jsonb_build_object('schemaVersion',2,'eventId',v_event_id,'correlationId',v_request_id,'status','duplicate','technicalOnly',true);
 END IF;
 SELECT * INTO o FROM app.aftercare_objects WHERE binding_id=b.id AND source='sanad' AND aftercare_objects.object_id=v_object_id FOR UPDATE;
 IF o.id IS NOT NULL AND o.kind<>kind THEN RAISE EXCEPTION 'AftercareConflict'; END IF;
 IF o.id IS NOT NULL AND v=o.version AND state='shared' AND o.share_state='shared' AND o.body IS DISTINCT FROM v_body THEN RAISE EXCEPTION 'AftercareConflict'; END IF;
 IF state='shared' AND o.id IS NOT NULL AND v<=o.version THEN outcome='stale';
 ELSE
  IF state='shared' AND kind='missionResponse' THEN
   PERFORM 1 FROM app.aftercare_objects WHERE binding_id=b.id AND source='mindcare' AND aftercare_objects.object_id=(v_body->>'missionId')::uuid AND version=(v_body->>'missionVersion')::integer AND aftercare_objects.kind='mission' AND share_state='shared' AND aftercare_objects.body->>'status'='published';
   IF NOT FOUND THEN RAISE EXCEPTION 'AftercareUnavailable'; END IF;
  END IF;
  -- A dose or an effect may only name a treatment this clinic published to this binding (security review 2026-11-27).
  IF state='shared' AND kind IN ('adherence','adverse') AND nullif(v_body->>'treatmentId','') IS NOT NULL THEN
   PERFORM 1 FROM app.aftercare_objects WHERE binding_id=b.id AND source='mindcare' AND aftercare_objects.kind='treatment' AND aftercare_objects.object_id::text=v_body->>'treatmentId';
   IF NOT FOUND THEN RAISE EXCEPTION 'AftercareUnavailable'; END IF;
  END IF;
  INSERT INTO app.aftercare_objects(binding_id,patient_id,cabinet_id,practitioner_id,object_id,source,kind,version,body,share_state,effective_at)
  VALUES(b.id,b.patient_id,b.cabinet_id,b.practitioner_id,v_object_id,'sanad',kind,greatest(v,coalesce(o.version,0)),v_body,state,effective)
  ON CONFLICT(binding_id,source,object_id) DO UPDATE SET version=excluded.version,body=excluded.body,share_state=excluded.share_state,effective_at=excluded.effective_at,read_by=NULL,read_at=NULL,updated_at=now();
 END IF;
 INSERT INTO app.aftercare_events(id,binding_id,patient_id,cabinet_id,practitioner_id,object_id,direction,request_id,digest,envelope,status)
 VALUES(v_event_id,b.id,b.patient_id,b.cabinet_id,b.practitioner_id,v_object_id,'incoming',v_request_id,h,CASE WHEN state='revoked' THEN p_envelope ELSE p_envelope #- '{object,body}' END,outcome);
 RETURN jsonb_build_object('schemaVersion',2,'eventId',v_event_id,'correlationId',v_request_id,'status',outcome,'technicalOnly',true);
END $$;

-- 2a. Radar: one row per linked patient, compared with that patient's own previous weeks only.
-- Each row is an audited read (get_patient). Reasons are codes; the screen words them. `attention` only orders rows.
CREATE FUNCTION app.list_aftercare_radar(p_days integer DEFAULT 14)
RETURNS TABLE(patient_id uuid,first_name text,last_name text,binding_id uuid,last_signal_at timestamptz,checkins_recent integer,checkins_baseline integer,mood_recent numeric,mood_baseline numeric,sleep_recent numeric,sleep_baseline numeric,difficult_recent integer,doses_recorded integer,doses_missed integer,effects_recent integer,unread integer,days_silent integer,mood_trend jsonb,reasons text[],attention numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
#variable_conflict use_column
DECLARE d integer=least(greatest(coalesce(p_days,14),7),30); today date=(now() AT TIME ZONE 'Africa/Algiers')::date; r record; p app.patients; since timestamptz; last_day date;
BEGIN
 since=(today-d+1)::timestamp AT TIME ZONE 'Africa/Algiers';
 FOR r IN SELECT DISTINCT ON (ab.patient_id) ab.id,ab.patient_id FROM app.aftercare_bindings ab WHERE ab.revoked_at IS NULL ORDER BY ab.patient_id,ab.verified_at DESC LOOP
  SELECT * INTO p FROM app.get_patient(r.patient_id);
  CONTINUE WHEN p.id IS NULL;
  patient_id=p.id; first_name=p.first_name; last_name=p.last_name; binding_id=r.id;
  -- One scan of this binding's shared signals (RLS evaluated once per row); every figure below reads from it.
  WITH obj AS MATERIALIZED (SELECT o.kind,o.body,o.effective_at,o.updated_at,o.read_at FROM app.aftercare_objects o WHERE o.binding_id=r.id AND o.source='sanad' AND o.share_state='shared'),
  -- One dose = one (treatment, scheduled time): re-recording it never counts twice.
  dz AS (SELECT DISTINCT ON (obj.body->>'treatmentId',obj.body->>'scheduledAt') obj.body,obj.effective_at FROM obj WHERE obj.kind='adherence' ORDER BY obj.body->>'treatmentId',obj.body->>'scheduledAt',obj.updated_at DESC),
  c AS (SELECT DISTINCT ON (obj.body->>'date') (obj.body->>'date')::date AS day,CASE obj.body->>'mood' WHEN 'difficult' THEN 1 WHEN 'mixed' THEN 2 WHEN 'calm' THEN 3 END AS mood,
         CASE WHEN jsonb_typeof(obj.body->'sleepHours')='number' THEN (obj.body->>'sleepHours')::numeric END AS sleep,obj.body?'effects' AS eff
        FROM obj WHERE obj.kind='checkin' AND (obj.body->>'date')::date>today-56 AND (obj.body->>'date')::date<=today ORDER BY obj.body->>'date',obj.updated_at DESC)
  SELECT (SELECT count(*) FROM c WHERE c.day>today-d),(SELECT count(*) FROM c WHERE c.day<=today-d),
         (SELECT round(avg(c.mood),2) FROM c WHERE c.day>today-d),(SELECT round(avg(c.mood),2) FROM c WHERE c.day<=today-d),
         (SELECT round(avg(c.sleep),1) FROM c WHERE c.day>today-d),(SELECT round(avg(c.sleep),1) FROM c WHERE c.day<=today-d),
         (SELECT count(*) FROM c WHERE c.day>today-d AND c.mood=1),
         (SELECT count(*) FROM c WHERE c.day>today-d AND c.eff)+(SELECT count(*) FROM obj WHERE obj.kind='adverse' AND obj.effective_at>=since),
         (SELECT max((obj.body->>'date')::date) FROM obj WHERE obj.kind='checkin'),
         (SELECT count(*) FROM dz WHERE coalesce((dz.body->>'scheduledAt')::timestamptz,dz.effective_at)>=since),
         (SELECT count(*) FROM dz WHERE dz.body->>'status' IN ('forgotten','not_taken') AND coalesce((dz.body->>'scheduledAt')::timestamptz,dz.effective_at)>=since),
         (SELECT count(*) FROM obj WHERE obj.read_at IS NULL AND obj.kind NOT IN ('checkin','adherence')),
         (SELECT max(obj.effective_at) FROM obj),
         (SELECT jsonb_agg(c2.mood ORDER BY g.day) FROM generate_series(today-13,today,interval '1 day') AS g(day) LEFT JOIN c c2 ON c2.day=g.day::date)
  INTO checkins_recent,checkins_baseline,mood_recent,mood_baseline,sleep_recent,sleep_baseline,difficult_recent,effects_recent,last_day,doses_recorded,doses_missed,unread,last_signal_at,mood_trend;
  days_silent=CASE WHEN last_day IS NULL THEN NULL ELSE today-last_day END;
  reasons=ARRAY[]::text[];
  IF checkins_recent>=3 AND checkins_baseline>=5 AND mood_recent<=mood_baseline-0.4 THEN reasons=array_append(reasons,'mood_drop'); END IF;
  IF difficult_recent>=3 THEN reasons=array_append(reasons,'difficult_days'); END IF;
  IF sleep_recent IS NOT NULL AND sleep_baseline IS NOT NULL AND sleep_recent<=sleep_baseline-1 THEN reasons=array_append(reasons,'sleep_drop'); END IF;
  IF doses_missed>=2 THEN reasons=array_append(reasons,'missed_doses'); END IF;
  IF effects_recent>=1 THEN reasons=array_append(reasons,'effects'); END IF;
  IF checkins_baseline>=5 AND days_silent>=7 THEN reasons=array_append(reasons,'silence'); END IF;
  IF unread>=1 THEN reasons=array_append(reasons,'unread'); END IF;
  IF checkins_recent>=3 AND checkins_baseline>=5 AND mood_recent>=mood_baseline+0.4 THEN reasons=array_append(reasons,'improving'); END IF;
  attention=(CASE WHEN 'mood_drop'=ANY(reasons) THEN 3 ELSE 0 END)+(CASE WHEN 'difficult_days'=ANY(reasons) THEN 3 ELSE 0 END)+(CASE WHEN 'sleep_drop'=ANY(reasons) THEN 2 ELSE 0 END)
   +(CASE WHEN 'missed_doses'=ANY(reasons) THEN 2 ELSE 0 END)+(CASE WHEN 'effects'=ANY(reasons) THEN 2 ELSE 0 END)+(CASE WHEN 'silence'=ANY(reasons) THEN 2 ELSE 0 END)
   +least(unread,10)*0.2-(CASE WHEN 'improving'=ANY(reasons) THEN 0.5 ELSE 0 END);
  RETURN NEXT;
 END LOOP;
END $$;

-- 2b. Series for the mood × treatment chart and the adherence heat-grid of one patient.
CREATE FUNCTION app.get_aftercare_series(p_patient uuid,p_days integer DEFAULT 90) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
DECLARE d integer=least(greatest(coalesce(p_days,90),14),180); today date=(now() AT TIME ZONE 'Africa/Algiers')::date; p app.patients; b uuid; out_days jsonb; out_treatments jsonb; out_effects jsonb;
BEGIN
 SELECT * INTO p FROM app.get_patient(p_patient);
 IF p.id IS NULL THEN RAISE EXCEPTION 'AftercareUnavailable'; END IF;
 SELECT ab.id INTO b FROM app.aftercare_bindings ab WHERE ab.patient_id=p.id AND ab.revoked_at IS NULL ORDER BY ab.verified_at DESC LIMIT 1;
 IF b IS NULL THEN RAISE EXCEPTION 'AftercareUnavailable'; END IF;
 -- One scan of this binding's signals (RLS evaluated once per row), then grouped per Algiers day.
 WITH obj AS MATERIALIZED (SELECT o.kind,o.body,o.effective_at,o.updated_at FROM app.aftercare_objects o WHERE o.binding_id=b AND o.source='sanad' AND o.share_state='shared' AND o.kind IN ('checkin','adherence')),
 c AS (SELECT DISTINCT ON (obj.body->>'date') (obj.body->>'date')::date AS day,CASE obj.body->>'mood' WHEN 'difficult' THEN 1 WHEN 'mixed' THEN 2 WHEN 'calm' THEN 3 END AS mood,obj.body->>'emotion' AS emotion,
   CASE WHEN jsonb_typeof(obj.body->'sleepHours')='number' THEN (obj.body->>'sleepHours')::numeric END AS sleep FROM obj WHERE obj.kind='checkin' ORDER BY obj.body->>'date',obj.updated_at DESC),
 dz AS (SELECT DISTINCT ON (obj.body->>'treatmentId',obj.body->>'scheduledAt') obj.body,obj.effective_at FROM obj WHERE obj.kind='adherence' ORDER BY obj.body->>'treatmentId',obj.body->>'scheduledAt',obj.updated_at DESC),
 a AS (SELECT (coalesce((dz.body->>'scheduledAt')::timestamptz,dz.effective_at) AT TIME ZONE 'Africa/Algiers')::date AS day,count(*) FILTER(WHERE dz.body->>'status'='taken') AS taken,count(*) FILTER(WHERE dz.body->>'status' IN ('forgotten','not_taken')) AS missed FROM dz GROUP BY 1)
 SELECT jsonb_agg(jsonb_build_object('day',g.day::date,'mood',c.mood,'emotion',c.emotion,'sleep',c.sleep,'taken',coalesce(a.taken,0),'missed',coalesce(a.missed,0)) ORDER BY g.day) INTO out_days
 FROM generate_series(today-d+1,today,interval '1 day') AS g(day) LEFT JOIN c ON c.day=g.day::date LEFT JOIN a ON a.day=g.day::date;
 SELECT coalesce(jsonb_agg(jsonb_build_object('objectId',e.object_id,'name',e.envelope#>>'{object,body,name}','dose',e.envelope#>>'{object,body,dose}','status',e.envelope#>>'{object,body,status}','version',(e.envelope->>'version')::integer,'at',e.envelope->>'effectiveAt') ORDER BY e.envelope->>'effectiveAt'),'[]')
 INTO out_treatments FROM app.aftercare_events e WHERE e.binding_id=b AND e.direction='outgoing' AND e.envelope#>>'{object,kind}'='treatment' AND (e.envelope->>'effectiveAt')::timestamptz>=(today-d+1)::timestamp AT TIME ZONE 'Africa/Algiers'-interval '120 days';
 SELECT coalesce(jsonb_agg(jsonb_build_object('at',o.effective_at,'text',coalesce(o.body->>'text',o.body->>'effects'),'treatmentId',o.body->>'treatmentId') ORDER BY o.effective_at DESC),'[]') INTO out_effects
 FROM app.aftercare_objects o WHERE o.binding_id=b AND o.source='sanad' AND o.share_state='shared' AND (o.kind='adverse' OR (o.kind='checkin' AND o.body?'effects')) AND o.effective_at>=(today-d+1)::timestamp AT TIME ZONE 'Africa/Algiers';
 RETURN jsonb_build_object('patientId',p.id,'bindingId',b,'from',today-d+1,'to',today,'days',coalesce(out_days,'[]'),'treatments',out_treatments,'effects',out_effects);
END $$;

-- 2c. The patient-file list (227) keeps its contract but no longer pages through daily signals: they are read in Suivi.
CREATE OR REPLACE FUNCTION app.list_aftercare_objects(p_patient uuid,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS SETOF app.aftercare_objects LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app AS $$
BEGIN
 PERFORM app.get_patient(p_patient);
 RETURN QUERY SELECT o.* FROM app.aftercare_objects o JOIN app.aftercare_bindings b ON b.id=o.binding_id WHERE o.patient_id=p_patient AND b.revoked_at IS NULL AND o.share_state='shared' AND o.kind NOT IN ('checkin','adherence') ORDER BY o.updated_at DESC,o.id LIMIT least(greatest(coalesce(p_limit,25),1),50) OFFSET greatest(coalesce(p_offset,0),0);
END $$;

ALTER FUNCTION app.list_aftercare_radar(integer) OWNER TO app_gatekeeper;
ALTER FUNCTION app.get_aftercare_series(uuid,integer) OWNER TO app_gatekeeper;
REVOKE ALL ON FUNCTION app.list_aftercare_radar(integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION app.get_aftercare_series(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION app.list_aftercare_radar(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION app.get_aftercare_series(uuid,integer) TO authenticated;
REVOKE CREATE ON SCHEMA app FROM app_gatekeeper;
INSERT INTO app.schema_migrations(version) VALUES('237_aftercare_v2_signals') ON CONFLICT DO NOTHING;
COMMIT;
