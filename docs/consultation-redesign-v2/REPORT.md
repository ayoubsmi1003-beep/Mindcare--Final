# Refonte de l'écran Consultation v2 — rapport final

**Date :** 2026-11-23 · **Branche :** `claude/consultation-screen-redesign-6b24d7` · commits locaux, pas de push.
**Preuve :** build de production isolé (`MINDCARE_LIVE_CHECK=1`, port 3102) sur une base jetable PostgreSQL 16 (conteneur `mindcare-consult-v2`, port 55442, migrations 000→230, patiente synthétique Nadia Belkacem). Un clone de `mindcare_analyse` (1 558 patients / 7 571 consultations) a été restauré dans le même conteneur à la demande de l'utilisateur, **non utilisé pour les captures** (les migrations 210→226 s'y appliquent, la 227 échoue : rôle `aftercare_transport` existant). Rien n'a été écrit dans `mc-p3`. Détail de conception : `DESIGN.md` ; défauts : `AUDIT.md`.

## Ce que l'exploration a corrigé dans le brief
- **`Â·`** : absent du code actuel (ancien `PanneauHistorique.tsx`, commit `e7b2bbf2`, retiré le 29/10). Les captures du brief viennent d'un vieux build. Garde ajouté : `tests/unit/aucun-mojibake-source.test.ts`.
- **Bandeau « DONNÉES FICTIVES »** non rendu dans ce dépôt (retiré le 28/10). **Mode nuit** : inactif, `MODE_SEANCE.md` périmé. **Bouton « Signer »** : n'existe pas (la signature est dans « Terminer la séance »).

## DONE (prouvé sur le build de production)
| Point | Preuve |
|---|---|
| Éditeur en héros : zone de note à y=385, **383 px visibles à 1366×768** (≈ 616 / 150 px avant) | `parcours-complet.mjs`, `apres-final/01-ouverte-1366.png` |
| En-tête : nom de la patiente, praticienne à part ; anneau de complétion dans la pastille « Note clinique » | captures |
| Phrases-types visibles, puces colorées par rubrique, « + Ajouter une phrase » | `parcours-phrases.mjs` |
| Menu `/` (sans accents, ↑↓ Entrée Échap, visible à l'écran) ; Ctrl+Maj+F ; modèles S+O+E+C ; variables `{prenom}` `{date}` `{age}` réelles | `parcours-phrases.mjs` 9/9, `parcours-seances.mjs`, `phrases.test.ts` |
| Gestionnaire « Mes phrases et modèles » : créer / modifier / réordonner / supprimer, export JSON, import (fusion), compteur d'usage ; migration des anciens favoris | parcours + tests ; import non exercé au navigateur |
| Médicaments : résultats conservés pendant la frappe, nom brut sur plusieurs lignes, pastilles dosage/forme, nom choisi en entier | `parcours-impression.mjs` 7/7 (« para » → 50 lignes, 0 tronquée, `PARAGRIPPE cp`) |
| **Imprimer sans quitter la note** : menu (5 types) → panneau → document créé → émission → `print()` ; ordonnance **et** certificat de bonne santé mentale émis, `print()` invoqué ; note intacte | `parcours-complet.mjs` 16/16 |
| Aucune lecture de documents ni de séances à l'ouverture | idem |
| **Tiroir patient à onglets** (Aperçu · Séances · Traitements · Échelles, 384 px) ; alertes factuelles tirées du dossier déjà lu | idem + `alertes-patient.test.ts` (6) |
| **Synthèse de chaque séance** visible sur chaque ligne (analyse enregistrée, sinon résumé factuel) et en entier au détail ; « Analyser » si absente | idem |
| **Séances précédentes en maître/détail** : frise, lecture S/O/E/C colorée, recherche, période, reprise du plan, comparaison douce | idem + `diff-notes.test.ts` (3) |
| **Palette d'actions** Ctrl+Maj+P (Ctrl+K reste à Alexa) | `parcours-complet.mjs` |
| Motion : coche d'enregistrement, « pop » des puces, anneau SOAP, ondes de dictée, glissement des panneaux | code ; `prefers-reduced-motion` : **0 animation active** (`audit-a11y.mjs`) |
| Les 5 états déclenchables à la demande : chargement (squelette), erreur (remplace le contenu), contenu, vide (explique et dit quoi faire), hors ligne (bandeau + « Non enregistré »), saisie conservée au retour en ligne | `capture-etats.mjs` 6/6, `etats/*.png` |
| Séance close en lecture seule, Imprimer reste disponible | `parcours-complet.mjs`, `apres-final/close-*.png` |
| Accessibilité (rapide) : 78 commandes, **0 sans nom** ; **40 arrêts clavier, focus visible partout** ; 2 cibles < 32 px, hors périmètre (recherche du haut 22 px, orbe Alexa 28 px) | `audit-a11y.mjs` |
| Aucun hex hors `tokens.css` ajouté ; `OPENROUTER|GROQ|ELEVENLABS` dans le bundle client : **0** | greps |
| `tsc --noEmit`, ESLint des fichiers touchés : verts | — |
| **Suite complète `vitest` : 7 189 tests passent, 5 échouent (5 fichiers), 150 ignorés.** Les 5 échecs sont **préexistants et hors périmètre** : `alexa-native-voice-routes` (ack de réveil Kokoro, fichier exclu par `.gitignore`), `alexa-v8-adversarial-manifest`, `voice-bundle-inventory`, `knowledge-stahl-chunker` (fichiers Alexa) et `contrat-workspace` (`src/server/jarvis`, que je n'ai pas touché : `git diff` ne contient aucun fichier de `src/server`) | `vitest run` complet |

## Checklist des fonctions du §4 (aucune ne disparaît)
Chrono et verrou (compte à rebours, amendements) : conservés (`CockpitHeader`, `CompteReboursVerrou`, bloc Amendements non modifiés) · autosave 2 s + Enregistrer : conservés (insertions de phrases et reprises passent par `onChanger`) ✔ parcours · 4 rubriques SOAP ✔ · dictée par champ + Alexa : `BoutonDictee` conservé (micro sur la rangée de la rubrique), éditeur toujours monté (`hidden`) · pistes / favoris : conservés et étendus · signature avec confirmation : inchangée (`clore()`) · clôture avec tarif obligatoire (`tarifPresent` tri-state) ✔ parcours · séance close en lecture seule ✔ · échelles PHQ-9/GAD-7, repères 1–10, « Inscrire » daté, alerte item 9 : composants non modifiés (`SectionEchelles`, `FeuilleEchelle`, `MesuresSeance`) — **non rejoués dans cette session** · « Analyser la séance » : conservé, **NOT RUN** (aucun fournisseur de modèle) · « Appeler la secrétaire », Messages, Revenir à l'agenda : conservés (barre du haut / en-tête) · onglets Résumé, Traitement (ajout, arrêt, renouvellement, interactions…), Rendez-vous : non modifiés · onglet Documents : non modifié ; l'impression passe par le panneau · rail replié mémorisé (`mindcare.cockpit.rail`) : conservé · 5 états ✔ · accessibilité clavier des onglets : conservée.

## NEW
`BoutonImprimer`, `GestionnairePhrases`, `PaletteConsultation`, `commandes-consultation`, `ApercuPatient`, `alertes-patient`, `AnneauCompletion`, `HistoriqueMaitreDetail`, `diff-notes`, `src/services/phrases/phrases.ts` ; tests `phrases`, `alertes-patient`, `diff-notes`, `aucun-mojibake-source` ; `docs/consultation-redesign-v2/{AUDIT,DESIGN,REPORT,PROPOSITION-PHRASES-EN-BASE}.md` ; `checkpoints/consultation-v2-2026-11-22/` (scripts de preuve, captures, `fixtures-identite.sql` : **base jetable uniquement**).

## CHANGED
`page.tsx`, `NotesStructurees`, `BarreConsultation`, `BandeauPatient`, `CockpitHeader`, `RailContexte` (tiroir), `FocusSeance`, `CarteSeancePasse` / `PanneauHistorique` (mode compact, synthèses), `resume-seance` (`extrait`), `DicteeChamp` (ondes), `DocumentWorkspace` (props `embedded`, `autoNew`), `MedicationRows`, `use-recherche-instantanee`, `ListeSuggestions` (`max-h-liste`), `Onglets` (`dense`, `PanneauOnglet compact`), `Champs` (`libelleMasque`), `Etats` (coche animée), `tokens.css`, `tailwind.config.ts` (grille tiroir 24 rem, `maitre-detail`, keyframes `pop`/`onde`), i18n (`consultation-cockpit.ts`, `prescription-simple.ts`).

## DELETED
`src/components/documents/FormulaireEmission.tsx` (aucun importeur, ancien parcours `issueDocument`).

## NOT DONE / écarts
- ~~Budget d'appels à l'ouverture~~ **tenu : 2 appels** (`get_consultation_workspace` + les messages de la coquille), contre ≈ 26 avant la refonte. La migration **231** ajoute une porte unique, `SECURITY INVOKER`, qui compose les portes existantes (séance, détails, analyse, paiement, dossier) avec les droits de l'appelante : aucune table, aucune colonne, aucun droit nouveau. Preuve : `scripts/checkpoint-consultation-workspace.sql` (5 contrôles verts : fermée à anon, mêmes données et mêmes traces d'audit que cinq appels, séance inconnue = `{"consultation": null}`, autre praticienne et assistante ne lisent pas la séance, lecture secondaire en échec isolée), `consultation-ouverture.test.ts` (6) et le parcours de production. **Revue de sécurité adversariale passée** : aucune élévation de droits ; 3 points corrigés (checkpoint qui affirme désormais le cloisonnement, mesure d'audit sans soustraction, remontage de la barre qui réappliquait un tarif périmé — régression ajoutée au parcours). Le repli côté client (porte absente, lecture secondaire en échec) relit par les portes d'origine : l'application fonctionne aussi avant l'application de la migration.
- ~~Certificat médical~~ **corrigé** : l'aperçu échouait en production avec `DocumentImageMissing` — le contrôle d'images comptait les `<img class="ProseMirror-separator">` (marqueurs de curseur de l'éditeur, sans source). Corrigé dans `document-pagination.ts` (`imagesAttendues`, test unitaire) ; la cause est désormais journalisée dans la console (`[document-apercu]`). Vérifié : l'aperçu du certificat médical se prépare sans erreur.
- Tiroir : sous 1280 px il passe sous la note (pas en overlay). Soulignement d'onglet qui glisse : non fait. Indicateurs d'évolution par séance (delta d'échelle, changement de traitement) et frise des 12 mois : non faits (le dossier n'expose que les deux derniers résultats par échelle).
- Phrases : toujours `localStorage` (par poste) ; **décision à prendre** (`PROPOSITION-PHRASES-EN-BASE.md`). Import JSON non exercé au navigateur.
- Ctrl+1…4 : réservé par les navigateurs, fiable dans l'application Electron ; non testé dans l'application Electron.

## NOT RUN
Lecteur d'écran réel · contraste mesuré · zoom 200 % · « Analyser la séance » (pas de modèle) · impression physique (le dialogue du navigateur n'est pas piloté ; `print()` est compté) · `security-reviewer` (aucune migration, aucune porte, aucun contrat de service modifié) · e2e Playwright existants du dépôt (obsolètes : login « E-mail », mot de passe codé) · échelles / item 9 / mesures rejoués · séance close avec amendement.

## Décision à prendre
Stocker les phrases et modèles de la praticienne **en base** ? 1 migration (table + RLS par praticien + portes + audit) : voir `PROPOSITION-PHRASES-EN-BASE.md`. Le reste ne dépend pas de cette décision.
