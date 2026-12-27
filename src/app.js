import cors from "cors";
import express from "express";
import adminRoutes from "./modules/admin/routes.js";
import doctorRoutes from "./modules/doctors/routes.js";
import operatorRoutes from "./modules/operator/routes.js";
import patientRoutes from "./modules/patient/routes.js";
import profileRoutes from "./modules/profile/routes.js";
import paymentRoutes from "./modules/payments/routes.js";
import contactRoutes from "./modules/contact/routes.js";
import aiRoutes from "./modules/ai/routes.js";
import appointmentRoutes from "./modules/appointments/routes.js";
import slotRoutes from "./modules/slots/routes.js";
import operatorAnalyticsRoutes from "./modules/analytics/operator-routes.js";
import { handleStripeWebhook } from "./modules/payments/controller.js";

const app = express();

const clientUrl = process.env.CLIENT_URL;

app.use((request, response, next) => {
  const origin = request.get("origin");
  const stripeWebhook = request.path === "/api/payments/stripe/webhook";

  if (stripeWebhook || !origin || (clientUrl && origin === clientUrl)) {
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
app.post(
  "/api/payments/stripe/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook,
);
app.use(express.json());
app.use("/api/doctors", doctorRoutes);
app.use("/api/patient", patientRoutes);
app.use("/api/operator", operatorRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/slots", slotRoutes);
app.use("/api/analytics/operator", operatorAnalyticsRoutes);

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    status: "ok",
    service: "caresync-server",
  });
});

app.use((error, _request, response, next) => {
  if (response.headersSent) {
    return next(error);
  }

  console.error("CareSync API request failed:", error);
  const status =
    Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
  const message =
    status < 500 ? error.message : "An unexpected server error occurred.";

  return response.status(status).json({ error: message });
});

export default app;

