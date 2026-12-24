import crypto from "crypto";

export const generateApiKey = (): string => {
  return `sk_${crypto.randomBytes(32).toString("hex")}`;
};

export const hashApiKey = (apiKey: string): string => {
  return crypto.createHash("sha256").update(apiKey).digest("hex");
};
