@echo off
rem Rapport materiel MindCare : aucune donnee patient, rien ne quitte le poste.
setlocal
set "ICI=%~dp0"
set "APPLI=%ICI%..\..\MindCare OS.exe"
if exist "%APPLI%" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%APPLI%" "%ICI%rapport-materiel.mjs" %*
) else (
  node "%ICI%rapport-materiel.mjs" %*
)
echo.
pause
