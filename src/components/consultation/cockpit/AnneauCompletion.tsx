"use client";

import { frConsultationCockpit } from "@/i18n/consultation-cockpit";

/**
 * L'anneau de complétion SOAP : n rubriques remplies sur 4. L'arc grandit en
 * douceur (transition CSS) ; l'aria-label et le titre portent le sens pour le
 * lecteur d'écran et pour ceux qui ne distinguent pas les couleurs.
 */
export function AnneauCompletion({
  remplis,
  total,
}: {
  readonly remplis: number;
  readonly total: number;
}): React.JSX.Element {
  const rayon = 9;
  const circonference = 2 * Math.PI * rayon;
  return (
    <span
      role="img"
      aria-label={frConsultationCockpit.anneau(remplis, total)}
      title={frConsultationCockpit.anneau(remplis, total)}
      className="inline-flex items-center"
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <g transform="rotate(-90 12 12)" fill="none" strokeWidth="3.5" strokeLinecap="round">
          <circle cx="12" cy="12" r={rayon} stroke="currentColor" className="text-rule" />
          <circle
            cx="12"
            cy="12"
            r={rayon}
            stroke="currentColor"
            className="text-action-600 transition-all duration-normal ease-out"
            strokeDasharray={`${String((circonference * remplis) / total)} ${String(circonference)}`}
          />
        </g>
      </svg>
    </span>
  );
}
