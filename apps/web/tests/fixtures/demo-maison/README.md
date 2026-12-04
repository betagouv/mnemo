# Maison de démonstration

Une maison synthétique de 12 × 8 m sur deux niveaux, sans aucune donnée réelle : elle peut apparaître dans les captures des PR publiques. Les scénarios de `apps/web/tests/evidence` la chargent par la fixture `demoProject`.

## Maquettes

Chaque fichier décrit une partie de la maison dans un système de coordonnées différent, pour exercer la fédération (ADR 0022). Chargés dans l'ordre, ils se superposent exactement ; `01` fixe le repère du dossier.

| Fichier                                   | Contenu                              | Coordonnées                                       |
| ----------------------------------------- | ------------------------------------ | ------------------------------------------------- |
| `01-terrain-lambert93.ifc`                | Terrain, dalle, allée                | Lambert-93 (EPSG:2154), conversion pivotée de 25° |
| `02-murs-sud-nord-cc49.ifc`               | Murs sud et nord du rez-de-chaussée  | RGF93 / CC49                                      |
| `03-murs-est-ouest-utm31n.ifc`            | Murs est et ouest du rez-de-chaussée | WGS 84 / UTM 31N, pivotée de −40°                 |
| `04-etage-lambert93-pivote-mm.ifc`        | Plancher, murs et pignons de l'étage | Lambert-93, pivotée de 70°, en millimètres        |
| `05-toiture-cc50.ifc`                     | Deux pans de toiture, cheminée       | EPSG:3950, pivotée de 130°                        |
| `06-menuiseries-coordonnees-absolues.ifc` | Fenêtres et porte                    | Lambert-93 en coordonnées absolues, sans décalage |

Altitude NGF du rez-de-chaussée : 42 m.

## Relevé

`maison.laz` : 182 000 points tirés sur les surfaces de la maison, en Lambert-93 avec l'altitude NGF (LAS 1.4, couleurs, intensité, classes sol et bâtiment). Les teintes imitent les matériaux ; le verre ne renvoie presque rien, comme pour un vrai scanner.

## Régénérer

Les deux scripts partagent la géométrie de `maison.py` et utilisent une graine fixe : ils redonnent les mêmes fichiers.

```bash
python3 -m venv /tmp/maison-venv && /tmp/maison-venv/bin/pip install pyproj laspy lazrs
cd apps/web/tests/fixtures/demo-maison
/tmp/maison-venv/bin/python generer_ifc.py .
/tmp/maison-venv/bin/python generer_nuage.py maison.laz
```

Les GlobalId cités par les remarques BCF (`apps/web/tests/evidence/demo-house.ts`) dépendent de la graine de `generer_ifc.py` : ne pas la changer sans les mettre à jour.
