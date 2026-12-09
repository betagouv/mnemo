import { expect, it } from "vitest";

import { StableIdSet } from "./stable-id-set";

it("returns the same Set while the ids are unchanged", () => {
  const ids = new StableIdSet();
  const first = ids.of([1, 2], new Set([3]));
  expect([...first]).toEqual([1, 2, 3]);
  expect(ids.of(new Set([3, 1]), [2, 2])).toBe(first);
});

it("returns a new Set when an id is added, removed or replaced", () => {
  const ids = new StableIdSet();
  const first = ids.of([1, 2]);
  const added = ids.of([1, 2, 3]);
  expect(added).not.toBe(first);
  const removed = ids.of([1, 2]);
  expect(removed).not.toBe(added);
  expect([...ids.of([1, 4])]).toEqual([1, 4]);
});

it("keeps one empty Set for no ids at all", () => {
  const ids = new StableIdSet();
  const empty = ids.of([], new Set());
  expect(empty.size).toBe(0);
  expect(ids.of()).toBe(empty);
});
