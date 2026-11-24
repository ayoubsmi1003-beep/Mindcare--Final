# MindCare OS — guide d'installation du cabinet

Un seul dossier pour les deux PC : **`MindCare OS`** (environ 4,6 Go, copié sur une clé USB).
Il contient `Installer-MindCare.cmd`. Un installateur classique `Setup.exe` n'est pas
possible : le contenu dépasse la limite de 2 Go de l'outil d'installation Windows (NSIS).
`SHA256SUMS-win-unpacked.txt` permet de vérifier que la copie est intacte.

## 1. Ce que contient l'installation

- L'application, sa base de données (PostgreSQL), l'assistant vocal et l'IA locale.
  **Rien n'est téléchargé** après l'installation ; aucune donnée patient ne quitte le PC.
- La base de référence : les livres (DSM, Maudsley, Stahl), le catalogue des
  médicaments, les modèles de documents et le papier à en-tête du Dr Larbi.
- **Aucun patient.** Le cabinet démarre vide.
- Deux comptes :

| Compte | Identifiant | Mot de passe | Rôle |
|---|---|---|---|
| Médecin | `drlarbi` | `admin` | tout le dossier médical |
| Accueil | `admin` | `admin` | rendez-vous, salle d'attente, paiements ; jamais une note clinique |

> ⚠️ Ces mots de passe sont connus. Aucun écran ne permet encore au médecin de
> changer le sien. Le médecin peut changer celui de l'accueil dans
> **Paramètres → Cabinet & postes**.

## 2. PC du médecin (une seule fois)

1. Dans le dossier `MindCare OS`, double-cliquer sur **`Installer-MindCare.cmd`**, taper **M**
   (PC médecin), puis accepter la demande de Windows. L'application est copiée dans
   `C:\Program Files\MindCare OS` et un raccourci est créé sur le Bureau.
2. Ouvrir **MindCare OS** depuis le Bureau.
3. Attendre l'écran de connexion. La première préparation prend **5 à 10 minutes** :
   ne pas fermer MindCare.
4. Se connecter avec `drlarbi` / `admin`.

## 3. PC de l'accueil (une seule fois, sur le même Wi-Fi)

1. Double-cliquer sur **`Installer-MindCare.cmd`**, taper **A** (accueil), accepter la demande
   de Windows, puis ouvrir MindCare depuis le Bureau. Le PC du médecin doit être allumé.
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

- Les données du cabinet sont dans `C:\ProgramData\MindCare`. Une mise à jour ou une
  désinstallation **ne les efface pas**.
- Mettre à jour = relancer `Installer-MindCare.cmd` depuis le nouveau dossier.
- Pas encore vérifié sur vos deux vrais PC : le premier essai au cabinet sert de réception
  (voir `docs/QUALIFICATION-DEUX-PC.md`).
