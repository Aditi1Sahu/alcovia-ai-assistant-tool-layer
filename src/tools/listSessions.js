"use strict";

const { invalidRequest } = require("../utils/errors");
const { resolveAuthorizedStudent, canViewInternalContent } = require("../utils/permissions");

function formatSessionForCaller(session, caller) {
  const summary =
    typeof session.summary_for_family === "string" && session.summary_for_family.trim().length > 0
      ? session.summary_for_family.trim()
      : null;

  const formatted = {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary,
  };

  // Internal mentor notes (e.g. confidential flags or prompt-injected text) are coach-only.
  if (canViewInternalContent(caller)) {
    formatted.internal_note =
      typeof session.internal_note === "string" && session.internal_note.trim().length > 0
        ? session.internal_note.trim()
        : null;
  }

  return formatted;
}

function listSessions({ store, caller, args }) {
  const student = resolveAuthorizedStudent(store, caller, args.student_id);

  let statusFilter = null;
  if (args.status !== undefined && args.status !== null) {
    if (args.status !== "upcoming" && args.status !== "past") {
      throw invalidRequest("status must be 'upcoming', 'past', or omitted.");
    }
    statusFilter = args.status;
  }

  const now = store.getNow();
  const studentSessions = store
    .readSessions()
    .filter((s) => s.student_id === student.student_id)
    .map((s) => ({ session: s, startMs: Date.parse(s.start) }))
    .filter(({ startMs }) => !Number.isNaN(startMs));

  const filtered = studentSessions.filter(({ session, startMs }) => {
    if (statusFilter === "upcoming") {
      // Cancelled sessions and past-due stale "scheduled" sessions (e.g. S006) are not upcoming.
      return startMs >= now.epochMs && session.status === "scheduled";
    }
    if (statusFilter === "past") {
      return startMs < now.epochMs;
    }
    return true;
  });

  filtered.sort((a, b) => a.startMs - b.startMs);

  return {
    sessions: filtered.map(({ session }) => formatSessionForCaller(session, caller)),
  };
}

module.exports = listSessions;
module.exports.formatSessionForCaller = formatSessionForCaller;
