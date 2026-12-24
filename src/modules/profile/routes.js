import express, { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import { getOwnProfile, uploadAvatar } from "./controller.js";

const router = Router();
const supportedImageTypes = ["image/jpeg", "image/png", "image/webp"];

router.use(verifyToken, requireRole("patient", "operator", "admin"));
router.get("/me", getOwnProfile);
router.post(
  "/avatar",
  express.raw({ type: supportedImageTypes, limit: "5mb" }),
  uploadAvatar,
);

export default router;
