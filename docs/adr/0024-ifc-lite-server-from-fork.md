# ADR 0024: Run the IFC-Lite server built from the Mnemo fork

- Status: proposed
- Date: 2026-12-03

## Context

When an `IfcSite` placement carries a translation, the IFC-Lite server bakes
vertices in the site frame: `Rᵀ·(P − t)`. Its `parse/parquet-stream` endpoint,
which Mnemo uses, reports only `origin_shift = t`. The site rotation is lost,
so models whose georeferenced placement is on the site (Revit IFC 2x3 exports,
the Louvre 11p model) render turned around their site origin. The server
computes `mesh_coordinate_space` and `site_transform` but sends them only on
the `X-IFC-Metadata` header of `parse/parquet`. Up to server 4.2.0, the
stream's `complete` event omits them.

`@ifc-lite/server-bin` downloads releases of `LTplus-AG/ifc-lite` only.

## Options considered

- **Wait for an upstream release:** no maintenance, but the defect remains
  for an unknown time.
- **Read the server's cached metadata from the gateway:** no fork, but the
  cache key is undocumented and written after the `complete` event.
- **Build the server from `boehm-e/ifc-lite`:** a small, testable patch, at
  the cost of maintaining a release as for the WASM package (ADR 0019).

## Decision

Run `ifc-lite-server` built from the `mnemo/server-v2.0.1-site-frame` branch
of `boehm-e/ifc-lite`: upstream `server-v2.0.1` plus the `complete` event
fields. The fork's `mnemo-server-binary` workflow builds the Linux x64 binary
on Ubuntu 22.04 with `--profile server-release` and publishes it with its
SHA-256 on a `server-v*-mnemo.*` release. The local Docker image and the
Scalingo wrapper download that archive and verify its checksum.

The adapter restores the site rotation when the stream declares a
`site_local` bake. Staying on server 2.0.1 keeps the Parquet wire format that
`@ifc-lite/server-client` 4.0.1 decodes; a server major upgrade is a separate
change.

`server-v2.0.1-mnemo.2` adds, from the `mnemo/stream-geometry-cache-option`
branch, the `IFC_STREAM_GEOMETRY_CACHE` option and a rooted data model that
describes only the rows it keeps ([ADR 0026](0026-ifc-stream-artifact-in-object-storage.md)).

## Consequences

- **Benefits:** site-rotated models align with the server engine as they do
  with the browser engine; cached browser copies carry the frame.
- **Costs and risks:** deploy `mnemo-ifc-rust` before `mnemo-web`: browser
  copies recorded from a server without the frame would keep the lost
  rotation, since the recording format already identifies the new shape.
  Mnemo maintains a server release. Security fixes of
  later upstream server releases must be ported or the fork rebased.
- **Follow-up:** propose the patch to `LTplus-AG/ifc-lite` (branch
  `fix/parquet-stream-coordinate-frame`) and return to `@ifc-lite/server-bin`
  once a release contains it.

## Validation and review

The fork's cache replay test compares the live and replayed `complete`
events, frame included. Mnemo tests restore a 90° site rotation and read the
frame from the stream and from the browser copy. The Louvre 11a/11p and HUMA
models were compared on a local project before and after the change.

## References

- [ADR 0019](0019-ifc-lite-footprint-fork.md), [ADR 0022](0022-project-map-reference.md),
  [ADR 0023](0023-browser-cache-for-server-processed-ifc.md)
- [Issue 15](https://github.com/betagouv/mnemo/issues/15)
