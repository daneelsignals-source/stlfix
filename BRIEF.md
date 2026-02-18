# STLFix — Instant 3D Model Repair Tool

## What
A web app where you drag-and-drop a broken STL file, it auto-repairs it, and you download the fixed version. "TinyPNG for 3D models."

## Core Features (MVP)
1. **Drag & drop upload** — single file, no signup required
2. **Auto-repair pipeline**:
   - Fix non-manifold edges
   - Fill holes
   - Remove degenerate/duplicate faces
   - Fix inverted normals
   - Merge close vertices
   - Remove self-intersections where possible
3. **3D preview** — before/after view in browser (Three.js)
4. **Stats panel** — show what was fixed (X holes filled, Y faces removed, etc.)
5. **Download fixed STL** — binary STL format

## Tech Stack (Levels-style simple)
- **Backend**: Python (Flask or FastAPI) — we already know trimesh well
- **Mesh repair**: trimesh + pymeshfix (wraps MeshFix C++ library) + numpy
- **Frontend**: Vanilla HTML/CSS/JS + Three.js for 3D preview
- **No framework bloat** — no React, no build tools, just files that work
- **Deploy**: Single VPS, nginx, done

## Design
- Dark theme, clean, minimal
- Big drag zone in the center
- Before/after 3D viewer side by side
- Stats below showing repairs made
- Download button prominent
- Brand: "STLFix" or "fixmystl.com" — simple, memorable

## Monetization (later, not MVP)
- Free for files under 5MB
- $4.99/file for larger
- $14/mo unlimited
- Free tier generous enough to be useful and spread

## NOT in MVP
- User accounts
- Payment
- Batch upload
- API access
- File history

## Constraints
- No personal references to the creator
- Keep it anonymous/brand-only for now
- Must work on mobile (responsive)
- Fast — repair should take seconds, not minutes
