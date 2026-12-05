/**
 * `httpDbPort` — l'implémentation NAVIGATEUR de `DbPort` (ADR-020).
 *
 * C'est la moitié visible de la bascule : les 14 fichiers de `src/services/*`
 * n'ont pas changé d'une ligne, mais ce qu'ils appellent parle désormais à
 * `/api/db/*` au lieu de PostgREST.
 *
 * ═══ CE QUI DISPARAÎT DU NAVIGATEUR, ET C'EST TOUT L'OBJET ═════════════════
 *
 * Plus de client Supabase, donc plus de clé `anon` dans le paquet, plus de JWT
 * en `localStorage`, plus d'URL de projet. Le navigateur ne détient plus AUCUN
 * identifiant de base : il détient un cookie `httpOnly` qu'il ne peut même pas
 * lire. Un XSS qui vidait auparavant `localStorage` de son jeton n'a plus rien
 * à voler — il peut faire des requêtes AU NOM de l'utilisatrice, mais il ne peut
 * pas exfiltrer une session pour la rejouer ailleurs.
 *
 * ═══ `credentials: "same-origin"` — ÉCRIT, PAS SUPPOSÉ ═════════════════════
 *
 * C'est le défaut de `fetch` dans les navigateurs modernes, mais l'écrire est
 * ce qui garantit que le cookie part. L'omettre et se tromper produit le
 * symptôme le plus coûteux à diagnostiquer du dispositif : chaque requête rend
 * 401, l'écran renvoie vers la connexion, la connexion réussit, et l'écran
 * suivant renvoie encore vers la connexion. On l'écrit.
 */

import { fr } from "@/i18n/fr";

import type { AppError, AppErrorCode } from "../errors";
import { erreurDepuisEnveloppeEdge, toAppError } from "../errors";
import type { Result } from "../result";
import { err, ok } from "../result";
import type {
  DbPort,
  EtatInstallation,
  ProvisionnementOwner,
  RpcArgs,
  SelectSpec,
  SessionInfo,
  SignInCredentials,
} from "./port";

/**
 * L'enveloppe que rendent toutes les routes : `{ ok, data }` ou `{ ok, code }`.
 * C'est la même convention que `Result<T>`, délibérément — la frontière HTTP ne
 * réinvente pas un protocole d'erreur, elle transporte celui du dépôt.
 */
interface Enveloppe {
  readonly ok?: unknown;
  readonly data?: unknown;
  /** Forme des routes `/api/db/*` : le code est à la racine. */
  readonly code?: unknown;
  /**
   * Forme des routes `/api/jarvis/*` : le code est imbriqué dans `error`.
   *
   * ⚠️ LES DEUX FORMES COEXISTENT, ET CE N'EST PAS UNE NÉGLIGENCE. Les routes
   * Jarvis reprennent mot pour mot l'enveloppe des anciennes Edge Functions,
   * parce que `src/services/jarvis*.ts` la lit — et la phase 5 s'interdit de
   * modifier les services. Uniformiser les deux formes imposerait de toucher
   * `jarvis.ts`, `jarvis-voix.ts` et `resume-cas.ts`, c'est-à-dire d'élargir la
   * phase là où elle doit rester mécanique.
   */
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
}

/**
 * Les codes que la frontière est autorisée à prononcer.
 *
 * ⚠️ NE PAS PASSER CES CODES À `classify()` DE `errors.ts`. Cette fonction
 * traduit des SQLSTATE (`42501`, `23505`) et des codes d'auth Supabase — pas
 * des `AppErrorCode`. Lui donner « interdit » rendrait « inattendu », et
 * l'écran afficherait « une erreur inattendue » là où l'utilisatrice devrait
 * lire « vous n'avez pas accès ». Mesuré en écrivant ce fichier.
 *
 * On construit donc l'`AppError` directement, avec le message d'`fr.erreurs`
 * — le même que celui qu'aurait produit le chemin PostgREST pour ce code.
 *
 * Cette table vit ICI et non dans `errors.ts` parce que la phase 4 s'interdit
 * de modifier `src/services/**` hors de `db/` : c'est son critère
 * d'acceptation, et le tenir vaut mieux qu'une factorisation.
 */
const CODES_FRONTIERE: ReadonlySet<string> = new Set<AppErrorCode>([
  "hors-ligne",
  "non-authentifie",
  "identifiants-refuses",
  "interdit",
  "introuvable",
  "conflit",
  "regle-metier",
  "indisponible",
  "transcription",
  "synthese",
  "analyse",
  "connaissance",
  // ⚠️ « inattendu » N'EST PAS DANS CETTE LISTE, et son absence est le point.
  // Le contrôle V1.1 de `preflight.sh` interdit d'écrire ce code hors
  // d'`errors.ts` : « chaque échec porte sa cause réelle, jamais un aveu
  // générique ». L'accepter ici reviendrait à relayer fidèlement l'aveu du
  // serveur au lieu de le qualifier.
  //
  // Un serveur qui répondrait `code: "inattendu"` tombe donc dans le repli
  // ci-dessous, qui appelle `toAppError` AVEC le contexte du transport. Le code
  // final est le même ; ce qui change est qu'il porte alors le `context` et le
  // statut HTTP, c'est-à-dire de quoi diagnostiquer.
]);

function erreurDepuisCodeFrontiere(code: string, contexte: string): AppError {
  const connu = code as AppErrorCode;
  return {
    code: connu,
    message: fr.erreurs[connu],
    technical: code,
    context: contexte,
  };
}

/**
 * Traduit une réponse en `Result`, SANS jamais laisser fuir un détail de
 * transport. Le code applicatif vient du serveur ; s'il est absent ou
 * inconnu, on retombe sur `toAppError`, qui est la référence du dépôt.
 */
async function lireEnveloppe<T>(reponse: Response, contexte: string): Promise<Result<T>> {
  let corps: Enveloppe | undefined;
  try {
    corps = (await reponse.json()) as Enveloppe;
  } catch {
    corps = undefined;
  }

  if (reponse.ok && corps?.ok === true) {
    return ok(corps.data as T);
  }

  // Forme Jarvis : `{ ok:false, error:{ code } }`. Le classement passe par
  // `erreurDepuisEnveloppeEdge`, LA source de vérité du dépôt pour ces codes —
  // c'est elle qui sait que `transcription-indisponible` doit devenir
  // `transcription` et non `indisponible`, distinction pour laquelle
  // `errors.ts` a trois codes séparés.
  const codeEdge = typeof corps?.error?.code === "string" ? corps.error.code : undefined;
  if (codeEdge !== undefined) {
    return err(erreurDepuisEnveloppeEdge(codeEdge, contexte));
  }

  // Forme `/api/db/*` : le code est à la racine.
  const code = typeof corps?.code === "string" ? corps.code : undefined;
  if (code !== undefined && CODES_FRONTIERE.has(code)) {
    return err(erreurDepuisCodeFrontiere(code, contexte));
  }

  // ═══ PAS DE CODE EXPLOITABLE — ET LE STATUT PORTE L'INFORMATION ══════════
  //
  // LM54.3 : une 503 d'un mandataire (page HTML, corps tronqué, ou un code
  // que la frontière ne connaît pas) retombait sur `toAppError({ status })`
  // → `inattendu`, c'est-à-dire « panique à investiguer » là où le statut
  // disait déjà « la dépendance de données manque ». Réciproquement, une 401
  // sans corps devenait `inattendu` au lieu de « session expirée ».
  //
  // Le statut HTTP EST une information de classement fiable pour les deux
  // cas où il suffit à lui seul :
  //   · 503 → `indisponible` : le service de données manque, rien n'est perdu ;
  //   · 401 → `non-authentifie` : la session a cessé d'être valable.
  // Tout le reste (502 d'un mandataire, corps malformé, 500) reste du
  // ressort de `toAppError` : on ne devine pas une cause que le statut ne
  // porte pas.
  if (reponse.status === 503) {
    return err(erreurDepuisCodeFrontiere("indisponible", contexte));
  }
  if (reponse.status === 401) {
    return err(erreurDepuisCodeFrontiere("non-authentifie", contexte));
  }

  // Une 502 d'un mandataire, une page d'erreur HTML, un corps tronqué. On
  // laisse `toAppError` classer, ce qui donnera `inattendu` plutôt qu'une
  // affirmation fausse sur la cause.
  return err(toAppError({ status: reponse.status }, contexte));
}

/**
 * LM54.3 — normalise l'échec de transport AVANT classification.
 *
 * Une `DOMException` d'interruption (délai dépassé) porte `code` NUMÉRIQUE
 * `0` — le champ historique du DOM, pas un code d'erreur applicatif. Or
 * `isNetworkFailure` de `errors.ts` refuse d'écouter `name` dès que
 * `raw.code` est défini et non vide : `0 !== ""` est vrai, donc une
 * `AbortError` de délai était classée `inattendu` au lieu de `hors-ligne`.
 * Mesuré par `tests/unit/http-classification.test.ts` (« délai dépassé »).
 *
 * On ne touche pas à `errors.ts` (sa table SQLSTATE/Supabase est la source
 * de vérité du dépôt) : on traduit ICI, à la frontière, en un objet que
 * `isNetworkFailure` sait lire — `TypeError`/`AbortError`/`NetworkError`
 * sont tous dans `NOMS_TRANSPORT`, sans `code`.
 */
function normaliserEchecTransport(brut: unknown): unknown {
  if (brut instanceof Error) {
    const traduit = new Error(brut.message);
    traduit.name = brut.name;
    return traduit;
  }
  return brut;
}

/**
 * Un `fetch` qui ne lève jamais. Une coupure réseau doit devenir `hors-ligne`,
 * pas une exception qui traverse la couche de services — c'est la promesse de
 * `src/services/result.ts`, et elle vaut ici comme partout.
 *
 * ═══ LM54.3 — DISTINGUER LES CAUSES DE TRANSPORT, NE PAS LES FONDRE ═════════
 *
 * Un `TypeError` de `fetch` peut vouloir dire trois choses différentes, et
 * le diagnostic n'est pas le même :
 *   · réseau coupé / serveur absent → `hors-ligne` : rien n'est perdu, la
 *     consultation continue (I20) ;
 *   · délai dépassé (`AbortError`) → toujours `hors-ligne`, mais le nom
 *     d'origine est conservé dans `cause`, pour que le journal distingue
 *     « personne ne répond » de « la réponse tarde » ;
 *   · réponse qui n'est PAS du JSON (page d'erreur d'un mandataire,
 *     HTML tronqué) → c'est le `lireEnveloppe` ci-dessous qui la classe.
 */
async function poster<T>(
  chemin: string,
  corps: unknown,
  contexte: string,
  signal?: AbortSignal,
): Promise<Result<T>> {
  let reponse: Response;
  try {
    reponse = await fetch(chemin, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      credentials: "same-origin",
      // `RequestInit.signal` accepte `AbortSignal | null`, jamais `undefined`,
      // et `exactOptionalPropertyTypes` refuse de confondre les deux. On étale
      // la clé plutôt que de poser `undefined` — même règle que
      // `invokeFunctionStream`.
      ...(signal !== undefined && { signal }),
    });
  } catch (brut) {
    return err(toAppError(normaliserEchecTransport(brut), contexte));
  }
  return lireEnveloppe<T>(reponse, contexte);
}

export const httpDbPort: DbPort = {
  select: <T>(spec: SelectSpec) =>
    poster<readonly T[]>("/api/db/select", spec, `http.select:${spec.relation}`),

  rpc: <T>(name: string, args: RpcArgs) =>
    poster<readonly T[]>("/api/db/rpc", { name, args }, `http.rpc:${name}`),

  signIn: (credentials: SignInCredentials) =>
    poster<SessionInfo>(
      "/api/auth/sign-in",
      { email: credentials.email, password: credentials.password },
      "http.signIn",
    ),

  signOut: async () => {
    const r = await poster<null>("/api/auth/sign-out", {}, "http.signOut");
    return r.ok ? ok(undefined) : err(r.error);
  },

  getInstallationStatus: async () => {
    // Mêmes raisons que `getSession` : jamais mis en cache, l'état bascule
    // une fois pour toutes.
    let reponse: Response;
    try {
      reponse = await fetch("/api/auth/etat-installation", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch (brut) {
      return err(toAppError(brut, "http.getInstallationStatus"));
    }
    return lireEnveloppe<EtatInstallation>(reponse, "http.getInstallationStatus");
  },

  provisionOwnerAccount: (entree: ProvisionnementOwner) =>
    poster<{ userId: string }>("/api/auth/provisionner", entree, "http.provisionOwnerAccount"),

  getSession: async () => {
    // `GET`, et jamais mis en cache : la route fait glisser `last_seen_at`.
    // `cache: "no-store"` est explicite pour la même raison que
    // `force-dynamic` côté serveur — une session mise en cache serait
    // l'identité de quelqu'un d'autre servie à froid.
    let reponse: Response;
    try {
      reponse = await fetch("/api/auth/session", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch (brut) {
      return err(toAppError(brut, "http.getSession"));
    }
    return lireEnveloppe<SessionInfo | null>(reponse, "http.getSession");
  },

  /**
   * ⚠️ PHASE 5. Les cinq fonctions Jarvis vivent encore dans
   * `supabase/functions/` (Deno) et n'ont pas d'équivalent local : ces deux
   * méthodes visent `/api/jarvis/<nom>`, qui n'existe pas encore et rend donc
   * 404 → `introuvable`.
   *
   * C'est un choix explicite, pas un oubli. L'alternative — garder le client
   * Supabase pour ce seul chemin — laisserait la clé `anon` et l'URL du projet
   * dans le paquet navigateur, c'est-à-dire exactement ce que la phase 4 doit
   * faire disparaître. On préfère une fonctionnalité franchement inopérante
   * pendant une phase à une frontière à moitié franchie.
   *
   * Conséquence à connaître : Jarvis, la dictée et la voix sont HORS SERVICE
   * entre la phase 4 et la phase 5. Les écrans cliniques, eux, fonctionnent.
   */
  invokeFunction: <T>(name: string, body: unknown, signal?: AbortSignal) =>
    poster<T>(name === "alexa-summary" ? "/api/alexa/summary" : name === "alexa-qualify" ? "/api/alexa/qualify" : name === "alexa-turn-reattach" ? "/api/alexa/turn/reattach" : `/api/jarvis/${encodeURIComponent(name)}`, body, `http.invoke:${name}`, signal),

  invokeFunctionStream: async (name: string, body: unknown, signal?: AbortSignal) => {
    let reponse: Response;
    try {
      reponse = await fetch(name === "alexa-turn" ? "/api/alexa/turn" : `/api/jarvis/${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
        // `RequestInit.signal` accepte `AbortSignal | null`, jamais
        // `undefined`, et `exactOptionalPropertyTypes` refuse de confondre les
        // deux. On étale la clé plutôt que de poser `undefined`.
        ...(signal !== undefined && { signal }),
      });
    } catch (brut) {
      return err(toAppError(brut, `http.invokeStream:${name}`));
    }

    if (!reponse.ok || reponse.body === null) {
      return lireEnveloppe<ReadableStream<Uint8Array>>(
        reponse,
        `http.invokeStream:${name}`,
      );
    }
    // Le flux est rendu TEL QUEL : le protocole applicatif (SSE du chat, octets
    // audio de la voix) reste dans les services, comme du temps de l'adaptateur
    // Supabase. La frontière transporte, elle n'interprète pas.
    return ok(reponse.body);
  },
};

/**
 * Exécution d'un envoi préparé (`POST /api/communication/envoyer`).
 *
 * Même-origine, session cookie : ce fichier est l'un des trois seuls
 * autorisés à appeler `fetch`. La route serveur revérifie tout (état,
 * consentement, registre, egress) ; ici on transporte, on n'autorise rien.
 */
export function posterEnvoiCommunication(corps: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly canal: "whatsapp" | "facebook" | "instagram";
  readonly outil:
    | "whatsapp.envoyer_texte"
    | "whatsapp.envoyer_gabarit"
    | "facebook.envoyer_message_page"
    | "instagram.envoyer_reponse";
}): Promise<Result<{ idExterne: string | null }>> {
  return poster<{ idExterne: string | null }>(
    "/api/communication/envoyer",
    corps,
    "http.communication.envoyer",
  );
}

/**
 * Exécution d'un envoi préparé, EN RENVOYANT la `Response` brute.
 *
 * Pourquoi une fonction distincte de `posterEnvoiCommunication` : un refus
 * PROVIDER (fenêtre 24 h, app Meta non approuvée, destinataire) est rendu
 * par la route sous `{ ok:false, code:"refle", motif }`. `lireEnveloppe` ne
 * connaît que les codes FRONTIÈRE et classerait ce refus « inattendu »,
 * effaçant la vraie cause à l'écran. Rendre la `Response` permet à
 * `communication/envoi.ts` de lire CE SEUL champ — le `motif`, déjà filtré
 * côté serveur, jamais le corps brut de l'erreur provider.
 *
 * Seule frontière réseau du dépôt pour l'envoi : ce fichier est l'un des
 * trois seuls autorisés à appeler `fetch` (règle 1).
 */
export function posterEnvoiBrut(corps: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly canal: "whatsapp" | "facebook" | "instagram";
  readonly outil:
    | "whatsapp.envoyer_texte"
    | "whatsapp.envoyer_gabarit"
    | "facebook.envoyer_message_page"
    | "instagram.envoyer_reponse";
}): Promise<Response | null> {
  // `poster` intercepte déjà les pannes de transport et les rend en `Result`.
  // Ici on veut la `Response` : on réutilise donc le même `fetch` enrobé, mais
  // en rendant `null` sur coupure réseau (l'appelant classera « indisponible »).
  return fetch("/api/communication/envoyer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(corps),
  }).catch(() => null);
}

/**
 * Motif d'un refus PROVIDER, tel que la route le rend (`code: "refle"`).
 * L'enveloppe `{ ok:false, code }` de `lireEnveloppe` ne porte que des codes
 * FRONTIÈRE connus : un refus provider viendrait donc être classé
 * « inattendu », ce qui effacerait la VRAIE cause à l'écran. On lit donc le
 * corps nous-mêmes, et on ne rend QUE le `motif` — un texte de configuration
 * que la route a déjà filtré, jamais le corps brut de l'erreur provider.
 */
export async function lireMotifRefusProvider(reponse: Response): Promise<string | null> {
  if (reponse.status !== 422) return null;
  try {
    const corps: unknown = (await reponse.json()) as unknown;
    if (typeof corps !== "object" || corps === null) return null;
    const motif = (corps as { motif?: unknown }).motif;
    return typeof motif === "string" && motif !== "" ? motif : null;
  } catch {
    return null;
  }
}

/**
 * Vérification live d'une connexion (lecture seule). GET direct comme
 * `getSession` : la route ne prend que le canal en query, aucun corps.
 */
export async function lireTestConnexion(canal: "whatsapp" | "facebook" | "instagram"): Promise<
  Result<{
    readonly canal: string;
    readonly connecte: boolean;
    readonly capacites: readonly { readonly nom: string; readonly disponible: boolean }[];
  }>
> {
  let reponse: Response;
  try {
    reponse = await fetch(`/api/communication/connexions/tester?canal=${encodeURIComponent(canal)}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (brut) {
    return err(toAppError(brut, "http.communication.tester"));
  }
  return lireEnveloppe<{
    readonly canal: string;
    readonly connecte: boolean;
    readonly capacites: readonly { readonly nom: string; readonly disponible: boolean }[];
  }>(reponse, "http.communication.tester");
}

// ---------------------------------------------------------------------------
// Gestion des postes du cabinet (migration 178)
// ---------------------------------------------------------------------------
// Ces trois appels sont les SEULS du dépôt à viser des routes d'administration
// du cabinet. Elles ne sont atteignables que sur la machine hôte : le proxy
// TLS refuse `/api/cabinet/*` depuis le LAN, et la porte
// `app.autoriser_gestion_postes()` réserve le geste au médecin.
//
// ⚠️ AUCUNE DONNÉE PATIENT ICI : un nom de poste, un identifiant d'appareil et
// un code d'invitation. Le code est un secret éphémère — il n'est jamais
// journalisé.

export interface PosteAppaire {
  readonly deviceId: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
  readonly revokedAt: string | null;
  /** Vrai pour le poste qui interroge (comparaison d'empreinte côté serveur). */
  readonly current: boolean;
}

export interface InvitationCabinet {
  readonly code: string;
  readonly expiresAt: string;
}

export async function lirePostesAppaires(): Promise<Result<readonly PosteAppaire[]>> {
  let reponse: Response;
  try {
    reponse = await fetch("/api/cabinet/appareils", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (brut) {
    return err(toAppError(brut, "http.cabinet.postes"));
  }
  return lireEnveloppe<readonly PosteAppaire[]>(reponse, "http.cabinet.postes");
}

export function revoquerPosteAppaire(deviceId: string): Promise<Result<boolean>> {
  return poster<boolean>("/api/cabinet/appareils/revoquer", { deviceId }, "http.cabinet.revoquer");
}

export function demanderInvitationAppairage(): Promise<Result<InvitationCabinet>> {
  return poster<InvitationCabinet>("/api/cabinet/invitation", {}, "http.cabinet.invitation");
}

export function transmettreAftercare(patientId: string): Promise<Result<{ delivered: number; pending: number }>> {
  return poster("/api/aftercare/dispatch", { patientId }, "http.aftercare.dispatch");
}
export function qualificationAftercareRpc<T>(name: string, args: import("./port").RpcArgs): Promise<Result<readonly T[]>> {
  return poster("/api/aftercare/qualification/rpc", { name, args }, "http.aftercare.qualification");
}
export function synchroniserAftercare(input: { patientId: string; bindingId: string; objectId?: string; version?: number }): Promise<Result<boolean>> {
  return poster("/api/aftercare/control", input, "http.aftercare.control");
}
export interface AftercareSupportRelationship { id: string; recipientName: string; relationship: string; acceptedAt: string | null; verifiedAt: string | null; verifiedScopes: string[] }
export function gererSoutienAftercare(input: { patientId: string; bindingId: string; action: "list" } | { patientId: string; bindingId: string; action: "verify"; relationshipId: string; evidenceRef: string; scopes: string[]; requestId: string; confirmed: true }): Promise<Result<{ relationships?: AftercareSupportRelationship[] }>> {
  return poster("/api/aftercare/support", input, "http.aftercare.support");
}
export async function lireMediaAftercare(input: { bindingId: string; objectId: string; version: number; mediaId: string }): Promise<Result<Blob>> {
  try {
    const response = await fetch("/api/aftercare/media", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store", body: JSON.stringify(input) });
    if (!response.ok) return err(toAppError(new Error("AftercareUnavailable"), "http.aftercare.media"));
    return ok(await response.blob());
  } catch (cause) { return err(toAppError(cause, "http.aftercare.media")); }
}
export function lireSourceAftercare(input: { bindingId: string; reportId: string; reportVersion: number; recordId: string; version: number }): Promise<Result<{ id: string; kind: string; version: number; body: Record<string, unknown> }>> {
  return poster("/api/aftercare/sources", input, "http.aftercare.sources");
}
