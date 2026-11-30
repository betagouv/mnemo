import "server-only";

import { getRuntimePrismaDatabase } from "@/server/database/runtime-database";
import { PrismaProjectRepository } from "@/server/projects/infrastructure/prisma-project-repository";

import { DataTableService } from "./application/data-table-service";
import { PrismaDataTableRepository } from "./infrastructure/prisma-data-table-repository";

export function getDataTableService() {
  const database = getRuntimePrismaDatabase();
  return new DataTableService(
    new PrismaProjectRepository(database),
    new PrismaDataTableRepository(database),
  );
}
