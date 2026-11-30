// Clone d'évaluation de la base synthétique : `mindcare` est LUE (pg_dump), jamais écrite ni supprimée.
// Usage : node scripts/alexa-v2/clone-db.mjs [cible] [--check | --self-test]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const CONTENEUR = "mc-p3";
const SOURCE = "mindcare";
const CIBLE_AUTORISEE = /^mindcare_eval(_[a-z0-9]+)?$/;
const COMPTES = "SELECT (SELECT count(*) FROM app.patients), (SELECT count(*) FROM app.consultations), (SELECT count(*) FROM app.knowledge_chunks)";

/** Le nom finit dans une commande shell du conteneur : rien d'autre que ce motif ne passe. */
function assertCible(nom) {
  if (!CIBLE_AUTORISEE.test(nom)) throw new Error(`cible refusée : « ${nom} » (attendu ${CIBLE_AUTORISEE})`);
  return nom;
}

const docker = (...args) => execFileSync("docker", ["exec", CONTENEUR, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const sql = (base, requete) => docker("psql", "-U", "postgres", "-d", base, "-v", "ON_ERROR_STOP=1", "-Atc", requete).trim();
const existe = (base) => sql("postgres", `SELECT 1 FROM pg_database WHERE datname = '${base}'`) === "1";
// PGOPTIONS vaut dès la connexion ; un SET dans le même `-c` ne protégeait pas la requête qui le suit.
const enLectureSeule = (base, requete) => execFileSync("docker", ["exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", CONTENEUR,
  "psql", "-U", "postgres", "-d", base, "-v", "ON_ERROR_STOP=1", "-Atc", requete], { encoding: "utf8" }).trim();
const comptes = (base) => {
  assert.equal(enLectureSeule(base, "SHOW transaction_read_only"), "on", "lecture seule non appliquée");
  return enLectureSeule(base, COMPTES).split("|").map(Number);
};

function selfTest() {
  for (const nom of ["mindcare_eval", "mindcare_eval_livres"]) assert.equal(assertCible(nom), nom);
  for (const nom of [SOURCE, "postgres", "mindcare_eval;dropdb mindcare", "mindcare_evaluation", "alexa_eval_v9_fixture_20261030", ""]) {
    assert.throws(() => assertCible(nom), /cible refusée/, nom);
  }
  console.log("self-test OK : seules les cibles mindcare_eval[_suffixe] sont acceptées, « mindcare » est refusée");
}

function main(args) {
  if (args.includes("--self-test")) return selfTest();
  const cible = assertCible(args.find((a) => !a.startsWith("--")) ?? "mindcare_eval");

  if (!args.includes("--check")) {
    if (existe(cible)) throw new Error(`« ${cible} » existe déjà : rien n'est écrasé (dropdb manuel du clone si voulu)`);
    docker("createdb", "-U", "postgres", cible);
    docker("bash", "-c", `set -o pipefail; pg_dump -U postgres -Fc ${SOURCE} | pg_restore -U postgres -d ${cible} --exit-on-error`);
    sql(cible, "ANALYZE");
  }

  const [source, clone] = [comptes(SOURCE), comptes(cible)];
  console.log(`${cible} : patients=${clone[0]} consultations=${clone[1]} passages=${clone[2]}`);
  assert.deepEqual(clone, source, "le clone diffère de la source");
  console.log("identique à la source");
}

try {
  main(process.argv.slice(2));
} catch (erreur) {
  console.error(`ÉCHEC — ${erreur.message}`);
  process.exit(1);
}
