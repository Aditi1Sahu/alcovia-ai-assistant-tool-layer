"use strict";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function formatYmd(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseStrictDateOnly(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;

  return formatYmd(year, month, day);
}

// progress_logs.json contains both YYYY-MM-DD and DD/MM/YYYY (e.g. "17/12/2026").
function normalizeProgressDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();

  const isoDate = parseStrictDateOnly(trimmed);
  if (isoDate) return isoDate;

  const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!dmyMatch) return null;

  const day = Number(dmyMatch[1]);
  const month = Number(dmyMatch[2]);
  const year = Number(dmyMatch[3]);
  if (!isValidCalendarDate(year, month, day)) return null;

  return formatYmd(year, month, day);
}

function parseStrictIsoDateTime(value) {
  if (typeof value !== "string") return { status: "invalid" };
  const trimmed = value.trim();
  if (!trimmed) return { status: "invalid" };

  if (parseStrictDateOnly(trimmed)) {
    return { status: "missing_time" };
  }

  const noTzMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(trimmed);
  if (noTzMatch) {
    const [, y, m, d, hh, mm, ss = "0"] = noTzMatch;
    if (
      !isValidCalendarDate(Number(y), Number(m), Number(d)) ||
      Number(hh) > 23 ||
      Number(mm) > 59 ||
      Number(ss) > 59
    ) {
      return { status: "invalid" };
    }
    return { status: "missing_timezone" };
  }

  const fullMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(
      trimmed
    );
  if (!fullMatch) return { status: "invalid" };

  const [, y, m, d, hh, mm, ss = "0", tz, , tzH = "0", tzM = "0"] = fullMatch;
  if (
    !isValidCalendarDate(Number(y), Number(m), Number(d)) ||
    Number(hh) > 23 ||
    Number(mm) > 59 ||
    Number(ss) > 59
  ) {
    return { status: "invalid" };
  }
  if (tz !== "Z" && (Number(tzH) > 23 || Number(tzM) > 59)) {
    return { status: "invalid" };
  }

  const epochMs = Date.parse(trimmed);
  if (Number.isNaN(epochMs)) return { status: "invalid" };

  return { status: "ok", epochMs };
}

function getIstDateParts(epochMs) {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateString: formatYmd(year, month, day),
    monthString: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`,
  };
}

function formatEpochAsIstIso(epochMs) {
  const p = getIstDateParts(epochMs);
  return `${p.dateString}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:${String(p.second).padStart(2, "0")}+05:30`;
}

// FAQ F016: "There are no sessions from 30 December to 3 January."
function isWinterBreakDate(epochMs) {
  const { month, day } = getIstDateParts(epochMs);
  return (month === 12 && day >= 30) || (month === 1 && day <= 3);
}

module.exports = {
  parseStrictDateOnly,
  normalizeProgressDate,
  parseStrictIsoDateTime,
  getIstDateParts,
  formatEpochAsIstIso,
  isWinterBreakDate,
};
