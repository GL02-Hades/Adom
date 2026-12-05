"use strict";

// ============================================================================
// Tests unitaires du cœur métier EF7 : lecture des fichiers iCalendar.
//
// Ces tests utilisent uniquement le module intégré "node:test" : aucune
// dépendance à installer. Ils s'appuient sur le fichier d'exemple
// test/data/sample.ics (ENF8).
//
// Lancer les tests : npm test
// ============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { parseIcsFile, parseIcsContent, unfoldLines } = require("../src/ical");

const SAMPLE_FILE = path.join(__dirname, "data", "sample.ics");

// ----------------------------------------------------------------------------
// 1. Lecture des lignes
// ----------------------------------------------------------------------------

test("unfoldLines recolle une ligne repliée", () => {
  const lines = unfoldLines("SUMMARY:M. Jean\r\n not\r\n");

  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "SUMMARY:M. Jeannot");
  assert.equal(lines[0].number, 1);
});

// ----------------------------------------------------------------------------
// 2. Analyse d'un fichier valide
// ----------------------------------------------------------------------------

test("parseIcsFile lit l'événement du fichier d'exemple", () => {
  const result = parseIcsFile(SAMPLE_FILE);

  assert.equal(result.events.length, 1);
  assert.deepEqual(result.anomalies, []);

  const properties = result.events[0].properties;
  assert.equal(properties.DTSTART.value, "20260512T063000");
  assert.equal(properties.DTEND.value, "20260512T070000");
  assert.equal(properties.SUMMARY.value, "M. Jeannot (5, rue Parnas, 99117 Tiloint)");
  assert.equal(properties.RRULE.value, "FREQ=WEEKLY");
});

// ----------------------------------------------------------------------------
// 3. Cas d'erreur (exigés par EF7)
// ----------------------------------------------------------------------------

test("un fichier sans BEGIN:VCALENDAR produit une erreur", () => {
  const result = parseIcsContent("BEGIN:VEVENT\r\nEND:VEVENT\r\n", "bad.ics");

  assert.equal(result.events.length, 0);
  assert.equal(result.anomalies.length, 1);
  assert.equal(result.anomalies[0].severity, "error");
});

test("un fichier sans VEVENT produit un avertissement", () => {
  const result = parseIcsContent("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", "empty.ics");

  assert.equal(result.events.length, 0);
  assert.equal(result.anomalies[0].severity, "warning");
});

test("un fichier introuvable est signalé sans lever d'exception", () => {
  const result = parseIcsFile("does-not-exist.ics");

  assert.equal(result.events.length, 0);
  assert.equal(result.anomalies[0].severity, "error");
});