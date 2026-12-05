-- Number remarks per project (#1, #2…) instead of one sequence shared by every project.
ALTER TABLE "bcf_topics" ALTER COLUMN "number" DROP DEFAULT;
DROP SEQUENCE IF EXISTS "bcf_topics_number_seq";

WITH "renumbered" AS (
  SELECT "id", row_number() OVER (PARTITION BY "project_id" ORDER BY "created_at", "number") AS "number"
  FROM "bcf_topics"
)
UPDATE "bcf_topics" SET "number" = "renumbered"."number"
FROM "renumbered"
WHERE "bcf_topics"."id" = "renumbered"."id";

CREATE UNIQUE INDEX "bcf_topics_project_number_unique" ON "bcf_topics"("project_id", "number");
