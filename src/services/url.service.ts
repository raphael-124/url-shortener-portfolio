import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/db";
import { redis } from "../config/redis";
import {
  generateShortCode,
  isReservedAlias,
  isValidCustomAlias,
} from "../utils/shortCode";

const CACHE_TTL_SECONDS = 60 * 60; // 1 hour
const parsedLength = Number.parseInt(process.env.SHORT_CODE_LENGTH ?? "", 10);
const SHORT_CODE_LENGTH =
  Number.isFinite(parsedLength) && parsedLength >= 4 && parsedLength <= 32
    ? parsedLength
    : 7;
const BASE_URL = (
  process.env.BASE_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  "http://localhost:3000"
).replace(/\/+$/, "");

export interface CreateUrlInput {
  originalUrl: string;
  customAlias?: string;
  expiresAt?: Date;
  userId?: string;
}

export interface CachedUrl {
  id: string;
  originalUrl: string;
  shortCode: string;
  expiresAt: string | Date | null;
}

export interface UrlAnalytics {
  shortCode: string;
  originalUrl: string;
  totalClicks: number;
  clicksByDay: Array<{ date: string; count: number }>;
  topReferrers: Array<{ referrer: string; count: number }>;
  topCountries: Array<{ country: string; count: number }>;
  recentClicks: Array<{
    id: string;
    createdAt: Date;
    country: string | null;
    referrer: string | null;
  }>;
}

const isUniqueConstraintError = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

const createCodedError = (message: string, code: string, statusCode: number) => {
  const error = new Error(message) as Error & { code?: string; statusCode?: number };
  error.code = code;
  error.statusCode = statusCode;
  return error;
};

export const createUrl = async (input: CreateUrlInput) => {
  const { originalUrl, customAlias, expiresAt, userId } = input;

  if (customAlias) {
    if (!isValidCustomAlias(customAlias)) {
      throw new z.ZodError([
        {
          code: "custom",
          path: ["customAlias"],
          message:
            "Custom alias must be 3-32 characters, alphanumeric, hyphens, or underscores only",
        },
      ]);
    }

    if (isReservedAlias(customAlias)) {
      throw new z.ZodError([
        {
          code: "custom",
          path: ["customAlias"],
          message: "This custom alias is reserved",
        },
      ]);
    }

    const existing = await prisma.url.findFirst({
      where: {
        OR: [{ customAlias }, { shortCode: customAlias }],
      },
      select: { id: true },
    });

    if (existing) {
      throw createCodedError("Custom alias already taken", "ALIAS_TAKEN", 409);
    }

    try {
      const url = await prisma.url.create({
        data: {
          originalUrl,
          shortCode: customAlias,
          customAlias,
          expiresAt,
          userId,
        },
      });

      return {
        shortUrl: `${BASE_URL}/${url.shortCode}`,
        shortCode: url.shortCode,
        originalUrl: url.originalUrl,
        expiresAt: url.expiresAt,
        createdAt: url.createdAt,
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw createCodedError("Custom alias already taken", "ALIAS_TAKEN", 409);
      }
      throw err;
    }
  }

  // Generate a unique short code, retrying directly on unique constraint collision
  for (let i = 0; i < 5; i++) {
    const candidate = generateShortCode(SHORT_CODE_LENGTH);
    if (isReservedAlias(candidate)) {
      continue;
    }

    try {
      const url = await prisma.url.create({
        data: {
          originalUrl,
          shortCode: candidate,
          customAlias: null,
          expiresAt,
          userId,
        },
      });

      return {
        shortUrl: `${BASE_URL}/${url.shortCode}`,
        shortCode: url.shortCode,
        originalUrl: url.originalUrl,
        expiresAt: url.expiresAt,
        createdAt: url.createdAt,
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        continue;
      }
      throw err;
    }
  }

  throw new Error("Failed to generate unique short code");
};

export const getOriginalUrl = async (shortCode: string): Promise<CachedUrl | null> => {
  const cacheKey = `url:${shortCode}`;

  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as CachedUrl;
    }
  } catch (err) {
    console.warn("Redis read failed, falling back to DB:", (err as Error).message);
  }

  const url = await prisma.url.findUnique({
    where: { shortCode },
    select: {
      id: true,
      originalUrl: true,
      shortCode: true,
      expiresAt: true,
    },
  });

  if (!url) {
    return null;
  }

  // Skip caching expired URLs; otherwise cap TTL at expiry time
  let ttlSeconds = CACHE_TTL_SECONDS;
  if (url.expiresAt) {
    const remainingSeconds = Math.floor((url.expiresAt.getTime() - Date.now()) / 1000);
    if (remainingSeconds <= 0) {
      return url;
    }
    ttlSeconds = Math.min(CACHE_TTL_SECONDS, remainingSeconds);
  }

  try {
    await redis.set(cacheKey, JSON.stringify(url), "EX", ttlSeconds);
  } catch (err) {
    console.warn("Redis write failed:", (err as Error).message);
  }

  return url;
};

const evictUrlCache = async (shortCode: string): Promise<void> => {
  try {
    await redis.del(`url:${shortCode}`);
  } catch (err) {
    console.warn("Redis delete failed:", (err as Error).message);
  }
};

export interface UpdateUrlInput {
  originalUrl?: string;
  expiresAt?: Date | null;
}

export const listUserUrls = async (
  userId: string,
  page: number = 1,
  limit: number = 20
) => {
  const skip = (page - 1) * limit;

  const [urls, total] = await prisma.$transaction([
    prisma.url.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        shortCode: true,
        originalUrl: true,
        customAlias: true,
        expiresAt: true,
        clickCount: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.url.count({ where: { userId } }),
  ]);

  return {
    items: urls.map((url) => ({
      ...url,
      shortUrl: `${BASE_URL}/${url.shortCode}`,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
};

export const updateUserUrl = async (
  shortCode: string,
  requesterId: string,
  updates: UpdateUrlInput
) => {
  const existing = await prisma.url.findUnique({
    where: { shortCode },
    select: { id: true, userId: true },
  });

  if (!existing) {
    return null;
  }

  if (!existing.userId || existing.userId !== requesterId) {
    throw createCodedError("Forbidden", "FORBIDDEN", 403);
  }

  const updated = await prisma.url.update({
    where: { id: existing.id },
    data: {
      ...(updates.originalUrl !== undefined ? { originalUrl: updates.originalUrl } : {}),
      ...(updates.expiresAt !== undefined ? { expiresAt: updates.expiresAt } : {}),
    },
    select: {
      id: true,
      shortCode: true,
      originalUrl: true,
      customAlias: true,
      expiresAt: true,
      clickCount: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  await evictUrlCache(shortCode);

  return {
    ...updated,
    shortUrl: `${BASE_URL}/${updated.shortCode}`,
  };
};

export const deleteUserUrl = async (
  shortCode: string,
  requesterId: string
): Promise<boolean> => {
  const existing = await prisma.url.findUnique({
    where: { shortCode },
    select: { id: true, userId: true },
  });

  if (!existing) {
    return false;
  }

  if (!existing.userId || existing.userId !== requesterId) {
    throw createCodedError("Forbidden", "FORBIDDEN", 403);
  }

  await prisma.url.delete({ where: { id: existing.id } });
  await evictUrlCache(shortCode);

  return true;
};

export const getUrlAnalytics = async (
  shortCode: string,
  requesterId: string
): Promise<UrlAnalytics | null> => {
  const url = await prisma.url.findUnique({
    where: { shortCode },
    include: {
      clicks: {
        orderBy: { createdAt: "desc" },
        take: 50,
      },
    },
  });

  if (!url) {
    return null;
  }

  if (!url.userId || url.userId !== requesterId) {
    throw createCodedError("Forbidden", "FORBIDDEN", 403);
  }

  const totalClicks = url.clickCount;

  // Clicks by day (last 30 UTC days, aggregated in PostgreSQL)
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setUTCHours(0, 0, 0, 0);
  thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 29);

  const clicksByDayRaw = await prisma.$queryRaw<Array<{ date: string; count: bigint }>>`
    SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS date,
           COUNT(*)::bigint AS count
    FROM "Click"
    WHERE "urlId" = ${url.id}
      AND "createdAt" >= ${thirtyDaysAgo}
    GROUP BY 1
    ORDER BY 1 ASC
  `;

  const clicksByDayMap = new Map<string, number>();
  clicksByDayRaw.forEach(({ date, count }) => {
    clicksByDayMap.set(date, Number(count));
  });

  // Fill in missing days with 0 (UTC)
  const clicksByDay: Array<{ date: string; count: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - i);
    const date = d.toISOString().split("T")[0];
    clicksByDay.push({ date, count: clicksByDayMap.get(date) || 0 });
  }

  // Top referrers
  const topReferrersRaw = await prisma.click.groupBy({
    by: ["referrer"],
    where: { urlId: url.id, referrer: { not: null } },
    _count: { referrer: true },
    orderBy: { _count: { referrer: "desc" } },
    take: 5,
  });

  const topReferrers = topReferrersRaw.map(({ referrer, _count }) => ({
    referrer: referrer ?? "direct",
    count: _count.referrer,
  }));

  // Top countries
  const topCountriesRaw = await prisma.click.groupBy({
    by: ["country"],
    where: { urlId: url.id, country: { not: null } },
    _count: { country: true },
    orderBy: { _count: { country: "desc" } },
    take: 5,
  });

  const topCountries = topCountriesRaw.map(({ country, _count }) => ({
    country: country ?? "unknown",
    count: _count.country,
  }));

  const recentClicks = url.clicks.map((click) => ({
    id: click.id,
    createdAt: click.createdAt,
    country: click.country,
    referrer: click.referrer,
  }));

  return {
    shortCode: url.shortCode,
    originalUrl: url.originalUrl,
    totalClicks,
    clicksByDay,
    topReferrers,
    topCountries,
    recentClicks,
  };
};
