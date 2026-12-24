import express, { Router } from "express";
import { verifyToken, requireRole } from "../../middleware/verifyToken.js";
import {
  createSslCommerzSession,
  handleSslCommerzCancel,
  handleSslCommerzFail,
  handleSslCommerzIpn,
  handleSslCommerzSuccess,
} from "./controller.js";

const router = Router();
const callbackBody = express.urlencoded({ extended: false, limit: "32kb" });

router.post(
  "/sslcommerz/session",
  verifyToken,
  requireRole("patient"),
  createSslCommerzSession,
);
router.post("/sslcommerz/success", callbackBody, handleSslCommerzSuccess);
router.post("/sslcommerz/fail", callbackBody, handleSslCommerzFail);
router.post("/sslcommerz/cancel", callbackBody, handleSslCommerzCancel);
router.post("/sslcommerz/ipn", callbackBody, handleSslCommerzIpn);

export default router;
