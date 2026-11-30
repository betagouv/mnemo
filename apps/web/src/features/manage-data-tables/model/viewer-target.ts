import type {
  ElementReference,
  ElementTables,
  IfcViewerController,
} from "@mnemo/ifc-viewer-adapter";

export type DataTableViewer = {
  elementTables: Pick<ElementTables, "classes" | "fields" | "read" | "storeys">;
} & Pick<IfcViewerController, "selectModelEntity" | "frameSelection">;

export type { ElementReference };
