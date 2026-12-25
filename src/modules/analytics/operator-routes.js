import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import { getAnalytics } from "../operator/controller.js";

const router = Router();

router.get("/", verifyToken, requireRole("operator"), getAnalytics);

export default router;
