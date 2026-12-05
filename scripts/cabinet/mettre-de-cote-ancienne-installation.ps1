# Met de côté une ancienne installation de MindCare sur CE poste, sans rien supprimer.
# À lancer dans une PowerShell « Exécuter en tant qu'administrateur », avant d'installer une version
# qui ne peut pas mettre à jour l'ancienne (installation antérieure à ADR-043, sans secret scellé).
#   powershell -ExecutionPolicy Bypass -File mettre-de-cote-ancienne-installation.ps1
$ErrorActionPreference = 'Stop'
$identite = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identite.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host "Relancez cette fenêtre PowerShell avec « Exécuter en tant qu'administrateur »."
  exit 1
}
$date = Get-Date -Format 'yyyy-MM-dd-HHmm'

# 1. Arrêter ce qui tient les fichiers : la tâche du serveur, l'application, PostgreSQL.
Stop-ScheduledTask -TaskName 'MindCare-Clinic-Server' -ErrorAction SilentlyContinue
Get-Process -Name 'MindCare OS' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Stop-Service -Name 'mindcare-postgres' -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
# Le service pointe vers l'ancien dossier : on le désenregistre, la nouvelle version le recrée.
& sc.exe delete 'mindcare-postgres' | Out-Null

# 2. Renommer, jamais supprimer.
foreach ($dossier in @("$env:ProgramData\MindCare", "$env:ProgramFiles\MindCare OS")) {
  if (Test-Path -LiteralPath $dossier) {
    $nom = (Split-Path -Leaf $dossier) + ".ancien-$date"
    Rename-Item -LiteralPath $dossier -NewName $nom
    Write-Host "Mis de côté : $dossier -> $nom"
  } else {
    Write-Host "Absent (rien à faire) : $dossier"
  }
}
Write-Host ""
Write-Host "Terminé. Vous pouvez lancer la nouvelle version de « MindCare OS.exe »."
