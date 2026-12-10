/** What the IFC server's parse stream says, reduced to what an artifact keeps. */
export type IfcServerEvent =
  | { type: "start"; cacheKey: string }
  | {
      type: "batch";
      /** Position in the stream, from 1. */
      number: number;
      /** Where this batch's rows start among those of the whole stream. */
      vertexBase: number;
      indexBase: number;
      bytes: Uint8Array;
    }
  | { type: "progress"; processed: number; total: number }
  | {
      type: "complete";
      stats: Record<string, unknown>;
      metadata: Record<string, unknown>;
      meshCoordinateSpace: string | null;
      siteTransform: number[] | null;
      buildingTransform: number[] | null;
    }
  | { type: "error"; message: string };

const lineFeed = 0x0a;

/** Decode the server-sent events of a parse stream as its bytes arrive. */
export async function* readIfcServerEvents(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<IfcServerEvent> {
  let pending: Uint8Array[] = [];
  for await (const chunk of chunks) {
    let offset = 0;
    for (;;) {
      const end = chunk.indexOf(lineFeed, offset);
      if (end < 0) break;
      pending.push(chunk.subarray(offset, end));
      const event = parseLine(Buffer.concat(pending).toString("utf8"));
      pending = [];
      offset = end + 1;
      if (event) yield event;
    }
    if (offset < chunk.byteLength) pending.push(chunk.subarray(offset));
  }
}

function parseLine(line: string): IfcServerEvent | null {
  if (!line.startsWith("data:")) return null;
  const event: unknown = JSON.parse(line.slice(5));
  if (!isRecord(event)) return null;
  switch (event.type) {
    case "start":
      return { type: "start", cacheKey: text(event.cache_key) ?? "" };
    case "batch":
      return batch(event);
    case "progress":
      return typeof event.processed === "number" &&
        typeof event.total === "number"
        ? { type: "progress", processed: event.processed, total: event.total }
        : null;
    case "complete":
      return {
        type: "complete",
        stats: isRecord(event.stats) ? event.stats : {},
        metadata: isRecord(event.metadata) ? event.metadata : {},
        meshCoordinateSpace: text(event.mesh_coordinate_space),
        siteTransform: placement(event.site_transform),
        buildingTransform: placement(event.building_transform),
      };
    case "error":
      return {
        type: "error",
        message: text(event.message) ?? "IFC processing failed",
      };
    default:
      return null;
  }
}

/** A batch of a stream whose shapes are shared across batches. */
function batch(event: Record<string, unknown>): IfcServerEvent {
  const { batch_number, vertex_base, index_base, data } = event;
  // A server that ignores `stream_shapes=cross-batch` sends no bases.
  if (!isRowCount(vertex_base) || !isRowCount(index_base))
    throw new Error("The IFC server sent a batch without its shared offsets");
  if (!isRowCount(batch_number))
    throw new Error("The IFC server sent a batch without its number");
  if (typeof data !== "string" || !data)
    throw new Error("The IFC server sent a batch without data");
  return {
    type: "batch",
    number: batch_number,
    vertexBase: vertex_base,
    indexBase: index_base,
    bytes: Buffer.from(data, "base64"),
  };
}

const isRowCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown) =>
  typeof value === "string" && value ? value : null;

const placement = (value: unknown) =>
  Array.isArray(value) &&
  value.length === 16 &&
  value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
    ? (value as number[])
    : null;
