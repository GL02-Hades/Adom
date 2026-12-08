"use strict";

// Cœur métier EF3 : comparaison croisée des plannings PLA, sans affichage ni écriture.
const { normalizeName, validatePaths } = require("./pla");
const { collecterPlanningsValides, findPerson, JOURS } = require("./consult");

const MIN_WEEK = 1;
const MAX_WEEK = 53;
const SLOT_COUNT = 48;

/** Convertit une cellule PLA vide ou « vide » en chaîne vide. 
 * @param {unknown} value @returns {string} 
 * */
function cellText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return !text || normalizeName(text) === "vide" ? "" : text;
}

/** Extrait les éléments séparés par la dernière paire de parenthèses d'une cellule. 
 * @param {string} value 
 * @returns {{label:string, detail:string}|null} 
 * */
function parseCell(value) {
  const text = cellText(value);
  const match = /^(.*?)\s*\((.*)\)$/.exec(text);
  return match ? { label: match[1].trim(), detail: match[2].trim() } : null;
}

/** Renvoie les fichiers invalides du rapport en conservant l'information d'anomalies. 
 * @param {object} report 
 * @param {Set<string>} [pathsRetenus] 
 * @returns {Array<object>} 
 * */
function listInvalidFiles(report, pathsRetenus = new Set()) {
  return (report.files || []).filter((file) => file.errors > 0 && !pathsRetenus.has(file.path))
    .map((file) => ({
      path: file.path,
      errors: file.errors,
      warnings: file.warnings,
      anomalies: (report.anomalies || []).filter((item) => item.file === file.path),
    }));
}

/** Rend une heure en format français HHhMM à partir d'un index de créneau. 
 * @param {number} index 
 * @returns {string} */
function formatTime(index) {
  const minutes = index * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}h${String(minutes % 60).padStart(2, "0")}`;
}

/** Construit la liste de semaines demandée ou renvoie une erreur codée. 
 * @param {object} options 
 * @returns {{ok:boolean,range?:object,code?:string,message?:string}} */
function getRange(options) {
  if (options.week !== undefined) {
    if (!Number.isInteger(options.week) || options.week < MIN_WEEK || options.week > MAX_WEEK) {
      return { ok: false, code: "INVALID_RANGE", message: "La semaine doit être un entier compris entre 1 et 53." };
    }
    return { ok: true, range: { from: options.week, to: options.week } };
  }
  const from = options.from === undefined ? 1 : options.from;
  const to = options.to === undefined ? 52 : options.to;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < MIN_WEEK || to > MAX_WEEK || from > to) {
    return { ok: false, code: "INVALID_RANGE", message: "La plage doit être composée de semaines entières comprises entre 1 et 53, avec from inférieur ou égal à to." };
  }
  return { ok: true, range: { from, to } };
}

/** Recherche le planning unique d'une personne et d'un type couvrant une semaine. 
 * @param {Array<object>} plannings 
 * @param {string} normalized 
 * @param {string} type 
 * @param {number} week 
 * @returns {object|null} 
 * */
function findAtWeek(plannings, normalized, type, week) {
  return plannings.find((p) => p.type === type && p.person?.normalized === normalized &&
    p.period && p.period.firstWeek <= week && week <= p.period.lastWeek) || null;
}

/** Lit la valeur brute d'une cellule (jour et créneau) d'un planning. 
 * @param {object|null} planning 
 * @param {number} day 
 * @param {number} slot 
 * @returns {string} 
 * */
function getCell(planning, day, slot) {
  return planning && Array.isArray(planning.slots) && Array.isArray(planning.slots[slot])
    ? cellText(planning.slots[slot][day]) : "";
}

/** Regroupe les conflits par semaine et par personne pour les futurs rendus. 
 * @param {Array<object>} conflicts 
 * @returns {{parSemaine:object,parPersonne:object}} 
 * */
function groupConflicts(conflicts) {
  const parSemaine = {};
  const parPersonne = {};
  for (const conflict of conflicts) {
    (parSemaine[conflict.week] ||= []).push(conflict);
    for (const personne of conflict.personnes || []) (parPersonne[personne] ||= []).push(conflict);
  }
  return { parSemaine, parPersonne };
}

/** Ajoute un conflit au plus une fois selon sa signature métier. 
 * @param {Array<object>} conflicts 
 * @param {Set<string>} seen 
 * @param {object} conflict 
 * @returns {void} 
 * */
function addConflict(conflicts, seen, conflict) {
  const signature = [conflict.type, conflict.week, conflict.jour, conflict.slotIndex,
    ...(conflict.personnes || []).map(normalizeName).sort()].join("|");
  if (seen.has(signature)) return;
  seen.add(signature);
  conflicts.push(conflict);
}

/** Construit un enregistrement commun de conflit de créneau. 
 * @param {string} type 
 * @param {number} week 
 * @param {number} day 
 * @param {number} slot 
 * @param {Array<string>} personnes 
 * @param {object} versionDomicile 
 * @param {object} versionIntervenant 
 * @param {string} message 
 * @returns {object} 
 * */
function makeSlotConflict(type, week, day, slot, personnes, versionDomicile, versionIntervenant, message) {
  return { type, gravite: "erreur", week, jour: JOURS[day], slotIndex: slot,
    debut: formatTime(slot), fin: formatTime(slot + 1), personnes,
    versionDomicile, versionIntervenant, message };
}

/** Détecte les conflits EF3 à partir de chemins PLA et filtres facultatifs. 
 * @param {{paths?:string|string[],dossier?:string|string[],from?:number,to?:number,week?:number,client?:string,worker?:string,strict?:boolean}} options 
 * @returns {object} Résultat métier ou erreur codée. 
 * */
function detectConflicts(options = {}) {
  const rangeResult = getRange(options);
  if (!rangeResult.ok) return { ok: false, code: rangeResult.code, message: rangeResult.message };
  const range = rangeResult.range;
  if (options.client !== undefined && options.worker !== undefined) {
    return { ok: false, code: "INVALID_FILTER", message: "Un seul filtre client ou worker peut être fourni." };
  }
  const paths = options.paths ?? options.dossier;
  const inputPaths = paths === undefined ? [] : (Array.isArray(paths) ? paths : [paths]);
  const report = validatePaths(inputPaths, { strict: Boolean(options.strict) });

  // validatePaths signale déjà les recouvrements de période d'une même personne.
  // Ces anomalies croisées sont les C4 recherchés par EF3, pas des erreurs de format.
  const overlapCounts = new Map();
  for (const anomaly of report.anomalies || []) {
    if (anomaly.severity === "error" && /^overlapping periods for /.test(anomaly.message)) {
      overlapCounts.set(anomaly.file, (overlapCounts.get(anomaly.file) || 0) + 1);
    }
  }
  const effectiveErrors = (file) => Math.max(0, file.errors - (overlapCounts.get(file.path) || 0));
  const validReport = { ...report, files: (report.files || []).map((file) =>
    effectiveErrors(file) === 0 ? { ...file, errors: 0 } : file) };
  const plannings = collecterPlanningsValides(validReport);
  const invalidFiles = (report.files || []).filter((file) => effectiveErrors(file) > 0).map((file) => ({
    path: file.path, errors: effectiveErrors(file), warnings: file.warnings,
    anomalies: (report.anomalies || []).filter((item) => item.file === file.path && !/^overlapping periods for /.test(item.message)),
  }));
  if (plannings.length === 0) {
    return { ok: false, code: "NO_VALID_FILE", message: "Aucun fichier PLA valide et exploitable n'a été trouvé.", details: { invalidFiles } };
  }

  const filter = options.client !== undefined
    ? { value: options.client, type: "home" }
    : options.worker !== undefined ? { value: options.worker, type: "worker" } : null;
  let filterNormalized = null;
  if (filter) {
    const found = findPerson(filter.value, filter.type, plannings);
    if (found.status !== "found") {
      return { ok: false, code: "UNKNOWN_PERSON", message: `Personne inconnue : ${filter.value}.`, details: { person: filter.value, type: filter.type } };
    }
    filterNormalized = found.person.normalized;
  }

  const conflicts = [];
  const nonVerifiables = [];
  const seen = new Set();
  const seenNonVerifiable = new Set();
  const selected = (home, worker) => !filterNormalized ||
    (filter.type === "home" ? home?.person?.normalized === filterNormalized : worker?.person?.normalized === filterNormalized);

  for (let week = range.from; week <= range.to; week += 1) {
    const weekPlannings = plannings.filter((p) => p.period && p.period.firstWeek <= week && week <= p.period.lastWeek);
    const homes = weekPlannings.filter((p) => p.type === "home");
    const workers = weekPlannings.filter((p) => p.type === "worker");
    const byWorker = new Map(workers.map((p) => [p.person.normalized, p]));
    const byHome = new Map(homes.map((p) => [p.person.normalized, p]));

    // C4 : fichiers multiples d'une même personne couvrant la même semaine.
    const grouped = new Map();
    for (const p of weekPlannings) {
      const key = `${p.type}|${p.person.normalized}`;
      grouped.set(key, [...(grouped.get(key) || []), p]);
    }
    for (const group of grouped.values()) {
      if (group.length < 2) continue;
      const p = group[0];
      if (filterNormalized && p.person.normalized !== filterNormalized) continue;
      addConflict(conflicts, seen, {
        type: "C4", gravite: "erreur", week, jour: null, slotIndex: null, debut: null, fin: null,
        personnes: [p.person.raw], fichiers: group.map((item) => item.source.path),
        versionDomicile: p.type === "home" ? { fichiers: group.map((item) => item.source.fileName) } : null,
        versionIntervenant: p.type === "worker" ? { fichiers: group.map((item) => item.source.fileName) } : null,
        message: `Plusieurs fichiers de ${p.person.raw} couvrent la semaine ${week}.`,
      });
    }

    // C3 : le même intervenant figure dans deux domiciles distincts au même créneau.
    for (let day = 0; day < JOURS.length; day += 1) for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      const appearances = new Map();
      for (const home of homes) {
        const parsed = parseCell(getCell(home, day, slot));
        if (!parsed) continue;
        const who = normalizeName(parsed.detail);
        const list = appearances.get(who) || [];
        list.push({ home, role: parsed.label });
        appearances.set(who, list);
      }
      for (const [workerId, items] of appearances) {
        if (items.length < 2) continue;
        const worker = byWorker.get(workerId) || null;
        // Sans planning intervenant chargé, l'identité est non vérifiable : ne pas créer de C3.
        if (!worker) continue;
        if (!selected(items[0].home, worker) && !items.some((item) => selected(item.home, worker))) continue;
        const names = [worker?.person.raw || items[0].home.slots && parseCell(getCell(items[0].home, day, slot))?.detail,
          ...items.map((item) => item.home.person.raw)];
        addConflict(conflicts, seen, makeSlotConflict("C3", week, day, slot, names,
          { domiciles: items.map((item) => ({ client: item.home.person.raw, address: item.home.person.address, intervenant: item.role })) },
          worker ? { intervenant: worker.person.raw, valeur: getCell(worker, day, slot) } : null,
          `Le même intervenant est planifié dans plusieurs domiciles au même créneau : ${items.map((item) => item.home.person.raw).join(", ")}.`));
      }
    }

    // C1 le planning du domicile affecte un intervenant alors que son planning est vide ou avec un autre domicile.
    for (const home of homes) for (let day = 0; day < JOURS.length; day += 1) for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      const homeText = getCell(home, day, slot);
      const homeCell = parseCell(homeText);
      if (homeCell) {
        const workerId = normalizeName(homeCell.detail);
        const worker = byWorker.get(workerId) || null;
        if (!worker) {
          if (selected(home, null)) {
            const key = [week, day, slot, workerId, home.person.normalized].join("|");
            if (!seenNonVerifiable.has(key)) {
              seenNonVerifiable.add(key);
              nonVerifiables.push({ week, jour: JOURS[day], slotIndex: slot, debut: formatTime(slot), fin: formatTime(slot + 1),
                personne: homeCell.detail, role: homeCell.label, domicile: home.person.raw, adresse: home.person.address,
                source: "domicile", message: `Intervenant ${homeCell.detail} désigné mais aucun planning valide n'est chargé.` });
            }
          }
        } else if (selected(home, worker)) {
          const workerCellText = getCell(worker, day, slot);
          const workerCell = parseCell(workerCellText);
          const workerHome = workerCell ? byHome.get(normalizeName(workerCell.label)) : null;
          const agrees = workerCell && normalizeName(workerCell.label) === home.person.normalized;
          if (!agrees) {
            addConflict(conflicts, seen, makeSlotConflict("C1", week, day, slot,
              [home.person.raw, worker.person.raw],
              { domicile: home.person.raw, adresse: home.person.address, intervenantAttendu: worker.person.raw, role: homeCell.label, valeur: homeText },
              { intervenant: worker.person.raw, domicileAttendu: workerCell?.label || null, adresseAttendue: workerCell?.detail || null, domicileObserve: workerHome?.person.raw || null, valeur: workerCellText || "vide" },
              `Le domicile ${home.person.raw} attend ${homeCell.label} (${worker.person.raw}) ; le planning de ${worker.person.raw} indique ${workerCellText || "vide"}.`));
          }
        }
      }

    }
    // C2 : parcours inverse de C1, signaler les crenaux present dans le planing d'un intervennant mais vide dasn le planning du domicile ou deja pris par un autre intervenant pour le domicile.
    for (const worker of workers) for (let day = 0; day < JOURS.length; day += 1) for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      const workerText = getCell(worker, day, slot);
      const workerCell = parseCell(workerText);
      if (!workerCell) continue;
      const home = byHome.get(normalizeName(workerCell.label));
      if (!home) {
        if (selected(null, worker)) {
          const key = [week, day, slot, worker.person.normalized, normalizeName(workerCell.label)].join("|");
          if (!seenNonVerifiable.has(key)) {
            seenNonVerifiable.add(key);
            nonVerifiables.push({ week, jour: JOURS[day], slotIndex: slot, debut: formatTime(slot), fin: formatTime(slot + 1),
              personne: workerCell.label, adresse: workerCell.detail, intervenant: worker.person.raw,
              source: "intervenant", message: `Domicile ${workerCell.label} indiqué mais aucun planning valide n'est chargé.` });
          }
        }
        continue;
      }
      if (!selected(home, worker)) continue;
      const homeText = getCell(home, day, slot);
      const homeCell = parseCell(homeText);
      const agrees = homeCell && normalizeName(homeCell.detail) === worker.person.normalized;
      if (!agrees) {
        addConflict(conflicts, seen, makeSlotConflict("C2", week, day, slot,
          [worker.person.raw, home.person.raw],
          { domicile: home.person.raw, adresse: home.person.address, intervenantObserve: homeCell?.detail || null, valeur: homeText || "vide" },
          { intervenant: worker.person.raw, domicileAttendu: home.person.raw, adresseAttendue: workerCell.detail, valeur: workerText },
          `Le planning de ${worker.person.raw} indique ${home.person.raw} ; le planning de ${home.person.raw} indique ${homeText || "vide"}.`));
      }
    }
  }

  conflicts.sort((a, b) => a.week - b.week || (a.slotIndex ?? -1) - (b.slotIndex ?? -1) || a.type.localeCompare(b.type));
  nonVerifiables.sort((a, b) => a.week - b.week || a.slotIndex - b.slotIndex);
  const parType = { C1: 0, C2: 0, C3: 0, C4: 0 };
  for (const item of conflicts) parType[item.type] += 1;
  const summary = { parType, nonVerifiables: nonVerifiables.length };
  return { ok: true, range, conflicts, nonVerifiables, invalidFiles, summary, groups: groupConflicts(conflicts) };
}

module.exports = { detectConflicts, groupConflicts, formatTime };
