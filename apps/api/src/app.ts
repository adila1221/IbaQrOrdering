import express from "express";
import cors from "cors";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  ADMIN_SESSION_MAX_AGE_MS,
  createSessionToken,
  readSessionUserId,
} from "./session.js";
import { parseOrderPayload } from "./orderValidation.js";
import { OrderRealtimeHub, type RealtimeOrderPayload } from "./realtime.js";
import {
  initializeOnlinePayment,
  isChapaConfigured,
  verifyChapaTransaction,
  verifyChapaWebhookSignature,
  type PaymentGatewayConfig,
} from "./payments.js";
import {
  MAX_MENU_IMAGE_BYTES,
  detectMenuImageMimeType,
  parseMenuImageUrl,
} from "./menuImages.js";

export type AppConfig = {
  nodeEnv: string;
  webOrigins: string[];
  webBaseUrl: string;
  apiPublicUrl?: string;
  sessionSecret: string;
  chapaSecretKey?: string;
  chapaWebhookSecret?: string;
  chapaBaseUrl?: string;
  chapaDefaultEmail?: string;
  allowSandboxPayments: boolean;
  fetchImpl?: typeof fetch;
  loginRateLimitMax?: number;
};

export type AppDependencies = {
  prisma: PrismaClient;
  config: AppConfig;
  realtime?: OrderRealtimeHub;
};

export function hashQrToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function buildTableMenuUrl(webBaseUrl: string, slug: string, token: string) {
  const base = webBaseUrl.replace(/\/$/, "");
  return slug === "iba"
    ? `${base}/?table=${token}`
    : `${base}/r/${encodeURIComponent(slug)}?table=${token}`;
}

const UPLOADED_IMAGE_PREFIX = "/api/public/menu-images/";

async function cleanupUnusedMenuImage(
  prisma: PrismaClient,
  imageUrl: string | null | undefined,
) {
  if (!imageUrl || !imageUrl.startsWith(UPLOADED_IMAGE_PREFIX)) return;
  const imageId = imageUrl.slice(UPLOADED_IMAGE_PREFIX.length).trim();
  if (!imageId || !/^[a-zA-Z0-9_-]+$/.test(imageId)) return;

  const stillUsed = await prisma.menuItem.findFirst({
    where: { imageUrl },
    select: { id: true },
  });
  if (!stillUsed) {
    await prisma.menuImage.deleteMany({ where: { id: imageId } });
  }
}

export function createApp({
  prisma,
  config,
  realtime = new OrderRealtimeHub(),
}: AppDependencies) {
  const app = express();
  const sessionCookieName = "qr_admin_session";
  const isProd = config.nodeEnv === "production";

  if (isProd) {
    // Render/reverse proxies terminate TLS and forward X-Forwarded-For.
    app.set("trust proxy", 1);
  }

  const paymentConfig: PaymentGatewayConfig = {
    chapaSecretKey: config.chapaSecretKey,
    chapaWebhookSecret: config.chapaWebhookSecret,
    chapaBaseUrl: config.chapaBaseUrl,
    defaultEmail: config.chapaDefaultEmail,
    allowSandboxFallback: config.allowSandboxPayments,
    webBaseUrl: config.webBaseUrl,
    apiPublicUrl: config.apiPublicUrl,
    fetchImpl: config.fetchImpl,
  };

  const allowedOriginSet = new Set(
    config.webOrigins.map((origin) => origin.replace(/\/$/, "")),
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/$/, "");
        if (allowedOriginSet.has(normalized)) {
          callback(null, true);
          return;
        }
        callback(new Error("CORS origin not allowed"));
      },
      credentials: true,
    }),
  );

  const cookieOptions = {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? "none" : "strict") as "none" | "strict",
    path: "/",
  };

  function createSession(userId: string) {
    return createSessionToken(userId, config.sessionSecret);
  }

  function getSessionUserId(req: express.Request): string | null {
    const cookie = req.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookieName}=`));
    const token = cookie?.slice(sessionCookieName.length + 1);
    if (!token) return null;
    return readSessionUserId(token, config.sessionSecret);
  }

  async function getRestaurant() {
    return prisma.restaurant.findUnique({
      where: { slug: "iba" },
    });
  }

  async function requireAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) {
    try {
      const userId = getSessionUserId(req);

      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { status: true },
      });
      const membership = await prisma.restaurantMembership.findFirst({
        where: {
          userId,
          restaurantId: restaurant.id,
          role: { in: ["ADMIN", "MANAGER"] },
        },
      });

      if (user?.status !== "ACTIVE" || !membership) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      next();
    } catch (error) {
      next(error);
    }
  }

  // Chapa webhook route needs raw bytes before express.json() alters formatting.
  app.post(
    "/api/webhooks/chapa",
    express.raw({ type: "application/json", limit: "512kb" }),
    async (req, res, next) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(
              typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}),
              "utf8",
            );
        const secret =
          config.chapaWebhookSecret || config.chapaSecretKey || "";
        if (!verifyChapaWebhookSignature(rawBody, req.headers, secret)) {
          res.status(401).json({ error: "Invalid webhook signature" });
          return;
        }

        const event = JSON.parse(rawBody.toString("utf8")) as {
          tx_ref?: unknown;
          trx_ref?: unknown;
        };
        const txRef =
          typeof event.tx_ref === "string"
            ? event.tx_ref
            : typeof event.trx_ref === "string"
              ? event.trx_ref
              : null;

        if (!txRef) {
          res.status(400).json({ error: "Missing tx_ref" });
          return;
        }

        const order = await prisma.order.findUnique({
          where: { paymentReference: txRef },
          include: {
            restaurant: { select: { currency: true } },
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });

        if (!order) {
          res.status(200).json({ received: true });
          return;
        }

        if (order.paymentStatus === "PAID") {
          res.status(200).json({ received: true, paymentStatus: "PAID" });
          return;
        }

        const verification = await verifyChapaTransaction(
          txRef,
          order.restaurant.currency,
          order.totalMinor,
          paymentConfig,
        );

        if (verification.status === "PAID" || verification.status === "FAILED") {
          const updated = await prisma.order.update({
            where: { id: order.id },
            data: {
              paymentStatus: verification.status,
              ...(verification.status === "PAID"
                ? { paidAt: new Date() }
                : {}),
            },
            include: {
              diningTable: { select: { tableNumber: true } },
              items: true,
            },
          });
          realtime.publish("order.updated", updated as RealtimeOrderPayload);
        }

        res.status(200).json({ received: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: upload a menu item photo (raw binary before express.json middleware).
  app.post(
    "/api/admin/menu-images",
    requireAdmin,
    express.raw({
      type: [
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "image/gif",
      ],
      limit: MAX_MENU_IMAGE_BYTES,
    }),
    async (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({
            error:
              "Please upload a JPEG, PNG, WebP, or GIF image (max 2 MB).",
          });
          return;
        }

        const detectedMime = detectMenuImageMimeType(req.body);
        if (!detectedMime) {
          res.status(400).json({
            error:
              "Invalid image file. Supported formats are JPEG, PNG, WebP, and GIF.",
          });
          return;
        }

        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const created = await prisma.menuImage.create({
          data: {
            restaurantId: restaurant.id,
            mimeType: detectedMime,
            data: Uint8Array.from(req.body),
            sizeBytes: req.body.length,
          },
          select: {
            id: true,
            mimeType: true,
            sizeBytes: true,
          },
        });

        res.status(201).json({
          image: {
            id: created.id,
            mimeType: created.mimeType,
            sizeBytes: created.sizeBytes,
            imageUrl: `${UPLOADED_IMAGE_PREFIX}${created.id}`,
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.use(express.json({ limit: "1mb" }));

  // Health check (verifies DB reachability for Render zero-downtime deploys)
  app.get("/api/health", async (_req, res) => {
    try {
      await prisma.restaurant.findFirst({ select: { id: true } });
      res.json({
        status: "ok",
        db: "connected",
        message: "QR Restaurant API is running",
      });
    } catch {
      res.status(503).json({
        status: "error",
        db: "disconnected",
      });
    }
  });

  const adminLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.loginRateLimitMax ?? 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again later." },
  });

  app.post("/api/admin/session", adminLoginLimiter, async (req, res, next) => {
    try {
      const { email, password } = req.body as {
        email?: unknown;
        password?: unknown;
      };

      if (typeof email !== "string" || typeof password !== "string") {
        res.status(400).json({ error: "Email and password are required" });
        return;
      }

      const user = await prisma.user.findUnique({
        where: { email: email.trim().toLowerCase() },
        select: { id: true, passwordHash: true, status: true },
      });

      if (
        !user ||
        user.status !== "ACTIVE" ||
        !(await bcrypt.compare(password, user.passwordHash))
      ) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }

      const restaurant = await getRestaurant();
      const membership = restaurant
        ? await prisma.restaurantMembership.findFirst({
            where: {
              userId: user.id,
              restaurantId: restaurant.id,
              role: { in: ["ADMIN", "MANAGER"] },
            },
          })
        : null;

      if (!membership) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }

      res
        .cookie(sessionCookieName, createSession(user.id), {
          ...cookieOptions,
          maxAge: ADMIN_SESSION_MAX_AGE_MS,
        })
        .json({ authenticated: true });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/admin/session", requireAdmin, (_req, res) => {
    res.json({ authenticated: true });
  });

  app.delete("/api/admin/session", (_req, res) => {
    res.clearCookie(sessionCookieName, cookieOptions).status(204).send();
  });

  // Public uploaded menu images
  app.get("/api/public/menu-images/:id", async (req, res, next) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id || id.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
        res.status(404).json({ error: "Image not found" });
        return;
      }

      const image = await prisma.menuImage.findUnique({
        where: { id },
        select: { mimeType: true, data: true },
      });
      if (!image) {
        res.status(404).json({ error: "Image not found" });
        return;
      }

      const buffer = Buffer.from(image.data);
      res.setHeader("Content-Type", image.mimeType);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  });

  // Public menu
  app.get("/api/public/restaurants/:slug/menu", async (req, res, next) => {
    try {
      const restaurant = await prisma.restaurant.findUnique({
        where: { slug: req.params.slug },
        select: {
          id: true,
          name: true,
          slug: true,
          currency: true,
          status: true,
          categories: {
            where: { isActive: true },
            orderBy: { sortOrder: "asc" },
            select: {
              id: true,
              name: true,
              sortOrder: true,
              items: {
                where: { isAvailable: true },
                orderBy: { name: "asc" },
                select: {
                  id: true,
                  name: true,
                  description: true,
                  priceMinor: true,
                  imageUrl: true,
                  isAvailable: true,
                },
              },
            },
          },
        },
      });

      if (!restaurant || restaurant.status !== "ACTIVE") {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      let tableInfo: { tableNumber: string } | null = null;
      let tableInvalid = false;
      const tableParam = req.query.table;
      if (typeof tableParam === "string" && tableParam.length > 0) {
        if (/^[a-f0-9]{64}$/i.test(tableParam)) {
          const table = await prisma.diningTable.findFirst({
            where: {
              restaurantId: restaurant.id,
              qrTokenHash: hashQrToken(tableParam),
              isActive: true,
            },
            select: { tableNumber: true },
          });
          if (table) {
            tableInfo = table;
          } else {
            tableInvalid = true;
          }
        } else {
          tableInvalid = true;
        }
      }

      const onlineProvider = isChapaConfigured(paymentConfig)
        ? "CHAPA"
        : config.allowSandboxPayments
          ? "SANDBOX"
          : null;

      res.json({
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          slug: restaurant.slug,
          currency: restaurant.currency,
        },
        paymentOptions: {
          cash: true,
          online: onlineProvider !== null,
          onlineProvider,
        },
        table: tableInfo,
        tableInvalid,
        categories: restaurant.categories,
      });
    } catch (error) {
      next(error);
    }
  });

  // Admin: list all categories (including inactive) with item counts
  app.get("/api/admin/categories", requireAdmin, async (_req, res, next) => {
    try {
      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const categories = await prisma.menuCategory.findMany({
        where: { restaurantId: restaurant.id },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          sortOrder: true,
          isActive: true,
          _count: { select: { items: true } },
        },
      });

      res.json({ categories });
    } catch (error) {
      next(error);
    }
  });

  // Admin: create a menu category
  app.post("/api/admin/categories", requireAdmin, async (req, res, next) => {
    try {
      const { name, sortOrder } = req.body as {
        name?: unknown;
        sortOrder?: unknown;
      };

      if (typeof name !== "string" || !name.trim() || name.trim().length > 60) {
        res
          .status(400)
          .json({ error: "Category name must be between 1 and 60 characters" });
        return;
      }

      if (
        sortOrder !== undefined &&
        (!Number.isInteger(sortOrder) || (sortOrder as number) < 0)
      ) {
        res
          .status(400)
          .json({ error: "sortOrder must be a non-negative integer" });
        return;
      }

      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const trimmedName = name.trim();
      const duplicate = await prisma.menuCategory.findFirst({
        where: { restaurantId: restaurant.id, name: trimmedName },
        select: { id: true },
      });
      if (duplicate) {
        res
          .status(409)
          .json({ error: "A category with this name already exists" });
        return;
      }

      const category = await prisma.menuCategory.create({
        data: {
          restaurantId: restaurant.id,
          name: trimmedName,
          sortOrder: typeof sortOrder === "number" ? sortOrder : 0,
        },
        select: {
          id: true,
          name: true,
          sortOrder: true,
          isActive: true,
          _count: { select: { items: true } },
        },
      });

      res.status(201).json({ category });
    } catch (error) {
      next(error);
    }
  });

  // Admin: update a menu category
  app.patch(
    "/api/admin/categories/:id",
    requireAdmin,
    async (req, res, next) => {
      try {
        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const existing = await prisma.menuCategory.findFirst({
          where: { id: String(req.params.id), restaurantId: restaurant.id },
        });
        if (!existing) {
          res.status(404).json({ error: "Category not found" });
          return;
        }

        const { name, sortOrder, isActive } = req.body as {
          name?: unknown;
          sortOrder?: unknown;
          isActive?: unknown;
        };
        const data: { name?: string; sortOrder?: number; isActive?: boolean } =
          {};

        if (name !== undefined) {
          if (
            typeof name !== "string" ||
            !name.trim() ||
            name.trim().length > 60
          ) {
            res.status(400).json({
              error: "Category name must be between 1 and 60 characters",
            });
            return;
          }
          const trimmedName = name.trim();
          const duplicate = await prisma.menuCategory.findFirst({
            where: {
              restaurantId: restaurant.id,
              name: trimmedName,
              NOT: { id: existing.id },
            },
            select: { id: true },
          });
          if (duplicate) {
            res
              .status(409)
              .json({ error: "A category with this name already exists" });
            return;
          }
          data.name = trimmedName;
        }

        if (sortOrder !== undefined) {
          if (!Number.isInteger(sortOrder) || (sortOrder as number) < 0) {
            res
              .status(400)
              .json({ error: "sortOrder must be a non-negative integer" });
            return;
          }
          data.sortOrder = sortOrder as number;
        }

        if (isActive !== undefined) {
          if (typeof isActive !== "boolean") {
            res.status(400).json({ error: "isActive must be a boolean" });
            return;
          }
          data.isActive = isActive;
        }

        const category = await prisma.menuCategory.update({
          where: { id: existing.id },
          data,
          select: {
            id: true,
            name: true,
            sortOrder: true,
            isActive: true,
            _count: { select: { items: true } },
          },
        });

        res.json({ category });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: list menu items
  app.get("/api/admin/menu-items", requireAdmin, async (_req, res, next) => {
    try {
      const restaurant = await getRestaurant();

      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const categories = await prisma.menuCategory.findMany({
        where: { restaurantId: restaurant.id, isActive: true },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          name: true,
          items: {
            orderBy: { name: "asc" },
          },
        },
      });

      res.json({
        restaurant: { name: restaurant.name, currency: restaurant.currency },
        categories,
      });
    } catch (error) {
      next(error);
    }
  });

  // Admin: create a menu item
  app.post("/api/admin/menu-items", requireAdmin, async (req, res, next) => {
    try {
      const { categoryId, name, description, priceMinor, imageUrl } = req.body;

      if (
        typeof categoryId !== "string" ||
        typeof name !== "string" ||
        !name.trim() ||
        !Number.isSafeInteger(priceMinor) ||
        priceMinor < 1
      ) {
        res.status(400).json({
          error:
            "categoryId, name, and a positive integer priceMinor are required",
        });
        return;
      }

      const parsedImage = parseMenuImageUrl(imageUrl, { required: true });
      if (!parsedImage.ok) {
        res.status(400).json({ error: parsedImage.error });
        return;
      }

      const restaurant = await getRestaurant();

      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const category = await prisma.menuCategory.findFirst({
        where: {
          id: categoryId,
          restaurantId: restaurant.id,
          isActive: true,
        },
      });

      if (!category) {
        res.status(400).json({ error: "Invalid menu category" });
        return;
      }

      const item = await prisma.menuItem.create({
        data: {
          restaurantId: restaurant.id,
          categoryId,
          name: name.trim(),
          description:
            typeof description === "string" ? description.trim() || null : null,
          priceMinor,
          imageUrl: parsedImage.value,
        },
      });

      res.status(201).json({ item });
    } catch (error) {
      next(error);
    }
  });

  // Admin: update a menu item
  app.patch(
    "/api/admin/menu-items/:id",
    requireAdmin,
    async (req, res, next) => {
      try {
        const restaurant = await getRestaurant();

        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const existing = await prisma.menuItem.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
          },
        });

        if (!existing) {
          res.status(404).json({ error: "Menu item not found" });
          return;
        }

        const {
          categoryId,
          name,
          description,
          priceMinor,
          imageUrl,
          isAvailable,
        } = req.body;

        const data: {
          categoryId?: string;
          name?: string;
          description?: string | null;
          priceMinor?: number;
          imageUrl?: string | null;
          isAvailable?: boolean;
        } = {};

        if (categoryId !== undefined) {
          if (typeof categoryId !== "string") {
            res.status(400).json({ error: "categoryId must be a string" });
            return;
          }

          const category = await prisma.menuCategory.findFirst({
            where: {
              id: categoryId,
              restaurantId: restaurant.id,
              isActive: true,
            },
          });

          if (!category) {
            res.status(400).json({ error: "Invalid menu category" });
            return;
          }

          data.categoryId = categoryId;
        }

        if (name !== undefined) {
          if (typeof name !== "string" || !name.trim()) {
            res.status(400).json({ error: "name must not be empty" });
            return;
          }
          data.name = name.trim();
        }

        if (description !== undefined) {
          if (description !== null && typeof description !== "string") {
            res.status(400).json({ error: "Invalid description" });
            return;
          }
          data.description =
            typeof description === "string" ? description.trim() || null : null;
        }

        if (priceMinor !== undefined) {
          if (!Number.isSafeInteger(priceMinor) || priceMinor < 1) {
            res.status(400).json({
              error: "priceMinor must be a positive integer",
            });
            return;
          }
          data.priceMinor = priceMinor;
        }

        if (imageUrl !== undefined) {
          const parsedImage = parseMenuImageUrl(imageUrl, { required: true });
          if (!parsedImage.ok) {
            res.status(400).json({ error: parsedImage.error });
            return;
          }
          data.imageUrl = parsedImage.value;
        } else {
          const isOnlyAvailabilityToggle =
            isAvailable !== undefined &&
            categoryId === undefined &&
            name === undefined &&
            description === undefined &&
            priceMinor === undefined;
          if (!existing.imageUrl && !isOnlyAvailabilityToggle) {
            res.status(400).json({ error: "A food picture is required" });
            return;
          }
        }

        if (isAvailable !== undefined) {
          if (typeof isAvailable !== "boolean") {
            res.status(400).json({ error: "isAvailable must be a boolean" });
            return;
          }
          data.isAvailable = isAvailable;
        }

        const item = await prisma.menuItem.update({
          where: { id: existing.id },
          data,
        });

        if (
          data.imageUrl &&
          existing.imageUrl &&
          data.imageUrl !== existing.imageUrl
        ) {
          await cleanupUnusedMenuImage(prisma, existing.imageUrl);
        }

        res.json({ item });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: delete a menu item
  app.delete(
    "/api/admin/menu-items/:id",
    requireAdmin,
    async (req, res, next) => {
      try {
        const restaurant = await getRestaurant();

        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const existing = await prisma.menuItem.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
          },
        });

        if (!existing) {
          res.status(404).json({ error: "Item not found" });
          return;
        }

        await prisma.menuItem.delete({ where: { id: existing.id } });
        await cleanupUnusedMenuImage(prisma, existing.imageUrl);
        res.status(204).send();
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: list dining tables
  app.get("/api/admin/tables", requireAdmin, async (_req, res, next) => {
    try {
      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const tables = await prisma.diningTable.findMany({
        where: { restaurantId: restaurant.id },
        orderBy: { tableNumber: "asc" },
        select: {
          id: true,
          tableNumber: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { orders: true } },
        },
      });

      res.json({ tables });
    } catch (error) {
      next(error);
    }
  });

  // Admin: create a dining table and return its initial QR link once
  app.post("/api/admin/tables", requireAdmin, async (req, res, next) => {
    try {
      const { tableNumber } = req.body as { tableNumber?: unknown };
      if (
        typeof tableNumber !== "string" ||
        !tableNumber.trim() ||
        tableNumber.trim().length > 20
      ) {
        res
          .status(400)
          .json({ error: "Table number must be between 1 and 20 characters" });
        return;
      }

      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const trimmedNumber = tableNumber.trim();
      const existing = await prisma.diningTable.findFirst({
        where: { restaurantId: restaurant.id, tableNumber: trimmedNumber },
        select: { id: true },
      });
      if (existing) {
        res
          .status(409)
          .json({ error: "A table with this number already exists" });
        return;
      }

      const token = randomBytes(32).toString("hex");
      const table = await prisma.diningTable.create({
        data: {
          restaurantId: restaurant.id,
          tableNumber: trimmedNumber,
          qrTokenHash: hashQrToken(token),
        },
        select: {
          id: true,
          tableNumber: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { orders: true } },
        },
      });

      res.status(201).json({
        table,
        qrLink: {
          tableNumber: table.tableNumber,
          token,
          menuUrl: buildTableMenuUrl(
            config.webBaseUrl,
            restaurant.slug,
            token,
          ),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // Admin: update dining table number or active status
  app.patch("/api/admin/tables/:id", requireAdmin, async (req, res, next) => {
    try {
      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const existing = await prisma.diningTable.findFirst({
        where: { id: String(req.params.id), restaurantId: restaurant.id },
      });
      if (!existing) {
        res.status(404).json({ error: "Table not found" });
        return;
      }

      const { tableNumber, isActive } = req.body as {
        tableNumber?: unknown;
        isActive?: unknown;
      };
      const data: { tableNumber?: string; isActive?: boolean } = {};

      if (tableNumber !== undefined) {
        if (
          typeof tableNumber !== "string" ||
          !tableNumber.trim() ||
          tableNumber.trim().length > 20
        ) {
          res.status(400).json({
            error: "Table number must be between 1 and 20 characters",
          });
          return;
        }
        const trimmedNumber = tableNumber.trim();
        const duplicate = await prisma.diningTable.findFirst({
          where: {
            restaurantId: restaurant.id,
            tableNumber: trimmedNumber,
            NOT: { id: existing.id },
          },
          select: { id: true },
        });
        if (duplicate) {
          res
            .status(409)
            .json({ error: "A table with this number already exists" });
          return;
        }
        data.tableNumber = trimmedNumber;
      }

      if (isActive !== undefined) {
        if (typeof isActive !== "boolean") {
          res.status(400).json({ error: "isActive must be a boolean" });
          return;
        }
        data.isActive = isActive;
      }

      const table = await prisma.diningTable.update({
        where: { id: existing.id },
        data,
        select: {
          id: true,
          tableNumber: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { orders: true } },
        },
      });

      res.json({ table });
    } catch (error) {
      next(error);
    }
  });

  // Admin: rotate a single dining table's QR token
  app.post(
    "/api/admin/tables/:id/qr-token",
    requireAdmin,
    async (req, res, next) => {
      try {
        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const table = await prisma.diningTable.findFirst({
          where: { id: String(req.params.id), restaurantId: restaurant.id },
          select: { id: true, tableNumber: true, isActive: true },
        });
        if (!table) {
          res.status(404).json({ error: "Table not found" });
          return;
        }
        if (!table.isActive) {
          res
            .status(400)
            .json({ error: "Activate the table before generating a QR link" });
          return;
        }

        const token = randomBytes(32).toString("hex");
        await prisma.diningTable.update({
          where: { id: table.id },
          data: { qrTokenHash: hashQrToken(token) },
        });

        res.json({
          qrLink: {
            tableNumber: table.tableNumber,
            token,
            menuUrl: buildTableMenuUrl(
              config.webBaseUrl,
              restaurant.slug,
              token,
            ),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: generate/rotate secure QR links for all active dining tables.
  app.post(
    "/api/admin/tables/qr-tokens",
    requireAdmin,
    async (_req, res, next) => {
      try {
        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const tables = await prisma.diningTable.findMany({
          where: { restaurantId: restaurant.id, isActive: true },
          orderBy: { tableNumber: "asc" },
          select: { id: true, tableNumber: true },
        });

        const issued = [];
        for (const table of tables) {
          const token = randomBytes(32).toString("hex");
          await prisma.diningTable.update({
            where: { id: table.id },
            data: { qrTokenHash: hashQrToken(token) },
          });
          issued.push({
            tableNumber: table.tableNumber,
            token,
            menuUrl: buildTableMenuUrl(
              config.webBaseUrl,
              restaurant.slug,
              token,
            ),
          });
        }

        res.json({ tables: issued });
      } catch (error) {
        next(error);
      }
    },
  );

  // Customer: submit a dine-in order (CASH or ONLINE via Chapa / sandbox fallback).
  app.post("/api/public/restaurants/:slug/orders", async (req, res, next) => {
    try {
      const parsed = parseOrderPayload(req.body);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }

      const {
        tableToken,
        customerName,
        customerEmail,
        note,
        paymentMethod,
        quantities,
      } = parsed.data;

      if (
        paymentMethod === "ONLINE" &&
        !isChapaConfigured(paymentConfig) &&
        !config.allowSandboxPayments
      ) {
        res.status(503).json({
          error: "Online payment is currently unavailable. Please choose Cash.",
        });
        return;
      }

      const restaurant = await prisma.restaurant.findUnique({
        where: { slug: req.params.slug },
        select: { id: true, name: true, slug: true, currency: true, status: true },
      });
      if (!restaurant || restaurant.status !== "ACTIVE") {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      const tokenHash = hashQrToken(tableToken);
      const table = await prisma.diningTable.findFirst({
        where: {
          restaurantId: restaurant.id,
          qrTokenHash: tokenHash,
          isActive: true,
        },
        select: { id: true, tableNumber: true },
      });
      if (!table) {
        res.status(400).json({
          error:
            "This table QR code is invalid or inactive. Please scan the QR code at your table.",
        });
        return;
      }

      const txRef =
        paymentMethod === "ONLINE"
          ? `iba-${randomBytes(12).toString("hex")}`
          : null;
      const onlineProvider =
        paymentMethod === "ONLINE"
          ? isChapaConfigured(paymentConfig)
            ? "CHAPA"
            : "SANDBOX"
          : null;

      let order = await prisma.$transaction(async (tx) => {
        const menuItems = await tx.menuItem.findMany({
          where: {
            restaurantId: restaurant.id,
            id: { in: [...quantities.keys()] },
            isAvailable: true,
            category: { isActive: true },
          },
          select: { id: true, name: true, priceMinor: true },
        });

        if (menuItems.length !== quantities.size) {
          throw new Error("MENU_ITEMS_UNAVAILABLE");
        }

        const orderLines = menuItems.map((item) => {
          const quantity = quantities.get(item.id)!;
          return {
            menuItemId: item.id,
            itemName: item.name,
            quantity,
            unitPriceMinor: item.priceMinor,
            lineTotalMinor: item.priceMinor * quantity,
          };
        });
        const subtotalMinor = orderLines.reduce(
          (sum, line) => sum + line.lineTotalMinor,
          0,
        );

        return tx.order.create({
          data: {
            restaurantId: restaurant.id,
            diningTableId: table.id,
            customerName,
            note,
            subtotalMinor,
            totalMinor: subtotalMinor,
            paymentMethod,
            paymentStatus: paymentMethod === "ONLINE" ? "PENDING" : "UNPAID",
            paymentProvider: onlineProvider,
            paymentReference: txRef,
            items: { create: orderLines },
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });
      });

      if (paymentMethod === "ONLINE" && txRef) {
        try {
          const initialized = await initializeOnlinePayment(
            {
              orderId: order.id,
              txRef,
              restaurantSlug: restaurant.slug,
              restaurantName: restaurant.name,
              currency: restaurant.currency,
              totalMinor: order.totalMinor,
              tableToken,
              customerName,
              customerEmail,
            },
            paymentConfig,
          );

          order = await prisma.order.update({
            where: { id: order.id },
            data: {
              paymentProvider: initialized.provider,
              checkoutUrl: initialized.checkoutUrl,
            },
            include: {
              diningTable: { select: { tableNumber: true } },
              items: true,
            },
          });
        } catch (err) {
          order = await prisma.order.update({
            where: { id: order.id },
            data: { paymentStatus: "FAILED" },
            include: {
              diningTable: { select: { tableNumber: true } },
              items: true,
            },
          });
          realtime.publish("order.created", order as RealtimeOrderPayload);
          res.status(502).json({
            error:
              err instanceof Error
                ? err.message
                : "Could not start online payment. Please try Cash.",
          });
          return;
        }
      }

      realtime.publish("order.created", order as RealtimeOrderPayload);

      const { diningTable, ...orderData } = order;
      res.status(201).json({
        order: {
          ...orderData,
          tableNumber: diningTable.tableNumber,
        },
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "MENU_ITEMS_UNAVAILABLE"
      ) {
        res.status(409).json({
          error:
            "One or more selected items are no longer available. Refresh the menu and try again.",
        });
        return;
      }
      next(error);
    }
  });

  // Customer: check order status using the table's QR token.
  app.get(
    "/api/public/restaurants/:slug/orders/:id",
    async (req, res, next) => {
      try {
        const tableToken = req.query.tableToken;
        if (
          typeof tableToken !== "string" ||
          !/^[a-f0-9]{64}$/i.test(tableToken)
        ) {
          res.status(400).json({ error: "A valid table token is required" });
          return;
        }

        const restaurant = await prisma.restaurant.findUnique({
          where: { slug: req.params.slug },
          select: { id: true, status: true },
        });
        if (!restaurant || restaurant.status !== "ACTIVE") {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const order = await prisma.order.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
            diningTable: {
              qrTokenHash: hashQrToken(tableToken),
              isActive: true,
            },
          },
          select: {
            id: true,
            status: true,
            paymentMethod: true,
            paymentStatus: true,
            paymentProvider: true,
            checkoutUrl: true,
            paidAt: true,
            customerName: true,
            note: true,
            subtotalMinor: true,
            totalMinor: true,
            createdAt: true,
            updatedAt: true,
            diningTable: { select: { tableNumber: true } },
            items: {
              select: {
                itemName: true,
                quantity: true,
                unitPriceMinor: true,
                lineTotalMinor: true,
              },
            },
          },
        });

        if (!order) {
          res.status(404).json({ error: "Order not found" });
          return;
        }

        const { diningTable, ...orderData } = order;
        res.json({
          order: {
            ...orderData,
            tableNumber: diningTable.tableNumber,
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Customer: SSE stream for live order status & payment updates.
  app.get(
    "/api/public/restaurants/:slug/orders/:id/events",
    async (req, res, next) => {
      try {
        const tableToken = req.query.tableToken;
        if (
          typeof tableToken !== "string" ||
          !/^[a-f0-9]{64}$/i.test(tableToken)
        ) {
          res.status(400).json({ error: "A valid table token is required" });
          return;
        }

        const restaurant = await prisma.restaurant.findUnique({
          where: { slug: req.params.slug },
          select: { id: true, status: true },
        });
        if (!restaurant || restaurant.status !== "ACTIVE") {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const order = await prisma.order.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
            diningTable: {
              qrTokenHash: hashQrToken(tableToken),
              isActive: true,
            },
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });

        if (!order) {
          res.status(404).json({ error: "Order not found" });
          return;
        }

        realtime.subscribeOrder(
          order.id,
          order as RealtimeOrderPayload,
          req,
          res,
        );
      } catch (error) {
        next(error);
      }
    },
  );

  // Customer: verify Chapa online payment after returning from checkout.
  app.post(
    "/api/public/restaurants/:slug/orders/:id/payment/verify",
    async (req, res, next) => {
      try {
        const { tableToken } = req.body as { tableToken?: unknown };
        if (
          typeof tableToken !== "string" ||
          !/^[a-f0-9]{64}$/i.test(tableToken)
        ) {
          res.status(400).json({ error: "A valid table token is required" });
          return;
        }

        const restaurant = await prisma.restaurant.findUnique({
          where: { slug: req.params.slug },
          select: { id: true, currency: true, status: true },
        });
        if (!restaurant || restaurant.status !== "ACTIVE") {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const order = await prisma.order.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
            diningTable: {
              qrTokenHash: hashQrToken(tableToken),
              isActive: true,
            },
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });

        if (!order) {
          res.status(404).json({ error: "Order not found" });
          return;
        }

        if (order.paymentStatus === "PAID") {
          const { diningTable, ...orderData } = order;
          res.json({
            order: { ...orderData, tableNumber: diningTable.tableNumber },
          });
          return;
        }

        if (
          order.paymentProvider === "CHAPA" &&
          order.paymentReference &&
          isChapaConfigured(paymentConfig)
        ) {
          const verification = await verifyChapaTransaction(
            order.paymentReference,
            restaurant.currency,
            order.totalMinor,
            paymentConfig,
          );

          if (
            verification.status === "PAID" ||
            verification.status === "FAILED"
          ) {
            const updated = await prisma.order.update({
              where: { id: order.id },
              data: {
                paymentStatus: verification.status,
                ...(verification.status === "PAID"
                  ? { paidAt: new Date() }
                  : {}),
              },
              include: {
                diningTable: { select: { tableNumber: true } },
                items: true,
              },
            });
            realtime.publish("order.updated", updated as RealtimeOrderPayload);
            const { diningTable, ...orderData } = updated;
            res.json({
              order: { ...orderData, tableNumber: diningTable.tableNumber },
            });
            return;
          }
        }

        const { diningTable, ...orderData } = order;
        res.json({
          order: { ...orderData, tableNumber: diningTable.tableNumber },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Customer: local sandbox checkout completion (disabled when Chapa key is configured).
  app.post(
    "/api/public/restaurants/:slug/orders/:id/sandbox-complete",
    async (req, res, next) => {
      try {
        if (isChapaConfigured(paymentConfig) || !config.allowSandboxPayments) {
          res.status(404).json({ error: "Sandbox checkout is disabled" });
          return;
        }

        const { tableToken, paymentReference, outcome } = req.body as {
          tableToken?: unknown;
          paymentReference?: unknown;
          outcome?: unknown;
        };

        if (
          typeof tableToken !== "string" ||
          !/^[a-f0-9]{64}$/i.test(tableToken) ||
          typeof paymentReference !== "string" ||
          (outcome !== "PAID" && outcome !== "FAILED")
        ) {
          res.status(400).json({ error: "Invalid sandbox payment request" });
          return;
        }

        const restaurant = await prisma.restaurant.findUnique({
          where: { slug: req.params.slug },
          select: { id: true, status: true },
        });
        if (!restaurant || restaurant.status !== "ACTIVE") {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }

        const order = await prisma.order.findFirst({
          where: {
            id: String(req.params.id),
            restaurantId: restaurant.id,
            paymentReference,
            paymentProvider: "SANDBOX",
            diningTable: {
              qrTokenHash: hashQrToken(tableToken),
              isActive: true,
            },
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });

        if (!order) {
          res.status(404).json({ error: "Order not found" });
          return;
        }

        const updated = await prisma.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: outcome,
            ...(outcome === "PAID" ? { paidAt: new Date() } : {}),
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });

        realtime.publish("order.updated", updated as RealtimeOrderPayload);
        const { diningTable, ...orderData } = updated;
        res.json({
          order: { ...orderData, tableNumber: diningTable.tableNumber },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: SSE stream for instant new order & status updates.
  app.get("/api/admin/orders/events", requireAdmin, async (req, res, next) => {
    try {
      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }

      realtime.subscribeAdmin(restaurant.id, req, res);
    } catch (error) {
      next(error);
    }
  });

  // Admin: view recent orders.
  app.get("/api/admin/orders", requireAdmin, async (_req, res, next) => {
    try {
      const restaurant = await getRestaurant();
      if (!restaurant) {
        res.status(404).json({ error: "Restaurant not found" });
        return;
      }
      const orders = await prisma.order.findMany({
        where: { restaurantId: restaurant.id },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          diningTable: { select: { tableNumber: true } },
          items: true,
        },
      });
      res.json({ orders });
    } catch (error) {
      next(error);
    }
  });

  // Admin: update an order's preparation status.
  app.patch(
    "/api/admin/orders/:id/status",
    requireAdmin,
    async (req, res, next) => {
      try {
        const allowed = [
          "CONFIRMED",
          "PREPARING",
          "READY",
          "SERVED",
          "CANCELLED",
        ];
        const status = req.body?.status;
        if (typeof status !== "string" || !allowed.includes(status)) {
          res.status(400).json({ error: "Invalid order status" });
          return;
        }
        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }
        const existing = await prisma.order.findFirst({
          where: { id: String(req.params.id), restaurantId: restaurant.id },
          select: { id: true, status: true },
        });
        if (!existing) {
          res.status(404).json({ error: "Order not found" });
          return;
        }
        const updated = await prisma.order.update({
          where: { id: existing.id },
          data: {
            status: status as
              | "CONFIRMED"
              | "PREPARING"
              | "READY"
              | "SERVED"
              | "CANCELLED",
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });
        realtime.publish("order.updated", updated as RealtimeOrderPayload);
        res.json({ order: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  // Admin: update an order's payment status.
  app.patch(
    "/api/admin/orders/:id/payment",
    requireAdmin,
    async (req, res, next) => {
      try {
        const allowed = ["UNPAID", "PENDING", "PAID", "FAILED", "REFUNDED"];
        const paymentStatus = req.body?.paymentStatus;
        if (typeof paymentStatus !== "string" || !allowed.includes(paymentStatus)) {
          res.status(400).json({ error: "Invalid payment status" });
          return;
        }
        const restaurant = await getRestaurant();
        if (!restaurant) {
          res.status(404).json({ error: "Restaurant not found" });
          return;
        }
        const existing = await prisma.order.findFirst({
          where: { id: String(req.params.id), restaurantId: restaurant.id },
          select: { id: true },
        });
        if (!existing) {
          res.status(404).json({ error: "Order not found" });
          return;
        }
        const updated = await prisma.order.update({
          where: { id: existing.id },
          data: {
            paymentStatus: paymentStatus as
              | "UNPAID"
              | "PENDING"
              | "PAID"
              | "FAILED"
              | "REFUNDED",
            ...(paymentStatus === "PAID" ? { paidAt: new Date() } : {}),
          },
          include: {
            diningTable: { select: { tableNumber: true } },
            items: true,
          },
        });
        realtime.publish("order.updated", updated as RealtimeOrderPayload);
        res.json({ order: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  // Central error handler
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error instanceof Error && error.message === "CORS origin not allowed") {
        res.status(403).json({ error: "CORS origin not allowed" });
        return;
      }
      const bodyError = error as { type?: string; status?: number };
      if (bodyError?.type === "entity.too.large" || bodyError?.status === 413) {
        res.status(413).json({
          error: "Uploaded file is too large (maximum 2 MB for food images)",
        });
        return;
      }
      if (bodyError?.type === "entity.parse.failed" || bodyError?.status === 400) {
        res.status(400).json({ error: "Invalid request payload" });
        return;
      }
      console.error(error);
      res.status(500).json({ error: "Internal server error" });
    },
  );

  return { app, realtime };
}
