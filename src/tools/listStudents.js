"use strict";

const { invalidRequest } = require("../utils/errors");
const { getAuthorizedStudents, normalizeStudentName } = require("../utils/permissions");

function listStudents({ store, caller, args }) {
  let nameFilter = null;
  if (args.name !== undefined && args.name !== null) {
    if (typeof args.name !== "string") {
      throw invalidRequest("name must be a string when provided.");
    }
    const normalized = args.name.trim().replace(/\s+/g, " ").toLowerCase();
    if (normalized.length > 0) {
      nameFilter = normalized;
    }
  }

  const authorized = getAuthorizedStudents(store, caller);
  const filtered = nameFilter
    ? authorized.filter((student) =>
        normalizeStudentName(student.name).toLowerCase().includes(nameFilter)
      )
    : authorized;

  const students = filtered.map((student) => ({
    student_id: student.student_id,
    name: normalizeStudentName(student.name),
    grade: student.grade,
    coach_id: student.coach_id,
    status: student.status,
  }));

  return { students };
}

module.exports = listStudents;
