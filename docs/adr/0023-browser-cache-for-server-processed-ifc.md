# ADR 0023: Encrypted browser cache for server-processed IFC models

- Status: accepted
- Date: 2026-12-03

## Context

IFC files above the browser processing limit (25 MiB by default) are parsed by
the IFC-Lite Rust service when the viewer opens ([ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md)).
Each opening streams the geometry again through Next.js and the browser rebuilds
the scene. On a 165 MB model (25,366 meshes, 2.8 million entities), measured in
Chrome on the local stack:

- The IFC server answers from its own cache in about 5 s.
- The browser receives the 385 MB stream through Next.js in about 28 s, then
  waits for the data model and assembles the scene: about 30 s in total.
- Reopening the viewer repeated all of it.

The IFC server cache cannot remove that cost: the transfer through Next.js and
the scene assembly happen after it. Users mostly open large models, and reopen
the same ones.

Building models are treated as sensitive. The ANSSI web security guide asks that
no sensitive information be kept in `localStorage`, `sessionStorage`, IndexedDB
or cookies [WEB R23, R24, R26].

## Options considered

- **No browser cache:** nothing stays on the workstation; every opening costs
  the full transfer and assembly.
- **Keep the decoded meshes:** reopening skips decoding, but stores about twice
  the volume and ties the stored format to the renderer's mesh structure.
- **Keep the server's encoded answers in clear:** simple, but leaves model
  geometry and properties readable on the workstation, against [WEB R23].
- **Keep the server's encoded answers, encrypted with a secret held by the
  server (chosen):** copies are unusable without an authorized session.

## Decision

The viewer keeps, in IndexedDB (`mnemo-ifc-models`), the IFC server's encoded
answers for each model it processed, encrypted. Reopening the model replays the
copy without any request to the IFC server or object storage. Models processed in
the browser are not cached.

**Secret.** The server generates a 256-bit secret per project member with the
operating system's cryptographic generator, in `ifc_cache_keys`. The viewer page
receives it only after the `project:read` permission is checked, and the browser
keeps it in memory, never in storage. The row references the membership: removing
a member's access deletes the secret. A password reset deletes every secret of
the user. A new secret is created on the next opening, and older copies can no
longer be opened.

**Encryption.** Each copy is encrypted with AES-256-GCM through WebCrypto, under
a key of its own derived with HKDF-SHA-256 from the member's secret, a random
128-bit salt and the asset. The 96-bit IV is a counter of the copy's parts, so a
(key, IV) pair is never reused. Stored records keep identifiers in clear (account,
project, asset, size, last use), never the secret. A copy that cannot be opened
(renewed secret, altered data) is deleted and the model is loaded from the server.

**Storage.**

- A copy is written one encrypted batch at a time while the model loads, and
  read back the same way: the browser never holds a model whole in memory for
  its copy, whatever its size. The copy becomes readable when it is committed,
  after the data model decodes.
- 128 MiB of origin quota stay free, and the least recently used copies are
  evicted first. When the server announces the size of a model, a copy that
  cannot fit is not started, and nothing is evicted for it. Otherwise the copy
  is given up as soon as the free space runs out.
- Opening a project removes other accounts' copies, the project's copies of
  deleted models, and what an unfinished load left. Signing out removes every
  copy.

**Decoding.** Parquet batches are decoded in a dedicated Web Worker, on the
network and cache paths alike, and handed to the scene in groups of at most
16 ms. When the worker cannot run, the main thread decodes instead. The
batches of a stored processing share shapes
([ADR 0026](0026-ifc-stream-artifact-in-object-storage.md)): the copy keeps
them as stored, the worker decodes them in order, and the main thread can
take over only while the worker has answered none of them.

## Consequences

- **Benefits:** reopening the 165 MB model takes about 7 s instead of about 30 s
  in a production build, with no network transfer; the IFC server receives fewer
  requests. Without an authorized session, a stolen or shared workstation's copies
  are unreadable; revoking access or resetting a password makes them unreadable
  too.
- **Costs and risks:** the viewer page carries the secret in its server-rendered
  payload, in memory for as long as the page is open. Encryption adds a
  per-member table and roughly a fraction of a second per copy. Encrypted copies
  whose key stays on the server are considered to meet [WEB R23]. A change in the
  IFC server's output does not invalidate copies: `ifcRecordingFormat` must be
  incremented by hand.

## Validation and review

Unit tests cover the cipher (round trip, one key per copy, wrong asset, altered
data), the IndexedDB store (encrypted storage without the secret, renewed secret,
eviction, pruning, clearing), replay, grouping and the worker fallback. An
integration test covers secret delivery, permission checks, removal with the
membership and renewal after a password reset. A Playwright test opens a
server-processed model, then reopens it without any `/stream` or `/data-model`
request. Revisit this decision if that reading of [WEB R23] is challenged, or if
browsers' storage quotas make copies unreliable.

## References

- [ADR 0015](0015-s3-native-ifc-and-oneoff-processing.md): IFC parsing in the Rust service.
- ANSSI, _Recommandations pour la sécurisation des sites web_, WEB R23, R24, R26.
- ANSSI, _Mécanismes cryptographiques_: AES, authenticated modes, GCM IVs, random generation.
