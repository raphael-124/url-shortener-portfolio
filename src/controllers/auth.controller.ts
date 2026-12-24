import { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/db";
import { generateApiKey, hashApiKey } from "../utils/apiKey";

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email address"),
});

export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email } = registerSchema.parse(req.body);
    const rawApiKey = generateApiKey();
    const hashedApiKey = hashApiKey(rawApiKey);

    const user = await prisma.user.create({
      data: {
        email,
        apiKey: hashedApiKey,
      },
      select: {
        id: true,
        email: true,
        createdAt: true,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        id: user.id,
        email: user.email,
        apiKey: rawApiKey, // Returned once; only its SHA-256 hash is stored
        createdAt: user.createdAt,
      },
    });
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ success: false, error: error.errors });
      return;
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      res.status(409).json({ success: false, error: "Email already registered" });
      return;
    }
    next(error);
  }
};
