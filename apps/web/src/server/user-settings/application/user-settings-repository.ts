import type { UserSettings } from "@mnemo/contracts/user-settings";

/** The settings an account keeps across every project. */
export interface UserSettingsRepository {
  findGlobal(userId: string): Promise<UserSettings | null>;
  saveGlobal(userId: string, settings: UserSettings): Promise<void>;
}
