import type {
  DeleteDataTableInput,
  SavedDataTable,
  SaveDataTableInput,
} from "@mnemo/contracts/data-tables";

export interface DataTableRepository {
  list(projectId: string): Promise<SavedDataTable[]>;
  save(input: SaveDataTableInput): Promise<SavedDataTable>;
  delete(input: DeleteDataTableInput): Promise<void>;
}

export class DataTableConflictError extends Error {
  constructor() {
    super(
      "Ce tableau a été modifié ou supprimé. Rechargez la page avant de réessayer.",
    );
  }
}
