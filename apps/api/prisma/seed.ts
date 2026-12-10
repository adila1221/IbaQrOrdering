import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is missing from apps/api/.env");
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;

  if (!adminEmail || !adminPassword || adminPassword.length < 12) {
    throw new Error(
      "Set SEED_ADMIN_EMAIL and a SEED_ADMIN_PASSWORD of at least 12 characters in apps/api/.env",
    );
  }

  // 1. Create or update the restaurant.
  const restaurant = await prisma.restaurant.upsert({
    where: { slug: "iba" },
    update: {
      name: "IBA",
      currency: "ETB",
      timezone: "Africa/Addis_Ababa",
    },
    create: {
      name: "IBA",
      slug: "iba",
      currency: "ETB",
      timezone: "Africa/Addis_Ababa",
    },
  });

  // 2. Create the development admin account.
  const passwordHash = await bcrypt.hash(adminPassword, 12);

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: "Restaurant Admin",
      passwordHash,
      status: "ACTIVE",
    },
    create: {
      name: "Restaurant Admin",
      email: adminEmail,
      passwordHash,
      status: "ACTIVE",
    },
  });

  // 3. Give the admin access to this restaurant.
  await prisma.restaurantMembership.upsert({
    where: {
      restaurantId_userId: {
        restaurantId: restaurant.id,
        userId: admin.id,
      },
    },
    update: { role: "ADMIN" },
    create: {
      restaurantId: restaurant.id,
      userId: admin.id,
      role: "ADMIN",
    },
  });

  // 4. Create three dining tables.
  // Existing QR tokens remain unchanged on subsequent seed runs.
  for (const tableNumber of ["1", "2", "3"]) {
    const existing = await prisma.diningTable.findFirst({
      where: {
        restaurantId: restaurant.id,
        tableNumber,
      },
    });

    if (!existing) {
      const qrToken = randomBytes(32).toString("hex");

      await prisma.diningTable.create({
        data: {
          restaurantId: restaurant.id,
          tableNumber,
          qrTokenHash: hashToken(qrToken),
        },
      });

      console.log(
        `Created Table ${tableNumber}. QR token generated; keep it private.`,
      );
    }
  }

  // 5. Create menu categories.
  const categoryNames = ["Main Dishes", "Drinks"];

  for (const [sortOrder, name] of categoryNames.entries()) {
    await prisma.menuCategory.upsert({
      where: {
        restaurantId_name: {
          restaurantId: restaurant.id,
          name,
        },
      },
      update: { isActive: true, sortOrder },
      create: {
        restaurantId: restaurant.id,
        name,
        sortOrder,
      },
    });
  }

  const mainDishes = await prisma.menuCategory.findUniqueOrThrow({
    where: {
      restaurantId_name: {
        restaurantId: restaurant.id,
        name: "Main Dishes",
      },
    },
  });

  const drinks = await prisma.menuCategory.findUniqueOrThrow({
    where: {
      restaurantId_name: {
        restaurantId: restaurant.id,
        name: "Drinks",
      },
    },
  });

  // 6. Insert sample menu items.
  // Prices are in minor units: 100 cents = 1 ETB.
  const menuItems = [
    {
      categoryId: mainDishes.id,
      name: "Doro Wat",
      description: "Traditional Ethiopian spicy chicken stew.",
      priceMinor: 45000,
      imageUrl: "/images/menu/doro-wat.jpg",
    },
    {
      categoryId: mainDishes.id,
      name: "Tibs",
      description: "Sautéed beef with onions and spices.",
      priceMinor: 38000,
      imageUrl: "/images/menu/tibs.jpg",
    },
    {
      categoryId: mainDishes.id,
      name: "Shiro",
      description: "Seasoned chickpea stew served with injera.",
      priceMinor: 18000,
      imageUrl: "/images/menu/shiro.jpg",
    },
    {
      categoryId: mainDishes.id,
      name: "Injera",
      description: "Traditional Ethiopian fermented flatbread.",
      priceMinor: 3000,
      imageUrl: "/images/menu/injera.jpg",
    },
    {
      categoryId: drinks.id,
      name: "Macchiato",
      description: "Ethiopian-style espresso with milk.",
      priceMinor: 7000,
      imageUrl: "/images/menu/macchiato.jpg",
    },
  ];

  for (const item of menuItems) {
    const existing = await prisma.menuItem.findFirst({
      where: {
        restaurantId: restaurant.id,
        name: item.name,
      },
    });

    if (existing) {
      await prisma.menuItem.update({
        where: { id: existing.id },
        data: {
          ...item,
          imageUrl: existing.imageUrl || item.imageUrl,
          isAvailable: true,
        },
      });
    } else {
      await prisma.menuItem.create({
        data: {
          restaurantId: restaurant.id,
          ...item,
        },
      });
    }
  }

  console.log("Seed completed successfully.");
  console.log(`Restaurant: ${restaurant.name} (${restaurant.slug})`);
  console.log(`Admin: ${admin.email}`);
  console.log("Tables: 3");
  console.log(`Sample menu items: ${menuItems.length}`);
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
