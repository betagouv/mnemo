import { ifcStreamFormat } from "@mnemo/contracts/ifc-stream";
import type { ObjectStorage } from "@mnemo/storage";

import type { AssetService } from "@/server/assets/application/asset-service";

/** The stored processing of an IFC, as `ifc_processing_results` records it. */
export type IfcArtifact = {
  format: string;
  objectKey: string;
  sizeBytes: number;
  batchCount: number;
};

export interface IfcArtifactRepository {
  find(assetId: string): Promise<IfcArtifact | null>;
}

/** Serves the stored processing of an IFC to the members of its project. */
export class IfcArtifactService {
  constructor(
    private readonly assets: AssetService,
    private readonly storage: ObjectStorage,
    private readonly artifacts: IfcArtifactRepository,
  ) {}

  /** The artifact as a response, or null when the model has none to read. */
  async open(actorId: string, projectId: string, assetId: string) {
    const asset = await this.assets.locateOriginal(actorId, {
      projectId,
      assetId,
    });
    if (asset.kind !== "ifc" || asset.status !== "ready") return null;
    const artifact = await this.artifacts.find(assetId);
    // Another format is one this version of the viewer cannot replay.
    if (artifact?.format !== ifcStreamFormat) return null;

    const chunks = (await this.storage.readObjectStream(artifact.objectKey))[
      Symbol.asyncIterator
    ]();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() {
        await chunks.return?.();
      },
    });
    return new Response(body, {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(artifact.sizeBytes),
        "cache-control": "no-store",
        "x-mnemo-ifc-batch-count": String(artifact.batchCount),
      },
    });
  }
}
