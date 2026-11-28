\set ON_ERROR_STOP on
-- Forward 237 checkpoint. Disposable synthetic cluster only (checkpoint-aftercare.mjs --transport). Everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.ok(c boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF c IS DISTINCT FROM true THEN RAISE EXCEPTION 'Aftercare V2 checkpoint: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.no(command text,code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE command; EXCEPTION WHEN OTHERS THEN IF SQLSTATE=code THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Aftercare V2 checkpoint accepted forbidden command: %',left(command,120); END $$;
CREATE FUNCTION pg_temp.env(kind text,body jsonb,obj uuid DEFAULT gen_random_uuid(),at timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schemaVersion',2,'eventId',gen_random_uuid(),'patientId','b4000000-0000-4000-8000-000000000001','bindingId','b3000000-0000-4000-8000-000000000001','objectId',obj,'version',1,'effectiveAt',to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'emittedAt',to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'source','sanad','correlationId',gen_random_uuid(),'shareState','shared','object',jsonb_build_object('kind',kind,'body',body))
$$;
GRANT EXECUTE ON FUNCTION pg_temp.env(text,jsonb,uuid,timestamptz) TO mindcare_app;

-- Validator: closed bodies.
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20","mood":"great"}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20","score":9}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"mood":"calm"}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20","sleepHours":30}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('adherence','{"treatmentId":"b8000000-0000-4000-8000-000000000001","treatmentVersion":1,"status":"maybe"}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('adverse','{"text":"x","diagnosis":"y"}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20"}','mindcare')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-02-30","mood":"calm"}','sanad')$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20"}','sanad')$q$,'P0001');
-- An empty optional note is harmless and must never stall the patient's queue.
SELECT app.aftercare_validate_body('checkin','{"date":"2026-11-20","mood":"calm","effects":""}','sanad');

-- The treatment the doses refer to is one the clinic published to this binding (doses may only name such a treatment).
INSERT INTO app.aftercare_objects(binding_id,patient_id,cabinet_id,practitioner_id,object_id,source,kind,version,body,share_state,effective_at,approved_by,approved_at)
SELECT b.id,b.patient_id,b.cabinet_id,b.practitioner_id,'b8000000-0000-4000-8000-000000000001','mindcare','treatment',1,'{"name":"Synthetic","dose":"10 mg","status":"active"}','shared',now()-interval '60 days',b.practitioner_id,now()-interval '60 days'
FROM app.aftercare_bindings b WHERE b.id='b3000000-0000-4000-8000-000000000001';

-- Transport ingests 6 weeks of baseline (calm, 7.5 h) then 10 days of decline (difficult, 5 h, missed doses, one effect).
SET LOCAL ROLE mindcare_app;
DO $$ DECLARE i integer; today date=(now() AT TIME ZONE 'Africa/Algiers')::date; BEGIN
 FOR i IN 15..50 LOOP PERFORM app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('checkin',jsonb_build_object('date',(today-i)::text,'mood','calm','emotion','calm','sleepHours',7.5),gen_random_uuid(),now()-make_interval(days=>i))); END LOOP;
 FOR i IN 0..9 LOOP PERFORM app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('checkin',jsonb_build_object('date',(today-i)::text,'mood','difficult','emotion','sad','sleepHours',5,'contextTags',jsonb_build_array('work')),gen_random_uuid(),now()-make_interval(days=>i))); END LOOP;
 FOR i IN 1..3 LOOP PERFORM app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('adherence',jsonb_build_object('treatmentId','b8000000-0000-4000-8000-000000000001','treatmentVersion',1,'scheduledAt',to_char((now()-make_interval(days=>i)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'status','forgotten'))); END LOOP;
 -- The same dose recorded twice (two revisions/objects) counts once.
 PERFORM app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('adherence',jsonb_build_object('treatmentId','b8000000-0000-4000-8000-000000000001','treatmentVersion',1,'scheduledAt',to_char((now()-make_interval(days=>1)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'status','forgotten')));
 PERFORM app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('adverse','{"text":"Synthetic drowsiness in the morning","treatmentId":"b8000000-0000-4000-8000-000000000001"}'));
END $$;
SELECT pg_temp.no($q$SELECT app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('vitals','{"date":"2026-11-20"}'))$q$,'P0001');
-- A dose naming a treatment this clinic never published to the binding is refused.
SELECT pg_temp.no($q$SELECT app.ingest_aftercare_event('b0000000-0000-4000-8000-000000000001',pg_temp.env('adherence',jsonb_build_object('treatmentId','b8000000-0000-4000-8000-0000000000ff','treatmentVersion',1,'scheduledAt','2026-11-20T08:00:00Z','status','taken')))$q$,'P0001');
SELECT pg_temp.no($q$SELECT app.list_aftercare_radar(14)$q$,'42501');
RESET ROLE;

SELECT set_config('v2.audit_before',(SELECT count(*)::text FROM audit.log),true);
-- Doctor: radar ranks the patient with own-baseline reasons; reading it is audited.
SELECT set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE radar AS SELECT * FROM app.list_aftercare_radar(14);
SELECT pg_temp.ok((SELECT count(*) FROM radar)=1,'one linked patient on the radar');
SELECT pg_temp.ok((SELECT 'mood_drop'=ANY(reasons) AND 'sleep_drop'=ANY(reasons) AND 'missed_doses'=ANY(reasons) AND 'effects'=ANY(reasons) AND 'difficult_days'=ANY(reasons) FROM radar),'own-baseline reasons');
SELECT pg_temp.ok((SELECT mood_baseline=3 AND mood_recent=1 AND sleep_baseline=7.5 AND sleep_recent=5 AND doses_missed=3 FROM radar),'own-baseline numbers');
SELECT pg_temp.ok((SELECT jsonb_array_length(mood_trend)=14 AND attention>=10 FROM radar),'14-day trend and attention ordering');
SELECT pg_temp.ok((SELECT NOT ('improving'=ANY(reasons)) FROM radar),'no false improvement');
CREATE TEMP TABLE series AS SELECT app.get_aftercare_series('b2000000-0000-4000-8000-000000000001',30) AS s;
SELECT pg_temp.ok((SELECT jsonb_array_length(s->'days')=30 FROM series),'30 daily points');
SELECT pg_temp.ok((SELECT (s->'days'->-1->>'mood')::integer=1 AND (s->'days'->-1->>'sleep')::numeric=5 FROM series),'today is the patient''s own value');
SELECT pg_temp.ok((SELECT jsonb_array_length(s->'effects')>=1 FROM series),'effects listed');
SELECT pg_temp.ok((SELECT count(*) FROM app.list_aftercare_objects('b2000000-0000-4000-8000-000000000001',50,0) WHERE kind IN ('checkin','adherence'))=0,'patient-file list is not flooded by daily signals');
SELECT pg_temp.no($q$SELECT app.get_aftercare_series('b2000000-0000-4000-8000-0000000000ff',30)$q$,'P0001');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM audit.log)>current_setting('v2.audit_before')::bigint,'radar and series reads are audited');

-- Reception: same cabinet, no clinical access — the radar is empty and the series refused.
SELECT set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000003',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM app.list_aftercare_radar(14))=0,'reception sees no radar row');
SELECT pg_temp.no($q$SELECT app.get_aftercare_series('b2000000-0000-4000-8000-000000000001',30)$q$,'P0001');
RESET ROLE;

-- Practitioner isolation: another practitioner of the same cabinet, then an owner of another cabinet, see nothing.
SELECT set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000002',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM app.list_aftercare_radar(14))=0,'other practitioner sees no radar row');
SELECT pg_temp.no($q$SELECT app.get_aftercare_series('b2000000-0000-4000-8000-000000000001',30)$q$,'P0001');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000004',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM app.list_aftercare_radar(14))=0,'foreign cabinet sees no radar row');
SELECT pg_temp.no($q$SELECT app.get_aftercare_series('b2000000-0000-4000-8000-000000000001',30)$q$,'P0001');
RESET ROLE;
SELECT 'AFTERCARE V2 CHECKPOINT PASS';
ROLLBACK;
