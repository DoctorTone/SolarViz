import { useMemo, useRef, useLayoutEffect, useEffect } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import useSolar from "../state/store";
import type { hedgerows } from "../state/hedgerowData";
import { bngToWorld } from "../Utils/utils";

const MIN_HEIGHT = 0.15;
const MODEL_REF = 3.5;
const SEGMENT_LENGTH = 5.25; // metres each hedge piece covers along the line — match your model

// LOD: segments within LOD_DISTANCE of the camera use the full leaf mesh plus the
// woody core; beyond it, the decimated leaf mesh only (~1/5 the triangles).
const LOD_DISTANCE = 100; // metres
const LOD_DISTANCE_SQ = LOD_DISTANCE * LOD_DISTANCE;
// re-partition near/far only once the camera has moved this far
const LOD_UPDATE_MOVE_SQ = 5 * 5;

type Hedgerow = (typeof hedgerows)[number];

// The GLTF geometries are shared by every HedgeRow, so base them to y=0 exactly
// once. All three use the full mesh's offset so their authored relative pose is
// kept (the decimated mesh's own min.y differs slightly).
const prepared = new WeakSet<THREE.BufferGeometry>();
function prepareGeometries(
  high: THREE.BufferGeometry,
  low: THREE.BufferGeometry,
  core: THREE.BufferGeometry,
) {
  if (prepared.has(high)) return;
  high.computeBoundingBox();
  const baseOffset = -high.boundingBox!.min.y;
  for (const g of [high, low, core]) {
    g.translate(0, baseOffset, 0);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    prepared.add(g);
  }
}

const HedgeRow = ({ hedge }: { hedge: Hedgerow }) => {
  const developmentVisible = useSolar((s) => s.developmentVisible);
  const meta = useSolar((s) => s.metaData);
  const sampleHeight = useSolar((s) => s.sampleHeight);
  const year = useSolar((s) => s.currentYear); // 0..10
  const season = useSolar((s) => s.currentSeason); // 'summer' | 'winter'
  const nearRef = useRef<THREE.InstancedMesh>(null); // full leaves
  const coreRef = useRef<THREE.InstancedMesh>(null); // woody structure (near only)
  const farRef = useRef<THREE.InstancedMesh>(null); // decimated leaves

  // leaves
  const { nodes, materials } = useGLTF("models/hedgeRow.glb");
  const hedgeGeo = (nodes.LC2004 as THREE.Mesh).geometry;
  const hedgeMat = materials["LC2_Mat.004"] as THREE.MeshStandardMaterial;

  // decimated leaves for distant segments; shares the full mesh's material so the
  // season tint applies to both and its textures aren't uploaded twice
  const lowGltf = useGLTF("models/hedgeRowLow.glb");
  const lowGeo = (lowGltf.nodes.LC2004 as THREE.Mesh).geometry;

  // woody core — decimated branch structure extracted from the original model
  const coreGltf = useGLTF("models/hedgeCore.glb");
  const coreGeo = (coreGltf.nodes.BarkPoplar001 as THREE.Mesh).geometry;
  const coreMat = coreGltf.materials.Bark;

  prepareGeometries(hedgeGeo, lowGeo, coreGeo);

  const {
    augments_existing,
    start_height = 1.5,
    mature_height = 3.5,
    points,
  } = hedge;

  useEffect(() => {
    if (!hedgeMat) return;

    hedgeMat.alphaTest = season === "winter" ? 0.4 : 0.05;
    hedgeMat.transparent = false;
    hedgeMat.depthWrite = true;
    hedgeMat.color =
      season === "winter"
        ? new THREE.Color("#9a7b4f") // brown/tan for winter
        : new THREE.Color("#8d8b8b"); // white = untinted (natural texture) for summer
    hedgeMat.needsUpdate = true;
  }, [hedgeMat, season]);

  const t = Math.min(1, Math.max(0, year / 10));
  let height,
    render = true;
  if (augments_existing) {
    height = developmentVisible
      ? start_height + (mature_height - start_height) * t
      : start_height;
  } else {
    if (!developmentVisible) {
      render = false;
      height = 0;
    } else height = start_height + (mature_height - start_height) * t;
  }
  const yScale = height / MODEL_REF; // model base = mature, so scale is fraction

  // build the per-segment transforms along the polyline
  const segments = useMemo(() => {
    if (!meta || !render) return [];
    const out = [];
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = bngToWorld(points[i][0], points[i][1], meta);
      const [bx, bz] = bngToWorld(points[i + 1][0], points[i + 1][1], meta);
      const dx = bx - ax,
        dz = bz - az;
      const segLen = Math.hypot(dx, dz) || 1;
      const steps = Math.max(1, Math.round(segLen / SEGMENT_LENGTH));
      const angle = Math.atan2(dx, dz); // rotation to align hedge with line direction

      for (let s = 0; s < steps; s++) {
        const f = (s + 0.5) / steps; // centre of each sub-segment
        const px = ax + dx * f;
        const pz = az + dz * f;
        // sample ground at this point (convert back to BNG for sampleHeight)
        const e = points[i][0] + (points[i + 1][0] - points[i][0]) * f;
        const n = points[i][1] + (points[i + 1][1] - points[i][1]) * f;
        const py = sampleHeight(e, n) ?? 0;
        out.push({ px, py, pz, angle });
      }
    }
    return out;
  }, [meta, sampleHeight, points, render]);

  const count = segments.length;

  // one matrix per segment; copied into the near or far mesh on each LOD update
  const matrices = useMemo(() => {
    const arr = new Float32Array(count * 16);
    const dummy = new THREE.Object3D();
    segments.forEach((seg, i) => {
      dummy.position.set(seg.px, seg.py, seg.pz);
      dummy.rotation.set(0, seg.angle + Math.PI / 2, 0);
      dummy.scale.set(1, yScale, yScale); // base scale = mature; Y-scale for growth
      dummy.updateMatrix();
      dummy.matrix.toArray(arr, i * 16);
    });
    return arr;
  }, [segments, count, yScale]);

  const lastCamPos = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));

  const updateLod = (cam: THREE.Vector3) => {
    const near = nearRef.current;
    const core = coreRef.current;
    const far = farRef.current;
    if (!near || !core || !far) return;
    const nearArr = near.instanceMatrix.array as Float32Array;
    const coreArr = core.instanceMatrix.array as Float32Array;
    const farArr = far.instanceMatrix.array as Float32Array;
    let n = 0,
      f = 0;
    for (let i = 0; i < count; i++) {
      const o = i * 16;
      const dx = matrices[o + 12] - cam.x;
      const dy = matrices[o + 13] - cam.y;
      const dz = matrices[o + 14] - cam.z;
      const m = matrices.subarray(o, o + 16);
      if (dx * dx + dy * dy + dz * dz < LOD_DISTANCE_SQ) {
        nearArr.set(m, n * 16);
        coreArr.set(m, n * 16);
        n++;
      } else {
        farArr.set(m, f * 16);
        f++;
      }
    }
    for (const [mesh, c] of [
      [near, n],
      [core, n],
      [far, f],
    ] as const) {
      mesh.count = c;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, c * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere(); // keep frustum culling correct for the new subset
    }
    lastCamPos.current.copy(cam);
  };

  // matrices changed (growth year, data load): re-partition immediately
  useLayoutEffect(() => {
    lastCamPos.current.set(Infinity, Infinity, Infinity);
  }, [matrices]);

  useFrame(({ camera }) => {
    if (!count) return;
    if (
      camera.position.distanceToSquared(lastCamPos.current) < LOD_UPDATE_MOVE_SQ
    )
      return;
    updateLod(camera.position);
  });

  if (!render || !count || height < MIN_HEIGHT) return null;

  return (
    <>
      {/* woody structure first; foliage draws over it */}
      <instancedMesh
        ref={coreRef}
        args={[coreGeo, coreMat, count]}
        key={`core-${count}`}
        name="hedges:core"
      />
      <instancedMesh
        ref={nearRef}
        args={[hedgeGeo, hedgeMat, count]}
        key={`leaf-${count}`}
        name="hedges:leaves"
      />
      <instancedMesh
        ref={farRef}
        args={[lowGeo, hedgeMat, count]}
        key={`far-${count}`}
        name="hedges:far"
      />
    </>
  );
};

export default HedgeRow;

useGLTF.preload("models/hedgeRow.glb");
useGLTF.preload("models/hedgeRowLow.glb");
useGLTF.preload("models/hedgeCore.glb");
