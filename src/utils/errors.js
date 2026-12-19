"use strict";

const ERROR_STATUS_MAP = {
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  needs_clarification: 400,
};

class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ToolError";
    this.code = ERROR_STATUS_MAP[code] ? code : "invalid_request";
    this.statusCode = ERROR_STATUS_MAP[this.code];
  }
}

function forbidden(message = "You do not have permission to perform this action.") {
  return new ToolError("forbidden", message);
}

function notFound(message = "The requested resource was not found.") {
  return new ToolError("not_found", message);
}

function invalidRequest(message = "The request is invalid.") {
  return new ToolError("invalid_request", message);
}

function needsClarification(message = "More information is needed to complete this request.") {
  return new ToolError("needs_clarification", message);
}

module.exports = {
  ToolError,
  ERROR_STATUS_MAP,
  forbidden,
  notFound,
  invalidRequest,
  needsClarification,
};
