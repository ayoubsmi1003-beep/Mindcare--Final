# Proposition — phrases-types et modèles de note en base

**Statut : proposition, aucune migration écrite (règle 9 : la table n'est ni dans `01-SCHEMA.md` ni dans un ADR).**
Décision à prendre par la praticienne / le responsable technique.

## Pourquoi
Les phrases de la praticienne vivent aujourd'hui dans `localStorage` (clé `mindcare.cockpit.favoris`, 20 par rubrique, 140 caractères) :
perdues si le profil du navigateur est effacé, non partagées entre les deux postes du cabinet, absentes des sauvegardes du cabinet.

## Table proposée
`app.note_phrases` — une ligne par phrase ; `kind = 'phrase' | 'template'`.

| Colonne | Type | Note |
|---|---|---|
| `id` | uuid PK | |
| `cabinet_id` | uuid NOT NULL | `app.current_cabinet()`, jamais fourni par l'appelant |
| `practitioner_id` | uuid NOT NULL | `auth.uid()` |
| `kind` | text CHECK | `phrase` ou `template` |
| `field` | text CHECK nullable | `subjective/objective/assessment/plan` ; NULL pour un modèle complet |
| `label` | text | titre court (modèles) |
| `body` | text | phrase ou, pour un modèle, JSON des 4 rubriques |
| `position` | integer | ordre choisi par la praticienne |
| `use_count` | integer | pour remonter les plus utilisées |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | pas de `DELETE` (règle 3) |

Variables autorisées : `{prenom}`, `{date}`, `{age}` — résolues à l'insertion depuis la séance réelle, jamais de valeur factice.

## Sécurité (règles 3, 4, 5)
- RLS : lecture/écriture uniquement pour `practitioner_id = auth.uid()` ; l'assistante n'a aucun accès.
- Aucune écriture directe : portes `app.save_note_phrase`, `app.reorder_note_phrases`, `app.archive_note_phrase`, `app.bump_note_phrase_use` — périmètre · verrou · transition · écriture · trace (§5 de `CLAUDE.md`).
- Trace d'audit via `trg_audit` (013). Pas de donnée patient dans une phrase : validation côté porte (longueur, pas de motif identifiant évident), mais la responsabilité reste à la praticienne.
- Lecture par `app.list_note_phrases()` (porte), pas de `SELECT` direct.

## Côté application
Aujourd'hui `NotesStructurees.tsx` lit et écrit `localStorage` directement (fonctions `lireFavoris` / `memoriser` / `retirer`). Le passage en base demande d'extraire une interface `StockagePhrases` (lire, ajouter, retirer, réordonner) avec deux adaptateurs : `localStorage` (repli hors ligne) et `DbPort`. **Cette extraction n'est pas faite dans ce lot** : elle n'a de sens qu'une fois la décision prise. Un export/import JSON permettrait de migrer les phrases existantes.

## Ce que ça coûte
1 migration (table + RLS + 4 portes + audit), 1 adaptateur, tests RLS pour les 3 rôles. Le travail de l'écran Consultation **ne dépend pas** de cette décision.
