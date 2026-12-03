import "server-only";

import { getRuntimePrismaDatabase } from "@/server/database/runtime-database";
import { PrismaProjectRepository } from "@/server/projects/infrastructure/prisma-project-repository";

import { IfcCacheKeyService } from "./application/ifc-cache-key-service";
import { PrismaIfcCacheKeyRepository } from "./infrastructure/prisma-ifc-cache-key-repository";

export function getIfcCacheKeyService() {
  const database = getRuntimePrismaDatabase();
  return new IfcCacheKeyService(
    new PrismaProjectRepository(database),
    new PrismaIfcCacheKeyRepository(database),
  );
}
