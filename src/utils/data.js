"use strict";

const fs = require("fs");
const path = require("path");
const { parseStrictIsoDateTime } = require("./dates");

const DEFAULT_ROOT = path.resolve(__dirname, "..", "..");

function createDataStore(options = {}) {
  const dataDir = options.dataDir || path.join(DEFAULT_ROOT, "data");
  const backupDir = options.backupDir || path.join(DEFAULT_ROOT, "data_backup");
  const actionsLogPath = options.actionsLogPath || path.join(DEFAULT_ROOT, "actions_log.jsonl");

  // Simple promise queue so concurrent writes/resets execute strictly one at a time.
  let mutationQueue = Promise.resolve();

  function runExclusive(task) {
    const result = mutationQueue.then(task, task);
    mutationQueue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  function readJsonFile(filename) {
    const filePath = path.join(dataDir, filename);
    let raw;
    try {
      raw = fs.readFileSync(filePath, "utf8");
    } catch (err) {
      throw new Error(`Failed to read dataset file '${filename}': ${err.message}`);
    }
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new Error(`Failed to parse JSON in '${filename}': ${err.message}`);
    }
  }

  function writeFileAtomic(filePath, content) {
    const dir = path.dirname(filePath);
    const tmpPath = path.join(
      dir,
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    );
    try {
      fs.writeFileSync(tmpPath, content, "utf8");
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch (_) {
        // Ignore cleanup failure; surface the original write error.
      }
      throw new Error(`Failed to write '${path.basename(filePath)}': ${err.message}`);
    }
  }

  function writeJsonAtomic(filename, value) {
    const filePath = path.join(dataDir, filename);
    writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`);
  }

  function getNow() {
    const meta = readJsonFile("meta.json");
    const parsed = parseStrictIsoDateTime(meta.now);
    if (parsed.status !== "ok") {
      throw new Error(`Invalid 'now' timestamp in meta.json: ${meta.now}`);
    }
    return {
      raw: meta.now,
      epochMs: parsed.epochMs,
      timezone: meta.timezone || "Asia/Kolkata",
    };
  }

  function deduplicateSessions(sessions) {
    const seen = new Set();
    const deduped = [];
    for (const session of sessions) {
      if (seen.has(session.session_id)) continue;
      seen.add(session.session_id);
      deduped.push(session);
    }
    return deduped;
  }

  function readActionsLog() {
    if (!fs.existsSync(actionsLogPath)) return [];
    let raw;
    try {
      raw = fs.readFileSync(actionsLogPath, "utf8");
    } catch (err) {
      throw new Error(`Failed to read actions log: ${err.message}`);
    }
    return raw
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line, index) => {
        try {
          return JSON.parse(line);
        } catch (err) {
          throw new Error(`Corrupt JSON on line ${index + 1} of actions_log.jsonl: ${err.message}`);
        }
      });
  }

  function appendActionLog(entry) {
    try {
      fs.mkdirSync(path.dirname(actionsLogPath), { recursive: true });
      fs.appendFileSync(actionsLogPath, `${JSON.stringify(entry)}\n`, "utf8");
    } catch (err) {
      throw new Error(`Failed to append to actions_log.jsonl: ${err.message}`);
    }
  }

  function nextActionId(prefix, idField, existingEntries) {
    let maxNum = 0;
    const pattern = new RegExp(`^${prefix}-(\\d+)$`);
    for (const entry of existingEntries) {
      const value = entry[idField];
      if (typeof value !== "string") continue;
      const match = pattern.exec(value);
      if (match) {
        const num = Number(match[1]);
        if (num > maxNum) maxNum = num;
      }
    }
    return `${prefix}-${String(maxNum + 1).padStart(4, "0")}`;
  }

  function reset() {
    return runExclusive(() => {
      if (!fs.existsSync(backupDir)) {
        throw new Error(`Backup directory '${backupDir}' does not exist.`);
      }
      const files = fs.readdirSync(backupDir).filter((f) => f.endsWith(".json"));
      if (files.length === 0) {
        throw new Error(`Backup directory '${backupDir}' contains no JSON files.`);
      }

      // Validate every backup file parses cleanly before overwriting anything in data/.
      const payloads = files.map((filename) => {
        const content = fs.readFileSync(path.join(backupDir, filename), "utf8");
        JSON.parse(content);
        return { filename, content };
      });

      for (const { filename, content } of payloads) {
        writeFileAtomic(path.join(dataDir, filename), content);
      }

      writeFileAtomic(actionsLogPath, "");
    });
  }

  return {
    dataDir,
    backupDir,
    actionsLogPath,
    runExclusive,
    getNow,
    readStudents: () => readJsonFile("students.json"),
    readParents: () => readJsonFile("parents.json"),
    readCoaches: () => readJsonFile("coaches.json"),
    readRoadmaps: () => readJsonFile("roadmaps.json"),
    readSessions: () => deduplicateSessions(readJsonFile("sessions.json")),
    saveSessions: (sessions) => writeJsonAtomic("sessions.json", deduplicateSessions(sessions)),
    readProgressLogs: () => readJsonFile("progress_logs.json"),
    readFaqs: () => readJsonFile("faqs.json"),
    readActionsLog,
    appendActionLog,
    nextActionId,
    reset,
  };
}

module.exports = {
  createDataStore,
};
