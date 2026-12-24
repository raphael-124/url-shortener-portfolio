import { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  const error = err as { message?: string; name?: string; statusCode?: number; code?: string };
  console.error("❌", error?.message || "Unknown error");

  if (err instanceof z.ZodError || error?.name === "ZodError") {
    res.status(400).json({
      success: false,
      error: err instanceof z.ZodError ? err.issues : error?.message,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({
      success: false,
      error: "A resource with that unique value already exists",
    });
    return;
  }

  const statusCode = typeof error?.statusCode === "number" ? error.statusCode : 500;
  const isClientError = statusCode >= 400 && statusCode < 500;

  res.status(statusCode).json({
    success: false,
    error:
      isClientError || process.env.NODE_ENV === "development"
        ? error?.message || "Request failed"
        : "Internal server error",
  });
};
