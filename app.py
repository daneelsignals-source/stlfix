import os
import uuid
import tempfile
import time
import trimesh
import numpy as np
from flask import Flask, request, jsonify, send_file, send_from_directory

app = Flask(__name__, static_folder="static")
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024  # 50MB limit

UPLOAD_DIR = tempfile.mkdtemp(prefix="stlfix_")


def analyze_mesh(mesh):
    """Extract stats from a mesh."""
    if isinstance(mesh, trimesh.Scene):
        meshes = [g for g in mesh.geometry.values() if isinstance(g, trimesh.Trimesh)]
        if not meshes:
            return None, {}
        mesh = trimesh.util.concatenate(meshes)

    stats = {
        "vertices": int(len(mesh.vertices)),
        "faces": int(len(mesh.faces)),
        "is_watertight": bool(mesh.is_watertight),
        "is_winding_consistent": bool(mesh.is_winding_consistent),
        "euler_number": int(mesh.euler_number),
        "volume": float(mesh.volume) if mesh.is_watertight else None,
    }

    # Count issues
    edges = mesh.edges_sorted
    unique_edges, edge_counts = np.unique(edges, axis=0, return_counts=True)
    non_manifold_edges = int(np.sum(edge_counts > 2))
    boundary_edges = int(np.sum(edge_counts == 1))
    nondegenerate = mesh.nondegenerate_faces()
    degenerate_faces = int(len(mesh.faces) - nondegenerate.sum())

    stats["non_manifold_edges"] = non_manifold_edges
    stats["boundary_edges"] = boundary_edges
    stats["degenerate_faces"] = degenerate_faces
    stats["has_issues"] = not mesh.is_watertight or non_manifold_edges > 0 or degenerate_faces > 0

    return mesh, stats


def repair_mesh(mesh):
    """Run the full repair pipeline."""
    repairs = []

    # 1. Remove degenerate faces
    initial_faces = len(mesh.faces)
    mesh.update_faces(mesh.nondegenerate_faces())
    removed_degenerate = initial_faces - len(mesh.faces)
    if removed_degenerate > 0:
        repairs.append(f"Removed {removed_degenerate} degenerate faces")

    # 2. Remove duplicate faces
    initial_faces = len(mesh.faces)
    mesh.update_faces(mesh.unique_faces())
    removed_duplicates = initial_faces - len(mesh.faces)
    if removed_duplicates > 0:
        repairs.append(f"Removed {removed_duplicates} duplicate faces")

    # 3. Merge close vertices
    initial_verts = len(mesh.vertices)
    mesh.merge_vertices()
    merged_verts = initial_verts - len(mesh.vertices)
    if merged_verts > 0:
        repairs.append(f"Merged {merged_verts} close vertices")

    # 4. Fix normals / winding
    if not mesh.is_winding_consistent:
        mesh.fix_normals()
        repairs.append("Fixed inconsistent normals/winding")

    # 5. Fill holes using pymeshfix if available
    try:
        import pymeshfix
        if not mesh.is_watertight:
            fixer = pymeshfix.MeshFix(mesh.vertices, mesh.faces)
            fixer.repair(verbose=False)
            repaired_vertices = fixer.v
            repaired_faces = fixer.f
            new_mesh = trimesh.Trimesh(vertices=repaired_vertices, faces=repaired_faces)

            holes_filled = len(new_mesh.faces) - len(mesh.faces)
            mesh = new_mesh
            if holes_filled > 0:
                repairs.append(f"Filled holes ({holes_filled} faces added)")
            elif holes_filled < 0:
                repairs.append(f"Repaired mesh topology ({abs(holes_filled)} faces optimized)")
            else:
                repairs.append("Repaired mesh topology")
    except ImportError:
        # pymeshfix not available, try trimesh's built-in fill
        if not mesh.is_watertight:
            mesh.fill_holes()
            repairs.append("Attempted hole filling (pymeshfix not available)")
    except Exception:
        # pymeshfix failed, try trimesh fallback
        if not mesh.is_watertight:
            mesh.fill_holes()
            repairs.append("Filled holes (fallback method)")

    # 6. Final normal fix
    mesh.fix_normals()

    if not repairs:
        repairs.append("Mesh was already clean — no repairs needed")

    return mesh, repairs


@app.route("/")
def index():
    return send_from_directory("static", "index.html")


@app.route("/api/upload", methods=["POST"])
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400

    file = request.files["file"]
    if not file.filename:
        return jsonify({"error": "No file selected"}), 400

    if not file.filename.lower().endswith(".stl"):
        return jsonify({"error": "Only STL files are supported"}), 400

    job_id = str(uuid.uuid4())
    job_dir = os.path.join(UPLOAD_DIR, job_id)
    os.makedirs(job_dir)

    original_path = os.path.join(job_dir, "original.stl")
    file.save(original_path)

    return jsonify({"job_id": job_id}), 200


@app.route("/api/repair/<job_id>", methods=["POST"])
def repair(job_id):
    job_dir = os.path.join(UPLOAD_DIR, job_id)
    original_path = os.path.join(job_dir, "original.stl")

    if not os.path.exists(original_path):
        return jsonify({"error": "Job not found"}), 404

    start = time.time()

    try:
        raw = trimesh.load(original_path, force="mesh")
    except Exception as e:
        return jsonify({"error": f"Failed to load STL: {str(e)}"}), 400

    original_mesh, before_stats = analyze_mesh(raw)
    if original_mesh is None:
        return jsonify({"error": "Could not extract mesh from file"}), 400

    # Work on a copy for repair
    repair_copy = original_mesh.copy()
    repaired_mesh, repairs = repair_mesh(repair_copy)

    _, after_stats = analyze_mesh(repaired_mesh)

    # Save repaired
    repaired_path = os.path.join(job_dir, "repaired.stl")
    repaired_mesh.export(repaired_path, file_type="stl")

    # Save GLB versions for Three.js preview
    original_glb = os.path.join(job_dir, "original.glb")
    repaired_glb = os.path.join(job_dir, "repaired.glb")
    original_mesh.export(original_glb, file_type="glb")
    repaired_mesh.export(repaired_glb, file_type="glb")

    elapsed = round(time.time() - start, 2)

    return jsonify({
        "job_id": job_id,
        "before": before_stats,
        "after": after_stats,
        "repairs": repairs,
        "time_seconds": elapsed,
    })


@app.route("/api/preview/<job_id>/<which>")
def preview(job_id, which):
    if which not in ("original", "repaired"):
        return jsonify({"error": "Invalid"}), 400
    job_dir = os.path.join(UPLOAD_DIR, job_id)
    path = os.path.join(job_dir, f"{which}.glb")
    if not os.path.exists(path):
        return jsonify({"error": "File not found"}), 404
    return send_file(path, mimetype="model/gltf-binary")


@app.route("/api/download/<job_id>")
def download(job_id):
    job_dir = os.path.join(UPLOAD_DIR, job_id)
    path = os.path.join(job_dir, "repaired.stl")
    if not os.path.exists(path):
        return jsonify({"error": "File not found"}), 404
    return send_file(path, as_attachment=True, download_name="repaired.stl")


if __name__ == "__main__":
    app.run(debug=True, host="0.0.0.0", port=5000)
