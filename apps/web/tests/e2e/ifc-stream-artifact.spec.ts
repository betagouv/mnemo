import {
  ifcStreamFrameHeader,
  ifcStreamHeader,
  ifcStreamSummarySchema,
  readIfcStreamBatch,
  readIfcStreamFrames,
} from "@mnemo/contracts/ifc-stream";
import { createPrismaDatabase } from "@mnemo/database";
import { S3ObjectStorage } from "@mnemo/storage";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";
import { largeSampleHouse } from "./large-ifc";

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required to read the artifact`);
  return value;
}

test.use({
  viewport: { width: 1440, height: 1000 },
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader",
      "--use-angle=swiftshader",
      "--disable-vulkan-surface",
      "--ignore-gpu-blocklist",
      "--enable-gpu",
    ],
  },
});

test("keeps the server processing of a large IFC and opens the viewer from it", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const database = createPrismaDatabase({
    connectionString: requiredEnv("DATABASE_URL"),
  });
  const storage = new S3ObjectStorage({
    endpoint: requiredEnv("S3_ENDPOINT"),
    publicEndpoint: requiredEnv("S3_ENDPOINT"),
    region: requiredEnv("S3_REGION"),
    bucket: requiredEnv("S3_BUCKET"),
    accessKeyId: requiredEnv("S3_ACCESS_KEY"),
    secretAccessKey: requiredEnv("S3_SECRET_KEY"),
  });
  const title = `Traitement IFC ${Date.now()}`;
  try {
    await gotoHydrated(page, "/projets");
    await page.getByRole("button", { name: "Nouveau dossier" }).click();
    await page.getByLabel("Titre du dossier").fill(title);
    await page.getByRole("button", { name: "Créer le dossier" }).click();
    const href = await page
      .getByRole("link", { name: title, exact: true })
      .getAttribute("href");
    if (!href) throw new Error("Project URL missing");
    const projectId = href.split("/").at(-1)!;

    await gotoHydrated(page, href);
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles({
      name: "maison-volumineuse.ifc",
      mimeType: "application/octet-stream",
      buffer: await largeSampleHouse(),
    });
    await expect(
      page.getByRole("heading", {
        name: "maison-volumineuse.ifc",
        exact: true,
      }),
    ).toBeVisible();

    // The model is ready at once, and its card follows the stored processing.
    const card = page.locator("article", {
      has: page.getByRole("heading", {
        name: "maison-volumineuse.ifc",
        exact: true,
      }),
    });
    const preparation = card.getByRole("status", {
      name: "Préparation de l'ouverture rapide de maison-volumineuse.ifc",
    });
    await expect(card.getByText("Prêt", { exact: true })).toBeVisible();
    await expect(preparation).toBeVisible();

    const findResult = () =>
      database.db.ifc_processing_results.findFirst({
        where: { assets: { project_id: projectId } },
        include: { assets: { select: { status: true } } },
      });
    await expect
      .poll(async () => (await findResult())?.format ?? null, {
        timeout: 240_000,
        intervals: [2_000],
      })
      .toBe("ifc-stream-v2");
    const result = (await findResult())!;
    // Followed without a reload, until nothing is left to prepare.
    await expect(preparation).toBeHidden({ timeout: 30_000 });
    // The model stayed usable from its original the whole time.
    expect(result.assets.status).toBe("ready");
    expect(result.object_key).toContain(`projects/${projectId}/assets/`);

    const kinds: string[] = [];
    const vertexBases: number[] = [];
    let summary: unknown = null;
    let dataModelBytes = 0;
    let artifactBytes = ifcStreamHeader().byteLength;
    for await (const frame of readIfcStreamFrames(
      await storage.readObjectStream(result.object_key),
    )) {
      kinds.push(frame.kind);
      artifactBytes +=
        ifcStreamFrameHeader(frame.kind, frame.payload.byteLength).byteLength +
        frame.payload.byteLength;
      if (frame.kind === "batch")
        vertexBases.push(readIfcStreamBatch(frame.payload).vertexBase);
      if (frame.kind === "summary")
        summary = JSON.parse(new TextDecoder().decode(frame.payload));
      if (frame.kind === "dataModel") dataModelBytes = frame.payload.byteLength;
    }
    const batchCount = kinds.filter((kind) => kind === "batch").length;
    expect(batchCount).toBeGreaterThan(0);
    // The summary opens the artifact: a reader places the model before its geometry.
    expect(kinds[0]).toBe("summary");
    expect(kinds.at(-1)).toBe("dataModel");
    expect(kinds).toHaveLength(batchCount + 2);
    expect(ifcStreamSummarySchema.parse(summary)).toMatchObject({
      batchCount,
      maxExpressId: 200_000_000,
    });
    // Shapes are shared across batches: each batch starts where the stream stood.
    expect(vertexBases[0]).toBe(0);
    expect(vertexBases.at(-1)).toBeGreaterThan(0);
    expect(vertexBases).toEqual([...vertexBases].sort((a, b) => a - b));
    expect(result.batch_count).toBe(batchCount);
    expect(Number(result.mesh_count)).toBeGreaterThan(0);
    expect(Number(result.size_bytes)).toBe(artifactBytes);
    // A Parquet data model, not the server's "still processing" answer.
    expect(dataModelBytes).toBeGreaterThan(10_000);

    // The viewer reads the stored processing: no live parse is asked.
    const ifcRequests = new Map<string, number>();
    page.on("response", (response) => {
      const route = /\/ifc\/(artifact|stream|data-model)$/.exec(
        new URL(response.url()).pathname,
      )?.[1];
      if (route) ifcRequests.set(route, response.status());
    });
    await gotoHydrated(page, `${href}/viewer`);
    await expect(
      page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
    ).toBeVisible({ timeout: 180_000 });
    expect([...ifcRequests]).toEqual([["artifact", 206]]);
  } finally {
    await database.close();
  }
});
