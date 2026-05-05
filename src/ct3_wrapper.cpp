// Web demo wrapper for CGAL Constrained_triangulation_3
// Exposes make_conforming_constrained_Delaunay_triangulation_3 to JavaScript
// via Embind. Input is a polygon soup (points + polygons).

#include <CGAL/Exact_predicates_inexact_constructions_kernel.h>
#include <CGAL/make_conforming_constrained_Delaunay_triangulation_3.h>

#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <cstdint>
#include <map>
#include <string>
#include <vector>
#include <stdexcept>

using K = CGAL::Exact_predicates_inexact_constructions_kernel;
using Point_3 = K::Point_3;

namespace {

emscripten::val make_typed_f64(const std::vector<double>& v) {
  return emscripten::val(emscripten::typed_memory_view(v.size(), v.data())).call<emscripten::val>("slice");
}

emscripten::val make_typed_u32(const std::vector<uint32_t>& v) {
  return emscripten::val(emscripten::typed_memory_view(v.size(), v.data())).call<emscripten::val>("slice");
}

emscripten::val make_typed_i32(const std::vector<int32_t>& v) {
  return emscripten::val(emscripten::typed_memory_view(v.size(), v.data())).call<emscripten::val>("slice");
}

// Read a flat Float64Array of [x0,y0,z0, x1,y1,z1, ...] into Point_3 vector.
std::vector<Point_3> parse_points(const emscripten::val& js_points) {
  const unsigned length = js_points["length"].as<unsigned>();
  if (length % 3 != 0) {
    throw std::runtime_error("points length must be a multiple of 3");
  }
  std::vector<double> tmp(length);
  emscripten::val mv = emscripten::val(emscripten::typed_memory_view(tmp.size(), tmp.data()));
  mv.call<void>("set", js_points);
  std::vector<Point_3> out;
  out.reserve(length / 3);
  for (unsigned i = 0; i < length; i += 3) {
    out.emplace_back(tmp[i], tmp[i + 1], tmp[i + 2]);
  }
  return out;
}

// Polygons: a flat Uint32Array of indices, plus a Uint32Array of offsets.
// Offsets has length = num_polygons + 1, with offsets[0]=0, offsets[n]=indices.length.
std::vector<std::vector<std::size_t>> parse_polygons(const emscripten::val& js_indices,
                                                     const emscripten::val& js_offsets) {
  const unsigned ilen = js_indices["length"].as<unsigned>();
  const unsigned olen = js_offsets["length"].as<unsigned>();
  if (olen < 2) {
    throw std::runtime_error("offsets must have at least 2 entries");
  }
  std::vector<uint32_t> indices(ilen);
  std::vector<uint32_t> offsets(olen);
  emscripten::val mv_i = emscripten::val(emscripten::typed_memory_view(indices.size(), indices.data()));
  mv_i.call<void>("set", js_indices);
  emscripten::val mv_o = emscripten::val(emscripten::typed_memory_view(offsets.size(), offsets.data()));
  mv_o.call<void>("set", js_offsets);
  std::vector<std::vector<std::size_t>> polygons;
  polygons.reserve(olen - 1);
  for (unsigned p = 0; p + 1 < olen; ++p) {
    uint32_t a = offsets[p];
    uint32_t b = offsets[p + 1];
    if (b < a || b > ilen) throw std::runtime_error("malformed offsets");
    std::vector<std::size_t> poly;
    poly.reserve(b - a);
    for (uint32_t k = a; k < b; ++k) poly.push_back(indices[k]);
    polygons.push_back(std::move(poly));
  }
  return polygons;
}

}  // namespace

// Main entry point. Returns a JS object with the triangulation result.
emscripten::val triangulate_impl(emscripten::val js_points,
                                 emscripten::val js_indices,
                                 emscripten::val js_offsets) {
  std::vector<Point_3> points = parse_points(js_points);
  std::vector<std::vector<std::size_t>> polygons = parse_polygons(js_indices, js_offsets);

  auto ccdt = CGAL::make_conforming_constrained_Delaunay_triangulation_3(points, polygons);
  using Tri = std::remove_cv_t<std::remove_reference_t<decltype(ccdt.triangulation())>>;
  const Tri& tr = ccdt.triangulation();

  // Collect output vertices in iterator order, recording handle->index mapping.
  std::vector<double> out_vertices;
  out_vertices.reserve(tr.number_of_vertices() * 3);
  std::map<typename Tri::Vertex_handle, uint32_t> vh_to_idx;
  uint32_t vidx = 0;
  for (auto vit = tr.finite_vertices_begin(); vit != tr.finite_vertices_end(); ++vit) {
    const auto& p = vit->point();
    out_vertices.push_back(CGAL::to_double(p.x()));
    out_vertices.push_back(CGAL::to_double(p.y()));
    out_vertices.push_back(CGAL::to_double(p.z()));
    vh_to_idx[vit] = vidx++;
  }

  // Collect finite tetrahedra.
  std::vector<uint32_t> out_tets;
  out_tets.reserve(tr.number_of_finite_cells() * 4);
  for (auto cit = tr.finite_cells_begin(); cit != tr.finite_cells_end(); ++cit) {
    for (int i = 0; i < 4; ++i) {
      auto vh = cit->vertex(i);
      auto it = vh_to_idx.find(vh);
      if (it == vh_to_idx.end()) {
        // Should not happen for finite cells.
        throw std::runtime_error("unknown vertex while emitting tets");
      }
      out_tets.push_back(it->second);
    }
  }

  // Collect constrained facets (each is (cell_handle, vertex_index_in_cell);
  // the facet's vertices are the other three vertices of the cell).
  std::vector<uint32_t> out_cfacets;
  std::vector<int32_t> out_cfacet_ids;
  out_cfacets.reserve(ccdt.number_of_constrained_facets() * 3);
  out_cfacet_ids.reserve(ccdt.number_of_constrained_facets());
  for (auto facet : ccdt.constrained_facets()) {
    auto ch = facet.first;
    int opp = facet.second;
    for (int j = 0; j < 4; ++j) {
      if (j == opp) continue;
      auto vh = ch->vertex(j);
      auto it = vh_to_idx.find(vh);
      if (it == vh_to_idx.end()) {
        throw std::runtime_error("unknown vertex while emitting constrained facets");
      }
      out_cfacets.push_back(it->second);
    }
    out_cfacet_ids.push_back(static_cast<int32_t>(ccdt.face_constraint_index(facet)));
  }

  emscripten::val result = emscripten::val::object();
  result.set("vertices", make_typed_f64(out_vertices));
  result.set("tetrahedra", make_typed_u32(out_tets));
  result.set("constrainedFacets", make_typed_u32(out_cfacets));
  result.set("facetConstraintIds", make_typed_i32(out_cfacet_ids));
  result.set("numVertices", static_cast<unsigned>(out_vertices.size() / 3));
  result.set("numTetrahedra", static_cast<unsigned>(out_tets.size() / 4));
  result.set("numConstrainedFacets", static_cast<unsigned>(out_cfacets.size() / 3));
  result.set("numInputPolygons", static_cast<unsigned>(polygons.size()));
  return result;
}

// Wrap to surface exception messages on the JS side as plain strings.
emscripten::val triangulate(emscripten::val js_points,
                            emscripten::val js_indices,
                            emscripten::val js_offsets) {
  try {
    return triangulate_impl(js_points, js_indices, js_offsets);
  } catch (const std::exception& e) {
    throw std::runtime_error(std::string("CT3 failed: ") + e.what());
  } catch (...) {
    throw std::runtime_error("CT3 failed: unknown C++ exception (likely a CGAL precondition violation; check that the input PLC is closed and free of self-intersections)");
  }
}

EMSCRIPTEN_BINDINGS(ct3_module) {
  emscripten::function("triangulate", &triangulate);
}
