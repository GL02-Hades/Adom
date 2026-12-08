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
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../package.json");
const { validatePaths } = require("./pla");
const { importIcs, writePlaFiles, exportIcs, writeIcsFile } = require("./ical");
const { consult, normaliserJour, JOURS, formaterPlanning } = require("./consult");
const { detectConflicts, formatTime } = require("./conflict");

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

function logAnomaly(item) {
  const write = item.severity === "error" ? console.error : console.log;
  write(`${formatLocation(item)} – ${item.message}`);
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
      console.error("Error: no .pla file found.");
      process.exitCode = 1;
      return;
    }

    // Détail des anomalies, puis état de chaque fichier.
    for (const item of report.anomalies) {
      logAnomaly(item);
    }

    if (report.anomalies.length > 0) {
      console.log("");
    }

    for (const file of report.files) {
      const write = file.errors > 0 ? console.error : console.log;
      write(`${file.path}: ${formatStatus(file)}`);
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
      logAnomaly(item);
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
      logAnomaly(item);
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

// ----------------------------------------------------------------------------
// EF2 : consultation des plannings
program
  .command("show", "Show a person’s planning (EF2)")
  .argument("<paths...>", "PLA files or directories (scanned recursively)")
  .option("--client <name>", "Client name")
  .option("--worker <name>", "Worker name")
  .option("--week <week>", "Required ISO week number", { required: true })
  .option("--format <format>", "Output format: grid or list", { default: "grid" })
  .option("--day <day>", "Show one weekday only")
  .option("--full", "Show all 48 half-hour slots")
  .option("--strict", "Turn warnings into errors")
  .action(({ args, options }) => {
    const { client, worker, week: weekValue, format, day, full, strict } = options;
    const fail = (message) => { console.error(`Error: ${message}`); process.exitCode = 1; };
    if (Boolean(client) === Boolean(worker)) {
      fail("Exactly one of --client or --worker must be provided.");
      return;
    }
    if (format !== "grid" && format !== "list") {
      fail("--format must be grid or list.");
      return;
    }
    if (day && !normaliserJour(day)) {
      fail(`Unknown day: ${day}. Use one of: ${JOURS.join(", " )}.`);
      return;
    }
    const week = /^\d+$/.test(String(weekValue)) ? Number(weekValue) : Number.NaN;
    const resultat = consult(args.paths, {
      person: client || worker,
      type: client ? "home" : "worker",
      week,
      strict,
    });
    if (!resultat.ok) {
      if (resultat.code === "NO_VALID_FILE") {
        for (const item of resultat.details.anomalies || []) {
          logAnomaly(item);
        }
      }
      fail(resultat.message);
      return;
    }
    console.log(formaterPlanning(resultat.planning, { format, full, day, week: resultat.week }));
  });

// ----------------------------------------------------------------------------
// EF3 : rapport de conflits croisés affiché dans le terminal.
function nomBrutAffiche(value) {
  // La lecture de certaines anciennes données omet le point de M.; le rendu garde
  // la civilité telle qu'elle apparaît dans l'en-tête PLA.
  return String(value || "").replace(/^M (?!\.)/, "M. ");
}
function valeurCellule(value) { return value && value !== "vide" ? value : "empty"; }
function detailsConflit(c) {
  const d = c.versionDomicile || {};
  const i = c.versionIntervenant || {};
  const home = nomBrutAffiche(d.domicile || (d.domiciles || []).map((x) => x.client).join(", "));
  const worker = nomBrutAffiche(i.intervenant || d.intervenantAttendu || "");
  if (c.type === "C1") return `Home ${home} expects ${d.role} (${worker}); ${worker}'s planning lists ${valeurCellule(i.valeur)}${i.valeur && i.valeur !== "vide" && i.domicileObserve && !i.valeur.includes("(") ? ` (${i.domicileObserve})` : ""}.`;
  if (c.type === "C2") return `${worker}'s planning lists ${valeurCellule(i.valeur)}; home ${home} lists ${valeurCellule(d.valeur)}${d.intervenantObserve ? ` (${d.intervenantObserve})` : ""}.`;
  if (c.type === "C3") {
    const homes = (d.domiciles || []).map((x) => `${nomBrutAffiche(x.client)} (${x.address}) expects ${x.intervenant}`).join("; ");
    return `Worker ${worker} is scheduled at multiple homes: ${homes}; worker planning: ${valeurCellule(i.valeur)}.`;
  }
  if (c.type === "C4") return `Multiple files cover this week: ${(c.fichiers || []).join(", ")}`;
  return c.message || "Conflict";
}
function formaterRapportConflits(result) {
  const lignes = [];
  const groups = result.groups || {};
  const parSemaine = groups.parSemaine || {};
  const nonVerifiables = result.nonVerifiables || [];
  const semaines = [...new Set([
    ...Object.keys(parSemaine),
    ...nonVerifiables.map((item) => String(item.week)),
  ])].sort((a, b) => Number(a) - Number(b));
  for (const weekKey of semaines) {
    const week = Number(weekKey);
    const conflicts = parSemaine[weekKey] || [];
    const evenements = [
      ...conflicts.map((conflict) => ({
        jour: conflict.jour,
        slotIndex: conflict.slotIndex,
        conflict,
        personnes: (conflict.personnes || []).map(nomBrutAffiche),
      })),
      ...nonVerifiables
        .filter((item) => item.week === week)
        .map((nv) => ({
          jour: nv.jour,
          slotIndex: nv.slotIndex,
          nv,
          personnes: [nv.personne, nv.intervenant, nv.domicile].filter(Boolean).map(nomBrutAffiche),
        })),
    ];
    const personnes = [...new Set(evenements.flatMap((event) => event.personnes))]
      .sort((a, b) => a.localeCompare(b, "fr"));
    for (const personne of personnes) {
      lignes.push(`Week ${week} — ${personne}`);
      const evenementsDePersonne = evenements
        .filter((event) => event.personnes.includes(personne))
        .sort((a, b) =>
          (a.jour ? JOURS.indexOf(a.jour) : -1) - (b.jour ? JOURS.indexOf(b.jour) : -1) ||
          (a.slotIndex ?? -1) - (b.slotIndex ?? -1) ||
          (a.conflict?.type || "NV").localeCompare(b.conflict?.type || "NV"));
      for (const event of evenementsDePersonne) {
        if (event.nv) {
          const nv = event.nv;
          const debut = nv.debut || (nv.slotIndex === undefined ? "" : formatTime(nv.slotIndex));
          const fin = nv.fin || (nv.slotIndex === undefined ? "" : formatTime(nv.slotIndex + 1));
          const plage = debut ? `${debut}${fin ? `–${fin}` : ""} ` : "";
          lignes.push(`${nv.jour || "Period"} ${plage}[NV] ${nv.message}`);
        } else {
          const conflict = event.conflict;
          const plage = conflict.debut == null ? "" : `${conflict.debut}–${conflict.fin} `;
          lignes.push(`${conflict.jour || "Period"} ${plage}[${conflict.type}] ${detailsConflit(conflict)}`);
        }
      }
    }
  }
  const counts = result.summary?.parType || { C1: 0, C2: 0, C3: 0, C4: 0 };
  lignes.push("Summary");
  lignes.push(`Conflicts: C1 ${counts.C1 || 0}, C2 ${counts.C2 || 0}, C3 ${counts.C3 || 0}, C4 ${counts.C4 || 0}`);
  lignes.push(`Non-verifiable time slots: ${result.summary?.nonVerifiables ?? nonVerifiables.length}`);
  if (result.invalidFiles?.length) {
    const fichiers = result.invalidFiles.map((file) => file.path).join(", ");
    lignes.push(`Invalid files ignored: ${result.invalidFiles.length} (${fichiers})`);
  }
  return lignes.join("\n");
}
program
  .command("conflicts", "Report conflicts between planning files (EF3)")
  .argument("<paths...>", "PLA files or directories (scanned recursively)")
  .option("--from <week>", "First week")
  .option("--to <week>", "Last week")
  .option("--week <week>", "Specific week")
  .option("--client <name>", "Filter by client")
  .option("--worker <name>", "Filter by worker")
  .option("--sortie <file>", "Write the conflict report to a file")
  .action(({ args, options }) => {
    const integerOption = (value) => value === undefined ? undefined : (/^\d+$/.test(String(value)) ? Number(value) : NaN);
    const from = integerOption(options.from), to = integerOption(options.to), week = integerOption(options.week);
    if (Number.isNaN(from) || Number.isNaN(to) || Number.isNaN(week) || (week !== undefined && (from !== undefined || to !== undefined))) {
      console.error("Error: --from, --to, and --week must be whole week numbers; --week cannot be combined with --from or --to.");
      process.exitCode = 2; return;
    }
    const result = detectConflicts({ paths: args.paths, from, to, week, client: options.client, worker: options.worker });
    if (!result.ok) {
      console.error(`Error: ${result.message}`);
      process.exitCode = ["INVALID_RANGE", "INVALID_FILTER"].includes(result.code) ? 2 : 3;
      return;
    }
    const report = formaterRapportConflits(result);
    if (!options.sortie) {
      console.log(report);
      return;
    }

    const target = path.resolve(options.sortie);
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `${report}\n`, "utf8");
      console.log(`Written: ${target}`);
    } catch (error) {
      console.error(`Error: cannot write conflict report to ${target}: ${error.message}`);
      process.exitCode = 1;
    }
  });

// Sans commande explicite, on affiche l'aide.
program.action(async ({ program: instance }) => {
  await instance.run(["help"]);
});

program.run();
