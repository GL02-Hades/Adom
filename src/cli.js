#!/usr/bin/env node
"use strict";

// ============================================================================
// Interface en ligne de commande (CLI) du projet Adom.
//
// Ce fichier ne contient aucune règle métier : il se contente d'appeler le
// cœur du projet (src/pla.js, src/ical.js) et d'afficher le résultat.
// Les messages utilisateur sont en anglais, conformément à l'ENF5 du CDC.
//
// Voir docs/README.md pour l'utilisation et docs/PROBLEMES_CDC.md pour les
// décisions prises face aux ambiguïtés du cahier des charges.
// ============================================================================

const { program } = require("@caporal/core");
const pkg = require("../package.json");
const { validatePaths } = require("./pla");
const { importIcs, writePlaFiles, exportIcs, writeIcsFile } = require("./ical");

/**
 * Formate l'emplacement d'une anomalie : fichier:ligne:colonne.
 * La ligne et la colonne ne sont affichées que si elles sont connues.
 * @param {{file: string, line?: number, column?: number}} item
 * @returns {string}
 */
function formatLocation(item) {
  if (item.line === undefined) {
    return item.file;
  }
  if (item.column === undefined) {
    return `${item.file}:${item.line}`;
  }
  return `${item.file}:${item.line}:${item.column}`;
}

/**
 * Résume l'état d'un fichier (OK, avertissements ou erreurs).
 * @param {{errors: number, warnings: number}} file
 * @returns {string}
 */
function formatStatus(file) {
  if (file.errors > 0) {
    return `${file.errors} error(s), ${file.warnings} warning(s)`;
  }
  if (file.warnings > 0) {
    return `OK (${file.warnings} warning(s))`;
  }
  return "OK";
}

/**
 * Convertit une option numérique de la ligne de commande.
 * Renvoie undefined si l'option est absente, pour garder la valeur par défaut.
 * @param {string|number|undefined} value
 * @returns {number|undefined}
 */
function toNumber(value) {
  return value === undefined ? undefined : Number(value);
}

program
  .name("adom")
  .bin("adom")
  .description("Traitement des plannings d'intervention de l'association Adom (Tiloint)")
  .version(pkg.version)
  .command("validate", "Load and validate PLA planning files (EF1)")
  .argument("<paths...>", "PLA files or directories (scanned recursively)")
  .option("--strict", "Turn warnings into errors")
  .action(({ args, options }) => {
    const report = validatePaths(args.paths, { strict: options.strict });

    // Aucun fichier trouvé : on le signale et on renvoie un code d'erreur.
    if (report.files.length === 0 && report.anomalies.length === 0) {
      console.log("No .pla file found.");
      process.exitCode = 1;
      return;
    }

    // Détail des anomalies, puis état de chaque fichier.
    for (const item of report.anomalies) {
      console.log(`${formatLocation(item)} – ${item.message}`);
    }

    if (report.anomalies.length > 0) {
      console.log("");
    }

    for (const file of report.files) {
      console.log(`${file.path}: ${formatStatus(file)}`);
    }

    // Bilan global.
    console.log("");
    console.log(
      `Summary: ${report.files.length} file(s), ${report.ok} OK, ` +
        `${report.withWarnings} with warnings, ${report.withErrors} with errors.`,
    );

    // Code retour 1 dès qu'une erreur est présente (ENF5 / CDC).
    if (report.errorCount > 0) {
      process.exitCode = 1;
    }
  });


program
  .command("import-ics", "Import an iCalendar agenda as worker PLA plannings (EF7)")
  .argument("<file>", "iCalendar (.ics) file to import")
  .option("--worker <worker>", 'Worker as "Name -- Function", e.g. "M. Champs -- Infirmière"', { required: true })
  .option("--output <dir>", "Directory where the PLA files are written", { required: true })
  .option("--year <year>", "Year of the agenda (default: current year)")
  .option("--from <week>", "First ISO week to import (default: 1)")
  .option("--to <week>", "Last ISO week to import (default: 52)")
  .option("--force", "Overwrite existing PLA files")
  .action(({ args, options }) => {
    // Sans --year, le CDC demande l'année en cours, signalée par un message.
    let year = toNumber(options.year);
    if (year === undefined) {
      year = new Date().getFullYear();
      console.log(`Info: no --year given, using current year ${year}.`);
    }

    const result = importIcs(args.file, {
      worker: options.worker,
      year,
      fromWeek: toNumber(options.from),
      toWeek: toNumber(options.to),
    });

    // Écriture des fichiers seulement si l'import en a produit.
    let anomalies = result.anomalies;
    let written = [];
    if (result.files.length > 0) {
      const output = writePlaFiles(result.files, options.output, { force: options.force });
      written = output.written;
      anomalies = [...anomalies, ...output.anomalies];
    }

    // Détail des anomalies, puis fichiers écrits.
    for (const item of anomalies) {
      console.log(`${formatLocation(item)} – ${item.message}`);
    }
    if (anomalies.length > 0) {
      console.log("");
    }
    for (const filePath of written) {
      console.log(`Written: ${filePath}`);
    }

    // Rapport d'import (CDC, EF7) : lus, retenus, ignorés, arrondis.
    const { read, retained, ignored, rounded } = result.report;
    console.log("");
    console.log(
      `Summary: ${read} event(s) read, ${retained} retained, ${ignored} ignored, ` +
        `${rounded} rounded; ${written.length} PLA file(s) written.`,
    );

    // Code retour 1 dès qu'une erreur est présente.
    if (anomalies.some((item) => item.severity === "error")) {
      process.exitCode = 1;
    }
  });

program
  .command("export-ics", "Export the planning of a worker or a client as an iCalendar file (EF6)")
  .argument("<paths...>", "PLA files or directories (scanned recursively)")
  .option("--worker <worker>", 'Worker name, e.g. "M. Champs" or "M. Champs -- Infirmière"')
  .option("--client <client>", 'Client name, e.g. "M. Jeannot"')
  .option("--output <file>", "iCalendar (.ics) file to write", { required: true })
  .option("--year <year>", "Year of the plannings (default: current year)")
  .option("--from <week>", "First ISO week to export (default: 1)")
  .option("--to <week>", "Last ISO week to export (default: 52)")
  .option("--force", "Overwrite an existing .ics file")
  .action(({ args, options }) => {
    // Sans --year, on prend l'année en cours, signalée par un message.
    let year = toNumber(options.year);
    if (year === undefined) {
      year = new Date().getFullYear();
      console.log(`Info: no --year given, using current year ${year}.`);
    }

    const result = exportIcs(args.paths, {
      worker: options.worker,
      client: options.client,
      year,
      fromWeek: toNumber(options.from),
      toWeek: toNumber(options.to),
    });

    // Écriture du fichier seulement si un calendrier a été produit.
    let anomalies = result.anomalies;
    let written = null;
    if (result.content !== null) {
      const output = writeIcsFile(result.content, options.output, { force: options.force });
      written = output.written;
      anomalies = [...anomalies, ...output.anomalies];
    }

    // Détail des anomalies, puis fichier écrit.
    for (const item of anomalies) {
      console.log(`${formatLocation(item)} – ${item.message}`);
    }
    if (anomalies.length > 0) {
      console.log("");
    }
    if (written) {
      console.log(`Written: ${written}`);
    }

    // Bilan de l'export.
    const { plannings, events } = result.summary;
    console.log("");
    console.log(
      `Summary: ${plannings} planning file(s) used, ${events} event(s) exported; ` +
        `${written ? 1 : 0} iCalendar file written.`,
    );

    // Code retour 1 dès qu'une erreur est présente.
    if (anomalies.some((item) => item.severity === "error")) {
      process.exitCode = 1;
    }
  });

  
// Sans commande explicite, on affiche l'aide.
program.action(async ({ program: instance }) => {
  await instance.run(["help"]);
});

program.run();
