import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  createUrl,
  deleteUserUrl,
  getOriginalUrl,
  listUserUrls,
  updateUserUrl,
} from "../services/url.service";
import { recordClick } from "../services/analytics.service";
import { isValidShortCode } from "../utils/shortCode";

const isSafeHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const safeUrlSchema = z
  .string()
  .url("Invalid URL")
  .refine(isSafeHttpUrl, "Only http and https URLs are allowed");

const futureDatetimeSchema = z
  .string()
  .datetime({
    offset: true,
    message: "expiresAt must be a valid ISO 8601 datetime",
  })
  .refine(
    (val) => new Date(val).getTime() > Date.now(),
    "expiresAt must be in the future"
  );

const shortenSchema = z.object({
  originalUrl: safeUrlSchema,
  customAlias: z.string().optional(),
  expiresAt: futureDatetimeSchema.optional(),
});

const updateUrlSchema = z
  .object({
    originalUrl: safeUrlSchema.optional(),
    expiresAt: futureDatetimeSchema.nullable().optional(),
  })
  .refine(
    (data) => data.originalUrl !== undefined || data.expiresAt !== undefined,
    "Provide at least one field to update (originalUrl or expiresAt)"
  );

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const shortenUrl = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    const parsed = shortenSchema.parse(req.body);

    const result = await createUrl({
      originalUrl: parsed.originalUrl,
      customAlias: parsed.customAlias,
      expiresAt: parsed.expiresAt ? new Date(parsed.expiresAt) : undefined,
      userId,
    });

    res.status(201).json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ success: false, error: error.issues });
      return;
    }
    if ((error as { code?: string })?.code === "ALIAS_TAKEN") {
      res.status(409).json({ success: false, error: "Custom alias already taken" });
      return;
    }
    next(error);
  }
};

export const redirectUrl = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { shortCode } = req.params;

    if (!isValidShortCode(shortCode)) {
      res.status(404).json({ success: false, error: "Short URL not found" });
      return;
    }

    const url = await getOriginalUrl(shortCode);

    if (!url) {
      res.status(404).json({ success: false, error: "Short URL not found" });
      return;
    }

    if (url.expiresAt && new Date(url.expiresAt) < new Date()) {
      res.status(410).json({ success: false, error: "Short URL has expired" });
      return;
    }

    // Track the click atomically and asynchronously (don't block the redirect)
    const referrer = req.get("referer") || null;
    const ipAddress = req.ip || req.socket?.remoteAddress || null;
    const userAgent = req.get("user-agent") || null;

    recordClick(url.id, { referrer, ipAddress, userAgent }).catch((err: unknown) => {
      console.error("Failed to record click:", (err as Error).message);
    });

    // Use 302 so browsers don't permanently cache redirects and bypass analytics/expiration
    res.redirect(302, url.originalUrl);
  } catch (error: unknown) {
    next(error);
  }
};

export const listUrls = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: "API key required" });
      return;
    }

    const { page, limit } = paginationSchema.parse(req.query);
    const data = await listUserUrls(userId, page, limit);

    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error);
  }
};

export const updateUrl = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: "API key required" });
      return;
    }

    const { shortCode } = req.params;
    const parsed = updateUrlSchema.parse(req.body);

    const updated = await updateUserUrl(shortCode, userId, {
      originalUrl: parsed.originalUrl,
      expiresAt:
        parsed.expiresAt === undefined
          ? undefined
          : parsed.expiresAt === null
          ? null
          : new Date(parsed.expiresAt),
    });

    if (!updated) {
      res.status(404).json({ success: false, error: "Short URL not found" });
      return;
    }

    res.json({ success: true, data: updated });
  } catch (error: unknown) {
    next(error);
  }
};

export const deleteUrl = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: "API key required" });
      return;
    }

    const { shortCode } = req.params;
    const deleted = await deleteUserUrl(shortCode, userId);

    if (!deleted) {
      res.status(404).json({ success: false, error: "Short URL not found" });
      return;
    }

    res.json({ success: true, data: { deleted: true, shortCode } });
  } catch (error: unknown) {
    next(error);
  }
};
