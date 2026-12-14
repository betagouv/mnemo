import {
  storedUserSettingsSchema,
  type UserSettings,
} from "@mnemo/contracts/user-settings";
import type { MnemoPrismaDatabase } from "@mnemo/database";
import type { UserSettingsRepository } from "../application/user-settings-repository";

export class PrismaUserSettingsRepository implements UserSettingsRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  async findGlobal(userId: string) {
    const row = await this.database.user_settings.findFirst({
      where: { user_id: userId, project_id: null },
    });
    return row ? storedUserSettingsSchema.parse(row.settings) : null;
  }

  async saveGlobal(userId: string, settings: UserSettings) {
    // Prisma's upsert cannot target a unique key that holds a null project.
    await this.database.$executeRaw`
      INSERT INTO user_settings (user_id, project_id, settings)
      VALUES (${userId}::uuid, NULL, ${JSON.stringify(settings)}::jsonb)
      ON CONFLICT (user_id, project_id)
      DO UPDATE SET settings = EXCLUDED.settings, updated_at = CURRENT_TIMESTAMP`;
  }
}
