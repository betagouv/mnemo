---
name: mnemo-pr-proof
description: Brique interne de mnemo-dev et mnemo-pr pour prouver qu'une PR de Mnemo fonctionne — décider quelles preuves le diff exige (captures avant/après, vidéo, mesure, test qui échoue sans le correctif), écrire le scénario de captures sur le projet de démonstration, capturer sur main et sur la branche, assembler la planche et la joindre avec `gh --attach`. Utiliser directement seulement quand l'utilisateur dit « fais les screens », « avant/après », « refais les captures », « prouve la PR ».
---

# Preuve de PR

Un relecteur doit voir en 30 secondes que le changement marche et comment il a été vu marcher. Une preuve n'existe que si elle porte un artefact que la CI et le diff ne montrent pas déjà.

Lire `AGENTS.md`, puis appliquer `verify-mnemo` (doctor vert) avant toute capture.

## 1. Déduire les preuves du diff

Toutes celles qui s'appliquent, pas seulement la plus forte :

| Le diff touche | Preuve |
|---|---|
| Un rendu : composant, panneau, page, style, thème (`apps/web/src/{screens,widgets,features,entities}/**/ui`, CSS) | **Captures** en thème clair (sombre seulement si le changement touche au thème ou aux couleurs). Avant → après si l'écran existait sur `main`, sinon captures « nouveau » |
| Une interaction : panneau qui s'ouvre, sélection, outil 3D, glisser, parcours en plusieurs étapes | **Vidéo** du parcours, moins de 30 s, de l'écran de départ jusqu'à l'état changé |
| Le rendu 3D, le chargement, le plan, la géométrie (`ifc-viewer-adapter`, `view-floor-plans`) | **Mesure** `main` → branche (temps, premier affichage, mémoire, écart en mm). Une capture 3D illustre, elle ne prouve pas |
| Un bug | **Le test qui échoue sans le correctif**, lancé sur `main` ou correctif retiré |
| Serveur, job, migration | **Une vraie exécution** : la commande lancée et ce qu'elle a rendu, en une ligne |

Un signal sans effet visible (refactorisation, déplacement de balisage) : une ligne « Non vérifié : … parce que … ». Ne jamais remplacer une capture obligatoire par « vérifié à la main ».

## 2. Écrire ou compléter le scénario de preuve

Les captures viennent d'un scénario Playwright rejouable, pas de clics à la main : on rejoue le même scénario sur `main` et sur la branche, et les captures s'apparient par nom.

- Un fichier par fonctionnalité : `apps/web/tests/evidence/<feature>.evidence.ts`. Le compléter s'il existe, sinon le créer sur le modèle de `data-tables.evidence.ts`.
- Fixtures : `demoProject` crée la **maison de démonstration** (`apps/web/tests/fixtures/demo-maison/`) : 6 maquettes fédérées dans 6 systèmes de coordonnées et 4 remarques BCF commentées. Le relevé `maison.laz` s'ajoute avec `test.use({ demo: { bcf: true, pointCloud: true } })` (une minute de conversion de plus) ; `{ bcf: false }` l'allège. `openViewer(page, demoProject)` attend la scène prête ; `evidence.capture("nom")` prend le thème clair (`{ themes: ["light", "dark"] }` si le changement touche au thème, `{ target: locator }` pour un panneau seul).
- Données manquantes pour l'écran à montrer (mesures, plan enregistré, filtre…) : les créer dans le scénario par l'interface, ou enrichir `demo-house.ts` si plusieurs scénarios en ont besoin. Ne jamais revenir à un projet de la base locale.
- Nommer les captures d'après l'état montré (`panneau-ouvert`, `groupe-par-niveau`), jamais `step1`. Un nom = un état, identique avant et après.
- Ces scénarios ne sont pas des tests : peu d'assertions, juste celles qui garantissent que l'écran est prêt. Ils ne tournent pas en CI.
- Données : seulement le projet de démonstration. Jamais une maquette de la base locale (les PR sont publiques).

## 3. Capturer

Le serveur de `make dev` doit servir la version à montrer (le doctor vérifie qu'il sert ce checkout).

**Après** (branche) :

```bash
node scripts/pr-evidence.mjs capture after [--grep "tableaux"] [--video]
```

**Avant** (`main`), si un écran existant change. Par ordre de préférence :

1. **Au début du travail**, avant la première modification : le scénario n'existe peut-être pas encore, l'écrire d'abord, puis `capture before` tant que le code est encore celui de `main`.
2. **Après coup**, sans toucher au travail en cours : `git worktree add ../mnemo-before $(git merge-base main HEAD)`, copier `.env.local`, `pnpm install`, lancer son serveur sur un autre port (`MNEMO_WEB_PORT=3210`, `BETTER_AUTH_URL=http://localhost:3210`) sans appliquer les migrations de la branche, puis :

   ```bash
   node scripts/pr-evidence.mjs capture before --base-url http://localhost:3210
   ```

   Si la branche ajoute une migration, l'avant doit tourner sur une base qui ne l'a pas : demander à l'utilisateur. Retirer le worktree à la fin (`git worktree remove ../mnemo-before`).

Sur `main`, un scénario qui manipule un contrôle ajouté par la branche s'arrête : les captures déjà prises restent, les suivantes deviennent « nouveau ». C'est attendu.

Puis la planche :

```bash
node scripts/pr-evidence.mjs sheet
```

Elle écrit dans `.evidence/<branche>/` : `index.html` (avant/après côte à côte), `proof.md` (section « Captures » avec les chemins locaux) et `attachments.txt`.

**Regarder chaque image** (Read) avant de la montrer : écran prêt, pas de spinner, pas de maquette client, thème sombre correct s'il a été capturé. Refaire la capture si besoin.

## 4. Montrer à l'utilisateur

À l'étape « Laisser tester » de `mnemo-dev`, envoyer `index.html` (et les vidéos) à l'utilisateur. Il valide les écrans en même temps que la fonctionnalité.

## 5. Joindre à la PR

C'est l'étape de `mnemo-pr`, dont l'appel vaut autorisation de publier.

- `gh --version` doit être ≥ 2.99 (option `--attach`). Sinon s'arrêter et donner la commande d'installation depuis le dépôt apt officiel `cli.github.com`.
- Insérer le contenu de `proof.md` dans le corps de la PR, à la section **Vérifications** (ou une section **Captures** juste après), puis :

  ```bash
  gh pr edit <n> --body-file body.md $(sed 's/^/--attach /' .evidence/<branche>/attachments.txt)
  ```

  À la création, même chose avec `gh pr create … --body-file body.md --attach …`. `gh` envoie les fichiers chez GitHub et remplace les chemins locaux par des URL `user-attachments`. Jusqu'à 50 fichiers par commande.
- Relire le corps enregistré : `gh pr view <n> --json body --jq .body` ne doit plus contenir aucun chemin local.
- À chaque nouveau push qui change un écran, recapturer l'après, régénérer la planche, et remplacer la section. Les images d'un écran inchangé gardent leur URL déjà hébergée.

Les images jointes suivent la visibilité du dépôt, qui est public.

## 6. Rédiger la preuve

Dans le corps de la PR, la section **Vérifications** dit ce qui a été **vu** marcher, pas ce que fait la PR :

```markdown
## Vérifications

- Vu sur le projet de démonstration : <ce qui a été observé>.
- Échoue sans le correctif : [`<spec>`](lien) (<n> échecs sur `main`).
- Mesuré : <valeur main> → <valeur branche>.
- Non vérifié : <quoi, et pourquoi>. (« rien » s'il n'y a rien)

## Captures — <sha>
<contenu de proof.md>
```

Omettre les lignes qui ne s'appliquent pas. Pas de liste des fichiers de test ni de « CI verte » : GitHub les montre déjà.
