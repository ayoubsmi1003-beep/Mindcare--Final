# MindCare OS — guide d'installation du cabinet

Un seul dossier pour les deux PC : **`win-unpacked`** (environ 4,6 Go), à copier sur une
clé USB. Aucun installateur : on lance `MindCare OS.exe` directement depuis le dossier.
`SHA256SUMS-win-unpacked.txt` permet de vérifier que la copie est intacte.

## 1. Ce que contient l'application

- L'application, sa base de données (PostgreSQL), l'assistant vocal et l'IA locale.
  **Rien n'est téléchargé** ; aucune donnée patient ne quitte le PC.
- La base de référence : les livres (DSM, Maudsley, Stahl), le catalogue des
  médicaments, les modèles de documents et le papier à en-tête du Dr Larbi.
- **Aucun patient.** Le cabinet démarre vide.
- Deux comptes :

| Compte | Identifiant | Mot de passe | Rôle |
|---|---|---|---|
| Médecin | `drlarbi` | `admin` | tout le dossier médical |
| Accueil | `admin` | `admin` | rendez-vous, salle d'attente, paiements ; jamais une note clinique |

Le médecin peut changer le mot de passe de l'accueil dans **Paramètres → Cabinet & postes**.

## 2. PC du médecin (une seule fois)

1. Dans le dossier, double-cliquer sur **`MindCare OS.exe`**. MindCare propose de s'installer
   sur ce PC : répondre **Oui**, puis accepter la demande de Windows. Il se copie dans
   `C:\Program Files\MindCare OS`, crée le raccourci du Bureau et se relance.
2. Choisir **Utiliser ce PC comme PC médecin**, confirmer, puis accepter la demande de Windows.
3. Attendre l'écran de connexion. La première préparation prend **5 à 10 minutes** :
   ne pas fermer MindCare.
4. Se connecter avec `drlarbi` / `admin`.

## 3. PC de l'accueil (une seule fois, sur le même Wi-Fi)

1. Double-cliquer sur **`MindCare OS.exe`** dans le dossier, répondre **Oui**, puis accepter la
   demande de Windows. Le PC du médecin doit être allumé. Ne **pas** choisir « PC médecin ».
2. Sur le PC du médecin : menu **MindCare → Connecter un autre poste**. Un code s'affiche ;
   il expire dans 5 minutes.
3. Sur l'accueil : saisir ce code, puis cliquer sur **Connecter ce poste**.
4. Se connecter avec `admin` / `admin`.

Si l'accueil ne trouve pas le cabinet, cliquer sur **Le cabinet n'apparaît pas ?** et
saisir le nom du PC médecin, qui s'affiche sur son écran.

## 4. Parler à Alexa (PC du médecin seulement)

- **Windows d'abord :** Paramètres → Confidentialité → Microphone → autoriser l'accès au micro,
  et **« Autoriser les applications de bureau à accéder au microphone »**.
  (`rapport-materiel.cmd` dans `C:\Program Files\MindCare OS\resources\cabinet` le vérifie.)
- Alexa **écoute en permanence** dès la connexion du médecin : dire **« Alexa »**, attendre
  « Oui Docteur, je vous écoute », puis poser la question.
- Après sa réponse, elle écoute encore **10 secondes** sans qu'il faille redire « Alexa ».
- **« Merci »** (ou « au revoir », « c'est bon », « ça ira », « stop », « c'est tout ») la remet
  en veille tout de suite.
- **Écran de consultation :** dire « Alexa » avant chaque question (le patient est présent).
- Une question difficile peut prendre du temps : elle dit « Je cherche toujours… » en attendant.
  On peut l'interrompre en parlant pendant qu'elle répond.
- Pour couper l'écoute permanente : le bouton micro « mains libres » ; ce choix est retenu.
- Le PC de l'accueil n'a ni micro ni modèles vocaux : on y tape les questions.

## 5. Chaque jour

Allumer d'abord le PC du médecin, puis l'accueil. Tout redémarre seul après une coupure
de courant ou un redémarrage de Windows.

## 6. Si un écran d'erreur apparaît

| Bouton | Effet |
|---|---|
| **Réessayer** | refait la vérification tout de suite |
| **Réparer** (PC médecin) | relance le service MindCare |
| **Copier le diagnostic** | copie un rapport technique, **sans aucune donnée patient**, à coller dans un message au support |
| **Ouvrir les journaux** | ouvre le dossier des journaux |
| **Reconnecter ce poste** (accueil) | demande un nouveau code au PC médecin, sans supprimer de données |

Si la toute première préparation a été interrompue (coupure, fermeture), MindCare la
recommence seul au lancement suivant (deux fois au plus).

## 7. Mettre à jour

1. Copier le **nouveau** dossier `win-unpacked` sur le PC du médecin.
2. Double-cliquer sur son `MindCare OS.exe`, répondre **Oui**, accepter la demande de Windows.
3. Au démarrage, MindCare **sauvegarde d'abord la base** dans `C:\ProgramData\MindCare\backups`
   (fichier `avant-mise-a-jour-….dump` et son empreinte `.sha256`), puis applique les nouveautés.
   Si quelque chose échoue, il refuse de démarrer avec un message clair : **rien n'est perdu**,
   la sauvegarde reste dans `backups`.
4. L'ancienne version reste à côté : `C:\Program Files\MindCare OS (precedente)`.
5. Faire de même sur le PC de l'accueil.

Les données du cabinet sont dans `C:\ProgramData\MindCare`. Une mise à jour **ne les efface pas**.

## 8. Contrôle au cabinet (les deux PC)

Le lien entre les deux PC n'a pas pu être essayé sur vos vrais postes (voir `docs/QUALIFICATION-DEUX-PC.md`) :

- [ ] PC médecin : connexion `drlarbi` / `admin`, liste des patients vide, aperçu d'un document avec l'en-tête du Dr Larbi.
- [ ] PC médecin : « Alexa, qui vient demain ? », puis une seconde question sans « Alexa », puis « merci ».
- [ ] Accueil : appairage avec le code (5 min), connexion `admin` / `admin`.
- [ ] Accueil : créer un rendez-vous ; il apparaît sur le PC médecin.
- [ ] Redémarrer le PC médecin : l'accueil se reconnecte seul après quelques minutes.
