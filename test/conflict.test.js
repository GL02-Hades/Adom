"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { detectConflicts, groupConflicts } = require("../src/conflict");

let dossier;
const ADDRESS = "5, rue Parnas, 99117 Tiloint";

/** Écrit un fichier PLA de test avec les créneaux spécifiés. 
 * @param {string} fileName
 * @param {"home"|"worker"} type 
 * @param {string} raw 
 * @param {Array<{index:number,day:number,text:string}>} cells 
 * @returns {string} 
 * */
function creerPla(fileName, type, raw, cells = []) {
  const entete = type === "home" ? `### ${raw} -- ${ADDRESS}` : `### ${raw} -- Infirmière`;
  const lignes = [entete, "lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche"];
  for (let index = 0; index < 48; index += 1) {
    const jour = new Array(7).fill("vide");
    for (const cell of cells) if (cell.index === index) jour[cell.day] = cell.text;
    lignes.push(`${jour.join(";")};`);
  }
  const cible = path.join(dossier, fileName);
  fs.writeFileSync(cible, `${lignes.join("\r\n")}\r\n`, "utf8");
  return cible;
}

/** Crée le dossier jetable commun des tests. 
 * @returns {void} 
 * */
before(() => { dossier = fs.mkdtempSync(path.join(os.tmpdir(), "conflict-test-")); });
/** Supprime les fichiers temporaires après les tests. @returns {void} */
after(() => { fs.rmSync(dossier, { recursive: true, force: true }); });

/** Construit une situation C1 exploitable. 
 * @param {string} suffix 
 * @returns {string[]} 
 * */
function scenarioC1(suffix = "") {
  const home = creerPla(`S20_Dom_Alberti${suffix}.pla`, "home", "M. Alberti", [
    { index: 13, day: 0, text: "Infirmière (C. Gross)" },
  ]);
  const worker = creerPla(`S20_Int_Gross${suffix}.pla`, "worker", "C. Gross");
  return [home, worker];
}

test("C1 : domicile affecte l'intervenant alors que son planning est vide", () => {
  const result = detectConflicts({ paths: scenarioC1(), week: 20 });
  assert.equal(result.ok, true);
  assert.equal(result.summary.parType.C1, 1);
  const item = result.conflicts.find((c) => c.type === "C1");
  assert.equal(item.jour, "lundi");
  assert.equal(item.debut, "06h30");
  assert.equal(item.versionIntervenant.valeur, "vide");
  assert.match(item.message, /M Alberti expects Infirmière \(C\. Gross\)/);
});

test("C2 : planning intervenant affecte un domicile vide", () => {
  const home = creerPla("S20_Dom_Alberti-C2.pla", "home", "M. Alberti");
  const worker = creerPla("S20_Int_Gross-C2.pla", "worker", "C. Gross", [
    { index: 13, day: 0, text: `M. Alberti (${ADDRESS})` },
  ]);
  const result = detectConflicts({ paths: [home, worker], week: 20 });
  assert.equal(result.summary.parType.C2, 1);
  assert.equal(result.conflicts[0].versionDomicile.valeur, "vide");
  assert.equal(result.conflicts[0].versionIntervenant.domicileAttendu, "M Alberti");
});

test("C2 ignores worker unavailability cells instead of treating them as homes", () => {
  const home = creerPla("S20_Dom_Alberti-indisponible.pla", "home", "M. Alberti");
  const worker = creerPla("S20_Int_Gross-indisponible.pla", "worker", "C. Gross", [
    { index: 13, day: 0, text: "Indisponible (Congé)" },
  ]);
  const result = detectConflicts({ paths: [home, worker], week: 20 });

  assert.equal(result.conflicts.length, 0);
  assert.equal(result.nonVerifiables.length, 0);
});

test("C3 : le même intervenant apparaît dans deux domiciles au même créneau", () => {
  const home1 = creerPla("S20_Dom_Alberti-C3.pla", "home", "M. Alberti", [
    { index: 13, day: 0, text: "Infirmière (C. Gross)" },
  ]);
  const home2 = creerPla("S20_Dom_Zola-C3.pla", "home", "Mme Zola", [
    { index: 13, day: 0, text: "Infirmière (C. Gross)" },
  ]);
  const worker = creerPla("S20_Int_Gross-C3.pla", "worker", "C. Gross");
  const result = detectConflicts({ paths: [home1, home2, worker], week: 20 });
  assert.equal(result.summary.parType.C3, 1);
  assert.deepEqual(result.conflicts.find((c) => c.type === "C3").versionDomicile.domiciles.map((x) => x.client), ["M Alberti", "Mme Zola"]);
});

test("C4 : plusieurs fichiers de la même personne couvrent la semaine", () => {
  const first = creerPla("S20_Dom_C4-AlbertiA.pla", "home", "M. Alberti");
  const second = creerPla("S20_Dom_C4B-Alberti.pla", "home", "M. Alberti");
  const result = detectConflicts({ paths: [first, second], week: 20 });
  assert.equal(result.summary.parType.C4, 1);
  assert.equal(result.conflicts.find((c) => c.type === "C4").fichiers.length, 2);
  assert.deepEqual(result.invalidFiles, []);
});

test("un intervenant sans planning est compté à part, sans conflit", () => {
  const home = creerPla("S20_Dom_nonverifiable.pla", "home", "M. Alberti", [
    { index: 13, day: 0, text: "Infirmière (Sodoxa)" },
  ]);
  const result = detectConflicts({ paths: [home], week: 20 });
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.nonVerifiables.length, 1);
  assert.equal(result.nonVerifiables[0].personne, "Sodoxa");
  assert.equal(result.summary.nonVerifiables, 1);
});

test("plage invalide et semaine hors limites sont des erreurs codées", () => {
  assert.equal(detectConflicts({ paths: ["absent"], from: 20, to: 19 }).code, "INVALID_RANGE");
  assert.equal(detectConflicts({ paths: ["absent"], week: 54 }).code, "INVALID_RANGE");
  assert.equal(detectConflicts({ paths: [] }).code, "NO_VALID_FILE");
});

test("filtre client isole les conflits du domicile demandé et personne inconnue est codée", () => {
  const home = creerPla("S20_Dom_filtre-Alberti.pla", "home", "M. Alberti", [
    { index: 13, day: 0, text: "Infirmière (C. Gross)" },
  ]);
  const home2 = creerPla("S20_Dom_filtre-Zola.pla", "home", "Mme Zola", [
    { index: 14, day: 0, text: "Infirmière (C. Gross)" },
  ]);
  const worker = creerPla("S20_Int_filtre-Gross.pla", "worker", "C. Gross");
  const result = detectConflicts({ paths: [home, home2, worker], week: 20, client: "M Alberti" });
  assert.ok(result.conflicts.every((c) => c.personnes.includes("M Alberti")));
  assert.equal(result.summary.parType.C1, 1);
  assert.equal(detectConflicts({ paths: [home], week: 20, client: "inconnu" }).code, "UNKNOWN_PERSON");
});

test("les fichiers invalides sont écartés mais signalés", () => {
  const valid = creerPla("S20_Dom_invalid-Alberti.pla", "home", "M. Alberti");
  const invalid = path.join(dossier, "invalide.pla");
  fs.writeFileSync(invalid, "contenu non PLA", "utf8");
  const result = detectConflicts({ paths: [valid, invalid], week: 20 });
  assert.equal(result.ok, true);
  assert.equal(result.invalidFiles.length, 1);
  assert.equal(result.invalidFiles[0].path, invalid);
  assert.equal(result.conflicts.length, 0);
});

test("le dédoublonnage empêche les doublons et les groupes exposent semaine/personne", () => {
  const result = detectConflicts({ paths: scenarioC1("-dedup"), week: 20 });
  const signatures = result.conflicts.map((c) => [c.type, c.week, c.jour, c.slotIndex, ...c.personnes].join("|"));
  assert.equal(new Set(signatures).size, signatures.length);
  assert.equal(result.groups.parSemaine[20].length, result.conflicts.length);
  assert.ok(result.groups.parPersonne["M Alberti"]);
  assert.deepEqual(groupConflicts([]), { parSemaine: {}, parPersonne: {} });
});
