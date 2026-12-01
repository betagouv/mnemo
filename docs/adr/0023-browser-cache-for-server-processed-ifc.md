# ADR 0023: Browser cache for server-processed IFC models

- Status: proposed
- Date: 2026-12-01

## Context

IFC files above the browser processing limit (25 MiB by default) are parsed by
the IFC-Lite Rust service when the viewer opens ([ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md)).
Each opening streams the geometry again through Next.js and the browser rebuilds
the scene. On a 165 MB model (25,366 meshes, 2.8 million entities), measured in
Chrome on the local stack:

- The IFC server answers from its own cache in about 5 s.
- The browser received the stream in about 19 s once Next.js stopped compressing
  it on the fly (about 28 s before), then waited for the data model and
  assembled the scene: about 25 to 30 s in total.
- Reopening the viewer repeated all of it.

The IFC server cache cannot remove that cost: the transfer through Next.js and
the scene assembly happen after it. Users mostly open large models, and reopen
the same ones.

Building models can be sensitive. The ANSSI web security guide asks that no
sensitive information be kept in `localStorage`, `sessionStorage`, IndexedDB or
cookies [WEB R23, R24, R26].

## Options considered

- **No browser cache:** nothing stays on the workstation; every opening costs
  the full transfer and assembly.
- **Keep the decoded meshes:** reopening skips decoding, but stores about twice
  the volume and ties the stored format to the renderer's mesh structure.
- **Keep the server's encoded answers (chosen):** the Parquet geometry batches,
  the stream metadata and the encoded data model are stored as received and
  replayed through the same decoding path as a network load.
- **Encrypt the stored answers with a key held by the server:** a per-account
  key fetched on each opening and never persisted by the browser would make
  copies unreadable after sign-out or revocation. Not implemented; see Decision.

## Decision

The viewer keeps, in IndexedDB (`mnemo-ifc-models`), the IFC server's encoded
answers for each model it processed. A copy is keyed by account and asset, and
records its project and format version. Reopening the model replays the copy
without any request to the IFC server or object storage. Models processed in the
browser are not cached.

- A copy is written only after the data model decodes; an unreadable copy is
  deleted and the next attempt asks the server again.
- One copy never exceeds 1.5 GiB, 128 MiB of origin quota stay free, and the
  least recently used copies are evicted first. A copy that cannot fit is not
  written, and nothing is evicted for it.
- Opening a project removes other accounts' copies and the project's copies of
  deleted models. Signing out removes every copy.
- Parquet batches are decoded in a dedicated Web Worker, on the network and
  cache paths alike, and handed to the scene in groups of at most 16 ms. When the
  worker cannot run, the main thread decodes instead.

This ADR does not decide whether Mnemo's models are sensitive information in the
sense of [WEB R23]. Until that classification is made, the cache must not be
enabled for projects whose models are classified as sensitive.

## Consequences

- **Benefits:** reopening the 165 MB model takes about 5 s instead of 25 to 30 s,
  with no network transfer; the IFC server receives fewer requests.
- **Costs and risks:** model geometry and properties are stored unencrypted on
  the workstation. Copies of a project whose access was revoked remain until
  sign-out or eviction. An expired session does not clear the cache. A change in
  the IFC server's output does not invalidate copies: `ifcRecordingFormat` must
  be incremented by hand.
- **Follow-up:** classify the sensitivity of models; depending on the result,
  encrypt copies with a server-held key, restrict the cache by project, or
  remove it.

## Validation and review

Unit tests cover the IndexedDB store (eviction, pruning, clearing), replay,
grouping and the worker fallback. A Playwright test opens a
server-processed model, then reopens it without any `/stream` or `/data-model`
request. Revisit this decision once the sensitivity classification is known, or
if browsers' storage quotas make copies unreliable.

## References

- [ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md): IFC parsing in the Rust service.
- ANSSI, _Recommandations pour la sécurisation des sites web_, WEB R23, R24, R26.
