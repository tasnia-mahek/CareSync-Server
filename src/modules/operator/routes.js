import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createConsultationNote,
  createPrescription,
  createSlot,
  deleteSlot,
  getAnalytics,
  getQueue,
  listSlots,
  markAttendance,
  updateAppointmentStatus,
  updateSlot,
} from "./controller.js";

const router = Router();

router.use(verifyToken, requireRole("operator"));
router.get("/slots", listSlots);
router.post("/slots", createSlot);
router.put("/slots/:id", updateSlot);
router.delete("/slots/:id", deleteSlot);
router.get("/queue", getQueue);
router.patch("/appointments/:id/attendance", markAttendance);
router.patch("/appointments/:id/status", updateAppointmentStatus);
router.post("/appointments/:id/prescriptions", createPrescription);
router.post("/appointments/:id/notes", createConsultationNote);
router.get("/analytics", getAnalytics);

export default router;
