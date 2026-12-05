/**
 * Installation automatique depuis un dossier non protégé — premier lancement.
 *
 * ═══ LE PROBLÈME QUE CE MODULE SUPPRIME ═════════════════════════════════════
 *
 * Le serveur du cabinet exige que son dossier ne soit pas modifiable par un
 * compte Windows ordinaire (sinon n'importe quel utilisateur pourrait remplacer
 * le binaire qui lit les dossiers patients). Un dossier copié sur le Bureau,
 * dans le profil ou sur une clé USB ne peut donc pas être configuré — et le
 * refus, quoique correct, obligeait à comprendre puis à refaire une copie.
 *
 * Ici, l'application constate elle-même qu'elle n'est pas au bon endroit,
 * demande l'accord de l'utilisateur, se copie vers `C:\Program Files\MindCare
 * OS` avec les ACL attendues, crée le raccourci du Bureau et se relance. C'est
 * le comportement d'un installeur, sans en être un : aucun registre de
 * désinstallation, aucun service caché, et `%ProgramData%\MindCare` n'est
 * jamais touché.
 *
 * ═══ CE QU'ELLE NE FAIT JAMAIS ══════════════════════════════════════════════
 *
 * · elle ne copie rien sans un accord explicite (boîte Oui/Quitter) ;
 * · elle ne s'auto-élève pas en silence : Windows affiche son autorisation ;
 * · elle ne lance pas l'application avec le jeton administrateur — la nouvelle
 *   instance part par l'Explorateur, donc avec le compte de l'utilisateur ;
 * · elle ne supprime ni ne déplace l'ancienne copie.
 */

import { app, dialog } from "electron";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const CIBLE = "C:\\Program Files\\MindCare OS";

/**
 * Un emplacement est « protégé » s'il est sous Program Files, ou s'il est un
 * dossier de premier niveau d'un volume (`C:\MindCare`), que seul un
 * administrateur peut créer. Le script de configuration revérifie ensuite les
 * ACL réelles, fichier par fichier : cette fonction ne fait qu'éviter une
 * invite inutile quand l'application est déjà bien placée.
 */
export function emplacementProtege(install: string): boolean {
  const programFiles = (process.env["ProgramFiles"] ?? "C:\\Program Files").toLowerCase();
  if (install.toLowerCase().startsWith(`${programFiles}\\`)) return true;
  return /^[A-Za-z]:\\[^\\]+$/.test(install);
}

function scriptInstallation(source: string): string {
  const s = source.replaceAll("'", "''");
  return `
$ErrorActionPreference = 'Stop'
$source = '${s}'
$cible  = '${CIBLE.replaceAll("'", "''")}'

Write-Host "Installation de MindCare dans $cible ..."

# ═══ 1. CE QUI VERROUILLE LES FICHIERS ═══════════════════════════════════════
# Trouvé par échec réel : « La copie a échoué (robocopy 16) » alors que le
# dossier était accessible. Le service du cabinet tourne sous SYSTEM et exécute
# « MindCare OS.exe » DEPUIS ce dossier : robocopy ne peut pas remplacer un
# exécutable en cours d'exécution. On arrête donc le service et l'application
# avant de copier — jamais l'inverse.
$tache = Get-ScheduledTask -TaskName 'MindCare-Clinic-Server' -ErrorAction SilentlyContinue
if ($null -ne $tache -and $tache.State -eq 'Running') {
  Stop-ScheduledTask -TaskName 'MindCare-Clinic-Server' -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}
Get-Process -Name 'MindCare OS' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
# Le service PostgreSQL exécute resources\\pgsql DEPUIS ce dossier : sans cet arrêt, l'ancien
# « resources » survivait à la suppression (constaté le 2026-11-26). Le serveur du cabinet le redémarre.
Stop-Service -Name 'mindcare-postgres' -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
# The service points at the old folder's binaries, which is kept below: unregister it, the clinic server
# registers it again from the new folder at its next start (data untouched, ADR-043).
& sc.exe delete 'mindcare-postgres' | Out-Null

# ═══ 2. REPARTIR D'UN DOSSIER PROPRE ═════════════════════════════════════════
# Les données du cabinet vivent dans %ProgramData%\\MindCare, jamais ici. Un
# dossier d'application à moitié remplacé est pire qu'un dossier absent.
if (Test-Path -LiteralPath $cible) {
  if (Test-Path -LiteralPath (Join-Path $cible 'data\\PG_VERSION')) {
    Write-Host "Le dossier d'installation contient une base de donnees : arret par securite."
    Start-Sleep -Seconds 8
    exit 1
  }
  # ADR-043: the previous version is kept beside the new one (rollback = rename back), never deleted outright.
  $precedente = Join-Path (Split-Path -Parent $cible) 'MindCare OS (precedente)'
  if (Test-Path -LiteralPath $precedente) { Remove-Item -LiteralPath $precedente -Recurse -Force -ErrorAction SilentlyContinue }
  Rename-Item -LiteralPath $cible -NewName 'MindCare OS (precedente)' -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $cible) { Remove-Item -LiteralPath $cible -Recurse -Force -ErrorAction SilentlyContinue }
}
New-Item -ItemType Directory -Force -Path $cible | Out-Null

# ═══ 3. COPIER, ET DIRE POURQUOI SI ÇA ÉCHOUE ════════════════════════════════
# L'ancienne version ne rendait qu'un code (« robocopy 16 »), sans le fichier
# fautif : impossible à diagnostiquer depuis le cabinet.
$journal = Join-Path $env:TEMP 'mindcare-installation.log'
# /R:20 /W:3 : constaté le 2026-11-17, base.dump (337 Mo) « utilisé par un autre processus »
# (antivirus qui analyse le fichier) ; 2 s d'attente ne suffisaient pas, 1 min suffit.
# Guillemets explicites : PowerShell 5.1 ne cite pas les éléments de -ArgumentList, et
# « C:\\Program Files\\MindCare OS » coupé aux espaces donne robocopy 16 sans journal
# (constaté le 2026-11-26 ; l'écran montrait alors l'ancien journal du 17).
Remove-Item -LiteralPath $journal -Force -ErrorAction SilentlyContinue
$code = (Start-Process -FilePath 'robocopy.exe' -ArgumentList @("\`"$source\`"", "\`"$cible\`"", '/E', '/COPY:DAT', '/DCOPY:DA', '/R:20', '/W:3', '/NP', "\`"/LOG:$journal\`"") -Wait -PassThru).ExitCode
if ($code -ge 8) {
  Write-Host "La copie a echoue (robocopy $code). Detail dans $journal"
  Get-Content -LiteralPath $journal -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "   $_" }
  Start-Sleep -Seconds 10
  exit 1
}

icacls $cible /setowner '*S-1-5-32-544' /T /C | Out-Null
icacls $cible /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
# Tout le contenu hérite de la racine. Un sous-dossier resté d'une version précédente garde sinon
# les ACL protégées de configurer-cabinet.ps1 (Utilisateurs RX sans héritage) : ses nouveaux
# fichiers devenaient illisibles et MindCare ne démarrait plus (app.asar refusé, 2026-11-26).
icacls (Join-Path $cible '*') /reset /T /C /Q | Out-Null

$bureau = [Environment]::GetFolderPath('CommonDesktopDirectory')
if ($bureau) {
  $shell = New-Object -ComObject WScript.Shell
  $lien = $shell.CreateShortcut((Join-Path $bureau 'MindCare OS.lnk'))
  $lien.TargetPath = (Join-Path $cible 'MindCare OS.exe')
  $lien.WorkingDirectory = $cible
  $lien.IconLocation = (Join-Path $cible 'MindCare OS.exe') + ',0'
  $lien.Description = 'MindCare OS - cabinet'
  $lien.Save()
}

# Ce PC était-il déjà configuré comme hôte ? Si oui, la tâche Windows doit
# pointer vers le nouveau dossier et le service redémarrer.
$desktop = Join-Path $env:ProgramData 'MindCare\\desktop.json'
if (Test-Path -LiteralPath $desktop) {
  try {
    $configuration = Get-Content -Raw -LiteralPath $desktop | ConvertFrom-Json
    if ($configuration.mode -eq 'host') {
      Write-Host "Mise a jour du service du cabinet ..."
      & (Join-Path $cible 'resources\\cabinet\\configurer-cabinet.ps1') -Mode Host -InstallDir $cible | Out-Null
    }
  } catch {
    Write-Host "Le service du cabinet n'a pas pu etre reconfigurer ; l'application le signalera."
  }
}

# Relance par l'Explorateur : la nouvelle instance garde le compte de
# l'utilisateur, jamais le jeton administrateur de ce script.
Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + (Join-Path $cible 'MindCare OS.exe') + '"')
exit 0
`;
}

/**
 * Rend `true` quand l'application peut continuer (déjà bien installée), `false`
 * quand elle vient d'être copiée (l'instance courante doit s'arrêter) ou quand
 * l'utilisateur a refusé.
 */
export async function garantirInstallation(): Promise<boolean> {
  if (!app.isPackaged) return true;

  const install = path.dirname(process.execPath);
  if (emplacementProtege(install)) return true;

  const reponse = await dialog.showMessageBox({
    type: "question",
    title: "MindCare OS",
    message: `MindCare doit être installé dans ${CIBLE}.`,
    detail:
      "Cliquez sur Installer : Windows demandera une autorisation, puis l'application sera copiée et relancée. " +
      "Vos données du cabinet ne sont ni déplacées ni modifiées.",
    buttons: ["Installer", "Quitter"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (reponse.response !== 0) return false;

  const dossierTemp = app.getPath("temp");
  mkdirSync(dossierTemp, { recursive: true });
  const script = path.join(dossierTemp, `mindcare-install-${Date.now()}.ps1`);
  writeFileSync(script, scriptInstallation(install), "utf8");

  const powershell = path.join(
    process.env["SystemRoot"] ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const echappe = (valeur: string): string => valeur.replaceAll("'", "''");
  const lancement =
    `$p = Start-Process -FilePath '${echappe(powershell)}' ` +
    `-ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','${echappe(script)}') ` +
    `-Verb RunAs -Wait -PassThru; exit $p.ExitCode`;

  await new Promise<void>((resoudre) => {
    execFile(
      powershell,
      ["-NoProfile", "-NonInteractive", "-Command", lancement],
      { windowsHide: true, timeout: 30 * 60_000 },
      () => resoudre(),
    );
  });

  return false;
}
