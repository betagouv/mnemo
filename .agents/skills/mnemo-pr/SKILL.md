---
name: mnemo-pr
description: Publier le travail en cours d'une branche de Mnemo (betagouv/mnemo) — commit Gitmoji, push, création ou mise à jour de la PR qui ferme l'issue, avec la preuve (captures avant/après jointes, vérifications, limites). Utiliser pour « /mnemo-pr », « crée la PR », « commit push PR », « publie », « mets à jour la PR », après le test de l'utilisateur sur une branche préparée par mnemo-dev ou à la main.
---

# Publier une PR Mnemo

L'appel de ce skill **est** l'autorisation de commiter, pousser et créer ou mettre à jour la PR de la branche courante. Il ne fusionne jamais et ne déploie jamais.

Lire `./AGENTS.md` (règles Git, validation) avant de commencer.

## 1. Contrôler ce qui part

- Branche courante différente de `main`, remote `betagouv/mnemo`.
- `git status` et `git diff` : ne publier que ce qui sert la demande. Laisser hors du commit, sans les annuler, les modifications locales sans rapport (réglage de poste comme `allowedDevOrigins`, fichiers d'un autre sujet, `.claude/` hors `skills`, binaires). Demander en cas de doute réel.
- Aucun secret, `.env`, fichier généré, modèle ou capture dans le commit (`.evidence/` est ignoré).
- Les contrôles d'`AGENTS.md` adaptés au diff ont-ils tourné **depuis la dernière modification** ? Sinon les relancer (`pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, et `node scripts/qa.mjs` si le front change). Un échec arrête la publication : le corriger ou le signaler.

## 2. Retrouver l'issue

Dans l'ordre : ce que la conversation en dit, le numéro dans le nom de branche, une PR existante (`gh pr view --json body`), une recherche `gh issue list --search "<sujet>"`. Plusieurs candidates ou aucune : une seule question. Pas d'issue : PR sans `Closes`.

`Closes #N` seulement si l'issue est entièrement résolue ; `Refs #N` sinon.

## 3. Préparer la preuve

Appliquer `mnemo-pr-proof` (section 1) pour savoir quelles preuves le diff exige.

- Captures présentes dans `.evidence/<branche>/after/` et plus récentes que les derniers fichiers d'interface modifiés : `node scripts/pr-evidence.mjs sheet` et les utiliser.
- Le front change mais aucune capture, ou captures périmées : une question, « Faire les captures maintenant ? » avec les choix *Après seulement* (recommandé si l'écran est nouveau), *Avant/après* (worktree de `main`, section 3 de `mnemo-pr-proof`), *Sans captures* (une ligne « Non vérifié » dans la PR).
- Regarder chaque image avant de la joindre : écran prêt, projet de démonstration, pas de maquette client.

## 4. Commiter et pousser

- Un commit par changement cohérent, sujet Gitmoji + type minuscule + anglais impératif : `🔥 fix(viewer): remove "show in tree" from the selection popup`. Corps court si le pourquoi n'est pas évident.
- `git push -u origin <branche>`.

## 5. Créer ou mettre à jour la PR

- PR existante pour la branche (`gh pr view`) : la mettre à jour, ne jamais en créer une seconde.
- **Base** : `main`. Si `git log origin/main..HEAD` contient des commits d'une autre branche non fusionnée, la PR cible cette branche ; le dire dans le corps.
- **Titre** : le sujet du commit principal (Gitmoji compris), c'est lui qui restera au squash.
- **Corps**, en français, dans `body.md` du scratchpad :

  ```markdown
  Closes #N

  <ce qui change pour l'utilisateur, 1 à 3 phrases>

  ## Changements
  - <point clé par domaine, sans liste de fichiers>

  ## Vérifications
  - <ce qui a été vu marcher, et où>
  - Échoue sans le correctif : <spec> (si bug)
  - Non vérifié : <quoi, et pourquoi> (ou « rien »)

  <section Captures de .evidence/<branche>/proof.md, si captures>

  ## Livraison
  <ordre de déploiement, migration — seulement si nécessaire>
  ```

  Pas de récit de conversation, pas de « CI verte », pas de liste de fichiers de test.
- **Images** : `gh --version` ≥ 2.99 requis pour `--attach`. Sinon publier sans la section Captures, puis dire à l'utilisateur la commande de mise à jour de gh et proposer de relancer `/mnemo-pr`.

  ```bash
  gh pr create --base main --title "<titre>" --body-file body.md $(sed 's/^/--attach /' .evidence/<branche>/attachments.txt)
  # ou, PR existante :
  gh pr edit <n> --body-file body.md $(sed 's/^/--attach /' .evidence/<branche>/attachments.txt)
  ```

  Une mise à jour sans nouvelle image : `gh pr edit <n> --body-file body.md`, sans `--attach`, en gardant les URL déjà hébergées.
- **Labels et jalon** : reprendre ceux de l'issue qui s'appliquent (type `bug`/`enhancement`…, domaine `viewer`/`bcf`/`auth`…, priorité P1–P3, jalon). Ne pas inventer de label.
- PR prête à relire par défaut ; en brouillon si l'utilisateur le demande ou si un contrôle n'a pas pu tourner.

## 6. Vérifier et rendre compte

- `gh pr view <n> --json body,baseRefName,url` : aucun chemin local restant, la bonne base, `Closes` présent.
- Donner le lien de la PR, ce qui a été joint, ce qui n'a pas été vérifié. Ne pas attendre ni surveiller la CI ; ne pas fusionner.
