"use strict";

// ============================================================================
// Tests unitaires du cœur métier EF1 (lecture et validation des fichiers PLA).
//
// Ces tests utilisent uniquement le module intégré "node:test" : aucune
// dépendance à installer. Ils s'appuient sur le jeu de données du CDC placé
// dans data_SujetA/ (ENF8).
//
// Lancer les tests : npm test
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parseFileName, normalizeName, parsePlaFile, validatePaths } = require("../src/pla");

const PROJECT_ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "data_SujetA");
const HOME_DIR = path.join(DATA_DIR, "planningDom");
const WORKER_DIR = path.join(DATA_DIR, "planningInterv");
const FILES_PER_DIRECTORY = 3;

/**
 * Liste triée des fichiers .pla d'un dossier.
 * @param {string} directory
 * @returns {string[]}
 */
function listPlaFiles(directory) {
  if (!fs.existsSync(directory)) {
    return [];
  }
  return fs
    .readdirSync(directory)
    .filter((name) => /\.pla$/i.test(name))
    .sort();
}

// ----------------------------------------------------------------------------
// 1. Nom de fichier
// ----------------------------------------------------------------------------

test("parseFileName accepte les noms conformes au format PlanInfo", () => {
  assert.deepEqual(parseFileName("S20_Dom_Alberti.pla"), {
    ok: true,
    type: "home",
    firstWeek: 20,
    lastWeek: 20,
    slug: "Alberti",
  });

  assert.deepEqual(parseFileName("S1_19_Int_Gros.pla"), {
    ok: true,
    type: "worker",
    firstWeek: 1,
    lastWeek: 19,
    slug: "Gros",
  });

  assert.deepEqual(parseFileName("S21_52_Dom_Alberti.pla"), {
    ok: true,
    type: "home",
    firstWeek: 21,
    lastWeek: 52,
    slug: "Alberti",
  });
});

test("parseFileName rejette les noms non conformes", () => {
  const invalidNames = [
    "Alberti.pla",
    "S20_Alberti.pla",
    "S20_Dom_Alberti.txt",
    "S0_Dom_Alberti.pla",
    "S54_Dom_Alberti.pla",
    "S21_20_Dom_Alberti.pla",
  ];

  for (const name of invalidNames) {
    assert.equal(parseFileName(name).ok, false, `${name} aurait dû être rejeté`);
  }
});

// ----------------------------------------------------------------------------
// 2. Normalisation des identites
// ----------------------------------------------------------------------------

test("normalizeName ignore casse, accents, points et espaces superflus", () => {
  assert.equal(normalizeName("Mme. Val"), "mme val");
  assert.equal(normalizeName("Ménage"), "menage");
  assert.equal(normalizeName("Infirmière  (C. Gross)"), "infirmiere (c gross)");
  assert.equal(normalizeName("  M.  Alberti "), "m alberti");
});

// ----------------------------------------------------------------------------
// 3. Analyse du jeu de données fourni (data_SujetA)
// ----------------------------------------------------------------------------

for (const directory of [HOME_DIR, WORKER_DIR]) {
  const names = listPlaFiles(directory);
  const skipReason =
    names.length === 0 ? `aucun fichier .pla dans ${directory} (jeu de données absent)` : false;

  test(`les plannings de ${path.basename(directory)} sont valides`, { skip: skipReason }, () => {
    assert.equal(
      names.length,
      FILES_PER_DIRECTORY,
      `${path.basename(directory)} doit contenir ${FILES_PER_DIRECTORY} fichiers .pla`,
    );

    for (const name of names) {
      const filePath = path.join(directory, name);
      const result = parsePlaFile(filePath);
      const errors = result.anomalies.filter((item) => item.severity === "error");

      assert.deepEqual(errors, [], `${name} ne doit contenir aucune erreur`);
      assert.ok(result.planning, `${name} doit produire un planning`);
      assert.equal(result.planning.source.fileName, name);
    }
  });
}

test(
  "validatePaths analyse les deux dossiers sans erreur",
  {
    skip:
      listPlaFiles(HOME_DIR).length === 0 || listPlaFiles(WORKER_DIR).length === 0
        ? "jeu de données data_SujetA absent"
        : false,
  },
  () => {
    const report = validatePaths([HOME_DIR, WORKER_DIR]);

    assert.equal(report.files.length, 2 * FILES_PER_DIRECTORY);
    assert.equal(report.withErrors, 0);
    assert.equal(report.errorCount, 0);

    for (const file of report.files) {
      assert.equal(file.errors, 0, `${file.path} ne doit contenir aucune erreur`);
    }
  },
);
