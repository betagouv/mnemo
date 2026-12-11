import { createHash } from "node:crypto";

import { ifcStreamFormat } from "@mnemo/contracts/ifc-stream";
import type { ByteRange, ObjectStorage } from "@mnemo/storage";

import type { AssetService } from "@/server/assets/application/asset-service";

/** The stored processing of an IFC, as `ifc_processing_results` records it. */
export type IfcArtifact = {
  format: string;
  objectKey: string;
  sizeBytes: number;
};

/** What a reader asks of the artifact: a slice, and the version it began with. */
export type IfcArtifactRequest = {
  range?: ByteRange;
  /** The `etag` of an earlier slice: the artifact must still be that one. */
  version?: string;
};

/** Names one stored artifact: a model processed again gets another key. */
const versionOf = (artifact: IfcArtifact) =>
  `"${createHash("sha256").update(artifact.objectKey).digest("hex").slice(0, 32)}"`;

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

  /**
   * The artifact as a response, or null when the model has none to read. A
   * viewer reads it in slices: a long response would not survive a reader
   * slower than the network.
   */
  async open(
    actorId: string,
    projectId: string,
    assetId: string,
    { range, version }: IfcArtifactRequest = {},
  ) {
    const asset = await this.assets.locateOriginal(actorId, {
      projectId,
      assetId,
    });
    if (asset.kind !== "ifc" || asset.status !== "ready") return null;
    const artifact = await this.artifacts.find(assetId);
    // Another format is one this version of the viewer cannot replay.
    if (artifact?.format !== ifcStreamFormat) return null;

    const etag = versionOf(artifact);
    if (version !== undefined && version !== etag)
      return new Response(null, { status: 412, headers: { etag } });
    const size = artifact.sizeBytes;
    if (range && (range.start > range.end || range.start >= size))
      return new Response(null, {
        status: 416,
        headers: { "content-range": `bytes */${size}` },
      });
    const slice = range && { ...range, end: Math.min(range.end, size - 1) };

    const chunks = (
      await this.storage.readObjectStream(artifact.objectKey, slice)
    )[Symbol.asyncIterator]();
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
      status: slice ? 206 : 200,
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(slice ? slice.end - slice.start + 1 : size),
        ...(slice
          ? { "content-range": `bytes ${slice.start}-${slice.end}/${size}` }
          : {}),
        etag,
        "cache-control": "no-store",
      },
    });
  }
}
