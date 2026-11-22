# Refonte de l'écran Consultation v2 — rapport (partiel, honnête)

**Date :** 2026-11-22 · **Branche :** `claude/consultation-screen-redesign-6b24d7` · pas de push.
**Preuve :** build de production isolé (`MINDCARE_LIVE_CHECK=1`, port 3102) sur une base jetable PostgreSQL 16 (conteneur `mindcare-consult-v2`, port 55442, migrations 000→230, patiente synthétique Nadia Belkacem). Un clone de `mindcare_analyse` (1 558 patients / 7 571 consultations, migrations jusqu'à 209) a été restauré dans le même conteneur à la demande de l'utilisateur ; les migrations 210→226 y sont appliquées, **la 227 a échoué** (rôle `aftercare_transport` existant) : ce clone n'a pas servi aux captures. Rien n'a été écrit dans `mc-p3`.

## Ce que l'exploration a corrigé dans le brief
- **Mojibake `Â·`** : absent du code actuel. Il vient d'un ancien `PanneauHistorique.tsx` (commit `e7b2bbf2`, double-encodage), retiré le 29/10. Les captures du brief viennent d'un vieux build qui tourne encore. Garde ajouté : `tests/unit/aucun-mojibake-source.test.ts`.
- **Bandeau « DONNÉES FICTIVES »** : non rendu dans ce dépôt (retiré le 28/10). **Mode nuit** : `MODE_SEANCE.md` est périmé, aucune page ne passe `modeSeance`.
- **Dossier patient** : lu au montage en un seul appel (décision V11) ; les analyses peuvent s'appuyer dessus sans lecture de plus.

## DONE (prouvé)
| Point | Preuve |
|---|---|
| Éditeur en héros : la note démarre vers y≈430 à 1366×768 (616 avant), zone ≈ 380 px à 1920 | captures `apres/seance-*.png` |
| Nom de la patiente dans l'en-tête, praticienne citée à part | `apres/seance-1366.png` |
| Phrases-types visibles, en puces colorées par rubrique, ajout en ligne (fin du `<details>`) | `apres/seance-1920.png` |
| Raccourcis Ctrl+1…4 (rubriques), Ctrl+S (enregistrer), Ctrl+Entrée (terminer, confirmation conservée) | code ; **non exercés au navigateur** |
| Recherche de médicaments : résultats conservés pendant la frappe, nom brut sur plusieurs lignes, pastilles dosage/forme, nom choisi lisible en entier | `parcours-impression.mjs` : « para » → 50 lignes, 0 ligne tronquée, `PARAGRIPPE cp` entier |
| Imprimer sans quitter la note : menu (5 types) → panneau coulissant → document créé tout de suite → recherche → retour à la note intacte | `parcours-impression.mjs` 7/7, captures `apres-p6/` |
| 0 lecture `list_patient_documents` au montage | idem |
| Rail : séances précédentes en lignes compactes, **aucune lecture automatique** (16 RPC → 0 à l'ouverture) | code + capture ; non mesuré par comptage réseau |
| `truncate` retirés du rail (nom de traitement, focus de séance) | code |
| Menu `/` dans la note (filtre sans accents, ↑↓ Entrée Échap, superposé en haut de la zone, visible à 1366×768) ; mes phrases d'abord (par usage), puis pistes fixes, puis modèles | `parcours-phrases.mjs` 9/9, `parcours-seances.mjs` |
| Ctrl+Maj+F : le texte sélectionné devient une phrase | idem |
| Gestionnaire « Mes phrases et modèles » : créer / modifier / réordonner / supprimer, modèles S+O+E+C, export JSON, import (fusion sans doublon), compteur d'usage | idem (création de modèle + export) ; import non exercé au navigateur |
| Variables `{prenom}` `{date}` `{age}` résolues depuis la séance réelle (`{age}` reste visible si inconnu) | test navigateur « Nadia revue … le 23/11/2026 » + `tests/unit/phrases.test.ts` (8 tests) |
| Phrases conservées après rechargement ; migration des anciens favoris `mindcare.cockpit.favoris` | test navigateur + test unitaire de migration |
| Séances du rail : détail chargé au clic seulement ; « Reprendre le plan » / « Copier <rubrique> » insèrent dans la note via l'autosave | `parcours-seances.mjs` |
| Doublon d'état d'enregistrement supprimé dans la note (la barre le porte) | code |
| `tsc --noEmit`, ESLint des fichiers touchés | verts |
| 28 tests unitaires liés au cockpit + garde mojibake | verts |

## NEW
`BoutonImprimer.tsx` (menu + panneau en portail), `docs/consultation-redesign-v2/{REPORT,PROPOSITION-PHRASES-EN-BASE}.md`, `tests/unit/aucun-mojibake-source.test.ts`, `checkpoints/consultation-v2-2026-11-22/{lib.mjs,capture-avant.mjs,parcours-impression.mjs}` et captures `apres/`, `apres-p3/`, `apres-p6/`.

## CHANGED
`page.tsx`, `NotesStructurees`, `BarreConsultation`, `BandeauPatient`, `CockpitHeader`, `RailContexte`, `FocusSeance`, `CarteSeancePasse` / `PanneauHistorique` (mode `compact`), `Onglets` (`PanneauOnglet compact`), `DocumentWorkspace` (props `embedded`, `autoNew`), `MedicationRows`, `use-recherche-instantanee.ts`, `tokens.css` (blocs doc2 médicaments + panneau), i18n (`consultation-cockpit.ts`, `prescription-simple.ts`).

## DELETED
Rien.

## NOT DONE (écart avec le brief — à reprendre)
- **Phrases en base** : elles restent dans `localStorage` (par poste) ; la proposition est écrite, **décision à prendre**. Pas d'interface `StockagePhrases` extraite tant que la décision n'est pas prise (`stockageLocal` est le seul adaptateur).
- **Tiroir patient à onglets** (Aperçu · Séances · Traitements · Échelles), panneau d'analyse (mini-courbes, alertes), **palette d'actions** (Ctrl+Maj+P), **onglet Séances précédentes en maître/détail** avec recherche, filtre de période et comparaison. Seuls la liste compacte et la reprise dans le rail sont faites.
- **Budget d'appels à l'ouverture** : 3 appels réseau mesurés (séance, dossier, liste des séances) pour 2 prévus par `06-PERF-BUDGET.md` ; avant, 18. À trancher : charger la liste des séances au premier dépliage du rail.
- **Motion** : seule l'entrée du panneau (glissement 240 ms) et les survols des puces sont animés ; coche d'enregistrement, anneau de complétion, ondes de dictée, soulignement d'onglet : non faits.
- Barre d'actions : « Échelles n » et le tarif restent des pastilles ; pas de bouton « Signer » séparé (le brief le supposait, il n'existe pas : la signature est dans `clore()`).
- `FormulaireEmission.tsx` (code mort) non supprimé.
- Aucun commentaire/état « 5 états déclenchables à la demande » vérifié.

## NOT RUN
`pnpm test` complet (seuls 33 tests ciblés), e2e Playwright existants (suite obsolète : login « E-mail », mot de passe codé), impression réelle (le dialogue du navigateur n'est pas piloté), « Analyser la séance » (aucun fournisseur de modèle), clavier complet / focus / contraste mesuré / lecteur d'écran, `security-reviewer`, budget de performance (nombre d'appels à l'ouverture non recompté), `grep` des hex et des clés dans `.next-live-check`, captures à 1024 non relues une à une, séance close.

## Décision à prendre
Faut-il stocker les phrases et modèles de la praticienne **en base** (partagés entre postes, sauvegardés avec le cabinet) ? Voir `PROPOSITION-PHRASES-EN-BASE.md` : 1 migration, hors règle 9 tant qu'elle n'est pas validée.
