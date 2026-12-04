import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";

import { coverage, selectSpecs } from "./qa.mjs";

test("picks the tests of a changed slice and of a changed spec", () => {
  const { picked, unmapped } = selectSpecs([
    "apps/web/src/features/manage-data-tables/ui/table.tsx",
    "apps/web/tests/e2e/floor-plan.spec.ts",
    "apps/web/src/shared/ui/button.tsx",
    "docs/adr/README.md",
  ]);

  assert.deepEqual([...picked.keys()], ["data-tables", "floor-plan"]);
  assert.deepEqual(unmapped, ["apps/web/src/shared/ui/button.tsx"]);
});

test("every mapped test exists", () => {
  const specs = readdirSync(new URL("../apps/web/tests/e2e", import.meta.url));
  for (const [, names] of coverage) {
    for (const name of names)
      assert.ok(specs.includes(`${name}.spec.ts`), name);
  }
});

test("every feature slice is mapped", () => {
  const features = readdirSync(
    new URL("../apps/web/src/features", import.meta.url),
  ).filter((name) => name !== "interact-with-ifc-assistant");
  for (const feature of features) {
    const prefix = `apps/web/src/features/${feature}/`;
    assert.ok(
      coverage.some(([mapped]) => mapped === prefix),
      feature,
    );
  }
});
