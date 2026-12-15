import { randomUUID } from "node:crypto";
import {
  defaultUserSettings,
  type UserSettings,
} from "@mnemo/contracts/user-settings";
import { createPrismaDatabase } from "@mnemo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UserSettingsService } from "../application/user-settings-service";
import { PrismaUserSettingsRepository } from "./prisma-user-settings-repository";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
const database = createPrismaDatabase({
  connectionString: process.env.DATABASE_URL,
  maxConnections: 2,
});
const db = database.db;
const account = randomUUID(),
  otherAccount = randomUUID(),
  newAccount = randomUUID();
const service = new UserSettingsService(new PrismaUserSettingsRepository(db));
const styled = (renderStyle: UserSettings["renderStyle"]): UserSettings => ({
  ...defaultUserSettings,
  renderStyle,
});

describe("user settings", () => {
  beforeAll(async () => {
    await db.users.createMany({
      data: [account, otherAccount, newAccount].map((id) => ({
        id,
        email: `${id}@example.test`,
        display_name: "Réglages",
      })),
    });
  });
  afterAll(async () => {
    await db.users.deleteMany({
      where: { id: { in: [account, otherAccount, newAccount] } },
    });
    await database.close();
  });

  it("gives the default settings to an account that never saved any", async () => {
    await expect(service.get(newAccount)).resolves.toEqual(styled("color"));
  });

  it("replaces an account's settings without touching another account", async () => {
    await service.save(account, styled("grayscale"));
    await service.save(otherAccount, styled("grayscale"));
    await service.save(account, styled("realistic"));

    await expect(service.get(account)).resolves.toEqual(styled("realistic"));
    await expect(service.get(otherAccount)).resolves.toEqual(
      styled("grayscale"),
    );
    await expect(
      db.user_settings.count({ where: { user_id: account } }),
    ).resolves.toBe(1);
  });

  it("refuses a style the application does not offer", async () => {
    await expect(
      service.save(account, styled("wireframe" as "color")),
    ).rejects.toThrow();
  });

  it("removes the settings with the account", async () => {
    await service.save(newAccount, styled("grayscale"));
    await db.users.delete({ where: { id: newAccount } });
    await expect(
      db.user_settings.count({ where: { user_id: newAccount } }),
    ).resolves.toBe(0);
  });
});
