#!/usr/bin/env node
"use strict";

// ============================================================================
// Interface en ligne de commande (CLI) du projet Adom.
//
// Ce fichier ne contient aucune règle métier : il se contente d'appeler le
// cœur du projet (src/pla.js) et d'afficher le résultat.
// Les messages utilisateur sont en anglais, conformément à l'ENF5 du CDC.
//
// Voir docs/README.md pour l'utilisation et docs/PROBLEMES_CDC.md pour les
// décisions prises face aux ambiguïtés du cahier des charges.
// ============================================================================

const { program } = require("@caporal/core");
const pkg = require("../package.json");
const { validatePaths } = require("./pla");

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

// Sans commande explicite, on affiche l'aide.
program.action(async ({ program: instance }) => {
  await instance.run(["help"]);
});

program.run();
