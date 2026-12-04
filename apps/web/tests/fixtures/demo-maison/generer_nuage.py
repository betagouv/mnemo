"""Écrit `maison.laz`, un relevé simulé de la maison de démonstration.

Usage : python generer_nuage.py <fichier.laz>   (nécessite laspy, lazrs et pyproj)

Les points sont tirés uniformément sur les surfaces des objets de maison.py,
en Lambert-93 (EPSG:2154) avec l'altitude NGF : ils se superposent aux IFC
une fois ceux-ci recalés. Comme un scanner, le relevé ne voit pas les faces
tournées vers le bas, garde un léger bruit de mesure et un dégradé
d'intensité. Graine fixe : relancer le script redonne le même fichier.
"""

import math
import random
import sys

import laspy
import numpy as np
import pyproj

from maison import P, l93

SEED = 2154
NOISE_M = 0.004
# Points par m², plus dense sur le bâti que sur le terrain pour rester léger.
DENSITY = {"Terrain": 40.0}
DEFAULT_DENSITY = 160.0
# Classes ASPRS : 2 sol, 6 bâtiment.
GROUND, BUILDING = 2, 6
# Un scanner ne capte presque rien sur le verre.
GLASS_KEEP_RATIO = 0.08


def material_color(ifc_class, name):
    """Teinte d'un matériau réel, à la place des couleurs de débogage des IFC."""
    if name == "Terrain":
        return (0.36, 0.52, 0.26)
    if name == "Allée":
        return (0.70, 0.66, 0.58)
    if ifc_class == "IfcSlab":
        return (0.60, 0.59, 0.56)
    if ifc_class == "IfcWall":
        return (0.88, 0.84, 0.76)
    if ifc_class == "IfcRoof":
        return (0.62, 0.30, 0.21)
    if ifc_class == "IfcChimney":
        return (0.55, 0.33, 0.26)
    if ifc_class == "IfcDoor":
        return (0.40, 0.25, 0.14)
    if "vitrage" in name:
        return (0.20, 0.26, 0.30)
    return (0.94, 0.94, 0.92)  # cadres de fenêtre


def triangle_area(a, b, c):
    u = np.subtract(b, a)
    v = np.subtract(c, a)
    return 0.5 * float(np.linalg.norm(np.cross(u, v)))


def faces_up_or_sideways(a, b, c):
    normal = np.cross(np.subtract(b, a), np.subtract(c, a))
    length = np.linalg.norm(normal)
    return length > 0 and normal[2] / length > -0.5


def sample_triangle(rng, a, b, c):
    r1, r2 = rng.random(), rng.random()
    s = math.sqrt(r1)
    return tuple(
        (1 - s) * a[i] + s * (1 - r2) * b[i] + s * r2 * c[i] for i in range(3)
    )


def sample_surfaces(rng):
    points, colors, classes = [], [], []
    for items in P.values():
        for ifc_class, name, (vertices, triangles), _color, _transparency in items:
            color = material_color(ifc_class, name)
            density = DENSITY.get(name, DEFAULT_DENSITY)
            if "vitrage" in name:
                density *= GLASS_KEEP_RATIO
            klass = GROUND if name == "Terrain" else BUILDING
            for i, j, k in triangles:
                a, b, c = vertices[i], vertices[j], vertices[k]
                if not faces_up_or_sideways(a, b, c):
                    continue
                expected = triangle_area(a, b, c) * density
                count = int(expected) + (rng.random() < expected % 1)
                for _ in range(count):
                    x, y, z = sample_triangle(rng, a, b, c)
                    points.append(
                        (
                            x + rng.gauss(0, NOISE_M),
                            y + rng.gauss(0, NOISE_M),
                            z + rng.gauss(0, NOISE_M),
                        )
                    )
                    shade = 0.85 + 0.25 * rng.random()
                    colors.append(tuple(min(1.0, channel * shade) for channel in color))
                    classes.append(klass)
    return points, colors, classes


def write_laz(path, points, colors, classes):
    header = laspy.LasHeader(point_format=7, version="1.4")
    header.add_crs(pyproj.CRS.from_epsg(2154))
    header.scales = np.array([0.001, 0.001, 0.001])
    projected = np.array([l93(point) for point in points])
    header.offsets = np.floor(projected.min(axis=0))
    cloud = laspy.LasData(header)
    cloud.x, cloud.y, cloud.z = projected[:, 0], projected[:, 1], projected[:, 2]
    rgb = (np.array(colors) * 65535).astype(np.uint16)
    cloud.red, cloud.green, cloud.blue = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    heights = projected[:, 2] - projected[:, 2].min()
    cloud.intensity = (20000 + 30000 * heights / heights.max()).astype(np.uint16)
    cloud.classification = np.array(classes, dtype=np.uint8)
    cloud.write(path, laz_backend=laspy.LazBackend.Lazrs)


def main():
    rng = random.Random(SEED)
    points, colors, classes = sample_surfaces(rng)
    write_laz(sys.argv[1], points, colors, classes)
    print(f"{len(points)} points → {sys.argv[1]}")


if __name__ == "__main__":
    main()
