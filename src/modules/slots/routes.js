import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createSlot,
  deleteSlot,
  listSlots,
  updateSlot,
} from "../operator/controller.js";

const router = Router();

router.use(verifyToken, requireRole("operator"));
router.get("/", listSlots);
router.post("/", createSlot);
router.put("/:id", updateSlot);
router.delete("/:id", deleteSlot);

export default router;
