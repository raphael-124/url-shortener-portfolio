import crypto from "crypto";

const SHORT_CODE_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ALPHABET_LEN = SHORT_CODE_ALPHABET.length; // 62
const MAX_UNBIASED_BYTE = 256 - (256 % ALPHABET_LEN); // 248

const ALIAS_REGEX = /^[a-zA-Z0-9_-]{3,32}$/;

export const RESERVED_ALIASES = new Set([
  "api",
  "auth",
  "health",
  "ready",
  "shorten",
  "urls",
  "analytics",
  "admin",
  "favicon.ico",
  "robots.txt",
]);

export const generateShortCode = (length: number = 7): string => {
  let result = "";
  while (result.length < length) {
    const bytes = crypto.randomBytes(length - result.length + 4);
    for (let i = 0; i < bytes.length && result.length < length; i++) {
      const byte = bytes[i];
      if (byte < MAX_UNBIASED_BYTE) {
        result += SHORT_CODE_ALPHABET[byte % ALPHABET_LEN];
      }
    }
  }
  return result;
};

export const isValidCustomAlias = (alias: string): boolean => {
  return ALIAS_REGEX.test(alias);
};

export const isValidShortCode = (code: string): boolean => {
  return ALIAS_REGEX.test(code);
};

export const isReservedAlias = (alias: string): boolean => {
  return RESERVED_ALIASES.has(alias.toLowerCase());
};
