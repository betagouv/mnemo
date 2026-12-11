import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { S3ObjectStorage } from "./s3-object-storage";

type ReceivedPut = { headers: IncomingHttpHeaders; body: Buffer };

/** A store that accepts any request and keeps what it was sent. */
async function startRecordingStore() {
  const received: ReceivedPut[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push({ headers: request.headers, body: Buffer.concat(chunks) });
      response.writeHead(200).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

describe("S3 streamed PUT", () => {
  let store: Awaited<ReturnType<typeof startRecordingStore>> | undefined;

  afterEach(async () => {
    await store?.close();
    store = undefined;
  });

  it("sends a small stream as it is, without a trailing checksum", async () => {
    store = await startRecordingStore();
    const storage = new S3ObjectStorage({
      endpoint: store.endpoint,
      publicEndpoint: store.endpoint,
      region: "eu-west-par",
      bucket: "mnemo",
      accessKeyId: "access-key",
      secretAccessKey: "secret-key",
    });

    await storage.writeObjectStream({
      objectKey: "artifacts/model.ifcstream",
      contentType: "application/octet-stream",
      contentLength: 3,
      body: (async function* () {
        yield new Uint8Array([1, 2, 3]);
      })(),
    });

    expect(store.received).toHaveLength(1);
    const [put] = store.received;
    expect(put?.headers["x-amz-trailer"]).toBeUndefined();
    expect(put?.headers["content-encoding"]).toBeUndefined();
    expect(put?.headers["content-length"]).toBe("3");
    expect(put?.body).toEqual(Buffer.from([1, 2, 3]));
  });
});
