"use strict";

const express = require("express");
const { getToolDefinitions, getToolByName } = require("../toolRegistry");
const { authenticateCaller } = require("../utils/permissions");
const { ToolError, invalidRequest, notFound } = require("../utils/errors");

function sendError(res, err) {
  if (err instanceof ToolError) {
    return res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  console.error("[ToolLayer Error]", err);
  return res.status(500).json({
    ok: false,
    error: {
      code: "invalid_request",
      message: "An internal error occurred while processing the request.",
    },
  });
}

function createToolsRouter(store) {
  const router = express.Router();

  router.get("/tools", (_req, res) => {
    res.json({
      ok: true,
      data: {
        tools: getToolDefinitions(),
      },
    });
  });

  router.post("/tools/:toolName", async (req, res) => {
    try {
      const tool = getToolByName(req.params.toolName);
      if (!tool) {
        throw notFound(`Unknown tool '${req.params.toolName}'.`);
      }

      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw invalidRequest("Request body must be a JSON object.");
      }

      if (body.args === undefined || body.args === null || typeof body.args !== "object" || Array.isArray(body.args)) {
        throw invalidRequest("'args' must be a JSON object.");
      }

      const caller = authenticateCaller(store, body.caller_id, body.role);
      const data = await tool.handler({ store, caller, args: body.args });

      return res.json({
        ok: true,
        data,
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  router.post("/reset", async (_req, res) => {
    try {
      await store.reset();
      return res.json({
        ok: true,
        data: { reset: true },
      });
    } catch (err) {
      return sendError(res, err);
    }
  });

  return router;
}

module.exports = {
  createToolsRouter,
  sendError,
};
