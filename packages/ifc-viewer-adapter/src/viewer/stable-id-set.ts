/**
 * The union of several id collections, handed out as the same Set object while
 * its content is unchanged. The renderer rebuilds and uploads its per-entity
 * visibility table for every new Set it receives, even with identical ids.
 */
export class StableIdSet {
  private current = new Set<number>();

  of(...sources: Iterable<number>[]) {
    const next = new Set<number>();
    for (const source of sources) for (const id of source) next.add(id);
    if (sameIds(next, this.current)) return this.current;
    this.current = next;
    return next;
  }
}

function sameIds(left: ReadonlySet<number>, right: ReadonlySet<number>) {
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}
