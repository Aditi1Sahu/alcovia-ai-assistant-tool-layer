"use strict";

const express = require("express");
const { createDataStore } = require("./utils/data");
const { createToolsRouter } = require("./routes/tools");

function createApp(options = {}) {
  const store = createDataStore(options);
  const app = express();

  app.use(express.json({ limit: "256kb" }));

  // Convert malformed JSON request bodies into the standard tool error envelope.
  app.use((err, _req, res, next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({
        ok: false,
        error: {
          code: "invalid_request",
          message: "Request body contains invalid JSON.",
        },
      });
    }
    return next(err);
  });

  app.get("/", (_req, res) => {
    res.json({
      ok: true,
      service: "alcovia-assistant-tool-layer",
      status: "running",
    });
  });

  app.use(createToolsRouter(store));

  app.use((_req, res) => {
    res.status(404).json({
      ok: false,
      error: {
        code: "not_found",
        message: "Endpoint not found.",
      },
    });
  });

  return { app, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`Alcovia tool layer listening on http://localhost:${port}`);
  });
}

module.exports = { createApp };
