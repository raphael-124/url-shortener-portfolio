import { Router } from "express";
import { getAnalytics } from "../controllers/analytics.controller";
import { requireAuth } from "../middleware/auth";

const router = Router();

// Get analytics for a short URL (owner only)
router.get("/:shortCode", requireAuth, getAnalytics);

export default router;
