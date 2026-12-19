"use strict";

const { invalidRequest, needsClarification } = require("../utils/errors");
const {
  parseStrictIsoDateTime,
  formatEpochAsIstIso,
  getIstDateParts,
  isWinterBreakDate,
} = require("../utils/dates");
const { resolveAuthorizedSession } = require("../utils/permissions");
const { formatSessionForCaller } = require("./listSessions");

const MIN_NOTICE_MS = 12 * 60 * 60 * 1000; // FAQ F017 (updated 2026-09-01): 12 hours' notice.
const MAX_RESCHEDULES_PER_MONTH = 3; // FAQ F017 (updated 2026-09-01): 3 reschedules/month.

function rescheduleSession({ store, caller, args }) {
  return store.runExclusive(() => {
    // Check session existence and caller permission BEFORE validating dates or revealing constraints.
    const { session, student, sessions } = resolveAuthorizedSession(store, caller, args.session_id);

    const parsedNew = parseStrictIsoDateTime(args.new_datetime);
    if (parsedNew.status === "missing_time") {
      throw needsClarification(
        "new_datetime must include a time and timezone offset (e.g. 2026-12-28T17:30:00+05:30)."
      );
    }
    if (parsedNew.status === "missing_timezone") {
      throw needsClarification(
        "new_datetime must include a timezone offset such as +05:30 or Z (e.g. 2026-12-28T17:30:00+05:30)."
      );
    }
    if (parsedNew.status !== "ok") {
      throw invalidRequest(
        "new_datetime must be a valid ISO-8601 datetime with timezone offset (e.g. 2026-12-28T17:30:00+05:30)."
      );
    }

    if (student.status === "paused") {
      throw invalidRequest("Sessions cannot be rescheduled while the student's programme is paused.");
    }

    if (session.status !== "scheduled") {
      throw invalidRequest(`Only scheduled sessions can be rescheduled (current status: ${session.status}).`);
    }

    const now = store.getNow();
    const currentStartMs = Date.parse(session.start);
    const newStartMs = parsedNew.epochMs;

    if (currentStartMs < now.epochMs) {
      throw invalidRequest("Cannot reschedule a session that is already in the past.");
    }

    if (currentStartMs - now.epochMs < MIN_NOTICE_MS) {
      throw invalidRequest(
        "Sessions require at least 12 hours' notice to reschedule under the current policy."
      );
    }

    if (newStartMs <= now.epochMs) {
      throw invalidRequest("new_datetime must be in the future.");
    }

    if (isWinterBreakDate(newStartMs)) {
      throw invalidRequest(
        "Cannot reschedule into the winter break (30 December to 3 January IST)."
      );
    }

    const currentMonth = getIstDateParts(now.epochMs).monthString;
    const actionLog = store.readActionsLog();
    const monthlyReschedules = actionLog.filter((entry) => {
      if (entry.action !== "reschedule_session") return false;
      if (entry.student_id !== student.student_id) return false;
      const entryMs = Date.parse(entry.timestamp);
      if (Number.isNaN(entryMs)) return false;
      return getIstDateParts(entryMs).monthString === currentMonth;
    }).length;

    if (monthlyReschedules >= MAX_RESCHEDULES_PER_MONTH) {
      throw invalidRequest(
        `Monthly reschedule limit reached (${MAX_RESCHEDULES_PER_MONTH} reschedules per student per month).`
      );
    }

    const durationMs = Number(session.duration_min || 45) * 60 * 1000;
    const newEndMs = newStartMs + durationMs;

    for (const other of sessions) {
      if (other.session_id === session.session_id) continue;
      if (other.status !== "scheduled") continue;

      const otherStartMs = Date.parse(other.start);
      const otherEndMs = otherStartMs + Number(other.duration_min || 45) * 60 * 1000;
      const overlaps = newStartMs < otherEndMs && otherStartMs < newEndMs;
      if (!overlaps) continue;

      // Never leak the other student's identity or details on a mentor conflict.
      if (other.mentor_id === session.mentor_id) {
        throw invalidRequest("The mentor is not available at the requested time.");
      }
      if (other.student_id === session.student_id) {
        throw invalidRequest("The student already has another session scheduled at that time.");
      }
    }

    const oldStart = session.start;
    const newStartFormatted = formatEpochAsIstIso(newStartMs);
    const updatedSessions = sessions.map((item) =>
      item.session_id === session.session_id
        ? { ...item, start: newStartFormatted }
        : item
    );
    const updatedSession = updatedSessions.find((item) => item.session_id === session.session_id);

    store.saveSessions(updatedSessions);
    store.appendActionLog({
      timestamp: now.raw,
      action: "reschedule_session",
      caller_id: caller.callerId,
      role: caller.role,
      student_id: student.student_id,
      session_id: session.session_id,
      old_start: oldStart,
      new_start: newStartFormatted,
    });

    return {
      session: formatSessionForCaller(updatedSession, caller),
    };
  });
}

module.exports = rescheduleSession;
