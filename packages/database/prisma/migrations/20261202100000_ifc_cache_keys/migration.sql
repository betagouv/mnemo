CREATE TABLE "ifc_cache_keys" (
  "project_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "secret" BYTEA NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ifc_cache_keys_pkey" PRIMARY KEY ("project_id", "user_id"),
  CONSTRAINT "ifc_cache_keys_project_id_user_id_fkey" FOREIGN KEY ("project_id", "user_id")
    REFERENCES "project_members"("project_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ifc_cache_keys_user_id_idx" ON "ifc_cache_keys"("user_id");
