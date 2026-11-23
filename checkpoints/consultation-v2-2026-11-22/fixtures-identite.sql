-- Fixture de PREUVE, base jetable uniquement (127.0.0.1:55442) — jamais appliquée à une base du cabinet.
-- Complète l'identité professionnelle exigée par app._document_header_missing pour que l'émission soit possible.
UPDATE app.cabinets SET name = COALESCE(NULLIF(btrim(name), ''), 'Cabinet de test'),
  address = COALESCE(NULLIF(btrim(address), ''), 'Alger (adresse de test)'),
  phone = COALESCE(NULLIF(btrim(phone), ''), '0000000000');
UPDATE app.profiles SET
  title = COALESCE(NULLIF(btrim(title), ''), 'Dr'),
  speciality_fr = COALESCE(NULLIF(btrim(speciality_fr), ''), 'Psychiatrie'),
  order_number = COALESCE(NULLIF(btrim(order_number), ''), 'TEST/0000'),
  phone = COALESCE(NULLIF(btrim(phone), ''), '0000000000'),
  signature_block = COALESCE(signature_block, '{}'::jsonb) || CASE WHEN btrim(COALESCE(signature_block->>'full_name_ar','')) = '' THEN '{"full_name_ar":"د. اختبار"}'::jsonb ELSE '{}'::jsonb END
WHERE id = '00000000-0000-0000-0000-0000000000a1';
