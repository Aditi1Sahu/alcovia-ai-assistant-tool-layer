"use strict";

const { invalidRequest, notFound } = require("../utils/errors");
const { resolveAuthorizedStudent, normalizeNonEmptyString } = require("../utils/permissions");

function escalateToCoach({ store, caller, args }) {
  return store.runExclusive(() => {
    const student = resolveAuthorizedStudent(store, caller, args.student_id);

    const reason = normalizeNonEmptyString(args.reason);
    if (!reason || reason.length > 100) {
      throw invalidRequest("reason is required and must be a non-empty string (max 100 characters).");
    }

    const summary = normalizeNonEmptyString(args.summary);
    if (!summary || summary.length > 2000) {
      throw invalidRequest("summary is required and must be a non-empty string (max 2000 characters).");
    }

    // Escalation always routes to the student's actual assigned coach from the dataset.
    const coach = store.readCoaches().find((c) => c.coach_id === student.coach_id);
    if (!coach) {
      throw notFound(`Assigned coach not found for student ${student.student_id}.`);
    }

    const now = store.getNow();
    const existingLog = store.readActionsLog();
    const taskId = store.nextActionId("T", "task_id", existingLog);

    store.appendActionLog({
      timestamp: now.raw,
      action: "escalate_to_coach",
      task_id: taskId,
      caller_id: caller.callerId,
      role: caller.role,
      student_id: student.student_id,
      coach_id: coach.coach_id,
      reason,
      summary,
    });

    return {
      task: {
        task_id: taskId,
        student_id: student.student_id,
        coach_id: coach.coach_id,
        reason,
      },
    };
  });
}

module.exports = escalateToCoach;
