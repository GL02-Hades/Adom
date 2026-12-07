"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { consult, findPerson, fusionnerInterventions } = require("../src/consult");

const HOME_FILE = path.join(__dirname, "..", "data_SujetA", "planningDom", "S1_19_Dom_Alberti.pla");
const DATA_AVAILABLE = fs.existsSync(HOME_FILE);

function planning(type, normalized, firstWeek, lastWeek, dayIndex, text) {
  const slots = Array.from({ length: 48 }, () => Array(7).fill(""));
  if (dayIndex !== undefined) {
    slots[0][dayIndex] = text;
    slots[1][dayIndex] = text;
  }
  return {
    type,
    person: { normalized, raw: normalized },
    period: firstWeek === null ? null : { firstWeek, lastWeek },
    slots,
  };
}

test("findPerson distinguishes missing people, wrong types, and known people", () => {
  const homePlanning = planning("home", "m alberti", 20, 20);
  const plannings = [homePlanning];

  assert.deepEqual(findPerson("M. Alberti", "home", plannings), {
    status: "found",
    person: homePlanning.person,
    plannings: [homePlanning],
  });
  assert.deepEqual(findPerson("M. Alberti", "worker", plannings), {
    status: "wrong-type",
    actualType: "home",
  });
  assert.deepEqual(findPerson("C. Gross", "worker", plannings), {
    status: "not-found",
  });
});

test("consult accepts a single path and returns its interventions", { skip: !DATA_AVAILABLE }, () => {
  const result = consult(HOME_FILE, { person: "M. Alberti", type: "home", week: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.type, "home");
  assert.equal(result.week, 1);
  assert.equal(result.planning.source.fileName, path.basename(HOME_FILE));
  assert.deepEqual(result.interventions, fusionnerInterventions(result.planning));
});

test("consult returns structured errors for invalid week, unknown person, wrong type, and uncovered week", {
  skip: !DATA_AVAILABLE,
}, () => {
  assert.deepEqual(consult(HOME_FILE, { person: "M. Alberti", type: "home", week: 54 }), {
    ok: false,
    code: "INVALID_WEEK",
    message: "La semaine doit être un entier compris entre 1 et 53.",
    details: { week: 54 },
  });
  assert.equal(consult(HOME_FILE, { person: "Personne inconnue", type: "home", week: 1 }).code, "UNKNOWN_PERSON");
  assert.equal(consult(HOME_FILE, { person: "M. Alberti", type: "worker", week: 1 }).code, "WRONG_TYPE");
  assert.equal(consult(HOME_FILE, { person: "M. Alberti", type: "home", week: 20 }).code, "NO_PERIOD");
});

test("consult reports when no valid planning is found", () => {
  assert.equal(
    consult([], { person: "M. Alberti", type: "home", week: 1 }).code,
    "NO_VALID_FILE",
  );
});

test("findPerson ignores null entries and prefers a matching type for duplicate identities", () => {
  const workerPlanning = planning("worker", "m alberti", 20, 20);
  const homePlanning = planning("home", "m alberti", 20, 20);

  assert.deepEqual(findPerson("M. Alberti", "home", [null, workerPlanning, homePlanning]), {
    status: "found",
    person: homePlanning.person,
    plannings: [homePlanning],
  });
});
