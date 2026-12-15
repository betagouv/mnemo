import { randomUUID } from "node:crypto";

import { createPrismaDatabase } from "@mnemo/database";
import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";

async function createProject(page: Page, title: string) {
  await page.goto("/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title })
    .getAttribute("href");
  const projectId = href?.split("/").at(-1);
  if (!projectId) throw new Error("Project URL missing");
  return projectId;
}

test("lets a project owner create a reusable BCF role", async ({ page }) => {
  const name = `Accès test ${Date.now()}`;
  await page.goto("/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(name);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page.getByRole("link", { name }).getAttribute("href");
  if (!href) throw new Error("Project URL missing");

  await page.goto(href);
  await page.getByRole("link", { name: "Gérer les accès" }).click();
  await expect(
    page.getByRole("heading", { name: `Accès à ${name}` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Créer un rôle" }).click();
  await page.getByLabel("Nom du rôle").fill("Commentaire BCF");
  await page.getByText("Ajouter des commentaires BCF", { exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Ajouter des commentaires BCF" }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Créer le rôle" }).click();
  await expect(
    page.getByRole("heading", { name: "Commentaire BCF" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Inviter une personne" }),
  ).toBeVisible();
});

test("suggests the members of the owner's other projects when inviting", async ({
  page,
}) => {
  const stamp = Date.now();
  const earlierId = await createProject(page, `Ancien dossier ${stamp}`);
  const currentId = await createProject(page, `Nouveau dossier ${stamp}`);
  const collaboratorEmail = `collaborator-${randomUUID()}@example.invalid`;
  const database = createPrismaDatabase({
    connectionString: process.env.DATABASE_URL!,
  });
  try {
    await database.db.users.create({
      data: {
        email: collaboratorEmail,
        display_name: "Camille Durand",
        email_verified: true,
        approved_at: new Date(),
        project_members: { create: { project_id: earlierId } },
      },
    });

    await page.goto(`/projets/${currentId}/acces`);
    await page.getByRole("button", { name: "Inviter une personne" }).click();
    const emailField = page.getByLabel("Adresse e-mail de la personne");
    await emailField.pressSequentially("cami");
    await page
      .getByRole("listbox")
      .getByRole("option", { name: "Camille Durand" })
      .click();
    await expect(emailField).toHaveValue(collaboratorEmail);

    await emailField.fill("inconnue@example.invalid");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(emailField).toHaveValue("inconnue@example.invalid");
  } finally {
    await database.db.users.deleteMany({ where: { email: collaboratorEmail } });
    await database.close();
  }
});
