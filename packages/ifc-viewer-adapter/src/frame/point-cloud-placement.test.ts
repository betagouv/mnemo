import type { ProjectMapReference } from "@mnemo/contracts/map-reference";
import type { PointCloudGeoreference } from "@mnemo/point-cloud-viewer-adapter";
import { describe, expect, it } from "vitest";

import { resolveProjectedCrs } from "./coordinate-systems";
import type { Point } from "./model-alignment";
import {
  alignPointCloud,
  pointCloudSceneMatrix,
} from "./point-cloud-placement";

const turn = (25 * Math.PI) / 180;

/** The project frame of the demo house: Lambert-93, turned 25° on the grid. */
const lambert93Frame: ProjectMapReference = {
  assetId: "00000000-0000-4000-8000-000000000001",
  crs: "EPSG:2154",
  verticalDatum: null,
  eastings: 652_310,
  northings: 6_862_414,
  orthogonalHeight: 42,
  xAxisAbscissa: Math.cos(turn),
  xAxisOrdinate: Math.sin(turn),
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
};

/** IfcMapConversion, written out: engineering metres (Z up) to the map. */
function toMap(frame: ProjectMapReference, [x, y, z]: Point): Point {
  const cos = frame.xAxisAbscissa;
  const sin = frame.xAxisOrdinate;
  return [
    frame.eastings + frame.scaleX * (x * cos - y * sin),
    frame.northings + frame.scaleY * (x * sin + y * cos),
    frame.orthogonalHeight + frame.scaleZ * z,
  ];
}

function apply(matrix: Float64Array, [x, y, z]: Point): Point {
  return [0, 1, 2].map(
    (row) =>
      matrix[row]! * x +
      matrix[4 + row]! * y +
      matrix[8 + row]! * z +
      matrix[12 + row]!,
  ) as unknown as Point;
}

/** A cloud whose decoded coordinates start at `origin`, around `center`. */
function cloud(
  crs: string | null,
  origin: Point,
  center: Point = origin,
): PointCloudGeoreference {
  return { crs, verticalDatum: null, origin, center };
}

/** Scene coordinates (Z up) of a native cloud point, through the placement. */
async function place(
  georeference: PointCloudGeoreference,
  frame: ProjectMapReference,
  native: Point,
  renderOrigin = { x: 0, y: 0, z: 0 },
) {
  const alignment = await alignPointCloud(georeference, frame);
  if (!alignment.placed) throw new Error(alignment.issues.join(", "));
  const local: Point = [
    native[0] - georeference.origin[0],
    native[1] - georeference.origin[1],
    native[2] - georeference.origin[2],
  ];
  return {
    issues: alignment.issues,
    point: apply(
      pointCloudSceneMatrix(alignment.transform, renderOrigin),
      local,
    ),
  };
}

describe("point-cloud placement in the project frame", () => {
  it("places a cloud in the project CRS at the engineering coordinates", async () => {
    const corner = toMap(lambert93Frame, [12, 8, 6.5]);
    const survey = cloud(
      "EPSG:2154",
      [652_300.5, 6_862_400.25, 41.75],
      [652_306, 6_862_410, 46],
    );

    const { point, issues } = await place(survey, lambert93Frame, corner, {
      x: 2,
      y: -3,
      z: 0.5,
    });

    expect(issues).toEqual([]);
    expect(point[0]).toBeCloseTo(10, 6);
    expect(point[1]).toBeCloseTo(11, 6);
    expect(point[2]).toBeCloseTo(6, 6);
  });

  it("reprojects a Lambert-93 cloud into a CC49 project frame", async () => {
    const cc49Frame: ProjectMapReference = {
      ...lambert93Frame,
      crs: "EPSG:3949",
      eastings: 1_652_000,
      northings: 8_191_000,
    };
    const [cc49, lambert93] = await Promise.all([
      resolveProjectedCrs("EPSG:3949"),
      resolveProjectedCrs("EPSG:2154"),
    ]);
    const lambert93Of = ([easting, northing, height]: Point): Point => {
      const mapped = lambert93!.fromWgs84(cc49!.toWgs84([easting, northing])!)!;
      return [mapped[0], mapped[1], height];
    };
    const center = lambert93Of(toMap(cc49Frame, [6, 4, 0]));
    const survey = cloud(
      "EPSG:2154",
      [center[0] - 20, center[1] - 20, 40],
      center,
    );

    const { point } = await place(
      survey,
      cc49Frame,
      lambert93Of(toMap(cc49Frame, [12, 8, 6.5])),
    );

    expect(point[0]).toBeCloseTo(12, 3);
    expect(point[1]).toBeCloseTo(8, 3);
    expect(point[2]).toBeCloseTo(6.5, 6);
  });

  it("places a cloud in a frame at map coordinates without moving it", async () => {
    const mapFrame: ProjectMapReference = {
      ...lambert93Frame,
      assetId: null,
      eastings: 0,
      northings: 0,
      orthogonalHeight: 0,
      xAxisAbscissa: 1,
      xAxisOrdinate: 0,
    };
    const origin: Point = [652_300, 6_862_400, 40];

    const { point } = await place(
      cloud("EPSG:2154", origin, [652_305, 6_862_405, 45]),
      mapFrame,
      [652_301, 6_862_402, 43],
      { x: 652_300, y: 6_862_400, z: 0 },
    );

    expect(point).toEqual([1, 2, 43]);
  });

  it("keeps a cloud without a declared CRS in its own coordinates", async () => {
    expect(
      await alignPointCloud(
        cloud(null, [652_300, 6_862_400, 40]),
        lambert93Frame,
      ),
    ).toEqual({ placed: false, issues: ["no-georeference"] });
  });

  it("keeps a georeferenced cloud in place while the project has no frame", async () => {
    expect(
      await alignPointCloud(cloud("EPSG:2154", [652_300, 6_862_400, 40]), null),
    ).toEqual({ placed: false, issues: [] });
  });

  it("reports a CRS that the registry cannot project", async () => {
    expect(
      await alignPointCloud(
        cloud("Local grid", [652_300, 6_862_400, 40]),
        lambert93Frame,
      ),
    ).toEqual({ placed: false, issues: ["unknown-crs"] });
  });

  it("reports coordinates outside the declared CRS", async () => {
    expect(
      await alignPointCloud(cloud("EPSG:2154", [0, 0, 0]), lambert93Frame),
    ).toEqual({ placed: false, issues: ["out-of-area"] });
  });
});
