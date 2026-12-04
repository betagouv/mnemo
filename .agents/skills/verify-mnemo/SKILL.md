---
name: verify-mnemo
description: Vérifier qu'un changement de Mnemo fonctionne dans la vraie application locale — environnement contrôlé par le doctor, connexion, projet de démonstration, tests navigateur choisis d'après le diff, captures. Utiliser avant de rendre la main sur une modification visible, quand l'utilisateur demande « vérifie dans l'appli », « lance les tests e2e concernés », « est-ce que mon environnement tourne », ou quand mnemo-dev, mnemo-pr ou mnemo-pr-proof ont besoin de l'application.
---

# Vérifier Mnemo en local

Lire `AGENTS.md` à la racine avant de commencer. Ce skill dit comment lancer, contrôler et parcourir l'application ; les parcours eux-mêmes sont les tests Playwright de `apps/web/tests/e2e`, pas de la prose.

## 1. Doctor, toujours en premier

```bash
node scripts/doctor.mjs            # ou --env-file .env.s3
```

Une ligne par contrôle, chaque échec donne la commande qui le corrige :

- PostgreSQL, MinIO, serveur IFC-Lite et Next.js répondent ;
- le Next.js du port 3200 est **celui de ce checkout**. Un changement « vérifié » sur le serveur d'un autre worktree ne prouve rien ;
- `BREVO_API_KEY` est vide. Sinon un parcours d'invitation ou d'inscription envoie de vrais e-mails : le dire à l'utilisateur avant un tel parcours.

Rejouer le doctor dès qu'un résultat paraît incohérent, avant de soupçonner le code.

## 2. Lancer

- `make dev` démarre les services Docker puis Next.js sur http://localhost:3200. Ne pas le relancer si le doctor est vert : l'utilisateur teste souvent sur le même serveur.
- Prêt quand `/api/health` répond **et** qu'une page du viewer atteint `canvas[aria-label^="Vue 3D"][data-phase="ready"]`.
- Une migration Prisma de la branche s'applique au lancement de `make dev`. Demander avant de toucher une base locale où elle serait déjà appliquée.

## 3. Connexion et navigation

- Les tests créent un compte jetable (`tests/e2e/auth-setup.ts`) et le suppriment avec ses projets (`auth-teardown.ts`). Ne jamais utiliser le compte de l'utilisateur.
- Pour parcourir à la main dans le navigateur intégré, l'utilisateur est en général déjà connecté : ouvrir la page avant de supposer qu'il faut se connecter. Ne jamais saisir de mot de passe.
- Entrées : `/projets` (liste), `/projets/<id>` (fichiers), `/projets/<id>/viewer` (viewer), `/admin/utilisateurs` (comptes), `/compte`, `/projets/<id>/acces` (accès).
- **Données** : uniquement les fixtures de `apps/web/tests/fixtures`, en priorité la maison de démonstration (`demo-maison/` : 6 IFC fédérés, relevé `maison.laz`) ; `Ifc4_SampleHouse.ifc` pour les pièces (`IfcSpace`). La base locale contient des maquettes de clients : elles ne doivent apparaître dans aucune capture destinée à GitHub.

## 4. Prouver, dans cet ordre

1. **Les tests navigateur touchés par le diff** :

   ```bash
   node scripts/qa.mjs --list          # ce qui sera lancé, et pourquoi
   node scripts/qa.mjs                 # contre le serveur :3200
   node scripts/qa.mjs --screenshots   # avec une capture par test
   ```

   La correspondance dossier → test est dans `scripts/qa.mjs` (`coverage`). Un fichier listé « sans test associé » est soit couvert par un test unitaire, soit un trou à signaler. Ajouter la ligne quand une feature ou une spec apparaît ; `scripts/qa.test.mjs` échoue si une feature n'est pas reliée.
2. **Un parcours qu'aucun test ne couvre** : écrire le test Playwright plutôt que cliquer à la main. Il reste comme preuve. Règles : un parcours, pas une règle métier (celle-ci va en test unitaire) ; prolonger un test existant qui part du même état plutôt qu'en créer un ; attendre un état observable, jamais un délai fixe.
3. **À la main** (navigateur intégré), seulement ce que la suite ne voit pas : rendu sur données réalistes, jobs de fond réels, console. Lire la console (`read_console_messages`, erreurs uniquement) après chaque parcours : un écran propre peut cacher une erreur.

Les captures et vidéos destinées à la PR sont produites par `mnemo-pr-proof`.

## 5. Constats

- Rejouer un bug trouvé à partir du même état avant de le corriger, puis le réduire au plus petit cas qui échoue. Un correctif « vérifié » sur un cas qui n'a jamais échoué ne prouve rien.
- Distinguer un échec du changement d'un problème d'environnement (doctor rouge, serveur IFC absent, GPU logiciel).

## 6. Nettoyer

Arrêter seulement ce que cette vérification a lancé, jamais par nom de processus. Ne pas arrêter `make dev` de l'utilisateur. Les captures restent dans `.evidence/` (ignoré par git).
