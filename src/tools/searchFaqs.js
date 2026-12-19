"use strict";

const { invalidRequest } = require("../utils/errors");
const { normalizeNonEmptyString, canViewInternalContent } = require("../utils/permissions");

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "am", "be", "was", "were", "do", "does", "did",
  "can", "could", "should", "would", "will", "what", "when", "where", "who",
  "how", "why", "which", "to", "of", "in", "on", "at", "for", "with", "about",
  "by", "from", "my", "your", "our", "their", "i", "me", "we", "you", "it",
  "this", "that", "there", "if", "and", "or", "any", "get", "have", "has",
]);

const OPTIONAL_FRAMING_WORDS = new Set([
  "policy", "policies", "rule", "rules", "info", "information", "detail", "details",
]);

function stemToken(token) {
  let stemmed = token;
  if (stemmed.length <= 3) return stemmed;
  if (stemmed.endsWith("ies") && stemmed.length > 4) stemmed = `${stemmed.slice(0, -3)}y`;
  else if (stemmed.endsWith("ing") && stemmed.length > 5) stemmed = stemmed.slice(0, -3);
  else if (stemmed.endsWith("ed") && stemmed.length > 4) stemmed = stemmed.slice(0, -2);
  else if (stemmed.endsWith("s") && !stemmed.endsWith("ss")) stemmed = stemmed.slice(0, -1);

  if (stemmed.endsWith("e") && stemmed.length > 4) {
    stemmed = stemmed.slice(0, -1);
  }
  return stemmed;
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token))
    .map(stemToken);
}

function normalizeQuestionKey(question) {
  return question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Deduplicate policies with the same question by keeping the newest updated_at entry.
function getLatestFaqsForCaller(faqs, caller) {
  const allowInternal = canViewInternalContent(caller);
  const visible = faqs.filter((faq) => allowInternal || faq.audience === "all");

  const latestByQuestion = new Map();
  for (const faq of visible) {
    const key = normalizeQuestionKey(faq.question);
    const existing = latestByQuestion.get(key);
    if (!existing || faq.updated_at > existing.updated_at) {
      latestByQuestion.set(key, faq);
    }
  }
  return Array.from(latestByQuestion.values());
}

function scoreFaq(faq, rawQuery, queryTokens) {
  const lowerQuery = rawQuery.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const lowerQuestion = normalizeQuestionKey(faq.question);
  const questionTokens = new Set(tokenize(faq.question));
  const answerTokens = new Set(tokenize(faq.answer));
  const categoryTokens = new Set(tokenize(faq.category || ""));

  let score = 0;

  if (lowerQuery.length >= 4 && lowerQuestion.includes(lowerQuery)) {
    score += 10;
  }

  for (const token of queryTokens) {
    if (questionTokens.has(token)) {
      score += 4;
    } else if (answerTokens.has(token)) {
      score += 1.5;
    } else if (categoryTokens.has(token)) {
      score += 1;
    }
  }

  // Require strong overlap of substantive terms so unrelated queries return empty
  // rather than returning a partial-match nearest guess (e.g. "retention discount" != sibling discount).
  const substantiveTokens = queryTokens.filter((t) => !OPTIONAL_FRAMING_WORDS.has(stemToken(t)) && !OPTIONAL_FRAMING_WORDS.has(t));
  const requiredPool = substantiveTokens.length > 0 ? substantiveTokens : queryTokens;
  let requiredMatches = 0;
  for (const token of requiredPool) {
    if (questionTokens.has(token) || answerTokens.has(token) || categoryTokens.has(token)) {
      requiredMatches += 1;
    }
  }

  if (requiredPool.length === 0 || requiredMatches === 0) return 0;
  if (requiredPool.length <= 2 && requiredMatches < requiredPool.length) return 0;
  if (requiredPool.length >= 3 && requiredMatches / requiredPool.length < 0.67) return 0;

  return score;
}

function searchFaqs({ store, caller, args }) {
  const query = normalizeNonEmptyString(args.query);
  if (!query) {
    throw invalidRequest("query is required and must be a non-empty string.");
  }

  const queryTokens = Array.from(new Set(tokenize(query)));
  const candidates = getLatestFaqsForCaller(store.readFaqs(), caller);

  const scored = candidates
    .map((faq) => ({ faq, score: scoreFaq(faq, query, queryTokens) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.faq.updated_at.localeCompare(a.faq.updated_at);
    });

  // When a strong exact match exists, drop much weaker tangential results.
  const topScore = scored.length > 0 ? scored[0].score : 0;
  const filtered =
    topScore >= 10
      ? scored.filter(({ score }) => score >= topScore * 0.5)
      : scored;

  const results = filtered.slice(0, 5).map(({ faq }) => ({
    faq_id: faq.faq_id,
    question: faq.question,
    answer: faq.answer,
    updated_at: faq.updated_at,
  }));

  if (results.length === 0) {
    return {
      results: [],
      message: "No matching FAQ was found for this query.",
    };
  }

  return { results };
}

module.exports = searchFaqs;
