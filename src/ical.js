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
// 5. API publique
// ----------------------------------------------------------------------------

module.exports = {
  unfoldLines,
  parseProperty,
  parseIcsContent,
  parseIcsFile,
};