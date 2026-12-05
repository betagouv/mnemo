import type { CreateBcfTopicInput } from "@mnemo/contracts/bcf";

export type BcfObject = CreateBcfTopicInput["components"][number] & {
  name: string;
};

export const maxBcfObjects = 10_000;

export function bcfObjectKey(object: Pick<BcfObject, "assetId" | "globalId">) {
  return `${object.assetId}:${object.globalId}`;
}

/** The union of both lists, without duplicates; null past the BCF limit. */
export function mergeBcfObjects(
  objects: readonly BcfObject[],
  added: readonly BcfObject[],
): BcfObject[] | null {
  const merged = [
    ...new Map(
      [...objects, ...added].map((object) => [bcfObjectKey(object), object]),
    ).values(),
  ];
  return merged.length > maxBcfObjects ? null : merged;
}
