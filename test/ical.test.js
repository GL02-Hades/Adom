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

const fs = require("node:fs");
const os = require("node:os");
const { parsePlaFile } = require("../src/pla");

const {
  parseIcsFile, parseIcsContent, unfoldLines, parseIcsDateTime, isoWeek, isoWeekToDate, toSlot, expandEvent,
  makeUnavailableCell, buildWeekGrids, groupPeriods, renderPla, plaFileName, importIcs, writePlaFiles, 
  groupInterventions, slotToIcsDateTime, escapeIcsText, foldLine, buildEvents, buildCalendar, exportIcs,
  writeIcsFile, indexHomes, matchHome, loadHomes, verifyImport
} = require("../src/ical");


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

// ----------------------------------------------------------------------------
// 4. Dates et heures
// ----------------------------------------------------------------------------

test("parseIcsDateTime lit une heure locale", () => {
  const result = parseIcsDateTime({ params: {}, value: "20260512T063000" });
  assert.deepEqual(result, { allDay: false, year: 2026, month: 5, day: 12, hour: 6, minute: 30 });
});

test("parseIcsDateTime convertit une heure UTC en heure d'été française", () => {
  const result = parseIcsDateTime({ params: {}, value: "20260512T043000Z" });
  assert.deepEqual(result, { allDay: false, year: 2026, month: 5, day: 12, hour: 6, minute: 30 });
});

test("parseIcsDateTime convertit une heure UTC en heure d'hiver française", () => {
  const result = parseIcsDateTime({ params: {}, value: "20260115T053000Z" });
  assert.deepEqual(result, { allDay: false, year: 2026, month: 1, day: 15, hour: 6, minute: 30 });
});

test("parseIcsDateTime reconnaît un événement journée entière", () => {
  assert.deepEqual(parseIcsDateTime({ params: { VALUE: "DATE" }, value: "20260512" }), { allDay: true });
  assert.deepEqual(parseIcsDateTime({ params: {}, value: "20260512" }), { allDay: true });
});

test("parseIcsDateTime renvoie null pour une valeur illisible", () => {
  assert.equal(parseIcsDateTime({ params: {}, value: "demain matin" }), null);
});

// ----------------------------------------------------------------------------
// 5. Créneaux
// ----------------------------------------------------------------------------

test("isoWeek donne la semaine ISO et le jour (exemple du CDC)", () => {
  // Annexe C du CDC : le lundi de la semaine 21 de 2026 est le 18/05/2026.
  assert.deepEqual(isoWeek(2026, 5, 18), { weekYear: 2026, week: 21, day: 0 });
  assert.deepEqual(isoWeek(2026, 5, 12), { weekYear: 2026, week: 20, day: 1 });
});

test("isoWeek gère les semaines à cheval sur deux années", () => {
  assert.deepEqual(isoWeek(2026, 1, 1), { weekYear: 2026, week: 1, day: 3 });
  assert.deepEqual(isoWeek(2027, 1, 1), { weekYear: 2026, week: 53, day: 4 });
});

test("toSlot convertit 6h30 en créneau 13 sans arrondi", () => {
  const dateTime = { year: 2026, month: 5, day: 12, hour: 6, minute: 30 };
  assert.deepEqual(toSlot(dateTime, "start"), {
    weekYear: 2026, week: 20, day: 1, slot: 13, rounded: false,
  });
});

test("toSlot arrondit un début vers le bas et une fin vers le haut", () => {
  const dateTime = { year: 2026, month: 5, day: 12, hour: 6, minute: 40 };
  assert.equal(toSlot(dateTime, "start").slot, 13);
  assert.equal(toSlot(dateTime, "end").slot, 14);
  assert.equal(toSlot(dateTime, "start").rounded, true);
});

test("toSlot donne le créneau 48 pour une fin arrondie à minuit", () => {
  const dateTime = { year: 2026, month: 5, day: 12, hour: 23, minute: 45 };
  assert.equal(toSlot(dateTime, "end").slot, 48);
});

// ----------------------------------------------------------------------------
// 6. Développement des événements
// ----------------------------------------------------------------------------

const YEAR_2026 = { year: 2026, fromWeek: 1, toWeek: 53 };

/**
 * Construit un événement à partir de ses lignes, en passant par le vrai parser.
 * @param {string[]} lines
 */
function eventFrom(lines) {
  const content = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return parseIcsContent(content, "test.ics").events[0];
}

test("expandEvent donne une occurrence pour un événement simple", () => {
  const event = eventFrom(["DTSTART:20260512T063000", "DTEND:20260512T070000", "SUMMARY:M. Jeannot"]);
  const result = expandEvent(event, YEAR_2026, "test.ics");

  assert.equal(result.ignored, false);
  assert.deepEqual(result.occurrences, [
    { week: 20, day: 1, startSlot: 13, endSlot: 14, summary: "M. Jeannot", location: "" },
  ]);
});

test("expandEvent développe une répétition hebdomadaire avec COUNT", () => {
  const event = eventFrom(["DTSTART:20260512T063000", "DTEND:20260512T070000", "RRULE:FREQ=WEEKLY;COUNT=3"]);
  const weeks = expandEvent(event, YEAR_2026, "test.ics").occurrences.map((item) => item.week);
  assert.deepEqual(weeks, [20, 21, 22]);
});

test("expandEvent gère BYDAY (plusieurs jours par semaine)", () => {
  const event = eventFrom([
    "DTSTART:20260518T063000", "DTEND:20260518T070000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4",
  ]);
  const result = expandEvent(event, YEAR_2026, "test.ics").occurrences.map((item) => [item.week, item.day]);
  assert.deepEqual(result, [[21, 0], [21, 2], [22, 0], [22, 2]]);
});

test("expandEvent s'arrête à la date UNTIL incluse", () => {
  const event = eventFrom([
    "DTSTART:20260518T063000", "DTEND:20260518T070000", "RRULE:FREQ=WEEKLY;UNTIL=20260601",
  ]);
  const weeks = expandEvent(event, YEAR_2026, "test.ics").occurrences.map((item) => item.week);
  assert.deepEqual(weeks, [21, 22, 23]);
});

test("expandEvent ne garde que la plage de semaines demandée", () => {
  const event = eventFrom(["DTSTART:20260512T063000", "DTEND:20260512T070000", "RRULE:FREQ=WEEKLY;COUNT=3"]);
  const options = { year: 2026, fromWeek: 21, toWeek: 21 };
  const weeks = expandEvent(event, options, "test.ics").occurrences.map((item) => item.week);
  assert.deepEqual(weeks, [21]);
});

test("expandEvent accepte une fin à minuit le lendemain (créneau 48)", () => {
  const event = eventFrom(["DTSTART:20260512T230000", "DTEND:20260513T000000"]);
  const [occurrence] = expandEvent(event, YEAR_2026, "test.ics").occurrences;
  assert.equal(occurrence.startSlot, 46);
  assert.equal(occurrence.endSlot, 48);
});

test("expandEvent ignore une répétition non hebdomadaire avec un avertissement", () => {
  const event = eventFrom(["DTSTART:20260512T063000", "DTEND:20260512T070000", "RRULE:FREQ=DAILY"]);
  const result = expandEvent(event, YEAR_2026, "test.ics");
  assert.equal(result.ignored, true);
  assert.equal(result.anomalies[0].severity, "warning");
});

test("expandEvent ignore un événement journée entière", () => {
  const event = eventFrom(["DTSTART;VALUE=DATE:20260512", "DTEND;VALUE=DATE:20260513"]);
  assert.equal(expandEvent(event, YEAR_2026, "test.ics").ignored, true);
});

test("expandEvent ignore un événement annulé", () => {
  const event = eventFrom(["DTSTART:20260512T063000", "DTEND:20260512T070000", "STATUS:CANCELLED"]);
  assert.equal(expandEvent(event, YEAR_2026, "test.ics").ignored, true);
});

// ----------------------------------------------------------------------------
// 7. Grilles hebdomadaires
// ----------------------------------------------------------------------------

test("makeUnavailableCell produit une cellule Indisponible conforme à la grammaire", () => {
  assert.equal(makeUnavailableCell("Formation continue"), "Indisponible (Formation continue)");
  assert.equal(makeUnavailableCell("RDV : Dr. Martin (cabinet)"), "Indisponible (RDV Dr. Martin cabinet)");
  assert.equal(makeUnavailableCell(""), "Indisponible (Agenda)");
});

test("buildWeekGrids place une occurrence sur ses créneaux", () => {
  const occurrences = [{ week: 20, day: 1, startSlot: 13, endSlot: 15, summary: "Formation", location: "" }];
  const { grids, anomalies } = buildWeekGrids(occurrences, "test.ics");
  const grid = grids.get(20);

  assert.equal(grid.length, 48);
  assert.equal(grid[13][1], "Indisponible (Formation)");
  assert.equal(grid[14][1], "Indisponible (Formation)");
  assert.equal(grid[15][1], "vide");
  assert.equal(grid[13][0], "vide");
  assert.deepEqual(anomalies, []);
});

test("buildWeekGrids crée une grille par semaine", () => {
  const occurrences = [
    { week: 20, day: 1, startSlot: 13, endSlot: 14, summary: "A", location: "" },
    { week: 21, day: 1, startSlot: 13, endSlot: 14, summary: "A", location: "" },
  ];
  const { grids } = buildWeekGrids(occurrences, "test.ics");
  assert.deepEqual([...grids.keys()], [20, 21]);
});

test("buildWeekGrids garde le premier événement en cas de conflit et avertit", () => {
  const occurrences = [
    { week: 20, day: 1, startSlot: 13, endSlot: 15, summary: "Premier", location: "" },
    { week: 20, day: 1, startSlot: 14, endSlot: 16, summary: "Second", location: "" },
  ];
  const { grids, anomalies } = buildWeekGrids(occurrences, "test.ics");
  const grid = grids.get(20);

  assert.equal(grid[14][1], "Indisponible (Premier)");
  assert.equal(grid[15][1], "Indisponible (Second)");
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].severity, "warning");
});

// ----------------------------------------------------------------------------
// 8. Fichiers PLA produits
// ----------------------------------------------------------------------------

const WORKER = "M. Champs -- Infirmière";

/**
 * Grille d'une semaine contenant un seul rendez-vous le mardi de 6h30 à 7h30.
 * @param {number} week
 */
function gridsWithOneEvent(week) {
  const occurrences = [{ week, day: 1, startSlot: 13, endSlot: 15, summary: "RDV : Dr. Martin (cabinet)", location: "" }];
  return buildWeekGrids(occurrences, "test.ics").grids;
}

test("groupPeriods regroupe les semaines identiques et complète avec des semaines vides", () => {
  const periods = groupPeriods(gridsWithOneEvent(20), 18, 22);
  const weeks = periods.map((period) => [period.firstWeek, period.lastWeek]);
  assert.deepEqual(weeks, [[18, 19], [20, 20], [21, 22]]);
});

test("groupPeriods fusionne deux semaines consécutives identiques", () => {
  const grids = gridsWithOneEvent(20);
  grids.set(21, gridsWithOneEvent(21).get(21));
  const weeks = groupPeriods(grids, 20, 21).map((period) => [period.firstWeek, period.lastWeek]);
  assert.deepEqual(weeks, [[20, 21]]);
});

test("renderPla écrit 50 lignes CRLF au format PlanInfo", () => {
  const text = renderPla(WORKER, gridsWithOneEvent(20).get(20));
  const lines = text.split("\r\n");

  assert.equal(lines.pop(), ""); // le fichier se termine par CRLF
  assert.equal(lines.length, 50);
  assert.equal(lines[0], "### M. Champs -- Infirmière");
  assert.equal(lines[1], "lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche");
  // Ligne 16 = créneau 13 (06h30), le mardi est la 2e cellule.
  assert.equal(lines[15].split(";")[1], "Indisponible (RDV Dr. Martin cabinet)");
});

test("plaFileName suit la convention de nommage du CDC", () => {
  assert.equal(plaFileName(WORKER, 1, 19), "S1_19_Int_Champs.pla");
  assert.equal(plaFileName("C. Gross -- Infirmière", 20, 20), "S20_Int_Gross.pla");
  assert.equal(plaFileName("É. Léger -- Kiné", 21, 52), "S21_52_Int_Leger.pla");
});

test("un fichier PLA produit est relu sans erreur par EF1 (ENF2)", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const filePath = path.join(directory, plaFileName(WORKER, 20, 20));
  fs.writeFileSync(filePath, renderPla(WORKER, gridsWithOneEvent(20).get(20)), "utf8");

  const result = parsePlaFile(filePath);
  fs.rmSync(directory, { recursive: true, force: true });

  const errors = result.anomalies.filter((item) => item.severity === "error");
  assert.deepEqual(errors, []);
  assert.equal(result.planning.type, "worker");
  assert.deepEqual(result.planning.period, { firstWeek: 20, lastWeek: 20 });
});

// ----------------------------------------------------------------------------
// 9. Import complet (EF7)
// ----------------------------------------------------------------------------

const CHAMPS_FILE = path.join(__dirname, "data", "champs.ics");
const CHAMPS_OPTIONS = { worker: WORKER, year: 2026, fromWeek: 20, toWeek: 24 };

test("importIcs produit le rapport d'import attendu", () => {
  const { report, anomalies } = importIcs(CHAMPS_FILE, CHAMPS_OPTIONS);

  assert.deepEqual(report, { read: 4, retained: 2, ignored: 2, rounded: 1 });
  // Journée entière et répétition quotidienne : deux avertissements, aucune erreur.
  assert.equal(anomalies.filter((item) => item.severity === "warning").length, 2);
  assert.equal(anomalies.filter((item) => item.severity === "error").length, 0);
});

test("importIcs produit un fichier par période de semaines identiques", () => {
  const { files } = importIcs(CHAMPS_FILE, CHAMPS_OPTIONS);
  assert.deepEqual(
    files.map((file) => file.fileName),
    ["S20_Int_Champs.pla", "S21_Int_Champs.pla", "S22_23_Int_Champs.pla", "S24_Int_Champs.pla"],
  );
});

test("importIcs refuse un intervenant mal formé", () => {
  const result = importIcs(CHAMPS_FILE, { ...CHAMPS_OPTIONS, worker: "Champs" });
  assert.deepEqual(result.files, []);
  assert.equal(result.anomalies[0].severity, "error");
});

test("importIcs refuse une plage de semaines invalide", () => {
  const result = importIcs(CHAMPS_FILE, { ...CHAMPS_OPTIONS, fromWeek: 30, toWeek: 10 });
  assert.deepEqual(result.files, []);
  assert.equal(result.anomalies[0].severity, "error");
});

test("les fichiers écrits par writePlaFiles sont relus sans erreur par EF1 (ENF2)", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const { files } = importIcs(CHAMPS_FILE, CHAMPS_OPTIONS);
  const { written, anomalies } = writePlaFiles(files, directory);

  assert.deepEqual(anomalies, []);
  assert.equal(written.length, 4);
  for (const filePath of written) {
    const errors = parsePlaFile(filePath).anomalies.filter((item) => item.severity === "error");
    assert.deepEqual(errors, [], `${path.basename(filePath)} ne doit contenir aucune erreur`);
  }

  fs.rmSync(directory, { recursive: true, force: true });
});

test("writePlaFiles n'écrase pas un fichier existant sans force", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const { files } = importIcs(CHAMPS_FILE, CHAMPS_OPTIONS);
  writePlaFiles(files, directory);

  const second = writePlaFiles(files, directory);
  assert.equal(second.written.length, 0);
  assert.equal(second.anomalies[0].severity, "error");

  const forced = writePlaFiles(files, directory, { force: true });
  assert.equal(forced.written.length, 4);

  fs.rmSync(directory, { recursive: true, force: true });
});

// ----------------------------------------------------------------------------
// 10. Export : semaine ISO -> date (EF6)
// ----------------------------------------------------------------------------

test("isoWeekToDate donne le lundi de la semaine 21 de 2026 (exemple du CDC)", () => {
  assert.deepEqual(isoWeekToDate(2026, 21, 0), { year: 2026, month: 5, day: 18 });
});

test("isoWeekToDate gère les semaines à cheval sur deux années", () => {
  assert.deepEqual(isoWeekToDate(2026, 1, 0), { year: 2025, month: 12, day: 29 });
  assert.deepEqual(isoWeekToDate(2026, 53, 4), { year: 2027, month: 1, day: 1 });
});

test("isoWeekToDate est l'inverse de isoWeek", () => {
  for (const [week, day] of [[1, 0], [20, 1], [52, 6]]) {
    const date = isoWeekToDate(2026, week, day);
    assert.deepEqual(isoWeek(date.year, date.month, date.day), { weekYear: 2026, week, day });
  }
});

// 11. Export : regroupement en interventions (EF6)

function emptySlots() {
  return Array.from({ length: 48 }, () => Array(7).fill("vide"));
}

test("groupInterventions : grille vide -> aucune intervention", () => {
  assert.deepEqual(groupInterventions(emptySlots()), []);
});

test("groupInterventions : créneaux consécutifs identiques -> une intervention", () => {
  const slots = emptySlots();
  slots[13][0] = "M. Jeannot";
  slots[14][0] = "M. Jeannot";
  assert.deepEqual(groupInterventions(slots), [
    { day: 0, startSlot: 13, endSlot: 15, label: "M. Jeannot" },
  ]);
});

test("groupInterventions : libellé normalisé, coupure par vide ou autre libellé", () => {
  const slots = emptySlots();
  slots[10][2] = "M. Jeannot";
  slots[11][2] = "  m.  jeannot ";
  slots[12][2] = "Mme Durand";
  slots[14][2] = "Mme Durand";
  assert.deepEqual(groupInterventions(slots), [
    { day: 2, startSlot: 10, endSlot: 12, label: "M. Jeannot" },
    { day: 2, startSlot: 12, endSlot: 13, label: "Mme Durand" },
    { day: 2, startSlot: 14, endSlot: 15, label: "Mme Durand" },
  ]);
});

test("groupInterventions : dernier créneau du jour -> endSlot 48 (minuit)", () => {
  const slots = emptySlots();
  slots[47][6] = "Garde";
  assert.deepEqual(groupInterventions(slots), [
    { day: 6, startSlot: 47, endSlot: 48, label: "Garde" },
  ]);
});

// 12. Export : formatage iCalendar (EF6)

test("slotToIcsDateTime : lundi S21 créneau 13 -> 06h30", () => {
  assert.equal(slotToIcsDateTime(2026, 21, 0, 13), "20260518T063000");
});

test("slotToIcsDateTime : créneau 48 -> 00h00 le lendemain (même en fin d'année)", () => {
  assert.equal(slotToIcsDateTime(2026, 21, 6, 48), "20260525T000000");
  assert.equal(slotToIcsDateTime(2026, 53, 6, 48), "20270104T000000");
});

test("escapeIcsText : antislash, point-virgule, virgule, retour à la ligne", () => {
  assert.equal(
    escapeIcsText("5, rue Parnas; Tiloint\\A\nB"),
    "5\\, rue Parnas\\; Tiloint\\\\A\\nB",
  );
});

test("foldLine : ligne courte inchangée", () => {
  assert.equal(foldLine("SUMMARY:Tournée matin"), "SUMMARY:Tournée matin");
});

test("foldLine : ligne longue avec accents -> 75 octets max, réversible", () => {
  const line = `DESCRIPTION:${"é".repeat(100)}`;
  const folded = foldLine(line);
  const pieces = folded.split("\r\n");
  assert.ok(pieces.length > 1);
  pieces.forEach((piece, i) => {
    assert.ok(Buffer.byteLength(piece, "utf8") <= 75);
    if (i > 0) assert.ok(piece.startsWith(" "));
  });
  assert.equal(folded.split("\r\n ").join(""), line);
});

// 13. Export : événements VEVENT (EF6)

const NOW = new Date(Date.UTC(2026, 11, 7, 17, 30, 0));
const EXPORT_OPTIONS = { year: 2026, fromWeek: 1, toWeek: 53, now: NOW };

function fakePlanning(type) {
  const slots = emptySlots();
  const label = type === "worker" ? "M. Jeannot (5, rue Parnas, 99117 Tiloint)" : "Soins (C. Gross)";
  slots[13][0] = label;
  slots[14][0] = label;
  slots[20][2] = "Indisponible (Formation)";
  const person = type === "worker"
    ? { raw: "M. Champs", normalized: "m champs", name: "M. Champs", role: "Infirmière" }
    : { raw: "M Jeannot", normalized: "m jeannot", civility: "M", name: "Jeannot",
      address: "5, rue Parnas, 99117 Tiloint" };
  return {
    type,
    source: { path: "x", fileName: "S20_22_Int_Champs.pla" },
    period: { firstWeek: 20, lastWeek: 22 },
    person,
    slots,
  };
}

test("buildEvents : intervenant -> un VEVENT répété par intervention", () => {
  const events = buildEvents(fakePlanning("worker"), EXPORT_OPTIONS);
  assert.equal(events.length, 2);
  const first = events[0].split("\r\n");
  assert.equal(first[0], "BEGIN:VEVENT");
  assert.ok(first.includes("DTSTAMP:20261207T173000Z"));
  assert.ok(first.includes("DTSTART:20260511T063000"));
  assert.ok(first.includes("DTEND:20260511T073000"));
  assert.ok(first.includes("RRULE:FREQ=WEEKLY;COUNT=3"));
  assert.ok(first.includes("SUMMARY:Infirmière – M. Jeannot"));
  assert.ok(first.includes("CATEGORIES:Intervention"));
  assert.ok(first.includes("LOCATION:5\\, rue Parnas\\, 99117 Tiloint"));
  assert.equal(first[first.length - 1], "END:VEVENT");
  assert.ok(events[1].includes("CATEGORIES:Indisponible"));
  assert.ok(events[1].includes("DTSTART:20260513T100000"));
  assert.ok(events[1].includes("SUMMARY:Indisponible (Formation)"));
  assert.ok(!events[1].includes("LOCATION:"));
});

test("buildEvents : domicile -> adresse échappée dans LOCATION", () => {
  const lines = buildEvents(fakePlanning("home"), EXPORT_OPTIONS)[0].split("\r\n");
  assert.ok(lines.includes("SUMMARY:Soins (C. Gross)"));
  assert.ok(lines.includes("LOCATION:5\\, rue Parnas\\, 99117 Tiloint"));
});

test("buildEvents : la plage de semaines coupe la période", () => {
  const clipped = buildEvents(fakePlanning("worker"), { ...EXPORT_OPTIONS, fromWeek: 21, toWeek: 30 });
  assert.ok(clipped[0].includes("DTSTART:20260518T063000"));
  assert.ok(clipped[0].includes("RRULE:FREQ=WEEKLY;COUNT=2"));
  assert.deepEqual(buildEvents(fakePlanning("worker"), { ...EXPORT_OPTIONS, fromWeek: 23 }), []);
});

test("buildEvents : UID uniques et suffixés par @adom-tiloint", () => {
  const uids = buildEvents(fakePlanning("worker"), EXPORT_OPTIONS)
    .map((event) => event.split("\r\n").find((line) => line.startsWith("UID:")));
  assert.equal(new Set(uids).size, uids.length);
  uids.forEach((uid) => assert.ok(uid.endsWith("@adom-tiloint")));
});

// 14. Export : calendrier VCALENDAR (EF6)

test("buildCalendar : sans événement -> calendrier vide mais valide", () => {
  assert.equal(
    buildCalendar("Planning M. Champs", []),
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Adom Tiloint//Plannings 1.0//FR",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Planning M. Champs",
      "END:VCALENDAR",
      "",
    ].join("\r\n"),
  );
});

test("buildCalendar : événements entre l'en-tête et END, nom échappé", () => {
  const events = buildEvents(fakePlanning("worker"), EXPORT_OPTIONS);
  const ics = buildCalendar("Champs, Infirmière", events);
  const lines = ics.split("\r\n");
  assert.ok(lines.includes("X-WR-CALNAME:Champs\\, Infirmière"));
  assert.equal(lines.filter((line) => line === "BEGIN:VEVENT").length, 2);
  assert.ok(ics.indexOf("BEGIN:VEVENT") > ics.indexOf("METHOD:PUBLISH"));
  assert.ok(ics.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n"));
});

// 15. Export : fonction principale (EF6)

/**
 * Crée un dossier temporaire contenant un planning PLA de M. Champs (S20) :
 * un rendez-vous le mardi de 6h30 à 7h30.
 * @returns {string} chemin du dossier
 */
function exportFixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const filePath = path.join(directory, plaFileName(WORKER, 20, 20));
  fs.writeFileSync(filePath, renderPla(WORKER, gridsWithOneEvent(20).get(20)), "utf8");
  return directory;
}

const EXPORT_WORKER = { worker: "M. Champs", year: 2026, now: NOW };

test("exportIcs : intervenant trouvé -> calendrier avec ses interventions", () => {
  const directory = exportFixture();
  const result = exportIcs([directory], EXPORT_WORKER);
  fs.rmSync(directory, { recursive: true, force: true });

  assert.deepEqual(result.anomalies, []);
  assert.deepEqual(result.summary, { plannings: 1, events: 1 });
  assert.ok(result.content.includes("X-WR-CALNAME:Planning M. Champs -- Infirmière"));
  assert.ok(result.content.includes("DTSTART:20260512T063000"));
  assert.ok(result.content.includes("RRULE:FREQ=WEEKLY;COUNT=1"));
});

test("exportIcs : intervenant inconnu -> erreur listant les personnes connues", () => {
  const directory = exportFixture();
  const result = exportIcs([directory], { ...EXPORT_WORKER, worker: "M. Chmps" });
  fs.rmSync(directory, { recursive: true, force: true });

  assert.equal(result.content, null);
  const error = result.anomalies.find((item) => item.severity === "error");
  assert.ok(error.message.includes("M. Champs"));
});

test("exportIcs : options invalides -> erreur sans calendrier", () => {
  const both = exportIcs(["x"], { ...EXPORT_WORKER, client: "M. Jeannot" });
  const none = exportIcs(["x"], { year: 2026 });
  const range = exportIcs(["x"], { ...EXPORT_WORKER, fromWeek: 30, toWeek: 10 });
  for (const result of [both, none, range]) {
    assert.equal(result.content, null);
    assert.equal(result.anomalies[0].severity, "error");
  }
});

test("exportIcs : aucune intervention dans la plage -> calendrier vide + avertissement", () => {
  const directory = exportFixture();
  const result = exportIcs([directory], { ...EXPORT_WORKER, fromWeek: 21, toWeek: 30 });
  fs.rmSync(directory, { recursive: true, force: true });

  assert.ok(result.content.startsWith("BEGIN:VCALENDAR"));
  assert.ok(!result.content.includes("BEGIN:VEVENT"));
  assert.equal(result.summary.events, 0);
  assert.equal(result.anomalies[0].severity, "warning");
});

// 16. Export : écriture du fichier .ics (EF6)

test("writeIcsFile : écrit le fichier et crée le dossier manquant", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const target = path.join(directory, "exports", "champs.ics");
  const content = buildCalendar("Planning M. Champs", []);

  const result = writeIcsFile(content, target);
  const written = fs.readFileSync(target, "utf8");
  fs.rmSync(directory, { recursive: true, force: true });

  assert.deepEqual(result.anomalies, []);
  assert.equal(result.written, target);
  assert.equal(written, content);
});

test("writeIcsFile : n'écrase pas sans force, écrase avec force", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const target = path.join(directory, "champs.ics");
  fs.writeFileSync(target, "ancien", "utf8");

  const refused = writeIcsFile("nouveau", target);
  const afterRefused = fs.readFileSync(target, "utf8");
  const forced = writeIcsFile("nouveau", target, { force: true });
  const afterForced = fs.readFileSync(target, "utf8");
  fs.rmSync(directory, { recursive: true, force: true });

  assert.equal(refused.written, null);
  assert.equal(refused.anomalies[0].severity, "error");
  assert.equal(afterRefused, "ancien");
  assert.equal(forced.written, target);
  assert.equal(afterForced, "nouveau");
});

// 17. Import : reconnaissance des domiciles connus (EF7, --verify)

const HOME_JEANNOT = {
  type: "home",
  person: {
    raw: "M Jeannot", normalized: "m jeannot", civility: "M", name: "Jeannot",
    address: "5, rue Parnas, 99117 Tiloint",
  },
};
const JEANNOT_CELL = "M. Jeannot (5, rue Parnas, 99117 Tiloint)";

test("indexHomes garde chaque domicile une seule fois et prépare sa cellule", () => {
  const homes = indexHomes([HOME_JEANNOT, HOME_JEANNOT, fakePlanning("worker"), null]);
  assert.equal(homes.length, 1);
  assert.equal(homes[0].cell, JEANNOT_CELL);
});

test("matchHome reconnaît un domicile par son nom (SUMMARY) ou son adresse (LOCATION)", () => {
  const homes = indexHomes([HOME_JEANNOT]);
  assert.equal(matchHome({ summary: "Soins M. Jeannot", location: "" }, homes).cell, JEANNOT_CELL);
  assert.equal(matchHome({ summary: "Visite", location: "5, rue Parnas, 99117 Tiloint" }, homes).cell, JEANNOT_CELL);
  assert.equal(matchHome({ summary: "Tournée matin", location: "" }, homes), null);
  assert.equal(matchHome({ summary: "M. Jeannotte", location: "" }, homes), null);
});

test("buildWeekGrids écrit la cellule du bénéficiaire reconnu, Indisponible sinon", () => {
  const occurrences = [
    { week: 20, day: 0, startSlot: 13, endSlot: 14, summary: "M. Jeannot", location: "" },
    { week: 20, day: 1, startSlot: 13, endSlot: 14, summary: "Formation", location: "" },
  ];
  const grid = buildWeekGrids(occurrences, "test.ics", indexHomes([HOME_JEANNOT])).grids.get(20);
  assert.equal(grid[13][0], JEANNOT_CELL);
  assert.equal(grid[13][1], "Indisponible (Formation)");
});

test("un fichier PLA avec un bénéficiaire reconnu est relu sans erreur par EF1 (ENF2)", () => {
  const occurrences = [{ week: 20, day: 0, startSlot: 13, endSlot: 15, summary: "M. Jeannot", location: "" }];
  const grid = buildWeekGrids(occurrences, "test.ics", indexHomes([HOME_JEANNOT])).grids.get(20);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const filePath = path.join(directory, plaFileName(WORKER, 20, 20));
  fs.writeFileSync(filePath, renderPla(WORKER, grid), "utf8");

  const result = parsePlaFile(filePath);
  fs.rmSync(directory, { recursive: true, force: true });

  assert.deepEqual(result.anomalies.filter((item) => item.severity === "error"), []);
});

// 18. Import : vérification de compatibilité (EF7, --verify)

const JEANNOT_HEADER = "M. Jeannot -- 5, rue Parnas, 99117 Tiloint";

/**
 * Crée un dossier temporaire avec "dom/" (planning de M. Jeannot en S21, qui
 * attend M. Champs le lundi de 6h30 à 7h00) et "out/" (sortie de l'import).
 * @returns {{root: string, dom: string, out: string}}
 */
function verifyFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adom-"));
  const dom = path.join(root, "dom");
  const out = path.join(root, "out");
  fs.mkdirSync(dom);
  const grid = emptySlots();
  grid[13][0] = "Soins (M. Champs)";
  // renderPla écrit "### <en-tête>" : il sert aussi pour un planning de domicile.
  fs.writeFileSync(path.join(dom, "S21_Dom_Jeannot.pla"), renderPla(JEANNOT_HEADER, grid), "utf8");
  return { root, dom, out };
}

/**
 * Écrit un fichier .ics d'un seul événement le lundi 18/05/2026 de 6h30 à 7h00.
 * @param {string} directory
 * @param {string} summary
 * @returns {string} chemin du fichier
 */
function oneEventIcs(directory, summary) {
  const filePath = path.join(directory, "agenda.ics");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN",
    "BEGIN:VEVENT", "UID:1@test", "DTSTART:20260518T063000", "DTEND:20260518T070000",
    `SUMMARY:${summary}`, "END:VEVENT", "END:VCALENDAR",
  ];
  fs.writeFileSync(filePath, lines.join("\r\n") + "\r\n", "utf8");
  return filePath;
}

test("loadHomes lit les domiciles du dossier --verify", () => {
  const { root, dom } = verifyFixture();
  const homes = loadHomes([dom]);
  fs.rmSync(root, { recursive: true, force: true });

  assert.equal(homes.length, 1);
  assert.equal(homes[0].cell, JEANNOT_CELL);
});

test("verifyImport signale un conflit C1 quand l'intervenant est indisponible", () => {
  const { root, dom, out } = verifyFixture();
  const { files } = importIcs(CHAMPS_FILE, CHAMPS_OPTIONS); // lundi S21 : Indisponible (Tournée matin)
  writePlaFiles(files, out);
  const result = verifyImport(out, [dom], CHAMPS_OPTIONS);
  fs.rmSync(root, { recursive: true, force: true });

  assert.deepEqual(result.anomalies, []);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].type, "C1");
  assert.equal(result.conflicts[0].week, 21);
});

test("verifyImport : bénéficiaire reconnu à l'import -> aucun conflit", () => {
  const { root, dom, out } = verifyFixture();
  const icsPath = oneEventIcs(root, "Soins M. Jeannot");
  const options = { worker: WORKER, year: 2026, fromWeek: 21, toWeek: 21, homes: loadHomes([dom]) };
  const { files } = importIcs(icsPath, options);
  writePlaFiles(files, out);
  const result = verifyImport(out, [dom], options);
  fs.rmSync(root, { recursive: true, force: true });

  assert.deepEqual(result.anomalies, []);
  assert.deepEqual(result.conflicts, []);
});

test("verifyImport : dossier --verify introuvable -> erreur", () => {
  const result = verifyImport("out", ["does-not-exist"], CHAMPS_OPTIONS);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.anomalies[0].severity, "error");
});
