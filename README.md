# Alcovia AI Assistant Tool Layer

A backend HTTP service exposing eight permission-checked tools for teens, parents, and coaches. Built using Node.js, Express, JSON file storage, and Node's built-in testing framework.

## Setup

```bash
npm install
npm start
```

Server runs at `http://localhost:3000`.

Run automated tests:

```bash
npm test
```

## API Endpoints

- `GET /` – Health check.
- `GET /tools` – Lists all eight tools with descriptions and JSON input schemas.
- `POST /tools/:toolName` – Executes a tool.
- `POST /reset` – Restores original data and clears the action log.

### Available Tools

1. `list_students`
2. `get_roadmap`
3. `list_sessions`
4. `get_progress`
5. `search_faqs`
6. `reschedule_session`
7. `escalate_to_coach`
8. `log_feedback`

Request format:

```json
{
  "caller_id": "P007",
  "role": "parent",
  "args": {}
}
```

Responses use `{ "ok": true, "data": {} }` for success and a structured error object for failures.

## Authorization and Security

- Caller identity is validated against the dataset and claimed role.
- Teens can access only their own records.
- Parents can access only linked students.
- Coaches can access only assigned students.
- Relationship checks are bidirectional.
- Internal notes and internal-only FAQs are restricted to coaches.
- Escalations are routed using the student's assigned coach.
- Unauthorized access is rejected before exposing private records.

## Dataset Findings and Implementation Decisions

- Uses `meta.json` as the reference clock (`2026-12-21T10:00:00+05:30`), not the system clock.
- Handles mixed timezones and stale or cancelled sessions.
- Deduplicates repeated session IDs.
- Normalizes mixed progress date formats and student ID casing.
- Uses the latest version of duplicate FAQs.
- Restricts winter-break rescheduling (30 December–3 January).
- Preserves conflicting roadmap and progress records without inventing information.
- Returns clarification errors for ambiguous requests.
- Uses sequential mutation handling and atomic JSON writes.
- Records actions locally; no external messages are sent.

## Testing

Automated tests cover all eight tool contracts, permissions, privacy, validation, date handling, rescheduling restrictions, persistence, concurrency, and reset functionality.

**Latest test result:** 14 passed, 0 failed.