import type { AssetSummary } from "@mnemo/contracts/assets";

/**
 * Whether a background job of this asset is still to be followed. A point
 * cloud is unusable until its conversion ends; an IFC can be opened while its
 * processing is stored, and is followed only while that is reported.
 */
export function awaitsProcessing(asset: AssetSummary) {
  return asset.kind === "point_cloud"
    ? asset.status === "uploaded" || asset.status === "processing"
    : Boolean(asset.processingProgress);
}
