/**
 * DPAPI LocalMachine seal/unseal of a short secret (ADR-043). Kept apart from
 * `serveur-cabinet.ts`, which imports the orchestrator: the reverse import would be circular.
 * The secret travels only through the child's environment, never its command line.
 */
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const powershell = (): string => path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

// Under SYSTEM on a busy PC, PowerShell took over 10 s to start (2026-12-06): the clinic server died on its TLS secret.
const DELAI_POWERSHELL_MS = 180_000;
const ESSAIS = 3;

function lancerUneFois(commande: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(powershell(), ["-NoProfile", "-NonInteractive", "-Command", commande], { env: { ...process.env, ...env }, windowsHide: true, timeout: DELAI_POWERSHELL_MS, maxBuffer: 8192, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(new Error("dpapi"));
      else resolve(stdout);
    });
  });
}

async function lancer(commande: string, env: Record<string, string>): Promise<string> {
  for (let essai = 1; ; essai++) {
    try { return await lancerUneFois(commande, env); }
    catch (e) { if (essai >= ESSAIS) throw e; await new Promise((r) => setTimeout(r, 2_000 * essai)); }
  }
}

export async function scellerSecretMachine(fichier: string, valeur: string): Promise<void> {
  if (!path.isAbsolute(fichier) || !valeur || /[\r\n]/.test(valeur) || valeur.length > 512) throw new Error("SECRET_MACHINE: argument invalide.");
  await lancer(
    "Add-Type -AssemblyName System.Security; $b = [Text.Encoding]::UTF8.GetBytes($env:MINDCARE_SECRET_VALUE); [IO.File]::WriteAllBytes($env:MINDCARE_SECRET_FILE, [Security.Cryptography.ProtectedData]::Protect($b, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine))",
    { MINDCARE_SECRET_FILE: fichier, MINDCARE_SECRET_VALUE: valeur },
  ).catch(() => { throw new Error("SECRET_MACHINE: scellement impossible sur ce poste."); });
}

export async function descellerSecretMachine(fichier: string): Promise<string> {
  if (!path.isAbsolute(fichier) || !existsSync(fichier) || statSync(fichier).size > 8192) throw new Error("SECRET_MACHINE: secret absent ou invalide.");
  const sortie = await lancer(
    "Add-Type -AssemblyName System.Security; try { $value = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:MINDCARE_SECRET_FILE), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine); [Console]::Out.Write([Text.Encoding]::UTF8.GetString($value)) } catch { exit 1 }",
    { MINDCARE_SECRET_FILE: fichier },
  ).catch(() => "");
  if (!sortie || /[\r\n]/.test(sortie) || sortie.length > 512) throw new Error("SECRET_MACHINE: secret illisible sur ce poste.");
  return sortie;
}
