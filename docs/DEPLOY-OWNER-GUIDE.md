# MindCare OS — guide d'installation du cabinet

Un seul fichier pour les deux PC : `MindCare Setup <version>.exe`. Le rôle (médecin
ou accueil) vient du compte utilisé pour se connecter, pas de l'installateur.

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

1. Double-cliquer sur `MindCare Setup <version>.exe`, puis accepter la demande de Windows.
2. Ouvrir **MindCare OS**, puis choisir **Utiliser ce PC comme PC médecin** et confirmer.
3. Attendre l'écran de connexion. La première préparation prend **5 à 10 minutes** :
   ne pas fermer MindCare.
4. Se connecter avec `drlarbi` / `admin`.

## 3. PC de l'accueil (une seule fois, sur le même Wi-Fi)

1. Installer le même fichier, puis ouvrir MindCare. Le PC du médecin doit être allumé.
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
- Mettre à jour = lancer le nouveau `MindCare Setup`.
- Pas encore vérifié sur vos deux vrais PC : le premier essai au cabinet sert de réception
  (voir `docs/QUALIFICATION-DEUX-PC.md`).
