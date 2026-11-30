import type { DataTable } from "../../model/data-table";

export type DataTableExportOptions = { includeTotals: boolean };

/** Converts a computed table to one file format. */
export type DataTableProcessor = {
  id: string;
  label: string;
  extension: string;
  convert: (table: DataTable, options: DataTableExportOptions) => Promise<Blob>;
};
