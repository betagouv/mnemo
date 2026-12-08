import { readFile } from "node:fs/promises";

/** Just above the default browser processing limit, so the IFC server reads it. */
const serverProcessedBytes = 25 * 1024 * 1024 + 64 * 1024;

/**
 * The sample house, grown past the browser limit with STEP comments: the same
 * model, processed by the IFC server, without committing a large fixture.
 */
export async function largeSampleHouse() {
  const source = await readFile(
    new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
    "utf8",
  );
  const line = `/* ${"x".repeat(1_000)} */\n`;
  const lines = Math.ceil(
    (serverProcessedBytes - Buffer.byteLength(source)) / line.length,
  );
  return Buffer.from(
    source.replace("DATA;\n", `DATA;\n${line.repeat(lines)}`),
    "utf8",
  );
}
