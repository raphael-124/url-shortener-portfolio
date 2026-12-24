import { Request, Response, NextFunction } from "express";
import { prisma } from "../config/db";
import { hashApiKey } from "../utils/apiKey";

export interface AuthenticatedUser {
  id: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const getApiKey = (req: Request): string | undefined => {
  const header = req.headers["x-api-key"];
  return typeof header === "string" && header.trim().length > 0
    ? header.trim()
    : undefined;
};

const findUserByApiKey = async (apiKey: string): Promise<AuthenticatedUser | null> => {
  const user = await prisma.user.findUnique({
    where: { apiKey: hashApiKey(apiKey) },
    select: { id: true, email: true },
  });
  return user;
};

// Optional authentication: if an API key is provided, attach the user.
// Otherwise, the request proceeds as anonymous (req.user undefined).
export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const apiKey = getApiKey(req);

    if (!apiKey) {
      next();
      return;
    }

    const user = await findUserByApiKey(apiKey);

    if (!user) {
      res.status(401).json({ success: false, error: "Invalid API key" });
      return;
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const apiKey = getApiKey(req);

    if (!apiKey) {
      res.status(401).json({ success: false, error: "API key required" });
      return;
    }

    const user = await findUserByApiKey(apiKey);

    if (!user) {
      res.status(401).json({ success: false, error: "Invalid API key" });
      return;
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};
