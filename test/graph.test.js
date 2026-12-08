"use strict";

// ============================================================================
// Tests unitaires du cœur métier EF4 et EF5 (graphiques SVG : graphsem et
// graphdist).
//
// Utilise uniquement le module intégré "node:test".
// Lancer les tests : npm test
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  countMergedInterventions,
  extractWorkerFromHomeCell,
  countDistinctWorkersByDay,
  computeWeeklyInterventions,
  computeDailyWorkers,
  buildWeeklyChartSvg,
  buildDailyChartSvg,
  writeSvgFile,
} = require("../src/graph");

const PROJECT_ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "data_SujetA");
const HOME_DIR = path.join(DATA_DIR, "planningDom");
const WORKER_DIR = path.join(DATA_DIR, "planningInterv");
const HAS_DATASET = fs.existsSync(HOME_DIR) && fs.existsSync(WORKER_DIR);

function emptySlots() {
  return Array.from({ length: 48 }, () => Array(7).fill("vide"));
}

// ----------------------------------------------------------------------------
// 1. Comptage des interventions et extraction d'intervenants
// ----------------------------------------------------------------------------

test("countMergedInterventions fusionne les créneaux consécutifs et ignore Indisponible", () => {
  const slots = emptySlots();
  // Deux créneaux consécutifs identiques -> 1 intervention
  slots[16][0] = "M. Jeannot (5, rue Parnas, 99117 Tiloint)";
  slots[17][0] = "M. Jeannot (5, rue Parnas, 99117 Tiloint)";
  // Une indisponibilité -> ignorée
  slots[20][1] = "Indisponible (Formation)";
  // Une intervention séparée -> +1 intervention
  slots[24][2] = "Mme Durand (12, rue Victor Hugo, 99117 Tiloint)";

  assert.equal(countMergedInterventions(slots), 2);
});

test("extractWorkerFromHomeCell et countDistinctWorkersByDay comptent par jour", () => {
  assert.equal(extractWorkerFromHomeCell("vide"), null);
  assert.equal(extractWorkerFromHomeCell("Infirmière (C. Gross)"), "c gross");
  assert.equal(extractWorkerFromHomeCell("Repas(Sodoxa)"), "sodoxa");

  const slots = emptySlots();
  // Lundi : deux créneaux pour le même intervenant -> 1 intervenant distinct
  slots[16][0] = "Soins (C. Gross)";
  slots[18][0] = "Toilette (c. gross)";
  // Mardi : deux intervenants distincts -> 2
  slots[16][1] = "Soins (C. Gross)";
  slots[24][1] = "Repas (Sodoxa)";

  const stats = countDistinctWorkersByDay(slots);
  assert.equal(stats[0].day, "lundi");
  assert.equal(stats[0].count, 1);
  assert.equal(stats[1].day, "mardi");
  assert.equal(stats[1].count, 2);
  assert.equal(stats[2].count, 0);
});

// ----------------------------------------------------------------------------
// 2. Agrégations EF4 (graphsem) et EF5 (graphdist)
// ----------------------------------------------------------------------------

test(
  "computeWeeklyInterventions en mode ensemble n'inclut que les intervenants (worker)",
  { skip: !HAS_DATASET ? "jeu de données data_SujetA absent" : false },
  () => {
    const res = computeWeeklyInterventions([DATA_DIR], {
      targetType: "all",
      fromWeek: 1,
      toWeek: 52,
    });

    assert.equal(res.ok, true);
    assert.ok(res.matchedWorkers.includes("C. Gross"));
    // M. Alberti est un domicile (_Dom_), il ne doit pas apparaître dans ensemble
    assert.ok(!res.matchedWorkers.some((w) => w.toLowerCase().includes("alberti")));
    assert.ok(res.total > 0);
  },
);

test(
  "computeWeeklyInterventions retrouve les totaux attendus du CDC pour M. Alberti",
  { skip: !HAS_DATASET ? "jeu de données data_SujetA absent" : false },
  () => {
    const res = computeWeeklyInterventions([DATA_DIR], {
      targetType: "client",
      targetName: "M. Alberti",
      fromWeek: 1,
      toWeek: 52,
    });

    assert.equal(res.ok, true);
    assert.equal(res.byWeek[1], 17);
    assert.equal(res.byWeek[19], 17);
    assert.equal(res.byWeek[20], 19);
    assert.equal(res.byWeek[21], 22);
    assert.equal(res.byWeek[52], 22);
    assert.equal(res.total, 17 * 19 + 19 + 22 * 32);
  },
);

test(
  "computeWeeklyInterventions retrouve les totaux attendus du CDC pour C. Gross",
  { skip: !HAS_DATASET ? "jeu de données data_SujetA absent" : false },
  () => {
    const res = computeWeeklyInterventions([DATA_DIR], {
      targetType: "worker",
      targetName: "C. Gross",
      fromWeek: 1,
      toWeek: 52,
    });

    assert.equal(res.ok, true);
    assert.equal(res.byWeek[1], 4);
    assert.equal(res.byWeek[19], 4);
    assert.equal(res.byWeek[20], 5);
    assert.equal(res.byWeek[21], 8);
    assert.equal(res.byWeek[52], 8);
    assert.equal(res.total, 4 * 19 + 5 + 8 * 32);
  },
);

test(
  "computeDailyWorkers retourne les intervenants attendus du CDC pour M. Alberti en S20",
  { skip: !HAS_DATASET ? "jeu de données data_SujetA absent" : false },
  () => {
    const res = computeDailyWorkers([DATA_DIR], {
      client: "M. Alberti",
      week: 20,
    });

    assert.equal(res.ok, true);
    assert.deepEqual(
      res.stats.map((s) => s.count),
      [4, 1, 1, 1, 3, 1, 2],
    );
  },
);

test(
  "computeDailyWorkers retourne les statistiques sur 7 jours pour un domicile et une semaine",
  { skip: !HAS_DATASET ? "jeu de données data_SujetA absent" : false },
  () => {
    const res = computeDailyWorkers([HOME_DIR], {
      client: "M. Alberti",
      week: 1,
    });

    assert.equal(res.ok, true);
    assert.equal(res.stats.length, 7);
    assert.deepEqual(
      res.stats.map((s) => s.day),
      ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
    );
  },
);

test("computeDailyWorkers signale un client inconnu ou une semaine non couverte", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adom-graph-"));
  const content = [
    "### M. Test -- 1, rue de la Gare, 99117 Tiloint",
    "lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche",
    ...Array.from({ length: 48 }, () => "vide;vide;vide;vide;vide;vide;vide;"),
  ].join("\r\n") + "\r\n";
  fs.writeFileSync(path.join(dir, "S10_Dom_Test.pla"), content, "utf8");

  const unknown = computeDailyWorkers([dir], { client: "M. Inconnu", week: 10 });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.kind, "client");

  const uncovered = computeDailyWorkers([dir], { client: "M. Test", week: 20 });
  assert.equal(uncovered.ok, false);
  assert.equal(uncovered.kind, "week");

  fs.rmSync(dir, { recursive: true, force: true });
});

// ----------------------------------------------------------------------------
// 3. Génération SVG et écriture sécurisée
// ----------------------------------------------------------------------------

test("buildWeeklyChartSvg génère un SVG valide et encapsule si includeReport=true", async () => {
  const svgOnly = await buildWeeklyChartSvg({
    title: "Test semaine",
    byWeek: { 1: 3, 2: 5 },
    fromWeek: 1,
    toWeek: 2,
    total: 8,
    includeReport: false,
  });
  assert.ok(svgOnly.includes("<svg"));
  assert.ok(!svgOnly.includes('class="rapport-activite"'));

  const withReport = await buildWeeklyChartSvg({
    title: "Test rapport",
    byWeek: { 1: 3 },
    fromWeek: 1,
    toWeek: 1,
    total: 3,
    includeReport: true,
  });
  assert.ok(withReport.includes('class="rapport-activite" data-integration="OUI"'));
  assert.ok(withReport.includes("<svg"));
});

test("buildDailyChartSvg génère un SVG valide", async () => {
  const svg = await buildDailyChartSvg({
    title: "Test jour",
    stats: [
      { day: "lundi", count: 1 },
      { day: "mardi", count: 0 },
    ],
  });
  assert.ok(svg.includes("<svg"));
});

test("writeSvgFile refuse l'écrasement sans force et accepte avec force", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adom-svg-"));
  const outFile = path.join(dir, "chart.svg");

  assert.equal(writeSvgFile(outFile, "<svg></svg>").ok, true);
  assert.equal(writeSvgFile(outFile, "<svg></svg>").ok, false);
  assert.equal(writeSvgFile(outFile, "<svg></svg>", { force: true }).ok, true);

  fs.rmSync(dir, { recursive: true, force: true });
});