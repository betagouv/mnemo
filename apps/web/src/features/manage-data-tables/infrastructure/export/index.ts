import { csvProcessor } from "./csv-processor";
import type { DataTableProcessor } from "./data-table-processor";

/** Add a format here: the interface lists whatever is registered. */
export const dataTableProcessors: [
  DataTableProcessor,
  ...DataTableProcessor[],
] = [csvProcessor];

export type {
  DataTableExportOptions,
  DataTableProcessor,
} from "./data-table-processor";
