import { useEffect } from "react";
import { addAfterEffect, useThree } from "@react-three/fiber";
import Stats from "stats-gl";
import type { WebGLRenderer } from "three";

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

const PerfStats = () => {
  const gl = useThree((s) => s.gl);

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
    // after-effects run once the frame has rendered, so info.render holds this frame's totals
    const unsub = addAfterEffect((t) => {
      stats.update();
      if (t - last < 250) return; // 4 updates/sec is plenty for the counters
      last = t;
      const { render, memory, programs } = gl.info;
      info.textContent =
        `calls      ${render.calls}\n` +
        `triangles  ${render.triangles.toLocaleString()}\n` +
        `geometries ${memory.geometries}\n` +
        `textures   ${memory.textures}\n` +
        `programs   ${programs?.length ?? 0}`;
    });

    return () => {
      unsub();
      host.remove();
    };
  }, [gl]);

  return null;
};

export default PerfStats;
