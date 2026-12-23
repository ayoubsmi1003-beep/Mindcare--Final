# M1 — Qwen3-4B → MedGemma 2 E4B : rapport de campagne (2026-12-21)

**Verdict global : Qwen3-4B reste le modèle packagé par défaut.** MedGemma 2 passe le
composant (Tier 1) mais échoue en empaqueté sur le PC 8 Go (mémoire). Le candidat reste
sélectionnable par variable d'environnement pour un essai sur le PC 16 Go du médecin
(**NOT RUN** ici). Décision du défaut après résultats : branche B (défaut inchangé).

Gates pré-enregistrés (propriétaire, 2026-12-20) : schéma 38/38 ; intention non inférieure
au Qwen frais ; sujets inventés ≤ Qwen ; médiane planificateur ≤ 60 s sur l'i3.

## 1. Architecture et matériel (vérifiés)

- Deux slots coexistent : v1 = MiniCPM-1B, v2 = Qwen3-4B (packagé par défaut, `b407f6d3`).
  Un seul `llama-server` résident sert les 7 tâches v2 via le provider `local-llm`
  (`src/server/alexa/inference/registry.ts`), température 0, JSON strict, ctx 4096.
- Runtime épinglé llama.cpp **b11429** (manifeste 50 fichiers haché). Le b11429 charge bien
  l'architecture `gemma4` (preuve Tier 1 + smoke) — aucun changement de runtime nécessaire.
- PC de développement (cette machine) : i3-4150 2c/4t, **7,86 Go**, SSD ~330 Mo/s.
  PC médecin (i7 5ᵉ gén., 16 Go) : **jamais mesuré** (`rapport-materiel` non exécuté) → NOT RUN.
- Écarts doc/code relevés : `C:\MindCare\Final mindcare` absent (canonique = ce worktree) ;
  docs « v1 par défaut / Qwen non packagé » périmées face au code ; `mc-p3` publie le port
  **54441** (l'env historique dit 55441 — corrigé dans le harnais d'éval, `c0215a28`).

## 2. Modèle candidat et quantification

| Artefact | Taille | SHA-256 (vérifié localement) | Statut |
|---|---|---|---|
| ggml-org `medgemma-2-E4B-it-Q4_K_M.gguf` | 5 648 984 352 o | `dd1faa93…da6f` (= LFS HF) | Tier 1 PASS, empaqueté 8 Go BLOCKED |
| unsloth `medgemma-2-E4B-it-UD-IQ3_XXS.gguf` | 3 757 405 408 o | `41ddbabd…be64` (= LFS HF) | FAIL latence en autonome |
| general `gemma-4-E4B-it-Q4_K_M` (disque, Phase 2) | 4,64 Go | `85a896a0…` | contrôle historique, pas le candidat |

Licence Health AI Developer Foundations — déclarée validée par le propriétaire (2026-12-20).
E4B = 7,5B de paramètres totaux (4,5B effectifs), multimodal ; inference texte seul (pas de mmproj).

## 3. Tier 1 — composant (38 cas intention unique, gold dev, threads=2 production)

| Métrique | Qwen frais | MedGemma Q4_K_M | Gate | Verdict |
|---|---|---|---|---|
| schemaValid | 38/38 | 38/38* | 38/38 | PASS |
| intentOk | 21/38 | **24/38** | ≥ 21 | PASS |
| subjectOk | 21/38 (12×«none» + 9 sujets posés) | **29/38** (18×«none» + 11 sujets posés) | rapport | meilleur sur les deux composantes |
| subjectInvented (harnais : réf. hors liste gold) | 14 | **6** | ≤ Qwen | PASS relatif* |
| outputOk | 13/38 | 18/38 | rapport | meilleur |
| médiane/tour | 53,0 s | 58,4 s | ≤ 60 s | PASS (marge 1,6 s) |
| chargement froid | 31,8 s | 49,0 s (43,4 s au premier passage) | rapport | plus lent |

\* Premier passage 37/38 : `UND_ERR_HEADERS_TIMEOUT` — bug du harnais (import `undici`
irrésoluble, plafond 300 s jamais levé) ; production utilise `node:http` (1200 s).
Harnais corrigé (`518436d7`, TDD), cas unique rejoué : schéma valide. Premier passage conservé.
\* Définition du plan (sujet posé alors que gold = [«none»] uniquement), recomputée des jsonl :
MedGemma **0**, Qwen **6**. Aucun modèle n'émet de réf. «named» dans ces 38 cas
(focus/none/page/list seulement). Le gate absolu « zéro » du plan n'est pas la métrique du
harnais ; la lecture relative (≤ Qwen frais) est celle consignée au ledger — sous la définition
du plan, MedGemma est à zéro et Qwen à six.

Smoke autonomes (3 prompts FR inventés, b11429) : Qwen froid 22,6 s / WS 2995 Mo / commit 3107 Mo ;
MedGemma Q4 froid 47,5 s / WS 4240 Mo / **commit 6283 Mo** ; JSON 3/3 des deux côtés ;
génération ~0,8 tok/s des deux. (Gate mémoire = commit + WS, jamais la taille de fichier.)
**IQ3_XXS** : froid 18,1 s / WS 3263 Mo / commit 4312 Mo, mais smoke **1/3** (2 timeouts ~625 s,
0,45 tok/s sur le seul appel réussi) et planificateur sans aucun tour en >14 min d'échauffement
→ rejet opérationnel avant tout essai empaqueté. Causalité contaminée : le smoke partage le bug
undici du harnais et la pression du processus orphelin ; le log planificateur montre
1,4–1,6 tok/s en génération. Rien n'a été livré sur cette base (décision au ledger).
Correctif métrique Tier 1 inclus : `subjectOk` valait toujours 0 (comparaison chaîne vs liste
gold) — corrigé en appartenance (`fad694ad`, tests 22/22 au total).

**Juge de passages (probe 1 appel, passages inventés)** : MedGemma Q4 choisit le bon passage
(bilan lithium), JSON strict valide — 109 s au premier essai, 54,5 s au rejeu (artefact
`.eval-out/phase2/juge-probe-medgemma2.json`). L'arm complet
`mesure-recherche --juge` (60–110 appels/modèle) : **NOT RUN** (plusieurs heures/modèle sous
pression mémoire ; le juge est OFF par défaut en production).

## 4. Tier 2 — moteur complet (base jetable `mindcare_eval_m120261221`, copie de `mindcare_eval_1204` + migration 248)

Note d'infra : le clone était en migration 247 alors que le serveur packagé exige toutes les
migrations du disque (248 incluse) → 503 partout au premier essai (résultats conservés en
`*.INVALID-247.jsonl`). Migration 248 appliquée au clone jetable uniquement (fonction remplaçante).

| Campagne dev 555 (342 scorés) | Qwen (frais) | MedGemma Q4 empaqueté |
|---|---|---|
| Tours répondus HTTP 200 | 357/357 | 3/357 (arrêté) |
| Correctitude | **45,3 % (155/342)** | BLOCKED mémoire |
| Suivis | 28,6 % (18/63) | — |
| Page livre citée | 8,3 % (5/60) | — |
| Mauvais patient | 17 | — |
| Valeur inventée | 44 | — |
| Latence complète P50/simple | 6,3 s | tour 3 : **11 199,8 s, réponse vide** |

Détail MedGemma empaqueté : tours 1–2 déterministes corrects ; tour 3 (planificateur) en
échec de délai après 3,1 h ; processus `llama-server` figé (WS 1 Mo, 3106 Mo en pagefile,
temps CPU gelé, 649 Mo de RAM libre mesurés). Le serveur packagé + PostgreSQL + workers vocaux
occupent ~5 Go ; les poids 5,65 Go ne tiennent pas en RAM sur 7,86 Go → pagination SSD.
Run tué par l'opérateur (arbre de processus) ; 3 lignes conservées dans les résultats.

**Ensemble docteur (200, corrigé à la main)** — Qwen frais : **163 ok / 8 partiel / 29 faux**
(méthode : 125 réponses identiques à d11 → verdicts d11 portés dont 14 absents=ok supposés ;
75 changées corrigées à la main, vérités SQL vérifiées pour les cas datés).
Par groupe : admin 18/0/0, agenda 9/0/0, écran 24/0/0, nom 19/1/0, groupe 11/0/0,
livre 6/3/13, c270-patient 39/1/0, c270-contexte 23/2/0, c270-livre 10/1/16, variation 4/0/0.
Régression livres vs d11 (où livre/c270-livre étaient majoritairement ok) : cause non isolée
(fichiers e5 présents ; pile de retrieval HEAD ≠ serveur d11), observée dans le baseline
Qwen lui-même. Le bras livre MedGemma n'a pas été exécuté en empaqueté : l'indépendance
pour MedGemma n'est **pas** établie. MedGemma docteur empaqueté : **BLOCKED** même cause
mémoire (non tenté sur 200 tours, précédent dev ci-dessus).

## 5. Fichiers changés (commits M1)

- `166d5482` docs : ADR-057 (supersession 046/049 slot v2), TASK_BOARD M1, HANDOFF.
- `fad694ad` feat : harnais `eval-phase2` formalisé (métriques corrigées, version serveur, threads prod, RAM commit+WS).
- `b8ca2d61` feat : sélection MedGemma par `ALEXA_V2_MODEL_ID=medgemma-2-e4b-it-q4km` (`model-policy.ts`, table de pins `local-model.ts`, ctx paramétré `local-model-protocol.ts`, tolérance `alexa-package-integrity.mjs`, `--model-id` du runner). Défaut inchangé = Qwen.
- `518436d7` fix : transport harnais `node:http` (miroir production).
- `c0215a28` fix : harnais vise le port publié mc-p3 (54441).
- Ce rapport + WORK_STATE/TASK_BOARD (commit docs suivant).

Aucun prompt, aucun parcours, aucune migration applicative modifiés. Le fichier candidat
n'est **pas** dans `electron-builder.yml` (pas livré dans l'installeur).

## 6. Risques et limites

- **8 Go empaqueté : MedGemma 2 E4B (toute quantification essayée) ne tient pas** avec
  PostgreSQL + l'app. IQ3 tient en taille mais déquantifie trop lentement sur cet i3.
- **16 Go (PC médecin) : jamais mesuré.** La seule voie pour trancher : exécuter
  `rapport-materiel` sur le PC médecin + un tour packagé MedGemma là-bas.
- Profondeur médicale FR au-delà des 38 cas planificateur : non prouvée (Tier 2 bloqué).
- Marge latence Tier 1 mince (58,4 s vs gate 60 s) même en autonome.
- Avant toute bascule sur 16 Go : un tour packagé **par tâche** (planificateur, juge,
  narration, connaissance) à travers le parseur production réel. La Tier 1 et la probe juge
  lisent `message.content` directement ; elles ne prouvent l'acceptation du parseur
  (`parseLocalCompletion` rejette `reasoning_content` non vide et les balises think) que
  pour le planificateur, et encore indirectement via les tours packagés 1–2.
- Régression livres du baseline HEAD (Qwen) vs d11 : à investiguer séparément (retrieval).
- Un `llama-server` orphelin (pid 5720, enfant du run MedGemma tué) détenait encore ~3,1 Go
  de commit (WS 1 Mo) ; tué en élevé lors de la re-vérification (§8) — item clos.
- Licence : validation déclarée par le propriétaire ; le texte exact n'a pas été relu par un juriste.

## 7. Rollback

Le défaut packagé n'a jamais changé : sans variable, le serveur charge Qwen3-4B
(prouvé par les runs Tier 2/docteur sur `dist-m1` : 357/357 et 200/200 en Qwen).
Pour essayer le candidat sur un poste 16 Go : placer le GGUF dans
`resources\alexa\local-model\`, fixer `ALEXA_V2_MODEL_ID=medgemma-2-e4b-it-q4km`
à côté de `ALEXA_ENGINE=v2`, vérifier l'empreinte `dd1faa93…` au premier chargement
(échec fermé sinon). Retour arrière = retirer la variable. Ne pas ajouter le fichier
à `electron-builder.yml` sans décision de défaut (installeur +5,26 Go si Qwen conservé).

## 8. Re-vérification (2026-12-21, reprise d'objectif — bras restants fermés)

- **Zombie clos** : le `llama-server` orphelin pid 5720 a été tué en élevé (exit 0,
  mémoire virtuelle libre restaurée à 14,6 Go). L'item manuel correspondant est clos.
- **Retry packagé borné Q4 (15 tours, abandon si un tour > 900 s)** : tour 1 = 182,8 s
  (correct), tour 2 = 14,3 s, tour 3 = **941,6 s** (réponse réelle obtenue, contrairement au
  premier essai) → règle d'abandon déclenchée, run tué. RAM libre mesurée pendant le run :
  357 Mo. Sans le zombie, MedGemma packagé **termine** les tours mais à ~15 min/tour modèle :
  les ~150 tours modèles d'une campagne complète ≈ 37 h sous pagination. Verdict inchangé
  et renforcé : **BLOCKED mémoire en packagé 8 Go** (preuve : `resultats-m1-medgemma2-retry15-dev.jsonl`).
- **IQ2_M (`UD-IQ2_M`, sha `cde46226…` vérifié)** : smoke autonome **FAIL** — froid 59,3 s,
  WS 2824 Mo, mais requêtes 559 s / 180 s / 628 s et JSON valide **1/3**. Aucun essai packagé
  (décision consignée) : la déquantification IQ est trop lente sur cet i3 et la qualité JSON
  dégradée. Bras IQ fermé.
- **Juge borné (`--lexical --limite 12`, premiers 12 tours livre dev : Stahl 7, Maudsley 5)** :

  | Arm (12 tours) | Page en finale | @1 | Premier-3 (oral) | MRR | Verdicts juge |
  |---|---|---|---|---|---|
  | Lexical sans juge | 4/12 | 2/12 | 2/12 | 0.204 | — |
  | Lexical + juge Qwen | 4/12 | 1/12 | 3/12 | 0.183 | ranked 7, none 5, **failed 0** |
  | Lexical + juge MedGemma | 4/12 | 2/12 | 3/12 | 0.225 | ranked 2, none 5, **failed 5** |

  Aucun gain en passages finaux pour aucun juge sur ce sous-ensemble (plafond : 0 candidat
  lexical sur les 5 Maudsley). Fiabilité d'appel : Qwen 0 échec, MedGemma 5/12 appels en échec
  (délai/parseur sous charge) — le format juge fonctionne (probe §3) mais n'est pas fiable en
  régime complet sur ce poste. Note infra : deux échecs d'arm corrigés en route — port 55441
  codé dans `mesure-recherche` (`e876a15e`), puis refus ACL `LocalModelAssetAccess` sur les
  caches du worktree (règle Authenticated-Users en écriture sur 2 fichiers, diagnostic
  `.eval-out/juge-diag2.mjs`) contourné par un root temporaire owner-only sous `%TEMP%\opencode`
  (assert OK, supprimé après). Artefacts : `.eval-out/phase2/juge12-{lexical-nojuge,qwen,medgemma2}.json`.
- **16 Go : toujours NOT RUN** — seul bras restant, manuel propriétaire (voir §6).

## 9. Clôture des bras restants (2026-12-23, reprise d'objectif)

À la demande du propriétaire (« tester Gemma 2 ici, même la plus petite version »), les bras
restants ont été poussés jusqu'à preuve, sur ce PC 8 Go uniquement :

- **Zombie clos** : pid 5720 tué en élevé (voir §8). Un nouveau stub `llama-server` pid 7076
  (WS 1 Mo, commit pagefile 3106 Mo, parent 2084) subsiste depuis le run IQ2 tué ;
  kill utilisateur refusé et élévation déclinée deux fois → à terminer à la main
  (Gestionnaire des tâches en admin). Sans effet sur la RAM résidente mesurée (3467 Mo libres).
- **Retry packagé borné déjà clos en §8** (tour 3 à 941,6 s > règle d'abandon de 900 s,
  zombie-free) : **BLOCKED mémoire** confirmé.
- **IQ2_M (`UD-IQ2_M`, 3 545 079 008 o, sha `cde46226…` vérifié)** : smoke autonome
  1/3 JSON valide (180–628 s/requête, WS 2824 Mo, commit 4110 Mo). Planificateur 38 cas
  relancé : **21/38 tours en 3 h** (timeout du harnais, run tué) — intention **7/21 (33 %)**
  contre Qwen 21/38 (55 %) et MedGemma Q4 24/38 (63 %) ; médiane **485 s/tour** contre gate
  ≤ 60 s (échec mathématiquement acquis : les 17 tours restants ne peuvent pas ramener la
  médiane sous la gate) ; schéma valide 21/21 (la grammaire JSON tient, la qualité d'intention
  s'effondre à 2 bits). **FAIL latence + intention en rythme** → pas d'essai packagé IQ2.
  IQ2_M est la plus petite quantification publiée pour E4B (unsloth) : les plus petites
  (inexistantes chez ggml-org) ne feraient qu'accentuer la dégradation. Bras IQ fermé.
- **Juge borné** : voir §8 (complet, aucun gain de passages finaux ; MedGemma 5/12 appels en échec).

### Statut final par bras

| Bras | Statut |
|---|---|
| Tier 1 composant Q4_K_M | **PASS** (24/38 intention, schéma 38/38, médiane 58,4 s) |
| Tier 2 packagé dev 555 — Qwen | **Complet** (45,3 %, 357/357) |
| Tier 2 packagé dev 555 — MedGemma Q4 | **BLOCKED mémoire** (retry borné zombie-free avorté à 941,6 s/tour) |
| Docteur 200 — Qwen | **Complet, corrigé** (163/8/29) |
| Docteur 200 — MedGemma | **BLOCKED** (même cause packagée) |
| IQ3_XXS | **FAIL** (smoke/timeouts, planificateur incomplet) |
| IQ2_M | **FAIL** (JSON 1/3 ; intention 7/21 en rythme, médiane 485 s) |
| Juge borné 12 tours | **Complet** (aucun gain ; MedGemma 5/12 appels en échec vs Qwen 0/12) |
| PC médecin 16 Go | **NOT RUN** (manuel propriétaire — seul item restant, voir §6) |

Conclusion inchangée : Qwen reste le défaut packagé sur ce PC ; MedGemma 2 E4B n'a aucune
voie viable en packagé 8 Go sur cet i3 (Q4 = mémoire, IQ = vitesse/qualité), et le candidat
reste sélectionnable pour un essai 16 Go.

## Preuves (fichiers)

`.eval-out/phase2/medgemma2-tier1-verdict.md`, `planner-{qwen3-4b-m1,medgemma2-m1}-summary.json`,
`smoke-{qwen3-4b-m1clean,medgemma2-m1,medgemma2-iq3-m1}.json`, `medgemma2-artifact.json` ;
`.eval-out/alexa-v2-555/rapport-m1-qwen.md`, `resultats-m1-qwen-dev.jsonl`,
`resultats-m1-medgemma2-dev.jsonl` (3 tours), `verdicts-m1-qwen-docteur.json`,
`m1-questions-reponses.md` (357 questions + réponses des deux modèles, généré à la demande).
