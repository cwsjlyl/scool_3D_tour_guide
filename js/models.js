/**
 * ============================================================================
 * js/models.js — 【美術核心】極致拆散低多邊形 3D 組件工廠（Ultra-Detailed Deconstructed Low-Poly）
 * ============================================================================
 * 設計準則：
 * 1. 所有物件強制拆分為「主結構 + 次結構 + 細部零件 + 裝飾微件」四個層級，善用
 *    `flatShading: true` 與 `applyVertexJitter` 創造手工雕塑感低多邊形切面。
 * 2. 所有材質與紋理一律從 `js/assetsPool.js` 提取，杜絕重複建立材質與記憶體浪費。
 * 3. 包含依《男學生+書包.png》精細創作之「可操控 3D 男學生＋天藍書包角色」，支援
 *    四肢關節擺動行走動畫、第一／第三人稱跟隨漫遊校園！
 */

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { assetsPool, applyVertexJitter } from './assetsPool.js';

/* ============================================================================
   共用高細節幾何合併引擎（PartBuilder — 共用 assetsPool 材質桶，極致壓低 Draw Calls）
   ============================================================================ */
export class PartBuilder {
  constructor() {
    this.buckets = {
      solid: [],
      metal: [],
      glass: [],
      glow: [],
    };
    this._mat = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._euler = new THREE.Euler();
    this._pos = new THREE.Vector3();
    this._scale = new THREE.Vector3();
    this._color = new THREE.Color();
  }

  addRaw(rawGeo, {
    pos = [0, 0, 0],
    rot = [0, 0, 0],
    scale = [1, 1, 1],
    color = 0xffffff,
    bucket = 'solid',
    jitter = 0,
    seed = 1,
  } = {}) {
    let g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    if (g.attributes.tangent) g.deleteAttribute('tangent');

    if (jitter > 0) {
      g = applyVertexJitter(g, jitter, seed);
    }

    this._pos.set(pos[0], pos[1], pos[2]);
    this._euler.set(rot[0], rot[1], rot[2]);
    this._quat.setFromEuler(this._euler);
    this._scale.set(scale[0], scale[1], scale[2]);
    this._mat.compose(this._pos, this._quat, this._scale);
    g.applyMatrix4(this._mat);
    g.computeVertexNormals();

    this._color.set(color);
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = this._color.r;
      colors[i * 3 + 1] = this._color.g;
      colors[i * 3 + 2] = this._color.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.buckets[bucket].push(g);
    rawGeo.dispose();
    return this;
  }

  addBox(w, h, d, opts = {}) {
    return this.addRaw(new THREE.BoxGeometry(w, h, d), opts);
  }

  addCyl(rTop, rBot, h, segs = 8, opts = {}) {
    return this.addRaw(new THREE.CylinderGeometry(rTop, rBot, h, segs), opts);
  }

  addCone(r, h, segs = 7, opts = {}) {
    return this.addRaw(new THREE.ConeGeometry(r, h, segs), opts);
  }

  addIco(r, detail = 0, opts = {}) {
    return this.addRaw(new THREE.IcosahedronGeometry(r, detail), opts);
  }

  addDodeca(r, detail = 0, opts = {}) {
    return this.addRaw(new THREE.DodecahedronGeometry(r, detail), opts);
  }

  addTorus(r, tube, rSeg = 6, tSeg = 14, opts = {}) {
    return this.addRaw(new THREE.TorusGeometry(r, tube, rSeg, tSeg), opts);
  }

  build({ name = 'CompositePrefab', castShadow = true, receiveShadow = true } = {}) {
    const group = new THREE.Group();
    group.name = name;

    const kinds = [
      { key: 'solid', cast: castShadow, recv: receiveShadow },
      { key: 'metal', cast: castShadow, recv: receiveShadow },
      { key: 'glass', cast: false, recv: false },
      { key: 'glow', cast: false, recv: false },
    ];

    for (const s of kinds) {
      const list = this.buckets[s.key];
      if (!list.length) continue;
      const merged = BufferGeometryUtils.mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, assetsPool.getVertexColorMaterial(s.key));
      mesh.castShadow = s.cast;
      mesh.receiveShadow = s.recv;
      group.add(mesh);
    }

    return group;
  }

  buildSingleGeometry(bucketKey = 'solid') {
    const list = this.buckets[bucketKey];
    if (!list.length) return null;
    const merged = BufferGeometryUtils.mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    return merged;
  }
}

/* ============================================================================
   1. 校舍建築外觀極致拆散組件（每扇窗 14+ 微件、排水渠管、欄杆立柱、天台微件）
   ============================================================================ */

/**
 * 超細緻立體窗戶組件（16 個微件）：
 * 窗下飾板 + 外凸窗台 + 四邊獨立鋁框 + 雙直一橫窗櫺 + 內縮微反光藍灰玻璃 +
 * 室內微縮百葉簾層（3 條斜片）+ 頂部遮陽簷 + 上方橫樑 + 獨立冷氣室外機與托架
 */
export function addDetailedWindowBay(b, {
  x, y, z,
  w = 2.38,
  floorH = 2.3,
  facing = 1,
  hasAC = true,
  spandrelColor = 0xbfe4d2,
  frameColor = 0xf4f7f6,
}) {
  const dir = facing;
  const wallZ = z;
  const spandrelH = floorH * 0.34;
  const winH = floorH * 0.48;
  const topBeamH = floorH - spandrelH - winH;

  // 1. 窗下薄荷綠外牆飾板 + 底部壓腳飾條 + 外凸窗台
  b.addBox(w + 0.06, spandrelH, 0.22, { pos: [x, y + spandrelH / 2, wallZ], color: spandrelColor });
  b.addBox(w + 0.1, 0.06, 0.26, { pos: [x, y + 0.04, wallZ + dir * 0.02], color: 0xe6f0eb });
  b.addBox(w + 0.14, 0.09, 0.32, { pos: [x, y + spandrelH + 0.02, wallZ + dir * 0.05], color: 0xf7f9fa });

  // 2. 四邊外凸獨立鋁質窗框
  const winCY = y + spandrelH + winH / 2;
  const fDepth = 0.2;
  const fThick = 0.075;
  b.addBox(w, fThick, fDepth, { pos: [x, winCY + winH / 2 - fThick / 2, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(w, fThick, fDepth, { pos: [x, winCY - winH / 2 + fThick / 2, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(fThick, winH, fDepth, { pos: [x - w / 2 + fThick / 2, winCY, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(fThick, winH, fDepth, { pos: [x + w / 2 - fThick / 2, winCY, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });

  // 3. 內縮微反光藍灰玻璃 + 雙柱與氣窗橫格窗櫺
  b.addBox(w - 0.12, winH - 0.12, 0.05, { pos: [x, winCY, wallZ - dir * 0.04], color: 0x6ba7c9, bucket: 'glass' });
  [-w * 0.17, w * 0.17].forEach((ox) => {
    b.addBox(0.045, winH - 0.1, 0.09, { pos: [x + ox, winCY, wallZ], color: 0xd9e3e8, bucket: 'metal' });
  });
  b.addBox(w - 0.1, 0.045, 0.09, { pos: [x, winCY + winH * 0.18, wallZ], color: 0xd9e3e8, bucket: 'metal' });

  // 4. 室內微縮百葉簾／窗簾層（位於玻璃內側，增添豐富層次）
  for (let s = 0; s < 3; s++) {
    b.addBox(w - 0.24, 0.06, 0.04, {
      pos: [x, winCY + winH * 0.26 - s * 0.11, wallZ - dir * 0.11],
      rot: [dir * 0.35, 0, 0],
      color: 0xf4efe3,
    });
  }

  // 5. 頂部外凸傾斜遮陽簷（Visor）+ 上方結構橫樑
  b.addBox(w + 0.16, 0.09, 0.38, {
    pos: [x, y + spandrelH + winH + 0.04, wallZ + dir * 0.12],
    rot: [dir * 0.1, 0, 0],
    color: 0xffffff,
  });
  b.addBox(w + 0.08, Math.max(0.16, topBeamH), 0.26, {
    pos: [x, y + spandrelH + winH + topBeamH / 2, wallZ],
    color: 0xf7f9fa,
  });

  // 6. 窗口式冷氣機與托架（含散熱格柵與雙托臂）
  if (hasAC) {
    const acX = x - w * 0.28;
    const acY = winCY - winH * 0.16;
    b.addBox(0.46, 0.3, 0.28, { pos: [acX, acY, wallZ + dir * 0.14], color: 0xe6ebea });
    b.addBox(0.36, 0.2, 0.04, { pos: [acX, acY, wallZ + dir * 0.29], color: 0x5c6b73, bucket: 'metal' });
    b.addBox(0.5, 0.04, 0.32, { pos: [acX, acY - 0.17, wallZ + dir * 0.14], color: 0x9aa8b0, bucket: 'metal' });
  }
}

/**
 * 一樓（4.3m 高樓底）禮堂／走廊高挑格柵大窗組件（含窗外分體冷氣室外機＋風扇環）
 */
export function addHallTallWindowBay(b, { x, y, z, w = 2.38, floorH = 3.1, hasOutdoorUnit = false }) {
  const spandrelH = 0.72;
  const winH = floorH - spandrelH - 0.36;
  const winCY = y + spandrelH + winH / 2;

  b.addBox(w + 0.06, spandrelH, 0.22, { pos: [x, y + spandrelH / 2, z], color: 0xbfe4d2 });
  b.addBox(w + 0.14, 0.1, 0.32, { pos: [x, y + spandrelH + 0.02, z + 0.05], color: 0xf7f9fa });

  b.addBox(w - 0.12, winH - 0.1, 0.06, { pos: [x, winCY, z - 0.04], color: 0x5f99bc, bucket: 'glass' });
  b.addBox(w, 0.08, 0.2, { pos: [x, winCY + winH / 2, z + 0.02], color: 0xf0f4f5, bucket: 'metal' });
  b.addBox(w, 0.08, 0.2, { pos: [x, winCY - winH / 2, z + 0.02], color: 0xf0f4f5, bucket: 'metal' });
  [-w * 0.25, 0, w * 0.25].forEach((ox) => {
    b.addBox(0.05, winH, 0.1, { pos: [x + ox, winCY, z], color: 0xd4dfe5, bucket: 'metal' });
  });
  [-winH * 0.2, winH * 0.2].forEach((oy) => {
    b.addBox(w - 0.08, 0.05, 0.1, { pos: [x, winCY + oy, z], color: 0xd4dfe5, bucket: 'metal' });
  });
  b.addBox(w + 0.1, 0.36, 0.3, { pos: [x, y + floorH - 0.18, z + 0.02], color: 0xffffff });

  if (hasOutdoorUnit) {
    const ux = x;
    const uy = y + 0.42;
    b.addBox(0.84, 0.56, 0.36, { pos: [ux, uy, z + 0.32], color: 0xf1f5f4 });
    b.addCyl(0.2, 0.2, 0.06, 10, { pos: [ux - 0.12, uy, z + 0.51], rot: [Math.PI / 2, 0, 0], color: 0x3b4852, bucket: 'metal' });
    b.addTorus(0.21, 0.02, 5, 10, { pos: [ux - 0.12, uy, z + 0.53], color: 0x94a3b8, bucket: 'metal' });
    b.addBox(0.88, 0.05, 0.4, { pos: [ux, uy - 0.3, z + 0.32], color: 0x7c8b94, bucket: 'metal' });
  }
}

/**
 * 外牆直立排水渠管組件（含垂直管身 + 底部轉彎接頭 + 等距金屬固定箍環）
 */
export function addExteriorDrainpipe(b, { x, y0, y1, z, dirZ = 1 }) {
  const h = y1 - y0;
  const cy = (y0 + y1) / 2;
  b.addCyl(0.055, 0.055, h, 7, { pos: [x, cy, z + dirZ * 0.12], color: 0x9aa8b0, bucket: 'metal' });
  // 底部彎管接頭
  b.addCyl(0.055, 0.055, 0.26, 7, { pos: [x, y0 + 0.12, z + dirZ * 0.2], rot: [dirZ * 0.75, 0, 0], color: 0x7c8b94, bucket: 'metal' });
  // 固定壁箍環
  for (let ry = y0 + 0.8; ry < y1 - 0.4; ry += 2.3) {
    b.addBox(0.16, 0.06, 0.2, { pos: [x, ry, z + dirZ * 0.08], color: 0x64748b, bucket: 'metal' });
  }
}

/**
 * 走廊極致拆散立體欄杆（底牆 + 白色壓頂 + 等距金屬立柱 + 半透明安全玻璃檔板 + 圓管扶手）
 */
export function addCorridorRailing(b, { xStart, xEnd, y, z, accentColor = 0xcfe8d8 }) {
  const len = xEnd - xStart;
  const cx = (xStart + xEnd) / 2;

  b.addBox(len, 0.44, 0.16, { pos: [cx, y + 0.26, z], color: accentColor });
  b.addBox(len + 0.08, 0.07, 0.22, { pos: [cx, y + 0.51, z], color: 0xffffff });
  b.addBox(len - 0.12, 0.25, 0.05, { pos: [cx, y + 0.68, z], color: 0xbce3ed, bucket: 'glass' });
  b.addCyl(0.036, 0.036, len + 0.08, 6, { pos: [cx, y + 0.86, z], rot: [0, 0, Math.PI / 2], color: 0xdbe5ea, bucket: 'metal' });

  const steps = Math.max(3, Math.round(len / 1.45));
  for (let i = 0; i <= steps; i++) {
    const px = xStart + (len * i) / steps;
    b.addBox(0.055, 0.36, 0.08, { pos: [px, y + 0.69, z], color: 0x9fb0ba, bucket: 'metal' });
  }
}

/**
 * 樓梯間極致拆散多級樓梯組件（U 型雙跑階梯 + 防滑黃邊 + 轉角平台 + 不鏽鋼扶手 + 入口發光地標）
 * 對應附圖紅圈位置：左側 ST 2 與右側 ST 1，每層俯視清晰可見並可供男學生上落！
 */
export function addStaircaseFlight(b, { x, z, w = 2.45, d = 3.5, floorH = 2.3, hasUpper = true }) {
  // 外圍矮牆三邊（朝向走廊一面完全敞開，方便俯視與男學生進出！）
  const wallH = Math.min(1.45, floorH * 0.64);
  b.addBox(w, wallH, 0.14, { pos: [x, wallH / 2 + 0.12, z - d / 2], color: 0xf4f7f6 });
  b.addBox(0.14, wallH, d, { pos: [x - w / 2, wallH / 2 + 0.12, z], color: 0xf4f7f6 });
  b.addBox(0.14, wallH, d, { pos: [x + w / 2, wallH / 2 + 0.12, z], color: 0xf4f7f6 });

  // 入口處溫和翡翠地標條（提示玩家可走到此處上落樓層）
  b.addBox(w - 0.38, 0.06, 0.32, { pos: [x, 0.25, z + d / 2 - 0.18], color: 0x34d399, bucket: 'glow' });

  // 中間轉角平台（Mid Landing）
  const landY = floorH * 0.5;
  b.addBox(w - 0.26, 0.16, 0.85, { pos: [x, landY, z - d / 2 + 0.54], color: 0xd8e0dc });

  // 左跑 6 級上行階梯（含防滑黃條邊）
  const flightW = (w - 0.44) / 2;
  const stepsPerFlight = 6;
  const runLen = d - 1.15;
  const stepD = runLen / stepsPerFlight;
  const stepH = landY / stepsPerFlight;

  for (let i = 0; i < stepsPerFlight; i++) {
    const sy = 0.2 + (i + 0.5) * stepH;
    const sz = z + d / 2 - 0.38 - (i + 0.5) * stepD;
    // 左跑（從走廊上至平台）
    b.addBox(flightW, stepH * 0.96, stepD * 1.02, { pos: [x - flightW / 2 - 0.05, sy, sz], color: 0xcbd5d2 });
    b.addBox(flightW - 0.06, 0.03, 0.05, { pos: [x - flightW / 2 - 0.05, sy + stepH * 0.48, sz + stepD * 0.44], color: 0xeab308 });
    // 右跑（若可再上一層，則從平台續上至上層）
    if (hasUpper) {
      const sy2 = landY + (i + 0.5) * stepH;
      const sz2 = z - d / 2 + 0.95 + (i + 0.5) * stepD;
      b.addBox(flightW, stepH * 0.96, stepD * 1.02, { pos: [x + flightW / 2 + 0.05, sy2, sz2], color: 0xd9e2df });
      b.addBox(flightW - 0.06, 0.03, 0.05, { pos: [x + flightW / 2 + 0.05, sy2 + stepH * 0.48, sz2 - stepD * 0.44], color: 0xeab308 });
    }
  }

  // 中央不鏽鋼樓梯扶手斜桿與立柱
  const slopeAng = Math.atan2(landY, runLen);
  const railLen = Math.hypot(landY, runLen);
  b.addCyl(0.03, 0.03, railLen, 6, {
    pos: [x, 0.2 + landY / 2 + 0.48, z + 0.2],
    rot: [Math.PI / 2 - slopeAng, 0, 0],
    color: 0x94a3b8,
    bucket: 'metal',
  });
  [-0.5, 0.5].forEach((oz) => {
    b.addCyl(0.025, 0.025, 0.55, 6, { pos: [x, 0.2 + landY * (0.5 - oz * 0.4) + 0.22, z + 0.2 + oz * runLen * 0.4], color: 0x64748b, bucket: 'metal' });
  });
}

/**
 * 2/F 禮堂天台平台（FLAT ROOF，對應《學校圖則.pdf》SECTION S2-S2 與 校舍.jpg 左側淺綠平台）
 */
export function createHallFlatRoof(y) {
  const group = new THREE.Group();
  group.name = 'HallFlatRoof';
  group.position.y = y;
  group.userData.baseY = y;

  const b = new PartBuilder();
  const cx = -3.67;
  const cz = -4.08;
  const w = 17.34;
  const d = 8.05;

  b.addBox(w, 0.24, d, { pos: [cx, 0.12, cz], color: 0xdce6e0 });
  b.addBox(w + 0.16, 0.58, 0.22, { pos: [cx, 0.42, cz - d / 2], color: 0xbfe4d2 });
  b.addBox(0.22, 0.58, d + 0.16, { pos: [cx - w / 2, 0.42, cz], color: 0xbfe4d2 });
  b.addBox(w + 0.24, 0.09, 0.28, { pos: [cx, 0.72, cz - d / 2], color: 0xffffff });
  b.addBox(0.28, 0.09, d + 0.24, { pos: [cx - w / 2, 0.72, cz], color: 0xffffff });

  const addNet = (x1, z1, x2, z2) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const ang = Math.atan2(dx, dz);
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    b.addBox(0.05, 0.05, len, { pos: [mx, 1.55, mz], rot: [0, ang, 0], color: 0x4f9174, bucket: 'metal' });
    b.addBox(0.03, 0.78, len, { pos: [mx, 1.15, mz], rot: [0, ang, 0], color: 0x62a888, bucket: 'glass' });
    const n = Math.max(2, Math.round(len / 2.2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      b.addBox(0.06, 0.85, 0.06, { pos: [x1 + dx * t, 1.15, z1 + dz * t], color: 0x4f9174, bucket: 'metal' });
    }
  };
  addNet(cx - w / 2, cz - d / 2, cx + w / 2, cz - d / 2);
  addNet(cx - w / 2, cz - d / 2, cx - w / 2, cz + d / 2);

  // 禮堂排氣機組與喉管微件
  [-8.2, -3.6, 1.0].forEach((vx) => {
    b.addBox(1.5, 0.36, 1.1, { pos: [vx, 0.38, -4.4], color: 0xcbd5e1, bucket: 'metal' });
    b.addBox(1.62, 0.08, 1.22, { pos: [vx, 0.58, -4.4], color: 0x94a3b8, bucket: 'metal' });
    b.addCyl(0.18, 0.18, 0.16, 8, { pos: [vx + 0.4, 0.66, -4.4], color: 0x64748b, bucket: 'metal' });
  });

  group.add(b.build({ name: 'HallFlatRoofMesh' }));
  return group;
}

/**
 * 東翼正門立面、雙語發光校名牌樓、多條鐵閘大門、斜撐雨遮與藍色遮陽篷（還原 校舍_3.jpg；無旗桿！）
 */
export function createEastMainEntranceLandmark() {
  const group = new THREE.Group();
  group.name = 'EastMainEntranceLandmark';

  const b = new PartBuilder();

  // 1. 東翼（G2→G1: x = 14.26 → 18.60）獨立門柱、雙語牌樓、百葉牆與階梯
  const baseX = 16.43;
  const faceZ = 7.28;
  [14.34, 16.25, 18.54].forEach((px) => {
    b.addBox(0.36, 2.5, 0.44, { pos: [px, 1.25, faceZ], color: 0xf7f9fa });
    b.addBox(0.44, 0.22, 0.52, { pos: [px, 0.12, faceZ], color: 0xd6d9dc }); // 柱礎
  });
  b.addBox(4.56, 0.78, 0.5, { pos: [baseX, 2.15, faceZ + 0.05], color: 0xf8faf9 });
  // 右側金屬百葉格柵（7 條獨立水平百葉）
  b.addBox(2.0, 0.82, 0.22, { pos: [17.4, 0.42, faceZ - 0.04], color: 0xe6eae8 });
  for (let i = 0; i < 6; i++) {
    b.addBox(1.94, 0.055, 0.12, { pos: [17.4, 0.94 + i * 0.13, faceZ - 0.02], color: 0x64748b, bucket: 'metal' });
  }
  // 左側大門玻璃門框、雙開門拉手與兩級階梯
  b.addBox(1.62, 0.1, 0.14, { pos: [15.3, 1.76, faceZ - 0.1], color: 0x475569, bucket: 'metal' });
  b.addBox(1.48, 1.7, 0.06, { pos: [15.3, 0.88, faceZ - 0.16], color: 0x7cb3d1, bucket: 'glass' });
  [-0.08, 0.08].forEach((ox) => {
    b.addCyl(0.022, 0.022, 0.46, 6, { pos: [15.3 + ox, 0.98, faceZ - 0.1], color: 0xdbe5eb, bucket: 'metal' });
  });
  b.addBox(1.95, 0.1, 0.65, { pos: [15.3, 0.06, faceZ + 0.36], color: 0xe3dcd0 });
  b.addBox(1.95, 0.1, 0.38, { pos: [15.3, 0.14, faceZ + 0.22], color: 0xeee8de });

  // 2. 中間校門（連接主樓與東翼）：獨立門柱、多條金屬閘柱、立體雨遮與彩繪橫額
  const gateX = 11.6;
  b.addBox(5.4, 0.22, 2.5, { pos: [gateX, 2.4, 5.45], color: 0xf7f9fa });
  b.addBox(3.15, 0.12, 0.16, { pos: [gateX, 1.98, 6.25], color: 0x4b3b34, bucket: 'metal' });
  // 獨立鐵閘柱（8 條）與深啡色閘板
  [-0.78, 0.78].forEach((ox) => {
    b.addBox(1.42, 1.92, 0.1, { pos: [gateX + ox, 0.98, 6.25], color: 0x5c463c });
    b.addBox(0.5, 0.65, 0.14, { pos: [gateX + ox, 1.32, 6.25], color: 0x8cc2db, bucket: 'glass' });
  });
  for (let gx = gateX - 2.3; gx <= gateX + 2.3; gx += 0.32) {
    if (Math.abs(gx - gateX) < 1.55) continue;
    b.addBox(0.05, 1.9, 0.05, { pos: [gx, 0.98, 6.25], color: 0x475569, bucket: 'metal' });
  }
  b.addBox(4.4, 0.56, 0.16, { pos: [gateX, 2.26, 6.52], color: 0x3b82c4 });
  b.addBox(4.14, 0.42, 0.2, { pos: [gateX, 2.26, 6.54], color: 0xf4b942 });

  // 3. 主翼地下正面藍色波浪遮陽雨篷 + 斜撐支架
  b.addBox(18.8, 0.12, 1.35, { pos: [-3.0, 2.2, 6.82], rot: [0.18, 0, 0], color: 0x3482bf });
  for (let x = -11.6; x <= 5.8; x += 2.85) {
    b.addBox(0.07, 0.07, 1.38, { pos: [x, 2.15, 6.82], rot: [0.18, 0, 0], color: 0xdbe6ed, bucket: 'metal' });
    b.addBox(0.06, 0.55, 0.06, { pos: [x, 1.94, 6.45], rot: [-0.62, 0, 0], color: 0x94a3b8, bucket: 'metal' });
  }

  group.add(b.build({ name: 'EntranceArchitecture' }));

  // 4. 東翼雙語橫排校名招牌（使用 assetsPool 快取紋理）
  const signMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4.35, 0.78),
    new THREE.MeshStandardMaterial({ map: assetsPool.getEastSignTexture(), transparent: true, roughness: 0.35 })
  );
  signMesh.position.set(baseX, 2.15, faceZ + 0.32);
  group.add(signMesh);

  return group;
}

/**
 * 極致拆散天台微縮設施（Phase 2 背景建構）：
 * - 主天台：女兒牆壓頂、安全綠網、ST 2 樓梯屋仔（鐵門＋小窗）、4 組太陽能光電板陣列、避雷針與天線
 * - 東翼 7/F 頂層（比主樓高出一整層）：Staff Common Room＋上蓋 27,000L 消防缸＋5,000L 儲水塔（鋼架＋水管）
 * - 後翼：分體式冷氣室外機（風扇圓環＋百葉格柵）＋天台花槽
 */
export function createDetailedRooftop(mainRoofY) {
  const group = new THREE.Group();
  group.name = 'RoofGroup';
  group.position.y = mainRoofY;
  group.userData.baseY = mainRoofY;

  const b = new PartBuilder();

  // 1. 主校舍 6/F 頂板與女兒牆壓頂（Coping）
  const mainSlabs = [
    { x: -3.03, z: 3.9, w: 24.05, d: 4.85 },
    { x: 11.7, z: -4.85, w: 13.7, d: 6.6 },
    { x: 1.8, z: 0.75, w: 26.8, d: 2.0 },
    { x: -13.65, z: -0.3, w: 2.8, d: 4.2 },
  ];
  mainSlabs.forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.28, d, { pos: [x, 0.14, z], color: 0xe3eae7 });
    b.addBox(w + 0.26, 0.14, d + 0.26, { pos: [x, 0.3, z], color: 0xffffff });
  });
  b.addBox(24.1, 0.85, 0.22, { pos: [-3.03, 0.56, 6.22], color: 0xf7f9fa });
  b.addBox(24.28, 0.08, 0.3, { pos: [-3.03, 1.0, 6.22], color: 0xdbe5e8 }); // 女兒牆壓頂
  b.addBox(0.22, 0.85, 4.9, { pos: [-14.98, 0.56, 3.9], color: 0xf7f9fa });
  b.addBox(0.22, 0.85, 4.9, { pos: [8.94, 0.56, 3.9], color: 0xf7f9fa });

  const addRoofRail = (x1, z1, x2, z2, yOff = 0) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    b.addBox(0.05, 0.05, len, { pos: [mx, yOff + 1.18, mz], rot: [0, angle, 0], color: 0x5c9b7e, bucket: 'metal' });
    b.addBox(0.045, 0.045, len, { pos: [mx, yOff + 0.88, mz], rot: [0, angle, 0], color: 0x5c9b7e, bucket: 'metal' });
    const count = Math.max(2, Math.round(len / 2.2));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      b.addBox(0.06, 0.82, 0.06, { pos: [x1 + dx * t, yOff + 0.82, z1 + dz * t], color: 0x5c9b7e, bucket: 'metal' });
    }
  };
  addRoofRail(-14.9, 6.18, 8.85, 6.18);
  addRoofRail(5.0, -8.08, 18.4, -8.08);

  // 2. ST 2 西樓梯屋仔（連獨立鐵門、門把、通風百葉小窗與避雷針）
  b.addBox(2.55, 1.75, 3.9, { pos: [-13.65, 1.16, -0.3], color: 0xf7f9fa });
  b.addBox(2.78, 0.16, 4.12, { pos: [-13.65, 2.08, -0.3], color: 0xd9e8df });
  b.addBox(0.1, 1.28, 0.84, { pos: [-12.35, 0.94, -0.3], color: 0x64748b, bucket: 'metal' });
  b.addBox(0.14, 0.14, 0.08, { pos: [-12.3, 0.94, 0.02], color: 0xe2e8f0, bucket: 'metal' }); // 鐵門把手
  b.addBox(0.75, 0.42, 0.1, { pos: [-13.65, 1.48, 1.66], color: 0x6ba7c9, bucket: 'glass' }); // 屋仔小窗
  // 避雷針與通訊天線
  b.addCyl(0.02, 0.04, 2.2, 6, { pos: [-14.4, 3.2, -1.6], color: 0x94a3b8, bucket: 'metal' });
  b.addCone(0.07, 0.25, 6, { pos: [-14.4, 4.35, -1.6], color: 0xf4c430, bucket: 'metal' });
  b.addCyl(0.025, 0.035, 1.85, 6, { pos: [-12.9, 3.0, -1.6], color: 0x64748b, bucket: 'metal' });
  [3.45, 3.72].forEach((ay) => {
    b.addBox(0.95, 0.03, 0.03, { pos: [-12.9, ay, -1.6], color: 0x94a3b8, bucket: 'metal' });
  });

  // 3. 太陽能光電板陣列（4 組：支架＋橫樑＋銀框＋深藍光電板＋格線）
  [-10.4, -5.6, -0.8, 4.0].forEach((sx) => {
    [-1.15, 1.15].forEach((ox) => {
      b.addBox(0.07, 0.58, 0.07, { pos: [sx + ox, 0.62, 3.05], color: 0x94a3b8, bucket: 'metal' });
      b.addBox(0.07, 0.28, 0.07, { pos: [sx + ox, 0.46, 4.55], color: 0x94a3b8, bucket: 'metal' });
    });
    b.addBox(3.1, 0.07, 1.95, { pos: [sx, 0.78, 3.8], rot: [0.22, 0, 0], color: 0xdce4ea, bucket: 'metal' });
    b.addBox(2.94, 0.09, 1.78, { pos: [sx, 0.79, 3.8], rot: [0.22, 0, 0], color: 0x1d436b });
    b.addBox(0.04, 0.1, 1.78, { pos: [sx, 0.8, 3.8], rot: [0.22, 0, 0], color: 0x8bb8e0, bucket: 'metal' });
    b.addBox(2.94, 0.1, 0.04, { pos: [sx, 0.8, 3.8], rot: [0.22, 0, 0], color: 0x8bb8e0, bucket: 'metal' });
  });

  // 4. 東翼新翼頂層（7/F Staff Common Room，高出主樓一整層）＋上蓋架高儲水缸群
  const annexH = 2.45;
  const ax = 16.43;
  const az = 4.45;
  const aw = 4.46;
  const ad = 5.85;
  b.addBox(aw, 0.24, ad, { pos: [ax, 0.12, az], color: 0xeef2f0 });
  b.addBox(aw + 0.26, 0.24, ad + 0.26, { pos: [ax, annexH + 0.12, az], color: 0xffffff });
  b.addBox(aw, annexH, ad - 0.2, { pos: [ax, annexH / 2, az], color: 0xf7f9fa });
  b.addBox(0.32, 1.25, 3.6, { pos: [ax + aw / 2 - 0.04, 1.05, az], color: 0xd5eadc });
  addDetailedWindowBay(b, { x: ax - 1.02, y: 0.08, z: az + ad / 2 - 0.06, w: 1.86, floorH: annexH - 0.1, facing: 1, hasAC: false });
  addDetailedWindowBay(b, { x: ax + 1.02, y: 0.08, z: az + ad / 2 - 0.06, w: 1.86, floorH: annexH - 0.1, facing: 1, hasAC: false });
  b.addBox(1.85, 0.22, 5.4, { pos: [13.25, 0.12, 4.4], color: 0xf2f4f2 });
  b.addBox(1.85, 0.22, 5.4, { pos: [13.25, annexH + 0.12, 4.4], color: 0xffffff });
  addCorridorRailing(b, { xStart: 12.4, xEnd: 14.2, y: 0.12, z: 7.05, accentColor: 0xd0ead9 });
  addRoofRail(ax - aw / 2 + 0.1, az + ad / 2 - 0.1, ax + aw / 2 - 0.1, az + ad / 2 - 0.1, annexH);
  addRoofRail(ax + aw / 2 - 0.1, az - ad / 2 + 0.1, ax + aw / 2 - 0.1, az + ad / 2 - 0.1, annexH);

  // ST 1 頂層屋仔＋27,000L 消防缸＋兩座 5,000L 架高圓柱水塔（含鋼腳架與立管）
  b.addBox(3.75, annexH + 0.2, 4.4, { pos: [16.55, (annexH + 0.2) / 2, -2.2], color: 0xf7f9fa });
  b.addBox(3.96, 0.2, 4.62, { pos: [16.55, annexH + 0.3, -2.2], color: 0xe3eae7 });
  b.addBox(2.2, 1.35, 1.85, { pos: [16.2, annexH + 1.05, -2.35], color: 0xdbe5e8, bucket: 'metal' });
  b.addBox(2.32, 0.12, 1.98, { pos: [16.2, annexH + 1.76, -2.35], color: 0xbacbd1, bucket: 'metal' });
  // 消防水缸頂部避雷針
  b.addCyl(0.02, 0.035, 1.6, 6, { pos: [17.1, annexH + 2.55, -1.7], color: 0x94a3b8, bucket: 'metal' });
  [[-1.25, -3.5], [-1.25, -1.9]].forEach(([ox, oz]) => {
    const tx = 15.6 + ox;
    // 4 支金屬支架腳
    [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]].forEach(([lx, lz]) => {
      b.addBox(0.06, 0.45, 0.06, { pos: [tx + lx, annexH + 0.56, oz + lz], color: 0x64748b, bucket: 'metal' });
    });
    b.addCyl(0.54, 0.56, 1.15, 10, { pos: [tx, annexH + 1.32, oz], color: 0xcfe0e5, bucket: 'metal' });
    b.addCone(0.58, 0.26, 10, { pos: [tx, annexH + 2.02, oz], color: 0xb0c6cd, bucket: 'metal' });
    b.addCyl(0.055, 0.055, 1.2, 6, { pos: [tx + 0.62, annexH + 0.9, oz], color: 0x475569, bucket: 'metal' });
  });

  // 5. 後翼天台分體冷氣室外機（含獨立風扇圓環＋百葉）與生態花槽
  [[7.2, -3.2], [8.5, -3.2], [9.8, -3.2], [11.1, -3.2]].forEach(([ax2, az2]) => {
    b.addBox(0.86, 0.12, 0.58, { pos: [ax2, 0.34, az2], color: 0xbec7c4 });
    b.addBox(0.8, 0.62, 0.48, { pos: [ax2, 0.72, az2], color: 0xf1f5f4 });
    b.addCyl(0.22, 0.22, 0.05, 10, { pos: [ax2 - 0.1, 0.72, az2 + 0.24], rot: [Math.PI / 2, 0, 0], color: 0x374151, bucket: 'metal' });
    b.addTorus(0.22, 0.02, 5, 10, { pos: [ax2 - 0.1, 0.72, az2 + 0.26], color: 0x94a3b8, bucket: 'metal' });
    b.addBox(0.18, 0.42, 0.05, { pos: [ax2 + 0.24, 0.72, az2 + 0.24], color: 0xcbd5e1, bucket: 'metal' });
  });
  [{ x: 9.2, z: -6.2, w: 4.8, d: 1.45 }].forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.36, d, { pos: [x, 0.46, z], color: 0xa97851 });
    b.addBox(w - 0.24, 0.32, d - 0.24, { pos: [x, 0.5, z], color: 0x6b503b });
    for (let ox = -w * 0.36; ox <= w * 0.36; ox += 0.78) {
      b.addDodeca(0.32, 0, { pos: [x + ox, 0.84, z + ((ox * 11) % 0.16)], color: 0x56a664, jitter: 0.04, seed: ox + 3 });
      b.addIco(0.2, 0, { pos: [x + ox + 0.14, 0.98, z - 0.08], color: 0x7bc777, jitter: 0.03, seed: ox + 9 });
    }
  });

  group.add(b.build({ name: 'RooftopDetails' }));
  return group;
}

/* ============================================================================
   2. 室內微縮家具極致拆散工廠（娃娃屋等級內裝，按樓層懶加載並快取）
   ============================================================================ */

function addStudentDeskAndChair(b, x, z, {
  deskTopColor = 0x9ed462,
  chairColor = 0x7cb844,
  rotY = 0,
} = {}) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);

  // 桌面 + 桌下書籃 + 4 支獨立金屬桌腳 + 橫撐（8 零件）
  b.addBox(0.68, 0.055, 0.44, { pos: [x, 0.76, z], rot: [0, rotY, 0], color: deskTopColor });
  b.addBox(0.56, 0.085, 0.32, { pos: [x, 0.68, z], rot: [0, rotY, 0], color: 0x7f8c96, bucket: 'metal' });
  [[-0.28, -0.16], [0.28, -0.16], [-0.28, 0.16], [0.28, 0.16]].forEach(([lx, lz]) => {
    const px = x + lx * cos - lz * sin;
    const pz = z + lx * sin + lz * cos;
    b.addBox(0.038, 0.36, 0.038, { pos: [px, 0.56, pz], color: 0x64748b, bucket: 'metal' });
  });

  // 學生椅：椅墊 + 彎曲椅背 + 4 支椅腳（6 零件）
  const cx = x - 0.3 * sin;
  const cz = z + 0.3 * cos;
  b.addBox(0.32, 0.045, 0.3, { pos: [cx, 0.58, cz], rot: [0, rotY, 0], color: chairColor });
  const bx = x - 0.43 * sin;
  const bz = z + 0.43 * cos;
  b.addBox(0.32, 0.24, 0.045, { pos: [bx, 0.72, bz], rot: [0, rotY, 0], color: chairColor });
  [[-0.12, -0.1], [0.12, -0.1], [-0.12, 0.1], [0.12, 0.1]].forEach(([lx, lz]) => {
    const px = cx + lx * cos - lz * sin;
    const pz = cz + lx * sin + lz * cos;
    b.addBox(0.03, 0.2, 0.03, { pos: [px, 0.48, pz], color: 0x64748b, bucket: 'metal' });
  });
}

function addBookshelfWithBooks(b, x, z, rotY = 0, { withTreeEnd = false } = {}) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const toW = (lx, lz) => [x + lx * cos - lz * sin, z + lx * sin + lz * cos];

  [-0.74, 0.74].forEach((ox) => {
    const [px, pz] = toW(ox, 0);
    b.addBox(0.07, 1.12, 0.36, { pos: [px, 0.94, pz], rot: [0, rotY, 0], color: 0x7c502e });
  });
  const [bx, bz] = toW(0, -0.15);
  b.addBox(1.52, 1.12, 0.05, { pos: [bx, 0.94, bz], rot: [0, rotY, 0], color: 0x633e22 });
  [0.42, 0.76, 1.1, 1.44].forEach((sy) => {
    b.addBox(1.54, 0.05, 0.36, { pos: [x, sy, z], rot: [0, rotY, 0], color: 0x8f5f39 });
  });

  if (withTreeEnd) {
    const [tx, tz] = toW(0.8, 0.02);
    b.addBox(0.06, 0.45, 0.16, { pos: [tx, 0.65, tz], rot: [0, rotY, 0], color: 0x8b5a2b });
    b.addIco(0.28, 0, { pos: [tx, 1.12, tz], color: 0x66bb6a });
    b.addIco(0.2, 0, { pos: [tx, 1.32, tz], color: 0x8bc34a });
  }

  const bookPalette = [0xe76f51, 0x2a9d8f, 0xe9c46a, 0x457b9d, 0xf4a261, 0x8367c7, 0x52b788];
  [0.58, 0.92, 1.26].forEach((rowY, rIdx) => {
    for (let i = 0; i < 7; i++) {
      const lx = -0.58 + i * 0.19;
      const bw = 0.09 + ((i + rIdx) % 2) * 0.04;
      const bh = 0.2 + ((i * 2 + rIdx) % 3) * 0.045;
      const [px, pz] = toW(lx, 0.03);
      b.addBox(bw, bh, 0.22, {
        pos: [px, rowY - (0.28 - bh) / 2, pz],
        rot: [0, rotY, i === 6 ? 0.22 : (i === 0 ? -0.06 : 0)],
        color: bookPalette[(i * 2 + rIdx * 3) % bookPalette.length],
      });
    }
  });
}

function addDesktopPC(b, x, y, z, rotY = 0, { dual = false, tower = false } = {}) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const toW = (lx, lz) => [x + lx * cos - lz * sin, z + lx * sin + lz * cos];

  const offsets = dual ? [-0.21, 0.21] : [0];
  offsets.forEach((ox) => {
    const [mx, mz] = toW(ox, -0.03);
    b.addBox(0.18, 0.025, 0.14, { pos: [mx, y + 0.015, mz], rot: [0, rotY, 0], color: 0x334155, bucket: 'metal' });
    b.addBox(0.04, 0.13, 0.04, { pos: [mx, y + 0.09, mz], rot: [0, rotY, 0], color: 0x475569, bucket: 'metal' });
    b.addBox(0.38, 0.24, 0.04, { pos: [mx, y + 0.22, mz], rot: [0, rotY, 0], color: 0x1e293b });
    b.addBox(0.33, 0.19, 0.05, { pos: [mx, y + 0.22, mz], rot: [0, rotY, 0], color: 0x38bdf8, bucket: 'glow' });
  });
  const [kx, kz] = toW(0, 0.14);
  b.addBox(0.32, 0.025, 0.11, { pos: [kx, y + 0.018, kz], rot: [0, rotY, 0], color: 0x475569 });
  const [msx, msz] = toW(0.22, 0.14);
  b.addBox(0.06, 0.025, 0.08, { pos: [msx, y + 0.018, msz], rot: [0, rotY, 0], color: 0x94a3b8 });
  if (tower) {
    const [tx, tz] = toW(0.42, -0.04);
    b.addBox(0.16, 0.34, 0.32, { pos: [tx, y + 0.17, tz], rot: [0, rotY, 0], color: 0x1e293b });
    b.addBox(0.12, 0.03, 0.04, { pos: [tx, y + 0.26, tz + 0.15 * cos], rot: [0, rotY, 0], color: 0x10b981, bucket: 'glow' });
  }
}

function add3DPrinter(b, x, y, z, spoolColor = 0xf97316) {
  b.addBox(0.48, 0.09, 0.44, { pos: [x, y + 0.045, z], color: 0x1e293b });
  [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]].forEach(([ox, oz]) => {
    b.addBox(0.05, 0.46, 0.05, { pos: [x + ox, y + 0.3, z + oz], color: 0x1e293b, bucket: 'metal' });
  });
  b.addBox(0.48, 0.05, 0.44, { pos: [x, y + 0.54, z], color: 0x1e293b });
  b.addBox(0.34, 0.04, 0.3, { pos: [x, y + 0.12, z], color: 0x94a3b8, bucket: 'metal' });
  b.addBox(0.11, 0.11, 0.11, { pos: [x, y + 0.33, z], color: 0x0ea5e9 });
  b.addBox(0.09, 0.09, 0.09, { pos: [x, y + 0.19, z], color: 0x34d399, bucket: 'glow' });
  // 頂部彩色線材捲盤（Filament Spool）
  b.addTorus(0.1, 0.035, 6, 12, { pos: [x + 0.1, y + 0.66, z - 0.12], rot: [0, Math.PI / 2, 0], color: spoolColor });
}

function createCoveredPlaygroundTrackMesh(w, d) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.5, d - 0.5),
    new THREE.MeshStandardMaterial({ map: assetsPool.getCoveredTrackTexture(), roughness: 0.78 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.44;
  mesh.receiveShadow = true;
  return mesh;
}

function createHallBadmintonFloorMesh(w, d) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.5, d - 0.5),
    new THREE.MeshStandardMaterial({ map: assetsPool.getHallBadmintonTexture(), roughness: 0.52 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.44;
  mesh.receiveShadow = true;
  return mesh;
}

export function createRoomInteriorFurniture(room) {
  const b = new PartBuilder();
  const { w, d } = room.bounds;

  // --- 1. G/F 特大有蓋操場（四線紅磚跑道 + LED 顯示台 + 長椅）---
  if (room.id === 'gf-covered-playground') {
    const group = new THREE.Group();
    group.name = `Interior_${room.id}`;
    group.add(createCoveredPlaygroundTrackMesh(w, d));

    b.addBox(2.8, 0.26, 1.05, { pos: [0, 0.55, -d / 2 + 0.9], color: 0xbac4cc });
    b.addBox(1.85, 1.05, 0.1, { pos: [0, 1.28, -d / 2 + 0.55], color: 0x1e293b });
    b.addBox(1.68, 0.88, 0.12, { pos: [0, 1.28, -d / 2 + 0.57], color: 0x7dd3fc, bucket: 'glow' });
    [-3.6, 3.6].forEach((bx) => {
      b.addBox(2.4, 0.08, 0.42, { pos: [bx, 0.68, -d / 2 + 0.85], color: 0xf1f5f9 });
      b.addBox(0.08, 0.24, 0.36, { pos: [bx - 0.9, 0.54, -d / 2 + 0.85], color: 0x334155, bucket: 'metal' });
      b.addBox(0.08, 0.24, 0.36, { pos: [bx + 0.9, 0.54, -d / 2 + 0.85], color: 0x334155, bucket: 'metal' });
    });
    [-4.2, 0, 4.2].forEach((px) => {
      b.addBox(0.38, 1.8, 0.38, { pos: [px, 1.32, 0.4], color: 0x1d4ed8 });
    });
    group.add(b.build({ name: 'CoveredPlaygroundProps' }));
    return group;
  }

  // --- 2. G/F 正門及詢問處 ---
  if (room.id === 'gf-main-entrance') {
    const wx = -1.7;
    const wz = -d / 2 + 0.72;
    b.addBox(4.2, 1.55, 0.42, { pos: [wx, 1.18, wz], color: 0xe6dfd3 });
    b.addBox(0.68, 0.68, 0.46, { pos: [wx, 0.76, wz + 0.1], color: 0xf3eee6 });
    b.addCyl(0.14, 0.2, 0.65, 8, { pos: [wx, 1.42, wz + 0.12], color: 0x8b5a2b });
    b.addIco(0.14, 1, { pos: [wx, 1.82, wz + 0.12], color: 0xf2cfb3 });
    [-1.2, 1.2].forEach((ox) => {
      b.addBox(1.1, 1.35, 0.46, { pos: [wx + ox, 1.12, wz + 0.08], color: 0xcce6f4, bucket: 'glass' });
      [-0.3, 0, 0.3].forEach((tx) => {
        b.addCyl(0.08, 0.05, 0.26, 7, { pos: [wx + ox + tx, 1.28, wz + 0.08], color: 0xf4c430, bucket: 'metal' });
        b.addCyl(0.07, 0.04, 0.22, 7, { pos: [wx + ox + tx, 0.88, wz + 0.08], color: 0xeab308, bucket: 'metal' });
      });
    });
    b.addCyl(0.34, 0.34, 0.92, 10, { pos: [wx - 1.25, 0.88, wz + 0.85], color: 0x7ab8e8 });
    b.addCyl(0.32, 0.32, 0.88, 10, { pos: [wx + 1.25, 0.86, wz + 0.85], color: 0x8ad6c2 });

    const rx = 2.05;
    const rz = -0.6;
    b.addBox(2.8, 0.78, 0.68, { pos: [rx, 0.8, rz], color: 0xbac3cc });
    b.addBox(2.9, 0.08, 0.78, { pos: [rx, 1.2, rz], color: 0xe6d9b8 });
    b.addBox(3.0, 1.28, 0.14, { pos: [rx, 1.06, rz - 1.35], color: 0x3b82c4 });
    b.addBox(2.7, 0.96, 0.18, { pos: [rx, 1.08, rz - 1.33], color: 0xf4c430 });
    addDesktopPC(b, rx - 0.45, 1.24, rz, 0);
    b.addBox(0.38, 0.34, 0.38, { pos: [rx + 1.5, 0.6, rz + 0.8], color: 0x4ca64c });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 3. G/F 家長資源室 ---
  if (room.id === 'gf-parent-resource') {
    b.addBox(2.3, 0.92, 0.08, { pos: [-0.4, 1.18, -d / 2 + 0.42], color: 0x1e5638 });
    b.addBox(1.8, 0.14, 0.14, { pos: [-0.4, 1.72, -d / 2 + 0.48], color: 0xf1f5f9 });
    b.addBox(0.82, 1.45, 0.1, { pos: [1.3, 1.12, -d / 2 + 0.44], color: 0x7cd6c4 });
    b.addBox(0.46, 1.45, 2.2, { pos: [w / 2 - 0.55, 1.12, 0.4], color: 0x9c6d44 });
    [0x2563eb, 0x16a34a, 0xeab308, 0xef4444].forEach((c, i) => {
      b.addBox(0.4, 0.28, 0.46, { pos: [w / 2 - 0.58, 0.68 + (i % 2) * 0.42, -0.35 + i * 0.5], color: c });
    });
    b.addBox(1.7, 0.08, 1.05, { pos: [-0.4, 0.82, 0.65], color: 0xd4a36a });
    [[-0.72, 0.22], [0.72, 0.22], [-0.72, 1.08], [0.72, 1.08]].forEach(([px, pz]) => {
      b.addBox(0.06, 0.4, 0.06, { pos: [-0.4 + px, 0.6, pz], color: 0x64748b, bucket: 'metal' });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 4. G/F 祈禱室（位於特大有蓋操場右上角、正門與有蓋操場之間；白磚十字架祭台 + 粉彩小圓凳 + 彩虹抱枕座）---
  if (room.id === 'gf-prayer-room') {
    b.addBox(2.2, 1.65, 0.14, { pos: [-0.2, 1.24, -d / 2 + 0.42], color: 0xf4f2ec });
    b.addBox(2.25, 0.22, 1.0, { pos: [-0.2, 0.52, -d / 2 + 0.92], color: 0xb08256 });
    b.addBox(1.1, 0.44, 0.52, { pos: [-0.2, 0.84, -d / 2 + 0.82], color: 0x5c3a21 });
    b.addCyl(0.14, 0.11, 0.26, 8, { pos: [-0.2, 0.78, -d / 2 + 1.24], color: 0xf472b6 });
    b.addBox(0.09, 0.78, 0.07, { pos: [-0.2, 1.48, -d / 2 + 0.52], color: 0x8f562a });
    b.addBox(0.46, 0.09, 0.07, { pos: [-0.2, 1.62, -d / 2 + 0.52], color: 0x8f562a });

    const stoolColors = [0x8bc34a, 0x9ccc65, 0xf48fb1, 0x81d4fa];
    for (let i = 0; i < 4; i++) {
      const sz = -0.8 + i * 0.55;
      b.addCyl(0.15, 0.15, 0.24, 8, { pos: [-1.05, 0.54, sz], color: stoolColors[i % 4] });
      b.addCyl(0.15, 0.15, 0.24, { pos: [0.65, 0.54, sz], color: stoolColors[(i + 2) % 4] });
    }
    b.addBox(2.1, 0.34, 0.78, { pos: [-0.1, 0.58, d / 2 - 0.78], color: 0x1e293b });
    [-0.65, -0.05, 0.55].forEach((px, i) => {
      b.addBox(0.32, 0.26, 0.26, { pos: [px, 0.85, d / 2 - 0.62], rot: [-0.22, 0, 0], color: [0xf472b6, 0xfacc15, 0x60a5fa][i] });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 5. 1/F 大禮堂（羽毛球地板 + 西側舞台 + 多條波浪折皺紅藍布幕 + 燈光桁架與射燈 + 演講台連咪 + 紅布鋼琴）---
  if (room.id === '1f-hall') {
    const group = new THREE.Group();
    group.name = `Interior_${room.id}`;
    group.add(createHallBadmintonFloorMesh(w, d));

    const sx = -w / 2 + 1.85;
    b.addBox(3.1, 0.56, d - 1.1, { pos: [sx, 0.72, 0], color: 0xa6774c });
    for (let step = 0; step < 3; step++) {
      b.addBox(0.38, 0.14 + step * 0.12, 4.2, {
        pos: [sx + 1.82 + (2 - step) * 0.38, 0.5 + step * 0.06, 0],
        color: 0x262d36,
        bucket: 'metal',
      });
    }
    const curtainX = sx + 1.15;
    b.addBox(0.36, 2.05, 0.85, { pos: [curtainX, 1.98, -d / 2 + 0.95], color: 0x5c3621 });
    b.addBox(0.36, 2.05, 0.85, { pos: [curtainX, 1.98, d / 2 - 0.95], color: 0x5c3621 });

    // 波浪起伏多條低多邊形酒紅絲絨幕布
    [-1, 1].forEach((side) => {
      for (let p = 0; p < 4; p++) {
        const pz = side * (d / 2 - 1.5 - p * 0.22);
        b.addCyl(0.11, 0.13, 1.95, 6, {
          pos: [curtainX + 0.06 + (p % 2) * 0.06, 1.92, pz],
          color: p % 2 === 0 ? 0x8f1d2c : 0x761522,
        });
      }
    });
    b.addBox(0.36, 0.34, d - 1.3, { pos: [curtainX + 0.06, 2.86, 0], color: 0x7a1624 });

    // 寶藍絲絨內幕＋巨型深灰 LED 大螢幕
    b.addBox(0.24, 1.75, 0.85, { pos: [sx - 0.4, 1.84, -2.0], color: 0x24558f });
    b.addBox(0.24, 1.75, 0.85, { pos: [sx - 0.4, 1.84, 2.0], color: 0x24558f });
    b.addBox(0.18, 1.65, 3.1, { pos: [sx - 0.55, 1.82, 0], color: 0x1e252e });

    // 舞台頂部金屬燈光桁架（Truss）連 4 盞舞台射燈
    b.addBox(0.14, 0.14, d - 1.6, { pos: [sx + 1.65, 2.82, 0], color: 0x94a3b8, bucket: 'metal' });
    [-2.4, -0.8, 0.8, 2.4].forEach((lz) => {
      b.addCyl(0.08, 0.11, 0.22, 7, { pos: [sx + 1.65, 2.66, lz], rot: [0, 0, -0.5], color: 0x1e293b, bucket: 'metal' });
      b.addIco(0.07, 0, { pos: [sx + 1.54, 2.6, lz], color: 0xfef08a, bucket: 'glow' });
    });

    // 舞台演講台＋咪高峰
    b.addBox(0.46, 0.72, 0.56, { pos: [sx + 0.72, 1.36, -0.9], color: 0x7a4e2d });
    b.addCyl(0.015, 0.015, 0.22, 5, { pos: [sx + 0.84, 1.82, -0.9], rot: [0, 0, 0.3], color: 0x334155, bucket: 'metal' });
    b.addIco(0.04, 0, { pos: [sx + 0.8, 1.93, -0.9], color: 0x111827 });

    // 右側台前紅布鋼琴
    b.addBox(0.75, 0.82, 1.25, { pos: [sx + 1.95, 0.85, d / 2 - 1.35], color: 0x9e1c28 });

    group.add(b.build({ name: 'AssemblyHallStage' }));
    return group;
  }

  // --- 6. 1/F 106 社工室 ---
  if (room.id === '1f-106-social-worker') {
    b.addBox(1.55, 0.32, 0.72, { pos: [0.35, 0.58, -0.8], color: 0xe68a2e });
    b.addBox(1.55, 0.44, 0.2, { pos: [0.35, 0.82, -1.08], color: 0xd4781c });
    b.addBox(0.32, 0.32, 0.14, { pos: [0.65, 0.86, -0.86], rot: [0.2, -0.25, 0.12], color: 0x1e3a8a });
    addBookshelfWithBooks(b, w / 2 - 0.52, 0.2, -Math.PI / 2);
    [-1.25, -0.75].forEach((ox) => {
      b.addBox(0.42, 0.42, 0.42, { pos: [ox, 0.62, -0.95], color: 0x1e293b });
    });
    b.addBox(0.55, 0.38, 0.06, { pos: [-1.0, 1.42, -d / 2 + 0.42], color: 0xf8fafc });
    b.addTorus(0.11, 0.025, 6, 10, { pos: [-1.0, 1.32, -d / 2 + 0.56], rot: [Math.PI / 2, 0, 0], color: 0xdc2626 });
    b.addBox(1.3, 0.08, 0.68, { pos: [-0.2, 0.8, 0.95], color: 0xd9c2a3 });
    addDesktopPC(b, -0.2, 0.85, 0.95, Math.PI);
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 7. 1/F 105 支援組用室 ---
  if (room.id === '1f-105-support') {
    b.addBox(2.9, 0.96, 0.08, { pos: [0.2, 1.25, -d / 2 + 0.42], color: 0x1e2d5c });
    b.addBox(0.07, 0.4, 0.06, { pos: [1.1, 1.92, -d / 2 + 0.44], color: 0x6b3e1e });
    b.addBox(0.24, 0.07, 0.06, { pos: [1.1, 2.0, -d / 2 + 0.44], color: 0x6b3e1e });
    b.addBox(0.14, 1.65, d - 0.8, { pos: [-w / 2 + 0.45, 1.22, 0], color: 0xeae2d0 });
    [-1.1, 1.3].forEach((gx) => {
      b.addBox(1.45, 0.07, 1.05, { pos: [gx, 0.82, 0.35], color: 0xd69e54 });
      [[-0.6, -0.4], [0.6, -0.4], [-0.6, 0.4], [0.6, 0.4]].forEach(([ox, oz]) => {
        b.addBox(0.05, 0.4, 0.05, { pos: [gx + ox, 0.6, 0.35 + oz], color: 0x64748b, bucket: 'metal' });
      });
      [-0.38, 0.38].forEach((cx) => {
        [-0.72, 0.72].forEach((cz) => {
          b.addBox(0.32, 0.28, 0.32, { pos: [gx + cx, 0.56, 0.35 + cz], color: 0xe6a82e });
        });
      });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 8. 1/F 107 英語室 ---
  if (room.id === '1f-107-english') {
    const groups = [
      { x: -0.95, z: -0.75, c: 0xf48c42 },
      { x: 0.95, z: -0.75, c: 0x8ac926 },
      { x: -0.95, z: 1.05, c: 0xffca3a },
      { x: 0.95, z: 1.05, c: 0x8ecae6 },
    ];
    groups.forEach(({ x, z, c }) => {
      b.addCyl(0.64, 0.64, 0.07, 6, { pos: [x, 0.8, z], color: c });
      b.addCyl(0.08, 0.11, 0.38, 6, { pos: [x, 0.58, z], color: 0x94a3b8, bucket: 'metal' });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.45;
        b.addBox(0.28, 0.3, 0.28, { pos: [x + Math.cos(a) * 0.78, 0.56, z + Math.sin(a) * 0.78], color: 0x2563eb });
      }
    });
    b.addBox(w - 0.7, 1.32, 0.42, { pos: [0, 1.05, -d / 2 + 0.46], color: 0xdcc7a8 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 9. 2/F 202 視藝室（蒙德里安紅黃藍白黑主題）---
  if (room.id === '2f-202-visual-arts') {
    const mondrianColors = [0xd62828, 0x1d4ed8, 0xfacc15, 0xf8fafc, 0x111827, 0x1d4ed8, 0xd62828, 0xf8fafc];
    b.addBox(w - 0.7, 1.28, 0.48, { pos: [0, 1.04, -d / 2 + 0.5], color: 0x111827 });
    for (let i = 0; i < 6; i++) {
      const mx = -w / 2 + 0.7 + i * ((w - 1.4) / 5);
      b.addBox(0.55, 0.48, 0.52, { pos: [mx, 0.74, -d / 2 + 0.52], color: mondrianColors[i % mondrianColors.length] });
      b.addBox(0.55, 0.48, 0.52, { pos: [mx, 1.28, -d / 2 + 0.52], color: mondrianColors[(i + 3) % mondrianColors.length] });
    }
    b.addBox(0.42, 0.5, 0.42, { pos: [w / 2 - 0.55, 0.65, 1.8], color: 0xd62828 });
    b.addBox(0.42, 0.5, 0.42, { pos: [w / 2 - 0.55, 1.16, 1.8], color: 0x1d4ed8 });
    b.addBox(0.42, 0.35, 0.42, { pos: [w / 2 - 0.55, 1.58, 1.8], color: 0xfacc15 });

    [
      { x: -0.95, z: -0.5, top: 0xf8fafc, trim: 0xfacc15 },
      { x: 0.95, z: -0.5, top: 0xf8fafc, trim: 0x1d4ed8 },
      { x: 0.0, z: 1.45, top: 0xf8fafc, trim: 0xd62828 },
    ].forEach(({ x, z, top, trim }) => {
      b.addBox(1.5, 0.08, 1.2, { pos: [x, 0.82, z], color: 0x111827 });
      b.addBox(1.38, 0.09, 0.82, { pos: [x, 0.83, z + 0.14], color: top });
      b.addBox(1.38, 0.09, 0.28, { pos: [x, 0.83, z - 0.4], color: trim });
      [[-0.68, -0.52], [0.68, -0.52], [-0.68, 0.52], [0.68, 0.52]].forEach(([ox, oz]) => {
        b.addBox(0.06, 0.4, 0.06, { pos: [x + ox, 0.6, z + oz], color: 0x111827, bucket: 'metal' });
      });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 10. 3/F 306 音樂室 ---
  if (room.id === '3f-306-music') {
    b.addBox(w - 0.8, 1.35, 0.1, { pos: [0, 1.08, -d / 2 + 0.4], color: 0x60a5fa });
    b.addBox(w - 1.2, 0.14, 0.14, { pos: [0, 1.48, -d / 2 + 0.42], color: 0xfacc15 });
    b.addBox(w - 1.2, 0.14, 0.14, { pos: [0, 1.32, -d / 2 + 0.42], color: 0xef4444 });
    b.addBox(0.45, 0.62, d - 1.0, { pos: [-w / 2 + 0.48, 0.72, 0.15], color: 0x9b8ec4 });
    b.addCyl(0.32, 0.32, 0.35, 10, { pos: [-1.55, 0.68, -0.9], rot: [Math.PI / 2, 0, 0.3], color: 0x1d4ed8 });
    b.addCyl(0.16, 0.16, 0.18, 8, { pos: [-1.35, 0.96, -0.92], color: 0x2563eb });
    b.addCyl(0.22, 0.22, 0.03, 10, { pos: [-1.85, 1.15, -0.82], color: 0xf4c430, bucket: 'metal' });
    b.addCyl(0.025, 0.025, 0.72, 6, { pos: [-1.85, 0.78, -0.82], color: 0x94a3b8, bucket: 'metal' });

    const rowColors = [0xfacc15, 0xdc2626, 0x2563eb, 0x22c55e];
    rowColors.forEach((col, rIdx) => {
      const rz = 1.15 - rIdx * 0.64;
      for (let c = 0; c < 5; c++) {
        const cx = -1.1 + c * 0.68;
        b.addBox(0.34, 0.05, 0.32, { pos: [cx, 0.58, rz], color: col });
        b.addBox(0.34, 0.28, 0.05, { pos: [cx, 0.74, rz - 0.14], color: col });
      }
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 11. 3/F 301–302 圖書館（小樹書架 + 花朵桌連復古小檯燈 + 造型豆袋梳化 + 借還櫃檯）---
  if (room.id === '3f-301-library') {
    [-3.1, -1.35, 0.4].forEach((bx) => {
      addBookshelfWithBooks(b, bx, -d / 2 + 0.65, 0, { withTreeEnd: true });
      addBookshelfWithBooks(b, bx, -d / 2 + 1.85, 0, { withTreeEnd: true });
    });
    // 圖書借還櫃檯＋紫色靠窗檢索電腦櫃
    b.addBox(2.6, 0.68, 0.55, { pos: [2.8, 0.74, -d / 2 + 0.58], color: 0x6d4cb5 });
    addDesktopPC(b, 2.8, 1.1, -d / 2 + 0.58, 0);

    // 4 組花朵閱讀桌（附復古暖光小檯燈）
    [
      { x: -2.2, z: 0.9, c: 0xf4d35e, chair: 0x2563eb },
      { x: -0.1, z: 1.55, c: 0xf4978e, chair: 0xf4c430 },
      { x: 1.85, z: 0.85, c: 0x90be6d, chair: 0x2563eb },
      { x: 2.95, z: 1.8, c: 0xf6e3ba, chair: 0xf4c430 },
    ].forEach(({ x, z, c, chair }) => {
      b.addCyl(0.55, 0.55, 0.06, 8, { pos: [x, 0.78, z], color: c });
      for (let p = 0; p < 4; p++) {
        const a = (p * Math.PI) / 2 + 0.4;
        b.addCyl(0.34, 0.34, 0.06, 8, { pos: [x + Math.cos(a) * 0.42, 0.78, z + Math.sin(a) * 0.42], color: c });
        b.addBox(0.28, 0.28, 0.28, { pos: [x + Math.cos(a) * 0.92, 0.56, z + Math.sin(a) * 0.92], color: chair });
      }
      b.addCyl(0.09, 0.13, 0.36, 8, { pos: [x, 0.56, z], color: 0xe2e8f0, bucket: 'metal' });
      // 復古迷你閱讀檯燈
      b.addCyl(0.03, 0.07, 0.24, 6, { pos: [x, 0.92, z], color: 0xd4a34f, bucket: 'metal' });
      b.addCone(0.14, 0.14, 8, { pos: [x, 1.08, z], color: 0xfef08a, bucket: 'glow' });
    });

    // 閱讀角造型豆袋梳化（Beanbags）
    [[-3.6, 2.1, 0xf97316], [-3.0, 2.4, 0x38bdf8]].forEach(([bx, bz, col]) => {
      b.addDodeca(0.32, 0, { pos: [bx, 0.58, bz], scale: [1.15, 0.72, 1.1], color: col, jitter: 0.03, seed: bx });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 12. 3/F 307 華彩軒 ---
  if (room.id === '3f-307-chinese-culture') {
    b.addBox(w - 0.65, 1.45, 0.12, { pos: [0, 1.12, -d / 2 + 0.42], color: 0xf0eadc });
    b.addTorus(0.68, 0.07, 6, 16, { pos: [0, 1.15, -d / 2 + 0.5], color: 0x3f4a4c });
    [-1.15, 1.15].forEach((rx) => {
      b.addBox(0.95, 0.18, 0.24, { pos: [rx, 1.65, -d / 2 + 0.52], rot: [0.3, 0, 0], color: 0x3b3532 });
    });
    [-0.95, 0.95].forEach((tx) => {
      [-1.05, 0.25, 1.55].forEach((tz) => {
        b.addBox(1.38, 0.07, 0.64, { pos: [tx, 0.8, tz], color: 0x5c3a21 });
        [[-0.58, -0.24], [0.58, -0.24], [-0.58, 0.24], [0.58, 0.24]].forEach(([ox, oz]) => {
          b.addBox(0.06, 0.4, 0.06, { pos: [tx + ox, 0.58, tz + oz], color: 0x452915 });
        });
        b.addBox(0.75, 0.02, 0.44, { pos: [tx - 0.12, 0.84, tz], color: 0xfbf7ec });
        b.addBox(0.22, 0.34, 0.05, { pos: [tx + 0.44, 1.0, tz - 0.12], color: 0x452915 });
      });
    });
    [-0.9, 0.9].forEach((lx) => {
      b.addCyl(0.14, 0.14, 0.32, 6, { pos: [lx, 1.78, 0], color: 0xfef08a, bucket: 'glow' });
      b.addCyl(0.18, 0.18, 0.06, 6, { pos: [lx, 1.96, 0], color: 0x5c2d16 });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 13. 4/F 406 多用途活動室（鏡牆 + 雙層舞蹈把桿 + 粉藍白入牆展示櫃）---
  if (room.id === '4f-406-multipurpose') {
    b.addBox(w - 0.9, 1.48, 0.08, { pos: [0, 1.16, -d / 2 + 0.42], color: 0xbce6f7, bucket: 'glass' });
    b.addBox(w - 0.84, 0.07, 0.1, { pos: [0, 1.9, -d / 2 + 0.43], color: 0xf8fafc });
    [0.86, 1.12].forEach((by) => {
      b.addBox(w - 1.1, 0.045, 0.045, { pos: [0, by, -d / 2 + 0.72], color: 0xdbe5eb, bucket: 'metal' });
    });
    for (let px = -w / 2 + 0.85; px <= w / 2 - 0.8; px += 1.15) {
      b.addCyl(0.03, 0.03, 0.82, 6, { pos: [px, 0.8, -d / 2 + 0.72], color: 0x94a3b8, bucket: 'metal' });
    }
    b.addBox(0.55, 1.55, d - 0.95, { pos: [w / 2 - 0.55, 1.18, 0.05], color: 0xf8fafc });
    b.addBox(0.58, 0.62, d - 1.35, { pos: [w / 2 - 0.57, 0.76, 0.05], color: 0x8bcbe8 });
    b.addBox(0.58, 0.52, 1.25, { pos: [w / 2 - 0.57, 1.44, -0.55], color: 0x8bcbe8 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 14. 4/F 404–405 STEAM ROOM（4 部 3D 打印機連彩色料卷 + 雙螢幕主機站 + 微縮機械人展櫃 + 飛環）---
  if (room.id === '4f-404-steam-room') {
    b.addBox(w - 1.2, 0.42, 0.68, { pos: [-0.2, 0.62, d / 2 - 0.64], color: 0x334155 });
    b.addBox(w - 1.14, 0.06, 0.74, { pos: [-0.2, 0.85, d / 2 - 0.64], color: 0xe2e8f0 });
    const spoolCols = [0xf97316, 0x38bdf8, 0x22c55e, 0xeab308];
    [-3.6, -2.55, -1.5, -0.45].forEach((px, idx) => add3DPrinter(b, px, 0.88, d / 2 - 0.64, spoolCols[idx]));
    [0.95, 2.25, 3.55].forEach((px) => addDesktopPC(b, px, 0.88, d / 2 - 0.64, Math.PI, { dual: true, tower: true }));

    // 粉藍白創客儲物展示櫃＋小機械人模型
    b.addBox(w - 1.6, 1.45, 0.48, { pos: [0, 1.14, -d / 2 + 0.5], color: 0xf8fafc });
    b.addBox(w - 2.0, 0.56, 0.52, { pos: [0, 0.72, -d / 2 + 0.52], color: 0x8bcbe8 });
    [-2.0, 0, 2.0].forEach((rx) => {
      b.addBox(0.18, 0.22, 0.14, { pos: [rx, 1.22, -d / 2 + 0.58], color: 0x38bdf8 });
      b.addBox(0.14, 0.12, 0.12, { pos: [rx, 1.4, -d / 2 + 0.58], color: 0xf8fafc });
      b.addBox(0.1, 0.04, 0.04, { pos: [rx, 1.4, -d / 2 + 0.65], color: 0x22c55e, bucket: 'glow' });
    });

    [-3.15, -1.05, 1.05, 3.15].forEach((tx) => {
      b.addBox(1.5, 0.065, 0.92, { pos: [tx, 0.82, -0.1], color: 0xf8fafc });
      b.addBox(1.55, 0.04, 0.96, { pos: [tx, 0.8, -0.1], color: 0x2563eb });
      [[-0.66, -0.38], [0.66, -0.38], [-0.66, 0.38], [0.66, 0.38]].forEach(([ox, oz]) => {
        b.addBox(0.055, 0.4, 0.055, { pos: [tx + ox, 0.6, -0.1 + oz], color: 0x334155, bucket: 'metal' });
      });
      [-0.38, 0.38].forEach((cx) => {
        [-0.64, 0.64].forEach((cz) => {
          b.addBox(0.3, 0.05, 0.28, { pos: [tx + cx, 0.6, -0.1 + cz], color: 0x4ca64c });
          b.addBox(0.3, 0.25, 0.05, { pos: [tx + cx, 0.74, -0.1 + cz + (cz > 0 ? 0.12 : -0.12)], color: 0x3d8f3d });
        });
      });
    });
    b.addTorus(0.5, 0.04, 6, 16, { pos: [-1.1, 1.72, 0.0], rot: [0, 0.35, 0], color: 0x38bdf8, bucket: 'glow' });
    b.addTorus(0.42, 0.038, 6, 16, { pos: [1.5, 1.68, -0.2], rot: [0, -0.3, 0], color: 0x2dd4bf, bucket: 'glow' });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 15. 4/F 403 視藝展覽 ---
  if (room.id === '4f-403-art-gallery') {
    b.addBox(2.15, 0.08, 1.05, { pos: [-0.25, 0.82, 0.1], color: 0x4f9a45 });
    [[-0.95, -0.4], [0.95, -0.4], [-0.95, 0.4], [0.95, 0.4]].forEach(([ox, oz]) => {
      b.addBox(0.05, 0.4, 0.05, { pos: [-0.25 + ox, 0.6, 0.1 + oz], color: 0x64748b, bucket: 'metal' });
    });
    [
      { x: -0.9, c: 0xf4c430, r: 0x3b82f6 },
      { x: -0.38, c: 0xf4978e, r: 0x10b981 },
      { x: 0.12, c: 0xa7f3d0, r: 0x6366f1 },
      { x: 0.6, c: 0xfde68a, r: 0xef4444 },
    ].forEach(({ x, c, r }) => {
      b.addBox(0.36, 0.42, 0.34, { pos: [x, 1.06, 0.1], color: c });
      b.addCone(0.28, 0.24, 4, { pos: [x, 1.38, 0.1], rot: [0, Math.PI / 4, 0], color: r });
    });
    b.addBox(1.15, 0.44, 1.25, { pos: [1.55, 0.64, 0.45], color: 0x9e1c28 });
    b.addBox(1.05, 0.04, 1.15, { pos: [1.55, 0.88, 0.45], color: 0xd9a066 });
    b.addBox(1.25, 1.4, 0.16, { pos: [-1.45, 1.14, -1.2], color: 0x7dd3fc, bucket: 'glass' });
    b.addBox(0.55, 0.72, 1.5, { pos: [-1.95, 0.78, 0.65], color: 0xf5f0e6 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 16. 4/F 402 正向室 ---
  if (room.id === '4f-402-positive-ed') {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        b.addBox(0.68, 0.05, 0.68, {
          pos: [-1.35 + c * 0.68, 0.45, -1.8 + r * 0.68],
          color: (r + c) % 2 === 0 ? 0xfacc15 : 0x60a5fa,
        });
      }
    }
    [[-0.85, -1.2], [0.25, -1.15], [-0.35, -0.35]].forEach(([tx, tz]) => {
      b.addBox(0.68, 0.045, 0.42, { pos: [tx, 0.68, tz], color: 0xd4a36a });
      b.addBox(0.62, 0.22, 0.04, { pos: [tx, 0.56, tz - 0.18], color: 0xcbd5e1, bucket: 'metal' });
      b.addBox(0.62, 0.22, 0.04, { pos: [tx, 0.56, tz + 0.18], color: 0xcbd5e1, bucket: 'metal' });
      b.addIco(0.16, 1, { pos: [tx - 0.1, 0.82, tz], scale: [1.1, 0.65, 1.0], color: 0xfbbf24 });
      b.addIco(0.14, 1, { pos: [tx + 0.14, 0.8, tz + 0.04], scale: [1.1, 0.65, 1.0], color: 0xf59e0b });
    });
    [-0.9, 0.85].forEach((dx) => {
      b.addBox(1.45, 0.06, 0.95, { pos: [dx, 0.8, 1.65], color: 0x26356b });
      [[-0.6, -0.38], [0.6, -0.38], [-0.6, 0.38], [0.6, 0.38]].forEach(([ox, oz]) => {
        b.addBox(0.05, 0.38, 0.05, { pos: [dx + ox, 0.59, 1.65 + oz], color: 0x64748b, bucket: 'metal' });
      });
    });
    b.addBox(w - 0.8, 0.62, 0.42, { pos: [0, 0.72, -d / 2 + 0.48], color: 0x5c85b5 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 17. 4/F 401 中西樂室 ---
  if (room.id === '4f-401-orchestra') {
    b.addBox(0.1, 1.05, 3.6, { pos: [w / 2 - 0.42, 1.24, -0.4], color: 0xeab308 });
    b.addBox(0.12, 0.86, 3.35, { pos: [w / 2 - 0.44, 1.24, -0.4], color: 0x86c9a3 });
    b.addBox(0.52, 0.82, 1.25, { pos: [-1.45, 0.84, 0.9], color: 0x181c22 });
    b.addBox(0.24, 0.06, 1.15, { pos: [-1.18, 0.86, 0.9], color: 0xf8fafc });
    b.addBox(0.32, 0.32, 0.68, { pos: [-0.82, 0.58, 0.9], color: 0x1e293b });

    [-1.1, 0.15, 1.35].forEach((gx) => {
      b.addBox(0.95, 0.1, 0.32, { pos: [gx, 0.88, -2.05], color: 0x8f562a });
      b.addBox(0.06, 0.44, 0.28, { pos: [gx - 0.34, 0.64, -2.05], color: 0x262d36, bucket: 'metal' });
      b.addBox(0.06, 0.44, 0.28, { pos: [gx + 0.34, 0.64, -2.05], color: 0x262d36, bucket: 'metal' });
      b.addCyl(0.025, 0.035, 0.65, 6, { pos: [gx, 0.74, -1.6], color: 0x1e293b, bucket: 'metal' });
      b.addBox(0.34, 0.24, 0.04, { pos: [gx, 1.08, -1.6], rot: [-0.45, 0, 0], color: 0x1e293b });
    });
    b.addCyl(0.22, 0.22, 0.32, 10, { pos: [1.55, 0.6, -1.2], color: 0x9e1c28 });

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const px = -0.55 + c * 0.62;
        const pz = -0.7 + r * 0.92;
        b.addBox(0.34, 0.05, 0.32, { pos: [px, 0.58, pz], color: 0x7c5bc4 });
        b.addBox(0.34, 0.26, 0.05, { pos: [px, 0.74, pz + 0.14], color: 0x6a49b3 });
        b.addBox(0.3, 0.2, 0.04, { pos: [px, 0.48, pz], color: 0x94a3b8, bucket: 'metal' });
      }
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 18. 4/F 407 教學資源室 ---
  if (room.id === '4f-407-teaching-resource') {
    b.addBox(w - 0.75, 0.78, 0.5, { pos: [0, 0.8, -d / 2 + 0.5], color: 0x3b6cb7 });
    b.addBox(0.1, 1.05, 3.4, { pos: [w / 2 - 0.4, 1.24, 0.2], color: 0x1f2937 });
    b.addBox(1.35, 0.48, 0.65, { pos: [0.55, 0.66, -0.75], color: 0xede6d6 });
    b.addBox(0.65, 0.48, 1.1, { pos: [0.15, 0.66, -0.15], color: 0xede6d6 });
    addDesktopPC(b, 0.6, 0.92, -0.75, Math.PI / 2);
    b.addBox(0.32, 0.3, 0.32, { pos: [0.95, 0.58, -0.15], color: 0x65a30d });
    for (let i = 0; i < 5; i++) {
      const iz = -0.9 + i * 0.75;
      b.addBox(0.34, 0.05, 0.32, { pos: [-1.1, 0.58, iz], color: 0x7c5bc4 });
      b.addBox(0.34, 0.26, 0.05, { pos: [-1.24, 0.74, iz], rot: [0, Math.PI / 2, 0], color: 0x6a49b3 });
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 19. 6/F 601 & 606 桌遊活動室 ---
  if (room.id.includes('boardgame')) {
    const boardColors = [0xf59e0b, 0x10b981, 0x6366f1, 0xec4899];
    const positions = w > 5.0
      ? [[-1.3, -0.4], [1.3, -0.4], [-1.3, 0.95], [1.3, 0.95]]
      : [[-0.95, -0.8], [0.95, -0.8], [-0.95, 1.05], [0.95, 1.05]];
    positions.forEach(([tx, tz], idx) => {
      b.addCyl(0.6, 0.6, 0.07, 10, { pos: [tx, 0.78, tz], color: 0xf8fafc });
      b.addCyl(0.08, 0.12, 0.36, 8, { pos: [tx, 0.58, tz], color: 0x94a3b8, bucket: 'metal' });
      b.addBox(0.46, 0.03, 0.46, { pos: [tx, 0.83, tz], color: boardColors[idx % 4] });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.4;
        b.addBox(0.26, 0.26, 0.26, { pos: [tx + Math.cos(a) * 0.74, 0.55, tz + Math.sin(a) * 0.74], color: 0x6366f1 });
      }
    });
    addBookshelfWithBooks(b, 0, -d / 2 + 0.52, 0);
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 20. 行政及教員室 ---
  if (room.category === 'admin') {
    if (room.id === '1f-102-principal' || room.id === '1f-103-supervisor') {
      b.addBox(1.5, 0.46, 0.78, { pos: [0, 0.66, -1.2], color: 0x7c4f2d });
      addDesktopPC(b, 0.2, 0.92, -1.2, 0);
      b.addBox(0.45, 0.45, 0.45, { pos: [0, 0.66, -1.9], color: 0x1e293b });
      b.addBox(0.95, 0.3, 0.62, { pos: [0, 0.56, 1.05], color: 0xa47148 });
      [-0.85, 0.85].forEach((ox) => {
        b.addBox(0.52, 0.36, 0.58, { pos: [ox, 0.6, 1.05], color: 0x475569 });
      });
      addBookshelfWithBooks(b, 0, -d / 2 + 0.48, 0);
      return b.build({ name: `Interior_${room.id}` });
    }

    const cols = Math.max(2, Math.min(7, Math.floor((w - 0.6) / 1.95)));
    const rows = d > 5.0 ? 3 : 2;
    for (let c = 0; c < cols; c++) {
      const dx = -((cols - 1) * 1.85) / 2 + c * 1.85;
      for (let r = 0; r < rows; r++) {
        const dz = -((rows - 1) * 1.45) / 2 + r * 1.45;
        b.addBox(1.15, 0.065, 0.62, { pos: [dx, 0.8, dz], color: 0xe8d9c5 });
        b.addBox(0.3, 0.4, 0.52, { pos: [dx + 0.38, 0.58, dz], color: 0xc2d0db });
        addDesktopPC(b, dx - 0.14, 0.84, dz, 0);
      }
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 21. 標準課室（極致拆散：黑板鋁框＋粉筆槽＋電子大屏＋天花投影機＋教師電腦書桌連書本筆筒＋多彩紙張壁報板＋儲物櫃拉手＋6組14件草綠課桌椅）---
  const isDeepRoom = d > w;
  const notePalette = [0xfef08a, 0xbfdbfe, 0xfecdd3, 0xbbf7d0, 0xfde68a];
  if (isDeepRoom) {
    // 前黑板＋外鋁框＋電子大屏＋粉筆槽
    b.addBox(2.42, 0.94, 0.07, { pos: [0, 1.24, -d / 2 + 0.41], color: 0x94a3b8, bucket: 'metal' });
    b.addBox(2.3, 0.84, 0.09, { pos: [0, 1.24, -d / 2 + 0.42], color: 0x1e293b });
    b.addBox(1.05, 0.66, 0.11, { pos: [0.55, 1.24, -d / 2 + 0.44], color: 0xe0f2fe, bucket: 'glow' });
    b.addBox(2.1, 0.05, 0.16, { pos: [0, 0.8, -d / 2 + 0.48], color: 0xcbd5e1, bucket: 'metal' });
    // 教師書桌連微縮電腦、疊書與筆筒
    b.addBox(0.95, 0.44, 0.52, { pos: [0.95, 0.66, -d / 2 + 1.1], color: 0xd9c2a3 });
    addDesktopPC(b, 0.85, 0.88, -d / 2 + 1.1, Math.PI);
    b.addBox(0.18, 0.1, 0.14, { pos: [1.26, 0.93, -d / 2 + 1.15], color: 0xef4444 });
    b.addCyl(0.04, 0.04, 0.1, 6, { pos: [1.28, 0.93, -d / 2 + 0.96], color: 0x3b82f6 });
    // 後方深藍壁報板＋多彩不規則紙張＋附拉手儲物櫃
    b.addBox(2.2, 0.72, 0.08, { pos: [0, 1.22, d / 2 - 0.4], color: 0x1e3a6e });
    for (let n = 0; n < 5; n++) {
      b.addBox(0.28, 0.22, 0.1, { pos: [-0.75 + n * 0.38, 1.2 + (n % 2 ? 0.08 : -0.06), d / 2 - 0.42], rot: [0, 0, (n - 2) * 0.05], color: notePalette[n] });
    }
    b.addBox(w - 1.0, 0.58, 0.34, { pos: [0, 0.7, d / 2 - 0.52], color: 0xd9c2a3 });
    for (let h = -0.9; h <= 0.9; h += 0.6) {
      b.addBox(0.06, 0.03, 0.04, { pos: [h, 0.82, d / 2 - 0.7], color: 0x64748b, bucket: 'metal' });
    }
    [-0.88, 0.88].forEach((dx) => {
      [-0.85, 0.2, 1.25].forEach((dz) => {
        addStudentDeskAndChair(b, dx, dz, { deskTopColor: 0x9ed462, chairColor: 0x7cb844 });
      });
    });
  } else {
    b.addBox(0.07, 0.94, 2.46, { pos: [w / 2 - 0.39, 1.24, 0], color: 0x94a3b8, bucket: 'metal' });
    b.addBox(0.09, 0.84, 2.35, { pos: [w / 2 - 0.4, 1.24, 0], color: 0x1e293b });
    b.addBox(0.11, 0.66, 1.05, { pos: [w / 2 - 0.42, 1.24, -0.5], color: 0xe0f2fe, bucket: 'glow' });
    b.addBox(0.16, 0.05, 2.1, { pos: [w / 2 - 0.46, 0.8, 0], color: 0xcbd5e1, bucket: 'metal' });
    // 教師講桌連電腦與疊書
    b.addBox(0.52, 0.44, 0.95, { pos: [w / 2 - 1.05, 0.66, -0.82], color: 0xd9c2a3 });
    addDesktopPC(b, w / 2 - 1.05, 0.88, -0.88, -Math.PI / 2);
    b.addBox(0.16, 0.1, 0.2, { pos: [w / 2 - 1.05, 0.93, -0.5], color: 0xf59e0b });
    // 後牆深藍壁報板＋多彩紙張＋附拉手矮書櫃
    b.addBox(0.08, 0.74, 2.4, { pos: [-w / 2 + 0.4, 1.22, 0], color: 0x1e3a6e });
    for (let n = 0; n < 5; n++) {
      b.addBox(0.1, 0.22, 0.28, { pos: [-w / 2 + 0.42, 1.2 + (n % 2 ? 0.08 : -0.06), -0.8 + n * 0.4], color: notePalette[n] });
    }
    b.addBox(0.36, 0.58, d - 1.2, { pos: [-w / 2 + 0.56, 0.7, 0], color: 0xd9c2a3 });
    [-1.15, -0.1, 0.95].forEach((dx) => {
      [-0.85, 0.75].forEach((dz) => {
        addStudentDeskAndChair(b, dx, dz, {
          deskTopColor: 0x9ed462,
          chairColor: 0x7cb844,
          rotY: -Math.PI / 2,
        });
      });
    });
  }

  return b.build({ name: `Interior_${room.id}` });
}

/* ============================================================================
   3. 【核心角色】根據《男學生+書包.png》極致拆散（88 微件＋雙節關節生物力學步態！）
   ============================================================================ */

/**
 * 建立 88 個低多邊形微件、具雙節關節（肩/肘、髖/膝）生物力學步態的 3D 男學生角色：
 * - 頭部（19 微件）：臉龐、下巴切面、鼻樑、雙耳（內外耳）、6 團雕塑烏黑旁分髮＋頭頂呆毛、
 *   雙眼＋高光、雙眉、粉紅腮紅、微笑小嘴＋舌頭細節
 * - 軀幹（23 微件）：白短袖翻領校服恤衫、左右翻領、前門襟、3 粒白鈕扣、彩雲校徽口袋、
 *   寶藍打摺短褲、褲頭、4 個褲耳、白前鈕、左右褲袋滾邊、天藍書包肩帶＋調節扣
 * - 天藍圓潤書包（12 微件）：主袋、圓弧背蓋、前拉鍊袋、銀拉鍊與拉頭、左右側袋＋迷你水樽、手提把
 * - 左右雙節手臂（14 微件）：白短袖＋袖口邊、上臂、手肘關節球、前臂、手掌、拇指
 * - 左右雙節雙腿（22 微件）：短褲管、大腿、膝關節球、小腿、羅紋白短襪、黑皮鞋（鞋身/鞋頭/鞋底/鞋舌/雙條交叉鞋帶）
 */
export function createBoyStudentCharacter({ scale = 1.0 } = {}) {
  const root = new THREE.Group();
  root.name = 'BoyStudentAvatar';
  root.scale.setScalar(scale);

  // 柔和接地陰影（零 ShadowMap 重算開銷）
  const shadowBlob = new THREE.Mesh(
    new THREE.PlaneGeometry(1.18, 1.18),
    new THREE.MeshBasicMaterial({
      map: assetsPool.getSoftShadowBlobTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );
  shadowBlob.rotation.x = -Math.PI / 2;
  shadowBlob.position.y = 0.03;
  root.add(shadowBlob);

  // 漫遊模式腳下導引環
  const guideRing = new THREE.Mesh(
    new THREE.RingGeometry(0.46, 0.62, 24),
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    })
  );
  guideRing.rotation.x = -Math.PI / 2;
  guideRing.position.y = 0.04;
  guideRing.visible = false;
  root.add(guideRing);

  // 全身重心節點（負責步態上下雙頻起伏與加速微前傾）
  const rig = new THREE.Group();
  root.add(rig);

  // 上半身旋轉節點（負責行走時骨盆與胸腔自然反向扭轉）
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.66, 0);
  rig.add(upperBody);

  // --- A. 骨盆與寶藍打摺校服短褲（9 微件）---
  const pelvisB = new PartBuilder();
  pelvisB.addBox(0.46, 0.08, 0.28, { pos: [0, 0.65, 0], color: 0x2b62bd }); // 褲頭
  pelvisB.addBox(0.48, 0.21, 0.29, { pos: [0, 0.52, 0], color: 0x3672cf }); // 短褲主體
  pelvisB.addCyl(0.024, 0.024, 0.03, 8, { pos: [0, 0.65, 0.145], rot: [Math.PI / 2, 0, 0], color: 0xf8fafc }); // 白前鈕
  [-0.17, -0.06, 0.06, 0.17].forEach((bx) => {
    pelvisB.addBox(0.025, 0.085, 0.02, { pos: [bx, 0.65, 0.142], color: 0x2452a3 }); // 4 個褲耳
  });
  [-0.242, 0.242].forEach((px) => {
    pelvisB.addBox(0.018, 0.13, 0.07, { pos: [px, 0.53, 0.05], rot: [0.22, 0, 0], color: 0x2452a3 }); // 褲袋邊
  });
  rig.add(pelvisB.build({ name: 'StudentPelvis', castShadow: false, receiveShadow: true }));

  // --- B. 上身白短袖翻領恤衫（14 微件，座標相對 upperBody y=0.66）---
  const torsoB = new PartBuilder();
  torsoB.addBox(0.43, 0.34, 0.25, { pos: [0, 0.24, 0], color: 0xf8fafc }); // 胸腹主體
  torsoB.addBox(0.44, 0.08, 0.26, { pos: [0, 0.04, 0], color: 0xf1f5f9 }); // 下擺束腰
  torsoB.addBox(0.045, 0.34, 0.02, { pos: [0, 0.23, 0.128], color: 0xe2e8f0 }); // 門襟
  [0.12, 0.22, 0.32].forEach((by) => {
    torsoB.addCyl(0.014, 0.014, 0.02, 6, { pos: [0, by, 0.138], rot: [Math.PI / 2, 0, 0], color: 0xffffff }); // 3 粒鈕扣
  });
  // 左右翻領
  torsoB.addBox(0.14, 0.055, 0.12, { pos: [-0.1, 0.43, 0.08], rot: [0.2, 0.25, -0.35], color: 0xffffff });
  torsoB.addBox(0.14, 0.055, 0.12, { pos: [0.1, 0.43, 0.08], rot: [0.2, -0.25, 0.35], color: 0xffffff });
  torsoB.addCyl(0.072, 0.082, 0.12, 8, { pos: [0, 0.47, 0], color: 0xffe0cc }); // 頸部
  // 雙條天藍書包肩帶＋銀色調節扣（4 微件）
  [-0.15, 0.15].forEach((sx) => {
    torsoB.addBox(0.068, 0.44, 0.285, { pos: [sx, 0.24, 0], color: 0x99cef5 });
    torsoB.addBox(0.074, 0.035, 0.04, { pos: [sx, 0.14, 0.145], color: 0x64748b, bucket: 'metal' });
  });
  // 口袋外框
  torsoB.addBox(0.12, 0.12, 0.015, { pos: [0.11, 0.21, 0.13], color: 0xe2e8f0 });
  upperBody.add(torsoB.build({ name: 'StudentTorso', castShadow: false, receiveShadow: true }));

  const pocketMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.11, 0.11),
    new THREE.MeshStandardMaterial({
      map: assetsPool.getStudentPocketBadgeTexture(),
      roughness: 0.55,
    })
  );
  pocketMesh.position.set(0.11, 0.21, 0.14);
  upperBody.add(pocketMesh);

  // --- C. 天藍色圓潤書包（12 微件，含側邊水樽與拉鍊頭！）---
  const bagB = new PartBuilder();
  bagB.addBox(0.4, 0.46, 0.22, { pos: [0, 0, -0.11], color: 0xa3d1f5 }); // 主包體
  bagB.addBox(0.36, 0.08, 0.2, { pos: [0, 0.23, -0.11], color: 0x99cef5 }); // 頂弧蓋
  bagB.addBox(0.34, 0.36, 0.06, { pos: [0, 0.04, -0.22], color: 0x8bc2f0 }); // 次袋層
  bagB.addBox(0.32, 0.2, 0.07, { pos: [0, -0.1, -0.24], color: 0x7cb6eb }); // 前袋
  bagB.addBox(0.27, 0.022, 0.03, { pos: [0, -0.01, -0.28], color: 0xf8fafc, bucket: 'metal' }); // 拉鍊條
  bagB.addBox(0.03, 0.05, 0.03, { pos: [0.1, -0.03, -0.29], color: 0xe2e8f0, bucket: 'metal' }); // 拉鍊頭
  bagB.addTorus(0.06, 0.018, 5, 10, { pos: [0, 0.29, -0.11], color: 0x7cb6eb }); // 頂部提手
  // 左側網袋＋小水樽（3 微件）＋右側小網袋
  bagB.addBox(0.045, 0.17, 0.14, { pos: [-0.215, -0.12, -0.11], color: 0x6ca9e6 });
  bagB.addBox(0.045, 0.17, 0.14, { pos: [0.215, -0.12, -0.11], color: 0x6ca9e6 });
  bagB.addCyl(0.042, 0.042, 0.18, 8, { pos: [-0.225, -0.04, -0.11], color: 0x38bdf8 }); // 藍色水樽身
  bagB.addCyl(0.032, 0.036, 0.045, 8, { pos: [-0.225, 0.07, -0.11], color: 0xfacc15 }); // 黃色水樽蓋
  const backpack = bagB.build({ name: 'StudentBackpack', castShadow: false, receiveShadow: true });
  backpack.position.set(0, 0.24, -0.13);
  upperBody.add(backpack);

  // --- D. 頭部（19 微件：臉、下巴、鼻、雙耳、6 團雕塑髮型＋呆毛、眼與高光、眉、腮紅、微笑）---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.72, 0);
  const headB = new PartBuilder();
  headB.addIco(0.24, 2, { pos: [0, 0, 0], scale: [1.05, 0.98, 0.96], color: 0xffe0cc });
  headB.addIco(0.032, 1, { pos: [0, -0.045, 0.225], scale: [0.9, 0.8, 0.7], color: 0xf7cbb2 }); // 小鼻頭
  [-1, 1].forEach((side) => {
    headB.addIco(0.055, 1, { pos: [side * 0.24, -0.02, 0], color: 0xfad2b8 });
    headB.addIco(0.03, 0, { pos: [side * 0.245, -0.02, 0.02], color: 0xf2b99b }); // 內耳窩
  });
  // 6 團雕塑烏黑旁分瀏海髮型
  headB.addIco(0.255, 2, { pos: [0, 0.068, -0.025], scale: [1.08, 0.96, 1.04], color: 0x222225 });
  headB.addIco(0.18, 1, { pos: [0, 0.02, -0.14], scale: [1.15, 0.9, 0.85], color: 0x1d1d20 }); // 後腦髮量
  headB.addIco(0.13, 1, { pos: [-0.18, 0.06, 0.04], scale: [0.7, 0.95, 0.9], color: 0x222225 }); // 左鬢角
  headB.addIco(0.13, 1, { pos: [0.18, 0.06, 0.04], scale: [0.7, 0.95, 0.9], color: 0x222225 }); // 右鬢角
  headB.addIco(0.16, 1, { pos: [-0.12, 0.14, 0.11], scale: [1.1, 0.72, 0.85], color: 0x222225 }); // 左瀏海
  headB.addIco(0.18, 1, { pos: [0.1, 0.12, 0.12], scale: [1.25, 0.65, 0.85], color: 0x222225 }); // 右瀏海
  headB.addCone(0.045, 0.12, 6, { pos: [0.06, 0.31, 0.02], rot: [0.15, 0, -0.45], color: 0x222225 }); // 小呆毛
  // 雙眼＋白色眼神光＋眉＋腮紅
  [-0.085, 0.085].forEach((ex) => {
    headB.addIco(0.027, 1, { pos: [ex, -0.008, 0.22], color: 0x1e1e22 });
    headB.addIco(0.009, 0, { pos: [ex + 0.01, 0.004, 0.242], color: 0xffffff });
    headB.addBox(0.056, 0.016, 0.02, { pos: [ex, 0.058, 0.22], rot: [0, 0, ex < 0 ? 0.18 : -0.18], color: 0x222225 });
    headB.addCyl(0.042, 0.042, 0.016, 8, { pos: [ex * 1.48, -0.055, 0.205], rot: [Math.PI / 2, 0, 0], color: 0xf49f94 });
  });
  headB.addCyl(0.048, 0.036, 0.02, 8, { pos: [0, -0.1, 0.215], rot: [Math.PI / 2, 0, 0], color: 0xe67e75 });
  headB.addBox(0.04, 0.014, 0.012, { pos: [0, -0.088, 0.226], color: 0xffffff }); // 微笑上牙亮點
  headGroup.add(headB.build({ name: 'StudentHead', castShadow: false, receiveShadow: true }));
  upperBody.add(headGroup);

  // --- E. 左右雙節手臂（肩關節＋肘關節，各 7 微件，支援真實自然屈肘擺臂！）---
  const buildArticulatedArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.265, 0.35, 0);

    const upperB = new PartBuilder();
    upperB.addCyl(0.072, 0.092, 0.16, 8, { pos: [side * 0.015, -0.055, 0], rot: [0, 0, side * 0.14], color: 0xf8fafc }); // 短袖
    upperB.addTorus(0.088, 0.012, 5, 10, { pos: [side * 0.025, -0.13, 0], rot: [Math.PI / 2, side * 0.14, 0], color: 0xe2e8f0 }); // 袖口邊
    upperB.addCyl(0.052, 0.048, 0.12, 8, { pos: [side * 0.025, -0.17, 0], color: 0xffe0cc }); // 上臂
    upperB.addIco(0.048, 1, { pos: [side * 0.025, -0.23, 0], color: 0xfad7c0 }); // 手肘關節
    shoulder.add(upperB.build({ name: side < 0 ? 'LeftUpperArm' : 'RightUpperArm', castShadow: false, receiveShadow: true }));

    const elbow = new THREE.Group();
    elbow.position.set(side * 0.025, -0.23, 0);
    const lowerB = new PartBuilder();
    lowerB.addCyl(0.046, 0.042, 0.15, 8, { pos: [0, -0.075, 0], color: 0xffe0cc }); // 前臂
    lowerB.addIco(0.052, 1, { pos: [0, -0.165, 0.008], scale: [0.95, 1.05, 0.85], color: 0xffd7bd }); // 小手掌
    lowerB.addCyl(0.016, 0.014, 0.045, 5, { pos: [-side * 0.036, -0.155, 0.028], rot: [0.3, 0, side * 0.45], color: 0xffd7bd }); // 拇指
    elbow.add(lowerB.build({ name: side < 0 ? 'LeftForearm' : 'RightForearm', castShadow: false, receiveShadow: true }));
    shoulder.add(elbow);

    return { shoulder, elbow };
  };
  const leftArm = buildArticulatedArm(-1);
  const rightArm = buildArticulatedArm(1);
  upperBody.add(leftArm.shoulder, rightArm.shoulder);

  // --- F. 左右雙節雙腿（髖關節＋膝關節，各 11 微件，支援真實屈膝抬腿與跨步！）---
  const buildArticulatedLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.12, 0.46, 0);

    const thighB = new PartBuilder();
    thighB.addCyl(0.094, 0.104, 0.13, 8, { pos: [0, -0.055, 0], color: 0x3672cf }); // 藍短褲管
    thighB.addTorus(0.1, 0.012, 5, 10, { pos: [0, -0.12, 0], rot: [Math.PI / 2, 0, 0], color: 0x2b62bd }); // 褲口邊
    thighB.addCyl(0.062, 0.056, 0.11, 8, { pos: [0, -0.165, 0], color: 0xffe0cc }); // 大腿下段
    thighB.addIco(0.056, 1, { pos: [0, -0.22, 0.006], color: 0xfad7c0 }); // 膝蓋關節球
    hip.add(thighB.build({ name: side < 0 ? 'LeftThigh' : 'RightThigh', castShadow: false, receiveShadow: true }));

    const knee = new THREE.Group();
    knee.position.set(0, -0.22, 0);
    const shinB = new PartBuilder();
    shinB.addCyl(0.054, 0.05, 0.09, 8, { pos: [0, -0.045, 0], color: 0xffe0cc }); // 小腿
    shinB.addCyl(0.056, 0.054, 0.095, 8, { pos: [0, -0.12, 0], color: 0xf8fafc }); // 潔白校襪
    shinB.addTorus(0.056, 0.01, 5, 10, { pos: [0, -0.075, 0], rot: [Math.PI / 2, 0, 0], color: 0xe2e8f0 }); // 襪口羅紋
    // 深炭黑綁帶學生皮鞋（鞋身＋圓鞋頭＋橡膠厚鞋底＋鞋舌＋交叉雙鞋帶）
    shinB.addBox(0.122, 0.082, 0.19, { pos: [0, -0.19, 0.038], color: 0x262629 });
    shinB.addIco(0.07, 1, { pos: [0, -0.195, 0.115], scale: [1.0, 0.72, 1.05], color: 0x262629 });
    shinB.addBox(0.13, 0.026, 0.22, { pos: [0, -0.236, 0.045], color: 0x141417 });
    shinB.addBox(0.068, 0.04, 0.05, { pos: [0, -0.145, 0.065], rot: [-0.35, 0, 0], color: 0x1e1e22 }); // 鞋舌
    shinB.addBox(0.075, 0.012, 0.014, { pos: [0, -0.15, 0.088], rot: [0, 0.3, 0], color: 0x475569 }); // 鞋帶 1
    shinB.addBox(0.075, 0.012, 0.014, { pos: [0, -0.156, 0.105], rot: [0, -0.3, 0], color: 0x475569 }); // 鞋帶 2
    knee.add(shinB.build({ name: side < 0 ? 'LeftShinFoot' : 'RightShinFoot', castShadow: false, receiveShadow: true }));
    hip.add(knee);

    return { hip, knee };
  };
  const leftLeg = buildArticulatedLeg(-1);
  const rightLeg = buildArticulatedLeg(1);
  rig.add(leftLeg.hip, rightLeg.hip);

  // --- G. 真實人體生物力學步行週期（Gait Cycle）---
  const setWalkPhase = (phase, speedRatio = 0) => {
    const amp = Math.min(1, speedRatio);
    if (amp > 0.02) {
      const sL = Math.sin(phase);
      const sR = Math.sin(phase + Math.PI);

      // 1. 髖關節前後擺動（前邁幅度略大於後蹬，符合真實人體步行）
      leftLeg.hip.rotation.x = -sL * 0.62 * amp;
      rightLeg.hip.rotation.x = -sR * 0.62 * amp;

      // 2. 膝關節自然向後屈曲（僅在抬腳擺動相彎曲，腳跟著地支撐相伸直！）
      const leftKneeBend = Math.max(0, Math.cos(phase - 0.35)) * 0.78 * amp;
      const rightKneeBend = Math.max(0, Math.cos(phase + Math.PI - 0.35)) * 0.78 * amp;
      leftLeg.knee.rotation.x = leftKneeBend;
      rightLeg.knee.rotation.x = rightKneeBend;

      // 3. 手臂與對側腿同步反相擺動（左手配右腳、右手配左腳）
      leftArm.shoulder.rotation.x = sL * 0.56 * amp;
      rightArm.shoulder.rotation.x = sR * 0.56 * amp;

      // 4. 手肘隨前擺自然微微向前彎曲（永不向後反折）
      leftArm.elbow.rotation.x = -(0.16 + Math.max(0, -sL) * 0.42) * amp;
      rightArm.elbow.rotation.x = -(0.16 + Math.max(0, -sR) * 0.42) * amp;

      // 5. 雙頻垂直重心起伏（單腳中支撐點最高、雙腳交錯時略降）＋自然前傾＋胸腔微扭轉
      rig.position.y = (0.035 + Math.cos(phase * 2) * 0.035) * amp;
      rig.rotation.x = 0.065 * amp;
      upperBody.rotation.y = sL * 0.085 * amp;
      backpack.rotation.z = sL * 0.045 * amp;
      backpack.rotation.x = -0.03 * amp;
      headGroup.rotation.y = -sL * 0.045 * amp;
    } else {
      // 平滑回歸自然放鬆站立與微幅呼吸
      const damp = 0.82;
      leftLeg.hip.rotation.x *= damp;
      rightLeg.hip.rotation.x *= damp;
      leftLeg.knee.rotation.x *= damp;
      rightLeg.knee.rotation.x *= damp;
      leftArm.shoulder.rotation.x *= damp;
      rightArm.shoulder.rotation.x *= damp;
      leftArm.elbow.rotation.x *= damp;
      rightArm.elbow.rotation.x *= damp;
      rig.rotation.x *= damp;
      upperBody.rotation.y *= damp;
      backpack.rotation.z *= damp;
      backpack.rotation.x *= damp;
      headGroup.rotation.y = Math.sin(phase * 0.35) * 0.06;
      rig.position.y = Math.sin(phase * 0.55) * 0.015;
    }
  };

  return {
    group: root,
    guideRing,
    setWalkPhase,
  };
}

/**
 * 校園靜態小同學極致拆散模型（每位均達 58+ 個獨立低多邊形微件！合併至單一 Draw Call！）
 */
function addDetailedStaticStudent(b, { x, z, ry = 0, bag = 0xa3d1f5, bottom = 0x3672cf, isGirl = false }) {
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const toW = (lx, ly, lz) => [x + lx * cos - lz * sin, ly, z + lx * sin + lz * cos];
  const rY = [0, ry, 0];

  // 1. 頭部（15 微件：頭、鼻、雙耳、4 團髮型、雙眼、雙眉、雙腮紅、微笑）
  b.addIco(0.21, 1, { pos: toW(0, 1.28, 0), scale: [1.04, 0.98, 0.96], color: 0xffe0cc });
  b.addIco(0.028, 0, { pos: toW(0, 1.24, 0.195), color: 0xf7cbb2 });
  [-0.21, 0.21].forEach((ex) => b.addIco(0.045, 0, { pos: toW(ex, 1.26, 0), color: 0xfad2b8 }));
  b.addIco(0.225, 1, { pos: toW(0, 1.34, -0.02), scale: [1.08, 0.95, 1.04], color: 0x222225 });
  b.addIco(0.14, 1, { pos: toW(-0.1, 1.4, 0.09), scale: [1.1, 0.65, 0.85], color: 0x222225 });
  b.addIco(0.15, 1, { pos: toW(0.09, 1.39, 0.1), scale: [1.15, 0.62, 0.85], color: 0x222225 });
  if (isGirl) {
    // 女生雙馬尾＋彩色髮圈（4 微件）
    [-0.22, 0.22].forEach((px) => {
      b.addIco(0.08, 0, { pos: toW(px, 1.26, -0.1), scale: [0.85, 1.35, 0.85], color: 0x222225 });
      b.addTorus(0.036, 0.012, 4, 8, { pos: toW(px * 0.92, 1.33, -0.08), rot: rY, color: 0xf472b6 });
    });
  } else {
    b.addCone(0.04, 0.1, 5, { pos: toW(0.05, 1.55, 0.01), rot: [0.15, ry, -0.4], color: 0x222225 });
  }
  [-0.072, 0.072].forEach((ex) => {
    b.addIco(0.022, 0, { pos: toW(ex, 1.27, 0.19), color: 0x1e1e22 });
    b.addBox(0.045, 0.014, 0.016, { pos: toW(ex, 1.33, 0.19), rot: rY, color: 0x222225 });
    b.addCyl(0.035, 0.035, 0.014, 6, { pos: toW(ex * 1.45, 1.23, 0.18), rot: [Math.PI / 2, ry, 0], color: 0xf49f94 });
  });
  b.addCyl(0.038, 0.03, 0.016, 6, { pos: toW(0, 1.19, 0.188), rot: [Math.PI / 2, ry, 0], color: 0xe67e75 });

  // 2. 校服上身與短褲／校裙（14 微件）
  b.addCyl(0.062, 0.072, 0.1, 6, { pos: toW(0, 1.07, 0), color: 0xffe0cc });
  b.addBox(0.38, 0.36, 0.22, { pos: toW(0, 0.86, 0), rot: rY, color: 0xf8fafc });
  b.addBox(0.04, 0.34, 0.02, { pos: toW(0, 0.86, 0.115), rot: rY, color: 0xe2e8f0 });
  b.addBox(0.12, 0.05, 0.1, { pos: toW(-0.085, 1.04, 0.07), rot: [0.2, ry + 0.2, -0.3], color: 0xffffff });
  b.addBox(0.12, 0.05, 0.1, { pos: toW(0.085, 1.04, 0.07), rot: [0.2, ry - 0.2, 0.3], color: 0xffffff });
  b.addBox(0.095, 0.095, 0.018, { pos: toW(0.095, 0.87, 0.116), rot: rY, color: 0x3b82f6 }); // 校徽口袋
  [0.78, 0.88, 0.96].forEach((by) => b.addBox(0.02, 0.02, 0.02, { pos: toW(0, by, 0.122), rot: rY, color: 0xffffff }));
  b.addBox(0.4, 0.07, 0.24, { pos: toW(0, 0.65, 0), rot: rY, color: 0x2b62bd });
  if (isGirl) {
    b.addCyl(0.2, 0.27, 0.28, 8, { pos: toW(0, 0.5, 0), color: bottom }); // 百摺校裙
    b.addBox(0.42, 0.03, 0.26, { pos: toW(0, 0.37, 0), rot: rY, color: 0x2452a3 });
  } else {
    b.addBox(0.42, 0.21, 0.25, { pos: toW(0, 0.52, 0), rot: rY, color: bottom });
    b.addCyl(0.02, 0.02, 0.025, 6, { pos: toW(0, 0.65, 0.128), rot: [Math.PI / 2, ry, 0], color: 0xffffff });
  }

  // 3. 書包＋肩帶＋水樽（11 微件）
  [-0.13, 0.13].forEach((sx) => {
    b.addBox(0.058, 0.38, 0.25, { pos: toW(sx, 0.87, 0), rot: rY, color: bag });
    b.addBox(0.062, 0.03, 0.035, { pos: toW(sx, 0.78, 0.126), rot: rY, color: 0x64748b, bucket: 'metal' });
  });
  b.addBox(0.34, 0.4, 0.18, { pos: toW(0, 0.86, -0.2), rot: rY, color: bag });
  b.addBox(0.28, 0.28, 0.06, { pos: toW(0, 0.84, -0.3), rot: rY, color: 0xf8fafc });
  b.addBox(0.24, 0.02, 0.025, { pos: toW(0, 0.88, -0.335), rot: rY, color: 0x64748b, bucket: 'metal' });
  b.addTorus(0.05, 0.015, 4, 8, { pos: toW(0, 1.09, -0.2), rot: rY, color: bag });
  b.addBox(0.04, 0.14, 0.12, { pos: toW(-0.185, 0.76, -0.2), rot: rY, color: 0x475569 });
  b.addCyl(0.036, 0.036, 0.16, 6, { pos: toW(-0.19, 0.83, -0.2), color: 0x38bdf8 });
  b.addCyl(0.028, 0.03, 0.04, 6, { pos: toW(-0.19, 0.92, -0.2), color: 0xfacc15 });

  // 4. 左右手臂（2×5 = 10 微件）
  [-1, 1].forEach((side) => {
    b.addCyl(0.062, 0.08, 0.15, 6, { pos: toW(side * 0.24, 0.95, 0), rot: [0, ry, side * 0.16], color: 0xf8fafc });
    b.addCyl(0.045, 0.042, 0.13, 6, { pos: toW(side * 0.255, 0.83, 0), color: 0xffe0cc });
    b.addIco(0.042, 0, { pos: toW(side * 0.255, 0.76, 0), color: 0xfad7c0 });
    b.addCyl(0.04, 0.038, 0.13, 6, { pos: toW(side * 0.255, 0.69, 0.02), rot: [-0.18, ry, 0], color: 0xffe0cc });
    b.addIco(0.046, 0, { pos: toW(side * 0.255, 0.61, 0.04), color: 0xffd7bd });
  });

  // 5. 左右雙腿＋白校襪＋黑綁帶皮鞋（2×7 = 14 微件，總計 64 微件／位！）
  [-1, 1].forEach((side) => {
    const ox = side * 0.105;
    b.addCyl(0.056, 0.05, 0.14, 6, { pos: toW(ox, 0.36, 0), color: 0xffe0cc });
    b.addIco(0.048, 0, { pos: toW(ox, 0.29, 0.005), color: 0xfad7c0 });
    b.addCyl(0.048, 0.046, 0.09, 6, { pos: toW(ox, 0.24, 0), color: 0xffe0cc });
    b.addCyl(0.05, 0.048, 0.085, 6, { pos: toW(ox, 0.165, 0), color: 0xf8fafc });
    b.addBox(0.11, 0.072, 0.17, { pos: toW(ox, 0.1, 0.032), rot: rY, color: 0x262629 });
    b.addIco(0.06, 0, { pos: toW(ox, 0.096, 0.1), color: 0x262629 });
    b.addBox(0.118, 0.022, 0.195, { pos: toW(ox, 0.06, 0.038), rot: rY, color: 0x141417 });
  });
}

/* ============================================================================
   4. 校園戶外微縮環境與外圍設施（精準對齊 校舍外圍_google map.png & 校舍_1~3.jpg）
   ============================================================================ */

export function createInstancedLowPolyTrees(treeSpecs) {
  const trunkBuilder = new PartBuilder();
  for (let r = 0; r < 4; r++) {
    const a = (r * Math.PI) / 2 + 0.35;
    trunkBuilder.addCyl(0.08, 0.14, 0.52, 5, {
      pos: [Math.cos(a) * 0.24, 0.14, Math.sin(a) * 0.24],
      rot: [Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65],
      color: 0x563b29,
    });
  }
  trunkBuilder.addCyl(0.2, 0.31, 0.95, 7, { pos: [0, 0.48, 0], color: 0x624430 });
  trunkBuilder.addCyl(0.15, 0.21, 0.9, 7, { pos: [0.06, 1.32, 0.04], rot: [0.06, 0, -0.09], color: 0x6d4c36 });
  trunkBuilder.addCyl(0.1, 0.16, 0.72, 6, { pos: [0.12, 1.98, 0.05], rot: [0, 0, -0.05], color: 0x6d4c36 });
  trunkBuilder.addCyl(0.07, 0.11, 0.84, 6, { pos: [-0.28, 1.72, 0.12], rot: [0.22, 0, 0.62], color: 0x664631 });
  trunkBuilder.addCyl(0.06, 0.1, 0.78, 6, { pos: [0.36, 1.84, -0.14], rot: [-0.25, 0, -0.58], color: 0x664631 });
  const trunkGeo = trunkBuilder.buildSingleGeometry('solid');

  // 還原 校舍外圍_google map.png 濃郁深翠熱帶大榕樹色階（8 團 Vertex Jitter 樹冠）
  const canopyBuilder = new PartBuilder();
  const puffs = [
    { type: 'ico', r: 1.14, d: 1, pos: [0.08, 2.55, 0.04], rot: [0.3, 0.5, 0.1], s: [1.14, 0.86, 1.08], c: 0x2f6837 },
    { type: 'dod', r: 0.94, d: 0, pos: [-0.76, 2.25, 0.38], rot: [0.6, 0.2, 0.4], s: [1, 1, 1], c: 0x3f7e43 },
    { type: 'ico', r: 0.88, d: 0, pos: [0.78, 2.38, -0.32], rot: [0.1, 0.9, 0.5], s: [1, 1, 1], c: 0x26572e },
    { type: 'dod', r: 0.76, d: 0, pos: [0.12, 3.3, -0.1], rot: [0.4, 0.7, 0.2], s: [1, 0.95, 1], c: 0x52944f },
    { type: 'ico', r: 0.7, d: 0, pos: [-0.26, 2.55, -0.7], rot: [0.8, 0.3, 0.1], s: [1, 1, 1], c: 0x458647 },
    { type: 'dod', r: 0.64, d: 0, pos: [0.48, 2.9, 0.52], rot: [0.2, 0.5, 0.6], s: [1, 1, 1], c: 0x4c904b },
    { type: 'ico', r: 0.58, d: 0, pos: [-0.55, 2.95, -0.25], rot: [0.5, 0.2, 0.3], s: [1, 1, 1], c: 0x35713b },
    { type: 'dod', r: 0.54, d: 0, pos: [0.15, 2.15, 0.72], rot: [0.3, 0.8, 0.1], s: [1, 0.85, 1], c: 0x2b5f33 },
  ];
  puffs.forEach((p, idx) => {
    const opts = { pos: p.pos, rot: p.rot, scale: p.s, color: p.c, jitter: 0.085, seed: idx * 7 + 1 };
    if (p.type === 'ico') canopyBuilder.addIco(p.r, p.d, opts);
    else canopyBuilder.addDodeca(p.r, p.d, opts);
  });
  const canopyGeo = canopyBuilder.buildSingleGeometry('solid');

  const count = treeSpecs.length;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, assetsPool.getVertexColorMaterial('bark'), count);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, assetsPool.getVertexColorMaterial('foliage'), count);
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  treeSpecs.forEach(([x, z, s], i) => {
    const rotY = (i * 2.39996) % (Math.PI * 2);
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(s, s * (0.94 + (i % 3) * 0.06), s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    canopyInst.setMatrixAt(i, dummy.matrix);

    tint.setHSL(0.0, 0.0, 0.90 + (i % 4) * 0.05);
    canopyInst.setColorAt(i, tint);
  });

  trunkInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceColor.needsUpdate = true;

  const group = new THREE.Group();
  group.name = 'InstancedLowPolyTrees';
  group.add(trunkInst, canopyInst);
  return group;
}

export function createPlanterShrubs(planters) {
  const b = new PartBuilder();
  const flowerColors = [0xf4a261, 0xf28482, 0xf6bd60, 0xfff3b0];

  planters.forEach(({ x, z, w, d }, idx) => {
    b.addBox(w, 0.42, d, { pos: [x, 0.22, z], color: 0xb9b4aa });
    b.addBox(w + 0.08, 0.07, d + 0.08, { pos: [x, 0.44, z], color: 0xd4cfc5 });
    b.addBox(w - 0.24, 0.36, d - 0.24, { pos: [x, 0.26, z], color: 0x5c4534 });

    const steps = Math.max(2, Math.round(w / 0.8));
    for (let i = 0; i < steps; i++) {
      const bx = x - w * 0.34 + (w * 0.68 * i) / Math.max(1, steps - 1);
      const bz = z + ((i % 2 === 0 ? 1 : -1) * d * 0.12);
      b.addDodeca(0.34, 0, { pos: [bx, 0.64, bz], rot: [i, idx, 0.4], color: 0x3b7a42, jitter: 0.04, seed: i + idx * 5 });
      b.addIco(0.22, 0, { pos: [bx + 0.15, 0.76, bz - 0.08], rot: [0.3, i, 0.2], color: 0x599c55, jitter: 0.03, seed: i + 11 });
      b.addIco(0.085, 0, {
        pos: [bx - 0.1, 0.9, bz + 0.11],
        color: flowerColors[(i + idx) % flowerColors.length],
      });
    }
  });

  return b.build({ name: 'CampusPlanterShrubs' });
}

export function createOutdoorCourtDiorama() {
  const group = new THREE.Group();
  group.name = 'OutdoorCourtDiorama';

  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(11.6, 0.22, 17.4),
    new THREE.MeshStandardMaterial({
      map: assetsPool.getBasketballCourtTexture(),
      roughness: 0.78,
      metalness: 0.02,
    })
  );
  slab.position.set(-23.2, 0.1, 4.4);
  slab.receiveShadow = true;
  group.add(slab);

  const b = new PartBuilder();
  [-1, 1].forEach((dir) => {
    const zBase = 4.4 + dir * 7.45;
    const xC = -23.2;
    b.addBox(1.05, 0.42, 1.2, { pos: [xC, 0.3, zBase], color: 0x334155 });
    b.addBox(0.3, 1.75, 0.3, { pos: [xC, 1.28, zBase - dir * 0.24], color: 0x2563eb });
    b.addCyl(0.085, 0.1, 2.6, 8, { pos: [xC, 1.56, zBase - dir * 0.24], color: 0x475569, bucket: 'metal' });
    b.addBox(0.13, 0.13, 1.0, { pos: [xC, 2.8, zBase - dir * 0.62], rot: [dir * 0.18, 0, 0], color: 0x475569, bucket: 'metal' });
    b.addBox(0.07, 0.8, 0.07, { pos: [xC, 2.36, zBase - dir * 0.54], rot: [-dir * 0.55, 0, 0], color: 0x64748b, bucket: 'metal' });
    const boardZ = zBase - dir * 1.05;
    b.addBox(1.55, 1.02, 0.08, { pos: [xC, 2.78, boardZ], color: 0xe8f5fc, bucket: 'glass' });
    b.addBox(1.6, 0.065, 0.1, { pos: [xC, 3.28, boardZ], color: 0xffffff });
    b.addBox(1.6, 0.065, 0.1, { pos: [xC, 2.28, boardZ], color: 0xffffff });
    b.addBox(0.44, 0.32, 0.09, { pos: [xC, 2.65, boardZ - dir * 0.02], color: 0xef4444 });
    b.addTorus(0.26, 0.038, 6, 14, { pos: [xC, 2.46, boardZ - dir * 0.32], rot: [Math.PI / 2, 0, 0], color: 0xf97316 });
    b.addCone(0.21, 0.32, 8, { pos: [xC, 2.28, boardZ - dir * 0.32], rot: [Math.PI, 0, 0], color: 0xf8fafc, bucket: 'glass' });
  });

  [1.8, 7.0].forEach((bz) => {
    const bx = -16.6;
    [[-0.48, -1.4], [0.48, -1.4], [-0.48, 1.4], [0.48, 1.4]].forEach(([ox, oz]) => {
      b.addCyl(0.04, 0.04, 1.8, 6, { pos: [bx + ox, 1.0, bz + oz], color: 0xdbe5eb, bucket: 'metal' });
    });
    b.addBox(1.32, 0.09, 3.2, { pos: [bx, 1.92, bz], rot: [0, 0, 0.14], color: 0x4cb0e8 });
    b.addBox(1.36, 0.07, 3.25, { pos: [bx, 1.86, bz], rot: [0, 0, 0.14], color: 0xe2e8f0, bucket: 'metal' });
    b.addBox(0.42, 0.075, 2.75, { pos: [bx + 0.08, 0.54, bz], color: 0x77cff5 });
    b.addBox(0.075, 0.34, 2.75, { pos: [bx + 0.28, 0.74, bz], color: 0x5abae8 });
  });

  for (let z = -4.0; z <= 13.0; z += 2.8) {
    b.addCyl(0.045, 0.045, 2.5, 6, { pos: [-29.1, 1.35, z], color: 0x2f5e4e, bucket: 'metal' });
  }
  b.addBox(0.05, 0.05, 17.3, { pos: [-29.1, 2.55, 4.4], color: 0x2f5e4e, bucket: 'metal' });
  b.addBox(0.03, 2.3, 17.2, { pos: [-29.1, 1.35, 4.4], color: 0x4d8a70, bucket: 'glass' });

  group.add(b.build({ name: 'CourtStructures' }));
  return group;
}

/**
 * 校園微縮生活物件（回收箱、單車架連微縮單車、以及 5 位均達 64 微件極致拆散的校服小同學！）
 */
export function createCampusLifeProps() {
  const b = new PartBuilder();

  // 1. 三色分類回收箱（藍廢紙、黃鋁罐、啡膠樽）
  const binX = 6.2;
  const binZ = 8.4;
  [0x2563eb, 0xeab308, 0x92400e].forEach((col, i) => {
    const x = binX + i * 0.54;
    b.addBox(0.42, 0.68, 0.38, { pos: [x, 0.42, binZ], color: col });
    b.addBox(0.46, 0.14, 0.42, { pos: [x, 0.8, binZ], color: 0xf8fafc });
    b.addBox(0.24, 0.06, 0.08, { pos: [x, 0.82, binZ + 0.2], color: 0x1e293b });
  });

  // 2. 單車停泊架＋3 架微縮單車
  const rackX = 19.6;
  const rackZ = 2.0;
  b.addBox(0.14, 0.06, 3.2, { pos: [rackX, 0.11, rackZ], color: 0x64748b, bucket: 'metal' });
  [0xef4444, 0x3b82f6, 0x10b981].forEach((bikeCol, i) => {
    const bz = rackZ - 1.0 + i * 1.0;
    b.addTorus(0.24, 0.025, 5, 10, { pos: [rackX, 0.32, bz], rot: [0, Math.PI / 2, 0], color: 0x94a3b8, bucket: 'metal' });
    b.addTorus(0.22, 0.03, 5, 10, { pos: [rackX - 0.35, 0.32, bz], color: 0x1e293b });
    b.addTorus(0.22, 0.03, 5, 10, { pos: [rackX + 0.35, 0.32, bz], color: 0x1e293b });
    b.addBox(0.65, 0.045, 0.045, { pos: [rackX, 0.5, bz], rot: [0, 0, 0.15], color: bikeCol });
    b.addBox(0.16, 0.05, 0.1, { pos: [rackX - 0.15, 0.64, bz], color: 0x1e293b });
    b.addBox(0.05, 0.05, 0.32, { pos: [rackX + 0.28, 0.68, bz], color: 0x475569, bucket: 'metal' });
  });

  // 3. 5 位極致拆散小同學（每位 64 個微件，符合 50+ 微件規範！）
  const classmates = [
    { x: -19.8, z: 4.5, ry: -0.9, bag: 0xf472b6, bottom: 0x3672cf, isGirl: true },
    { x: -21.2, z: 3.4, ry: 0.8, bag: 0x99cef5, bottom: 0x3672cf, isGirl: false },
    { x: -6.8, z: 8.6, ry: 0.4, bag: 0xfacc15, bottom: 0x2b62bd, isGirl: false },
    { x: -5.6, z: 9.1, ry: -2.1, bag: 0x86efac, bottom: 0x3672cf, isGirl: true },
    { x: 14.5, z: 9.4, ry: -0.6, bag: 0xa3d1f5, bottom: 0x3672cf, isGirl: false },
  ];
  classmates.forEach((stu) => addDetailedStaticStudent(b, stu));

  return b.build({ name: 'CampusLifeProps' });
}

export function createInstancedCampusProps({ benches, lamps, bollards }) {
  const group = new THREE.Group();
  group.name = 'InstancedCampusProps';
  const dummy = new THREE.Object3D();

  const benchWood = new PartBuilder();
  [-0.17, 0, 0.17].forEach((oz) => {
    benchWood.addBox(1.9, 0.055, 0.13, { pos: [0, 0.45, oz], color: 0xb97f4f });
  });
  [0.64, 0.8].forEach((oy) => {
    benchWood.addBox(1.9, 0.12, 0.055, { pos: [0, oy, -0.26], rot: [-0.15, 0, 0], color: 0xa66e42 });
  });
  const benchMetal = new PartBuilder();
  [-0.76, 0, 0.76].forEach((ox) => {
    benchMetal.addBox(0.07, 0.45, 0.48, { pos: [ox, 0.22, 0], color: 0x334155, bucket: 'metal' });
    benchMetal.addBox(0.065, 0.42, 0.065, { pos: [ox, 0.64, -0.23], rot: [-0.15, 0, 0], color: 0x334155, bucket: 'metal' });
  });

  const bWoodInst = new THREE.InstancedMesh(benchWood.buildSingleGeometry('solid'), assetsPool.getVertexColorMaterial('solid'), benches.length);
  const bMetalInst = new THREE.InstancedMesh(benchMetal.buildSingleGeometry('metal'), assetsPool.getVertexColorMaterial('metal'), benches.length);
  bWoodInst.castShadow = true;
  bMetalInst.castShadow = true;
  benches.forEach(([x, z, ry], i) => {
    dummy.position.set(x, 0.08, z);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bWoodInst.setMatrixAt(i, dummy.matrix);
    bMetalInst.setMatrixAt(i, dummy.matrix);
  });
  bWoodInst.instanceMatrix.needsUpdate = true;
  bMetalInst.instanceMatrix.needsUpdate = true;
  group.add(bWoodInst, bMetalInst);

  // 還原 校舍外圍_google map.png 圓球頂銀灰路燈
  const lampMetal = new PartBuilder();
  lampMetal.addCyl(0.12, 0.16, 0.42, 8, { pos: [0, 0.21, 0], color: 0x717880, bucket: 'metal' });
  lampMetal.addCyl(0.055, 0.085, 4.1, 8, { pos: [0, 2.45, 0], color: 0x8e969e, bucket: 'metal' });
  lampMetal.addCyl(0.11, 0.06, 0.14, 8, { pos: [0, 4.54, 0], color: 0x64748b, bucket: 'metal' });
  const lampGlow = new PartBuilder();
  lampGlow.addIco(0.24, 1, { pos: [0, 4.78, 0], color: 0xfff8dc, bucket: 'glow' });

  const lMetalInst = new THREE.InstancedMesh(lampMetal.buildSingleGeometry('metal'), assetsPool.getVertexColorMaterial('metal'), lamps.length);
  const lGlowInst = new THREE.InstancedMesh(lampGlow.buildSingleGeometry('glow'), assetsPool.getVertexColorMaterial('glow'), lamps.length);
  lMetalInst.castShadow = true;
  lamps.forEach(([x, z, ry], i) => {
    dummy.position.set(x, 0.08, z);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lMetalInst.setMatrixAt(i, dummy.matrix);
    lGlowInst.setMatrixAt(i, dummy.matrix);
  });
  lMetalInst.instanceMatrix.needsUpdate = true;
  lGlowInst.instanceMatrix.needsUpdate = true;
  group.add(lMetalInst, lGlowInst);

  // 還原 校舍外圍_google map.png 交錯排列的深灰圓柱石墩＋亮黃色 U 型防撞鐵欄！
  if (bollards && bollards.length) {
    const stoneB = new PartBuilder();
    stoneB.addCyl(0.13, 0.14, 0.74, 10, { pos: [0, 0.37, 0], color: 0x6e6a64 });
    stoneB.addCyl(0.135, 0.135, 0.06, 10, { pos: [0, 0.74, 0], color: 0x858078 });
    const stoneInst = new THREE.InstancedMesh(stoneB.buildSingleGeometry('solid'), assetsPool.getVertexColorMaterial('solid'), bollards.length);
    stoneInst.castShadow = true;

    const hoopB = new PartBuilder();
    hoopB.addCyl(0.036, 0.036, 0.72, 6, { pos: [-0.22, 0.36, 0], color: 0xeab308 });
    hoopB.addCyl(0.036, 0.036, 0.72, 6, { pos: [0.22, 0.36, 0], color: 0xeab308 });
    hoopB.addTorus(0.22, 0.036, 6, 10, { pos: [0, 0.72, 0], color: 0xeab308 });
    const hoopInst = new THREE.InstancedMesh(hoopB.buildSingleGeometry('solid'), assetsPool.getVertexColorMaterial('solid'), bollards.length);
    hoopInst.castShadow = true;

    bollards.forEach(([x, z], i) => {
      dummy.position.set(x, 0.08, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      stoneInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x + 0.85, 0.08, z);
      dummy.updateMatrix();
      hoopInst.setMatrixAt(i, dummy.matrix);
    });
    stoneInst.instanceMatrix.needsUpdate = true;
    hoopInst.instanceMatrix.needsUpdate = true;
    group.add(stoneInst, hoopInst);
  }

  return group;
}

/**
 * 校園前庭與外圍設施（精準對齊 校舍外圍_google map.png、校舍_1.jpg、校舍_2.jpg、校舍_3.jpg）：
 * - 主校舍前圓形灰石大樹花槽＋校名小石牌
 * - 深墨綠色校舍前庭圍欄（#2f5e4e）
 * - 外圍行人路灰色雙軌欄杆＋深灰擋土牆（校舍_1.jpg）
 * - 綠色候車亭＋香港經典亮橙色弧頂垃圾桶（#e86424）
 * - 東翼右側通風花磚白牆＋綠欄杆斜道＋彩繪塗鴉矮牆
 */
export function createFrontPerimeterAndShelter() {
  const b = new PartBuilder();

  // 1. 主校舍前標誌性圓形灰石大樹花槽（校舍外圍_google map.png 中景焦點！）
  const px = -1.6;
  const pz = 9.4;
  b.addCyl(2.65, 2.72, 0.44, 18, { pos: [px, 0.24, pz], color: 0x9d9992 });
  b.addCyl(2.74, 2.74, 0.09, 18, { pos: [px, 0.48, pz], color: 0xbcb7ae });
  b.addCyl(2.38, 2.38, 0.42, 18, { pos: [px, 0.28, pz], color: 0x5c4738 }); // 泥土
  // 花槽前緣學校灰白石碑牌
  b.addBox(1.35, 0.65, 0.16, { pos: [px - 1.55, 0.56, pz + 2.3], color: 0xd6d2c8 });
  b.addBox(1.18, 0.45, 0.18, { pos: [px - 1.55, 0.58, pz + 2.31], color: 0xf4f1ea });

  // 2. 深墨綠色校舍前庭直柱圍欄（#2f5e4e，分隔校內前庭與公共行人路，對應 校舍外圍_google map.png）
  const addGreenFence = (x1, z1, x2, z2) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const ang = Math.atan2(dx, dz);
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    b.addBox(0.06, 0.06, len, { pos: [mx, 1.18, mz], rot: [0, ang, 0], color: 0x2f5e4e, bucket: 'metal' });
    b.addBox(0.05, 0.05, len, { pos: [mx, 0.36, mz], rot: [0, ang, 0], color: 0x2f5e4e, bucket: 'metal' });
    const count = Math.max(3, Math.round(len / 0.52));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const isPost = i % 4 === 0 || i === count;
      b.addBox(isPost ? 0.075 : 0.032, isPost ? 1.16 : 0.84, isPost ? 0.075 : 0.032, {
        pos: [x1 + dx * t, isPost ? 0.66 : 0.77, z1 + dz * t],
        color: 0x2f5e4e,
        bucket: 'metal',
      });
    }
  };
  addGreenFence(-14.5, 12.1, 6.2, 12.1);
  addGreenFence(6.2, 12.1, 8.8, 10.6); // 折向校門的斜角深綠圍欄

  // 3. 外圍清水灣道旁深灰混凝土擋土牆（西段，校舍_1.jpg）＋灰色行人路欄杆
  b.addBox(22, 0.52, 0.44, { pos: [-19.5, 0.32, 16.5], color: 0x4f5654 });
  b.addBox(36, 0.3, 0.36, { pos: [9.5, 0.2, 16.5], color: 0xc8c3b8 });
  b.addBox(58, 0.055, 0.075, { pos: [-1.5, 1.32, 16.5], color: 0x6b7280, bucket: 'metal' });
  b.addBox(58, 0.045, 0.055, { pos: [-1.5, 0.84, 16.5], color: 0x6b7280, bucket: 'metal' });
  for (let x = -30; x <= 27; x += 2.2) {
    b.addBox(0.065, 1.0, 0.065, { pos: [x, 0.86, 16.5], color: 0x6b7280, bucket: 'metal' });
  }

  // 4. 綠色有蓋候車亭（西前緣）＋香港經典亮橙色垃圾桶（校舍外圍_google map.png 左下角！）
  const sx = -8.2;
  const sz = 14.8;
  [[-2.8, -0.6], [2.8, -0.6], [-2.8, 0.6], [2.8, 0.6]].forEach(([ox, oz]) => {
    b.addCyl(0.055, 0.055, 2.15, 6, { pos: [sx + ox, 1.15, sz + oz], color: 0x2f5e4e, bucket: 'metal' });
  });
  b.addBox(6.4, 0.13, 1.75, { pos: [sx, 2.28, sz], rot: [0.1, 0, 0], color: 0x3b7d63, bucket: 'glass' });
  b.addBox(6.5, 0.075, 0.11, { pos: [sx, 2.22, sz + 0.85], color: 0x2f5e4e, bucket: 'metal' });
  b.addBox(6.5, 0.075, 0.11, { pos: [sx, 2.36, sz - 0.85], color: 0x2f5e4e, bucket: 'metal' });
  b.addBox(5.2, 1.1, 0.075, { pos: [sx, 1.26, sz - 0.56], color: 0xcbe8ee, bucket: 'glass' });

  // 亮橙色香港弧頂垃圾桶（#e86424）
  const obx = -3.8;
  const obz = 15.2;
  b.addBox(0.56, 0.88, 0.44, { pos: [obx, 0.52, obz], color: 0xe86424 });
  b.addCyl(0.22, 0.22, 0.56, 8, { pos: [obx, 0.96, obz], rot: [0, 0, Math.PI / 2], color: 0xe86424 });
  b.addBox(0.32, 0.2, 0.1, { pos: [obx, 0.78, obz + 0.22], color: 0x1e293b });

  // 5. 東翼正門右側白色機房矮牆＋綠色通風花磚屏＋彩繪矮護牆（校舍外圍_google map.png 最右側！）
  b.addBox(3.4, 1.85, 0.36, { pos: [20.6, 1.0, 7.25], color: 0xf0f2f0 });
  b.addBox(0.95, 1.25, 0.42, { pos: [20.5, 1.05, 7.25], color: 0x357a5c }); // 綠色通風花磚窗
  // 右緣彩繪矮護牆（紅／黃／藍／綠壁畫飾面）
  b.addBox(0.42, 1.05, 6.2, { pos: [23.8, 0.6, 11.2], color: 0xd6d2c8 });
  [0xef4444, 0xfacc15, 0x3b82f6, 0x22c55e, 0xf97316].forEach((mc, i) => {
    b.addBox(0.46, 0.76, 1.05, { pos: [23.8, 0.62, 8.7 + i * 1.18], color: mc });
  });

  return b.build({ name: 'FrontPerimeterAndShelter' });
}

export function createLowPolyClouds(cloudConfigs) {
  const clouds = [];
  const mat = assetsPool.getCloudMaterial();

  cloudConfigs.forEach((cfg, cIdx) => {
    const b = new PartBuilder();
    const puffs = [
      [0, 0, 0, 1.35, 0.85, 1.05],
      [-1.55, -0.25, 0.25, 0.95, 0.68, 0.88],
      [1.65, -0.22, -0.18, 1.05, 0.72, 0.92],
      [0.45, 0.65, 0.35, 0.88, 0.65, 0.82],
      [-0.7, 0.45, -0.45, 0.76, 0.58, 0.75],
      [2.5, -0.42, 0.22, 0.65, 0.48, 0.62],
    ];
    puffs.forEach(([ox, oy, oz, sx, sy, sz], i) => {
      b.addIco(1.45, 1, {
        pos: [ox, oy, oz],
        rot: [i * 0.4, i * 0.7, 0.2],
        scale: [sx, sy, sz],
        color: 0xffffff,
        jitter: 0.1,
        seed: cIdx * 13 + i + 1,
      });
    });
    const geo = b.buildSingleGeometry('solid');
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cfg.x, cfg.y, cfg.z);
    mesh.scale.setScalar(cfg.scale);
    mesh.userData = { speed: cfg.speed, baseY: cfg.y };
    clouds.push(mesh);
  });

  return clouds;
}
