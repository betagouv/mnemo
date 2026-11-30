import { z } from "zod";

const maxColumns = 60;

/** Where a value of an IFC element comes from. Only properties and quantities have a set. */
export const dataTableFieldSchema = z.object({
  source: z.enum([
    "attribute",
    "property",
    "quantity",
    "location",
    "material",
    "classification",
    "model",
  ]),
  set: z.string().max(512),
  name: z.string().max(512),
});

export const dataTableFilterOperatorSchema = z.enum([
  "equals",
  "notEquals",
  "contains",
  "greaterThan",
  "lessThan",
  "empty",
  "notEmpty",
]);

/** The recipe of a table. Its rows are computed from the loaded IFC models. */
export const dataTableDefinitionSchema = z
  .object({
    ifcClasses: z.array(z.string().regex(/^Ifc[A-Za-z0-9]{1,80}$/)).max(200),
    /** Null covers every model of the project, including later ones. */
    assetIds: z.array(z.uuid()).max(500).nullable(),
    columns: z
      .array(
        z.object({
          id: z.uuid(),
          field: dataTableFieldSchema,
          label: z.string().trim().min(1).max(160),
        }),
      )
      .max(maxColumns),
    filters: z
      .array(
        z.object({
          id: z.uuid(),
          field: dataTableFieldSchema,
          operator: dataTableFilterOperatorSchema,
          value: z.string().max(512),
        }),
      )
      .max(20),
    /** Outermost group first. */
    groupBy: z.array(z.uuid()).max(3),
    /** False keeps the groups and their totals only. */
    showElements: z.boolean().default(true),
    sort: z
      .object({ columnId: z.uuid(), direction: z.enum(["asc", "desc"]) })
      .nullable(),
    totals: z.array(z.uuid()).max(maxColumns),
  })
  .superRefine(({ columns, groupBy, sort, totals }, context) => {
    const ids = new Set(columns.map((column) => column.id));
    if (ids.size !== columns.length)
      context.addIssue({ code: "custom", message: "Colonnes dupliquées." });
    const references = [
      ...groupBy,
      ...totals,
      ...(sort ? [sort.columnId] : []),
    ];
    if (references.some((id) => !ids.has(id)))
      context.addIssue({
        code: "custom",
        message:
          "Un regroupement, un tri ou un total vise une colonne absente.",
      });
  });

const projectScope = z.object({ projectId: z.uuid() });

export const saveDataTableSchema = projectScope.extend({
  target: z
    .object({ id: z.uuid(), version: z.number().int().positive() })
    .optional(),
  name: z.string().trim().min(1).max(160),
  definition: dataTableDefinitionSchema,
});
export const deleteDataTableSchema = projectScope.extend({
  id: z.uuid(),
  version: z.number().int().positive(),
});

export type DataTableField = z.infer<typeof dataTableFieldSchema>;
export type DataTableFilterOperator = z.infer<
  typeof dataTableFilterOperatorSchema
>;
export type DataTableDefinition = z.infer<typeof dataTableDefinitionSchema>;
export type DataTableColumn = DataTableDefinition["columns"][number];
export type DataTableFilter = DataTableDefinition["filters"][number];
export type SaveDataTableInput = z.infer<typeof saveDataTableSchema>;
export type DeleteDataTableInput = z.infer<typeof deleteDataTableSchema>;
export type SavedDataTable = Omit<SaveDataTableInput, "target"> & {
  id: string;
  version: number;
  updatedAt: string;
};

export function dataTableFieldKey({ source, set, name }: DataTableField) {
  return JSON.stringify([source, set, name]);
}
