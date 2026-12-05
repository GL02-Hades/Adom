"use strict";

// ============================================================================
// Cœur métier de la fonctionnalité EF1 : lecture et validation des fichiers
// PLA (plannings PlanInfo).
//
// Ce module ne fait que lire les fichiers : il ne les modifie jamais.
// Il est volontairement indépendant de la CLI pour pouvoir être réutilisé
// plus tard par le portail web (ENF1).
//
// Références utiles :
//   - docs/README.md          : documentation utilisateur et architecture
//   - docs/PROBLEMES_CDC.md   : décisions prises face aux ambiguïtés du CDC
//   - Cahier des charges.pdf  : grammaire ABNF des fichiers PLA
//
// Convention du projet :
//   - les commentaires sont en français (public non développeur) ;
//   - les messages affichés restent en anglais (ENF5 du cahier des charges).
// ============================================================================

const fs = require("node:fs");
const path = require("node:path");

// ----------------------------------------------------------------------------
// 1. Constantes du format PLA
// ----------------------------------------------------------------------------

// Jours de la semaine, dans l'ordre imposé par la ligne des jours.
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const DAYS_LINE = DAYS.join(";");
const DAY_COUNT = 7;
const SLOT_COUNT = 48; // 24 h découpées en créneaux de 30 min
const LINE_COUNT = 2 + SLOT_COUNT; // en-tête + ligne des jours + créneaux

// Numéros de ligne (1-indexés) importants dans un fichier PLA.
const DAYS_LINE_NUMBER = 2;
const FIRST_SLOT_LINE = 3;

// Semaines ISO autorisées dans le nom de fichier.
const MIN_WEEK = 1;
const MAX_WEEK = 53;

// Fragments de grammaire ABNF : un "mot" accepte les lettres Unicode
// (accents compris), les chiffres, l'apostrophe, le tiret et le point.
const NAME_TOKEN = "[\\p{L}\\p{N}'.-]+";
const NAME_PHRASE = `${NAME_TOKEN}(?: ${NAME_TOKEN})*`;

// ----------------------------------------------------------------------------
// 2. Expressions régulières nommées
// Chaque expression correspond à une règle du cahier des charges ; les
// commentaires évitent d'avoir à relire la grammaire pour comprendre le code.
// ----------------------------------------------------------------------------

// Nom de fichier : S<début>(_<fin>)?_(Dom|Int)_<slug>.pla
const FILE_NAME_RE = /^S(\d{1,2})(?:_(\d{1,2}))?_(Dom|Int)_([^_]+)\.pla$/i;
// Numéro de voie : 12, 55 bis, 3 ter...
const ADDRESS_NUMBER_RE = /^\d{1,4}(?: (?:bis|ter|quater))?$/;
// Code postal suivi de la ville : 99117 Tiloint.
const POSTAL_CITY_RE = new RegExp(`^\\d{5} ${NAME_PHRASE}$`, "u");
// Une voie seule : rue Pinel, avenue de la Gare...
const STREET_RE = new RegExp(`^${NAME_PHRASE}$`, "u");
// En-tête de domicile : ### M. Alberti -- 55 bis, rue Pinel, 99117 Tiloint
const HOME_HEADER_RE = new RegExp(`^### (M|Mme|Mlle)\\.? (${NAME_PHRASE}) -- (.+)$`, "u");
// En-tête d'intervenant : ### C. Gross -- Infirmière
const WORKER_HEADER_RE = new RegExp(`^### (${NAME_PHRASE}) -- (${NAME_PHRASE})$`, "u");
// Cellule de domicile : Type d'intervention (Intervenant)
const HOME_CELL_RE = new RegExp(`^${NAME_PHRASE}\\s*\\(${NAME_PHRASE}\\)$`, "u");
// Cellule d'intervenant : Indisponible (...)
const UNAVAILABLE_CELL_RE = new RegExp(`^Indisponible\\s*\\(${NAME_PHRASE}\\)$`, "u");
// Cellule d'intervenant : Bénéficiaire (Adresse)
const WORKER_CELL_RE = new RegExp(`^(M|Mme|Mlle)\\.? ${NAME_PHRASE}\\s*\\((.+)\\)$`, "u");
// Détecte un saut de ligne LF qui n'est pas précédé de CR (donc pas un CRLF).
const LONE_LF_RE = /(^|[^\r])\n/;

// ----------------------------------------------------------------------------
// 3. Types de données manipulées
// ----------------------------------------------------------------------------

/**
 * Anomalie détectée dans un fichier PLA.
 * @typedef {Object} Anomaly
 * @property {"error"|"warning"} severity Gravité de l'anomalie.
 * @property {string} file Chemin du fichier concerné.
 * @property {string} message Message affiché à l'utilisateur (en anglais).
 * @property {number} [line] Numéro de ligne (1-indexé), si connu.
 * @property {number} [column] Numéro de jour (1 = lundi ... 7 = dimanche), si connu.
 */

/**
 * Planning PLA analysé.
 * @typedef {Object} Planning
 * @property {"home"|"worker"|null} type Type déduit du nom de fichier.
 * @property {{path: string, fileName: string}} source Emplacement du fichier.
 * @property {{firstWeek: number, lastWeek: number}|null} period Période couverte.
 * @property {Object|null} person Identité lue dans l'en-tête.
 * @property {string[][]} slots 48 lignes de 7 cellules.
 */

/**
 * Résultat de l'analyse d'un fichier.
 * @typedef {Object} ParseResult
 * @property {string} filePath Chemin du fichier.
 * @property {Planning|null} planning Planning analysé, ou null si illisible.
 * @property {Anomaly[]} anomalies Anomalies détectées.
 */

/**
 * Bilan renvoyé par validatePaths().
 * @typedef {Object} ValidationReport
 * @property {Array<{path: string, planning: Planning|null, errors: number, warnings: number}>} files
 * @property {Anomaly[]} anomalies
 * @property {number} ok Nombre de fichiers sans erreur ni avertissement.
 * @property {number} withWarnings Nombre de fichiers avec avertissements seulement.
 * @property {number} withErrors Nombre de fichiers avec au moins une erreur.
 * @property {number} errorCount Nombre total d'erreurs.
 */

// ----------------------------------------------------------------------------
// 4. Normalisation des identités
// ----------------------------------------------------------------------------

/**
 * Supprime les accents d'une chaîne (ex. "Infirmière" devient "Infirmiere").
 * @param {string} value
 * @returns {string}
 */
function stripDiacritics(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Normalise une identité pour pouvoir comparer deux personnes.
 * On ignore la casse, les accents, les points des civilités et les espaces
 * superflus (dont l'espace avant une parenthèse).
 * @param {string} value
 * @returns {string}
 */
function normalizeName(value) {
  return stripDiacritics(value)
    .toLocaleLowerCase("fr")
    .replace(/\./g, "")
    .replace(/\s*\(/g, " (")
    .replace(/\s+/g, " ")
    .trim();
}

// ----------------------------------------------------------------------------
// 5. Construction des anomalies
// ----------------------------------------------------------------------------

/**
 * Crée une anomalie.
 * @param {"error"|"warning"} severity
 * @param {string} file
 * @param {string} message
 * @param {number} [line]
 * @param {number} [column]
 * @returns {Anomaly}
 */
function makeAnomaly(severity, file, message, line, column) {
  return { severity, file, message, line, column };
}

/**
 * En mode strict, les avertissements deviennent des erreurs.
 * @param {Anomaly[]} anomalies
 * @param {boolean} strict
 * @returns {Anomaly[]}
 */
function finalize(anomalies, strict) {
  if (!strict) {
    return anomalies;
  }

  return anomalies.map((item) =>
    item.severity === "warning" ? { ...item, severity: "error" } : item,
  );
}

// ----------------------------------------------------------------------------
// 6. Nom de fichier
// ----------------------------------------------------------------------------

/**
 * Analyse le nom d'un fichier PLA et en déduit le type et la période.
 * @param {string} fileName Nom du fichier, sans dossier.
 * @returns {{ok: true, type: "home"|"worker", firstWeek: number, lastWeek: number, slug: string}|{ok: false}}
 */
function parseFileName(fileName) {
  const match = FILE_NAME_RE.exec(fileName);
  if (!match) {
    return { ok: false };
  }

  const firstWeek = Number(match[1]);
  const lastWeek = match[2] === undefined ? firstWeek : Number(match[2]);
  const validWeeks =
    firstWeek >= MIN_WEEK &&
    firstWeek <= MAX_WEEK &&
    lastWeek >= MIN_WEEK &&
    lastWeek <= MAX_WEEK &&
    firstWeek <= lastWeek;

  if (!validWeeks) {
    return { ok: false };
  }

  return {
    ok: true,
    type: match[3].toLowerCase() === "dom" ? "home" : "worker",
    firstWeek,
    lastWeek,
    slug: match[4],
  };
}

// ----------------------------------------------------------------------------
// 7. Adresses
// ----------------------------------------------------------------------------

/**
 * Vérifie qu'une adresse respecte le format "numéro, voie, code-postal ville".
 * @param {string} value
 * @returns {boolean}
 */
function isAddress(value) {
  const parts = value.split(",");
  if (parts.length !== 3) {
    return false;
  }

  const [numero, voie, postalVille] = parts.map((part) => part.trim());
  const validNumero = ADDRESS_NUMBER_RE.test(numero);
  const validVoie = STREET_RE.test(voie);
  const validPostalVille = POSTAL_CITY_RE.test(postalVille);

  return validNumero && validVoie && validPostalVille;
}

// ----------------------------------------------------------------------------
// 8. En-têtes
// ----------------------------------------------------------------------------

/**
 * Analyse l'en-tête d'un planning de domicile.
 * @param {string} value
 * @returns {{raw: string, normalized: string, civility: string, name: string, address: string}|null}
 */
function parseHomeHeader(value) {
  const match = HOME_HEADER_RE.exec(value);
  if (!match) {
    return null;
  }

  const address = match[3].trim();
  if (!isAddress(address)) {
    return null;
  }

  return {
    raw: `${match[1]} ${match[2]}`,
    normalized: normalizeName(`${match[1]} ${match[2]}`),
    civility: match[1],
    name: match[2],
    address,
  };
}

/**
 * Analyse l'en-tête d'un planning d'intervenant.
 * @param {string} value
 * @returns {{raw: string, normalized: string, name: string, role: string}|null}
 */
function parseWorkerHeader(value) {
  const match = WORKER_HEADER_RE.exec(value);
  if (!match) {
    return null;
  }

  return {
    raw: match[1],
    normalized: normalizeName(match[1]),
    name: match[1],
    role: match[2],
  };
}

/**
 * Analyse l'en-tête selon le type de planning.
 * @param {"home"|"worker"|null} type
 * @param {string[]} lines
 * @param {(severity: "error"|"warning", message: string, line?: number, column?: number) => void} add
 * @returns {Object|null}
 */
function parseHeader(type, lines, add) {
  if (type === "home") {
    const person = parseHomeHeader(lines[0] ?? "");
    if (!person) {
      add("error", "invalid home planning header", 1);
    }
    return person;
  }

  if (type === "worker") {
    const person = parseWorkerHeader(lines[0] ?? "");
    if (!person) {
      add("error", "invalid worker planning header", 1);
    }
    return person;
  }

  return null;
}

// ----------------------------------------------------------------------------
// 9. Cellules
// ----------------------------------------------------------------------------

/**
 * Vérifie une cellule de planning de domicile : "vide" ou "Type (Intervenant)".
 * @param {string} cell
 * @returns {boolean}
 */
function isValidHomeCell(cell) {
  if (cell === "vide") {
    return true;
  }
  return HOME_CELL_RE.test(cell);
}

/**
 * Vérifie une cellule de planning d'intervenant :
 * "vide", "Indisponible (...)" ou "Bénéficiaire (Adresse)".
 * @param {string} cell
 * @returns {boolean}
 */
function isValidWorkerCell(cell) {
  if (cell === "vide") {
    return true;
  }
  if (UNAVAILABLE_CELL_RE.test(cell)) {
    return true;
  }

  const match = WORKER_CELL_RE.exec(cell);
  return Boolean(match && isAddress(match[2].trim()));
}

/**
 * Découpe une ligne de créneaux en 7 cellules.
 * Le texte après le 7e séparateur est conservé dans "extra" pour être signalé.
 * @param {string} line
 * @returns {{ok: boolean, cells: string[], extra: string}}
 */
function splitSlotLine(line) {
  const parts = line.split(";");
  const separators = parts.length - 1;

  if (separators < DAY_COUNT) {
    return { ok: false, cells: [], extra: "" };
  }

  return {
    ok: true,
    cells: parts.slice(0, DAY_COUNT),
    extra: parts.slice(DAY_COUNT).join(";"),
  };
}

// ----------------------------------------------------------------------------
// 10. Lignes de créneaux
// ----------------------------------------------------------------------------

/**
 * Analyse les 48 lignes de créneaux et vérifie chaque cellule.
 * @param {string[]} lines
 * @param {"home"|"worker"|null} type
 * @param {(severity: "error"|"warning", message: string, line?: number, column?: number) => void} add
 * @returns {string[][]}
 */
function parseSlots(lines, type, add) {
  const slots = [];

  for (let index = 0; index < SLOT_COUNT; index += 1) {
    const lineNumber = FIRST_SLOT_LINE + index;
    const line = lines[lineNumber - 1];

    if (line === undefined) {
      add("error", "missing slot line", lineNumber);
      slots.push(new Array(DAY_COUNT).fill(""));
      continue;
    }

    const parsed = splitSlotLine(line);
    if (!parsed.ok) {
      add("error", `expected ${DAY_COUNT} cells terminated by ";"`, lineNumber);
      slots.push(new Array(DAY_COUNT).fill(""));
      continue;
    }

    if (parsed.extra !== "") {
      add("warning", `text after the 7th separator ignored: "${parsed.extra}"`, lineNumber);
    }

    for (let day = 0; day < DAY_COUNT; day += 1) {
      const cell = parsed.cells[day];
      if (type === "home" && !isValidHomeCell(cell)) {
        add("error", `invalid home cell "${cell}"`, lineNumber, day + 1);
      } else if (type === "worker" && !isValidWorkerCell(cell)) {
        add("error", `invalid worker cell "${cell}"`, lineNumber, day + 1);
      }
    }

    slots.push(parsed.cells);
  }

  return slots;
}

// ----------------------------------------------------------------------------
// 11. Analyse d'un fichier
// ----------------------------------------------------------------------------

/**
 * Lit et analyse un fichier PLA.
 * Ne lève jamais d'exception : les problèmes sont renvoyés dans "anomalies".
 * @param {string} filePath
 * @param {{strict?: boolean}} [options]
 * @returns {ParseResult}
 */
function parsePlaFile(filePath, options = {}) {
  const strict = Boolean(options.strict);
  const fileName = path.basename(filePath);
  const anomalies = [];
  const add = (severity, message, line, column) => {
    anomalies.push(makeAnomaly(severity, filePath, message, line, column));
  };

  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    add("error", `cannot read file: ${error.message}`);
    return { filePath, planning: null, anomalies };
  }

  const nameInfo = parseFileName(fileName);
  if (!nameInfo.ok) {
    add("error", `invalid PLA file name "${fileName}"`);
  }

  // Le BOM UTF-8 est toléré : on le retire et on signale un avertissement.
  if (content.charCodeAt(0) === 0xfeff) {
    content = content.slice(1);
    add("warning", "UTF-8 BOM ignored");
  }

  // Le format impose des fins de ligne CRLF ; un LF seul est une erreur.
  if (LONE_LF_RE.test(content)) {
    add("error", "invalid line ending: CRLF expected");
  }

  const lines = content.split("\r\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  if (lines.length !== LINE_COUNT) {
    const line = lines.length < LINE_COUNT ? lines.length + 1 : LINE_COUNT + 1;
    add("error", `expected ${LINE_COUNT} lines, got ${lines.length}`, line);
  }

  const type = nameInfo.ok ? nameInfo.type : null;
  const person = parseHeader(type, lines, add);

  // Le ";" final de la ligne des jours est facultatif (annexe A du CDC).
  let daysLine = lines[1] ?? "";
  if (daysLine.endsWith(";")) {
    daysLine = daysLine.slice(0, -1);
  }
  if (daysLine !== DAYS_LINE) {
    add("error", "invalid days line", DAYS_LINE_NUMBER);
  }

  const slots = parseSlots(lines, type, add);

  const planning = {
    type,
    source: { path: filePath, fileName },
    period: nameInfo.ok ? { firstWeek: nameInfo.firstWeek, lastWeek: nameInfo.lastWeek } : null,
    person,
    slots,
  };

  return { filePath, planning, anomalies: finalize(anomalies, strict) };
}

// ----------------------------------------------------------------------------
// 12. Collecte des fichiers
// ----------------------------------------------------------------------------

/**
 * Collecte récursivement les fichiers .pla des chemins donnés.
 * @param {string[]} inputPaths Fichiers ou dossiers.
 * @returns {{files: string[], anomalies: Anomaly[]}}
 */
function collectPlaFiles(inputPaths) {
  const files = [];
  const anomalies = [];
  const seen = new Set();

  function addFile(filePath) {
    const resolved = path.resolve(filePath);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      files.push(resolved);
    }
  }

  function walk(dirPath) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (error) {
      anomalies.push(makeAnomaly("error", dirPath, `cannot read directory: ${error.message}`));
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && /\.pla$/i.test(entry.name)) {
        addFile(fullPath);
      }
    }
  }

  for (const inputPath of inputPaths) {
    let stat;
    try {
      stat = fs.statSync(inputPath);
    } catch (error) {
      anomalies.push(makeAnomaly("error", inputPath, `cannot access path: ${error.message}`));
      continue;
    }

    if (stat.isDirectory()) {
      walk(inputPath);
    } else if (stat.isFile()) {
      if (/\.pla$/i.test(inputPath)) {
        addFile(inputPath);
      } else {
        anomalies.push(makeAnomaly("error", inputPath, "not a .pla file"));
      }
    }
  }

  // Tri final pour une sortie déterministe (même ordre à chaque exécution).
  files.sort((a, b) => a.localeCompare(b));
  return { files, anomalies };
}

// ----------------------------------------------------------------------------
// 13. Chevauchement de périodes
// ----------------------------------------------------------------------------

/**
 * Indique si deux périodes de semaines se recouvrent.
 * @param {{firstWeek: number, lastWeek: number}} a
 * @param {{firstWeek: number, lastWeek: number}} b
 * @returns {boolean}
 */
function periodsOverlap(a, b) {
  return a.firstWeek <= b.lastWeek && b.firstWeek <= a.lastWeek;
}

/**
 * Formate une période pour les messages (ex. "S1_19").
 * @param {{firstWeek: number, lastWeek: number}} period
 * @returns {string}
 */
function formatPeriod(period) {
  return period.firstWeek === period.lastWeek
    ? `S${period.firstWeek}`
    : `S${period.firstWeek}_${period.lastWeek}`;
}

/**
 * Détecte les fichiers d'une même personne dont les périodes se recouvrent.
 * @param {ParseResult[]} results
 * @returns {Anomaly[]}
 */
function findOverlaps(results) {
  const groups = new Map();
  const anomalies = [];

  for (const result of results) {
    const planning = result.planning;
    if (!planning || !planning.person || !planning.period) {
      continue;
    }

    const key = `${planning.type}|${planning.person.normalized}`;
    const previous = groups.get(key) ?? [];
    for (const other of previous) {
      if (!periodsOverlap(planning.period, other.planning.period)) {
        continue;
      }

      const message =
        `overlapping periods for ${planning.person.raw}: ` +
        `${formatPeriod(other.planning.period)} (${other.planning.source.path}) ` +
        `and ${formatPeriod(planning.period)}`;
      anomalies.push(makeAnomaly("error", planning.source.path, message));
    }

    previous.push(result);
    groups.set(key, previous);
  }

  return anomalies;
}

// ----------------------------------------------------------------------------
// 14. API publique
// ----------------------------------------------------------------------------

/**
 * Valide un ensemble de fichiers et de dossiers, puis renvoie un bilan.
 * @param {string[]} inputPaths
 * @param {{strict?: boolean}} [options]
 * @returns {ValidationReport}
 */
function validatePaths(inputPaths, options = {}) {
  const strict = Boolean(options.strict);
  const collected = collectPlaFiles(inputPaths);
  const results = collected.files.map((filePath) => parsePlaFile(filePath, { strict }));

  // Les chevauchements dépendent de plusieurs fichiers : on les ajoute après
  // l'analyse individuelle, sur le fichier rencontré en dernier.
  const overlapAnomalies = findOverlaps(results);
  for (const item of overlapAnomalies) {
    const result = results.find((candidate) => candidate.filePath === item.file);
    if (result) {
      result.anomalies.push(item);
    }
  }

  const anomalies = [...collected.anomalies];
  const files = results.map((result) => {
    const errors = result.anomalies.filter((item) => item.severity === "error").length;
    const warnings = result.anomalies.filter((item) => item.severity === "warning").length;
    anomalies.push(...result.anomalies);
    return {
      path: result.filePath,
      planning: result.planning,
      errors,
      warnings,
    };
  });

  return {
    files,
    anomalies,
    ok: files.filter((file) => file.errors === 0 && file.warnings === 0).length,
    withWarnings: files.filter((file) => file.errors === 0 && file.warnings > 0).length,
    withErrors: files.filter((file) => file.errors > 0).length,
    errorCount: anomalies.filter((item) => item.severity === "error").length,
  };
}

module.exports = {
  parseFileName,
  normalizeName,
  collectPlaFiles,
  parsePlaFile,
  validatePaths,
};
