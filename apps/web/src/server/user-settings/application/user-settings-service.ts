import {
  defaultUserSettings,
  userSettingsSchema,
  type UserSettings,
} from "@mnemo/contracts/user-settings";
import type { UserSettingsRepository } from "./user-settings-repository";

/** An account reads and writes its own settings only: the actor is the owner. */
export class UserSettingsService {
  constructor(private readonly settings: UserSettingsRepository) {}

  async get(actorId: string): Promise<UserSettings> {
    return (await this.settings.findGlobal(actorId)) ?? defaultUserSettings;
  }

  async save(actorId: string, input: UserSettings): Promise<UserSettings> {
    const parsed = userSettingsSchema.parse(input);
    await this.settings.saveGlobal(actorId, parsed);
    return parsed;
  }
}
