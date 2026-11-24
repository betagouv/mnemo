"use server";

import type {
  DeleteDataTableInput,
  SaveDataTableInput,
} from "@mnemo/contracts/data-tables";
import { ZodError } from "zod";
import { resolveActor } from "@/server/auth/resolve-actor";

import { DataTableConflictError } from "./application/data-table-repository";
import { DataTableAccessDeniedError } from "./application/data-table-service";
import { getDataTableService } from "./data-table-service-factory";

function message(error: unknown) {
  if (
    error instanceof DataTableAccessDeniedError ||
    error instanceof DataTableConflictError
  )
    return error.message;
  if (error instanceof ZodError)
    return "Vérifiez le nom, les colonnes et les filtres du tableau.";
  console.error("Data table mutation failed", error);
  return "Impossible d'enregistrer la modification. Réessayez.";
}

export async function saveDataTable(input: SaveDataTableInput) {
  const actor = await resolveActor();
  try {
    return { table: await getDataTableService().save(actor.id, input) };
  } catch (error) {
    return { error: message(error) };
  }
}

export async function deleteDataTable(input: DeleteDataTableInput) {
  const actor = await resolveActor();
  try {
    await getDataTableService().delete(actor.id, input);
    return { success: true };
  } catch (error) {
    return { error: message(error) };
  }
}
