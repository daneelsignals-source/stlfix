import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// State
let currentJobId = null;
let viewerBefore = null;
let viewerAfter = null;

// DOM
const uploadSection = document.getElementById("upload-section");
const progressSection = document.getElementById("progress-section");
const resultsSection = document.getElementById("results-section");
const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const progressText = document.getElementById("progress-text");
const progressBar = document.getElementById("progress-bar");
const statsGrid = document.getElementById("stats-grid");
const repairsList = document.getElementById("repairs-list");
const downloadBtn = document.getElementById("download-btn");
const newFileBtn = document.getElementById("new-file-btn");

// --- Upload & Drag-and-Drop ---

dropZone.addEventListener("click", () => fileInput.click());

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("drag-over");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("drag-over");
});

dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});

fileInput.addEventListener("change", () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

async function handleFile(file) {
  if (!file.name.toLowerCase().endsWith(".stl")) {
    alert("Please upload an STL file.");
    return;
  }

  showSection("progress");
  setProgress("Uploading...", 15);

  try {
    // Upload
    const formData = new FormData();
    formData.append("file", file);

    const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
    if (!uploadRes.ok) {
      const err = await uploadRes.json();
      throw new Error(err.error || "Upload failed");
    }

    const { job_id } = await uploadRes.json();
    currentJobId = job_id;

    setProgress("Analyzing and repairing mesh...", 50);

    // Repair
    const repairRes = await fetch(`/api/repair/${job_id}`, { method: "POST" });
    if (!repairRes.ok) {
      const err = await repairRes.json();
      throw new Error(err.error || "Repair failed");
    }

    const result = await repairRes.json();

    setProgress("Loading 3D preview...", 80);

    // Load viewers
    await Promise.all([
      loadViewer("viewer-before", `/api/preview/${job_id}/original`, "before"),
      loadViewer("viewer-after", `/api/preview/${job_id}/repaired`, "after"),
    ]);

    setProgress("Done!", 100);

    // Show results
    renderStats(result);
    renderRepairs(result);
    showSection("results");
  } catch (err) {
    alert(`Error: ${err.message}`);
    showSection("upload");
  }
}

// --- UI Helpers ---

function showSection(which) {
  uploadSection.classList.toggle("hidden", which !== "upload");
  progressSection.classList.toggle("hidden", which !== "progress");
  resultsSection.classList.toggle("hidden", which !== "results");
}

function setProgress(text, pct) {
  progressText.textContent = text;
  progressBar.style.width = pct + "%";
}

// --- Stats ---

function renderStats(result) {
  const { before, after } = result;

  const cards = [
    {
      label: "Vertices",
      value: after.vertices.toLocaleString(),
      change: delta(before.vertices, after.vertices, "vertices"),
    },
    {
      label: "Faces",
      value: after.faces.toLocaleString(),
      change: delta(before.faces, after.faces, "faces"),
    },
    {
      label: "Watertight",
      badge: after.is_watertight,
    },
    {
      label: "Normals",
      badge: after.is_winding_consistent,
    },
    {
      label: "Boundary Edges",
      value: after.boundary_edges,
      change: edgeDelta(before.boundary_edges, after.boundary_edges),
    },
    {
      label: "Non-Manifold",
      value: after.non_manifold_edges,
      change: edgeDelta(before.non_manifold_edges, after.non_manifold_edges),
    },
  ];

  statsGrid.innerHTML = cards.map((c) => {
    if (c.badge !== undefined) {
      return `<div class="stat-card">
        <div class="label">${c.label}</div>
        <span class="badge ${c.badge ? "good" : "bad"}">${c.badge ? "Yes" : "No"}</span>
      </div>`;
    }
    return `<div class="stat-card">
      <div class="label">${c.label}</div>
      <div class="value">${c.value}</div>
      ${c.change ? `<div class="change ${c.change.cls}">${c.change.text}</div>` : ""}
    </div>`;
  }).join("");
}

function delta(before, after, unit) {
  const diff = after - before;
  if (diff === 0) return { text: "No change", cls: "neutral" };
  const sign = diff > 0 ? "+" : "";
  return { text: `${sign}${diff.toLocaleString()} ${unit}`, cls: "neutral" };
}

function edgeDelta(before, after) {
  const diff = after - before;
  if (before === 0 && after === 0) return { text: "None", cls: "neutral" };
  if (diff === 0) return { text: "No change", cls: "neutral" };
  if (diff < 0) return { text: `${diff} (fixed)`, cls: "positive" };
  return { text: `+${diff}`, cls: "negative" };
}

function renderRepairs(result) {
  repairsList.innerHTML = result.repairs
    .map((r) => `<li>${r}</li>`)
    .join("");

  // Add time
  const timeEl = document.createElement("div");
  timeEl.className = "repair-time";
  timeEl.textContent = `Completed in ${result.time_seconds}s`;
  repairsList.parentElement.appendChild(timeEl);
}

// --- 3D Viewer ---

function createScene(container) {
  const width = container.clientWidth;
  const height = container.clientHeight;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x141416);

  const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 1000);
  camera.position.set(2, 1.5, 2);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  // Lights
  const ambient = new THREE.AmbientLight(0xffffff, 0.4);
  scene.add(ambient);

  const dir1 = new THREE.DirectionalLight(0xffffff, 0.8);
  dir1.position.set(5, 5, 5);
  scene.add(dir1);

  const dir2 = new THREE.DirectionalLight(0x6366f1, 0.3);
  dir2.position.set(-3, 2, -3);
  scene.add(dir2);

  // Grid
  const grid = new THREE.GridHelper(4, 20, 0x2a2a2e, 0x1c1c20);
  scene.add(grid);

  // Animation loop
  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  // Resize
  const resizeObserver = new ResizeObserver(() => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });
  resizeObserver.observe(container);

  return { scene, camera, renderer, controls };
}

async function loadViewer(containerId, url, which) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  const { scene, camera, controls } = createScene(container);

  const loader = new GLTFLoader();

  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;

        // Material
        model.traverse((child) => {
          if (child.isMesh) {
            child.material = new THREE.MeshStandardMaterial({
              color: which === "before" ? 0x71717a : 0x6366f1,
              roughness: 0.5,
              metalness: 0.1,
              flatShading: false,
            });
          }
        });

        // Center and scale
        const box = new THREE.Box3().setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        const scale = 2 / maxDim;

        model.scale.setScalar(scale);
        model.position.sub(center.multiplyScalar(scale));

        scene.add(model);

        // Fit camera
        camera.position.set(1.8, 1.2, 1.8);
        controls.target.set(0, 0, 0);
        controls.update();

        resolve();
      },
      undefined,
      reject
    );
  });
}

// --- Download & Reset ---

downloadBtn.addEventListener("click", () => {
  if (!currentJobId) return;
  window.location.href = `/api/download/${currentJobId}`;
});

newFileBtn.addEventListener("click", () => {
  currentJobId = null;
  fileInput.value = "";

  // Clean up old time elements
  const oldTime = document.querySelector(".repair-time");
  if (oldTime) oldTime.remove();

  showSection("upload");
});
