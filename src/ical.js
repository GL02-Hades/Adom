"use strict";

// ============================================================================
// Cœur métier des fonctionnalités EF6 et EF7 : échange de plannings au format
// iCalendar (RFC 5545).
//
// Ce module n'affiche rien et ne lit pas la ligne de commande (ENF1) : les
// problèmes sont renvoyés sous forme d'anomalies, au même format que dans
// src/pla.js, pour que la CLI les affiche de la même façon.
//
// Convention du projet : commentaires en français, messages en anglais (ENF5).
// ============================================================================

const fs = require("node:fs");
const path = require("node:path");
const { validatePaths, normalizeName } = require("./pla");

// ----------------------------------------------------------------------------
// 1. Types de données manipulées
// ----------------------------------------------------------------------------

/**
 * Propriété d'un événement, ex. "DTSTART;TZID=Europe/Paris:20260512T063000".
 * @typedef {Object} IcsProperty
 * @property {string} name Nom de la propriété en majuscules (DTSTART, SUMMARY...).
 * @property {Object<string, string>} params Paramètres placés entre ";" et ":".
 * @property {string} value Valeur placée après le premier ":".
 */

/**
 * Événement lu dans un bloc BEGIN:VEVENT ... END:VEVENT.
 * @typedef {Object} IcsEvent
 * @property {number} line Numéro de la ligne BEGIN:VEVENT (pour les messages).
 * @property {Object<string, IcsProperty>} properties Propriétés, par nom.
 */

// ----------------------------------------------------------------------------
// 2. Construction des anomalies
// ----------------------------------------------------------------------------

/**
 * Crée une anomalie au même format que src/pla.js.
 * @param {"error"|"warning"} severity
 * @param {string} file
 * @param {string} message
 * @param {number} [line]
 */
function makeAnomaly(severity, file, message, line) {
  return { severity, file, message, line };
}

// ----------------------------------------------------------------------------
// 3. Lecture des lignes
// ----------------------------------------------------------------------------

/**
 * Découpe le texte en lignes et recolle les lignes "repliées".
 * La RFC 5545 (§3.1) coupe les lignes trop longues : la suite commence par un
 * espace ou une tabulation. On garde le numéro de la ligne d'origine pour que
 * les messages d'erreur indiquent la bonne ligne (ENF5).
 * @param {string} content
 * @returns {{text: string, number: number}[]}
 */
function unfoldLines(content) {
  const lines = [];

  content.split(/\r?\n/).forEach((raw, index) => {
    const isContinuation = raw.startsWith(" ") || raw.startsWith("\t");
    if (isContinuation && lines.length > 0) {
      lines[lines.length - 1].text += raw.slice(1);
    } else if (raw.trim() !== "") {
      lines.push({ text: raw, number: index + 1 });
    }
  });

  return lines;
}

/**
 * Découpe une ligne en nom, paramètres et valeur.
 * On coupe au premier ":" car la valeur peut elle-même contenir des ":"
 * (ex. une heure dans une description).
 * @param {string} text
 * @returns {IcsProperty|null} null si la ligne ne contient aucun ":".
 */
function parseProperty(text) {
  const colonIndex = text.indexOf(":");
  if (colonIndex === -1) {
    return null;
  }

  const head = text.slice(0, colonIndex).split(";");
  const params = {};
  for (const param of head.slice(1)) {
    const [key, value] = param.split("=");
    params[key.toUpperCase()] = value;
  }

  return {
    name: head[0].toUpperCase(),
    params,
    value: text.slice(colonIndex + 1),
  };
}

// ----------------------------------------------------------------------------
// 4. Analyse d'un fichier iCalendar
// ----------------------------------------------------------------------------

/**
 * Analyse le texte d'un fichier iCalendar.
 * Ne lève jamais d'exception : les problèmes sont renvoyés dans "anomalies".
 * @param {string} content Texte du fichier.
 * @param {string} filePath Chemin du fichier, utilisé dans les anomalies.
 * @returns {{events: IcsEvent[], anomalies: Object[]}}
 */
function parseIcsContent(content, filePath) {
  const anomalies = [];
  const events = [];

  // Le BOM UTF-8 (caractère invisible en début de fichier) est ignoré.
  if (content.charCodeAt(0) === 0xfeff) {
    content = content.slice(1);
  }

  const lines = unfoldLines(content);

  // Exigé par EF7 : un fichier sans BEGIN:VCALENDAR n'est pas un iCalendar.
  if (!lines.some((line) => line.text === "BEGIN:VCALENDAR")) {
    anomalies.push(makeAnomaly("error", filePath, "BEGIN:VCALENDAR not found: not an iCalendar file"));
    return { events, anomalies };
  }

  let current = null; // événement en cours de lecture, null hors d'un VEVENT

  for (const line of lines) {
    if (line.text === "BEGIN:VEVENT") {
      current = { line: line.number, properties: {} };
    } else if (line.text === "END:VEVENT") {
      if (current !== null) {
        events.push(current);
      }
      current = null;
    } else if (current !== null) {
      const property = parseProperty(line.text);
      if (property === null) {
        anomalies.push(makeAnomaly("warning", filePath, `unreadable line ignored: "${line.text}"`, line.number));
      } else {
        current.properties[property.name] = property;
      }
    }
  }

  // Un VEVENT ouvert mais jamais fermé : on le signale sans le garder.
  if (current !== null) {
    anomalies.push(makeAnomaly("warning", filePath, "event without END:VEVENT ignored", current.line));
  }

  // Exigé par EF7 : aucun événement → simple avertissement.
  if (events.length === 0) {
    anomalies.push(makeAnomaly("warning", filePath, "no VEVENT found"));
  }

  return { events, anomalies };
}

/**
 * Lit un fichier iCalendar sur le disque, puis l'analyse.
 * @param {string} filePath
 * @returns {{events: IcsEvent[], anomalies: Object[]}}
 */
function parseIcsFile(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return {
      events: [],
      anomalies: [makeAnomaly("error", filePath, `cannot read file: ${error.message}`)],
    };
  }
  return parseIcsContent(content, filePath);
}

// ----------------------------------------------------------------------------
// 5. Dates et heures
// ----------------------------------------------------------------------------

// Date-heure iCalendar : AAAAMMJJ "T" HHMMSS, suivie d'un "Z" si l'heure est en UTC.
const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;
// Date seule (événement "journée entière") : AAAAMMJJ.
const DATE_ONLY_RE = /^\d{8}$/;

// Sert à convertir une heure UTC en heure française (été comme hiver).
const PARIS_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Lit la valeur d'une propriété DTSTART ou DTEND.
 * Une heure UTC (suffixe Z) est convertie en heure française (CDC, annexe EF7).
 * @param {{params: Object, value: string}} property
 * @returns {{allDay: true}|{allDay: false, year: number, month: number, day: number, hour: number, minute: number}|null}
 */
function parseIcsDateTime(property) {
  const value = property.value.trim();

  if (property.params.VALUE === "DATE" || DATE_ONLY_RE.test(value)) {
    return { allDay: true };
  }

  const match = DATE_TIME_RE.exec(value);
  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, , utc] = match.map((part, index) =>
    index >= 1 && index <= 6 ? Number(part) : part,
  );

  if (utc !== "Z") {
    return { allDay: false, year, month, day, hour, minute };
  }

  // Heure UTC : on demande à Intl l'heure correspondante à Paris.
  const instant = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const parts = {};
  for (const part of PARIS_FORMAT.formatToParts(instant)) {
    parts[part.type] = part.value;
  }

  return {
    allDay: false,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

// ----------------------------------------------------------------------------
// 6. Créneaux
// ----------------------------------------------------------------------------

const SLOT_MINUTES = 30; // un créneau PLA dure une demi-heure
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Calcule la semaine ISO 8601 d'une date et son jour (0 = lundi ... 6 = dimanche).
 * Une semaine appartient à l'année de son jeudi : le 1er janvier 2027 (vendredi)
 * est donc en semaine 53 de 2026.
 * @param {number} year
 * @param {number} month 1 à 12
 * @param {number} day 1 à 31
 * @returns {{weekYear: number, week: number, day: number}}
 */
function isoWeek(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayIndex = (date.getUTCDay() + 6) % 7; // getUTCDay : 0 = dimanche

  // Jeudi de la même semaine : il donne l'année ISO.
  const thursday = new Date(date);
  thursday.setUTCDate(date.getUTCDate() - dayIndex + 3);
  const weekYear = thursday.getUTCFullYear();

  // Le 4 janvier est toujours en semaine 1 : on part du jeudi de cette semaine.
  const firstThursday = new Date(Date.UTC(weekYear, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);

  const week = 1 + Math.round((thursday - firstThursday) / (7 * DAY_MS));
  return { weekYear, week, day: dayIndex };
}

/**
 * Inverse de isoWeek() : donne la date d'un jour d'une semaine ISO.
 * Le 4 janvier est toujours en semaine 1 : on part du lundi de cette semaine,
 * puis on avance de (semaine - 1) x 7 + jour jours. Par exemple, la semaine 21
 * de 2026 commence le lundi 18/05/2026 (CDC, annexe C).
 * @param {number} year Année ISO de la semaine.
 * @param {number} week 1 à 53
 * @param {number} day 0 = lundi ... 6 = dimanche
 * @returns {{year: number, month: number, day: number}}
 */
function isoWeekToDate(year, week, day) {
  const january4 = new Date(Date.UTC(year, 0, 4));
  const mondayOfWeek1 = january4.getTime() - ((january4.getUTCDay() + 6) % 7) * DAY_MS;
  const date = new Date(mondayOfWeek1 + ((week - 1) * 7 + day) * DAY_MS);

  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/**
 * Convertit une date-heure lue par parseIcsDateTime() en créneau PLA.
 * Une heure qui ne tombe pas sur une demi-heure est arrondie : vers le bas pour
 * un début, vers le haut pour une fin, afin que l'intervention soit couverte
 * en entier. Une fin à minuit donne le créneau 48 ("fin de journée").
 * @param {{year: number, month: number, day: number, hour: number, minute: number}} dateTime
 * @param {"start"|"end"} mode
 * @returns {{weekYear: number, week: number, day: number, slot: number, rounded: boolean}}
 */
function toSlot(dateTime, mode) {
  const exact = (dateTime.hour * 60 + dateTime.minute) / SLOT_MINUTES;
  const slot = mode === "end" ? Math.ceil(exact) : Math.floor(exact);

  return {
    ...isoWeek(dateTime.year, dateTime.month, dateTime.day),
    slot,
    rounded: !Number.isInteger(exact),
  };
}

// ----------------------------------------------------------------------------
// 7. Développement des événements
// ----------------------------------------------------------------------------

const SLOTS_PER_DAY = 48;
// Garde-fou : nombre maximal de semaines parcourues pour une répétition sans fin.
const MAX_WEEKS = 600;
// Codes des jours dans BYDAY (RFC 5545), dans l'ordre des colonnes PLA.
const BYDAY_INDEX = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

/**
 * Découpe une règle de répétition, ex. "FREQ=WEEKLY;COUNT=3".
 * @param {string} value
 * @returns {Object<string, string>}
 */
function parseRrule(value) {
  const rule = {};
  for (const part of value.split(";")) {
    const [key, val] = part.split("=");
    rule[key.toUpperCase()] = val;
  }
  return rule;
}

/**
 * Liste les dates d'une répétition hebdomadaire (COUNT, UNTIL, BYDAY, INTERVAL).
 * Les dates sont manipulées en UTC uniquement comme un calendrier, pour éviter
 * tout décalage lié aux changements d'heure.
 * @param {{year: number, month: number, day: number}} start Première occurrence.
 * @param {Object<string, string>} rule
 * @param {{year: number}} options
 * @returns {{year: number, month: number, day: number}[]}
 */
function expandWeekly(start, rule, options) {
  const interval = Number(rule.INTERVAL || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  // UNTIL est inclus ; seule sa partie date (AAAAMMJJ) nous intéresse.
  const untilUtc = rule.UNTIL
    ? Date.UTC(Number(rule.UNTIL.slice(0, 4)), Number(rule.UNTIL.slice(4, 6)) - 1, Number(rule.UNTIL.slice(6, 8)))
    : Infinity;

  const startUtc = Date.UTC(start.year, start.month - 1, start.day);
  const startDay = (new Date(startUtc).getUTCDay() + 6) % 7;
  const mondayUtc = startUtc - startDay * DAY_MS;
  const days = rule.BYDAY
    ? rule.BYDAY.split(",")
        .map((code) => BYDAY_INDEX[code.slice(-2).toUpperCase()])
        .filter((day) => day !== undefined)
        .sort((a, b) => a - b)
    : [startDay];

  const dates = [];
  for (let weekIndex = 0; weekIndex < MAX_WEEKS; weekIndex += interval) {
    for (const day of days) {
      const utc = mondayUtc + (weekIndex * 7 + day) * DAY_MS;
      if (utc < startUtc) {
        continue; // un jour de BYDAY situé avant la première occurrence
      }
      const date = new Date(utc);
      const current = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
      // On s'arrête à COUNT, à UNTIL, ou une fois l'année demandée dépassée.
      if (dates.length >= count || utc > untilUtc || isoWeek(current.year, current.month, current.day).weekYear > options.year) {
        return dates;
      }
      dates.push(current);
    }
  }
  return dates;
}

/**
 * Développe un événement en occurrences : une par jour où il a lieu, dans
 * l'année et la plage de semaines demandées (options --year, --from, --to).
 * Les événements que le CDC demande d'écarter sont signalés par un avertissement.
 * @param {IcsEvent} event
 * @param {{year: number, fromWeek: number, toWeek: number}} options
 * @param {string} filePath Utilisé dans les anomalies.
 * @returns {{occurrences: Object[], rounded: boolean, ignored: boolean, anomalies: Object[]}}
 */
function expandEvent(event, options, filePath) {
  const props = event.properties;
  const ignore = (message) => ({
    occurrences: [],
    rounded: false,
    ignored: true,
    anomalies: [makeAnomaly("warning", filePath, message, event.line)],
  });

  if (props.STATUS && props.STATUS.value.toUpperCase() === "CANCELLED") {
    return ignore("cancelled event ignored");
  }
  if (!props.DTSTART || !props.DTEND) {
    return ignore("event without DTSTART or DTEND ignored");
  }

  const start = parseIcsDateTime(props.DTSTART);
  const end = parseIcsDateTime(props.DTEND);
  if (start === null || end === null) {
    return ignore("unreadable date, event ignored");
  }
  if (start.allDay || end.allDay) {
    return ignore("all-day event ignored");
  }

  const startSlot = toSlot(start, "start");
  const endSlot = toSlot(end, "end");

  // Un fichier PLA découpe les jours : l'événement doit finir le même jour,
  // ou exactement à minuit le lendemain (créneau 48).
  const daysBetween =
    (Date.UTC(end.year, end.month - 1, end.day) - Date.UTC(start.year, start.month - 1, start.day)) / DAY_MS;
  let lastSlot;
  if (daysBetween === 0) {
    lastSlot = endSlot.slot;
  } else if (daysBetween === 1 && endSlot.slot === 0) {
    lastSlot = SLOTS_PER_DAY;
  } else {
    return ignore("event spanning several days ignored");
  }
  if (lastSlot <= startSlot.slot) {
    return ignore("event without duration ignored");
  }

  let dates = [start];
  if (props.RRULE) {
    const rule = parseRrule(props.RRULE.value);
    if ((rule.FREQ || "").toUpperCase() !== "WEEKLY") {
      return ignore(`non-weekly recurrence ignored (FREQ=${rule.FREQ})`);
    }
    dates = expandWeekly(start, rule, options);
  }

  const occurrences = [];
  for (const date of dates) {
    const { weekYear, week, day } = isoWeek(date.year, date.month, date.day);
    if (weekYear !== options.year || week < options.fromWeek || week > options.toWeek) {
      continue;
    }
    occurrences.push({
      week,
      day,
      startSlot: startSlot.slot,
      endSlot: lastSlot,
      summary: props.SUMMARY ? props.SUMMARY.value : "",
      location: props.LOCATION ? props.LOCATION.value : "",
    });
  }

  return {
    occurrences,
    rounded: startSlot.rounded || endSlot.rounded,
    ignored: false,
    anomalies: [],
  };
}

// ----------------------------------------------------------------------------
// 8. Grilles hebdomadaires
// ----------------------------------------------------------------------------

const DAY_COUNT = 7;
const EMPTY_CELL = "vide";
// Noms des jours pour les messages (en anglais, ENF5).
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
// Caractères autorisés dans un mot de la grammaire ABNF (lettres, chiffres, ' - .).
const FORBIDDEN_CHARS_RE = /[^\p{L}\p{N}'.-]+/gu;

/**
 * Fabrique une cellule "Indisponible (...)" à partir du SUMMARY d'un événement.
 * Les caractères interdits par la grammaire (":", "(", ";", ","...) sont
 * remplacés par des espaces, sinon le fichier PLA produit serait invalide.
 * @param {string} summary
 * @returns {string}
 */
function makeUnavailableCell(summary) {
  const cleaned = summary.replace(FORBIDDEN_CHARS_RE, " ").trim().replace(/\s+/g, " ");
  return `Indisponible (${cleaned || "Agenda"})`;
}


/**
 * Prépare la liste des domiciles connus (plannings "home" lus par EF1), pour
 * reconnaître un bénéficiaire dans un événement importé (option --verify).
 * Une même personne peut avoir plusieurs fichiers : elle n'est gardée qu'une fois.
 * @param {Object[]} plannings Plannings produits par EF1.
 * @returns {{normalized: string, address: string, cell: string}[]}
 */
function indexHomes(plannings) {
  const homes = new Map();
  for (const planning of plannings) {
    if (!planning || planning.type !== "home" || !planning.person) {
      continue;
    }
    const { normalized, civility, name, address } = planning.person;
    if (homes.has(normalized)) {
      continue;
    }
    const title = civility === "M" ? "M." : civility;
    homes.set(normalized, {
      normalized,
      address: normalizeName(address),
      // Cellule d'intervenant "Bénéficiaire (Adresse)" de la grammaire du CDC.
      cell: `${title} ${name} (${address})`,
    });
  }
  return [...homes.values()];
}

/**
 * Indique si un texte normalisé contient une suite de mots entiers.
 * Ex. "soins m jeannot" contient "m jeannot", mais "m jeannotte" ne le contient pas.
 * @param {string} text
 * @param {string} words
 * @returns {boolean}
 */
function containsWords(text, words) {
  return words !== "" && ` ${text} `.includes(` ${words} `);
}

/**
 * Cherche le domicile connu désigné par un événement : son nom dans SUMMARY,
 * ou son adresse dans LOCATION (comparaison normalisée, mots entiers).
 * @param {{summary: string, location: string}} occurrence
 * @param {{normalized: string, address: string, cell: string}[]} homes
 * @returns {{normalized: string, address: string, cell: string}|null}
 */
function matchHome(occurrence, homes) {
  const summary = normalizeName(occurrence.summary || "");
  const location = normalizeName(occurrence.location || "");
  return homes.find((home) =>
    containsWords(summary, home.normalized) || containsWords(location, home.address)) || null;
}

/**
 * Formate un créneau pour les messages, ex. 13 -> "06h30".
 * @param {number} slot
 * @returns {string}
 */
function formatSlot(slot) {
  const hours = String(Math.floor(slot / 2)).padStart(2, "0");
  return `${hours}h${slot % 2 === 0 ? "00" : "30"}`;
}

/**
 * Remplit une grille 48 x 7 par semaine à partir des occurrences.
 * Si deux événements tombent sur le même créneau, le premier est gardé et un
 * avertissement est émis (CDC, EF7), une seule fois par occurrence.
 * @param {Object[]} occurrences Occurrences produites par expandEvent().
 * @param {string} filePath Utilisé dans les anomalies.
 * @param {{normalized: string, address: string, cell: string}[]} [homes] Domiciles connus (--verify).
 * @returns {{grids: Map<number, string[][]>, anomalies: Object[]}}
 */
function buildWeekGrids(occurrences, filePath, homes = []) {
  const grids = new Map();
  const anomalies = [];

  for (const occurrence of occurrences) {
    if (!grids.has(occurrence.week)) {
      grids.set(occurrence.week, Array.from({ length: SLOTS_PER_DAY }, () => new Array(DAY_COUNT).fill(EMPTY_CELL)));
    }
    const grid = grids.get(occurrence.week);
    // Bénéficiaire reconnu (--verify) : vraie cellule d'intervention ; sinon Indisponible.
    const home = matchHome(occurrence, homes);
    const cell = home ? home.cell : makeUnavailableCell(occurrence.summary);
    let conflictSlot = null;

    for (let slot = occurrence.startSlot; slot < occurrence.endSlot; slot += 1) {
      if (grid[slot][occurrence.day] === EMPTY_CELL) {
        grid[slot][occurrence.day] = cell;
      } else if (conflictSlot === null) {
        conflictSlot = slot;
      }
    }

    if (conflictSlot !== null) {
      anomalies.push(makeAnomaly(
        "warning",
        filePath,
        `two events on the same slot (week ${occurrence.week}, ${DAY_NAMES[occurrence.day]} ` +
          `${formatSlot(conflictSlot)}): first one kept, "${occurrence.summary}" ignored on this slot`,
      ));
    }
  }

  return { grids, anomalies };
}

// ----------------------------------------------------------------------------
// 9. Fichiers PLA produits
// ----------------------------------------------------------------------------

const CRLF = "\r\n"; // fin de ligne imposée par le format PLA
const DAYS_LINE = "lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche";

/**
 * Crée une grille 48 x 7 entièrement vide.
 * @returns {string[][]}
 */
function emptyGrid() {
  return Array.from({ length: SLOTS_PER_DAY }, () => new Array(DAY_COUNT).fill(EMPTY_CELL));
}

/**
 * Regroupe les semaines consécutives de grilles identiques en périodes
 * (CDC, EF7 : un fichier PLA par période de semaines identiques).
 * Une semaine sans événement reçoit une grille vide, pour couvrir toute la plage.
 * @param {Map<number, string[][]>} grids Grilles produites par buildWeekGrids().
 * @param {number} fromWeek
 * @param {number} toWeek
 * @returns {{firstWeek: number, lastWeek: number, grid: string[][]}[]}
 */
function groupPeriods(grids, fromWeek, toWeek) {
  const periods = [];

  for (let week = fromWeek; week <= toWeek; week += 1) {
    const grid = grids.get(week) ?? emptyGrid();
    const previous = periods[periods.length - 1];

    // Deux grilles sont identiques si leur texte l'est.
    if (previous && JSON.stringify(previous.grid) === JSON.stringify(grid)) {
      previous.lastWeek = week;
    } else {
      periods.push({ firstWeek: week, lastWeek: week, grid });
    }
  }

  return periods;
}

/**
 * Écrit le texte d'un fichier PLA d'intervenant (grammaire "fichier-int" du CDC).
 * @param {string} worker Intervenant au format "Nom -- Fonction".
 * @param {string[][]} grid Grille 48 x 7.
 * @returns {string}
 */
function renderPla(worker, grid) {
  const lines = [
    `### ${worker}`,
    DAYS_LINE,
    ...grid.map((row) => row.map((cell) => `${cell};`).join("")),
  ];
  return lines.join(CRLF) + CRLF;
}

/**
 * Construit le nom d'un fichier PLA d'intervenant, ex. "S1_19_Int_Champs.pla".
 * On garde le dernier mot du nom, sans accents ni caractères spéciaux, comme
 * dans le jeu de données (S20_Int_Gross.pla pour "C. Gross").
 * @param {string} worker Intervenant au format "Nom -- Fonction".
 * @param {number} firstWeek
 * @param {number} lastWeek
 * @returns {string}
 */
function plaFileName(worker, firstWeek, lastWeek) {
  const name = worker.split(" -- ")[0].trim();
  const lastWord = name.split(/\s+/).pop() || "";
  const slug =
    lastWord.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]/g, "") || "Inconnu";
  const weeks = firstWeek === lastWeek ? `S${firstWeek}` : `S${firstWeek}_${lastWeek}`;
  return `${weeks}_Int_${slug}.pla`;
}

// ----------------------------------------------------------------------------
// 10. Import complet (EF7)
// ----------------------------------------------------------------------------

// Intervenant attendu par --worker : "Nom -- Fonction" (CDC, EF7).
const WORKER_RE = /^\S.* -- \S.*$/;
const DEFAULT_FROM_WEEK = 1;
const DEFAULT_TO_WEEK = 52;
const MAX_WEEK = 53;

/**
 * Importe un fichier iCalendar : calcule les fichiers PLA à produire et le
 * rapport d'import, sans rien écrire sur le disque (voir writePlaFiles()).
 * @param {string} icsPath Fichier .ics à importer.
 * @param {{worker: string, year: number, fromWeek?: number, toWeek?: number, homes?: Object[]}} options
 * homes : domiciles connus préparés par indexHomes() (option --verify).
 * @returns {{files: {fileName: string, firstWeek: number, lastWeek: number, content: string}[],
 *            report: {read: number, retained: number, ignored: number, rounded: number},
 *            anomalies: Object[]}}
 */
function importIcs(icsPath, options) {
  const anomalies = [];
  const report = { read: 0, retained: 0, ignored: 0, rounded: 0 };
  const fromWeek = options.fromWeek ?? DEFAULT_FROM_WEEK;
  const toWeek = options.toWeek ?? DEFAULT_TO_WEEK;
  const fail = (message) => ({ files: [], report, anomalies: [makeAnomaly("error", icsPath, message)] });

  // 1. Vérification des options.
  if (!options.worker || !WORKER_RE.test(options.worker)) {
    return fail('invalid worker: expected "Name -- Function", e.g. "M. Champs -- Infirmière"');
  }
  if (!Number.isInteger(options.year)) {
    return fail("invalid year: expected a year such as 2026");
  }
  const validRange =
    Number.isInteger(fromWeek) && Number.isInteger(toWeek) && fromWeek >= 1 && toWeek <= MAX_WEEK && fromWeek <= toWeek;
  if (!validRange) {
    return fail(`invalid week range: expected 1 <= from <= to <= ${MAX_WEEK}`);
  }

  // 2. Lecture du fichier : en cas d'erreur ou sans événement, aucun fichier (EF7).
  const parsed = parseIcsFile(icsPath);
  anomalies.push(...parsed.anomalies);
  if (parsed.events.length === 0 || parsed.anomalies.some((item) => item.severity === "error")) {
    return { files: [], report, anomalies };
  }

  // 3. Développement des événements et rapport d'import.
  const weekOptions = { year: options.year, fromWeek, toWeek };
  const occurrences = [];
  for (const event of parsed.events) {
    report.read += 1;
    const expanded = expandEvent(event, weekOptions, icsPath);
    anomalies.push(...expanded.anomalies);

    if (expanded.occurrences.length === 0) {
      report.ignored += 1; // écarté, ou hors de la plage de semaines
      continue;
    }
    report.retained += 1;
    if (expanded.rounded) {
      report.rounded += 1;
    }
    occurrences.push(...expanded.occurrences);
  }

  if (occurrences.length === 0) {
    anomalies.push(makeAnomaly("warning", icsPath, "no event in the requested weeks: no file written"));
    return { files: [], report, anomalies };
  }

  // 4. Grilles, puis un fichier PLA par période de semaines identiques.
  const built = buildWeekGrids(occurrences, icsPath, options.homes || []);
  anomalies.push(...built.anomalies);

  const files = groupPeriods(built.grids, fromWeek, toWeek).map((period) => ({
    fileName: plaFileName(options.worker, period.firstWeek, period.lastWeek),
    firstWeek: period.firstWeek,
    lastWeek: period.lastWeek,
    content: renderPla(options.worker, period.grid),
  }));

  return { files, report, anomalies };
}

/**
 * Écrit les fichiers PLA produits par importIcs() dans le dossier de sortie.
 * Un fichier existant n'est jamais écrasé sans l'option force, pour ne pas
 * détruire un planning PlanInfo par erreur.
 * @param {{fileName: string, content: string}[]} files
 * @param {string} outputDir Dossier de sortie (créé s'il n'existe pas).
 * @param {{force?: boolean}} [options]
 * @returns {{written: string[], anomalies: Object[]}}
 */
function writePlaFiles(files, outputDir, options = {}) {
  const written = [];
  const anomalies = [];

  try {
    fs.mkdirSync(outputDir, { recursive: true });
  } catch (error) {
    return { written, anomalies: [makeAnomaly("error", outputDir, `cannot create output directory: ${error.message}`)] };
  }

  for (const file of files) {
    const filePath = path.join(outputDir, file.fileName);
    if (fs.existsSync(filePath) && !options.force) {
      anomalies.push(makeAnomaly("error", filePath, "file already exists (use --force to overwrite)"));
      continue;
    }
    try {
      fs.writeFileSync(filePath, file.content, "utf8");
      written.push(filePath);
    } catch (error) {
      anomalies.push(makeAnomaly("error", filePath, `cannot write file: ${error.message}`));
    }
  }

  return { written, anomalies };
}


// 11. Export : regroupement des créneaux en interventions (EF6)

/**
 * Normalise le libellé d'une case pour comparer deux créneaux :
 * espaces superflus retirés, casse ignorée.
 * @param {string} cell
 * @returns {string}
 */
function normalizeLabel(cell) {
  return String(cell).trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Regroupe les créneaux consécutifs d'un même jour portant le même libellé
 * normalisé en une seule intervention. Les cases "vide" sont ignorées.
 * @param {string[][]} slots grille [48][7] (créneau, jour)
 * @returns {{day:number, startSlot:number, endSlot:number, label:string}[]}
 *   endSlot est exclusif (48 = minuit).
 */
function groupInterventions(slots) {
  const interventions = [];
  for (let day = 0; day < DAY_COUNT; day++) {
    let current = null;
    for (let slot = 0; slot < SLOTS_PER_DAY; slot++) {
      const label = String(slots[slot][day]).trim();
      const key = normalizeLabel(label);
      if (current && current.key === key) {
        current.endSlot = slot + 1;
        continue;
      }
      if (key === EMPTY_CELL) {
        current = null;
      } else {
        current = { key, day, startSlot: slot, endSlot: slot + 1, label };
        interventions.push(current);
      }
    }
  }
  return interventions.map(({ key, ...intervention }) => intervention);
}

// 12. Export : formatage iCalendar (EF6)

const MAX_LINE_OCTETS = 75;

/**
 * Complète un nombre sur 2 chiffres.
 * @param {number} n
 * @returns {string}
 */
function pad2(n) {
  return String(n).padStart(2, "0");
}

/**
 * Convertit une position de grille en date-heure iCalendar locale
 * (AAAAMMJJTHHMMSS, heure flottante). Le créneau 48 (24h00) devient
 * 00h00 le lendemain.
 * @param {number} year année ISO
 * @param {number} week semaine ISO
 * @param {number} day 0 = lundi ... 6 = dimanche
 * @param {number} slot 0 à 48
 * @returns {string}
 */
function slotToIcsDateTime(year, week, day, slot) {
  const isMidnight = slot === SLOTS_PER_DAY;
  const date = isoWeekToDate(year, week, isMidnight ? day + 1 : day);
  const minutes = isMidnight ? 0 : slot * SLOT_MINUTES;
  const hour = Math.floor(minutes / 60);
  return `${date.year}${pad2(date.month)}${pad2(date.day)}T${pad2(hour)}${pad2(minutes % 60)}00`;
}

/**
 * Échappe un texte pour une propriété iCalendar (RFC 5545, 3.3.11).
 * @param {string} text
 * @returns {string}
 */
function escapeIcsText(text) {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Plie une ligne trop longue : 75 octets maximum par ligne, les lignes
 * de continuation commencent par un espace. Ne coupe jamais un caractère.
 * @param {string} line
 * @returns {string}
 */
function foldLine(line) {
  const parts = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const charSize = Buffer.byteLength(char, "utf8");
    const limit = parts.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (size + charSize > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += charSize;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

// 13. Export : construction des événements VEVENT (EF6)

const UID_DOMAIN = "adom-tiloint";
const UNAVAILABLE_LABEL_RE = /^indisponible\b/i;

/**
 * Formate une date JS en date-heure UTC iCalendar (AAAAMMJJTHHMMSSZ).
 * @param {Date} date
 * @returns {string}
 */
function formatUtcStamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * Restreint la période d'un planning à la plage de semaines demandée.
 * @param {{firstWeek:number, lastWeek:number}} period
 * @param {number} fromWeek
 * @param {number} toWeek
 * @returns {{start:number, end:number}|null} null si hors plage
 */
function clipPeriod(period, fromWeek, toWeek) {
  const start = Math.max(period.firstWeek, fromWeek);
  const end = Math.min(period.lastWeek, toWeek);
  return start <= end ? { start, end } : null;
}

// Case d'intervenant : "Bénéficiaire (Adresse)".
const WORKER_LABEL_RE = /^(.+?)\s*\((.+)\)$/;

/**
 * Calcule le résumé et le lieu d'une intervention selon le type de planning :
 * - domicile : la case telle quelle, lieu = adresse du domicile ;
 * - intervenant, "Indisponible (...)" : la case telle quelle, sans lieu ;
 * - intervenant, "Bénéficiaire (Adresse)" : "Fonction – Bénéficiaire", lieu = adresse.
 * @param {object} planning
 * @param {string} label libellé de la case
 * @returns {{summary:string, location:string|null}}
 */
function describeIntervention(planning, label) {
  if (planning.type !== "worker") {
    return { summary: label, location: planning.person.address };
  }
  if (UNAVAILABLE_LABEL_RE.test(label)) {
    return { summary: label, location: null };
  }
  const match = WORKER_LABEL_RE.exec(label);
  if (!match) {
    return { summary: `${planning.person.role} – ${label}`, location: null };
  }
  return { summary: `${planning.person.role} – ${match[1]}`, location: match[2].trim() };
}


/**
 * Construit les VEVENT d'un planning : un événement par intervention,
 * répété chaque semaine de la période (RRULE COUNT).
 * @param {object} planning planning lu par parsePlaFile
 * @param {{year:number, fromWeek:number, toWeek:number, now:Date}} options
 * @returns {string[]} un bloc VEVENT (lignes CRLF, pliées) par intervention
 */
function buildEvents(planning, options) {
  const { year, fromWeek, toWeek, now } = options;
  const weeks = clipPeriod(planning.period, fromWeek, toWeek);
  if (!weeks) return [];
  const stamp = formatUtcStamp(now);
  const owner = planning.person.normalized.replace(/[^a-z0-9]+/g, "-");
  const description = `Planning ${planning.source.fileName}, semaines S${weeks.start} à S${weeks.end}`;

  return groupInterventions(planning.slots).map((item) => {
    const { summary, location } = describeIntervention(planning, item.label);
    const category = UNAVAILABLE_LABEL_RE.test(item.label) ? "Indisponible" : "Intervention";
    const lines = [
      "BEGIN:VEVENT",
      `UID:${owner}-${year}-S${weeks.start}-J${item.day}-C${item.startSlot}@${UID_DOMAIN}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${slotToIcsDateTime(year, weeks.start, item.day, item.startSlot)}`,
      `DTEND:${slotToIcsDateTime(year, weeks.start, item.day, item.endSlot)}`,
      `RRULE:FREQ=WEEKLY;COUNT=${weeks.end - weeks.start + 1}`,
      `SUMMARY:${escapeIcsText(summary)}`,
    ];
    if (location) lines.push(`LOCATION:${escapeIcsText(location)}`);
    lines.push(`CATEGORIES:${category}`);
    lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    lines.push("END:VEVENT");
    return lines.map(foldLine).join(CRLF);
  });
}

// 14. Export : construction du calendrier VCALENDAR (EF6)

const PRODID = "-//Adom Tiloint//Plannings 1.0//FR";

/**
 * Assemble un calendrier iCalendar complet (RFC 5545) à partir de VEVENT.
 * Produit un calendrier valide même sans événement.
 * @param {string} name nom affiché du calendrier (X-WR-CALNAME)
 * @param {string[]} events blocs VEVENT produits par buildEvents
 * @returns {string} contenu du fichier .ics, terminé par CRLF
 */
function buildCalendar(name, events) {
  const header = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(name)}`,
  ].map(foldLine);
  return [...header, ...events, "END:VCALENDAR"].join(CRLF) + CRLF;
}

// 15. Export : fonction principale (EF6)

/**
 * Exporte en iCalendar le planning d'un intervenant (--worker) ou d'un
 * bénéficiaire (--client) à partir de fichiers PLA. N'affiche rien et ne
 * lève pas d'exception : les problèmes sont renvoyés dans "anomalies".
 * @param {string[]} paths fichiers ou dossiers PLA
 * @param {{worker?:string, client?:string, year:number, fromWeek?:number,
 *   toWeek?:number, now?:Date}} options
 * @returns {{content:string|null, anomalies:object[], summary:{plannings:number, events:number}}}
 */
function exportIcs(paths, options = {}) {
  const { worker, client, year, now = new Date() } = options;
  const explicitFromWeek = options.fromWeek;
  const explicitToWeek = options.toWeek;
  const source = paths.join(", ");
  const fail = (message, anomalies = []) => ({
    content: null,
    anomalies: [...anomalies, makeAnomaly("error", source, message)],
    summary: { plannings: 0, events: 0 },
  });
  const validWeek = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_WEEK;

  // 1. Options
  if (Boolean(worker) === Boolean(client)) {
    return fail("exactly one of --worker or --client is required");
  }
  if (!Number.isInteger(year)) {
    return fail(`invalid year "${year}"`);
  }
  if ((explicitFromWeek !== undefined && !validWeek(explicitFromWeek))
    || (explicitToWeek !== undefined && !validWeek(explicitToWeek))) {
    return fail(`invalid week range: expected 1 <= from <= to <= ${MAX_WEEK}`);
  }
  if (explicitFromWeek !== undefined && explicitToWeek !== undefined
    && explicitFromWeek > explicitToWeek) {
    return fail(`invalid week range ${explicitFromWeek} to ${explicitToWeek} (expected 1 <= from <= to <= ${MAX_WEEK})`);
  }

  // 2. Lecture des plannings (EF1)
  const report = validatePaths(paths);
  const type = worker ? "worker" : "home";
  const kind = worker ? "worker" : "client";
  const query = (worker || client).split(" -- ")[0];
  const wanted = normalizeName(query);

  // 3. Recherche de la personne
  const sameType = report.files.filter((file) =>
    file.planning && file.planning.type === type && file.planning.person && file.planning.period);
  const matching = sameType.filter((file) => file.planning.person.normalized === wanted);

  // 4. Anomalies utiles : fichiers de la personne + chemins illisibles
  const allPaths = new Set(report.files.map((file) => file.path));
  const matchingPaths = new Set(matching.map((file) => file.path));
  const anomalies = report.anomalies.filter((item) =>
    !allPaths.has(item.file) || matchingPaths.has(item.file));

  // 5. Personne inconnue
  if (matching.length === 0) {
    const known = [...new Set(sameType.map((file) => file.planning.person.raw))].sort();
    return fail(`unknown ${kind} "${query}". Known ${kind}s: ${known.join(", ") || "none"}`, anomalies);
  }
  const plannings = matching.filter((file) => file.errors === 0).map((file) => file.planning);
  if (plannings.length === 0) {
    return fail(`no valid planning for ${kind} "${query}"`, anomalies);
  }
  const coveredFrom = Math.min(...plannings.map((planning) => planning.period.firstWeek));
  const coveredTo = Math.max(...plannings.map((planning) => planning.period.lastWeek));
  const fromWeek = explicitFromWeek ?? coveredFrom;
  const toWeek = explicitToWeek ?? coveredTo;
  const validRange = Number.isInteger(fromWeek) && Number.isInteger(toWeek)
    && fromWeek >= 1 && toWeek <= MAX_WEEK && fromWeek <= toWeek;
  if (!validRange) {
    return fail(`invalid week range ${fromWeek} to ${toWeek} (expected 1 <= from <= to <= ${MAX_WEEK})`);
  }

  // 6. Construction du calendrier
  const events = plannings.flatMap((planning) =>
    buildEvents(planning, { year, fromWeek, toWeek, now }));
  const person = plannings[0].person;
  const name = worker ? `${person.raw} -- ${person.role}` : `${person.civility}. ${person.name}`;
  const content = buildCalendar(`Planning ${name}`, events);

  // 7. Aucune intervention
  if (events.length === 0) {
    anomalies.push(makeAnomaly("warning", source,
      `no intervention between weeks ${fromWeek} and ${toWeek}: empty calendar`));
  }

  return { content, anomalies, summary: { plannings: plannings.length, events: events.length } };
}

// 16. Export : écriture du fichier .ics (EF6)

/**
 * Écrit le calendrier sur le disque. N'écrase pas un fichier existant sans
 * l'option force. Crée le dossier de destination si besoin.
 * @param {string} content contenu iCalendar produit par exportIcs
 * @param {string} outputPath chemin du fichier .ics à écrire
 * @param {{force?: boolean}} [options]
 * @returns {{written: string|null, anomalies: object[]}}
 */
function writeIcsFile(content, outputPath, options = {}) {
  const target = path.resolve(outputPath);
  if (fs.existsSync(target) && !options.force) {
    return {
      written: null,
      anomalies: [makeAnomaly("error", target, "file already exists (use --force to overwrite)")],
    };
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  } catch (error) {
    return {
      written: null,
      anomalies: [makeAnomaly("error", target, `cannot write file: ${error.message}`)],
    };
  }
  return { written: target, anomalies: [] };
}

// 17. Import : vérification de compatibilité (--verify, EF7)

/**
 * Lit les plannings du dossier --verify (EF1) et prépare la liste des
 * domiciles connus, pour reconnaître les bénéficiaires à l'import.
 * Les fichiers contenant une erreur sont ignorés.
 * @param {string[]} verifyPaths Fichiers ou dossiers PLA.
 * @returns {{normalized: string, address: string, cell: string}[]}
 */
function loadHomes(verifyPaths) {
  const report = validatePaths(verifyPaths);
  const plannings = report.files.filter((file) => file.errors === 0).map((file) => file.planning);
  return indexHomes(plannings);
}

/**
 * Vérifie que les plannings PLA importés sont compatibles avec les plannings
 * du dossier --verify, en réutilisant la détection des conflits d'EF3.
 * Ne garde que les conflits de l'intervenant importé.
 * @param {string} outputDir Dossier où les fichiers PLA importés ont été écrits.
 * @param {string[]} verifyPaths Fichiers ou dossiers PLA de référence (--verify).
 * @param {{worker: string, fromWeek?: number, toWeek?: number}} options
 * @returns {{conflicts: Object[], anomalies: Object[]}}
 */
function verifyImport(outputDir, verifyPaths, options) {
  // Chargé ici pour éviter toute dépendance circulaire entre modules.
  const { detectConflicts } = require("./conflict");
  const source = verifyPaths.join(", ");

  // 1. Le dossier de référence doit exister.
  const missing = verifyPaths.filter((item) => !fs.existsSync(item));
  if (missing.length > 0) {
    return {
      conflicts: [],
      anomalies: missing.map((item) => makeAnomaly("error", item, "cannot access verification path")),
    };
  }

  // 2. Détection des conflits (EF3), filtrée sur l'intervenant importé.
  const result = detectConflicts({
    paths: [outputDir, ...verifyPaths],
    worker: options.worker.split(" -- ")[0],
    from: options.fromWeek ?? DEFAULT_FROM_WEEK,
    to: options.toWeek ?? DEFAULT_TO_WEEK,
  });

  // 3. Erreur renvoyée par EF3 (code en anglais, ENF5).
  if (!result.ok) {
    return {
      conflicts: [],
      anomalies: [makeAnomaly("error", source, `verification failed (${result.code})`)],
    };
  }

  // 4. Fichiers invalides : écartés de la vérification, avec un avertissement.
  const anomalies = result.invalidFiles.map((file) =>
    makeAnomaly("warning", file.path, "invalid PLA file ignored by the verification"));

  return { conflicts: result.conflicts, anomalies };
}


// ----------------------------------------------------------------------------
// API publique
// ----------------------------------------------------------------------------

module.exports = {
  unfoldLines,
  parseProperty,
  parseIcsContent,
  parseIcsFile,
  parseIcsDateTime,
  isoWeek,
  isoWeekToDate,
  toSlot,
  parseRrule,
  expandEvent,
  makeUnavailableCell,
  buildWeekGrids,  
  groupPeriods,
  renderPla,
  plaFileName,
  importIcs,
  writePlaFiles,
  groupInterventions,
  slotToIcsDateTime, 
  escapeIcsText, 
  foldLine,
  buildEvents,
  buildCalendar,
  exportIcs,
  writeIcsFile,
  indexHomes,
  matchHome,
  loadHomes,
  verifyImport,
};