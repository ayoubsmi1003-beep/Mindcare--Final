-- WP-B2c: what the audited reads give the OWNER, compared with direct SQL over the whole table (read as superuser).
-- It proves the counting and filtering, NOT row-level security. Everything is ROLLED BACK (audit rows included; only audit id numbers are consumed).
-- Fails (exit code) on any DIFF or if the assistant check is not as expected. « VIDE » = both sides zero or absent: nothing proven.
--   docker exec -i mc-p3 psql -v ON_ERROR_STOP=1 -U postgres -d mindcare < scripts/checkpoint-alexa-reads.sql
-- Prints counts, amount totals and one consultation date; never a name.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE r(check_name text, gate text, truth text) ON COMMIT DROP;
CREATE TEMP TABLE ids(pid uuid, allergic uuid) ON COMMIT DROP;
INSERT INTO ids SELECT (SELECT patient_id FROM app.consultations GROUP BY patient_id ORDER BY count(*) DESC, patient_id LIMIT 1),
  (SELECT patient_id FROM app.patient_allergy_events ORDER BY patient_id LIMIT 1);
GRANT SELECT ON ids TO authenticated;
GRANT INSERT, SELECT ON r TO authenticated;
SELECT set_config('request.jwt.claim.sub',(SELECT id::text FROM app.profiles WHERE role='owner' ORDER BY id LIMIT 1),true) \g /dev/null

-- 1. What the gates answer, as the owner.
SET LOCAL ROLE authenticated;
INSERT INTO r(check_name,gate) SELECT c.name, (app.query_alexa_records(c.domain,c.spec,now())->>'total')
FROM (VALUES
 ('consultations: all','consultations','{"offset":0,"mode":"count"}'),
 ('consultations: open','consultations','{"offset":0,"mode":"count","status":"open"}'),
 ('consultations: closed','consultations','{"offset":0,"mode":"count","status":"closed"}'),
 ('consultations: unsigned','consultations','{"offset":0,"mode":"count","status":"unsigned"}'),
 ('documents: issued','documents','{"offset":0}'),
 ('documents: voided','documents','{"offset":0,"status":"voided"}'),
 ('documents: draft','documents','{"offset":0,"status":"draft"}'),
 ('documents: ordonnance','documents','{"offset":0,"kind":"ordonnance"}'),
 ('payments: all rows','finance','{"offset":0}'),
 ('payments: pending','finance','{"offset":0,"state":"pending"}'),
 ('payments: collected','finance','{"offset":0,"state":"collected"}')
) c(name,domain,spec);
INSERT INTO r(check_name,gate) SELECT 'agenda: next 364 days, not cancelled',
  app.query_alexa_records('agenda',jsonb_build_object('offset',0,'from',now(),'to',now()+interval '364 days')::text,now())->>'total';
INSERT INTO r(check_name,gate) SELECT 'agenda: past 30 days, no_show',
  app.query_alexa_records('agenda',jsonb_build_object('offset',0,'from',now()-interval '30 days','to',now(),'statuses',jsonb_build_array('no_show'))::text,now())->>'total';
INSERT INTO r(check_name,gate) SELECT 'finance: pending DZD', app.query_alexa_records('finance','{"offset":0,"mode":"totals"}',now())->'totals'->>'pendingDzd';
INSERT INTO r(check_name,gate) SELECT 'finance: collected DZD', app.query_alexa_records('finance','{"offset":0,"mode":"totals"}',now())->'totals'->>'collectedDzd';
INSERT INTO r(check_name,gate) SELECT 'finance: unpriced consultations', app.query_alexa_records('finance','{"offset":0,"mode":"totals"}',now())->'totals'->>'unpriced';
INSERT INTO r(check_name,gate) SELECT 'patient: last consultation is first row',
  (app.query_alexa_records('consultations',jsonb_build_object('offset',0,'patientId',pid)::text,now())->'rows'->0->>'at')::timestamptz::text FROM ids;
INSERT INTO r(check_name,gate) SELECT 'patients: active', app.search_patients('{"mode":"list","population":"active","sort":"name","limit":1,"offset":0}',now())->>'total';
INSERT INTO r(check_name,gate) SELECT 'patients: sex missing', app.search_patients('{"mode":"list","population":"active","sort":"name","limit":1,"offset":0,"filters":[{"field":"sex","op":"missing","value":null}]}',now())->>'total';
INSERT INTO r(check_name,gate) SELECT 'patients: phone missing', app.search_patients('{"mode":"list","population":"active","sort":"name","limit":1,"offset":0,"filters":[{"field":"phone","op":"missing","value":null}]}',now())->>'total';
INSERT INTO r(check_name,gate) SELECT 'patient: allergies', (SELECT count(*) FROM app.list_patient_allergies(allergic))::text FROM ids;
RESET ROLE;

-- 2. The truth, by direct SQL.
UPDATE r SET truth=t.v FROM (VALUES
 ('consultations: all',(SELECT count(*)::text FROM app.consultations)),
 ('consultations: open',(SELECT count(*)::text FROM app.consultations WHERE status::text='open')),
 ('consultations: closed',(SELECT count(*)::text FROM app.consultations WHERE status::text='closed')),
 ('consultations: unsigned',(SELECT count(DISTINCT consultation_id)::text FROM app.clinical_notes WHERE status='draft')),
 ('documents: issued',(SELECT count(*)::text FROM app.documents WHERE status::text='issued')),
 ('documents: voided',(SELECT count(*)::text FROM app.documents WHERE status::text='voided')),
 ('documents: draft',(SELECT count(*)::text FROM app.document_drafts WHERE archived_at IS NULL AND issued_document_id IS NULL)),
 ('documents: ordonnance',(SELECT count(*)::text FROM app.documents WHERE status::text='issued' AND doc_type::text='ordonnance')),
 ('payments: all rows',(SELECT count(*)::text FROM app.payments)),
 ('payments: pending',(SELECT count(*)::text FROM app.payments WHERE collected_at IS NULL)),
 ('payments: collected',(SELECT count(*)::text FROM app.payments WHERE collected_at IS NOT NULL)),
 ('agenda: next 364 days, not cancelled',(SELECT count(*)::text FROM app.appointments WHERE starts_at>=now() AND starts_at<now()+interval '364 days' AND status::text<>'cancelled')),
 ('agenda: past 30 days, no_show',(SELECT count(*)::text FROM app.appointments WHERE starts_at>=now()-interval '30 days' AND starts_at<now() AND status::text='no_show')),
 ('finance: pending DZD',(SELECT coalesce(sum(amount_dzd),0)::text FROM app.payments WHERE collected_at IS NULL)),
 ('finance: collected DZD',(SELECT coalesce(sum(amount_dzd),0)::text FROM app.payments WHERE collected_at IS NOT NULL)),
 ('finance: unpriced consultations',(SELECT count(*)::text FROM app.consultations c WHERE NOT EXISTS(SELECT 1 FROM app.payments p WHERE p.consultation_id=c.id))),
 ('patient: last consultation is first row',(SELECT max(started_at)::text FROM app.consultations, ids WHERE patient_id=ids.pid)),
 ('patients: active',(SELECT count(*)::text FROM app.patients WHERE is_active)),
 ('patients: sex missing',(SELECT count(*)::text FROM app.patients WHERE is_active AND sex IS NULL)),
 ('patients: phone missing',(SELECT count(*)::text FROM app.patients WHERE is_active AND coalesce(phone,'')='')),
 ('patient: allergies',(SELECT count(*)::text FROM app.patient_allergy_events e, ids WHERE e.patient_id=ids.allergic))
) t(n,v) WHERE r.check_name=t.n;
SELECT CASE WHEN gate IS DISTINCT FROM truth THEN 'DIFF' WHEN coalesce(truth,'0')='0' THEN 'VIDE' ELSE 'OK' END AS verdict, check_name, gate, truth FROM r ORDER BY 1,2;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM r WHERE gate IS DISTINCT FROM truth) THEN RAISE EXCEPTION 'FAIL: a read differs from direct SQL'; END IF;
END $$;
-- Evidence for « notes non signées » (campaign truth counts draft notes, the gate counts consultations).
SELECT (SELECT count(*) FROM app.clinical_notes WHERE status='draft') AS draft_notes,
       (SELECT count(DISTINCT consultation_id) FROM app.clinical_notes WHERE status='draft') AS consultations_with_a_draft;

-- 3. The assistant role must be refused clinical reads.
SELECT set_config('request.jwt.claim.sub',(SELECT id::text FROM app.profiles WHERE role='assistant' ORDER BY id LIMIT 1),true) \g /dev/null
DO $$
DECLARE d text; refused text := '';
BEGIN
 IF coalesce(current_setting('request.jwt.claim.sub',true),'')='' THEN RAISE EXCEPTION 'FAIL: no assistant profile'; END IF;
 SET LOCAL ROLE authenticated;
 FOREACH d IN ARRAY ARRAY['consultations','documents','finance','agenda'] LOOP
  BEGIN PERFORM app.query_alexa_records(d, CASE WHEN d='agenda' THEN jsonb_build_object('offset',0,'from',now(),'to',now()+interval '1 day')::text ELSE '{"offset":0}' END, now()); refused := refused||d||'=allowed ';
  EXCEPTION WHEN insufficient_privilege THEN refused := refused||d||'=refused '; END;
 END LOOP;
 RESET ROLE;
 RAISE NOTICE 'assistant: %', refused;
 -- The agenda being allowed proves the identity is valid, so the three refusals come from the role.
 IF refused <> 'consultations=refused documents=refused finance=refused agenda=allowed ' THEN RAISE EXCEPTION 'FAIL: assistant rights'; END IF;
END $$;
ROLLBACK;
