import type { Plan } from "@/shared/alexa/v2/plan";

/**
 * The same facts said the way a person would say them. The gate's own sentence is the source: every figure of it must come back unchanged in the
 * new wording, or the original is kept. Nothing is added that the result does not hold.
 */
const figures = (text: string) => (text.match(/\d+/gu) ?? []).join(",");

/** A stable pick: the same question always gets the same wording, different questions get different ones. */
function pick<T>(options: readonly T[], seed: string): T {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return options[h % options.length]!;
}

const PREPOSITION = /^(?:en|depuis|jusqu|pour|de|du|des|au|aux|entre|avant|apres|après|sur|ce|cette|cet|le|la|les|aujourd|demain|hier|apres-demain|après-demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/iu;
// « mois precedent » is said « sur le mois précédent »; a date or a day is said as it is.
const UNIT = /^(mois|semaine|annee|trimestre)\b/iu;
const whenOf = (period: string | undefined) => {
  const p = period?.trim();
  if (!p) return "";
  const unit = UNIT.exec(p)?.[1]?.toLowerCase();
  if (unit) return ` sur ${unit === "annee" ? "l'" : unit === "semaine" ? "la " : "le "}${p}`;
  // « à ce jour » carries its own preposition.
  return ` ${PREPOSITION.test(p) || /^[aà] /iu.test(p) ? "" : "pour "}${p}`;
};

export function naturalLead(plan: Plan, lead: string, seed: string): string {
  const yesNo = /^(Oui|Non)\. /u.exec(lead);
  const body = yesNo ? lead.slice(yesNo[0].length) : lead;
  const none = /^Aucun (.+?) sur cette recherche\.(.*)$/su.exec(body);
  const counted = /^(\d+) ([^.]+?)\.(.*)$/su.exec(body);
  const when = whenOf(plan.period);
  let said: string | null = null;
  if (counted) {
    const [, n, noun, rest] = counted;
    const many = Number(n) > 1;
    const forms = yesNo
      ? [`Oui, vous en avez ${n}${when}.`, `Oui, il y en a ${n}${when}.`, `Oui : ${n} ${noun}${when}.`]
      : many || plan.output === "count"
        ? [`Vous avez ${n} ${noun}${when}.`, `Il y a ${n} ${noun}${when}.`, `Je compte ${n} ${noun}${when}.`]
        : [`Vous avez ${n} ${noun}${when}.`, `Il y a ${n} ${noun}${when}.`];
    said = `${pick(forms, seed)}${rest ?? ""}`;
  } else if (none) {
    const [, noun, rest] = none;
    const forms = yesNo
      ? [`Non, aucun ${noun}${when}.`, `Non, il n'y en a pas${when}.`, `Non, rien${when}.`]
      : [`Je ne trouve aucun ${noun}${when}.`, `Aucun ${noun}${when}.`, `Il n'y a aucun ${noun}${when}.`];
    said = `${pick(forms, seed)}${rest ?? ""}`;
  }
  // The check: same figures, in the same order. Otherwise the gate's own words stand.
  return said && figures(said) === figures(lead) ? said : lead;
}
