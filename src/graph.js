"use strict";

// ============================================================================
// Cœur métier des fonctionnalités EF4 et EF5 : génération de graphiques SVG
// (Vega-Lite) à partir de plannings PLA validés.
//
// Ce module ne modifie jamais les fichiers source et reste indépendant de la
// CLI pour pouvoir être réutilisé par d'autres interfaces.
//
// Convention du projet :
//   - commentaires en français ;
//   - messages d'anomalie en anglais (ENF5).
// ============================================================================

const fs = require("node:fs");
const path = require("node:path");
const { normalizeName, validatePaths } = require("./pla");
const { groupInterventions } = require("./ical");

// ----------------------------------------------------------------------------
// 1. Constantes des graphiques, des plannings et des semaines
// ----------------------------------------------------------------------------

const DAY_COUNT = 7;
const SLOT_COUNT = 48;
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const DEFAULT_FROM_WEEK = 1;
const DEFAULT_TO_WEEK = 52;
const MAX_WEEK = 53;
const UNAVAILABLE_RE = /^indisponible\b/i;
const PLA_NAME_RE = /^S(\d{1,2})(?:_(\d{1,2}))?_(Dom|Int)_(.+)\.pla$/i;
const HEADER_RE = /^###\s*(.+?)\s*--\s*(.+)$/;

// ----------------------------------------------------------------------------
// 2. Rendu Vega-Lite vers SVG
// ----------------------------------------------------------------------------

let vegaModulesPromise = null;

/**
 * Charge dynamiquement Vega et Vega-Lite en ESM.
 * @returns {Promise<{vega: Object, vegaLite: Object}>}
 */
async function loadVegaModules() {
  if (!vegaModulesPromise) {
    vegaModulesPromise = Promise.all([import("vega"), import("vega-lite")]).then(
      ([vegaMod, vegaLiteMod]) => ({
        vega: vegaMod.default ?? vegaMod,
        vegaLite: vegaLiteMod.default ?? vegaLiteMod,
      }),
    );
  }
  return vegaModulesPromise;
}

/**
 * Compile une spécification Vega-Lite et produit une chaîne SVG.
 * @param {Object} vlSpec
 * @returns {Promise<string>}
 */
async function renderSvg(vlSpec) {
  const { vega, vegaLite } = await loadVegaModules();
  const compiled = vegaLite.compile(vlSpec).spec;
  const runtime = vega.parse(compiled);
  const view = new vega.View(runtime, { renderer: "none" });
  const svg = await view.toSVG();
  view.finalize();
  return svg;
}

// ----------------------------------------------------------------------------
// 3. Lecture de secours et résolution des plannings (EF4 et EF5)
// ----------------------------------------------------------------------------

/**
 * Découpe un texte PLA en lignes non vides finales en tolérant LF et CRLF,
 * tout en retirant un éventuel BOM UTF-8.
 * @param {string} filePath
 * @returns {string[]|null}
 */
function readPlaLines(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  if (raw.charCodeAt(0) === 0xfeff) {
    raw = raw.slice(1);
  }

  const parts = raw.split(/\r?\n/);
  return parts.filter((line, idx) => !(idx === parts.length - 1 && line === ""));
}

/**
 * Lit les 48 lignes de créneaux (7 jours) d'un fichier PLA.
 * @param {string} filePath
 * @returns {string[][]|null}
 */
function readSlotsFallback(filePath) {
  const lines = readPlaLines(filePath);
  if (!lines || lines.length < 1 + SLOT_COUNT) {
    return null;
  }

  const slots = [];
  for (let i = 0; i < SLOT_COUNT; i += 1) {
    const cells = (lines[2 + i] ?? "").split(";");
    const row = [];
    for (let d = 0; d < DAY_COUNT; d += 1) {
      row.push((cells[d] ?? "vide").trim());
    }
    slots.push(row);
  }
  return slots;
}

/**
 * Analyse un fichier PLA directement sur le disque en secours lorsque pla.js
 * a rejeté le nom de fichier, les fins de ligne ou une cellule.
 * @param {string} filePath
 * @returns {{type: "home"|"worker"|null, period: {firstWeek: number, lastWeek: number}|null, person: {raw: string, normalized: string}|null, slots: string[][]|null}}
 */
function readPlaFallback(filePath) {
  const lines = readPlaLines(filePath);
  if (!lines) {
    return { type: null, period: null, person: null, slots: null };
  }

  const base = path.basename(filePath);
  const nameMatch = PLA_NAME_RE.exec(base);
  let type = null;
  let period = null;
  if (nameMatch) {
    type = nameMatch[3].toLowerCase() === "dom" ? "home" : "worker";
    const firstWeek = Number(nameMatch[1]);
    const lastWeek = nameMatch[2] ? Number(nameMatch[2]) : firstWeek;
    if (
      Number.isInteger(firstWeek) &&
      Number.isInteger(lastWeek) &&
      firstWeek >= 1 &&
      lastWeek <= MAX_WEEK &&
      firstWeek <= lastWeek
    ) {
      period = { firstWeek, lastWeek };
    }
  }

  let person = null;
  const headerMatch = HEADER_RE.exec((lines[0] ?? "").trim());
  if (headerMatch) {
    const rawName = headerMatch[1].trim();
    person = { raw: rawName, normalized: normalizeName(rawName) };
  }

  const slots = readSlotsFallback(filePath);
  return { type, period, person, slots };
}

/**
 * Retourne une grille 48 x 7 exploitable en fusionnant planning.slots et
 * la lecture de secours afin de ne perdre aucune cellule renseignée.
 * @param {string} filePath
 * @param {Object} planning
 * @returns {string[][]}
 */
function resolveSlots(filePath, planning) {
  const fallback = readSlotsFallback(filePath);
  return Array.from({ length: SLOT_COUNT }, (_, s) => {
    const row = Array.isArray(planning?.slots?.[s]) ? planning.slots[s] : [];
    return Array.from({ length: DAY_COUNT }, (_, d) => {
      const pCell = String(row[d] ?? "").trim();
      const fCell = String(fallback?.[s]?.[d] ?? "").trim();
      if (pCell && pCell.toLowerCase() !== "vide") {
        return pCell;
      }
      if (fCell && fCell.toLowerCase() !== "vide") {
        return fCell;
      }
      return pCell || fCell || "vide";
    });
  });
}

/**
 * Retourne les métadonnées et la grille 48 x 7 d'un fichier PLA.
 * @param {string} filePath
 * @param {Object} planning
 * @returns {{type: "home"|"worker"|null, period: {firstWeek: number, lastWeek: number}|null, person: {raw: string, normalized: string}|null, slots: string[][]}}
 */
function resolvePlanning(filePath, planning) {
  const fb = readPlaFallback(filePath);
  return {
    type: planning?.type ?? fb.type,
    period: planning?.period ?? fb.period,
    person: planning?.person ?? fb.person,
    slots: resolveSlots(filePath, planning),
  };
}

/**
 * Compte les interventions d'une grille 48 x 7 (créneaux consécutifs
 * identiques fusionnés par jour), hors indisponibilités.
 * @param {string[][]} slots
 * @returns {number}
 */
function countMergedInterventions(slots) {
  if (!Array.isArray(slots) || slots.length === 0) {
    return 0;
  }
  return groupInterventions(slots).filter((item) => !UNAVAILABLE_RE.test(item.label)).length;
}

/**
 * Extrait le nom normalisé de l'intervenant depuis une cellule domicile,
 * ex. "Infirmière (C. Gross)" -> "c gross" ou "Repas(Sodoxa)" -> "sodoxa".
 * @param {string} cell
 * @returns {string|null}
 */
function extractWorkerFromHomeCell(cell) {
  const trimmed = String(cell ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === "vide") {
    return null;
  }
  const match = /\(([^()]+)\)/.exec(trimmed);
  if (!match) {
    return null;
  }
  const worker = normalizeName(match[1]);
  return worker.length > 0 ? worker : null;
}

/**
 * Compte les intervenants distincts par jour (lundi -> dimanche) pour un
 * planning de domicile.
 * @param {string[][]} slots
 * @returns {{day: string, count: number}[]}
 */
function countDistinctWorkersByDay(slots) {
  return DAYS.map((day, dayIndex) => {
    const distinct = new Set();
    for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      const cell = slots?.[slot]?.[dayIndex] ?? "";
      const worker = extractWorkerFromHomeCell(cell);
      if (worker) {
        distinct.add(worker);
      }
    }
    return { day, count: distinct.size };
  });
}

// ----------------------------------------------------------------------------
// 4. Agrégation des données par semaine (EF4) et par jour (EF5)
// ----------------------------------------------------------------------------

/**
 * Calcule le nombre d'interventions par semaine (EF4) à partir des plannings
 * lus par validatePaths(). Les semaines non couvertes ne sont pas mises à 0.
 * @param {string[]} inputPaths
 * @param {{targetType: "client"|"worker"|"all", targetName?: string, fromWeek?: number, toWeek?: number, strict?: boolean}} options
 */
function computeWeeklyInterventions(inputPaths, options) {
  const fromWeek = options.fromWeek ?? DEFAULT_FROM_WEEK;
  const toWeek = options.toWeek ?? DEFAULT_TO_WEEK;
  const report = validatePaths(inputPaths, { strict: options.strict });
  const anomalies = [...report.anomalies];

  if (report.files.length === 0 && anomalies.some((a) => a.severity === "error")) {
    return {
      ok: false,
      error: "cannot read input path",
      anomalies,
      byWeek: {},
      total: 0,
      missingWeeks: [],
      matchedWorkers: [],
    };
  }

  const normalizedTarget = options.targetName ? normalizeName(options.targetName) : "";
  const byWeek = {};
  const matchedWorkers = new Set();
  let matchedPlannings = 0;

  for (const item of report.files) {
    const resolved = resolvePlanning(item.path, item.planning);
    if (!resolved.type || !resolved.period) {
      continue;
    }

    const personNorm = resolved.person?.normalized ?? "";
    const matches =
      (options.targetType === "client" && resolved.type === "home" && personNorm === normalizedTarget) ||
      (options.targetType === "worker" && resolved.type === "worker" && personNorm === normalizedTarget) ||
      (options.targetType === "all" && resolved.type === "worker");

    if (!matches) {
      continue;
    }

    matchedPlannings += 1;
    if (resolved.type === "worker" && resolved.person?.raw) {
      matchedWorkers.add(resolved.person.raw);
    }

    const weeklyCount = countMergedInterventions(resolved.slots);
    const start = Math.max(resolved.period.firstWeek, fromWeek);
    const end = Math.min(resolved.period.lastWeek, toWeek);

    for (let week = start; week <= end; week += 1) {
      byWeek[week] = (byWeek[week] ?? 0) + weeklyCount;
    }
  }

  const coveredWeeks = Object.keys(byWeek).map(Number);
  if (matchedPlannings === 0 || coveredWeeks.length === 0) {
    return {
      ok: false,
      error: "no validated PLA planning covers the target in the requested range",
      anomalies,
      byWeek: {},
      total: 0,
      missingWeeks: [],
      matchedWorkers: Array.from(matchedWorkers),
    };
  }

  const missingWeeks = [];
  for (let week = fromWeek; week <= toWeek; week += 1) {
    if (byWeek[week] === undefined) {
      missingWeeks.push(week);
    }
  }

  const total = coveredWeeks.reduce((sum, week) => sum + byWeek[week], 0);
  return {
    ok: true,
    anomalies,
    byWeek,
    total,
    missingWeeks,
    matchedWorkers: Array.from(matchedWorkers),
  };
}

/**
 * Calcule le nombre d'intervenants distincts par jour (EF5) pour un domicile
 * et une semaine donnée. Si plusieurs fichiers couvrent ce client et cette
 * semaine, leurs cellules non vides sont fusionnées pour chaque créneau/jour.
 * @param {string[]} inputPaths
 * @param {{client: string, week: number, strict?: boolean}} options
 */
function computeDailyWorkers(inputPaths, options) {
  const report = validatePaths(inputPaths, { strict: options.strict });
  const anomalies = [...report.anomalies];

  if (report.files.length === 0 && anomalies.some((a) => a.severity === "error")) {
    return { ok: false, kind: "io", error: "cannot read input path", anomalies, stats: [] };
  }

  const normalizedClient = normalizeName(options.client);
  let clientExists = false;
  const matchingResolved = [];

  for (const item of report.files) {
    const resolved = resolvePlanning(item.path, item.planning);
    if (resolved.type !== "home" || !resolved.period) {
      continue;
    }
    if (resolved.person?.normalized === normalizedClient) {
      clientExists = true;
      if (options.week >= resolved.period.firstWeek && options.week <= resolved.period.lastWeek) {
        matchingResolved.push(resolved);
      }
    }
  }

  if (!clientExists) {
    return { ok: false, kind: "client", error: "unknown client", anomalies, stats: [] };
  }
  if (matchingResolved.length === 0) {
    return { ok: false, kind: "week", error: "week not covered for this client", anomalies, stats: [] };
  }

  const mergedSlots = Array.from({ length: SLOT_COUNT }, () => new Array(DAY_COUNT).fill("vide"));
  for (const resolved of matchingResolved) {
    for (let s = 0; s < SLOT_COUNT; s += 1) {
      for (let d = 0; d < DAY_COUNT; d += 1) {
        const cell = String(resolved.slots?.[s]?.[d] ?? "").trim();
        if (cell && cell.toLowerCase() !== "vide") {
          mergedSlots[s][d] = cell;
        }
      }
    }
  }

  return {
    ok: true,
    anomalies,
    stats: countDistinctWorkersByDay(mergedSlots),
  };
}

// ----------------------------------------------------------------------------
// 5. Construction des graphiques SVG
// ----------------------------------------------------------------------------

/**
 * Génère le SVG Vega-Lite pour EF4 (interventions par semaine).
 * Quand includeReport est vrai ("OUI"), encapsule le graphique dans un bloc
 * dédié au rapport d'activité avec récapitulatif et légende.
 * @param {{title: string, byWeek: Object<number, number>, fromWeek: number, toWeek: number, total?: number, includeReport?: boolean}} params
 * @returns {Promise<string>}
 */
async function buildWeeklyChartSvg({ title, byWeek, fromWeek, toWeek, total = 0, includeReport = false }) {
  const values = [];
  for (let week = fromWeek; week <= toWeek; week += 1) {
    if (typeof byWeek[week] === "number") {
      values.push({
        semaine: `S${week}`,
        ordre: week,
        interventions: byWeek[week],
      });
    }
  }

  const vlSpec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    width: 820,
    height: 380,
    background: "#ffffff",
    title: { text: title, fontSize: 16, anchor: "middle" },
    data: { values },
    mark: { type: "bar", color: "#2563eb" },
    encoding: {
      x: {
        field: "semaine",
        type: "ordinal",
        sort: { field: "ordre", order: "ascending" },
        title: "Semaine",
      },
      y: {
        field: "interventions",
        type: "quantitative",
        title: "Nombre d'interventions",
      },
    },
  };

  const svg = await renderSvg(vlSpec);
  if (!includeReport) {
    return svg;
  }

  return [
    '<section class="rapport-activite" data-integration="OUI">',
    `  <h2>${title}</h2>`,
    `  <p>Période : S${fromWeek} à S${toWeek} — Total des interventions : ${total}</p>`,
    `  <figure>\n    ${svg}\n    <figcaption>Rapport d'activité — ${title}</figcaption>\n  </figure>`,
    "</section>",
  ].join("\n");
}

/**
 * Génère le SVG Vega-Lite pour EF5 (intervenants distincts par jour, 7 barres).
 * @param {{title: string, stats: {day: string, count: number}[]}} params
 * @returns {Promise<string>}
 */
async function buildDailyChartSvg({ title, stats }) {
  const vlSpec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    width: 720,
    height: 380,
    background: "#ffffff",
    title: { text: title, fontSize: 16, anchor: "middle" },
    data: { values: stats },
    mark: { type: "bar", color: "#0d9488" },
    encoding: {
      x: {
        field: "day",
        type: "ordinal",
        sort: DAYS,
        title: "Jour de la semaine",
      },
      y: {
        field: "count",
        type: "quantitative",
        axis: { tickMinStep: 1, format: "d" },
        title: "Nombre d'intervenants",
      },
    },
  };

  return renderSvg(vlSpec);
}

// ----------------------------------------------------------------------------
// 6. Écriture sécurisée du fichier SVG
// ----------------------------------------------------------------------------

/**
 * Vérifie la sortie SVG et écrit le fichier sur le disque.
 * @param {string} outPath
 * @param {string} content
 * @param {{force?: boolean}} [options]
 * @returns {{ok: boolean, error?: string, usageError?: boolean}}
 */
function writeSvgFile(outPath, content, options = {}) {
  if (path.extname(outPath).toLowerCase() !== ".svg") {
    return { ok: false, usageError: true, error: "unsupported output extension: expected .svg" };
  }

  const resolved = path.resolve(outPath);
  const dir = path.dirname(resolved);
  if (!fs.existsSync(dir)) {
    return { ok: false, error: `cannot write file: directory not found (${dir})` };
  }

  try {
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (error) {
    return { ok: false, error: `cannot write file: ${error.message}` };
  }

  const force = Boolean(options.force);
  if (fs.existsSync(resolved) && !force) {
    return { ok: false, error: `file already exists: ${resolved} (use --force to overwrite)` };
  }

  try {
    fs.writeFileSync(resolved, content, "utf8");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `cannot write file: ${error.message}` };
  }
}

// ----------------------------------------------------------------------------
// 7. API publique
// ----------------------------------------------------------------------------

module.exports = {
  DEFAULT_FROM_WEEK,
  DEFAULT_TO_WEEK,
  MAX_WEEK,
  readSlotsFallback,
  readPlaFallback,
  resolveSlots,
  resolvePlanning,
  countMergedInterventions,
  extractWorkerFromHomeCell,
  countDistinctWorkersByDay,
  computeWeeklyInterventions,
  computeDailyWorkers,
  buildWeeklyChartSvg,
  buildDailyChartSvg,
  writeSvgFile,
};