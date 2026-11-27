import { useEffect } from "react";
import { addAfterEffect, useThree } from "@react-three/fiber";
import Stats from "stats-gl";
import type { InstancedMesh, Mesh, Object3D, WebGLRenderer } from "three";

// Performance overlay: stats-gl (FPS / CPU / GPU ms) plus the renderer
// counters r3f-perf used to show (draw calls, triangles, memory).
// GPU timing needs EXT_disjoint_timer_query_webgl2: Chrome has it, Firefox doesn't.

// stats-gl wraps renderer.render permanently and can't be undone, so keep exactly
// one instance per renderer. Creating it per mount (as drei's <StatsGl> does) wraps
// render twice under StrictMode, nests the GPU timer queries, and GPU time reads 0.
const statsByRenderer = new WeakMap<WebGLRenderer, Stats>();

function getStats(gl: WebGLRenderer) {
  let stats = statsByRenderer.get(gl);
  if (!stats) {
    stats = new Stats({ trackGPU: true, logsPerSecond: 4, horizontal: false });
    stats.init(gl);
    statsByRenderer.set(gl, stats);
  }
  return stats;
}

// Triangles per labelled object group (mesh `name` like "hedges:leaves"), for all
// visible meshes in the scene. This is what's submitted before frustum culling, so
// it can exceed the per-frame `triangles` figure when things are off screen.
function triangleBreakdown(scene: Object3D) {
  const totals = new Map<string, { tris: number; instances: number }>();
  scene.traverseVisible((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geo = mesh.geometry;
    const verts = geo.index ? geo.index.count : (geo.attributes.position?.count ?? 0);
    const perInstance = Math.floor(Math.min(verts, geo.drawRange.count) / 3);
    const instances = (mesh as InstancedMesh).isInstancedMesh
      ? (mesh as InstancedMesh).count
      : 1;
    const key = mesh.name || "other";
    const t = totals.get(key) ?? { tris: 0, instances: 0 };
    t.tris += perInstance * instances;
    t.instances += instances;
    totals.set(key, t);
  });
  const all = [...totals.values()].reduce((s, t) => s + t.tris, 0) || 1;
  return [...totals.entries()]
    .sort((a, b) => b[1].tris - a[1].tris)
    .map(([k, t]) => {
      const m = (t.tris / 1e6).toFixed(2).padStart(5);
      const pct = Math.round((100 * t.tris) / all).toString().padStart(3);
      return `${k.padEnd(14)} ${m}M ${pct}%  ×${t.instances}`;
    })
    .join("\n");
}

const PerfStats = () => {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    const stats = getStats(gl);

    const host = document.createElement("div");
    host.style.cssText = `
      position: fixed; top: 0; right: 0; z-index: 3000;
      display: flex; flex-direction: column; align-items: flex-end;
    `;

    // stats-gl styles its own root as fixed top-left with absolutely positioned
    // 90x48 panels (FPS, CPU, GPU stacked vertically); give it a real box so it
    // flows inside the host instead of collapsing to zero size
    const statsDom = stats.domElement;
    statsDom.style.position = "relative";
    statsDom.style.top = statsDom.style.left = "auto";
    statsDom.style.width = "90px";
    statsDom.style.height = `${48 * statsDom.children.length}px`;

    const info = document.createElement("div");
    info.style.cssText = `
      font: 11px/1.4 ui-monospace, Menlo, Consolas, monospace;
      color: #e8eaed; background: rgba(15, 17, 21, 0.85);
      padding: 4px 8px; white-space: pre; pointer-events: none;
    `;

    host.append(statsDom, info);
    document.body.appendChild(host);

    let last = 0;
    let lastBreakdown = -Infinity;
    let breakdown = "";
    // after-effects run once the frame has rendered, so info.render holds this frame's totals
    const unsub = addAfterEffect((t) => {
      stats.update();
      if (t - last < 250) return; // 4 updates/sec is plenty for the counters
      last = t;
      if (t - lastBreakdown > 1000) {
        // scene walk is cheap but there's no need to do it more than once a second
        lastBreakdown = t;
        breakdown = triangleBreakdown(scene);
      }
      const { render, memory, programs } = gl.info;
      info.textContent =
        `calls      ${render.calls}\n` +
        `triangles  ${render.triangles.toLocaleString()}\n` +
        `geometries ${memory.geometries}\n` +
        `textures   ${memory.textures}\n` +
        `programs   ${programs?.length ?? 0}\n` +
        `\nin scene (before culling)\n${breakdown}`;
    });

    return () => {
      unsub();
      host.remove();
    };
  }, [gl, scene]);

  return null;
};

export default PerfStats;
