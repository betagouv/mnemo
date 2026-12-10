# ADR 0026: Keep the server processing of an IFC in object storage

- Status: proposed
- Date: 2026-12-10

## Context

IFC files above the browser limit are parsed by the IFC-Lite server each time
a viewer opens them ([ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md)).
The server keeps its result in a cache on the container's disk, lost at every
restart and delivery, and builds that cache in memory while it streams.

On a 1.2 GB IFC (21.4 million STEP instances, 176 million vertices), measured
with the production binary in a cgroup limited to 8 GB without swap:

- The parse is killed at 8 GB: the geometry cache holds the model until the
  stream ends, and the data model described every instance to keep 67,049.
- Without the geometry cache and with a data model that describes only the
  rows it keeps (`server-v2.0.1-mnemo.2`), the same parse peaks at 4.9 GB and
  ends in 39 s on 8 threads.
- The stream is 2.8 GB when each batch carries its own shapes, and 355 MB when
  a shape repeated in the model is sent once for the whole stream
  (`stream_shapes=cross-batch`): 50 of the 67 million triangles belong to 111
  shapes placed about 70 times each.

Scalingo offers no container above 8 GB in the region. A parse that crashes
the permanent IFC container interrupts every open viewer.

The viewer already replays the server's encoded answers from its browser
cache ([ADR 0023](0023-browser-cache-for-server-processed-ifc.md)), and point
clouds already keep a derived artifact beside their original, produced by a
one-off ([ADR 0016](0016-copc-only-point-clouds.md)).

## Options considered

- **Keep parsing on opening:** nothing to build, but the cache is lost at each
  restart, memory peaks happen while users wait, and the largest models cannot
  be read at all.
- **Persist the server's cache directory:** no new format, but the cache keys
  and layout are private to the server, and its geometry cache is the memory
  cost to remove.
- **Process in the permanent IFC container, written to object storage by
  Next.js:** no one-off, but a background parse competes for memory with the
  viewers' live streams.
- **Process once in a one-off and keep the stream in object storage
  (chosen):** the parse has the container for itself, and its result survives
  restarts and serves every member.

## Decision

After the upload of an IFC that the IFC server handles, Next.js queues a
durable `process_ifc` job. Its handler launches a one-off in the application
that already converts point clouds. The one-off starts the pinned IFC-Lite
server on its loopback, without the server's geometry cache and with one
parse slot, streams the original to it from object storage, and writes what
the server answers as one object beside the original:

`projects/<project>/assets/<asset>/derived/ifc-stream-v2/attempts/<job>-<attempt>/model.ifcstream`

The object holds a summary (statistics, metadata, baked frame), the geometry
batches in stream order, then the data model. The summary comes first although
the server sends it last, so that a reader places the model before its
geometry arrives. Shapes are
shared across batches: a batch brings only the shapes no earlier one did, with
the position of its rows in the whole stream, so batches are read in order and
a reader can draw a repeated shape as instances instead of copies. The format
is defined in `@mnemo/contracts/ifc-stream`; the format name is part of the
key, so a change of shape is a new prefix. `ifc-stream-v1`, written by a test
delivery, carried batches readable one by one: its objects are ignored. `ifc_processing_results` records
the current object of each asset, and asset and project deletion remove it.

The job never changes the asset's status: an IFC stays readable from its
original through the live stream, whatever the job does.

The viewer asks an authorized Next.js route for the artifact first, and
replays it through the pipeline of its browser cache. Without an artifact it
can read, it asks for a live parse as before.

The viewer reads the artifact in slices of 32 MiB (HTTP `Range`), each checked
against the permissions again. The scene and the browser copy set the pace of
the reading: on a 2.8 GB artifact, one long response was cut after a few
minutes by a reader slower than the network. A slice that fails is asked
again, and the `ETag` of the first slice (`If-Match`) stops a reading whose
artifact was replaced meanwhile.

The viewer decodes the batches in order, since each builds on the shapes of
the ones before. A shape placed at least eight times with an opaque colour
stays shared and is handed to the renderer as GPU instances; the others are
expanded into meshes. The server writes a shape around its first occurrence,
so each template is centred on its bounding box and that offset folded into
its occurrences: the renderer culls an occurrence from the bounding sphere of
its template. The decoders are exported from `@ifc-lite/server-client` by a
pnpm patch, until
[LTplus-AG/ifc-lite#13181](https://github.com/LTplus-AG/ifc-lite/pull/13181)
is released.

This decision does not process the models uploaded before it, or remove the
permanent IFC container.

## Consequences

- **Benefits:** a model is parsed once, outside the request of a user; its
  result survives restarts and is shared by the members of a project; the
  1.2 GB model fits the largest container.
- **Costs and risks:** each processed IFC stores an artifact beside its
  original (355 MB for the 1.2 GB model). A batch cannot be decoded without
  the ones before it. The one-off application needs the
  IFC-Lite binary and is delivered before `mnemo-web`. The one-off spools the
  artifact on its disk before uploading it, since object storage needs its
  length. A failed job is not reported to the user while the live stream
  remains the reading path.
- **Follow-up:** process existing models and reprocess on a new server release;
  report processing on the project page; then scale the permanent IFC
  container to zero.

## Validation and review

In a cgroup limited to 8 GB without swap, the one-off processed the 1.2 GB
model in 48 s with a peak of 5.6 GB for the whole group, and wrote a 355 MB
artifact of 4,122 batches to the local bucket. The server alone peaks at
3.0 GB and 2.8 GB on the 657 MB and 559 MB models of the same project. A
browser test uploads a large IFC, reads the artifact produced by the real
server and opens the viewer from it without a live parse. Unit and PostgreSQL tests cover the format, the job protocol,
the lease guard, deletion and the unchanged asset status.

Not measured on Scalingo: the memory and disk of a real one-off container.

With the renderer's large-model settings, the four models of the reference
project (2.6 GB of IFC, 794 MB of artifacts) open in about 90 s from a
development server and orbit at 44 frames per second on an integrated GPU, on
a 3056×1576 canvas, with a 4.4 GB tab. A storey plan of a model drawn with
instances is the same as the plan of its expanded meshes.

Revisit if artifacts become a storage cost issue, or if the viewer needs
random access to batches instead of the stream order.

## References

- [ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md),
  [ADR 0023](0023-browser-cache-for-server-processed-ifc.md),
  [ADR 0024](0024-ifc-lite-server-from-fork.md)
- IFC-Lite server release
  [server-v2.0.1-mnemo.2](https://github.com/boehm-e/ifc-lite/releases/tag/server-v2.0.1-mnemo.2)
