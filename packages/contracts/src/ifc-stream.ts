import { z } from "zod";

/**
 * A server-processed IFC kept beside its original: what the IFC server
 * streams for one model, in the order the viewer consumes it.
 *
 * Layout: the magic, then frames `kind (1 byte) | length (u32 LE) | payload`.
 * Geometry batches come first, in stream order, then one summary, then the
 * data model.
 */
export const ifcStreamFormat = "ifc-stream-v1";

const magic = new TextEncoder().encode("MNEMOIFC1\n");
const frameHeaderBytes = 5;
const maximumFrameBytes = 0xffff_ffff;

const frameCodes = { batch: 0x42, summary: 0x53, dataModel: 0x44 } as const;
export type IfcStreamFrameKind = keyof typeof frameCodes;
export type IfcStreamFrame = { kind: IfcStreamFrameKind; payload: Uint8Array };

const placementMatrixSchema = z.array(z.number().finite()).length(16);

/** The end of the server's stream, with what its headers said of the model. */
export const ifcStreamSummarySchema = z.strictObject({
  /** Highest STEP instance id of the original, for the federation id ranges. */
  maxExpressId: z.number().int().positive().safe(),
  cacheKey: z.string().min(1),
  batchCount: z.number().int().nonnegative().safe(),
  stats: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()),
  /** How the server baked the vertices: `site_local`, `model_rtc` or `raw_ifc`. */
  meshCoordinateSpace: z.string().min(1).nullable(),
  /** IfcSite and IfcBuilding placements, column-major, Z up, metres. */
  siteTransform: placementMatrixSchema.nullable(),
  buildingTransform: placementMatrixSchema.nullable(),
});
export type IfcStreamSummary = z.infer<typeof ifcStreamSummarySchema>;

export function ifcStreamHeader() {
  return magic.slice();
}

/** The bytes that announce a frame; its payload follows as is. */
export function ifcStreamFrameHeader(kind: IfcStreamFrameKind, length: number) {
  if (!Number.isInteger(length) || length < 0 || length > maximumFrameBytes)
    throw new Error(`An IFC stream frame cannot hold ${length} bytes`);
  const header = new Uint8Array(frameHeaderBytes);
  header[0] = frameCodes[kind];
  new DataView(header.buffer).setUint32(1, length, true);
  return header;
}

/** Read the frames of an artifact as its bytes arrive. */
export async function* readIfcStreamFrames(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<IfcStreamFrame> {
  const reader = new ChunkReader(chunks);
  const start = await reader.take(magic.length);
  if (!start || start.some((byte, index) => byte !== magic[index]))
    throw new Error("Not an IFC stream artifact");
  for (;;) {
    const header = await reader.take(frameHeaderBytes);
    if (!header) return;
    const kind = frameKinds.get(header[0]!);
    if (!kind) throw new Error("Unknown IFC stream frame");
    const length = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength,
    ).getUint32(1, true);
    const payload = await reader.take(length);
    if (!payload) throw new Error("The IFC stream artifact is truncated");
    yield { kind, payload };
  }
}

const frameKinds = new Map<number, IfcStreamFrameKind>(
  (Object.keys(frameCodes) as IfcStreamFrameKind[]).map((kind) => [
    frameCodes[kind],
    kind,
  ]),
);

/** Hands out exact byte counts from chunks of any size. */
class ChunkReader {
  private readonly source: AsyncIterator<Uint8Array>;
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;

  constructor(chunks: AsyncIterable<Uint8Array>) {
    this.source = chunks[Symbol.asyncIterator]();
  }

  /** The next `length` bytes; null at a clean end, an error inside a value. */
  async take(length: number) {
    while (this.pendingBytes < length) {
      const next = await this.source.next();
      if (next.done) {
        if (this.pendingBytes === 0) return null;
        throw new Error("The IFC stream artifact is truncated");
      }
      this.pending.push(next.value);
      this.pendingBytes += next.value.byteLength;
    }
    const taken = new Uint8Array(length);
    let filled = 0;
    while (filled < length) {
      const chunk = this.pending[0]!;
      const part = chunk.subarray(0, length - filled);
      taken.set(part, filled);
      filled += part.byteLength;
      if (part.byteLength === chunk.byteLength) this.pending.shift();
      else this.pending[0] = chunk.subarray(part.byteLength);
    }
    this.pendingBytes -= length;
    return taken;
  }
}
