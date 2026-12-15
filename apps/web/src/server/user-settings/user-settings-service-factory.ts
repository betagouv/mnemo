import { getRuntimePrismaDatabase } from "@/server/database/runtime-database";
import { UserSettingsService } from "./application/user-settings-service";
import { PrismaUserSettingsRepository } from "./infrastructure/prisma-user-settings-repository";

export function getUserSettingsService() {
  return new UserSettingsService(
    new PrismaUserSettingsRepository(getRuntimePrismaDatabase()),
  );
}
