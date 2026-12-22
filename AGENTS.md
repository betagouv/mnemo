# Mnemo engineering rules

These instructions apply to the whole repository.

## Product and architecture

- Mnemo is a web BIM workspace for IFC models, large point clouds, BCF topics, and an AI assistant.
- Keep original user files in S3-compatible object storage. IFC-Lite servers and local MCP model copies are disposable processing caches, never permanent storage.
- Use a modular monolith. The application runtimes are Next.js, the IFC-Lite Rust service, and the IFC MCP service. Next.js orchestrates durable conversion and deletion queues outside HTTP request lifecycles when `MNEMO_BACKGROUND_JOBS=1`. Point-cloud conversions run in disposable local processes/containers or Scalingo one-offs, not a permanent worker service (ADR 0015).
- Prefer explicit domain boundaries and small vertical slices over framework-level abstractions.
- Do not reproduce functionality already provided by current IFC-Lite packages. Verify the current documentation and installed TypeScript declarations before integrating an IFC-Lite API.
- For implementation examples, coding agents may inspect the sibling `../ifc-lite/apps/viewer/` application, especially its viewer components. Treat it as a reference, not an API contract: verify Mnemo's installed IFC-Lite types and adapt the behavior rather than copying code blindly.

## Repository layout

- `apps/web`: Next.js application, including UI, server components, and typed route handlers.
- `apps/processing-worker`: durable background job orchestration imported by Next.js, plus one-off point-cloud conversion and IFC processing entry points executed outside HTTP request lifecycles.
- `packages/domain`: framework-free domain types and invariants.
- `packages/contracts`: shared Zod schemas, DTOs, and event contracts.
- `packages/database`: Prisma schema, migrations, and PostgreSQL client.
- `packages/storage`: object-storage ports and S3/MinIO adapters.
- `packages/*-adapter`: shared vendor-specific integrations behind application-owned interfaces. Keep single-consumer adapters in the consuming app's `infrastructure` folder.
- `infra`: local MinIO bootstrap configuration.
- `infrastructure`: IFC/MCP container runtimes and Scalingo deployment wrappers.
- `apps/web/src/server`: server application services, ports, infrastructure adapters, authentication, and Server Actions. Keep browser-only dependencies out of this tree.
- `docs/architecture`: the LikeC4 architecture model, available through `make architecture`.
- `docs/adr`: durable architecture decisions.

## Frontend boundaries

Use a Feature-Sliced Design adaptation under `apps/web/src`:

```text
app -> screens -> widgets -> features -> entities -> shared
```

- `app` contains Next.js routes, layouts, providers, and global composition only.
- `screens` contains route-level page composition. Next.js route files should remain thin.
- `widgets` contains complete UI regions.
- `features` contains user actions.
- `entities` contains application business concepts.
- `shared` contains domain-independent primitives.
- A layer may import only layers to its right in the dependency rule above.
- Slices expose a public API from `index.ts`; do not deep-import another slice. Compose sibling slices in a higher layer, including when importing through public indexes.
- Client modules access server code through Server Actions. Put public DTOs in `packages/contracts`, keeping repository ports server-side.
- Architecture checks resolve both aliases and relative imports, follow client dependencies, and verify application-to-infrastructure boundaries.
- Do not create empty layers or placeholder folders before a real slice needs them.

## Feature ownership and reading order

- Start at the route in `app`, then its `screens` composition and the relevant feature's `index.ts`.
- Inside a feature, `ui` owns presentation, `model` owns state and calculations, `api` owns browser transport, and `infrastructure` owns single-consumer technical integrations. Create only the segments that are needed.

| Feature under `apps/web/src/features` | Scope                                                                                                                                                                                                                                                            |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `view-floor-plans`                    | Storey selection, plan generation, canvas navigation, snapping, measurements, presets, custom rules, saved views and PDF export. PDF code and jsPDF belong in this feature's `infrastructure/pdf`.                                                               |
| `manage-bcf-topics`                   | Topic list/detail/editing, comments, archive exchange, viewpoint uploads and scene markers. `use-bcf-workspace` owns workspace state; `use-bcf-viewer` owns scene integration.                                                                                   |
| `explore-bim-model`                   | Model visibility and BIM trees by class/storey, including expansion to reveal scene selections.                                                                                                                                                                  |
| `filter-bim-model`                    | Isolate, colour and hide tabs over levels, models and IFC classes; named filtered views with searchable criteria, duplication and activation; persisted project settings and visual-plan composition.                                                            |
| `configure-point-cloud`               | Point-cloud loading, access renewal, point budgets, visibility, transforms and rendering settings.                                                                                                                                                               |
| `measure-scene`                       | 3D distance and planar-area measurements, magnetic picking, draft state and scene overlays. Pointer updates stay inside the feature provider.                                                                                                                    |
| `control-section`                     | Plane/box controls, scene picking, gizmos and their geometry calculations.                                                                                                                                                                                       |
| `manage-data-tables`                  | Tables of IFC elements: templates, field search, filters, grouping and totals, saved recipes, preview and file export. Each file format is a processor in `infrastructure/export`.                                                                               |
| `interact-with-ifc-assistant`         | Conversation UI, frontend tool schemas and translation of tool calls into viewer commands.                                                                                                                                                                       |
| `manage-users`                        | Global account approval and administrator/user roles. Administrative actions are distinct from permissions on individual projects.                                                                                                                               |
| `manage-project-access`               | Member access, pending invitations, custom roles and permission editors.                                                                                                                                                                                         |
| `configure-user-settings`             | The signed-in account's own settings, in the panel of the tool rail's gear, one accordion per family: 3D render style, display quality and effects; IFC classes left out of the scene; isolation context. Applied at once, then saved by `server/user-settings`. |
| `manage-project-metadata`             | Project metadata editing.                                                                                                                                                                                                                                        |
| `upload-asset`                        | File selection/drop, direct object-storage transfer and upload completion.                                                                                                                                                                                       |
| `delete-asset`, `delete-project`      | User confirmation and server deletion commands. Durable cleanup belongs to server jobs.                                                                                                                                                                          |

- An IFC that the IFC server handles is processed once after its upload (ADR 0026): a `process_ifc` job launches a one-off that runs the pinned IFC-Lite server without its geometry cache and stores its stream as one `ifc-stream-v2` object beside the original. Shapes are shared across batches (`stream_shapes=cross-batch`), so batches are read in order. `@mnemo/contracts/ifc-stream` owns that format; change its name with its shape. `ifc_processing_results` records the current object, removed with the asset. The job never changes the asset status: an IFC stays readable from its original. The viewer reads the artifact first, through `server/ifc`'s authorized route, in `Range` slices pinned to one version by `If-Match` (a long response does not survive a reader slower than the network), and falls back to the live stream when there is none. It decodes the stored batches in order in the geometry worker (`shared-shape-batches.ts`), draws opaque shapes placed at least eight times as GPU instances (`instanced-shapes.ts`, each template centred on its bounding box) and expands the others; read an element's geometry and bounds through both the mesh and the instanced accessors of the scene. A pnpm patch exports the cross-batch decoders of `@ifc-lite/server-client` until LTplus-AG/ifc-lite#13181 is released.
- Processing progress travels from the disposable one-off (point-cloud converter or IFC processing) through an attempt-scoped S3 snapshot into `processing_jobs.progress`; `remote-job-progress.ts` owns both ends. Keep reports coalesced and serialized, validate their job and attempt, and guard database updates by the current lease. Clear progress on retry and completion. `track-asset-processing` polls authorized asset summaries while conversions are pending and stops when they finish. Percentages describe the current phase; asset readiness follows validated publication. An IFC is ready from its upload: its card reports the stored processing beside that status, and `awaitsProcessing` in `entities/asset` tells which assets to follow.
- `widgets/ifc-viewer` composes features. Its tool rail opens one adjacent primary panel; the explorer can be pinned on wide screens. The rail and the panels sit above the canvas, which keeps its size when they open: only the pinned explorer moves it. Screens and cards that must stay readable go in the widget's `overlays` container, which stays clear of the rail and of the open panel; overlays in canvas coordinates stay in the stage. Keep the renderer mounted through panel changes. Selection details are contextual; a scene pick unfolds the open explorer tree to the element and scrolls it into view, without switching its tab. `use-viewer-reset` resets active modifiers through the display history, which makes them undoable (Ctrl+Z, tool-rail arrows) without a notification; the tool rail's "Réinitialiser la vue" removes them all in one step, clears the selection and frames the scene as on load. "Tout cadrer" under the view cube frames what is displayed and changes nothing else. `use-project-scene` owns controller setup/disposal and IFC loading; `use-viewer-panels` owns panel navigation and focus. Declare widths in `viewerPanels`; panel sizing and overlay offsets share that catalog. Keep feature-specific state inside its owning feature.
- `entities/viewer` exposes shared IFC/point-cloud source DTOs. `entities/bcf` exposes BCF presentation helpers and the shared workspace read API.
- `entities/measurement` owns the shared saved-measurement store. `features/manage-measurements` owns save, rename and delete controls, composed into the 3D and plan features by the viewer widget. `server/measurements` enforces project permissions and optimistic versions. Persist points as absolute IFC Z-up metres, converting renderer origins at the adapter boundary. Plan measurements belong to saved views and cascade with them.
- IFC-Lite fills a cut surface only from the polygons the application uploads. After each frame `SectionCaps` (`ifc-viewer-adapter/section`) compares the planes the renderer clips with (`SectionController.cutPlanes`: the section plane as `getSectionPlaneFrames` resolves it, or the six faces of the box under `sectionBoxCapKey`) with the cut it shows, and cuts again when they or the geometry changed. It selects the crossed elements from their bounds, copies their meshes to a worker kept between cuts (`SectionCutter`, per-mesh f64 origins) and uploads the polygons in the plane's own basis; a newer cut abandons the one in progress, and stale caps are removed after a short delay. Rooms and openings are not cut. Hidden and non-isolated elements are filtered at upload, without cutting again. Above its triangle budget, or when an element's CPU geometry is gone, the cut stays hollow with a notice in the section panel (`sectionCapNotice`) instead of failing. A BCF capture waits for the cut in progress.
- User settings belong to an account, not to a project's members: `user_settings` holds one versionless document per account (`project_id` null) and is ready for one per account and project. `@mnemo/contracts/user-settings` owns the document; a stored value the application no longer knows reads as its default. They are display preferences outside the display history, handed whole to `applyUserSettings`: `render-style.ts` maps the render style, separation lines and contact shading to IFC-Lite render options (the shaded style, `realistic`, shown as "Ombré", adds sky, sun shadows and contact shading) and the display quality to a cap on the drawing buffer's pixel ratio; the black and white style (`grayscale`) paints the opaque elements white as colour overrides under the requested ones and desaturates the rest with a CSS filter on the canvas that BCF captures redraw. The fill of the cut surfaces is one switch, on by default: off, `SectionController.cutPlanes` is empty and nothing is cut. Its style is flat black by default, or IFC-Lite's own hatch; `sectionCapStyleOptions` maps it to the cap style of the plane and of the box. The isolation context is one switch and an opacity: whether an isolation keeps the rest of the scene as a transparent context, applied by `applyUserSettings` without changing `visualRevision`. Two switches leave IFC classes out of the scene and of the explorer tree: the openings (on by default) and the rooms (`IfcSpace`, off by default); `HiddenIfcClasses` resolves their elements as a third source of hidden ids beside the visual plan and the layer visibility, and filters, data tables and plans still read them. A setting ships only with a visible effect.
- Features consume narrow viewer contracts from their own `model/viewer-target.ts`. Keep renderer/camera/GPU ownership in `packages/ifc-viewer-adapter`; its controller delegates BCF viewpoint operations to `bcf-viewpoints.ts` and plan generation to `floor-plan-generator.ts`.
- Floor-plan generation runs in a cancellable worker. Select meshes from the storey floor to the cut at +1 m using their world-space vertical extent and per-mesh origins; retain elements crossing storeys. Transfer disposable buffer copies so the 3D scene stays intact. Keep the per-viewer drawing cache bounded and clear it when IFC geometry reloads or the viewer is disposed.
- Floor-plan projection uses the public IFC-Lite WASM footprint extractor, with local-space extraction and double-precision placement. Use IFC-Lite's generator with projection-band clipping for visibility and merging. Treat footprint budget failures as a failed generation with an explicit user alert, never a silently incomplete plan. Avoid accumulating triangle silhouette edges for the whole building.
- The workspace pnpm override pins the IFC-Lite WASM footprint optimization to a public release of `boehm-e/ifc-lite` (ADR 0019). Keep the Rust source and package build in that fork. Validate plan contours and browser worker loading when replacing the pinned artifact.
- Floor-plan navigation reuses bounded overview/detail raster snapshots during pan and wheel gestures, then redraws vectors at native display density on release or wheel idle. Keep exact navigation and snapping coordinates independent from raster resolution. Release snapshots on style changes, resize and disposal.
- Floor-plan rendering and snapping share the feature's spatial index. Cache prepared paths by drawing identity, cull only geometry outside the viewport, and preserve style draw order and full-resolution export geometry.
- Federated IFC models share the persisted engineering frame of the project's first georeferenced model (ADR 0022). `ProjectFrame` in `ifc-viewer-adapter` owns alignment; `server/ifc` pins the frame. Use IFC-Lite for georeference extraction, CRS and spatial placement. Apply translations to each mesh's f64 `origin`, never to its f32 vertices. Convert storey elevations with the loaded model's `sceneElevation`. Report unusable or conflicting positioning as model warnings instead of failing the load. The IFC-Lite server runs from the Mnemo fork (ADR 0024) so that its stream reports a `site_local` bake's site placement; `BakedFrame` restores that rotation before alignment. A model at map coordinates without a conversion keeps its plan position; its authored zero sits at `RefElevation` minus the IfcSite placement height, so an altitude already in the placement is not counted twice. `ProjectFrame` also locates north at the first model placed in the frame for the view-cube compass: geographic north through the project CRS, grid north when the CRS is unknown, project north without georeference. Point clouds that declare a CRS in their WKT VLR follow the frame without defining it (ADR 0025): `ProjectFrame.alignPointCloud` places them, the saved layer transform corrects that placement, and clouds without a usable CRS keep their own coordinates with a panel warning.
- Server-processed IFC models are replayed from a browser cache (ADR 0023). `ifc-model-cache.ts` keeps the server's encoded answers in IndexedDB per account and asset, encrypted by `ifc-model-cipher.ts` (AES-GCM, one HKDF-derived key per copy) with the member's per-project secret from `server/ifc` (`ifc_cache_keys`); the browser never stores that secret, and losing access or resetting a password deletes it; `server-geometry.ts` replays them through the same pipeline as a network load. Each source of a model is its own module (`stored-ifc-artifact.ts`, `live-ifc-parse.ts`) feeding `geometry-batch-pipeline.ts`; `ifc-model-copy-store.ts` owns the IndexedDB layout and `arriving-geometry.ts` the geometry of a model until its final place. Write a copy one encrypted batch at a time while the model loads and read it back the same way, so that a model is never held whole in memory; commit it only after its data model decodes, prune other accounts, deleted assets and unfinished copies on viewer open, clear on sign-out, and increment `ifcRecordingFormat` when the recorded shape or the server's output changes. Decode Parquet batches in the geometry worker, falling back to the main thread, and hand them to the scene in short time slices. Load progress is per model (`percent`); the viewer widget shows one compact panel for the project's IFC files.
- BIM filter groups, shown as "vues filtrées", belong to a project and each targets explicit IFC asset IDs. Qualify storey criteria by both asset ID and storey ID; a rule without criteria takes every element of its models. The Isoler, Colorier and Masquer tabs are `presets`: three lists of level names, asset IDs and IFC classes per action, whose values all add up, resolved against the loaded models by `bim-filter-presets.ts` and never stored as rules, so that they follow the models added to or removed from the project. Only colouring takes every value of a list at once, with one colour per value. Persist groups and presets in one versioned `project_bim_filters` document. Serialize saves and asset deletion on the project row; deletion removes target references and disables emptied groups/rules. Project read access permits local use; saving shared settings requires `project:update`. Active-model changes leave project filters intact. Refresh filters as model catalogs become available, preserving temporary selection isolation and updating its restoration baseline. A scene reset disables effects while retaining group definitions. Selection isolation is a temporary controller-owned visual plan; removing it restores the previous plan and group activation flags. What an isolation does with the rest of the scene is an account setting, not part of this document. Track lasting visual commands with `visualRevision`; temporary isolation and restoration retain that revision. The filter feature owns reset/undo of its settings and visual baseline; the reset of one tab is a step of the display history, undone as a command on the current settings. Renaming and edits without visual effects must not issue render commands. Keep requested color overrides in the controller; suspend overrides on ghosted context only at the renderer boundary.
- Data tables save a recipe, never values: `project_data_tables` holds a versioned definition and `ElementTables` in `ifc-viewer-adapter` reads the loaded models again. IFC-Lite lists extract the cells; discover fields by reading every element, because IFC-Lite's own discovery samples 50 of them. `buildDataTable` produces one `DataTable` that the preview and every export processor read. Show lengths, areas and volumes in metres whatever the file unit, and keep columns that no element fills: a missing property is information.
- Build the spatial hierarchy of server models with IFC-Lite's `SpatialHierarchyBuilder.buildFromCache`. The server lists direct containment only and links the property sets of types with `TYPEHASPROPERTYSETS`.
- Saved plans persist their source asset, storey, name, style and version in PostgreSQL. Regenerate drawing geometry from the loaded IFC. Honor optimistic version checks on updates and deletion.
- When moving a responsibility, migrate all callers and remove the old module and exports. Keep a single active implementation; add compatibility behavior only for an explicit product requirement.

## Frontend styling

- Use DSFR components for controls and established design patterns.
- For DSFR component work, consult the repository skill at `.agents/skills/react-dsfr/SKILL.md`; adapt its examples to Mnemo's installed package version and the styling rules below.
- Use Tailwind utilities for application layout: grid/flex composition, sizing, spacing, positioning, and responsive behavior. Keep component-specific rendering, DSFR overrides, and 3D controls in scoped CSS when clearer.
- Use DSFR semantic color tokens for surfaces, text, borders, and interaction states. Verify affected UI in both light and dark themes, including overlays and viewer controls.
- Tailwind Preflight is disabled to avoid resetting DSFR. Do not add a second global reset or duplicate layout rules in utilities and CSS modules.

## Server boundaries

- Route handlers are transport adapters. They must not contain SQL, S3 calls, or substantial business rules.
- Server flow is `transport -> application use case -> port -> infrastructure adapter`.
- Each server domain lives under `apps/web/src/server/<domain>`. Keep use cases and ports in `application`, concrete adapters in `infrastructure`, and dependency wiring in domain factories. Application modules must depend on ports rather than concrete infrastructure.
- BCF archive import/export lives in `server/bcf/application/bcf-archives.ts`; snapshot storage helpers live alongside it. Assistant session orchestration lives in `server/assistant/application/start-assistant-session.ts`, with runtime wiring in `assistant-session-factory.ts`.
- Validate every external input at runtime with Zod even when TypeScript types are shared.
- Use Server Components for initial reads and Server Actions for first-party mutations. Keep explicit Route Handlers for browser-driven reads, streaming, archives, authentication callbacks, and byte-range delivery when needed. Do not add a catch-all RPC dispatcher.
- Server Components call server application services directly; they must not fetch the application's own HTTP API.
- Large uploads go directly from the browser to S3/MinIO through short-lived presigned URLs.
- Long-running conversion, deletion, and processing work belongs in an idempotent background job.
- Prisma owns schema evolution. Preserve the baselined PostgreSQL schema and data; use parameterized Prisma raw SQL only for database features the model API cannot express, such as atomic `SKIP LOCKED` job claims.

## Viewer boundaries

- IFC-Lite WebGPU owns the main rendering canvas.
- React owns interface state, not GPU objects.
- A `ViewerController` owns renderer, camera, model layers, point-cloud layers, and GPU resource lifetime.
- Create the renderer once when the viewer mounts and dispose it once when it unmounts.
- React state changes must issue commands to the existing controller and must not recreate or reframe the scene.
- Initial framing happens only for an explicit load or user action.
- A canvas gesture holds on to one anchor, found once when it starts: the surface under the cursor, or the ground at the project's zero height (`navigation-anchor.ts`). `SceneInteractions` turns around it, keeps it under the cursor while panning, and sizes each zoom notch by the distance to it. It keeps the camera still until the pick answers.
- The frame loop keeps a requested frame for later while the GPU still draws two (`GpuFrameBacklog`): a burst of changes must not queue one full frame each.
- `viewer/large-model-rendering.ts` turns on the renderer's large-model settings once, before any geometry loads: spatial batch chunking, distant level of detail, quantized vertices and a GPU residency budget. `MovementPacing` adapts the frames of a camera movement to the measured frame rate. Pass its options to the interactive loop only; a capture draws every element at full detail.
- Point clouds must use LOD, octrees, streaming, and a point budget. Never load a large dataset naively into RAM/GPU.
- Store layer transforms in PostgreSQL; store COPC point-cloud artifacts in S3/MinIO.

## Data and access

- PostgreSQL is the source of truth for projects, memberships, assets, scene state, jobs, BCF metadata, and chat metadata.
- Object storage is the source of truth for original files and derived binary artifacts.
- Project access is many-to-many through `project_members`; do not put a single owner foreign key in place of membership authorization.
- Public registration uses Better Auth email/password with mandatory email verification. Brevo sends verification, password-reset, and invitation emails through the server-only SDK integration. Password reset revokes existing sessions.
- Pending project invitations grant no access until accepted by a signed-in account with the matching verified email. Keep invitation tokens hashed, expiring, and revocable.
- Authenticate users with Better Auth email/password sessions. There is no development actor or alternate authentication mode.
- New accounts need email verification and administrator approval before workspace or asset access. Global `user`/`admin` roles are read live from PostgreSQL. Account administration lives in `server/accounts`; atomic role changes preserve at least one approved, verified administrator. Global administrators receive no implicit project permissions.
- Authentication identifies the actor. Project permissions authorize each operation. Enforce authorization in server use cases, not only in pages or components.
- Generate storage object keys on the server. Never trust a client-provided object key or prefix.
- Deletion workflows must be idempotent and clean database records, original objects, derived artifacts, caches, and working copies.

## Code quality

- TypeScript runs in strict mode. Avoid `any`; narrow `unknown` at boundaries.
- Prefer named domain types and discriminated unions for lifecycle states.
- Keep modules focused. Do not recreate an application-wide `App.tsx` orchestration component.
- Keep secrets server-only. Public environment variables must use the `NEXT_PUBLIC_` prefix deliberately.
- For security-sensitive development, consult `.agents/skills/securite-developpement/SKILL.md` and its relevant references.
- Do not commit `.env` files, credentials, generated uploads, database volumes, or model files.
- Add an ADR when changing a durable architecture boundary or selecting a foundational vendor. Follow the [ADR guide](docs/adr/README.md) and its template.

## Local development

- Use `make dev` for Next.js hot reload with supporting Docker services. `ENV_FILE` defaults to `.env.local`; select another profile explicitly, for example `make dev ENV_FILE=.env.s3`.
- Use `make db-studio` to open Prisma Studio with the selected environment profile.
- Use `make test-e2e` for visible browser tests against the running development server. Run targeted Playwright files for affected workflows; load the same environment profile with `scripts/with-env-profile.mjs`.
- The root package declares the supported Node.js and pnpm versions. Keep local tooling aligned with `package.json` and CI.

## Tests and validation

Every branch must pass the relevant subset of:

```text
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
docker compose --env-file .env.local.example config
```

- `pnpm lint` includes `pnpm lint:architecture`. The checker in `scripts/architecture-boundaries.mjs` resolves local imports/re-exports, rejects cross-slice private imports and sibling dependencies, follows client runtime imports, and checks server application/infrastructure boundaries. Its regression tests run through `pnpm test`.
- Add unit tests for domain rules and viewer commands.
- Add integration tests for PostgreSQL, MinIO, workers, and destructive cleanup.
- Add targeted Playwright tests for important user-visible workflows. Use representative real fixtures and observable readiness conditions rather than fixed sleeps. CI runs the full browser suite against a production build.
- Use `make config` to validate Compose with the selected local environment profile. The example profile above is the CI configuration check.
- Viewer work is not complete after a build alone. Validate it with the repository's real IFC and point-cloud fixtures.
- Test explicitly that ordinary React state changes do not recreate the renderer, reset the camera, or duplicate point-cloud nodes.

## Git workflow

- `main` must remain runnable and green.
- Coding agents develop with the `mnemo-dev` skill and publish with `mnemo-pr` (`.agents/skills`). A pull request that changes the interface carries screenshots from `apps/web/tests/evidence`, before and after when an existing screen changes.
- Create one short-lived branch per coherent feature or infrastructure slice.
- Use branch prefixes such as `feat/`, `fix/`, `chore/`, `test/`, `docs/`, and `spike/`.
- Rebase or merge the latest local `main` before final validation when necessary.
- Use Gitmoji at the start of every commit subject, followed by an imperative English description.
- Examples: `🎉 Initialize Mnemo repository`, `🏗️ Add typed API boundary`, `✨ Add project creation flow`, `✅ Test project permissions`.
- Do not mix unrelated cleanup with a feature branch.
- Open a pull request from the feature branch to `main`; do not push feature work directly to `main`.
- Merge only after the acceptance criteria and required CI checks pass. Keep the PR open if validation fails, and fix the branch before merging.
