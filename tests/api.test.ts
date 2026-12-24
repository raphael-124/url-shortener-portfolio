import request from "supertest";
import { Prisma } from "@prisma/client";
import { hashApiKey } from "../src/utils/apiKey";

const mockPrisma = {
  user: {
    findUnique: jest.fn(),
    create: jest.fn(),
  },
  url: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  click: {
    create: jest.fn(),
    groupBy: jest.fn(),
  },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
};

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  ping: jest.fn(),
  call: jest.fn(),
  on: jest.fn(),
  connect: jest.fn(),
};

jest.mock("../src/config/db", () => ({
  prisma: mockPrisma,
}));

jest.mock("../src/config/redis", () => ({
  redis: mockRedis,
}));

import app from "../src/app";

describe("URL Shortener API", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue("OK");
    mockRedis.del.mockResolvedValue(1);
    mockRedis.ping.mockResolvedValue("PONG");
    mockPrisma.$transaction.mockResolvedValue([]);
  });

  describe("GET /health", () => {
    it("returns ok", async () => {
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ok", service: "url-shortener" });
    });
  });

  describe("POST /api/auth/register", () => {
    it("creates a user and returns a raw API key while storing only its hash", async () => {
      mockPrisma.user.create.mockResolvedValueOnce({
        id: "user-1",
        email: "dev@example.com",
        createdAt: new Date("2026-12-24T12:00:00Z"),
      });

      const res = await request(app)
        .post("/api/auth/register")
        .send({ email: "  DEV@Example.com " });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.apiKey).toMatch(/^sk_[0-9a-f]{64}$/);
      expect(mockPrisma.user.create).toHaveBeenCalledWith({
        data: {
          email: "dev@example.com",
          apiKey: hashApiKey(res.body.data.apiKey),
        },
        select: { id: true, email: true, createdAt: true },
      });
    });

    it("rejects invalid emails with 400", async () => {
      const res = await request(app)
        .post("/api/auth/register")
        .send({ email: "not-an-email" });
      expect(res.status).toBe(400);
    });

    it("returns 409 for duplicate emails", async () => {
      mockPrisma.user.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("Unique constraint", {
          code: "P2002",
          clientVersion: "5.22.0",
        })
      );

      const res = await request(app)
        .post("/api/auth/register")
        .send({ email: "dup@example.com" });
      expect(res.status).toBe(409);
    });
  });

  describe("POST /api/shorten", () => {
    it("creates a short URL and attaches authenticated user id", async () => {
      const rawKey = "sk_testkey";
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "dev@example.com",
      });
      mockPrisma.url.create.mockResolvedValueOnce({
        id: "url-1",
        shortCode: "AbC1234",
        originalUrl: "https://example.com/long",
        expiresAt: null,
        createdAt: new Date("2026-12-24T12:00:00Z"),
      });

      const res = await request(app)
        .post("/api/shorten")
        .set("x-api-key", rawKey)
        .send({ originalUrl: "https://example.com/long" });

      expect(res.status).toBe(201);
      expect(res.body.data.shortCode).toBe("AbC1234");
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { apiKey: hashApiKey(rawKey) },
        select: { id: true, email: true },
      });
      expect(mockPrisma.url.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ userId: "user-1" }),
        })
      );
    });

    it("rejects non-http(s) URLs", async () => {
      const res = await request(app)
        .post("/api/shorten")
        .send({ originalUrl: "javascript:alert(1)" });
      expect(res.status).toBe(400);
    });

    it("rejects reserved custom aliases", async () => {
      const res = await request(app)
        .post("/api/shorten")
        .send({ originalUrl: "https://example.com", customAlias: "health" });
      expect(res.status).toBe(400);
    });

    it("rejects past expiresAt values", async () => {
      const res = await request(app)
        .post("/api/shorten")
        .send({
          originalUrl: "https://example.com",
          expiresAt: "2020-01-01T00:00:00Z",
        });
      expect(res.status).toBe(400);
    });

    it("returns 409 when custom alias collides with existing shortCode or alias", async () => {
      mockPrisma.url.findFirst.mockResolvedValueOnce({ id: "existing-id" });

      const res = await request(app)
        .post("/api/shorten")
        .send({ originalUrl: "https://example.com", customAlias: "taken123" });

      expect(res.status).toBe(409);
      expect(mockPrisma.url.findFirst).toHaveBeenCalledWith({
        where: { OR: [{ customAlias: "taken123" }, { shortCode: "taken123" }] },
        select: { id: true },
      });
    });

    it("does not expose duplicate POST /shorten at root", async () => {
      const res = await request(app)
        .post("/shorten")
        .send({ originalUrl: "https://example.com" });
      expect(res.status).toBe(404);
    });
  });

  describe("GET /:shortCode", () => {
    it("returns 404 for invalid shortCode formats without querying cache or DB", async () => {
      const res = await request(app).get("/favicon.ico");
      expect(res.status).toBe(404);
      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockPrisma.url.findUnique).not.toHaveBeenCalled();
    });

    it("redirects with 302 and falls back to DB when Redis fails", async () => {
      mockRedis.get.mockRejectedValueOnce(new Error("Redis unavailable"));
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        originalUrl: "https://example.com/dest",
        shortCode: "abc1234",
        expiresAt: null,
      });

      const res = await request(app).get("/abc1234");
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe("https://example.com/dest");
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it("returns 410 for expired links", async () => {
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        originalUrl: "https://example.com/old",
        shortCode: "expired1",
        expiresAt: new Date("2020-01-01T00:00:00Z"),
      });

      const res = await request(app).get("/expired1");
      expect(res.status).toBe(410);
      expect(mockRedis.set).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/analytics/:shortCode", () => {
    it("returns 401 when API key is missing", async () => {
      const res = await request(app).get("/api/analytics/abc1234");
      expect(res.status).toBe(401);
    });

    it("returns 403 when requester is not the URL owner", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-2",
        email: "other@example.com",
      });
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        shortCode: "abc1234",
        originalUrl: "https://example.com",
        userId: "user-1",
        clickCount: 5,
        clicks: [],
      });

      const res = await request(app)
        .get("/api/analytics/abc1234")
        .set("x-api-key", "sk_other");
      expect(res.status).toBe(403);
    });

    it("returns analytics for the owner with 30-day UTC series", async () => {
      const today = new Date().toISOString().split("T")[0];
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "owner@example.com",
      });
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        shortCode: "abc1234",
        originalUrl: "https://example.com",
        userId: "user-1",
        clickCount: 2,
        clicks: [
          {
            id: "click-1",
            createdAt: new Date(),
            country: "US",
            referrer: "https://news.ycombinator.com",
          },
        ],
      });
      mockPrisma.$queryRaw.mockResolvedValueOnce([
        { date: today, count: BigInt(2) },
      ]);
      mockPrisma.click.groupBy
        .mockResolvedValueOnce([
          { referrer: "https://news.ycombinator.com", _count: { referrer: 2 } },
        ])
        .mockResolvedValueOnce([{ country: "US", _count: { country: 2 } }]);

      const res = await request(app)
        .get("/api/analytics/abc1234")
        .set("x-api-key", "sk_owner");

      expect(res.status).toBe(200);
      expect(res.body.data.totalClicks).toBe(2);
      expect(res.body.data.clicksByDay).toHaveLength(30);
      expect(res.body.data.clicksByDay[29]).toEqual({ date: today, count: 2 });
      expect(res.body.data.topReferrers).toEqual([
        { referrer: "https://news.ycombinator.com", count: 2 },
      ]);
      expect(res.body.data.topCountries).toEqual([{ country: "US", count: 2 }]);
    });
  });

  describe("GET /ready", () => {
    it("returns 200 when database and Redis are healthy", async () => {
      mockPrisma.$queryRaw.mockResolvedValueOnce([{ "?column?": 1 }]);
      mockRedis.ping.mockResolvedValueOnce("PONG");

      const res = await request(app).get("/ready");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: "ready",
        checks: { database: "ok", redis: "ok" },
      });
    });

    it("returns 503 when Redis is unavailable", async () => {
      mockPrisma.$queryRaw.mockResolvedValueOnce([{ "?column?": 1 }]);
      mockRedis.ping.mockRejectedValueOnce(new Error("down"));

      const res = await request(app).get("/ready");
      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        status: "degraded",
        checks: { database: "ok", redis: "error" },
      });
    });
  });

  describe("Link management (/api/urls)", () => {
    it("requires authentication on GET /api/urls", async () => {
      const res = await request(app).get("/api/urls");
      expect(res.status).toBe(401);
    });

    it("lists paginated URLs for the authenticated user", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "owner@example.com",
      });
      mockPrisma.$transaction.mockResolvedValueOnce([
        [
          {
            id: "url-1",
            shortCode: "abc1234",
            originalUrl: "https://example.com",
            customAlias: null,
            expiresAt: null,
            clickCount: 3,
            createdAt: new Date("2026-12-24T12:00:00Z"),
            updatedAt: new Date("2026-12-24T12:00:00Z"),
          },
        ],
        1,
      ]);

      const res = await request(app)
        .get("/api/urls?page=1&limit=10")
        .set("x-api-key", "sk_owner");

      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.pagination).toEqual({
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
      });
    });

    it("updates an owned URL and evicts Redis cache", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "owner@example.com",
      });
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        userId: "user-1",
      });
      mockPrisma.url.update.mockResolvedValueOnce({
        id: "url-1",
        shortCode: "abc1234",
        originalUrl: "https://example.com/updated",
        customAlias: null,
        expiresAt: null,
        clickCount: 3,
        createdAt: new Date("2026-12-24T12:00:00Z"),
        updatedAt: new Date("2026-12-24T12:05:00Z"),
      });

      const res = await request(app)
        .patch("/api/urls/abc1234")
        .set("x-api-key", "sk_owner")
        .send({ originalUrl: "https://example.com/updated" });

      expect(res.status).toBe(200);
      expect(res.body.data.originalUrl).toBe("https://example.com/updated");
      expect(mockRedis.del).toHaveBeenCalledWith("url:abc1234");
    });

    it("rejects empty PATCH body with 400", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "owner@example.com",
      });

      const res = await request(app)
        .patch("/api/urls/abc1234")
        .set("x-api-key", "sk_owner")
        .send({});

      expect(res.status).toBe(400);
    });

    it("returns 403 when deleting another user's URL", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-2",
        email: "other@example.com",
      });
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        userId: "user-1",
      });

      const res = await request(app)
        .delete("/api/urls/abc1234")
        .set("x-api-key", "sk_other");

      expect(res.status).toBe(403);
      expect(mockPrisma.url.delete).not.toHaveBeenCalled();
    });

    it("deletes an owned URL and evicts Redis cache", async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "user-1",
        email: "owner@example.com",
      });
      mockPrisma.url.findUnique.mockResolvedValueOnce({
        id: "url-1",
        userId: "user-1",
      });
      mockPrisma.url.delete.mockResolvedValueOnce({ id: "url-1" });

      const res = await request(app)
        .delete("/api/urls/abc1234")
        .set("x-api-key", "sk_owner");

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ deleted: true, shortCode: "abc1234" });
      expect(mockRedis.del).toHaveBeenCalledWith("url:abc1234");
    });
  });
});
