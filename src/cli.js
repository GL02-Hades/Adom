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
const { importIcs, writePlaFiles, exportIcs, writeIcsFile, loadHomes, verifyImport } = require("./ical");
const { consult, normaliserJour, JOURS, fusionnerInterventions } = require("./consult");
const { detectConflicts, formatTime } = require("./conflict");
const path = require("node:path");
const {
  DEFAULT_FROM_WEEK,
  DEFAULT_TO_WEEK,
  MAX_WEEK,
  computeWeeklyInterventions,
  computeDailyWorkers,
  buildWeeklyChartSvg,
  buildDailyChartSvg,
  writeSvgFile,
} = require("./graph");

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
 */
function toNumber(value) {
  return value === undefined ? undefined : Number(value);
}

/**
 * Formate un conflit d'EF3 pour le rapport de --verify (EF7).
 * Un conflit C4 (fichiers qui se chevauchent) n'a ni jour ni créneau.
 * @param {{type: string, week: number, jour: string|null, debut: string|null, fin: string|null, message: string}} conflict
 * @returns {string}
 */
function formatConflict(conflict) {
  const when = conflict.jour
    ? `week ${conflict.week}, ${conflict.jour} ${conflict.debut}-${conflict.fin}`
    : `week ${conflict.week}`;
  return `${conflict.type} – ${when}: ${conflict.message}`;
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
  .option("--verify <dir>", "PLA plannings to check the import against (conflicts, EF3)")
  .option("--force", "Overwrite existing PLA files")
  .action(({ args, options }) => {
    // Sans --year, le CDC demande l'année en cours, signalée par un message.
    let year = toNumber(options.year);
    if (year === undefined) {
      year = new Date().getFullYear();
      console.log(`Info: no --year given, using current year ${year}.`);
    }

    const importOptions = {
      worker: options.worker,
      year,
      fromWeek: toNumber(options.from),
      toWeek: toNumber(options.to),
      // --verify : les bénéficiaires connus sont reconnus dans l'agenda.
      homes: options.verify ? loadHomes([options.verify]) : [],
    };
    const result = importIcs(args.file, importOptions);

    // Écriture des fichiers seulement si l'import en a produit.
    let anomalies = result.anomalies;
    let written = [];
    if (result.files.length > 0) {
      const output = writePlaFiles(result.files, options.output, { force: options.force });
      written = output.written;
      anomalies = [...anomalies, ...output.anomalies];
    }

    // --verify : comparaison avec les plannings de référence (EF3).
    let conflicts = [];
    if (options.verify && written.length > 0) {
      const verification = verifyImport(options.output, [options.verify], importOptions);
      conflicts = verification.conflicts;
      anomalies = [...anomalies, ...verification.anomalies];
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

    // Rapport de conflits (CDC, EF7 : « rapport de conflits si --verifier »).
    if (conflicts.length > 0) {
      console.log("");
      console.log(`Conflicts with ${options.verify}:`);
      for (const conflict of conflicts) {
        console.log(`  ${formatConflict(conflict)}`);
      }
    }

    // Rapport d'import (CDC, EF7) : lus, retenus, ignorés, arrondis.
    const { read, retained, ignored, rounded } = result.report;
    const verifySummary = options.verify && written.length > 0 ? `; ${conflicts.length} conflict(s) found` : "";
    console.log("");
    console.log(
      `Summary: ${read} event(s) read, ${retained} retained, ${ignored} ignored, ` +
        `${rounded} rounded; ${written.length} PLA file(s) written${verifySummary}.`,
    );

    // Code retour 1 dès qu'une erreur ou un conflit est présent.
    if (anomalies.some((item) => item.severity === "error") || conflicts.length > 0) {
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

// ----------------------------------------------------------------------------
// EF2 : consultation des plannings
function formaterHeure(index) {
  const minutes = index * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}h${String(minutes % 60).padStart(2, "0")}`;
}

function filtrerParJour(interventions, jour) {
  if (!jour) return interventions;
  const cible = normaliserJour(jour);
  return interventions.filter((intervention) => normaliserJour(intervention.day) === cible);
}

function lignesCellule(valeur) {
  const texte = valeur && valeur !== "vide" ? String(valeur) : "";
  const separateur = texte.indexOf(" (");
  return separateur < 0 ? [texte] : [texte.slice(0, separateur), texte.slice(separateur + 1)];
}

function dessinerTableau(entetes, lignes) {
  const largeurs = entetes.map((entete, colonne) => Math.max(
    entete.length,
    ...lignes.map((ligne) => (ligne[colonne] || []).reduce((max, texte) => Math.max(max, texte.length), 0)),
  ));
  const contenu = (cellules) => ` ${cellules.map((texte, index) => String(texte || "").padEnd(largeurs[index])).join(" | ")} `;
  const regle = largeurs.map((largeur) => "-".repeat(largeur + 2)).join("+");
  const result = [contenu(entetes), regle];
  for (const ligne of lignes) {
    const hauteur = Math.max(...ligne.map((cellule) => cellule.length));
    for (let physique = 0; physique < hauteur; physique += 1) {
      result.push(contenu(ligne.map((cellule) => cellule[physique] || "")));
    }
  }
  return result.join("\n");
}

function formaterTitre(planning, week) {
  const personne = planning.person || {};
  const detail = personne.address || personne.role || planning.address || planning.role || "";
  return `Planning de ${personne.raw || ""}${detail ? ` (${detail})` : ""} - Semaine ${week}`;
}

function formaterGrille(planning, afficherVides = false, jourFiltre) {
  const jourValide = jourFiltre ? normaliserJour(jourFiltre) : null;
  const joursAffiches = jourValide ? JOURS.filter((jour) => jour === jourValide) : JOURS;
  const colonnes = joursAffiches.map((jour) => JOURS.indexOf(jour));
  const lignes = [];
  for (let index = 0; index < planning.slots.length; index += 1) {
    const cellules = colonnes.map((jour) => lignesCellule(planning.slots[index][jour] || ""));
    const occupe = cellules.some((cellule) => cellule.some((texte) => texte !== ""));
    if (!afficherVides && !occupe) continue;
    lignes.push([[`${formaterHeure(index)}-${formaterHeure(index + 1)}`], ...cellules]);
  }
  return dessinerTableau(["Heure", ...joursAffiches], lignes);
}

function formaterListe(interventions) {
  if (interventions.length === 0) return "Aucune intervention pour cette semaine.";
  const elements = interventions.map((item) => ({
    libelle: `${item.day} ${formaterHeure(item.start)}-${formaterHeure(item.end)}`,
    texte: item.text,
  }));
  const largeur = Math.max(...elements.map((item) => item.libelle.length));
  return elements.map((item) => `${item.libelle.padEnd(largeur)}  ${item.texte}`).join("\n");
}

function formaterPlanning(planning, options = {}) {
  const week = options.week ?? (planning.period && planning.period.firstWeek);
  const titre = week === undefined ? "" : formaterTitre(planning, week);
  const corps = options.format === "list"
    ? formaterListe(filtrerParJour(fusionnerInterventions(planning), options.day))
    : formaterGrille(planning, Boolean(options.full), options.day);
  return titre ? `${titre}\n\n${corps}` : corps;
}

program
  .command("consult", "Consult a person’s planning (EF2)")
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
    const fail = (message) => { console.log(`Error: ${message}`); process.exitCode = 1; };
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
          console.log(`${formatLocation(item)} – ${item.message}`);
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
function valeurCellule(value) { return value && value !== "vide" ? value : "vide"; }
function detailsConflit(c) {
  const d = c.versionDomicile || {};
  const i = c.versionIntervenant || {};
  const home = nomBrutAffiche(d.domicile || (d.domiciles || []).map((x) => x.client).join(", "));
  const worker = nomBrutAffiche(i.intervenant || d.intervenantAttendu || "");
  if (c.type === "C1") return `Domicile ${home} attend ${d.role} (${worker}) ; planning de ${worker} : ${valeurCellule(i.valeur)}${i.valeur && i.valeur !== "vide" && i.domicileObserve && !i.valeur.includes("(") ? ` (${i.domicileObserve})` : ""}.`;
  if (c.type === "C2") return `Planning de ${worker} : ${valeurCellule(i.valeur)} ; domicile ${home} : ${valeurCellule(d.valeur)}${d.intervenantObserve ? ` (${d.intervenantObserve})` : ""}`;
  if (c.type === "C3") {
    const domiciles = (d.domiciles || []).map((x) => `${nomBrutAffiche(x.client)} (${x.address}) attend ${x.intervenant}`).join(" ; ");
    return `Intervenant ${worker} planifié dans plusieurs domiciles : ${domiciles} ; planning intervenant : ${valeurCellule(i.valeur)}`;
  }
  if (c.type === "C4") return `Plusieurs fichiers couvrent cette semaine : ${(c.fichiers || []).join(", ")}`;
  return c.message || "Conflit";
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
      lignes.push(`S${week} — ${personne}`);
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
          lignes.push(`${nv.jour || "Période"} ${plage}[NV] ${nv.message}`);
        } else {
          const conflict = event.conflict;
          const plage = conflict.debut == null ? "" : `${conflict.debut}–${conflict.fin} `;
          lignes.push(`${conflict.jour || "Période"} ${plage}[${conflict.type}] ${detailsConflit(conflict)}`);
        }
      }
    }
  }
  const counts = result.summary?.parType || { C1: 0, C2: 0, C3: 0, C4: 0 };
  lignes.push("Résumé");
  lignes.push(`Conflits : C1 ${counts.C1 || 0}, C2 ${counts.C2 || 0}, C3 ${counts.C3 || 0}, C4 ${counts.C4 || 0}`);
  lignes.push(`Créneaux non vérifiables : ${result.summary?.nonVerifiables ?? nonVerifiables.length}`);
  if (result.invalidFiles?.length) {
    const fichiers = result.invalidFiles.map((file) => file.path).join(", ");
    lignes.push(`Fichiers invalides ignorés : ${result.invalidFiles.length} (${fichiers})`);
  }
  return lignes.join("\n");
}
program
  .command("conflicts", "Afficher les conflits entre plannings (EF3)")
  .argument("<dossier>", "Dossier contenant des fichiers PLA")
  .option("--from <week>", "Première semaine")
  .option("--to <week>", "Dernière semaine")
  .option("--week <week>", "Semaine précise")
  .option("--client <name>", "Filtrer un domicile")
  .option("--worker <name>", "Filtrer un intervenant")
  .action(({ args, options }) => {
    const integerOption = (value) => value === undefined ? undefined : (/^\d+$/.test(String(value)) ? Number(value) : NaN);
    const from = integerOption(options.from), to = integerOption(options.to), week = integerOption(options.week);
    if (Number.isNaN(from) || Number.isNaN(to) || Number.isNaN(week) || (week !== undefined && (from !== undefined || to !== undefined))) {
      console.error("Error: --from, --to et --week doivent être des semaines entières; --week ne se combine pas avec --from/--to.");
      process.exitCode = 2; return;
    }
    const result = detectConflicts({ paths: args.dossier, from, to, week, client: options.client, worker: options.worker });
    if (!result.ok) {
      console.error(`Error: ${result.message}`);
      process.exitCode = ["INVALID_RANGE", "INVALID_FILTER"].includes(result.code) ? 2 : 3;
      return;
    }
    console.log(formaterRapportConflits(result));
  });

// Commande graphsem (EF4)
// ----------------------------------------------------------------------------

program
  .command("graphsem", "Weekly interventions chart as SVG (EF4)")
  .help(`
graphsem(arg1,arg2)

Arguments (2 max):
  <arg1>  domicile | intervenant | ensemble
  <arg2>  NULL | OUI (activity report integration)

Options:
  --dir <dir>     PLA directory (default: ".")
  --client <name> Client name when arg1 is "domicile"
  --worker <name> Worker name when arg1 is "intervenant"
  --from <week>   Start week (default: 1)
  --to <week>     End week (default: 53)
  --out <file>    Output SVG file (default: "weekly_interventions.svg")
  --force         Overwrite existing output file
  --strict        Turn warnings into errors
  `)
  .argument("<arg1>", "Target mode: domicile | intervenant | ensemble")
  .argument("<arg2>", "Activity report integration: NULL | OUI")
  .option("--dir <dir>", "PLA directory", { default: "." })
  .option("--client <name>", "Client name")
  .option("--worker <name>", "Worker name")
  .option("--from <week>", "First week (default: 1)")
  .option("--to <week>", "Last week (default: 53)")
  .option("--out <file>", "Output SVG file", { default: "weekly_interventions.svg" })
  .option("--force", "Overwrite existing output file")
  .option("--strict", "Turn warnings into errors")
  .action(async ({ args, options }) => {
    const arg1 = String(args.arg1 ?? "");
    const arg2 = String(args.arg2 ?? "");

    if (!["domicile", "intervenant", "ensemble"].includes(arg1)) {
      console.error(
        "Erreur sur arg1 : argument impossible, vous devez tapez domicile, intervenant ou ensemble",
      );
      process.exitCode = 1;
      return;
    }

    if (!["NULL", "OUI"].includes(arg2)) {
      console.error("Erreur sur arg2 : argument impossible vous devez tapez NULL ou OUI");
      process.exitCode = 1;
      return;
    }

    const fromWeek = toNumber(options.from) ?? DEFAULT_FROM_WEEK;
    const toWeek = toNumber(options.to) ?? DEFAULT_TO_WEEK;
    if (
      !Number.isInteger(fromWeek) ||
      !Number.isInteger(toWeek) ||
      fromWeek < 1 ||
      toWeek > MAX_WEEK ||
      fromWeek > toWeek
    ) {
      console.error(`Invalid week range: expected 1 <= from <= to <= ${MAX_WEEK}.`);
      process.exitCode = 1;
      return;
    }

    const targetType =
      arg1 === "domicile" ? "client" : arg1 === "intervenant" ? "worker" : "all";
    const targetName =
      targetType === "client" ? options.client : targetType === "worker" ? options.worker : "";

    if ((targetType === "client" || targetType === "worker") && !targetName) {
      console.error(`Missing --${targetType} option for target "${arg1}".`);
      process.exitCode = 1;
      return;
    }

    const outPath = options.out || "weekly_interventions.svg";
    if (path.extname(outPath).toLowerCase() !== ".svg") {
      console.error("Unsupported output extension: expected .svg.");
      process.exitCode = 1;
      return;
    }

    const res = computeWeeklyInterventions([options.dir], {
      targetType,
      targetName,
      fromWeek,
      toWeek,
      strict: options.strict,
    });

    for (const item of res.anomalies) {
      console.log(`${formatLocation(item)} – ${item.message}`);
    }

    if (!res.ok) {
      console.error(res.error);
      process.exitCode = 1;
      return;
    }

    if (res.missingWeeks.length > 0) {
      console.log(
        `Warning: uncovered weeks omitted (not zero): ${res.missingWeeks.map((w) => `S${w}`).join(", ")}`,
      );
    }

    const title =
      targetType === "all"
        ? "Interventions par semaine – Ensemble des intervenants"
        : `Interventions par semaine – ${targetName}`;

    
    const svg = await buildWeeklyChartSvg({
      title,
      byWeek: res.byWeek,
      fromWeek,
      toWeek,
      total: res.total,
      includeReport: arg2 === "OUI",
    });

    const force = Boolean(options.force);
    const written = writeSvgFile(outPath, svg, { force });
    if (!written.ok) {
      console.error(written.error);
      process.exitCode = 1;
      return;
    }

    console.log(`Written: ${outPath}`);
    console.log(`Activity report integration: ${arg2}`);
    if (targetType === "all" && res.matchedWorkers.length > 0) {
      console.log(`Workers included: ${res.matchedWorkers.join(", ")}`);
    }
    console.log(`Total interventions: ${res.total}`);
  });

// ----------------------------------------------------------------------------
// Commande graphdist (EF5)
// ----------------------------------------------------------------------------

program
  .command("graphdist", "Distinct workers per day for a home planning (EF5)")
  .help(`
graphdist(arg1,arg2)

Arguments (2 max):
  <arg1>  Client / home name (e.g. "M. Alberti")
  <arg2>  Week number (1..53)

Options:
  --dir <dir>   PLA directory (default: ".")
  --out <file>  Output SVG file (default: "daily_workers.svg")
  --force       Overwrite existing output file
  --strict      Turn warnings into errors
  `)
  .argument("<arg1>", "Client / home name")
  .argument("<arg2>", "Week number")
  .option("--dir <dir>", "PLA directory", { default: "." })
  .option("--out <file>", "Output SVG file", { default: "daily_workers.svg" })
  .option("--force", "Overwrite existing output file")
  .option("--strict", "Turn warnings into errors")
  .action(async ({ args, options }) => {
    const client = String(args.arg1 ?? "").trim();
    const rawWeek = String(args.arg2 ?? "").trim().replace(/^s/i, "");
    const week = Number(rawWeek);

    if (!/^\d+$/.test(rawWeek) || !Number.isInteger(week) || week < 1 || week > MAX_WEEK) {
      console.error("semaine incorrect");
      process.exitCode = 1;
      return;
    }

    if (!client) {
      console.error("domicile incorrect");
      process.exitCode = 1;
      return;
    }

    const outPath = options.out || "daily_workers.svg";
    if (path.extname(outPath).toLowerCase() !== ".svg") {
      console.error("Unsupported output extension: expected .svg.");
      process.exitCode = 1;
      return;
    }

    const res = computeDailyWorkers([options.dir], {
      client,
      week,
      strict: options.strict,
    });

    for (const item of res.anomalies) {
      console.log(`${formatLocation(item)} – ${item.message}`);
    }

    if (!res.ok) {
      if (res.kind === "client") {
        console.error("domicile incorrect");
      } else {
        console.error("Le graphique n'est pas possible car il manque une data : erreur");
      }
      process.exitCode = 1;
      return;
    }

    const title = `Intervenants distincts par jour – ${client} (S${week})`;
    const svg = await buildDailyChartSvg({ title, stats: res.stats });

    const force = Boolean(options.force);
    const written = writeSvgFile(outPath, svg, { force });
    if (!written.ok) {
      console.error(written.error);
      process.exitCode = 1;
      return;
    }

    console.log(`Written: ${outPath}`);
    console.table(res.stats);
  });

// Sans commande explicite, on affiche l'aide.
program.action(async ({ program: instance }) => {
  await instance.run(["help"]);
});

program.run();