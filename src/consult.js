"use strict";

// Cœur métier de consultation des plannings PLA, sans dépendance à la CLI.

const { normalizeName, validatePaths } = require("./pla");

const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MIN_SEMAINE = 1;
const MAX_SEMAINE = 53;
const MINUTES_PAR_CRENEAU = 30;

/**
 * Ne conserve que les plannings analysés sans erreur bloquante.
 * @param {{files?: Array<{path: string, planning: object|null, errors: number}>}|null} report
 * @returns {Array<object>}
 */
function collecterPlanningsValides(report) {
  if (!report || !Array.isArray(report.files)) return [];
  return report.files
    .filter((file) => file.planning !== null && file.planning !== undefined && file.errors === 0)
    .map((file) => file.planning);
}

/**
 * Construit l'index des identités connues à partir des plannings valides.
 *
 * MAINTENANCE : le cahier des charges ne fournit aucune liste des personnes
 * connues de l'entreprise ; la liste est donc déduite des fichiers PLA valides.
 * À remplacer par la vraie liste si elle est fournie un jour.
 * @param {Array<object>} plannings
 * @param {"home"|"worker"} typePrefere
 * @returns {Map<string, "home"|"worker">} Identité normalisée vers son type.
 */
function construireListePerson(plannings, typePrefere) {
  const personnes = new Map();
  for (const planning of plannings) {
    if (!planning || !planning.person || !planning.person.normalized ||
        (planning.type !== "home" && planning.type !== "worker")) continue;
    const cle = planning.person.normalized;
    if (!personnes.has(cle) || planning.type === typePrefere) {
      personnes.set(cle, planning.type);
    }
  }
  return personnes;
}

/**
 * Recherche une personne par nom normalisé, en distinguant inconnue et mauvais type.
 * @param {string} nomSaisi
 * @param {"home"|"worker"} typeAttendu
 * @param {Array<object>} plannings
 * @returns {{status: "found", person: object, plannings: Array<object>}|
 *           {status: "not-found"}|
 *           {status: "wrong-type", actualType: "home"|"worker"}}
 */
function findPerson(nomSaisi, typeAttendu, plannings) {
  const cible = normalizeName(nomSaisi);
  const listePersonnes = construireListePerson(plannings, typeAttendu);
  if (!listePersonnes.has(cible)) return { status: "not-found" };

  const correspondants = plannings.filter((planning) =>
    planning && planning.person && planning.person.normalized === cible,
  );
  const bonsTypes = correspondants.filter((planning) => planning.type === typeAttendu);
  if (bonsTypes.length === 0) {
    return { status: "wrong-type", actualType: listePersonnes.get(cible)  };
  }
  return { status: "found", person: bonsTypes[0].person, plannings: bonsTypes };
}

/**
 * Renvoie les plannings couvrant une semaine donnée.
 * @param {Array<object>} plannings
 * @param {number} semaine
 * @returns {Array<object>}
 */
function filtrerParSemaine(plannings, semaine) {
  return plannings.filter((planning) => planning.period &&
    planning.period.firstWeek <= semaine && semaine <= planning.period.lastWeek);
}

/**
 * Convertit un index de créneau (00:00 = 0) en heure HHhMM, par demi-heures.
 * @param {number} index
 * @returns {string}
 */
function formaterHeure(index) {
  const minutes = index * MINUTES_PAR_CRENEAU;
  const heures = Math.floor(minutes / 60);
  return `${String(heures).padStart(2, "0")}h${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Fusionne pour chaque jour les créneaux adjacents dont le texte est identique.
 * Les chaînes vides et « vide » sont considérées comme des cases vides.
 * @param {object} planning
 * @returns {Array<{day: string, dayIndex: number, start: number, end: number, text: string}>}
 */
function fusionnerInterventions(planning) {
  const resultat = [];
  for (let jour = 0; jour < JOURS.length; jour += 1) {
    let debut = null;
    let valeur = "";
    for (let index = 0; index <= planning.slots.length; index += 1) {
      const valeurLue = index < planning.slots.length ? (planning.slots[index][jour] || "") : "";
      const cellule = valeurLue === "vide" ? "" : valeurLue;
      if (cellule !== valeur) {
        if (valeur && debut !== null) {
          resultat.push({ day: JOURS[jour], dayIndex: jour, start: debut, end: index, text: valeur });
        }
        debut = cellule ? index : null;
        valeur = cellule;
      }
    }
  }
  return resultat;
}

/**
 * Filtre les interventions pour un jour demandé, sans tenir compte des accents/casse.
 * @param {Array<object>} interventions
 * @param {string|undefined} jour
 * @returns {Array<object>}
 */
function filtrerParJour(interventions, jour) {
  if (!jour) return interventions;
  const cible = normalizeName(jour);
  return interventions.filter((intervention) => normalizeName(intervention.day) === cible);
}

/**
 * Formate les interventions sous forme de liste.
 * @param {Array<object>} interventions
 * @returns {string}
 */
function formaterListe(interventions) {
  if (interventions.length === 0) return "No interventions for this week.";
  return interventions.map((item) =>
    `${item.day} ${formaterHeure(item.start)}–${formaterHeure(item.end)} ${item.text}`,
  ).join("\n");
}

/**
 * Formate une grille de 48 demi-heures par 7 jours.
 * @param {object} planning
 * @param {boolean} afficherVides
 * @param {string|undefined} jourFiltre
 * @returns {string}
 */
function formaterGrille(planning, afficherVides = false, jourFiltre) {
  const joursAffiches = jourFiltre ? JOURS.filter((jour) => normalizeName(jour) === normalizeName(jourFiltre)) : JOURS;
  const colonnes = joursAffiches.map((jour) => JOURS.indexOf(jour));
  const lignes = [`Heure | ${joursAffiches.join(" | ")}`, "------|" + joursAffiches.map(() => "------").join("|")];
  let nombre = 0;
  for (let index = 0; index < planning.slots.length; index += 1) {
    const cellules = colonnes.map((jour) => planning.slots[index][jour] || "");
    if (!afficherVides && cellules.every((cellule) => !cellule || cellule === "vide")) continue;
    nombre += 1;
    lignes.push(`${formaterHeure(index)} | ${cellules.map((cellule) => cellule === "vide" ? "" : cellule).join(" | ")}`);
  }
  if (nombre === 0) return `${lignes.join("\n")}\nNo time slots are filled in.`;
  return lignes.join("\n");
}

/**
 * Formate le planning selon les options de présentation destinées au CLI.
 * @param {object} planning
 * @param {{format?: "grid"|"list", full?: boolean, day?: string, week?: number}} [options]
 * @returns {string}
 */
function formaterPlanning(planning, options = {}) {
  const content = options.format === "list"
    ? formaterListe(filtrerParJour(fusionnerInterventions(planning), options.day))
    : formaterGrille(planning, Boolean(options.full), options.day);
  const week = options.week === undefined ? planning.period?.firstWeek : options.week;
  if (week === undefined) return content;
  const person = planning.person || {};
  const detail = person.address || person.role || planning.address || planning.role || "";
  const title = `Planning for ${person.raw || ""}${detail ? ` (${detail})` : ""} - Week ${week}`;
  return `${title}\n\n${content}`;
}

/**
 * Renvoie le nom normalisé d'un jour, ou null si la saisie est inconnue.
 * @param {string} saisie
 * @returns {string|null}
 */
function normaliserJour(saisie) {
  return JOURS.find((jour) => normalizeName(jour) === normalizeName(saisie)) || null;
}

/**
 * Consulte un planning sans produire d'affichage ni modifier le processus.
 * @param {string|string[]} chemins Fichier(s) PLA ou dossier(s) à valider.
 * @param {{person: string, type: "home"|"worker", week: number, strict?: boolean}} options
 * @returns {object} Résultat métier exploitable par le CLI.
 */
function consult(chemins, options) {
  const week = options && options.week;
  if (!Number.isInteger(week) || week < MIN_SEMAINE || week > MAX_SEMAINE) {
    return {
      ok: false,
      code: "INVALID_WEEK",
      message: "Week must be an integer between 1 and 53.",
      details: { week },
    };
  }

  const cheminsTableau = Array.isArray(chemins) ? chemins : [chemins];
  const report = validatePaths(cheminsTableau, { strict: Boolean(options && options.strict) });
  const plannings = collecterPlanningsValides(report);
  if (plannings.length === 0) {
    return {
      ok: false,
      code: "NO_VALID_FILE",
      message: "No valid, usable PLA file was found.",
      details: { anomalies: report.anomalies || [] },
    };
  }

  const recherche = findPerson(options.person, options.type, plannings);
  if (recherche.status === "not-found") {
    const connus = [...new Map(plannings
      .filter((planning) => planning.type === options.type && planning.person)
      .map((planning) => [planning.person.normalized, planning.person.raw]))
      .values()]
      .sort((a, b) => a.localeCompare(b, "en"));
    return {
      ok: false,
      code: "UNKNOWN_PERSON",
      message: `Unknown person: ${options.person}. Known people: ${connus.length ? connus.join(", ") : "none"}.`,
      details: { person: options.person, knownPeople: connus },
    };
  }
  if (recherche.status === "wrong-type") {
    const option = recherche.actualType === "home" ? "--client" : "--worker";
    return {
      ok: false,
      code: "WRONG_TYPE",
      message: `This person is a ${recherche.actualType}; use ${option}.`,
      details: { person: options.person, actualType: recherche.actualType },
    };
  }

  const planningsPersonne = recherche.plannings;
  const couverts = filtrerParSemaine(planningsPersonne, week);
  if (couverts.length === 0) {
    const periods = planningsPersonne.map((planning) => ({
      fileName: planning.source.fileName,
      firstWeek: planning.period.firstWeek,
      lastWeek: planning.period.lastWeek,
    }));
    const formatees = periods.map(({ fileName, firstWeek, lastWeek }) =>
      `${fileName} (S${firstWeek}${lastWeek === firstWeek ? "" : `_${lastWeek}`})`);
    return {
      ok: false,
      code: "NO_PERIOD",
      message: `No planning period covers week ${week}. Available periods: ${formatees.join(", ")}.`,
      details: { week, periods },
    };
  }
  if (couverts.length > 1) {
    return {
      ok: false,
      code: "MULTIPLE_FILES",
      message: `Multiple files cover week ${week}: ${couverts.map((planning) => planning.source.path).join(", ")} (C4 conflict).`,
      details: { week, files: couverts.map((planning) => planning.source.path) },
    };
  }

  const planning = couverts[0];
  return {
    ok: true,
    person: planning.person,
    type: planning.type,
    week,
    planning,
    interventions: fusionnerInterventions(planning),
  };
}

module.exports = {
  consult,
  findPerson,
  construireListePerson,
  collecterPlanningsValides,
  filtrerParSemaine,
  fusionnerInterventions,
  filtrerParJour,
  normaliserJour,
  formaterHeure,
  formaterListe,
  formaterGrille,
  formaterPlanning,
  JOURS,
};
