import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  getPublicDoctor,
  getPublicDoctorSlots,
  getFeaturedDoctors,
  searchDoctors,
} from "./public-controller.js";
import {
  createOwnProfile,
  getOwnProfile,
  updateOwnProfile,
} from "./operator-controller.js";

const router = Router();

router.get("/", searchDoctors);
router.get("/featured", getFeaturedDoctors);
router.get("/me", verifyToken, requireRole("operator"), getOwnProfile);
router.post("/me", verifyToken, requireRole("operator"), createOwnProfile);
router.put("/me", verifyToken, requireRole("operator"), updateOwnProfile);
router.get("/:id/slots", getPublicDoctorSlots);
router.get("/:id", getPublicDoctor);

export default router;
