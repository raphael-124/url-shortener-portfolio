import crypto from "crypto";
import { prisma } from "../config/db";
import { lookup } from "geoip-lite";

export interface ClickMetadata {
  referrer: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export const hashIpAddress = (ipAddress: string): string => {
  const salt = process.env.IP_HASH_SALT || "";
  if (salt) {
    return crypto.createHmac("sha256", salt).update(ipAddress).digest("hex");
  }
  return crypto.createHash("sha256").update(ipAddress).digest("hex");
};

export const recordClick = async (urlId: string, metadata: ClickMetadata) => {
  let country: string | null = null;
  let city: string | null = null;

  if (
    metadata.ipAddress &&
    metadata.ipAddress !== "::1" &&
    !metadata.ipAddress.startsWith("127.")
  ) {
    try {
      const geo = lookup(metadata.ipAddress);
      if (geo) {
        country = geo.country || null;
        city = geo.city || geo.region || null;
      }
    } catch {
      // Geo lookup failed; leave country/city null
    }
  }

  const hashedIp = metadata.ipAddress ? hashIpAddress(metadata.ipAddress) : null;

  await prisma.$transaction([
    prisma.click.create({
      data: {
        urlId,
        referrer: metadata.referrer,
        country,
        city,
        ipAddress: hashedIp,
        userAgent: metadata.userAgent,
      },
    }),
    prisma.url.update({
      where: { id: urlId },
      data: { clickCount: { increment: 1 } },
    }),
  ]);
};
