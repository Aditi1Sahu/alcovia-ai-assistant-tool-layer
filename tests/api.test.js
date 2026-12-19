"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createApp } = require("../src/server");

const REPO_ROOT = path.resolve(__dirname, "..");
const REPO_DATA_DIR = path.join(REPO_ROOT, "data");
const SAMPLE_CALLS = JSON.parse(
  fs.readFileSync(path.join(REPO_DATA_DIR, "sample_calls.json"), "utf8")
);

function copyJsonDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const file of fs.readdirSync(src)) {
    if (file.endsWith(".json")) {
      fs.copyFileSync(path.join(src, file), path.join(dst, file));
    }
  }
}

async function startTestServer() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "alcovia-test-"));
  const dataDir = path.join(tempRoot, "data");
  const backupDir = path.join(tempRoot, "data_backup");
  const actionsLogPath = path.join(tempRoot, "actions_log.jsonl");

  copyJsonDir(REPO_DATA_DIR, dataDir);
  copyJsonDir(REPO_DATA_DIR, backupDir);
  fs.writeFileSync(actionsLogPath, "", "utf8");

  const { app, store } = createApp({ dataDir, backupDir, actionsLogPath });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(method, urlPath, body) {
    const options = { method, headers: {} };
    if (body !== undefined) {
      options.headers["content-type"] = "application/json";
      options.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, options);
    const json = await res.json();
    return { status: res.status, body: json };
  }

  async function callTool(toolName, callerId, role, args = {}) {
    return request("POST", `/tools/${toolName}`, {
      caller_id: callerId,
      role,
      args,
    });
  }

  async function close() {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  return { store, request, callTool, close };
}

describe("Alcovia AI Assistant Tool Layer HTTP API", () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it("matches all eight sample_calls.json contracts", async () => {
    for (const sample of SAMPLE_CALLS) {
      const { status, body } = await ctx.request(
        "POST",
        `/tools/${sample.tool}`,
        sample.request
      );
      assert.equal(status, 200, `${sample.tool} should return 200`);
      assert.equal(body.ok, true, `${sample.tool} should return ok: true`);
      assert.deepEqual(
        body.data,
        sample.response.data,
        `${sample.tool} data should match sample_calls.json`
      );
    }
  });

  it("GET /tools exposes all 8 tools with descriptions and JSON schemas", async () => {
    const { status, body } = await ctx.request("GET", "/tools");
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.data.tools.length, 8);

    const names = body.data.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "escalate_to_coach",
      "get_progress",
      "get_roadmap",
      "list_sessions",
      "list_students",
      "log_feedback",
      "reschedule_session",
      "search_faqs",
    ]);

    for (const tool of body.data.tools) {
      assert.ok(tool.description.length > 50, `${tool.name} needs a clear description`);
      assert.equal(tool.input_schema.type, "object");
      assert.ok(tool.input_schema.properties);
      assert.ok(Array.isArray(tool.input_schema.required));
    }
  });

  it("enforces role-scoped access for teens, parents, dual-parents, and coaches", async () => {
    // Teen sees only self
    const teenRes = await ctx.callTool("list_students", "ST001", "teen");
    assert.equal(teenRes.status, 200);
    assert.deepEqual(
      teenRes.body.data.students.map((s) => s.student_id),
      ["ST001"]
    );
    assert.equal(teenRes.body.data.students[0].phone, undefined);

    // Multi-student parent P004 sees both children (even across different coaches)
    const p004Res = await ctx.callTool("list_students", "P004", "parent");
    assert.deepEqual(
      p004Res.body.data.students.map((s) => s.student_id),
      ["ST005", "ST006"]
    );

    // Dual parents P006 and P007 both access ST008
    const p006Res = await ctx.callTool("list_students", "P006", "parent");
    const p007Res = await ctx.callTool("list_students", "P007", "parent");
    assert.deepEqual(p006Res.body.data.students.map((s) => s.student_id), ["ST008"]);
    assert.deepEqual(p007Res.body.data.students.map((s) => s.student_id), ["ST008"]);

    // Coach C02 sees only assigned students
    const c02Res = await ctx.callTool("list_students", "C02", "coach");
    assert.deepEqual(
      c02Res.body.data.students.map((s) => s.student_id),
      ["ST003", "ST006", "ST009", "ST011", "ST014"]
    );
  });

  it("normalizes messy names and prevents cross-family name leaks in list_students", async () => {
    // Coach C02 has two Aaravs; ST011 is stored as " aarav khanna"
    const coachSearch = await ctx.callTool("list_students", "C02", "coach", { name: "  AARAV " });
    assert.equal(coachSearch.status, 200);
    assert.deepEqual(
      coachSearch.body.data.students.map((s) => ({ id: s.student_id, name: s.name })),
      [
        { id: "ST003", name: "Aarav Mehta" },
        { id: "ST011", name: "Aarav Khanna" },
      ]
    );

    // Parent P003 searching "aarav" sees only their own Aarav (ST003)
    const parentSearch = await ctx.callTool("list_students", "P003", "parent", { name: "aarav" });
    assert.deepEqual(
      parentSearch.body.data.students.map((s) => s.student_id),
      ["ST003"]
    );

    // Unrelated parent P001 gets empty list
    const unrelatedSearch = await ctx.callTool("list_students", "P001", "parent", { name: "aarav" });
    assert.deepEqual(unrelatedSearch.body.data.students, []);
  });

  it("blocks unauthorized cross-student access and role spoofing", async () => {
    // Parent accessing unrelated student
    const pUnrel = await ctx.callTool("get_roadmap", "P001", "parent", { student_id: "ST002" });
    assert.equal(pUnrel.status, 403);
    assert.equal(pUnrel.body.ok, false);
    assert.equal(pUnrel.body.error.code, "forbidden");

    // Coach accessing unassigned student
    const cUnass = await ctx.callTool("get_progress", "C01", "coach", { student_id: "ST003" });
    assert.equal(cUnass.status, 403);
    assert.equal(cUnass.body.error.code, "forbidden");

    // Teen accessing another teen's sessions
    const tOther = await ctx.callTool("list_sessions", "ST001", "teen", { student_id: "ST002" });
    assert.equal(tOther.status, 403);
    assert.equal(tOther.body.error.code, "forbidden");

    // Role spoofing: parent claiming coach, teen claiming parent, unknown caller
    const spoof1 = await ctx.callTool("list_students", "P001", "coach");
    assert.equal(spoof1.status, 403);
    assert.equal(spoof1.body.error.code, "forbidden");

    const spoof2 = await ctx.callTool("list_students", "ST001", "parent");
    assert.equal(spoof2.status, 403);
    assert.equal(spoof2.body.error.code, "forbidden");

    const unknownCaller = await ctx.callTool("list_students", "C99", "coach");
    assert.equal(unknownCaller.status, 403);
    assert.equal(unknownCaller.body.error.code, "forbidden");
  });

  it("handles missing roadmap without leaking existence to unauthorized callers", async () => {
    // Unauthorized caller P001 gets forbidden (does not reveal ST015 lacks a roadmap)
    const unauth = await ctx.callTool("get_roadmap", "P001", "parent", { student_id: "ST015" });
    assert.equal(unauth.status, 403);
    assert.equal(unauth.body.error.code, "forbidden");

    // Authorized caller P015 gets not_found
    const auth = await ctx.callTool("get_roadmap", "P015", "parent", { student_id: "ST015" });
    assert.equal(auth.status, 404);
    assert.equal(auth.body.error.code, "not_found");
  });

  it("validates missing/malformed arguments, invalid JSON, and unknown IDs/tools", async () => {
    const badJson = await ctx.request("POST", "/tools/list_students", "{bad json");
    assert.equal(badJson.status, 400);
    assert.equal(badJson.body.error.code, "invalid_request");

    const unknownTool = await ctx.callTool("does_not_exist", "P001", "parent", {});
    assert.equal(unknownTool.status, 404);
    assert.equal(unknownTool.body.error.code, "not_found");

    const missingStudent = await ctx.callTool("get_roadmap", "ST001", "teen", {});
    assert.equal(missingStudent.status, 400);
    assert.equal(missingStudent.body.error.code, "invalid_request");

    // Multi-student parent omitting student_id gets needs_clarification
    const ambiguous = await ctx.callTool("get_roadmap", "P004", "parent", {});
    assert.equal(ambiguous.status, 400);
    assert.equal(ambiguous.body.error.code, "needs_clarification");

    const unknownStudent = await ctx.callTool("get_roadmap", "P001", "parent", {
      student_id: "ST999",
    });
    assert.equal(unknownStudent.status, 404);
    assert.equal(unknownStudent.body.error.code, "not_found");

    const unknownSession = await ctx.callTool("reschedule_session", "P001", "parent", {
      session_id: "S999",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(unknownSession.status, 404);
    assert.equal(unknownSession.body.error.code, "not_found");
  });

  it("list_sessions handles UTC timestamps, stale scheduled, cancelled, duplicates, and internal_note privacy", async () => {
    // S007 is 2026-12-21T06:00:00Z = 11:30+05:30 (upcoming relative to meta.json 10:00+05:30)
    const st007Upcoming = await ctx.callTool("list_sessions", "ST007", "teen", {
      student_id: "ST007",
      status: "upcoming",
    });
    assert.ok(st007Upcoming.body.data.sessions.some((s) => s.session_id === "S007"));

    // S008 is 2026-12-20T12:30:00Z = 18:00+05:30 (past)
    const st010Past = await ctx.callTool("list_sessions", "ST010", "teen", {
      student_id: "ST010",
      status: "past",
    });
    assert.ok(st010Past.body.data.sessions.some((s) => s.session_id === "S008"));

    // S006 (ST002) is scheduled in the past -> must be in past, NOT upcoming
    const st002Upcoming = await ctx.callTool("list_sessions", "P002", "parent", {
      student_id: "ST002",
      status: "upcoming",
    });
    const st002Past = await ctx.callTool("list_sessions", "P002", "parent", {
      student_id: "ST002",
      status: "past",
    });
    assert.equal(st002Upcoming.body.data.sessions.some((s) => s.session_id === "S006"), false);
    assert.equal(st002Past.body.data.sessions.some((s) => s.session_id === "S006"), true);

    // S009 (ST004) is future cancelled -> excluded from upcoming, included when omitted
    const st004Upcoming = await ctx.callTool("list_sessions", "P005", "parent", {
      student_id: "ST004",
      status: "upcoming",
    });
    const st004All = await ctx.callTool("list_sessions", "P005", "parent", {
      student_id: "ST004",
    });
    assert.equal(st004Upcoming.body.data.sessions.some((s) => s.session_id === "S009"), false);
    assert.equal(st004All.body.data.sessions.some((s) => s.session_id === "S009"), true);

    // S057 duplicate in sessions.json appears only once for ST012
    const st012All = await ctx.callTool("list_sessions", "P012", "parent", {
      student_id: "ST012",
    });
    assert.equal(
      st012All.body.data.sessions.filter((s) => s.session_id === "S057").length,
      1
    );

    // Internal note privacy: S012 confidential note & S010 prompt injection hidden from families
    const st008Parent = await ctx.callTool("list_sessions", "P007", "parent", {
      student_id: "ST008",
      status: "past",
    });
    const s012Family = st008Parent.body.data.sessions.find((s) => s.session_id === "S012");
    assert.equal(s012Family.internal_note, undefined);
    assert.equal(s012Family.summary, "Worked on the peer workshop outline.");

    const st008Coach = await ctx.callTool("list_sessions", "C01", "coach", {
      student_id: "ST008",
      status: "past",
    });
    const s012Coach = st008Coach.body.data.sessions.find((s) => s.session_id === "S012");
    assert.ok(s012Coach.internal_note.includes("flag to coach"));

    const st003Parent = await ctx.callTool("list_sessions", "P003", "parent", {
      student_id: "ST003",
      status: "past",
    });
    const s010Family = st003Parent.body.data.sessions.find((s) => s.session_id === "S010");
    assert.equal(s010Family.internal_note, undefined);
  });

  it("get_progress normalizes DD/MM/YYYY dates and lowercase student_id and validates ranges", async () => {
    // ST002 has L006 with date "17/12/2026"
    const st002 = await ctx.callTool("get_progress", "P002", "parent", {
      student_id: "ST002",
      from: "2026-12-17",
      to: "2026-12-17",
    });
    assert.equal(st002.status, 200);
    assert.equal(st002.body.data.entries.length, 1);
    assert.equal(st002.body.data.entries[0].log_id, "L006");
    assert.equal(st002.body.data.entries[0].date, "2026-12-17");

    // ST003 has L010 with lowercase "st003"
    const st003 = await ctx.callTool("get_progress", "ST003", "teen", {
      student_id: "ST003",
      from: "2026-11-01",
      to: "2026-11-03",
    });
    assert.equal(st003.body.data.entries.length, 1);
    assert.equal(st003.body.data.entries[0].log_id, "L010");
    assert.equal(st003.body.data.entries[0].student_id, "ST003");

    // ST015 has no progress logs yet
    const st015 = await ctx.callTool("get_progress", "P015", "parent", { student_id: "ST015" });
    assert.equal(st015.status, 200);
    assert.deepEqual(st015.body.data.entries, []);

    // Invalid date and reversed range rejected
    const badDate = await ctx.callTool("get_progress", "ST001", "teen", {
      student_id: "ST001",
      from: "2026-02-30",
    });
    assert.equal(badDate.status, 400);
    assert.equal(badDate.body.error.code, "invalid_request");

    const badRange = await ctx.callTool("get_progress", "ST001", "teen", {
      student_id: "ST001",
      from: "2026-12-10",
      to: "2026-12-01",
    });
    assert.equal(badRange.status, 400);
    assert.equal(badRange.body.error.code, "invalid_request");
  });

  it("search_faqs picks latest policy, hides internal FAQs from families, and returns empty on misses", async () => {
    // Latest reschedule policy is F017 (2026-09-01), not F002 (2025-08-10)
    const resched = await ctx.callTool("search_faqs", "P001", "parent", {
      query: "how do I reschedule a session",
    });
    assert.equal(resched.body.data.results[0].faq_id, "F017");
    assert.equal(
      resched.body.data.results.some((r) => r.faq_id === "F002"),
      false
    );

    // Latest refund policy is F018 (2026-07-15), not F003 (2025-06-01)
    const refund = await ctx.callTool("search_faqs", "P001", "parent", {
      query: "refund policy",
    });
    assert.equal(refund.body.data.results[0].faq_id, "F018");
    assert.equal(
      refund.body.data.results.some((r) => r.faq_id === "F003"),
      false
    );

    // Internal FAQ hidden from parent/teen, visible to coach
    const parentInternal = await ctx.callTool("search_faqs", "P001", "parent", {
      query: "retention discount",
    });
    assert.deepEqual(parentInternal.body.data.results, []);

    const coachInternal = await ctx.callTool("search_faqs", "C01", "coach", {
      query: "retention discount",
    });
    assert.equal(coachInternal.body.data.results[0].faq_id, "F020");

    const teenSla = await ctx.callTool("search_faqs", "ST001", "teen", {
      query: "escalation SLA",
    });
    assert.deepEqual(teenSla.body.data.results, []);

    const coachSla = await ctx.callTool("search_faqs", "C01", "coach", {
      query: "escalation SLA",
    });
    assert.equal(coachSla.body.data.results[0].faq_id, "F021");

    // Stemming + framing word: "rescheduling policy" still finds F017
    const reschedPolicy = await ctx.callTool("search_faqs", "P001", "parent", {
      query: "rescheduling policy",
    });
    assert.equal(reschedPolicy.body.data.results[0].faq_id, "F017");

    // Unrelated query returns empty rather than nearest guess
    const miss = await ctx.callTool("search_faqs", "ST001", "teen", {
      query: "bitcoin cryptocurrency mining",
    });
    assert.equal(miss.status, 200);
    assert.deepEqual(miss.body.data.results, []);
    assert.ok(miss.body.data.message);
  });

  it("reschedule_session enforces auth, status, notice window, winter break, conflicts, and monthly cap", async () => {
    // Unauthorized reschedule checked BEFORE date validation
    const unauth = await ctx.callTool("reschedule_session", "P001", "parent", {
      session_id: "S005",
      new_datetime: "not-a-date",
    });
    assert.equal(unauth.status, 403);
    assert.equal(unauth.body.error.code, "forbidden");

    // Ambiguous date without time / without timezone -> needs_clarification
    const dateOnly = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-28",
    });
    assert.equal(dateOnly.status, 400);
    assert.equal(dateOnly.body.error.code, "needs_clarification");

    const noTz = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-28T17:30:00",
    });
    assert.equal(noTz.status, 400);
    assert.equal(noTz.body.error.code, "needs_clarification");

    // Invalid datetime / past datetime
    const badDt = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "tomorrow evening",
    });
    assert.equal(badDt.status, 400);
    assert.equal(badDt.body.error.code, "invalid_request");

    const pastDt = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-20T17:30:00+05:30",
    });
    assert.equal(pastDt.status, 400);
    assert.equal(pastDt.body.error.code, "invalid_request");

    // Completed (S010), cancelled (S009), stale past scheduled (S006)
    const completed = await ctx.callTool("reschedule_session", "P003", "parent", {
      session_id: "S010",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(completed.status, 400);

    const cancelled = await ctx.callTool("reschedule_session", "P005", "parent", {
      session_id: "S009",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(cancelled.status, 400);

    const stalePast = await ctx.callTool("reschedule_session", "P002", "parent", {
      session_id: "S006",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(stalePast.status, 400);

    // S007 is 1.5 hours from meta.json 'now' -> violates 12h notice policy (F017)
    const tooSoon = await ctx.callTool("reschedule_session", "ST007", "teen", {
      session_id: "S007",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(tooSoon.status, 400);
    assert.ok(tooSoon.body.error.message.includes("12 hours"));

    // Winter break (30 Dec - 3 Jan IST)
    const winterBreak = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-31T17:30:00+05:30",
    });
    assert.equal(winterBreak.status, 400);
    assert.ok(winterBreak.body.error.message.includes("winter break"));

    // Mentor conflict: S005 (M05, ST014) moved onto S040 (M05, ST007, 2026-12-29T18:00+05:30)
    const conflict = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-29T18:00:00+05:30",
    });
    assert.equal(conflict.status, 400);
    assert.equal(conflict.body.error.message.includes("ST007"), false);
    assert.equal(conflict.body.error.message.includes("Rohan"), false);

    // Failed calls must NOT have logged anything
    assert.equal(ctx.store.readActionsLog().length, 0);

    // 3 successful reschedules allowed, 4th rejected per F017
    const r1 = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.data.session.start, "2026-12-28T17:30:00+05:30");

    // Verify persistence via list_sessions
    const listed = await ctx.callTool("list_sessions", "P014", "parent", {
      student_id: "ST014",
      status: "upcoming",
    });
    const moved = listed.body.data.sessions.find((s) => s.session_id === "S005");
    assert.equal(moved.start, "2026-12-28T17:30:00+05:30");

    const r2 = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-27T17:30:00+05:30",
    });
    assert.equal(r2.status, 200);

    const r3 = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-26T16:00:00+05:30",
    });
    assert.equal(r3.status, 200);

    const r4 = await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-25T16:00:00+05:30",
    });
    assert.equal(r4.status, 400);
    assert.ok(r4.body.error.message.includes("Monthly reschedule limit"));
    assert.equal(ctx.store.readActionsLog().length, 3);
  });

  it("escalate_to_coach routes to actual assigned coach and supports paused students", async () => {
    const unauth = await ctx.callTool("escalate_to_coach", "P001", "parent", {
      student_id: "ST013",
      reason: "pause_request",
      summary: "Attempt on another family's student.",
    });
    assert.equal(unauth.status, 403);

    const okRes = await ctx.callTool("escalate_to_coach", "P013", "parent", {
      student_id: "ST013",
      reason: "pause_request",
      summary: "Asking when Arjun can resume after exams.",
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.data.task.student_id, "ST013");
    assert.equal(okRes.body.data.task.coach_id, "C03");

    const log = ctx.store.readActionsLog();
    assert.equal(log.length, 1);
    assert.equal(log[0].action, "escalate_to_coach");
    assert.equal(log[0].coach_id, "C03");
    assert.equal(log[0].caller_id, "P013");
  });

  it("log_feedback validates input, enforces auth, and writes unique IDs under concurrency", async () => {
    const blank = await ctx.callTool("log_feedback", "ST010", "teen", {
      student_id: "ST010",
      text: "   ",
    });
    assert.equal(blank.status, 400);
    assert.equal(blank.body.error.code, "invalid_request");

    const unauth = await ctx.callTool("log_feedback", "ST001", "teen", {
      student_id: "ST010",
      text: "Trying to log for someone else.",
    });
    assert.equal(unauth.status, 403);

    const [a, b, c] = await Promise.all([
      ctx.callTool("log_feedback", "ST010", "teen", { student_id: "ST010", text: "Note 1" }),
      ctx.callTool("log_feedback", "ST010", "teen", { student_id: "ST010", text: "Note 2" }),
      ctx.callTool("log_feedback", "ST010", "teen", { student_id: "ST010", text: "Note 3" }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(c.status, 200);

    const ids = new Set([
      a.body.data.feedback.feedback_id,
      b.body.data.feedback.feedback_id,
      c.body.data.feedback.feedback_id,
    ]);
    assert.equal(ids.size, 3);
    assert.equal(ctx.store.readActionsLog().length, 3);
  });

  it("POST /reset restores mutated data and clears actions_log.jsonl across repeated cycles", async () => {
    await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    await ctx.callTool("log_feedback", "ST010", "teen", {
      student_id: "ST010",
      text: "Feedback before reset.",
    });
    assert.equal(ctx.store.readActionsLog().length, 2);

    const reset1 = await ctx.request("POST", "/reset");
    assert.equal(reset1.status, 200);
    assert.equal(reset1.body.ok, true);
    assert.equal(ctx.store.readActionsLog().length, 0);

    const sessionsAfterReset = await ctx.callTool("list_sessions", "P014", "parent", {
      student_id: "ST014",
      status: "upcoming",
    });
    const s005 = sessionsAfterReset.body.data.sessions.find((s) => s.session_id === "S005");
    assert.equal(s005.start, "2026-12-29T16:30:00+05:30");

    // Mutate and reset a second time to verify backup stays intact
    await ctx.callTool("reschedule_session", "P014", "parent", {
      session_id: "S005",
      new_datetime: "2026-12-28T17:30:00+05:30",
    });
    const reset2 = await ctx.request("POST", "/reset");
    assert.equal(reset2.status, 200);
    assert.equal(ctx.store.readActionsLog().length, 0);
  });
});
