import rateLimit, { Store } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import type { Request } from "express";
import { redis } from "../config/redis";

const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const createRedisStore = (prefix: string): Store | undefined => {
  if (process.env.NODE_ENV === "test") {
    return undefined;
  }

  return new RedisStore({
    prefix,
    sendCommand: (...args: string[]) =>
      redis.call(args[0], ...args.slice(1)) as Promise<RedisReply>,
  });
};

// Global limiter across all routes (100 req / 15 min per IP)
export const globalLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: 100,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  store: createRedisStore("rl:global:"),
});

// Tiered limiter for URL creation (must run after authenticate middleware):
// - Authenticated users: 200 req / 15 min per user
// - Anonymous callers: 20 req / 15 min per IP
export const shortenLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: (req: Request) => (req.user ? 200 : 20),
  keyGenerator: (req: Request) =>
    req.user ? `user:${req.user.id}` : req.ip || "unknown",
  message: {
    success: false,
    error: "Rate limit exceeded for URL creation. Sign in with an API key for higher limits.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  passOnStoreError: true,
  store: createRedisStore("rl:shorten:"),
});
