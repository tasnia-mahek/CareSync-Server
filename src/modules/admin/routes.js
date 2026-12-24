import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  listDoctorProfiles,
  listPayments,
  listUsers,
  getPlatformAnalytics,
  updateUserRole,
  updateDoctorStatus,
  updateDoctorVerification,
} from "./doctor-verification-controller.js";

const router = Router();

router.use(verifyToken, requireRole("admin"));
router.get("/doctors", listDoctorProfiles);
router.patch("/doctors/:id/status", updateDoctorStatus);
router.patch("/doctors/:id/verification", updateDoctorVerification);
router.get("/users", listUsers);
router.patch("/users/:id/role", updateUserRole);
router.get("/analytics", getPlatformAnalytics);
router.get("/payments", listPayments);

export default router;
