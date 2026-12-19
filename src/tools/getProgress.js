"use strict";

const { invalidRequest } = require("../utils/errors");
const { parseStrictDateOnly, normalizeProgressDate } = require("../utils/dates");
const { resolveAuthorizedStudent } = require("../utils/permissions");

function getProgress({ store, caller, args }) {
  const student = resolveAuthorizedStudent(store, caller, args.student_id);

  let fromDate = null;
  if (args.from !== undefined && args.from !== null) {
    fromDate = parseStrictDateOnly(args.from);
    if (!fromDate) {
      throw invalidRequest("'from' must be a valid date in YYYY-MM-DD format.");
    }
  }

  let toDate = null;
  if (args.to !== undefined && args.to !== null) {
    toDate = parseStrictDateOnly(args.to);
    if (!toDate) {
      throw invalidRequest("'to' must be a valid date in YYYY-MM-DD format.");
    }
  }

  if (fromDate && toDate && fromDate > toDate) {
    throw invalidRequest("'from' date cannot be after 'to' date.");
  }

  const targetStudentId = student.student_id.toUpperCase();
  const entries = store
    .readProgressLogs()
    .filter((entry) => typeof entry.student_id === "string" && entry.student_id.toUpperCase() === targetStudentId)
    .map((entry) => ({
      log_id: entry.log_id,
      student_id: student.student_id,
      date: normalizeProgressDate(entry.date),
      text: entry.text,
    }))
    .filter((entry) => entry.date !== null)
    .filter((entry) => {
      if (fromDate && entry.date < fromDate) return false;
      if (toDate && entry.date > toDate) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.log_id.localeCompare(b.log_id);
    });

  return { entries };
}

module.exports = getProgress;
