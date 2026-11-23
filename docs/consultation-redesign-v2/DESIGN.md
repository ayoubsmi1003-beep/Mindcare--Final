# Conception — écran Consultation v2

**Principe :** une zone héros (la note), un contexte à la demande, des actions toujours à portée.

## Architecture (telle que construite)
- **Barre du haut (coquille)** : recherche, appel secrétaire, messages — inchangée (hors périmètre).
- **En-tête de séance** (`CockpitHeader`) : retour à l'agenda · **nom de la patiente** · type et date · chrono. Onglets Séance · Résumé · Séances précédentes · Traitement · Documents · Rendez-vous (clavier : flèches, Home/End).
- **Barre d'actions** (`BarreConsultation`, collante) : état d'enregistrement (coche animée), « Note clinique n/4 », « Échelles n », tarif en ligne, **Imprimer ▾**, Enregistrer, Terminer la séance.
- **Éditeur SOAP** : rubriques colorées (azure / émeraude / ambre / violet) avec anneau de complétion, zone de 14 lignes, **menu `/`**, phrases-types en puces, « + Ajouter une phrase », « Mes phrases et modèles ».
- **Tiroir patient** (384 px, repliable, état mémorisé `mindcare.cockpit.rail`) : **Aperçu** (alertes factuelles, dernière séance, prochain RDV, traitements, échelles) · **Séances** (lignes compactes avec synthèse) · **Traitements** · **Échelles**. Sous 1280 px il passe sous la note (pas encore en overlay).
- **Panneau Imprimer** (portail, 78 vw) : monte `DocumentWorkspace` (préremplissage, aperçu, émission numérotée par la base, impression).
- **Palette d'actions** (Ctrl+Maj+P) : onglets, rubriques, documents, médicament, rendez-vous, phrases. Ctrl+K reste à Alexa.

## Budget de hauteur (1366×768)
Fenêtre 768 − barre du haut 56 − marges ≈ 16 → ≈ 700 utiles ; en-tête ≈ 40, onglets ≈ 44, barre d'actions ≈ 46, bandeau patient ≈ 44, rubriques ≈ 48, libellé ≈ 24 → la zone de texte commence à y≈430 et reste visible sur ≈ 340 px (≈ 380 px à 1920×1080).

## Raccourcis
Ctrl+1…4 rubriques · Ctrl+S enregistrer · Ctrl+Entrée terminer (confirmation conservée, tarif requis) · `/` phrases et modèles · Ctrl+Maj+F enregistrer la sélection comme phrase · Ctrl+Maj+P palette. Les navigateurs réservent Ctrl+chiffre : fiable dans l'application Electron du cabinet, pas forcément dans un onglet Chrome.

## Mouvement (CSS seulement, aucune dépendance)
Jetons existants `--d-quick/normal/slow/scene`, `--e-out/soft/spring`. Ajoutés à `tailwind.config.ts` : `animate-pop` (coche d'enregistrement, puce qui insère), `animate-onde` (4 barres de dictée, décalées par `.ondes-dictee`). Panneaux : glissement 240 ms (`panneau-entre`). Anneau SOAP : transition de l'arc. `prefers-reduced-motion` ramène toute animation à une durée nulle (règle globale de `tokens.css`, non contournée).

## Données et sécurité
Ouverture en 2 appels : la porte unique `get_consultation_workspace` (séance, détails, analyse, paiement, dossier — décision V11 conservée) + la coquille. Séances : liste lue à l'onglet, détail au clic. Documents : jamais lus au montage ; `DocumentWorkspace` ne lit qu'à l'ouverture du panneau. Une seule migration, **de lecture** (231 : une fonction `SECURITY INVOKER` qui compose les portes existantes, sans table, colonne ni droit nouveau) ; aucune écriture nouvelle : l'émission, la numérotation et la trace restent celles des portes existantes. Les phrases sont des préférences locales (`localStorage`) ; leur passage en base est une décision (voir `PROPOSITION-PHRASES-EN-BASE.md`).

## Persistance et état vide
Tout état vide dit pourquoi et comment le remplir (« Aucune échelle enregistrée : complétez-en une… »). Les alertes ne citent que le dossier lu (dose manquante, échéance, échelle en hausse, note non signée, traitement en pause).
