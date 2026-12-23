import cors from "cors";
import express from "express";

const app = express();

const clientUrl = process.env.CLIENT_URL;

app.use((request, response, next) => {
  const origin = request.get("origin");

  if (!origin || (clientUrl && origin === clientUrl)) {
    return next();
  }

  return response.status(403).json({ error: "Origin is not allowed." });
});

app.use(
  cors({
    origin: clientUrl || false,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(express.json());

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    service: "caresync-server",
  });
});

export default app;

