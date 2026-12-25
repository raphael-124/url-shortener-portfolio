import express from "express";
import cors from "cors";
import helmet from "helmet";
import path from "path";
import { prisma } from "./config/db";
import { redis } from "./config/redis";
import { shortenRouter, urlsRouter, redirectRouter } from "./routes/url.routes";
import analyticsRoutes from "./routes/analytics.routes";
import authRoutes from "./routes/auth.routes";
import { errorHandler } from "./middleware/errorHandler";
import { globalLimiter } from "./middleware/rateLimiter";

const app = express();

// Trust proxy (important when behind Render/Railway/Nginx)
app.set("trust proxy", 1);

// Security headers (allow Swagger UI assets from jsDelivr on /docs)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        "script-src": ["'self'", "https://cdn.jsdelivr.net"],
        "style-src": ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "https://cdn.jsdelivr.net"],
      },
    },
  })
);

// CORS - avoid combining wildcard origin with credentials: true
const corsOrigin = process.env.CORS_ORIGIN?.trim();
const isWildcardCors = !corsOrigin || corsOrigin === "*";
app.use(
  cors({
    origin: isWildcardCors
      ? "*"
      : corsOrigin.split(",").map((origin) => origin.trim()).filter(Boolean),
    credentials: !isWildcardCors,
  })
);

app.use(express.json({ limit: "10kb" }));

// Global rate limiter (Redis-backed outside tests)
app.use(globalLimiter);

// Static demo UI, Swagger docs, and OpenAPI spec
app.use(
  express.static(path.join(__dirname, "../public"), { extensions: ["html"] })
);

// Liveness check
app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "url-shortener" });
});

// Readiness check (verifies PostgreSQL and Redis connectivity)
app.get("/ready", async (_req, res) => {
  const status: { database: "ok" | "error"; redis: "ok" | "error" } = {
    database: "ok",
    redis: "ok",
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    status.database = "error";
  }

  try {
    const pong = await redis.ping();
    if (pong !== "PONG") {
      status.redis = "error";
    }
  } catch {
    status.redis = "error";
  }

  const ready = status.database === "ok" && status.redis === "ok";
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "degraded",
    checks: status,
  });
});

// API routes (register before catch-all redirect route)
app.use("/api/auth", authRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/urls", urlsRouter);
app.use("/api", shortenRouter);

// Short URL redirects at root (http://localhost:3000/:shortCode)
app.use("/", redirectRouter);

// 404
app.use((_req, res) => {
  res.status(404).json({ success: false, error: "Not found" });
});

// Error handler (must be last)
app.use(errorHandler);

export default app;
