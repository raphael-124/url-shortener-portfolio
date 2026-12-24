import { Request, Response, NextFunction } from "express";
import { getUrlAnalytics } from "../services/url.service";

export const getAnalytics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { shortCode } = req.params;
    const requesterId = req.user?.id;

    if (!requesterId) {
      res.status(401).json({ success: false, error: "API key required" });
      return;
    }

    const analytics = await getUrlAnalytics(shortCode, requesterId);

    if (!analytics) {
      res.status(404).json({ success: false, error: "Short URL not found" });
      return;
    }

    res.json({
      success: true,
      data: analytics,
    });
  } catch (error: unknown) {
    next(error);
  }
};
