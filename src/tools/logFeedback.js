"use strict";

const { invalidRequest } = require("../utils/errors");
const { resolveAuthorizedStudent, normalizeNonEmptyString } = require("../utils/permissions");

function logFeedback({ store, caller, args }) {
  return store.runExclusive(() => {
    const student = resolveAuthorizedStudent(store, caller, args.student_id);

    const text = normalizeNonEmptyString(args.text);
    if (!text || text.length > 2000) {
      throw invalidRequest("text is required and must be a non-empty string (max 2000 characters).");
    }

    const now = store.getNow();
    const existingLog = store.readActionsLog();
    const feedbackId = store.nextActionId("FB", "feedback_id", existingLog);

    store.appendActionLog({
      timestamp: now.raw,
      action: "log_feedback",
      feedback_id: feedbackId,
      caller_id: caller.callerId,
      role: caller.role,
      student_id: student.student_id,
      text,
    });

    return {
      feedback: {
        feedback_id: feedbackId,
        student_id: student.student_id,
      },
    };
  });
}

module.exports = logFeedback;
