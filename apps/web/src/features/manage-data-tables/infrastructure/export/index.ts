import { csvProcessor } from "./csv-processor";
import { xlsxProcessor } from "./xlsx-processor";
import type { DataTableProcessor } from "./data-table-processor";

/** Add a format here: the interface lists whatever is registered. */
export const dataTableProcessors: [
  DataTableProcessor,
  ...DataTableProcessor[],
] = [xlsxProcessor, csvProcessor];

export type {
  DataTableExportOptions,
  DataTableProcessor,
} from "./data-table-processor";
