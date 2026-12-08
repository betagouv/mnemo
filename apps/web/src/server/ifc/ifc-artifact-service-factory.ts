import "server-only";

import { getAssetService } from "@/server/assets/asset-service-factory";
import { getRuntimePrismaDatabase } from "@/server/database/runtime-database";
import { getRuntimeObjectStorage } from "@/server/storage/runtime-object-storage";

import { IfcArtifactService } from "./application/ifc-artifact-service";
import { PrismaIfcArtifactRepository } from "./infrastructure/prisma-ifc-artifact-repository";

export function getIfcArtifactService() {
  return new IfcArtifactService(
    getAssetService(),
    getRuntimeObjectStorage(),
    new PrismaIfcArtifactRepository(getRuntimePrismaDatabase()),
  );
}
