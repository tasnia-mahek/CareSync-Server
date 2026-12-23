const express = require("express");

const app = express();

app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    service: "caresync-server",
  });
});

module.exports = app;

