import assert from "node:assert/strict";
import test from "node:test";

import { pairCaptures, renderMarkdown } from "./pr-evidence.mjs";

test("pairs captures by name and marks the new and removed screens", () => {
  const rows = pairCaptures(
    ["tables--panel-light.png", "tables--old-light.png"],
    ["tables--panel-light.png", "tables--grouped-dark.png", "tables.webm"],
  );

  assert.deepEqual(
    rows.map(({ file, before, after }) => [file, before, after]),
    [
      ["tables--grouped-dark.png", false, true],
      ["tables--old-light.png", true, false],
      ["tables--panel-light.png", true, true],
      ["tables.webm", false, true],
    ],
  );
  assert.equal(rows[3].kind, "video");
});

test("writes a before/after table with local paths for gh --attach", () => {
  const rows = pairCaptures(
    ["tables--panel-light.png"],
    ["tables--panel-light.png", "tables--grouped-dark.png"],
  );

  const markdown = renderMarkdown("/tmp/ev", rows, "abc123456");

  assert.match(markdown, /^## Captures — abc123456/);
  assert.match(markdown, /\| Écran \| Avant \(main\) \| Après \|/);
  assert.match(
    markdown,
    /\| tables · panel · clair \| !\[[^\]]+\]\(\/tmp\/ev\/before\/tables--panel-light\.png\) \| !\[[^\]]+\]\(\/tmp\/ev\/after\/tables--panel-light\.png\) \|/,
  );
  assert.match(markdown, /\| tables · grouped · sombre \| \*nouveau\* \|/);
});

test("omits the before column for a new feature", () => {
  const rows = pairCaptures([], ["tables--panel-light.png"]);

  assert.match(renderMarkdown("/tmp/ev", rows, "abc"), /\| Écran \| Après \|/);
});
