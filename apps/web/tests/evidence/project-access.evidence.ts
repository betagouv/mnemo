import { randomUUID } from "node:crypto";

import { createPrismaDatabase } from "@mnemo/database";
import type { Page } from "@playwright/test";

import { gotoHydrated } from "../e2e/hydration";
import { expect, test } from "./fixtures";

const collaborators = ["Camille Durand", "Carole Petit", "Malik Benali"];

async function createProject(page: Page, title: string) {
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  const projectId = href?.split("/").at(-1);
  if (!projectId) throw new Error("Project URL missing");
  return projectId;
}

function emailOf(name: string, run: string) {
  return `${name.toLowerCase().replace(" ", ".")}.${run}@example.invalid`;
}

// No models here: the access page shows people, and fictional ones.
test("invitation d'une personne déjà connue", async ({ page, evidence }) => {
  const run = randomUUID().slice(0, 8);
  const earlierId = await createProject(page, "Hôtel de ville");
  const currentId = await createProject(page, "Maison de démonstration");
  const database = createPrismaDatabase({
    connectionString: process.env.DATABASE_URL!,
  });
  try {
    for (const name of collaborators) {
      await database.db.users.create({
        data: {
          email: emailOf(name, run),
          display_name: name,
          email_verified: true,
          approved_at: new Date(),
          project_members: { create: { project_id: earlierId } },
        },
      });
    }

    await gotoHydrated(page, `/projets/${currentId}/acces`);
    await page.getByRole("button", { name: "Inviter une personne" }).click();
    const emailField = page.getByLabel("Adresse e-mail de la personne");
    await expect(emailField).toBeVisible();
    await evidence.capture("formulaire-invitation");

    await emailField.pressSequentially("ca");
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(2);
    await evidence.capture("suggestions-a-la-saisie", {
      themes: ["light", "dark"],
    });
  } finally {
    await database.db.users.deleteMany({
      where: { email: { in: collaborators.map((name) => emailOf(name, run)) } },
    });
    await database.close();
  }
});
