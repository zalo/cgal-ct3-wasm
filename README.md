# CGAL Constrained_triangulation_3 — WebAssembly Demo

Browser demo for CGAL's
[3D Constrained Triangulation](https://doc.cgal.org/latest/Constrained_triangulation_3/index.html)
package. The CGAL `make_conforming_constrained_Delaunay_triangulation_3` function is
compiled to WebAssembly with Emscripten and exposed to JavaScript via Embind. A small
three.js viewer drives it.

The algorithm builds a 3D Delaunay triangulation of an input piecewise linear complex
(PLC) — a polygon soup — that conforms to the input's faces. See the
[API reference](https://doc.cgal.org/latest/Constrained_triangulation_3/group__PkgConstrainedTriangulation3Ref.html)
for the C++ side.

## Layout

    src/ct3_wrapper.cpp      Embind wrapper around make_conforming_constrained_Delaunay_triangulation_3
    build.sh                 emcc invocation that produces dist/ct3.{mjs,wasm}
    index.html               three.js viewer entry point
    demo.js                  Sample meshes, OFF/OBJ parsing, scene management
    dist/ct3.mjs             ES module factory (createCT3Module)
    dist/ct3.wasm            WebAssembly binary
    samples/*.obj            Triangle OBJ meshes baked from VoCD's example shapes
    scripts/bake_vocd_samples.py  Re-bake samples/*.obj from manifold3d
    CGAL/                    Cloned CGAL master (used at build time only)
    CGAL-install/include/    Header-only CGAL install (used at build time only)
    deps/include/boost       Symlink to system Boost (used at build time only)

## Sample meshes

Built-in PLCs (defined inline in `demo.js`):

- Cube, two disjoint cubes, tetrahedron, triangular prism, L-shaped extrusion.

VoCD examples (re-baked from the procedural shapes in
[VoCD's example scripts](https://github.com/zalo/VoCD/blob/main/python/example_best_custom_impl.py)):

- `cube_minus_sphere` — unit cube with a `r=0.6` sphere subtracted (VoCD's main demo input).
- `swiss_cube` — cube with two corner spheres carved out.
- `sliced_slab` — flat slab with five 45°-rotated cube cuts.
- `two_spheres` — union of two offset spheres.
- `offset_cube_diff` — cube minus a copy translated by `[0.25, 0.25, 0.25]`.

To regenerate the OBJ files (requires `manifold3d` and `numpy`):

    python3 scripts/bake_vocd_samples.py

## Building

Requires Emscripten, system Boost headers (1.74+), CGAL master cloned to `CGAL/`,
and a header-only `cmake --install` of CGAL into `CGAL-install/`.

    git clone https://github.com/CGAL/cgal.git CGAL
    cmake -S CGAL -B CGAL-build -DCMAKE_INSTALL_PREFIX="$PWD/CGAL-install"
    cmake --install CGAL-build
    mkdir -p deps/include && ln -sfn /usr/include/boost deps/include/boost
    ./build.sh

The build defines `CGAL_DISABLE_GMP=1`, `CGAL_NO_CORE=1`, and `CGAL_NO_GMP=1`, so the
exact-arithmetic fallback of the EPICK kernel uses Boost.Multiprecision rather than
libgmp/mpfr — that keeps the WASM dependency-free.

## Running

Serve the directory over HTTP (the demo loads `dist/ct3.mjs` as an ES module):

    python3 -m http.server 8080
    # then open http://localhost:8080/

## GitHub Pages deploy

`.github/workflows/deploy.yml` rebuilds the WASM from scratch on every push to
`main`/`master` and publishes the static demo (`index.html`, `demo.js`,
`dist/`, `samples/`) to GitHub Pages. The workflow caches the CGAL clone and
its header install across runs; first run takes ~5 min, cached runs ~1 min.

To enable on a new fork:

1. Push this repo to GitHub.
2. In the repo's **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Push to `main` or run the workflow manually from the **Actions** tab.

CGAL, the CGAL header install, and the Boost symlink are all reproduced in CI
and excluded from the repo via `.gitignore`.

## Wrapper API

The WASM module exports a single function:

```js
import createCT3Module from './dist/ct3.mjs';
const M = await createCT3Module();
const result = M.triangulate(points, indices, offsets);
// points  : Float64Array, flat [x0,y0,z0, x1,y1,z1, ...]
// indices : Uint32Array of polygon vertex indices, concatenated
// offsets : Uint32Array of length (numPolygons+1) with start index of each polygon
//           (offsets[0]=0, offsets[numPolygons]=indices.length)
//
// result  : { vertices: Float64Array,
//             tetrahedra: Uint32Array,        // 4 indices per finite cell
//             constrainedFacets: Uint32Array, // 3 indices per constrained facet
//             facetConstraintIds: Int32Array, // input polygon id per constrained facet
//             numVertices, numTetrahedra, numConstrainedFacets, numInputPolygons }
```
