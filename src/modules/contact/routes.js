import { Router } from "express";
import { createSupportTicket } from "./controller.js";

const router = Router();

router.post("/tickets", createSupportTicket);

export default router;
