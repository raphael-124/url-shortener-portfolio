import {
  generateShortCode,
  isReservedAlias,
  isValidCustomAlias,
  isValidShortCode,
} from "../src/utils/shortCode";
import { generateApiKey, hashApiKey } from "../src/utils/apiKey";
import { hashIpAddress } from "../src/services/analytics.service";

describe("shortCode utilities", () => {
  it("generates base62 short codes of the requested length", () => {
    const code = generateShortCode(8);
    expect(code).toMatch(/^[0-9A-Za-z]{8}$/);
    expect(isValidShortCode(code)).toBe(true);
  });

  it("generates unique codes across a batch", () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateShortCode(7)));
    expect(codes.size).toBe(200);
  });

  it("validates custom aliases and rejects invalid characters or lengths", () => {
    expect(isValidCustomAlias("my-link_123")).toBe(true);
    expect(isValidCustomAlias("ab")).toBe(false);
    expect(isValidCustomAlias("bad.alias")).toBe(false);
    expect(isValidCustomAlias("a".repeat(33))).toBe(false);
  });

  it("identifies reserved aliases case-insensitively", () => {
    expect(isReservedAlias("health")).toBe(true);
    expect(isReservedAlias("API")).toBe(true);
    expect(isReservedAlias("AUTH")).toBe(true);
    expect(isReservedAlias("favicon.ico")).toBe(true);
    expect(isReservedAlias("my-custom-link")).toBe(false);
  });
});

describe("apiKey utilities", () => {
  it("generates prefixed random keys and hashes deterministically with SHA-256", () => {
    const key1 = generateApiKey();
    const key2 = generateApiKey();
    expect(key1).toMatch(/^sk_[0-9a-f]{64}$/);
    expect(key1).not.toBe(key2);
    expect(hashApiKey(key1)).toHaveLength(64);
    expect(hashApiKey(key1)).toBe(hashApiKey(key1));
    expect(hashApiKey(key1)).not.toBe(key1);
  });
});

describe("hashIpAddress", () => {
  const originalSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    process.env.IP_HASH_SALT = originalSalt;
  });

  it("hashes IP addresses deterministically without storing raw IPs", () => {
    delete process.env.IP_HASH_SALT;
    const h1 = hashIpAddress("203.0.113.42");
    const h2 = hashIpAddress("203.0.113.42");
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toContain("203.0.113.42");
  });

  it("uses HMAC-SHA256 when IP_HASH_SALT is set", () => {
    delete process.env.IP_HASH_SALT;
    const unsalted = hashIpAddress("203.0.113.42");
    process.env.IP_HASH_SALT = "test-secret-salt";
    const salted = hashIpAddress("203.0.113.42");
    expect(salted).toHaveLength(64);
    expect(salted).not.toBe(unsalted);
  });
});
