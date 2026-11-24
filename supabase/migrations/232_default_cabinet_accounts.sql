-- 232_default_cabinet_accounts — les deux comptes livrés d'un cabinet neuf (ADR-042).
--
-- DOWN:
--   BEGIN;
--   DROP FUNCTION IF EXISTS app.provision_default_accounts(text, text);
--   DELETE FROM app.schema_migrations WHERE version = '232_default_cabinet_accounts';
--   COMMIT;
--
-- Décision de la titulaire (ADR-042) : un cabinet neuf part avec `drlarbi`
-- (owner, le médecin) et `admin` (assistant, l'accueil). Elle a renoncé au
-- minimum de 10 caractères pour CES DEUX comptes seulement ; la borne haute
-- de 72 octets (bcrypt, 070) reste. Les mots de passe ne figurent pas ici :
-- ce sont des paramètres.
--
-- Même patron que 084 : refusée hors self-hosted, exécutable une seule fois.
-- Appelée par le superutilisateur du provisionnement (premier lancement). Même insertion que
-- `app.manage_assistant_account` (178) : courriel interne `<login>@mindcare.local`
-- jamais envoyé, `username` dans `raw_user_meta_data`. La trace passe par les
-- déclencheurs trg_audit existants — aucun mécanisme parallèle.

BEGIN;

CREATE OR REPLACE FUNCTION app.provision_default_accounts(
  p_doctor_password    text,
  p_assistant_password text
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
  VALUES (v_doctor, v_cabinet, 'owner', 'Dr Larbi', true);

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

  RETURN v_doctor;
END;
$$;

COMMENT ON FUNCTION app.provision_default_accounts(text, text) IS
  '232 (ADR-042). Premier lancement : crée drlarbi (owner) et admin (assistant) '
  'dans le cabinet unique. Refuse hors self-hosted, et refuse un second appel '
  'une fois un compte réel créé. Appelée par le superutilisateur du '
  'provisionnement au premier lancement, jamais par un rôle applicatif.';

-- Aucun GRANT, pas même à mindcare_app : seul le superutilisateur du
-- provisionnement (Electron, premier lancement) l'appelle. Aucune route HTTP ne
-- peut l'atteindre.
REVOKE ALL ON FUNCTION app.provision_default_accounts(text, text)
  FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO app.schema_migrations (version) VALUES ('232_default_cabinet_accounts')
  ON CONFLICT DO NOTHING;

COMMIT;
