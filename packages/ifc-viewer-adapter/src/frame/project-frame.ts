import {
  applySpatialPlacement,
  type MeshData,
  type SpatialAffineTransform,
} from "@ifc-lite/geometry";
import type {
  MapReference,
  ProjectMapReference,
} from "@mnemo/contracts/map-reference";
import type { PointCloudGeoreference } from "@mnemo/point-cloud-viewer-adapter";
import {
  classifyIfcGeoreferencing,
  readMapReference,
  readAuthoredZeroHeight,
  type IfcGeoreference,
} from "./georeferencing";
import {
  alignModel,
  findMapPositionIssue,
  interpretReference,
  isAtMapPosition,
  isAtMapScale,
  mapFrame,
  mapPosition,
  modelCenter,
  type ModelAnchor,
  sameLabel,
  type IfcPositioningIssue,
  type ModelAlignment,
  type Point,
} from "./model-alignment";
import { identityFrame, type BakedFrame } from "./baked-frame";
import { findSceneNorth, type SceneNorth } from "./scene-north";
import { alignPointCloud } from "./point-cloud-placement";

export type ProjectFrameOptions = {
  /** The frame persisted with the project, if any. */
  reference?: ProjectMapReference | null;
  /** Persist the first frame and return the one the project retained. */
  pin?: (candidate: ProjectMapReference) => Promise<ProjectMapReference>;
};

type PositionInput = {
  assetId: string;
  georeference: IfcGeoreference | null;
  lengthUnitScale: number | undefined;
  bakedFrame: BakedFrame;
  siteHeight: number | null;
  meshes: readonly ModelAnchor[];
};

function missingReference({
  georeference,
}: PositionInput): IfcPositioningIssue {
  const { kind } = classifyIfcGeoreferencing(georeference);
  if (kind === "projected") return "invalid-conversion";
  return kind === "site-only" ? "site-only" : "no-georeference";
}

/**
 * Owns the coordinates shared by every model of a project: the engineering frame
 * of its first georeferenced model. Models without a usable georeference keep
 * their authored coordinates.
 */
export class ProjectFrame {
  private reference: ProjectMapReference | null;
  private readonly pin: NonNullable<ProjectFrameOptions["pin"]>;
  private readonly localCenters: Point[] = [];
  private readonly unknownGrids: MapReference[] = [];
  private northLocated = false;

  constructor(
    options: ProjectFrameOptions = {},
    private readonly onNorth: (north: SceneNorth) => void = () => undefined,
  ) {
    this.reference = options.reference ?? null;
    this.pin = options.pin ?? (async (candidate) => candidate);
  }

  /** Whether the model's authored coordinates are known to be the project's. */
  keepsAuthoredCoordinates(assetId: string) {
    return !this.reference || this.reference.assetId === assetId;
  }

  async position(input: PositionInput): Promise<ModelAlignment> {
    const center = modelCenter(input.meshes, input.bakedFrame);
    const declared = readMapReference(
      input.georeference,
      input.lengthUnitScale,
    );
    const authoredZeroHeight = readAuthoredZeroHeight(
      input.georeference,
      input.lengthUnitScale ?? 1,
      input.siteHeight,
    );
    const { reference, assumption } = interpretReference(
      declared,
      this.reference,
      center,
      authoredZeroHeight,
    );
    if (!reference && this.isUndeclaredMapPosition(input, center))
      return this.keepMapCoordinates(center, authoredZeroHeight);
    if (!reference) return this.keepAuthored(center, missingReference(input));
    const issue = await findMapPositionIssue(reference, this.reference, center);
    if (issue === "unknown-crs")
      return this.alignUnknownGrid(reference, center);
    if (issue) return this.keepAuthored(center, issue);
    this.reference ??= await this.pinReference(
      input.assetId,
      reference,
      declared ?? reference,
    );
    const alignment =
      this.reference.assetId === input.assetId
        ? { transform: null, issues: [] }
        : await alignModel(reference, this.reference, center);
    this.locateNorth(alignment.transform, center);
    return assumption
      ? { ...alignment, issues: [...alignment.issues, assumption] }
      : alignment;
  }

  /** Point clouds follow the frame and never define it. */
  alignPointCloud(cloud: PointCloudGeoreference) {
    return alignPointCloud(cloud, this.reference);
  }

  /** North is located once, at the first model placed in the project frame. */
  private locateNorth(transform: SpatialAffineTransform | null, center: Point) {
    if (this.northLocated || !this.reference) return;
    const projectCenter = transform
      ? applySpatialPlacement(transform, ...center)
      : center;
    const position = mapPosition(this.reference, projectCenter);
    if (!position) return;
    this.northLocated = true;
    void findSceneNorth(this.reference, [position[0], position[1]]).then(
      this.onNorth,
      () => undefined,
    );
  }

  /**
   * Geometry at map coordinates with no projection declared, while the project
   * has no frame or uses map coordinates as its frame. A failed conversion keeps
   * its own diagnostic, and a frame of another model cannot receive raw map
   * coordinates.
   */
  private isUndeclaredMapPosition(input: PositionInput, center: Point) {
    const { kind } = classifyIfcGeoreferencing(input.georeference);
    const frameAtMapCoordinates =
      !this.reference || this.reference.assetId === null;
    return (
      kind !== "projected" && frameAtMapCoordinates && isAtMapScale(center)
    );
  }

  /**
   * Geometry at map coordinates without a declared CRS, before any frame: it
   * keeps its plan position and takes the height of its authored zero, so that
   * a frame later defined at map coordinates finds it in place.
   */
  private keepMapCoordinates(center: Point, authoredZeroHeight: number) {
    this.localCenters.push(center);
    const transform =
      authoredZeroHeight === 0
        ? null
        : { ...identityFrame, ty: authoredZeroHeight };
    return {
      transform,
      issues: ["map-coordinates-without-crs"],
    } satisfies ModelAlignment;
  }

  private keepAuthored(
    center: Point,
    issue: IfcPositioningIssue,
  ): ModelAlignment {
    this.localCenters.push(center);
    return { transform: null, issues: [issue] };
  }

  private pinReference(
    assetId: string,
    reference: MapReference,
    declared: MapReference,
  ) {
    // Models already displayed at map coordinates define the frame.
    return this.pin(
      this.localCenters.some((center) => isAtMapPosition(center, declared))
        ? { ...mapFrame(reference), assetId: null }
        : { ...reference, assetId },
    );
  }

  /** Models sharing an unrecognised CRS label can still be aligned together. */
  private async alignUnknownGrid(
    reference: MapReference,
    center: Point,
  ): Promise<ModelAlignment> {
    const grid = this.unknownGrids.find(({ crs }) =>
      sameLabel(crs, reference.crs),
    );
    if (!grid) {
      this.unknownGrids.push(reference);
      return this.keepAuthored(center, "unknown-crs");
    }
    const { transform, issues } = await alignModel(reference, grid, center);
    return { transform, issues: [...issues, "unknown-crs"] };
  }
}
