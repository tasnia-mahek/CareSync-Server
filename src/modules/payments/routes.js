import { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createStripeCheckoutSession,
  verifyStripeCheckoutSession,
} from "./controller.js";

const router = Router();

router.post(
  "/stripe/checkout-session",
  verifyToken,
  requireRole("patient"),
  createStripeCheckoutSession,
);
router.post(
  "/stripe/verify-session",
  verifyToken,
  requireRole("patient"),
  verifyStripeCheckoutSession,
);

export default router;
