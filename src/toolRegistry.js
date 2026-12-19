"use strict";

const listStudents = require("./tools/listStudents");
const getRoadmap = require("./tools/getRoadmap");
const listSessions = require("./tools/listSessions");
const getProgress = require("./tools/getProgress");
const searchFaqs = require("./tools/searchFaqs");
const rescheduleSession = require("./tools/rescheduleSession");
const escalateToCoach = require("./tools/escalateToCoach");
const logFeedback = require("./tools/logFeedback");

const TOOLS = [
  {
    name: "list_students",
    description:
      "Lists the students the authenticated caller is authorized to access (self for teens, linked children for parents, assigned students for coaches). Use this first whenever a caller refers to a student by first name, has multiple linked students, or when you need a valid student_id. Optional 'name' performs a case-insensitive substring match against authorized students only. Multiple students can share the same first name, so ask the caller to clarify if more than one student matches. Returns an empty list if none match.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: {
          type: "string",
          description:
            "Optional name filter (case-insensitive substring). Only searches students the caller can access.",
        },
      },
      required: [],
    },
    handler: listStudents,
  },
  {
    name: "get_roadmap",
    description:
      "Retrieves a student's personal roadmap with goals, milestones, statuses (done, in_progress, not_started), and due dates. Call this when asked about goals, remaining milestones, or programme progress plan. Requires student_id; call list_students first if unknown or ambiguous. Note: roadmap.updated_at may lag behind recent progress logs, so cross-check get_progress when answering whether a milestone is truly finished. Returns not_found if a newly joined student does not have a roadmap yet (do not invent goals) and forbidden if the caller lacks access.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        student_id: {
          type: "string",
          description: "The student ID (e.g. 'ST001'). Required.",
        },
      },
      required: ["student_id"],
    },
    handler: getRoadmap,
  },
  {
    name: "list_sessions",
    description:
      "Lists mentor sessions for an authorized student, sorted earliest first using the service reference clock (meta.json). Pass status='upcoming' for future scheduled sessions only (excludes cancelled and past-due sessions), status='past' for sessions before 'now' (including any whose status was not updated yet), or omit status to see all sessions including cancelled ones. Family callers (teen, parent) receive summary_for_family as 'summary' and never receive internal_note; coaches also receive internal_note. Requires student_id; returns needs_clarification if a multi-student caller omits it.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        student_id: {
          type: "string",
          description: "The student ID (e.g. 'ST001'). Required.",
        },
        status: {
          type: "string",
          enum: ["upcoming", "past"],
          description:
            "Optional filter: 'upcoming' (future scheduled only), 'past' (before current reference time), or omit for all sessions.",
        },
      },
      required: ["student_id"],
    },
    handler: listSessions,
  },
  {
    name: "get_progress",
    description:
      "Returns dated progress log entries for an authorized student, sorted earliest first. Optional 'from' and 'to' parameters filter inclusively in strict YYYY-MM-DD format. Source dates are normalized to YYYY-MM-DD even when stored as DD/MM/YYYY. Returns an empty entries list if no logs exist in the range (do not fabricate progress). Returns invalid_request for malformed dates or when 'from' is after 'to', forbidden if unauthorized, and not_found if the student does not exist.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        student_id: {
          type: "string",
          description: "The student ID (e.g. 'ST001'). Required.",
        },
        from: {
          type: "string",
          description: "Optional inclusive start date in YYYY-MM-DD format (e.g. '2026-11-01').",
        },
        to: {
          type: "string",
          description: "Optional inclusive end date in YYYY-MM-DD format (e.g. '2026-12-21').",
        },
      },
      required: ["student_id"],
    },
    handler: getProgress,
  },
  {
    name: "search_faqs",
    description:
      "Searches Alcovia programme FAQs for policies and general answers (session length, rescheduling rules, refunds, winter break, workshops, support hours, etc.). Automatically selects only the most recently updated entry when duplicate questions exist and restricts internal-only FAQs to coaches. When no relevant FAQ matches, returns an empty results array with a message—do NOT guess or invent a policy when results is empty. Returns invalid_request if query is missing or blank.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          description: "Natural-language question or keywords to search (e.g. 'how long is a mentor session').",
        },
      },
      required: ["query"],
    },
    handler: searchFaqs,
  },
  {
    name: "reschedule_session",
    description:
      "Moves an existing future scheduled session to a new date and time and persists the change to sessions.json and actions_log.jsonl. Before calling, confirm the exact session_id (via list_sessions) and the exact requested datetime with timezone offset (e.g. '2026-12-28T17:30:00+05:30'). Enforces authorization via the session's student, rejects completed/cancelled/past sessions, paused students, sessions less than 12 hours away, winter break dates (30 Dec–3 Jan IST), >3 reschedules per student per month, and mentor or student time conflicts. Returns needs_clarification if new_datetime omits time or timezone offset.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        session_id: {
          type: "string",
          description: "The session ID to move (e.g. 'S005'). Required.",
        },
        new_datetime: {
          type: "string",
          description:
            "New start time as an ISO-8601 datetime including timezone offset (e.g. '2026-12-28T17:30:00+05:30'). Required.",
        },
      },
      required: ["session_id", "new_datetime"],
    },
    handler: rescheduleSession,
  },
  {
    name: "escalate_to_coach",
    description:
      "Creates an internal escalation task routed to the authorized student's assigned coach and records it in actions_log.jsonl (sends no external messages). Use this when human coach follow-up is needed—for example mentor change requests, pausing the programme, scheduling issues, wellbeing concerns, billing disputes, or unresolved complaints. The coach_id is always resolved from the dataset, never supplied by the caller. Requires student_id, reason (concise label such as 'mentor_change', 'wellbeing', 'schedule_conflict', 'billing', or 'other'), and summary.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        student_id: {
          type: "string",
          description: "The student ID the escalation concerns (e.g. 'ST009'). Required.",
        },
        reason: {
          type: "string",
          description:
            "Short category or reason for the escalation (max 100 chars, e.g. 'mentor_change', 'wellbeing', 'billing', 'pause_request', 'other'). Required.",
        },
        summary: {
          type: "string",
          description:
            "Clear factual summary for the coach explaining what happened and what the caller asked for (max 2000 chars). Required.",
        },
      },
      required: ["student_id", "reason", "summary"],
    },
    handler: escalateToCoach,
  },
  {
    name: "log_feedback",
    description:
      "Records programme feedback or a complaint about an authorized student's experience into actions_log.jsonl (sends no external messages). Use this when a teen, parent, or coach shares feedback about a workshop, mentor, session, or the app. If the issue also requires urgent action or a coach reply, consider calling escalate_to_coach as well. Requires student_id and non-empty feedback text.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        student_id: {
          type: "string",
          description: "The student ID the feedback relates to (e.g. 'ST010'). Required.",
        },
        text: {
          type: "string",
          description: "Verbatim or clearly summarized feedback or complaint text (max 2000 chars). Required.",
        },
      },
      required: ["student_id", "text"],
    },
    handler: logFeedback,
  },
];

const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

function getToolDefinitions() {
  return TOOLS.map(({ name, description, input_schema }) => ({
    name,
    description,
    input_schema,
  }));
}

function getToolByName(name) {
  return TOOL_MAP.get(name) || null;
}

module.exports = {
  getToolDefinitions,
  getToolByName,
};
