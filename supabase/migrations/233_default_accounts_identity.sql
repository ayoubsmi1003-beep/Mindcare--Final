-- 233_default_accounts_identity — les comptes livrés portent l'identité réelle (ADR-042).
--
-- DOWN:
--   BEGIN;
--   DROP FUNCTION IF EXISTS app.provision_default_accounts(text, text, jsonb);
--   -- 232 rétablie à l'identique : réappliquer le corps de 232 (CREATE + COMMENT + REVOKE).
--   DELETE FROM app.schema_migrations WHERE version = '233_default_accounts_identity';
--   COMMIT;
--
-- 232 créait drlarbi avec full_name 'Dr Larbi' et laissait le cabinet sur les
-- valeurs du seed 015 : `app.provision_document_identity` (225) refusait ensuite
-- (IdentityTransferConflict). Ici, le nom du médecin et la fiche du cabinet
-- viennent de l'identité transmise (comme 084), et le transfert 225 s'exécute
-- dans la même transaction : tout ou rien.

BEGIN;

DROP FUNCTION app.provision_default_accounts(text, text);

CREATE FUNCTION app.provision_default_accounts(
  p_doctor_password    text,
  p_assistant_password text,
  p_identity           jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'app', 'auth', 'pg_catalog'
AS $$
DECLARE
  env             text;
  v_cabinet       uuid;
  v_doctor        uuid;
  v_assistant     uuid;
  n_cabinets      integer;
  n_profils_reels integer;
  j               jsonb := p_identity->'practitioner';
  c               jsonb := p_identity->'cabinet';
BEGIN
  SELECT environment INTO env FROM app.deployment WHERE singleton;
  IF env IS DISTINCT FROM 'self-hosted' THEN
    RAISE EXCEPTION
      'app.provision_default_accounts() refuse hors installation cabinet (self-hosted). '
      'Environnement actuel : %.', COALESCE(env, 'NULL (jamais basculé)');
  END IF;

  SELECT count(*) INTO n_profils_reels FROM app.profiles
    WHERE id NOT IN ('00000000-0000-0000-0000-0000000000a1',
                      '00000000-0000-0000-0000-0000000000a2',
                      '00000000-0000-0000-0000-0000000000a3');
  IF n_profils_reels > 0 THEN
    RAISE EXCEPTION
      'Un compte réel existe déjà — le premier lancement ne peut avoir lieu qu''une fois.';
  END IF;

  SELECT count(*) INTO n_cabinets FROM app.cabinets;
  IF n_cabinets <> 1 THEN
    RAISE EXCEPTION
      'État inattendu : % cabinet(s) au lieu de 1. Provisionnement refusé.', n_cabinets;
  END IF;
  SELECT id INTO v_cabinet FROM app.cabinets FOR UPDATE;

  -- Pas de minimum de 10 (ADR-042) ; 72 octets reste la borne de bcrypt (070).
  IF p_doctor_password IS NULL OR p_assistant_password IS NULL
     OR octet_length(p_doctor_password) NOT BETWEEN 1 AND 72
     OR octet_length(p_assistant_password) NOT BETWEEN 1 AND 72 THEN
    RAISE EXCEPTION 'Le mot de passe doit compter entre 1 et 72 caractères.';
  END IF;

  -- Contrôle minimal ; la validation complète reste celle de 225.
  IF jsonb_typeof(j->'full_name') IS DISTINCT FROM 'string'
     OR btrim(j->>'full_name') = ''
     OR jsonb_typeof(c->'name') IS DISTINCT FROM 'string'
     OR btrim(c->>'name') = '' THEN
    RAISE EXCEPTION 'IdentityTransferIncomplete';
  END IF;

  -- Valeurs brutes : 225 compare à l'identique (IS DISTINCT FROM sans btrim).
  UPDATE app.cabinets
     SET name = c->>'name', address = c->>'address', phone = c->>'phone'
   WHERE id = v_cabinet;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_user_meta_data, is_active, created_at, updated_at)
  VALUES (
    gen_random_uuid(),
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'drlarbi@mindcare.local',
    public.crypt(p_doctor_password, public.gen_salt('bf')),
    now(),
    jsonb_build_object('username', 'drlarbi'),
    true, now(), now())
  RETURNING id INTO v_doctor;

  INSERT INTO app.profiles (id, cabinet_id, role, full_name, is_active)
  VALUES (v_doctor, v_cabinet, 'owner', j->>'full_name', true);

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_user_meta_data, is_active, created_at, updated_at)
  VALUES (
    gen_random_uuid(),
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'admin@mindcare.local',
    public.crypt(p_assistant_password, public.gen_salt('bf')),
    now(),
    jsonb_build_object('username', 'admin'),
    true, now(), now())
  RETURNING id INTO v_assistant;

  INSERT INTO app.profiles (id, cabinet_id, role, full_name, is_active)
  VALUES (v_assistant, v_cabinet, 'assistant', 'Accueil', true);

  -- 225 est SECURITY INVOKER : elle s'exécute ici avec les droits du propriétaire.
  PERFORM app.provision_document_identity(v_doctor, v_cabinet, p_identity);

  RETURN v_doctor;
END;
$$;

COMMENT ON FUNCTION app.provision_default_accounts(text, text, jsonb) IS
  '233 (ADR-042). Premier lancement : fiche du cabinet et nom du médecin depuis '
  'l''identité, crée drlarbi (owner) et admin (assistant), puis transfert 225 '
  'dans la même transaction. Refuse hors self-hosted et tout second appel. '
  'Appelée par le superutilisateur du provisionnement, jamais par un rôle applicatif.';

-- Aucun GRANT (comme 232) : seul le superutilisateur du provisionnement l'appelle.
REVOKE ALL ON FUNCTION app.provision_default_accounts(text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO app.schema_migrations (version) VALUES ('233_default_accounts_identity')
  ON CONFLICT DO NOTHING;

COMMIT;
