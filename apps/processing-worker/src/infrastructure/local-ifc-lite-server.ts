import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { Readable } from "node:stream";

import { readIfcServerEvents } from "../application/ifc-server-events";
import type {
  IfcParseServer,
  IfcServerParse,
} from "../application/write-ifc-stream-artifact";

export type LocalIfcLiteServerOptions = {
  binaryPath: string;
  cacheDirectory: string;
  workerThreads: number;
  maxFileSizeMb: number;
};

/** The viewer reserves this id range per federated model. */
const federationMaxExpressId = 200_000_000;
/** One job owns the process: nothing else waits, so limits follow the job. */
const jobTimeoutSeconds = 4 * 60 * 60;
const startTimeoutMs = 60_000;
const dataModelPollMs = 1_000;
/** The fill is announced while the stream runs; a 404 after it means it failed. */
const dataModelMissingLimit = 10;

/** An IFC-Lite server process serving this job only, on the loopback. */
export class LocalIfcLiteServer implements IfcParseServer {
  private constructor(
    private readonly process: ChildProcess,
    private readonly baseUrl: string,
    private readonly token: string,
    readonly version: string,
  ) {}

  static async start(options: LocalIfcLiteServerOptions) {
    const port = await freePort();
    const token = randomBytes(24).toString("hex");
    const child = spawn(options.binaryPath, [], {
      env: {
        ...process.env,
        PORT: String(port),
        IFC_SERVER_API_TOKEN: token,
        CACHE_DIR: options.cacheDirectory,
        // The artifact keeps the stream: the server's own copy would only
        // hold the model in memory until the end.
        IFC_STREAM_GEOMETRY_CACHE: "off",
        // One slot: the data model is derived after the geometry, not beside it.
        IFC_MAX_CONCURRENT_PARSES: "1",
        IFC_ADMISSION_QUEUE_TIMEOUT_SECS: String(jobTimeoutSeconds),
        REQUEST_TIMEOUT_SECS: String(jobTimeoutSeconds),
        MAX_FILE_SIZE_MB: String(options.maxFileSizeMb),
        WORKER_THREADS: String(options.workerThreads),
        // The batch size the viewer's live stream uses.
        INITIAL_BATCH_SIZE: "10",
        MAX_BATCH_SIZE: "10",
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const version = await waitUntilHealthy(child, baseUrl);
      return new LocalIfcLiteServer(child, baseUrl, token, version);
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }
  }

  async parse(
    original: AsyncIterable<Uint8Array>,
    sizeBytes: number,
  ): Promise<IfcServerParse> {
    const boundary = `mnemo-${randomUUID()}`;
    const prefix = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="model.ifc"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    );
    const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
    async function* multipart() {
      yield prefix;
      yield* withinFederationRange(original);
      yield suffix;
    }
    // Repeated shapes are sent once for the whole stream: the artifact stays
    // close to the size of the distinct geometry.
    const response = await fetch(
      `${this.baseUrl}/api/v1/parse/parquet-stream?data_model_entities=rooted&parquet_layout=shared-shapes&stream_shapes=cross-batch`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": `multipart/form-data; boundary=${boundary}`,
          "content-length": String(prefix.length + sizeBytes + suffix.length),
        },
        body: Readable.toWeb(Readable.from(multipart())) as ReadableStream,
        duplex: "half",
      } as RequestInit,
    );
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`The IFC server answered HTTP ${response.status}`);
    }
    return {
      events: readIfcServerEvents(response.body),
      maxExpressId: federationMaxExpressId,
      dataModel: (cacheKey) => this.dataModel(cacheKey),
    };
  }

  async stop() {
    if (this.process.exitCode !== null) return;
    const exited = new Promise((resolve) => this.process.once("exit", resolve));
    this.process.kill("SIGTERM");
    await exited;
  }

  private async dataModel(cacheKey: string) {
    const deadline = Date.now() + jobTimeoutSeconds * 1_000;
    let missing = 0;
    while (Date.now() < deadline) {
      const response = await fetch(
        `${this.baseUrl}/api/v1/parse/data-model/${encodeURIComponent(cacheKey)}?data_model_entities=rooted`,
        { headers: { authorization: `Bearer ${this.token}` } },
      );
      // 202 announces a model still being derived: only 200 carries it.
      if (response.status === 200)
        return new Uint8Array(await response.arrayBuffer());
      await response.body?.cancel();
      if (response.status === 404) missing += 1;
      else if (response.status !== 202)
        throw new Error(
          `The IFC server answered HTTP ${response.status} for the data model`,
        );
      if (missing > dataModelMissingLimit)
        throw new Error("The IFC server did not derive the data model");
      await new Promise((resolve) => setTimeout(resolve, dataModelPollMs));
    }
    throw new Error("The IFC data model was not ready in time");
  }
}

/** Pass the original through, refusing ids beyond the federation range. */
async function* withinFederationRange(original: AsyncIterable<Uint8Array>) {
  let tail = "";
  for await (const chunk of original) {
    const text = tail + Buffer.from(chunk).toString("latin1");
    for (const match of text.matchAll(/#([0-9]{1,10})\s*=/g))
      if (Number(match[1]) > federationMaxExpressId)
        throw new Error(
          "IFC Express ID exceeds the supported federation range",
        );
    tail = text.slice(-32);
    yield chunk;
  }
}

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("No free port for the IFC server")),
      );
    });
  });
}

async function waitUntilHealthy(child: ChildProcess, baseUrl: string) {
  let stopped: string | null = null;
  child.once("exit", (code) => (stopped = `exit code ${code}`));
  child.once("error", (error) => (stopped = error.message));
  const deadline = Date.now() + startTimeoutMs;
  while (Date.now() < deadline) {
    if (stopped) throw new Error(`The IFC server did not start: ${stopped}`);
    try {
      const health = await fetch(`${baseUrl}/api/v1/health`);
      if (health.ok) {
        const body = (await health.json()) as { version?: unknown };
        return typeof body.version === "string" ? body.version : "unknown";
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The IFC server did not start in time");
}
