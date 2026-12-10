import { createReadStream } from "node:fs";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

import { ifcStreamFormat } from "@mnemo/contracts/ifc-stream";
import type { ObjectStorage } from "@mnemo/storage";

import {
  remoteIfcArtifactKey,
  type IfcProcessingResult,
  type RemoteIfcJob,
} from "../application/remote-ifc-protocol";
import type { ReportProcessingProgress } from "../application/remote-job-progress";
import type { IfcStreamArtifactBuilder } from "../application/run-remote-ifc-job";
import {
  writeIfcStreamArtifact,
  type IfcParseServer,
} from "../application/write-ifc-stream-artifact";

const processor = "ifc-lite-server";

/**
 * Writes the batches to a local file, then uploads the artifact: object
 * storage needs its length first, the summary that opens it is known only
 * when the parse ends, and the model must not be held in memory meanwhile.
 */
export class SpooledIfcStreamArtifactBuilder implements IfcStreamArtifactBuilder {
  constructor(
    private readonly storage: ObjectStorage,
    private readonly server: IfcParseServer,
    private readonly workDirectory: string,
  ) {}

  async build(
    job: RemoteIfcJob,
    reportProgress: ReportProcessingProgress,
  ): Promise<IfcProcessingResult> {
    const path = join(this.workDirectory, "batches");
    try {
      const { head, tail, ...written } = await this.spool(
        job,
        path,
        reportProgress,
      );
      const objectKey = remoteIfcArtifactKey(job);
      reportProgress({ phase: "publishing", percent: null });
      await this.storage.writeObjectStream({
        objectKey,
        contentType: "application/octet-stream",
        contentLength: written.sizeBytes,
        body: Readable.from(
          (async function* () {
            yield head;
            yield* createReadStream(path);
            yield tail;
          })(),
        ),
      });
      return {
        format: ifcStreamFormat,
        processor,
        processorVersion: this.server.version,
        objectKey,
        ...written,
      };
    } finally {
      await rm(path, { force: true });
    }
  }

  private async spool(
    job: RemoteIfcJob,
    path: string,
    reportProgress: ReportProcessingProgress,
  ) {
    const file = await open(path, "wx", 0o600);
    try {
      const parse = await this.server.parse(
        await this.storage.readObjectStream(job.originalObjectKey),
        job.sizeBytes,
      );
      return await writeIfcStreamArtifact(
        parse,
        { write: (bytes) => file.appendFile(bytes) },
        reportProgress,
      );
    } finally {
      await file.close();
    }
  }
}
