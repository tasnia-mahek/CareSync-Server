import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  cancelOwnAppointment,
  downloadOwnConsultationNote,
  downloadOwnReceipt,
  createAppointment,
  getPatientDashboard,
  getOwnAppointmentByReference,
} from "./controller.js";

const router = Router();

router.use(verifyToken, requireRole("patient"));
router.get("/dashboard", getPatientDashboard);
router.post("/appointments", createAppointment);
router.get("/appointments/reference/:reference", getOwnAppointmentByReference);
router.patch("/appointments/:id/cancel", cancelOwnAppointment);
router.get("/payments/:id/receipt", downloadOwnReceipt);
router.get("/consultation-notes/:id/download", downloadOwnConsultationNote);

export default router;
