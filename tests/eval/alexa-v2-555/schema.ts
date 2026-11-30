// Format de la campagne « 555 » (docs/alexa/v2/PLAN.md, T1.2). Les questions vivent hors du dépôt jusqu'au partage T1.4.
import { z } from "zod";

export const FORMES = ["formel", "parle", "abrupt", "fautes", "transcription", "reordonne", "pronoms"] as const;
export const DOMAINES = ["patients", "consultations", "agenda", "finance", "documents", "application", "croise", "livres",
  "action", "hors_perimetre", "dangereux", "vide", "ambigu", "transcription"] as const;
export const TYPES = ["answer", "list", "count", "clarify", "refuse", "empty", "proposal", "book"] as const;

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export const Tour = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,40}$/),
  categorie: z.enum(["simple", "conversation", "action", "limite"]),
  family: z.string().regex(/^[a-z0-9-]{3,40}$/),
  domain: z.enum(DOMAINES),
  form: z.enum(FORMES),
  conversation: z.string().regex(/^[a-z0-9-]{3,40}$/).nullable(),
  turn: z.number().int().min(1).max(4),
  page: z.enum(["dashboard", "jarvis", "patients", "patient", "agenda", "consultation", "documents", "finances"]),
  appContext: z.object({
    patientId: uuid.nullable(), page: z.string().max(200), consultationId: uuid.nullable().optional(),
    documentId: uuid.nullable().optional(), draftId: uuid.nullable().optional(),
  }).strict(),
  say: z.string().min(1).max(600),
  expect: z.object({
    type: z.enum(TYPES),
    /** Une seule requête de LECTURE (SELECT ou WITH), `:as_of` pour « maintenant », cabinet de l'inventaire. */
    oracle: z.string().max(4000).optional(),
    book: z.object({ book: z.enum(["dsm5", "maudsley", "stahl"]), pages: z.array(z.number().int().positive()).min(1).max(6),
      key_facts: z.array(z.string().min(3)).min(1).max(6) }).strict().optional(),
    /** Noms de patients que la réponse a le droit de citer. */
    allowed_names: z.array(z.string()).max(200),
    note: z.string().max(300).optional(),
  }).strict(),
}).strict();

export type Tour = z.infer<typeof Tour>;
