import { Router } from "express";
import { triageQuestion } from "./controller.js";

const router = Router();

router.post("/triage", triageQuestion);

export default router;
