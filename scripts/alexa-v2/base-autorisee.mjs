// Which database the evaluation tools may touch. `mindcare` (no backup) only with the owner's decision spelled out on the command line.
export const DECISION = "--decision-proprietaire-2026-12-03";
export const baseAutorisee = (db, args = process.argv) => /^mindcare_eval(_[a-z0-9]+)?$/.test(db) || (db === "mindcare" && args.includes(DECISION));
