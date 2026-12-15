"use server";

import { ZodError } from "zod";
import type { UserSettings } from "@mnemo/contracts/user-settings";
import { resolveActor } from "@/server/auth/resolve-actor";
import { getUserSettingsService } from "./user-settings-service-factory";

export async function saveUserSettings(input: UserSettings) {
  const actor = await resolveActor();
  try {
    return { settings: await getUserSettingsService().save(actor.id, input) };
  } catch (error) {
    if (error instanceof ZodError) return { error: "Ce réglage est invalide." };
    console.error("User settings save failed", error);
    return { error: "Impossible d'enregistrer vos réglages. Réessayez." };
  }
}
