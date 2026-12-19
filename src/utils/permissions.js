"use strict";

const { forbidden, notFound, invalidRequest, needsClarification } = require("./errors");

const VALID_ROLES = new Set(["teen", "parent", "coach"]);

function normalizeNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// Fixes dataset issues like " aarav khanna" while preserving names like "Kiara D'Souza".
function normalizeStudentName(rawName) {
  if (typeof rawName !== "string") return "";
  return rawName
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^|\s)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

function authenticateCaller(store, rawCallerId, rawRole) {
  const callerId = normalizeNonEmptyString(rawCallerId);
  const role = normalizeNonEmptyString(rawRole);

  if (!callerId) {
    throw invalidRequest("caller_id must be a non-empty string.");
  }
  if (!role || !VALID_ROLES.has(role)) {
    throw invalidRequest("role must be one of: teen, parent, coach.");
  }

  let record = null;
  if (role === "teen") {
    record = store.readStudents().find((s) => s.student_id === callerId) || null;
  } else if (role === "parent") {
    record = store.readParents().find((p) => p.parent_id === callerId) || null;
  } else if (role === "coach") {
    record = store.readCoaches().find((c) => c.coach_id === callerId) || null;
  }

  // Never trust a caller-supplied role unless caller_id actually exists under that role.
  if (!record) {
    throw forbidden("Caller identity could not be verified for the specified role.");
  }

  return { callerId, role, record };
}

function canAccessStudent(caller, student) {
  if (!caller || !student) return false;

  if (caller.role === "teen") {
    return caller.callerId === student.student_id;
  }

  if (caller.role === "parent") {
    const parentListsStudent =
      Array.isArray(caller.record.student_ids) &&
      caller.record.student_ids.includes(student.student_id);
    const studentListsParent =
      Array.isArray(student.parent_ids) && student.parent_ids.includes(caller.callerId);
    return parentListsStudent && studentListsParent;
  }

  if (caller.role === "coach") {
    const coachListsStudent =
      Array.isArray(caller.record.student_ids) &&
      caller.record.student_ids.includes(student.student_id);
    return coachListsStudent && student.coach_id === caller.callerId;
  }

  return false;
}

function getAuthorizedStudents(store, caller) {
  return store.readStudents().filter((student) => canAccessStudent(caller, student));
}

function resolveAuthorizedStudent(store, caller, rawStudentId) {
  if (rawStudentId === undefined || rawStudentId === null) {
    const accessible = getAuthorizedStudents(store, caller);
    if (accessible.length > 1) {
      throw needsClarification(
        "Multiple students are linked to your account. Please specify student_id (call list_students to see valid IDs)."
      );
    }
    throw invalidRequest("student_id is required and must be a non-empty string.");
  }

  const normalized = normalizeNonEmptyString(rawStudentId);
  if (!normalized) {
    throw invalidRequest("student_id must be a non-empty string.");
  }

  const targetId = normalized.toUpperCase();
  const student = store.readStudents().find((s) => s.student_id.toUpperCase() === targetId);
  if (!student) {
    throw notFound("Student not found.");
  }

  if (!canAccessStudent(caller, student)) {
    throw forbidden("You do not have permission to access this student's records.");
  }

  return student;
}

function resolveAuthorizedSession(store, caller, rawSessionId) {
  const normalized = normalizeNonEmptyString(rawSessionId);
  if (!normalized) {
    throw invalidRequest("session_id is required and must be a non-empty string.");
  }

  const targetSessionId = normalized.toUpperCase();
  const sessions = store.readSessions();
  const session = sessions.find((s) => s.session_id.toUpperCase() === targetSessionId);
  if (!session) {
    throw notFound("Session not found.");
  }

  const student = store.readStudents().find((s) => s.student_id === session.student_id);
  if (!student || !canAccessStudent(caller, student)) {
    throw forbidden("You do not have permission to access this session.");
  }

  return { session, student, sessions };
}

function canViewInternalContent(caller) {
  return caller.role === "coach";
}

module.exports = {
  VALID_ROLES,
  normalizeNonEmptyString,
  normalizeStudentName,
  authenticateCaller,
  canAccessStudent,
  getAuthorizedStudents,
  resolveAuthorizedStudent,
  resolveAuthorizedSession,
  canViewInternalContent,
};
