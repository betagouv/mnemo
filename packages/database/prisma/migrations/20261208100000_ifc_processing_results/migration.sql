-- Server-processed IFC models are kept in object storage beside their original (ADR 0026).
ALTER TYPE "processing_job_type" ADD VALUE 'process_ifc';

CREATE TABLE "ifc_processing_results" (
  "asset_id" UUID NOT NULL,
  "format" VARCHAR(40) NOT NULL,
  "processor" VARCHAR(80) NOT NULL,
  "processor_version" VARCHAR(80) NOT NULL,
  "object_key" TEXT NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "batch_count" INTEGER NOT NULL,
  "mesh_count" BIGINT NOT NULL,
  "processed_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ifc_processing_results_pkey" PRIMARY KEY ("asset_id"),
  CONSTRAINT "ifc_processing_results_asset_id_assets_id_fk" FOREIGN KEY ("asset_id")
    REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
