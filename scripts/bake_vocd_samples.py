#!/usr/bin/env python3
"""Bake the non-convex test shapes used by VoCD's examples into OBJ files.

VoCD's `python/example*.py` build their inputs procedurally with manifold3d
boolean operations rather than shipping mesh files. We re-create the same
shapes here and write them as triangle OBJs so the CGAL CT3 web demo can load
them without depending on manifold3d at runtime.
"""

from __future__ import annotations
import os
import sys
import numpy as np
import manifold3d as m


OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "samples")
os.makedirs(OUT_DIR, exist_ok=True)


def write_obj(path: str, verts: np.ndarray, tris: np.ndarray, header: str = "") -> None:
    with open(path, "w") as f:
        if header:
            f.write(f"# {header}\n")
        for v in verts:
            f.write(f"v {v[0]:.7f} {v[1]:.7f} {v[2]:.7f}\n")
        for t in tris:
            f.write(f"f {t[0]+1} {t[1]+1} {t[2]+1}\n")


def manifold_to_obj(name: str, mf: m.Manifold, header: str = "") -> tuple[int, int]:
    mesh = mf.to_mesh()
    verts = np.asarray(mesh.vert_properties)[:, :3]
    tris = np.asarray(mesh.tri_verts)
    write_obj(os.path.join(OUT_DIR, f"{name}.obj"), verts, tris, header=header)
    return verts.shape[0], tris.shape[0]


def main() -> None:
    # 1. cube minus sphere — the main demo input in VoCD's example_best_custom_impl_*.py
    cube_minus_sphere = m.Manifold.cube([1.0, 1.0, 1.0], True) - m.Manifold.sphere(0.6, 32)
    n, t = manifold_to_obj(
        "cube_minus_sphere", cube_minus_sphere,
        "VoCD example: cube[1,1,1] minus sphere(r=0.6) — non-convex spherical cavity",
    )
    print(f"  cube_minus_sphere    : {n:>5} verts / {t:>5} tris")

    # 2. cube with two corner spheres carved out (commented variant in example_best_custom_impl.py).
    cube = m.Manifold.cube([1.0, 1.0, 1.0], True)
    big = m.Manifold.sphere(1.0, 32)
    swiss = (cube - big.translate([-0.5, -0.5, -0.5])) - big.translate([-0.5, 0.5, -0.5])
    n, t = manifold_to_obj(
        "swiss_cube", swiss,
        "VoCD example: cube minus two corner spheres (commented variant)",
    )
    print(f"  swiss_cube           : {n:>5} verts / {t:>5} tris")

    # 3. sliced cube — flat slab with five 45°-rotated cube cuts (another commented VoCD variant).
    sliced = m.Manifold.cube([1.0, 1.0, 0.5], True)
    cutter_template = m.Manifold.cube([1.2, 0.5, 0.5], True).rotate([45, 0, 0])
    for i in range(5):
        sliced = sliced - cutter_template.translate([0.0, i * 0.15 - 0.25, -0.55])
    n, t = manifold_to_obj(
        "sliced_slab", sliced,
        "VoCD example: thin slab with five 45° cuts (sliced cube variant)",
    )
    print(f"  sliced_slab          : {n:>5} verts / {t:>5} tris")

    # 4. two overlapping spheres — VoCD's "two-sphere" comment line.
    two_spheres = (
        m.Manifold.sphere(0.6, 16)
        + m.Manifold.sphere(0.6, 16).translate([0.3, 0.3, 0.3])
    )
    n, t = manifold_to_obj(
        "two_spheres", two_spheres,
        "VoCD example: union of two offset spheres",
    )
    print(f"  two_spheres          : {n:>5} verts / {t:>5} tris")

    # 5. offset cube subtraction — VoCD's last commented variant.
    offset = m.Manifold.cube([1.0, 1.0, 1.0]) - m.Manifold.cube([1.0, 1.0, 1.0]).translate(
        [0.25, 0.25, 0.25]
    )
    n, t = manifold_to_obj(
        "offset_cube_diff", offset,
        "VoCD example: cube minus translated cube (3-step staircase)",
    )
    print(f"  offset_cube_diff     : {n:>5} verts / {t:>5} tris")


if __name__ == "__main__":
    sys.exit(main())
