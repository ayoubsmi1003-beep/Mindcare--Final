# Audit — écran Consultation (avant la refonte v2)

**Date :** 2026-11-22 · Méthode : lecture du code (3 explorations croisées) + build de production isolé sur base jetable. Les captures « avant » du brief viennent d'un **ancien build** (le `Â·` et le bandeau « DONNÉES FICTIVES » n'existent plus dans ce dépôt) ; l'audit porte sur le code réel du HEAD `91f1e407`.

## Défauts (id · sévérité · cause · correction)
| Id | Sév. | Défaut | Cause racine | Correction livrée |
|---|---|---|---|---|
| D1 | Haute | La note démarre vers y≈616 à 1366×768 | 5 bandes empilées (`gap-4`, `PanneauOnglet pt-6`, bandeau patient 2 rangées, carte note `p-6` + titre) | espacements resserrés, bandeau patient sur une ligne, titre de note fusionné aux rubriques : y≈430, ≈380 px de zone |
| D2 | Haute | Nom de médicament tronqué | champ « Médicament » de 80–140 px, mono-ligne, 11 px (`doc2-compose` 250–330 px) ; `truncate` dans le rail | colonne 340–460 px, nom choisi affiché en entier, `truncate` retiré |
| D3 | Haute | Recherche de médicaments inutilisable | liste vidée à chaque frappe (`use-recherche-instantanee.ts`) ; liste de 320 px jamais plafonnée (`max-h-80` morte) ; une ligne par dosage sans pastilles | résultats conservés, `max-h-liste`, nom brut qui passe à la ligne, pastilles dosage/forme |
| D4 | Haute | Imprimer = quitter la consultation (7–8 clics) | `/documents` en page entière | panneau coulissant : menu → document créé → Imprimer ; note intacte |
| D5 | Haute | 16 appels réseau à l'ouverture du rail | `PanneauHistorique` : 1 liste + 3 RPC × 5 cartes automatiques | liste lue à l'onglet Séances ; résumé du cas, amendements et échelles reportés, puis porte unique (migration 231) : 2 appels à l'ouverture (≈ 26 avant) |
| D6 | Moyenne | Phrases-types cachées / « Mes formules » dans un `<details>` | `NotesStructurees` | puces colorées visibles, `/`, gestionnaire |
| D7 | Moyenne | Synthèse des séances invisible (seules les notes) | carte compacte sans la synthèse | synthèse sur chaque ligne et en tête du détail ; Analyser si absente |
| D8 | Moyenne | Classes Tailwind sans effet (`max-h-80`, `min-w-40`, `leading-relaxed`, `animate-pulse`) | échelles remplacées (piège documenté) | remplacées par des classes qui émettent (sondées) |
| D9 | Moyenne | Deux indicateurs « Enregistré » | barre + note | un seul (barre) |
| D10 | Basse | Identité ambiguë (patiente vs praticienne) | nom seulement dans la barre du haut | nom en titre ; praticienne citée à part |
| D11 | Info | `MODE_SEANCE.md` décrit un mode nuit inactif | aucune page ne passe `modeSeance` | non modifié (hors périmètre) ; noté dans STATE |
| D12 | Info | `FormulaireEmission.tsx` sans importeur | ancien parcours `issueDocument` | supprimé (aucun importeur) |
| D13 | Info | Brouillons/émissions sans `consultation_id` | schéma | non modifié (règle 9) ; noté dans STATE |

## Inventaire des fonctions à conserver (§4 du brief)
Voir la checklist avec preuve dans `REPORT.md`.
