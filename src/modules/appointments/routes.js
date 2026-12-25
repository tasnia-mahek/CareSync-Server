import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createAppointment,
  getPatientDashboard,
  cancelOwnAppointment,
} from "../patient/controller.js";

const router = Router();

router.use(verifyToken);
router.post("/", requireRole("patient"), createAppointment);
router.get("/", requireRole("patient"), getPatientDashboard);
router.patch("/:id/cancel", requireRole("patient"), cancelOwnAppointment);

export default router;
