"use strict";

const fs = require("fs");

function parseIcsFile(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  return parseIcs(content);
}

function parseIcs(content) {
  const lines = unfoldLines(content);

  if (!lines.some((line) => line.text === "BEGIN:VCALENDAR")) {
    throw new Error("Invalid iCalendar file: BEGIN:VCALENDAR not found");
  }

  const events = [];
  const warnings = [];
  let currentEvent = null;

  for (const line of lines) {
    if (line.text === "BEGIN:VEVENT") {
      currentEvent = { line: line.number };
    } else if (line.text === "END:VEVENT") {
      if (currentEvent !== null) {
        events.push(currentEvent);
      }
      currentEvent = null;
    } else if (currentEvent !== null) {
      const property = parseProperty(line.text);
      if (property === null) {
        warnings.push(`Line ${line.number}: unreadable property "${line.text}"`);
      } else {
        currentEvent[property.name] = property;
      }
    }
  }

  if (events.length === 0) {
    warnings.push("No VEVENT found in the file");
  }
  return { events, warnings };
}

function unfoldLines(content) {
  const rawLines = content.split(/\r?\n/);
  const lines = [];

  rawLines.forEach((raw, index) => {
    const isContinuation = raw.startsWith(" ") || raw.startsWith("\t");
    if (isContinuation && lines.length > 0) {
      lines[lines.length - 1].text += raw.slice(1);
    } else if (raw.trim() !== "") {
      lines.push({ text: raw, number: index + 1 });
    }
  });
  return lines;
}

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

module.exports = { parseIcsFile, parseIcs, unfoldLines, parseProperty };