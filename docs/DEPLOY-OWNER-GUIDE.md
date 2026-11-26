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

## 4. Chaque jour

Allumer d'abord le PC du médecin, puis l'accueil. Tout redémarre seul après une coupure
de courant ou un redémarrage de Windows.

## 5. Si un écran d'erreur apparaît

| Bouton | Effet |
|---|---|
| **Réessayer** | refait la vérification tout de suite |
| **Réparer** (PC médecin) | relance le service MindCare |
| **Copier le diagnostic** | copie un rapport technique, **sans aucune donnée patient**, à coller dans un message au support |
| **Ouvrir les journaux** | ouvre le dossier des journaux |
| **Reconnecter ce poste** (accueil) | demande un nouveau code au PC médecin, sans supprimer de données |

Si la toute première préparation a été interrompue (coupure, fermeture), MindCare la
recommence seul au lancement suivant (deux fois au plus).

## 6. À savoir

- Les données du cabinet sont dans `C:\ProgramData\MindCare`. Une mise à jour **ne les
  efface pas**.
- Mettre à jour = lancer `MindCare OS.exe` depuis le nouveau dossier.
- Pas encore vérifié sur vos deux vrais PC : le premier essai au cabinet sert de réception
  (voir `docs/QUALIFICATION-DEUX-PC.md`).
