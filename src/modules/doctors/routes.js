import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createOwnProfile,
  getOwnProfile,
  updateOwnProfile,
} from "./operator-controller.js";

const router = Router();

router.use(verifyToken, requireRole("operator"));
router.get("/me", getOwnProfile);
router.post("/me", createOwnProfile);
router.put("/me", updateOwnProfile);

export default router;
