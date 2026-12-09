import dotenv from "dotenv";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { createApp } from "./app.js";

dotenv.config();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is missing from .env");
}

const nodeEnv = process.env.NODE_ENV || "development";
const rawOrigins = process.env.WEB_ORIGIN || "http://localhost:5173";
const webOrigins = rawOrigins
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

if (nodeEnv === "production" && !process.env.WEB_ORIGIN) {
  throw new Error("WEB_ORIGIN must be set in production");
}

const sessionSecret =
  process.env.AUTH_SESSION_SECRET ??
  (nodeEnv === "production" ? undefined : randomBytes(32).toString("hex")) ??
  "";

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("AUTH_SESSION_SECRET must contain at least 32 characters");
}

const PORT = Number(process.env.PORT) || 3000;
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

const { app, realtime } = createApp({
  prisma,
  config: {
    nodeEnv,
    webOrigins,
    webBaseUrl: (process.env.PUBLIC_WEB_URL || webOrigins[0]).replace(/\/$/, ""),
    apiPublicUrl:
      process.env.API_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL,
    sessionSecret,
    chapaSecretKey: process.env.CHAPA_SECRET_KEY,
    chapaWebhookSecret: process.env.CHAPA_WEBHOOK_SECRET,
    chapaBaseUrl: process.env.CHAPA_BASE_URL,
    chapaDefaultEmail: process.env.CHAPA_DEFAULT_EMAIL,
    allowSandboxPayments:
      process.env.ENABLE_SANDBOX_PAYMENTS === "true" || nodeEnv !== "production",
  },
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`API running at http://localhost:${PORT}`);
});

async function shutdown() {
  realtime.closeAll();
  server.close();
  await prisma.$disconnect();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
