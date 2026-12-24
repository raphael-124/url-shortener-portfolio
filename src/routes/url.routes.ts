import { Router } from "express";
import {
  deleteUrl,
  listUrls,
  redirectUrl,
  shortenUrl,
  updateUrl,
} from "../controllers/url.controller";
import { authenticate, requireAuth } from "../middleware/auth";
import { shortenLimiter } from "../middleware/rateLimiter";

export const shortenRouter = Router();
export const urlsRouter = Router();
export const redirectRouter = Router();

// Create a short URL (auth optional - stricter limit for anonymous callers)
shortenRouter.post("/shorten", authenticate, shortenLimiter, shortenUrl);

// Manage the authenticated user's short URLs
urlsRouter.get("/", requireAuth, listUrls);
urlsRouter.patch("/:shortCode", requireAuth, updateUrl);
urlsRouter.delete("/:shortCode", requireAuth, deleteUrl);

// Redirect to original URL
redirectRouter.get("/:shortCode", redirectUrl);
