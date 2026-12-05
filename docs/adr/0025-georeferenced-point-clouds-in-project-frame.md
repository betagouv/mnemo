# ADR 0025: Place georeferenced point clouds in the project frame

- Status: proposed
- Date: 2026-12-04

## Context

ADR 0022 aligns the IFC models of a project in the engineering frame of its first
georeferenced model. Point clouds stayed outside that frame: the COPC stream
subtracts the minimum of the header bounds from every point and the saved layer
transform (`point_cloud_settings`, default −90° about X) places the result at the
scene origin. A survey in Lambert-93 therefore appeared beside the federated models,
turned by the rotation of the project's map conversion, and users had to align it
by hand.

COPC files carry their CRS in the LAS OGC WKT VLR, which IFC-Lite reads
(`CopcFileInfo.spatialMetadata`). Points are absolute map coordinates; decoded
`f32` positions keep millimetre precision only relative to a nearby origin.

## Options considered

- **Keep manual alignment:** no change, but every georeferenced survey must be
  aligned by eye, and realigned when the scene origin moves (ADR 0022).
- **Convert points to the project frame in the converter:** exact per point, but
  the COPC artifact would depend on a frame that the first IFC upload can still
  define, and would need reconverting when it does.
- **Place the cloud in the browser from its CRS:** read the cloud as a model whose
  map conversion is a translation to its decoded origin, and reuse ADR 0022's
  reprojection to obtain an affine placement in the project frame.

## Decision

Use the third option. `ProjectFrame.alignPointCloud` aligns a cloud with the
project frame; point clouds never define or pin the frame. The viewer composes,
in `f64`, the georeferenced placement relative to the scene origin and then the
saved layer transform, which becomes a correction of that placement. Placement
happens before the first points are drawn, and again whenever a model load fixes
the scene origin or the frame.

A cloud without a declared CRS, or whose CRS cannot be used, keeps its previous
behaviour (bounds minimum at the scene origin) and the point-cloud panel says why.
A project without a georeferenced model leaves georeferenced clouds where they
were. Preview streams of unconverted files are not placed.

## Consequences

- **Benefits:** a survey overlays the federated models without manual work, in
  any supported CRS, with the same datum handling and warnings as IFC.
- **Costs and risks:** a georeferenced cloud already aligned by hand moves once,
  since its saved transform is now applied on top of the placement; reset its
  position to correct it. Heights are not converted between vertical datums. The
  placement is affine around the cloud centre: for surveys several kilometres
  wide in another CRS, the curvature of the reprojection is not corrected.
- **Follow-up:** use the `sourceCrs` entered in the panel for files without a
  CRS; place preview streams.

## Validation and review

`point-cloud-placement.test.ts` checks the placement against IfcMapConversion
written out and against IFC-Lite's projections between Lambert-93 and CC49.
The demo house evidence shows `maison.laz` over its six federated models.

## References

- [ADR 0016](0016-copc-only-point-clouds.md), [ADR 0022](0022-project-map-reference.md)
