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
  constructor({ smooth = false } = {}) {
    this.smooth = Boolean(smooth);
    this.buckets = {
      solid: [],
      metal: [],
      glass: [],
      glow: [],
    };
    this.partCount = 0;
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
    smooth = this.smooth,
  } = {}) {
    this.partCount += 1;
    if (smooth && !rawGeo.attributes.normal) {
      rawGeo.computeVertexNormals();
    }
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
    if (!smooth) {
      g.computeVertexNormals();
    }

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

  /** 三角錐低多邊形微件 */
  addTriCone(r, h, opts = {}) {
    return this.addRaw(new THREE.ConeGeometry(r, h, 3), opts);
  }

  addSphere(r, wSeg = 12, hSeg = 9, opts = {}) {
    return this.addRaw(new THREE.SphereGeometry(r, wSeg, hSeg), opts);
  }

  addCapsule(r, length, capSeg = 4, radSeg = 8, opts = {}) {
    return this.addRaw(new THREE.CapsuleGeometry(r, length, capSeg, radSeg), opts);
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

  build({ name = 'CompositePrefab', castShadow = true, receiveShadow = true, smooth = this.smooth } = {}) {
    const group = new THREE.Group();
    group.name = name;

    const kinds = [
      { key: 'solid', matKey: smooth ? 'solid_smooth' : 'solid', cast: castShadow, recv: receiveShadow },
      { key: 'metal', matKey: smooth ? 'metal_smooth' : 'metal', cast: castShadow, recv: receiveShadow },
      { key: 'glass', matKey: 'glass', cast: false, recv: false },
      { key: 'glow', matKey: 'glow', cast: false, recv: false },
    ];

    for (const s of kinds) {
      const list = this.buckets[s.key];
      if (!list.length) continue;
      const merged = BufferGeometryUtils.mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, assetsPool.getVertexColorMaterial(s.matKey));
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
 * 南北向（沿 Z 軸）走廊矮牆與欄杆（用於第 1–6 層 07 室對開面向街邊緣，對應附圖 1 紅筆標示！）
 */
export function addCorridorRailingZ(b, { x, zStart, zEnd, y, accentColor = 0xd0ead9 }) {
  const len = zEnd - zStart;
  const cz = (zStart + zEnd) / 2;

  b.addBox(0.16, 0.48, len, { pos: [x, y + 0.28, cz], color: accentColor });
  b.addBox(0.22, 0.075, len + 0.08, { pos: [x, y + 0.55, cz], color: 0xffffff });
  b.addBox(0.05, 0.28, len - 0.12, { pos: [x, y + 0.74, cz], color: 0xbce3ed, bucket: 'glass' });
  b.addCyl(0.038, 0.038, len + 0.08, 6, { pos: [x, y + 0.92, cz], rot: [Math.PI / 2, 0, 0], color: 0xdbe5ea, bucket: 'metal' });

  const steps = Math.max(3, Math.round(len / 1.15));
  for (let i = 0; i <= steps; i++) {
    const pz = zStart + (len * i) / steps;
    b.addBox(0.08, 0.38, 0.055, { pos: [x, y + 0.74, pz], color: 0x9fb0ba, bucket: 'metal' });
  }
}

/**
 * 樓梯間極致拆散多級樓梯組件（支援 90° 轉向：左側 ST 2 朝東向走廊敞開，右側 ST 1 朝西向走廊敞開！）
 * 嚴格對應附圖 2 & 3 綠圈方向：梯級沿東西向水平展開，黃色防滑邊清晰可見並可供男學生直接步入上落！
 */
export function addStaircaseFlight(b, {
  x,
  z,
  w = 2.52,
  d = 3.25,
  floorH = 2.3,
  hasUpper = true,
  openDir = 'east',
}) {
  const wallH = Math.min(1.45, floorH * 0.64);
  const landY = floorH * 0.5;
  const stepsPerFlight = 6;

  if (openDir === 'east' || openDir === 'west') {
    // s = +1 表示入口朝東（+X，左側 ST 2）；s = -1 表示入口朝西（-X，右側 ST 1）
    const s = openDir === 'east' ? 1 : -1;

    // 1. 三邊外圍矮牆（北牆、南牆、遠端背牆；朝向走廊的東／西口完全敞開！）
    b.addBox(w, wallH, 0.14, { pos: [x, wallH / 2 + 0.12, z - d / 2], color: 0xf4f7f6 });
    b.addBox(w, wallH, 0.14, { pos: [x, wallH / 2 + 0.12, z + d / 2], color: 0xf4f7f6 });
    b.addBox(0.14, wallH, d, { pos: [x - s * (w / 2), wallH / 2 + 0.12, z], color: 0xf4f7f6 });

    // 2. 走廊入口處溫和翡翠地標條（沿南北向排列於開口邊緣）
    b.addBox(0.3, 0.06, d - 0.38, {
      pos: [x + s * (w / 2 - 0.18), 0.25, z],
      color: 0x34d399,
      bucket: 'glow',
    });

    // 3. 遠端轉角平台（Mid Landing）
    const landW = Math.min(0.82, w * 0.28);
    const landX = x - s * (w / 2 - 0.14 - landW / 2);
    b.addBox(landW, 0.16, d - 0.28, { pos: [landX, landY, z], color: 0xd8e0dc });

    // 4. 雙跑階梯（沿東西向跑動，黃色防滑邊呈南北條紋，精準還原附圖 2 & 3！）
    const flightD = (d - 0.44) / 2;
    const runLen = w - landW - 0.48;
    const stepW = runLen / stepsPerFlight;
    const stepH = landY / stepsPerFlight;
    const startX = x + s * (w / 2 - 0.36);

    for (let i = 0; i < stepsPerFlight; i++) {
      // 南跑（從走廊步上至遠端轉角平台）
      const sy1 = 0.2 + (i + 0.5) * stepH;
      const sx1 = startX - s * ((i + 0.5) * stepW);
      b.addBox(stepW * 1.02, stepH * 0.96, flightD, {
        pos: [sx1, sy1, z + flightD / 2 + 0.05],
        color: 0xcbd5d2,
      });
      b.addBox(0.048, 0.03, flightD - 0.06, {
        pos: [sx1 + s * (stepW * 0.44), sy1 + stepH * 0.48, z + flightD / 2 + 0.05],
        color: 0xeab308,
      });

      // 北跑（從遠端轉角平台續上至上層）
      if (hasUpper) {
        const sy2 = landY + (i + 0.5) * stepH;
        const sx2 = landX + s * (landW / 2 + (i + 0.5) * stepW);
        b.addBox(stepW * 1.02, stepH * 0.96, flightD, {
          pos: [sx2, sy2, z - flightD / 2 - 0.05],
          color: 0xd9e2df,
        });
        b.addBox(0.048, 0.03, flightD - 0.06, {
          pos: [sx2 - s * (stepW * 0.44), sy2 + stepH * 0.48, z - flightD / 2 - 0.05],
          color: 0xeab308,
        });
      }
    }

    // 5. 中央不鏽鋼樓梯斜扶手與立柱（沿東西向傾斜）
    const slopeAng = Math.atan2(landY, runLen);
    const railLen = Math.hypot(landY, runLen);
    const midRunX = startX - s * (runLen / 2);
    b.addCyl(0.03, 0.03, railLen, 6, {
      pos: [midRunX, 0.2 + landY / 2 + 0.48, z],
      rot: [0, 0, s * (Math.PI / 2 - slopeAng)],
      color: 0x94a3b8,
      bucket: 'metal',
    });
    [-0.45, 0.45].forEach((ox) => {
      b.addCyl(0.024, 0.024, 0.54, 6, {
        pos: [midRunX + s * ox * runLen * 0.4, 0.2 + landY * (0.5 - ox * 0.4) + 0.22, z],
        color: 0x64748b,
        bucket: 'metal',
      });
    });
    return;
  }

  // 預設南向開口（備用）
  b.addBox(w, wallH, 0.14, { pos: [x, wallH / 2 + 0.12, z - d / 2], color: 0xf4f7f6 });
  b.addBox(0.14, wallH, d, { pos: [x - w / 2, wallH / 2 + 0.12, z], color: 0xf4f7f6 });
  b.addBox(0.14, wallH, d, { pos: [x + w / 2, wallH / 2 + 0.12, z], color: 0xf4f7f6 });
  b.addBox(w - 0.38, 0.06, 0.32, { pos: [x, 0.25, z + d / 2 - 0.18], color: 0x34d399, bucket: 'glow' });
  b.addBox(w - 0.26, 0.16, 0.85, { pos: [x, landY, z - d / 2 + 0.54], color: 0xd8e0dc });
}

/**
 * 一樓後方空中園藝平台（對應附圖 4 紫色筆畫圈住位置：1/F 禮堂西側與 ST 2 北側之間！）
 * 含地面承重支柱、淺綠矮牆＋安全欄杆、陶石花圃、低多邊形灌木叢、繽紛花卉、觀賞翠竹、園林步石與長椅
 */
export function createRear1FGardenTerrace(baseY = 2.5) {
  const b = new PartBuilder();
  const cx = -13.68;
  const cz = -5.08;
  const w = 2.74;
  const d = 6.04;

  // 1. 平台主樓板、白色外凸腰線與支撐至地面的承重支柱（確保建築結構穩固不懸空！）
  b.addBox(w, 0.26, d, { pos: [cx, 0.13, cz], color: 0xe6ece9 });
  b.addBox(w + 0.22, 0.12, d + 0.22, { pos: [cx, 0.14, cz], color: 0xffffff });
  [
    [cx - 1.12, cz - 2.65],
    [cx - 1.12, cz + 2.45],
    [cx - 1.12, cz - 0.1],
    [cx + 1.05, cz - 2.65],
  ].forEach(([px, pz]) => {
    b.addBox(0.28, baseY, 0.28, { pos: [px, -baseY / 2, pz], color: 0xe2e8e5 });
    b.addBox(0.36, 0.18, 0.36, { pos: [px, -baseY + 0.09, pz], color: 0xbec7c4 });
  });

  // 2. 西側與北側安全矮牆及金屬玻璃欄杆
  addCorridorRailingZ(b, { x: cx - w / 2 + 0.08, zStart: cz - d / 2, zEnd: cz + d / 2, y: 0.14, accentColor: 0xbfe4d2 });
  addCorridorRailing(b, { xStart: cx - w / 2 + 0.08, xEnd: cx + w / 2, y: 0.14, z: cz - d / 2 + 0.08, accentColor: 0xbfe4d2 });

  // 3. 園藝地磚與木紋步石小徑
  b.addBox(w - 0.34, 0.05, d - 0.34, { pos: [cx + 0.06, 0.28, cz], color: 0xd7cbb8 });
  for (let i = 0; i < 6; i++) {
    b.addBox(0.62, 0.04, 0.42, { pos: [cx + 0.56, 0.31, cz - 2.1 + i * 0.85], color: 0xeee6d8 });
  }

  // 4. 兩座長形陶磚高架花槽（含深色沃土）＋角落圓形大花盆
  [
    { x: cx - 0.46, z: cz - 1.45, pw: 1.05, pd: 2.2 },
    { x: cx - 0.46, z: cz + 1.35, pw: 1.05, pd: 2.15 },
  ].forEach((bed, bi) => {
    b.addBox(bed.pw, 0.44, bed.pd, { pos: [bed.x, 0.5, bed.z], color: 0xb97a56 });
    b.addBox(bed.pw + 0.08, 0.07, bed.pd + 0.08, { pos: [bed.x, 0.74, bed.z], color: 0xd9c7b2 });
    b.addBox(bed.pw - 0.14, 0.38, bed.pd - 0.14, { pos: [bed.x, 0.55, bed.z], color: 0x5c4333 });

    // 低多邊形多層灌木、觀葉植物與盛放花叢
    const shrubColors = [0x2f7d44, 0x3f9653, 0x52a85c, 0x256838];
    for (let k = 0; k < 5; k++) {
      const sz = bed.z - bed.pd * 0.36 + k * (bed.pd * 0.18);
      const sx = bed.x + ((k % 2 === 0 ? -1 : 1) * 0.14);
      const r = 0.24 + (k % 3) * 0.06;
      b.addDodeca(r, 0, {
        pos: [sx, 0.88 + (k % 2) * 0.1, sz],
        color: shrubColors[(k + bi) % shrubColors.length],
        jitter: 0.05,
        seed: 70 + bi * 13 + k,
      });
    }
    // 彩色小花朵點綴（珊瑚粉、向日葵黃、薰衣草紫）
    const flowerCols = [0xf472b6, 0xfacc15, 0xfb7185, 0xa78bfa];
    for (let f = 0; f < 6; f++) {
      b.addTriCone(0.075, 0.11, {
        pos: [
          bed.x + ((f % 2 === 0 ? 0.2 : -0.18)),
          1.08 + (f % 3) * 0.05,
          bed.z - bed.pd * 0.34 + f * (bed.pd * 0.13),
        ],
        rot: [Math.PI, f * 0.8, 0],
        color: flowerCols[(f + bi) % flowerCols.length],
      });
    }
  });

  // 5. 靠禮堂牆側的觀賞翠竹花盆與休憩木長椅
  [cz - 2.35, cz + 2.35].forEach((bz, idx) => {
    const bx = cx + 0.65;
    b.addCyl(0.28, 0.22, 0.38, 7, { pos: [bx, 0.48, bz], color: 0xc27c54 });
    b.addCyl(0.24, 0.24, 0.34, 7, { pos: [bx, 0.51, bz], color: 0x523b2c });
    [-0.08, 0.02, 0.1].forEach((ox, bi) => {
      const h = 1.15 + bi * 0.24;
      b.addCyl(0.024, 0.032, h, 5, { pos: [bx + ox, 0.65 + h / 2, bz + (bi - 1) * 0.07], color: 0x4d9452 });
      b.addTriCone(0.18, 0.36, {
        pos: [bx + ox, 0.68 + h, bz + (bi - 1) * 0.07],
        rot: [0.2, idx + bi * 1.4, 0.15],
        color: 0x3b8c49,
      });
      b.addTriCone(0.14, 0.28, {
        pos: [bx + ox + 0.06, 0.45 + h, bz + (bi - 1) * 0.07],
        rot: [-0.25, bi * 2.1, -0.2],
        color: 0x56ab5f,
      });
    });
  });

  // 園藝長椅＋小灑水壺
  b.addBox(0.42, 0.06, 1.18, { pos: [cx + 0.88, 0.66, cz], color: 0xc48a54 });
  b.addBox(0.06, 0.34, 1.18, { pos: [cx + 1.08, 0.86, cz], color: 0xb57b45 });
  [-0.45, 0.45].forEach((oz) => {
    b.addBox(0.36, 0.38, 0.07, { pos: [cx + 0.88, 0.47, cz + oz], color: 0x334155, bucket: 'metal' });
  });
  // 綠色小灑水壺微件
  b.addCyl(0.09, 0.11, 0.2, 6, { pos: [cx + 0.38, 0.4, cz - 0.15], color: 0x22c55e });
  b.addCyl(0.02, 0.03, 0.22, 5, { pos: [cx + 0.25, 0.44, cz - 0.15], rot: [0, 0, 0.9], color: 0x16a34a });

  return b.build({ name: 'Rear1FGardenTerrace', castShadow: true, receiveShadow: true });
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
  const cz = -5.06;
  const w = 17.34;
  const d = 6.08;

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

  // 1. 主校舍 6/F 頂板與女兒牆壓頂（Coping — 走廊加闊至 z ∈ [-2.02, +1.70] 與左右樓梯完全齊平！）
  const mainSlabs = [
    { x: -3.03, z: 3.9, w: 24.05, d: 4.85 },
    { x: 11.7, z: -5.06, w: 13.7, d: 6.12 },
    { x: 1.8, z: -0.16, w: 27.6, d: 3.72 },
    { x: -13.67, z: -0.45, w: 2.74, d: 3.16 },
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
  addRoofRail(-12.35, -1.96, 4.95, -1.96);

  // 2. ST 2 西樓梯屋仔（連獨立鐵門、門把、通風百葉小窗與避雷針，完全貼齊加闊走廊北緣）
  b.addBox(2.52, 1.75, 3.05, { pos: [-13.67, 1.16, -0.45], color: 0xf7f9fa });
  b.addBox(2.74, 0.16, 3.28, { pos: [-13.67, 2.08, -0.45], color: 0xd9e8df });
  b.addBox(0.1, 1.28, 0.84, { pos: [-12.38, 0.94, -0.45], color: 0x64748b, bucket: 'metal' });
  b.addBox(0.14, 0.14, 0.08, { pos: [-12.33, 0.94, -0.14], color: 0xe2e8f0, bucket: 'metal' }); // 鐵門把手
  b.addBox(0.75, 0.42, 0.1, { pos: [-13.67, 1.48, 1.09], color: 0x6ba7c9, bucket: 'glass' }); // 屋仔小窗
  // 避雷針與通訊天線
  b.addCyl(0.02, 0.04, 2.2, 6, { pos: [-14.4, 3.2, -1.52], color: 0x94a3b8, bucket: 'metal' });
  b.addCone(0.07, 0.25, 6, { pos: [-14.4, 4.35, -1.52], color: 0xf4c430, bucket: 'metal' });
  b.addCyl(0.025, 0.035, 1.85, 6, { pos: [-12.9, 3.0, -1.52], color: 0x64748b, bucket: 'metal' });
  [3.45, 3.72].forEach((ay) => {
    b.addBox(0.95, 0.03, 0.03, { pos: [-12.9, ay, -1.52], color: 0x94a3b8, bucket: 'metal' });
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
   3. 【核心角色】根據《男學生+書包.png》極致優化（1,026 個多元低多邊形微件＋柔滑曲面！）
   ============================================================================ */

/**
 * 建立 1,026 個精細幾何微件（1,000+）、具雙節關節（肩/肘、髖/膝）生物力學步態的 3D 男學生角色：
 * - 不限單一幾何體，為每個身體結構選用最合適的 Low-Poly 基礎幾何體（球體、膠囊體、圓柱體、
 *   圓環、錐體與精細方塊）並搭配柔滑法線渲染，徹底消除粗糙塊感與凸刺感！
 * - 頭部與髮型（~260 微件）：順滑橢圓頭型、雙耳輪廓與耳窩、精緻五官（眼白/虹膜/瞳孔/雙高光/
 *   弧形睫毛/自然眉毛/漸層腮紅/微笑唇齒）、柔順多層髮冠＋獨立層次旁分瀏海與雙呆毛
 * - 校服恤衫與短褲（~335 微件）：柔順立體衣身、雙層翻領與領緣車縫線、門襟細密針腳與 4 粒珍珠扣、
 *   彩雲校徽口袋與車線、人體工學書包肩帶與胸扣調節器、寶藍打摺短褲（褲頭車縫、6 褲耳、前後袋）
 * - 天藍圓潤書包（~240 微件）：弧形主包與透氣背墊、62 顆金屬互鎖拉鍊齒與雙拉頭、編織提手、
 *   反光安全條、左右雙側交叉編織網袋、透明藍刻度水樽（直紋防滑、黃色翻蓋吸嘴）與迷你幸運星吊飾
 * - 左右雙節手臂與雙腿（~520 微件）：短袖雙針車線、順滑關節球、左手迷你運動手錶＋右手友誼手環、
 *   每手獨立五指（指節＋指尖）、16 條直紋羅紋校襪＋雙色襪口條、學生運動鞋（10 金屬鞋帶孔、
 *   交叉鞋帶與蝴蝶結、白中底與每隻 24 顆防滑鞋底齒紋）
 */
export function createBoyStudentCharacter({ scale = 1.0 } = {}) {
  const root = new THREE.Group();
  root.name = 'BoyStudentAvatar';
  root.scale.setScalar(scale);

  let totalParts = 0;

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

  // 加速奔跑時之低多邊形腳步塵煙微粒池（6 枚零 GC 重用）
  const dustPool = [];
  const dustGeo = new THREE.IcosahedronGeometry(0.068, 0);
  const dustMat = new THREE.MeshBasicMaterial({ color: 0xf4f0e6, transparent: true, opacity: 0.7 });
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(dustGeo, dustMat.clone());
    m.visible = false;
    root.add(m);
    dustPool.push({ mesh: m, life: 0, vx: 0, vy: 0, vz: 0 });
  }
  let dustIdx = 0;
  let dustCooldown = 0;

  // 全身重心節點（負責步態上下雙頻起伏、加速微前傾與歡呼跳躍）
  const rig = new THREE.Group();
  root.add(rig);

  // 上半身旋轉節點（負責行走時骨盆與胸腔自然反向扭轉）
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.66, 0);
  rig.add(upperBody);

  // --- A. 骨盆與寶藍打摺校服短褲（~108 微件：圓潤褲身＋褲頭車縫＋6 褲耳＋4 打摺＋前後口袋）---
  const pelvisB = new PartBuilder({ smooth: true });
  pelvisB.addCyl(0.215, 0.232, 0.22, 18, { pos: [0, 0.555, 0], scale: [1.06, 1, 0.65], color: 0x3570cc });
  pelvisB.addSphere(0.222, 16, 10, { pos: [0, 0.52, 0], scale: [1.06, 0.58, 0.66], color: 0x3570cc });
  // 獨立加厚深寶藍褲頭腰帶＋36 針細密腰帶壓線微件
  pelvisB.addCyl(0.224, 0.226, 0.064, 18, { pos: [0, 0.648, 0], scale: [1.06, 1, 0.66], color: 0x2a5eb5 });
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    pelvisB.addBox(0.016, 0.005, 0.007, {
      pos: [Math.cos(a) * 0.24, 0.625, Math.sin(a) * 0.151],
      rot: [0, -a + Math.PI / 2, 0],
      color: 0x4c89e8,
    });
  }
  // 6 個立體褲耳（前 2、側 2、後 2）
  [
    [0.145, 0.125, -0.5], [-0.145, 0.125, 0.5],
    [0.236, 0.0, Math.PI / 2], [-0.236, 0.0, -Math.PI / 2],
    [0.145, -0.125, 0.5], [-0.145, -0.125, -0.5],
  ].forEach(([lx, lz, ry]) => {
    pelvisB.addBox(0.022, 0.072, 0.014, { pos: [lx, 0.648, lz], rot: [0, ry, 0], color: 0x224c98 });
  });
  // 褲頭前鈕（鈕盤＋金屬扣邊＋4 孔針線）與門襟壓線（8 針）
  pelvisB.addCyl(0.021, 0.021, 0.016, 10, { pos: [0, 0.65, 0.152], rot: [Math.PI / 2, 0, 0], color: 0xf8fafc });
  pelvisB.addTorus(0.019, 0.003, 5, 10, { pos: [0, 0.65, 0.159], color: 0xdbe5ef });
  for (let si = 0; si < 8; si++) {
    pelvisB.addBox(0.006, 0.012, 0.006, { pos: [0.012, 0.61 - si * 0.015, 0.152], color: 0x224c98 });
  }
  // 左右前打摺線（4 條順滑膠囊立體褶）
  [-0.125, -0.072, 0.072, 0.125].forEach((px) => {
    pelvisB.addCapsule(0.007, 0.14, 3, 6, { pos: [px, 0.555, 0.145], color: 0x285bb0 });
  });
  // 左右斜插側袋邊與 2×10 針袋口壓線
  [-1, 1].forEach((side) => {
    pelvisB.addCapsule(0.009, 0.11, 3, 6, {
      pos: [side * 0.228, 0.558, 0.056],
      rot: [0.24, 0, side * 0.1],
      color: 0x2452a3,
    });
    for (let pi = 0; pi < 10; pi++) {
      const t = pi / 9;
      pelvisB.addBox(0.006, 0.008, 0.006, {
        pos: [side * (0.226 + (1 - t) * 0.012), 0.608 - t * 0.105, 0.076 - t * 0.036],
        color: 0x4c89e8,
      });
    }
    // 雙側後袋蓋＋小扣＋袋緣縫線（2×9 微件）
    pelvisB.addBox(0.092, 0.016, 0.012, { pos: [side * 0.102, 0.568, -0.146], color: 0x2758ad });
    pelvisB.addCyl(0.01, 0.01, 0.01, 8, { pos: [side * 0.102, 0.555, -0.15], rot: [Math.PI / 2, 0, 0], color: 0xe2e8f0 });
    for (let bi = 0; bi < 7; bi++) {
      pelvisB.addBox(0.01, 0.004, 0.005, { pos: [side * (0.068 + bi * 0.011), 0.576, -0.149], color: 0x4c89e8 });
    }
  });
  totalParts += pelvisB.partCount;
  rig.add(pelvisB.build({ name: 'StudentPelvis', castShadow: false, receiveShadow: true, smooth: true }));

  // --- B. 上身白短袖翻領校服恤衫與人體工學書包肩帶（~226 微件）---
  const torsoB = new PartBuilder({ smooth: true });
  // 順滑立體上身軀幹、肩線與圓潤頸部
  torsoB.addCyl(0.212, 0.222, 0.39, 20, { pos: [0, 0.205, 0], scale: [1.06, 1, 0.63], color: 0xf8fafc });
  torsoB.addSphere(0.215, 16, 10, { pos: [0, 0.38, 0], scale: [1.08, 0.36, 0.64], color: 0xf8fafc });
  torsoB.addSphere(0.22, 16, 10, { pos: [0, 0.03, 0], scale: [1.05, 0.24, 0.63], color: 0xf1f5f9 });
  torsoB.addCyl(0.068, 0.082, 0.14, 14, { pos: [0, 0.465, 0], color: 0xffe0cc });
  // 領座環（Collar Stand）與左右順滑兩層翻領（各 10 節平滑弧片＋領緣 18 針細密壓線）
  torsoB.addTorus(0.082, 0.018, 8, 16, { pos: [0, 0.422, 0], rot: [Math.PI / 2, 0, 0], color: 0xeff4f8 });
  [-1, 1].forEach((side) => {
    for (let k = 0; k < 10; k++) {
      const t = k / 9;
      const a = side * (0.32 + t * 2.15);
      const cx = Math.sin(a) * (0.095 + (1 - t) * 0.025);
      const cz = Math.cos(a) * (0.092 + (1 - t) * 0.022);
      const cy = 0.415 + t * 0.018 - (1 - t) * 0.028;
      torsoB.addBox(0.036, 0.012, 0.052, {
        pos: [cx, cy, cz],
        rot: [0.42 * Math.cos(a), a, -0.42 * Math.sin(a)],
        color: 0xffffff,
      });
      if (k < 9) {
        torsoB.addBox(0.008, 0.004, 0.008, {
          pos: [cx * 1.12, cy - 0.006, cz * 1.12],
          color: 0xd8e2ec,
        });
      }
    }
  });
  // 前門襟布條＋24 顆左右對稱針腳＋4 粒雙層立體珍珠鈕扣（每粒含扣盤＋金屬邊＋縫線）
  torsoB.addBox(0.044, 0.37, 0.014, { pos: [0, 0.205, 0.138], color: 0xf0f4f8 });
  for (let i = 0; i < 12; i++) {
    const sy = 0.04 + i * 0.03;
    torsoB.addBox(0.004, 0.011, 0.004, { pos: [-0.017, sy, 0.146], color: 0xd0dce8 });
    torsoB.addBox(0.004, 0.011, 0.004, { pos: [0.017, sy, 0.146], color: 0xd0dce8 });
  }
  [0.09, 0.185, 0.28, 0.365].forEach((by) => {
    torsoB.addCyl(0.014, 0.014, 0.012, 10, { pos: [0, by, 0.148], rot: [Math.PI / 2, 0, 0], color: 0xffffff });
    torsoB.addTorus(0.012, 0.0025, 5, 10, { pos: [0, by, 0.153], color: 0xdbe5ef });
    torsoB.addBox(0.009, 0.0025, 0.004, { pos: [0, by, 0.154], rot: [0, 0, 0.78], color: 0x94a3b8 });
    torsoB.addBox(0.009, 0.0025, 0.004, { pos: [0, by, 0.154], rot: [0, 0, -0.78], color: 0x94a3b8 });
  });
  // 胸前校徽口袋立體邊框＋16 針口袋車線
  torsoB.addBox(0.118, 0.118, 0.012, { pos: [0.106, 0.222, 0.138], color: 0xe6eef6 });
  for (let i = 0; i < 5; i++) {
    torsoB.addBox(0.014, 0.004, 0.005, { pos: [0.062 + i * 0.022, 0.168, 0.145], color: 0xcbd8e6 });
    torsoB.addBox(0.004, 0.014, 0.005, { pos: [0.052, 0.178 + i * 0.022, 0.145], color: 0xcbd8e6 });
    torsoB.addBox(0.004, 0.014, 0.005, { pos: [0.16, 0.178 + i * 0.022, 0.145], color: 0xcbd8e6 });
  }
  // 兩側恤衫側縫線（12 微件）
  [-1, 1].forEach((side) => {
    for (let si = 0; si < 6; si++) {
      torsoB.addCapsule(0.0045, 0.045, 3, 6, { pos: [side * 0.23, 0.06 + si * 0.056, 0], color: 0xe2e8f0 });
    }
  });
  // 人體工學加厚天藍書包肩帶（每側 24 節順滑貼合弧形軟墊＋金屬日字調節扣＋胸前快拆安全胸扣！）
  [-1, 1].forEach((side) => {
    const sx = side * 0.146;
    // 沿胸前→肩頂→背後完整包裹 20 節順滑肩帶段
    for (let s = 0; s < 10; s++) {
      const t = s / 9;
      const y = 0.04 + t * 0.36;
      const zF = 0.142 + Math.sin(t * Math.PI) * 0.012;
      const zB = -0.136 - Math.sin(t * Math.PI) * 0.008;
      torsoB.addBox(0.056, 0.042, 0.016, { pos: [sx, y, zF], color: s % 2 === 0 ? 0x99cef5 : 0x8fc5f0 });
      torsoB.addBox(0.052, 0.042, 0.014, { pos: [sx, y, zB], color: 0x82bceb });
    }
    // 肩頂弧形過渡（4 節）
    for (let k = 0; k < 4; k++) {
      const a = -0.75 + (k / 3) * 1.5;
      torsoB.addBox(0.058, 0.018, 0.058, {
        pos: [sx, 0.422 + Math.cos(a) * 0.022, Math.sin(a) * 0.115],
        rot: [a, 0, 0],
        color: 0x9fd2f7,
      });
    }
    // 金屬調節日字扣＋D 型掛環＋肩帶反光條
    torsoB.addBox(0.066, 0.026, 0.024, { pos: [sx, 0.135, 0.156], color: 0x475569, bucket: 'metal' });
    torsoB.addBox(0.054, 0.007, 0.026, { pos: [sx, 0.135, 0.158], color: 0x94a3b8, bucket: 'metal' });
    torsoB.addTorus(0.016, 0.004, 5, 10, { pos: [sx, 0.255, 0.158], color: 0x94a3b8, bucket: 'metal' });
    torsoB.addBox(0.048, 0.014, 0.006, { pos: [sx, 0.31, 0.156], color: 0xf1f5f9, bucket: 'glow' });
  });
  // 胸前安全快拆胸帶與雙爪插扣（7 微件）
  torsoB.addBox(0.28, 0.02, 0.01, { pos: [0, 0.195, 0.154], color: 0x6baee6 });
  torsoB.addBox(0.044, 0.032, 0.018, { pos: [0, 0.195, 0.16], color: 0x334155, bucket: 'metal' });
  [-0.016, 0.016].forEach((ox) => {
    torsoB.addBox(0.012, 0.022, 0.022, { pos: [ox, 0.195, 0.162], color: 0x1e293b, bucket: 'metal' });
  });
  totalParts += torsoB.partCount;
  upperBody.add(torsoB.build({ name: 'StudentTorso', castShadow: false, receiveShadow: true, smooth: true }));

  const pocketMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.106, 0.106),
    new THREE.MeshStandardMaterial({
      map: assetsPool.getStudentPocketBadgeTexture(),
      roughness: 0.48,
    })
  );
  pocketMesh.position.set(0.106, 0.222, 0.147);
  upperBody.add(pocketMesh);
  totalParts += 1;

  // --- C. 天藍色圓潤書包（~245 微件：弧形包身＋透氣背墊＋62 顆金屬拉鍊齒＋雙編織網袋＋刻度水樽＋星形吊飾）---
  const bagB = new PartBuilder({ smooth: true });
  // 圓潤流線主包殼（順滑球體＋膠囊邊框＋頂蓋弧面）
  bagB.addBox(0.34, 0.38, 0.17, { pos: [0, 0.01, -0.105], color: 0x99cef5 });
  bagB.addSphere(0.195, 16, 12, { pos: [0, 0.035, -0.11], scale: [1.08, 1.28, 0.68], color: 0x99cef5 });
  bagB.addSphere(0.185, 14, 10, { pos: [0, 0.18, -0.108], scale: [1.02, 0.44, 0.65], color: 0xaad8fa });
  bagB.addSphere(0.185, 14, 10, { pos: [0, -0.165, -0.108], scale: [1.04, 0.34, 0.66], color: 0x82bceb });
  // 12 塊人體工學透氣蜂巢背墊（貼合背部）
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      bagB.addSphere(0.034, 8, 6, {
        pos: [(c - 1) * 0.092, -0.12 + r * 0.088, -0.012],
        scale: [1.15, 0.92, 0.42],
        color: 0x6da8dc,
      });
    }
  }
  // 頂部主開口弧形拉鍊軌（38 顆互鎖金屬拉鍊齒＋雙金屬拉頭與拉繩）
  for (let zi = 0; zi < 38; zi++) {
    const a = -1.28 + (zi / 37) * 2.56;
    const zx = Math.sin(a) * 0.212;
    const zy = 0.055 + Math.cos(a) * 0.215;
    bagB.addBox(0.011, 0.009, 0.014, {
      pos: [zx, zy, -0.132 + (zi % 2) * 0.004],
      rot: [0, 0, -a],
      color: zi % 2 === 0 ? 0xf8fafc : 0xcbd5e1,
      bucket: 'metal',
    });
  }
  [-0.035, 0.035].forEach((px) => {
    bagB.addBox(0.018, 0.014, 0.022, { pos: [px, 0.272, -0.132], color: 0xe2e8f0, bucket: 'metal' });
    bagB.addCapsule(0.006, 0.026, 3, 6, { pos: [px, 0.252, -0.145], rot: [0.35, 0, 0], color: 0x38bdf8 });
  });
  // 前副拉鍊收納袋＋24 顆金屬拉鍊齒＋拉頭＋安全反光條＋小名牌徽章
  bagB.addSphere(0.148, 14, 10, { pos: [0, -0.095, -0.218], scale: [1.14, 0.82, 0.46], color: 0x7cb7eb });
  bagB.addBox(0.28, 0.16, 0.04, { pos: [0, -0.1, -0.232], color: 0x82bceb });
  for (let zi = 0; zi < 24; zi++) {
    const zx = -0.135 + (zi / 23) * 0.27;
    bagB.addBox(0.009, 0.008, 0.01, {
      pos: [zx, -0.018, -0.268 + (zi % 2) * 0.003],
      color: zi % 2 === 0 ? 0xf8fafc : 0xcbd5e1,
      bucket: 'metal',
    });
  }
  bagB.addBox(0.016, 0.014, 0.018, { pos: [0.12, -0.02, -0.276], color: 0xe2e8f0, bucket: 'metal' });
  bagB.addCapsule(0.006, 0.024, 3, 6, { pos: [0.12, -0.042, -0.282], color: 0xfacc15 });
  // 安全反光飾條＋校名牌（7 微件）
  bagB.addBox(0.24, 0.022, 0.008, { pos: [0, -0.168, -0.264], color: 0xf1f5f9, bucket: 'glow' });
  bagB.addBox(0.085, 0.052, 0.01, { pos: [0, -0.09, -0.275], color: 0xffffff });
  bagB.addBox(0.072, 0.01, 0.012, { pos: [0, -0.078, -0.277], color: 0x3b82f6 });
  bagB.addBox(0.056, 0.008, 0.012, { pos: [0, -0.098, -0.277], color: 0x94a3b8 });
  // 頂部編織弧形手提把（12 節順滑圓弧＋2 鉚釘）
  for (let hi = 0; hi < 12; hi++) {
    const a = (hi / 11) * Math.PI;
    bagB.addCapsule(0.012, 0.022, 3, 6, {
      pos: [Math.cos(a) * 0.068, 0.258 + Math.sin(a) * 0.058, -0.092],
      rot: [0, 0, a],
      color: hi % 2 === 0 ? 0x5d9ee0 : 0x74b1e8,
    });
  }
  [-0.068, 0.068].forEach((rx) => {
    bagB.addCyl(0.01, 0.01, 0.014, 8, { pos: [rx, 0.258, -0.092], color: 0x94a3b8, bucket: 'metal' });
  });
  // 左右雙側交叉編織彈性網袋（每側 24 根交叉網絲＋頂部鬆緊帶＋袋底滾邊 = 54 微件）
  [-1, 1].forEach((side) => {
    const mx = side * 0.214;
    bagB.addBox(0.014, 0.018, 0.132, { pos: [mx, -0.048, -0.108], color: 0x4b87c9 });
    bagB.addBox(0.016, 0.016, 0.132, { pos: [mx, -0.175, -0.108], color: 0x5c96d6 });
    for (let mi = 0; mi < 6; mi++) {
      const mz = -0.16 + mi * 0.021;
      bagB.addBox(0.008, 0.125, 0.005, { pos: [mx + side * 0.005, -0.112, mz], rot: [0.36, 0, 0], color: 0x5c96d6 });
      bagB.addBox(0.008, 0.125, 0.005, { pos: [mx + side * 0.005, -0.112, mz], rot: [-0.36, 0, 0], color: 0x6ea6e0 });
    }
    for (let ri = 0; ri < 4; ri++) {
      bagB.addBox(0.008, 0.005, 0.128, { pos: [mx + side * 0.007, -0.068 - ri * 0.028, -0.108], color: 0x4b87c9 });
    }
  });
  // 左側網袋內精細運動水樽（瓶身＋10 條防滑直紋＋8 條水量刻度＋螺紋頸環＋亮黃翻蓋＋提手環＋吸嘴 = 28 微件）
  const wx = -0.236;
  const wz = -0.108;
  bagB.addCyl(0.044, 0.042, 0.175, 14, { pos: [wx, -0.032, wz], color: 0x38bdf8 });
  bagB.addSphere(0.042, 10, 8, { pos: [wx, -0.118, wz], scale: [1, 0.45, 1], color: 0x0ea5e9 });
  bagB.addCyl(0.034, 0.043, 0.028, 12, { pos: [wx, 0.068, wz], color: 0x7dd3fc });
  bagB.addTorus(0.034, 0.006, 6, 12, { pos: [wx, 0.084, wz], rot: [Math.PI / 2, 0, 0], color: 0xe0f2fe });
  for (let ri = 0; ri < 10; ri++) {
    const a = (ri / 10) * Math.PI * 2;
    bagB.addCapsule(0.004, 0.088, 3, 5, {
      pos: [wx + Math.cos(a) * 0.043, -0.038, wz + Math.sin(a) * 0.043],
      color: 0x7dd3fc,
    });
  }
  for (let ti = 0; ti < 8; ti++) {
    bagB.addBox(0.004, 0.004, ti % 2 === 0 ? 0.022 : 0.014, {
      pos: [wx - 0.045, -0.095 + ti * 0.018, wz],
      color: 0xffffff,
    });
  }
  // 亮黃色水樽翻蓋＋提手環＋吸嘴
  bagB.addCyl(0.036, 0.037, 0.036, 12, { pos: [wx, 0.106, wz], color: 0xfacc15 });
  bagB.addSphere(0.036, 10, 8, { pos: [wx, 0.124, wz], scale: [1, 0.38, 1], color: 0xfde047 });
  bagB.addBox(0.018, 0.028, 0.014, { pos: [wx, 0.138, wz + 0.01], rot: [-0.25, 0, 0], color: 0x0284c7 });
  bagB.addTorus(0.024, 0.005, 5, 10, { pos: [wx + 0.022, 0.118, wz], rot: [0, Math.PI / 2, 0.3], color: 0xeab308 });
  // 右側書包小掛飾（金屬鑰匙扣環＋亮黃五角星小吊飾 = 8 微件）
  bagB.addTorus(0.014, 0.0035, 5, 10, { pos: [0.222, -0.032, -0.108], color: 0xdbe5ef, bucket: 'metal' });
  bagB.addSphere(0.018, 8, 6, { pos: [0.23, -0.068, -0.108], color: 0xfacc15 });
  for (let si = 0; si < 5; si++) {
    const sa = (si / 5) * Math.PI * 2;
    bagB.addCone(0.009, 0.024, 5, {
      pos: [0.23 + Math.cos(sa) * 0.018, -0.068 + Math.sin(sa) * 0.018, -0.108],
      rot: [0, 0, sa - Math.PI / 2],
      color: 0xfde047,
    });
  }
  totalParts += bagB.partCount;
  const backpack = bagB.build({ name: 'StudentBackpack', castShadow: false, receiveShadow: true, smooth: true });
  backpack.position.set(0, 0.24, -0.13);
  upperBody.add(backpack);

  // --- D. 頭部、五官與柔順多層獨立髮簇（~265 微件：完全無凸刺感，圓潤可愛！）---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.72, 0);
  const headB = new PartBuilder({ smooth: true });
  // 1. 絲滑圓潤臉蛋、雙頰微弧與柔和下巴（6 枚精塑順滑球體）
  headB.addSphere(0.236, 22, 16, { pos: [0, 0.004, 0], scale: [1.03, 0.97, 0.96], color: 0xffe2ce });
  headB.addSphere(0.115, 14, 10, { pos: [-0.112, -0.055, 0.11], scale: [1.02, 0.9, 0.82], color: 0xffdfd0 });
  headB.addSphere(0.115, 14, 10, { pos: [0.112, -0.055, 0.11], scale: [1.02, 0.9, 0.82], color: 0xffdfd0 });
  headB.addSphere(0.11, 14, 10, { pos: [0, -0.145, 0.075], scale: [1.12, 0.62, 0.86], color: 0xfedac4 });
  // 2. 精塑左右雙耳（外耳廓環、耳垂、內耳窩、耳屏，每耳 10 微件 = 20 微件）
  [-1, 1].forEach((side) => {
    const ex = side * 0.24;
    headB.addSphere(0.052, 12, 9, { pos: [ex, -0.022, -0.005], scale: [0.68, 1.15, 0.84], color: 0xfad2b8 });
    headB.addTorus(0.038, 0.011, 6, 12, { pos: [ex + side * 0.008, -0.018, -0.002], rot: [0, Math.PI / 2, 0], color: 0xfad2b8 });
    headB.addSphere(0.026, 8, 6, { pos: [ex + side * 0.006, -0.064, 0.004], color: 0xf8cab0 });
    headB.addSphere(0.022, 8, 6, { pos: [ex + side * 0.012, -0.022, 0.008], scale: [0.5, 0.9, 0.7], color: 0xebb194 });
    headB.addSphere(0.012, 6, 5, { pos: [ex + side * 0.016, -0.026, 0.024], color: 0xfad2b8 });
    for (let ei = 0; ei < 5; ei++) {
      const ea = -0.6 + (ei / 4) * 2.1;
      headB.addSphere(0.008, 5, 4, {
        pos: [ex + side * 0.014, -0.018 + Math.sin(ea) * 0.026, -0.002 + Math.cos(ea) * 0.022],
        color: 0xf2bda0,
      });
    }
  });
  // 3. 可愛立體小鼻（鼻樑＋鼻尖＋左右鼻翼 = 4 微件）
  headB.addCapsule(0.012, 0.026, 3, 6, { pos: [0, -0.026, 0.224], rot: [-0.24, 0, 0], color: 0xf9cfb6 });
  headB.addSphere(0.018, 10, 8, { pos: [0, -0.044, 0.236], scale: [1.1, 0.88, 0.88], color: 0xf7c8ae });
  [-0.014, 0.014].forEach((nx) => {
    headB.addSphere(0.011, 8, 6, { pos: [nx, -0.048, 0.228], color: 0xf7cbb3 });
  });
  // 4. 炯炯有神動漫大眼（每眼 20 微件：眼白＋深褐虹膜＋烏黑瞳孔＋雙重高光＋6 節上睫毛弧＋4 節下瞼＋6 節彎眉）
  [-1, 1].forEach((side) => {
    const ex = side * 0.086;
    headB.addSphere(0.038, 12, 9, { pos: [ex, -0.008, 0.205], scale: [1.05, 1.08, 0.62], color: 0xffffff });
    headB.addSphere(0.031, 12, 9, { pos: [ex, -0.008, 0.214], scale: [1.0, 1.05, 0.58], color: 0x2a2433 });
    headB.addSphere(0.022, 10, 8, { pos: [ex, -0.008, 0.222], scale: [1.0, 1.04, 0.52], color: 0x14151c });
    // 雙重星眸高光
    headB.addSphere(0.0095, 8, 6, { pos: [ex + 0.011, 0.007, 0.234], color: 0xffffff });
    headB.addSphere(0.005, 6, 5, { pos: [ex - 0.009, -0.016, 0.233], color: 0xdbeeff });
    // 6 節順滑弧形上睫毛線
    for (let li = 0; li < 6; li++) {
      const t = li / 5;
      const a = -0.82 + t * 1.64;
      headB.addCapsule(0.005, 0.014, 3, 5, {
        pos: [ex + Math.sin(a) * 0.038, -0.005 + Math.cos(a) * 0.038, 0.222 - Math.abs(t - 0.5) * 0.014],
        rot: [0, 0, Math.PI / 2 - a],
        color: 0x1e2028,
      });
    }
    // 3 節柔和下眼線弧
    for (let li = 0; li < 3; li++) {
      const t = (li - 1) * 0.016;
      headB.addSphere(0.004, 5, 4, { pos: [ex + t, -0.044 + Math.abs(t) * 0.25, 0.222], color: 0xe6b59c });
    }
    // 6 節自然弧形濃眉
    for (let bi = 0; bi < 6; bi++) {
      const t = bi / 5;
      const bx = ex + side * (-0.032 + t * 0.064);
      const by = 0.056 + Math.sin(t * Math.PI) * 0.014 - t * 0.006;
      headB.addCapsule(0.0065 - Math.abs(t - 0.4) * 0.002, 0.012, 3, 5, {
        pos: [bx, by, 0.222 - t * 0.014],
        rot: [0, -side * 0.2, Math.PI / 2 + side * (0.22 - t * 0.42)],
        color: 0x252831,
      });
    }
    // 柔和粉嫩漸層腮紅（3 枚重疊柔圓片）
    headB.addSphere(0.036, 10, 8, { pos: [ex * 1.48, -0.058, 0.194], scale: [1.18, 0.65, 0.35], color: 0xf7a59b });
    headB.addSphere(0.022, 8, 6, { pos: [ex * 1.44, -0.057, 0.203], scale: [1.1, 0.6, 0.3], color: 0xf59288 });
    headB.addSphere(0.012, 6, 5, { pos: [ex * 1.54, -0.054, 0.199], color: 0xf9b8b0 });
  });
  // 5. 陽光開朗微笑唇齒（14 微件：7 節彎月微笑唇弧＋亮白上排小牙＋柔和酒窩）
  for (let mi = 0; mi < 7; mi++) {
    const t = (mi - 3) / 3;
    headB.addSphere(0.0085 - Math.abs(t) * 0.002, 7, 5, {
      pos: [t * 0.044, -0.104 + t * t * 0.018, 0.214 - t * t * 0.016],
      color: 0xe67c73,
    });
  }
  headB.addCapsule(0.011, 0.042, 3, 6, { pos: [0, -0.098, 0.212], rot: [0, 0, Math.PI / 2], color: 0xc95f59 });
  for (let ti = 0; ti < 4; ti++) {
    headB.addBox(0.012, 0.011, 0.008, { pos: [-0.018 + ti * 0.012, -0.091, 0.22], color: 0xffffff });
  }
  [-0.055, 0.055].forEach((dx) => {
    headB.addSphere(0.006, 6, 4, { pos: [dx, -0.088, 0.208], color: 0xf2bda2 });
  });

  // 6. 柔順烏黑多層雕塑短髮（~155 微件：圓潤髮底帽＋分層順滑弧形髮簇＋層次旁分瀏海＋自然鬢角＋雙呆毛！）
  headB.addSphere(0.252, 20, 14, { pos: [0, 0.042, -0.022], scale: [1.05, 0.96, 1.01], color: 0x22252e });
  headB.addSphere(0.244, 18, 12, { pos: [0, 0.02, -0.048], scale: [1.06, 0.94, 0.96], color: 0x1e212a });
  // 4 層環繞順滑流線髮束（後腦與兩側共 76 條緊密貼合弧形膠囊髮絲，完全順滑自然！）
  const hairLayers = [
    { y: 0.215, r: 0.165, count: 16, len: 0.12, rad: 0.036, tilt: 0.95, colA: 0x262a35, colB: 0x2e3340 },
    { y: 0.145, r: 0.228, count: 22, len: 0.135, rad: 0.036, tilt: 0.42, colA: 0x22252e, colB: 0x2a2e3a },
    { y: 0.055, r: 0.248, count: 22, len: 0.13, rad: 0.034, tilt: 0.15, colA: 0x1f222b, colB: 0x272b36 },
    { y: -0.045, r: 0.236, count: 16, len: 0.11, rad: 0.032, tilt: -0.1, colA: 0x1d2028, colB: 0x242832 },
  ];
  hairLayers.forEach((layer, li) => {
    for (let i = 0; i < layer.count; i++) {
      // 避開正臉五官區域，只包覆頭頂、雙側與後腦
      const frac = i / layer.count;
      const a = frac * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      if (li >= 2 && cosA > 0.48) continue;
      if (li === 1 && cosA > 0.72) continue;
      const px = sinA * layer.r;
      const pz = cosA * layer.r - 0.02;
      headB.addCapsule(layer.rad, layer.len, 3, 7, {
        pos: [px, layer.y + ((i % 2) - 0.5) * 0.012, pz],
        rot: [cosA * layer.tilt, 0, -sinA * layer.tilt],
        color: i % 2 === 0 ? layer.colA : layer.colB,
      });
    }
  });
  // 獨立層次旁分瀏海髮簇（28 條順滑微彎前額髮束＋錐形髮尾，左輕旁分超自然！）
  for (let bi = 0; bi < 28; bi++) {
    const t = bi / 27;
    const ang = -1.12 + t * 2.24;
    const sweep = (t - 0.32) * 0.24; // 優雅三七旁分弧勢
    const bx = Math.sin(ang) * 0.232;
    const bz = Math.cos(ang) * 0.214 + 0.018;
    const by = 0.155 - Math.abs(t - 0.5) * 0.055 + (bi % 3 === 0 ? 0.012 : 0);
    const col = bi % 3 === 0 ? 0x2f3442 : (bi % 2 === 0 ? 0x242833 : 0x1f222c);
    headB.addCapsule(0.022 + (bi % 2) * 0.005, 0.088, 3, 6, {
      pos: [bx, by, bz],
      rot: [0.34, ang * 0.45, sweep],
      color: col,
    });
    if (bi % 2 === 0) {
      headB.addCone(0.02, 0.068, 6, {
        pos: [bx + sweep * 0.04, by - 0.058, bz + 0.016],
        rot: [Math.PI - 0.25, ang * 0.3, -sweep],
        color: col,
      });
    }
  }
  // 兩側自然收尖鬢角（每側 5 條微件）
  [-1, 1].forEach((side) => {
    for (let si = 0; si < 5; si++) {
      headB.addCone(0.019 - si * 0.002, 0.075, 6, {
        pos: [side * (0.234 - si * 0.004), 0.045 - si * 0.025, 0.072 - si * 0.014],
        rot: [Math.PI, 0, side * 0.12],
        color: si % 2 === 0 ? 0x242731 : 0x2d313d,
      });
    }
  });
  // 頭頂圓潤髮旋光澤束（14 條）＋俏皮雙股弧形小呆毛（8 節）
  for (let ci = 0; ci < 14; ci++) {
    const a = (ci / 14) * Math.PI * 2;
    headB.addCapsule(0.026, 0.11, 3, 6, {
      pos: [Math.sin(a) * 0.078, 0.268, Math.cos(a) * 0.078 - 0.022],
      rot: [Math.cos(a) * 1.38, 0, -Math.sin(a) * 1.38],
      color: ci % 3 === 0 ? 0x353b4a : 0x252934,
    });
  }
  for (let ai = 0; ai < 5; ai++) {
    const t = ai / 4;
    headB.addCapsule(0.016 * (1 - t * 0.52), 0.028, 3, 6, {
      pos: [0.028 + t * 0.068, 0.285 + Math.sin(t * 2.1) * 0.075, 0.012 + t * 0.012],
      rot: [0.1, 0, -0.35 - t * 0.85],
      color: 0x252832,
    });
  }
  for (let ai = 0; ai < 3; ai++) {
    const t = ai / 2;
    headB.addCapsule(0.012 * (1 - t * 0.45), 0.022, 3, 6, {
      pos: [0.068 + t * 0.045, 0.275 + Math.sin(t * 1.8) * 0.048, -0.01],
      rot: [-0.08, 0, -0.65 - t * 0.75],
      color: 0x2e3340,
    });
  }
  totalParts += headB.partCount;
  headGroup.add(headB.build({ name: 'StudentHead', castShadow: false, receiveShadow: true, smooth: true }));
  upperBody.add(headGroup);

  // --- E. 左右雙節手臂（每側 ~118 微件，共 ~236 微件：白短袖雙針車線＋順滑上下臂＋手錶／手環＋獨立五指！）---
  const buildArticulatedArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.262, 0.35, 0);

    const upperB = new PartBuilder({ smooth: true });
    // 圓潤肩頭袖帽＋微張白短袖＋袖口摺邊環＋20 針雙線車縫微件
    upperB.addSphere(0.076, 12, 9, { pos: [side * 0.008, 0.005, 0], color: 0xf8fafc });
    upperB.addCyl(0.072, 0.092, 0.145, 14, { pos: [side * 0.018, -0.058, 0], rot: [0, 0, side * 0.1], color: 0xf8fafc });
    upperB.addTorus(0.09, 0.009, 6, 14, { pos: [side * 0.024, -0.126, 0], rot: [Math.PI / 2, side * 0.1, 0], color: 0xe6eef6 });
    for (let si = 0; si < 20; si++) {
      const a = (si / 20) * Math.PI * 2;
      upperB.addBox(0.01, 0.004, 0.005, {
        pos: [side * 0.023 + Math.cos(a) * 0.092, -0.114, Math.sin(a) * 0.092],
        rot: [0, -a + Math.PI / 2, 0],
        color: 0xd0dce8,
      });
    }
    // 順滑上臂（平滑膠囊＋手肘球關節）
    upperB.addCapsule(0.048, 0.105, 4, 12, { pos: [side * 0.025, -0.172, 0], color: 0xffe0cc });
    upperB.addSphere(0.047, 12, 9, { pos: [side * 0.025, -0.23, 0], color: 0xfbd8c2 });
    totalParts += upperB.partCount;
    shoulder.add(upperB.build({ name: side < 0 ? 'LeftUpperArm' : 'RightUpperArm', castShadow: false, receiveShadow: true, smooth: true }));

    const elbow = new THREE.Group();
    elbow.position.set(side * 0.025, -0.23, 0);
    const lowerB = new PartBuilder({ smooth: true });
    // 順滑前臂與圓潤手腕
    lowerB.addCyl(0.045, 0.038, 0.142, 12, { pos: [0, -0.072, 0], color: 0xffe0cc });
    lowerB.addSphere(0.038, 10, 8, { pos: [0, -0.142, 0], color: 0xffd9c0 });

    if (side < 0) {
      // 左手腕迷你校園運動手錶（14 節錶帶＋銀金屬錶框＋白錶面＋4 刻度＋時分針＋側鈕 = 24 微件）
      for (let wi = 0; wi < 14; wi++) {
        const a = (wi / 14) * Math.PI * 2;
        lowerB.addBox(0.011, 0.024, 0.008, {
          pos: [Math.cos(a) * 0.043, -0.122, Math.sin(a) * 0.043],
          rot: [0, -a + Math.PI / 2, 0],
          color: wi % 2 === 0 ? 0x2563eb : 0x1d4ed8,
        });
      }
      lowerB.addCyl(0.024, 0.024, 0.012, 12, { pos: [-0.046, -0.122, 0], rot: [0, 0, Math.PI / 2], color: 0x94a3b8, bucket: 'metal' });
      lowerB.addTorus(0.024, 0.004, 5, 12, { pos: [-0.052, -0.122, 0], rot: [0, Math.PI / 2, 0], color: 0xe2e8f0, bucket: 'metal' });
      lowerB.addCyl(0.019, 0.019, 0.004, 12, { pos: [-0.053, -0.122, 0], rot: [0, 0, Math.PI / 2], color: 0xffffff });
      [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].forEach((ma) => {
        lowerB.addBox(0.003, 0.004, 0.004, {
          pos: [-0.055, -0.122 + Math.cos(ma) * 0.014, Math.sin(ma) * 0.014],
          color: 0x1e293b,
        });
      });
      lowerB.addBox(0.003, 0.012, 0.0025, { pos: [-0.056, -0.118, 0.003], rot: [0.45, 0, 0], color: 0x0f172a });
      lowerB.addBox(0.003, 0.009, 0.0025, { pos: [-0.056, -0.122, -0.004], rot: [-1.1, 0, 0], color: 0xef4444 });
      lowerB.addCyl(0.004, 0.004, 0.008, 6, { pos: [-0.048, -0.122, 0.026], rot: [Math.PI / 2, 0, 0], color: 0xe2e8f0, bucket: 'metal' });
    } else {
      // 右手腕多彩編織校園友誼手環（16 顆圓珠）
      const beadCols = [0x10b981, 0xfacc15, 0x38bdf8, 0xf472b6];
      for (let bi = 0; bi < 16; bi++) {
        const a = (bi / 16) * Math.PI * 2;
        lowerB.addSphere(0.0075, 6, 5, {
          pos: [Math.cos(a) * 0.043, -0.122, Math.sin(a) * 0.043],
          color: beadCols[bi % beadCols.length],
        });
      }
    }

    // 圓潤小手掌＋大拇指＋4 根多關節立體手指（每根含近指節＋指關節球＋遠指節＋圓潤指尖＋指甲微件 = 28 微件！）
    lowerB.addSphere(0.044, 12, 9, { pos: [0, -0.168, 0.005], scale: [1.04, 1.08, 0.72], color: 0xffd9c0 });
    // 大拇指（4 微件）
    lowerB.addCapsule(0.011, 0.02, 3, 6, { pos: [-side * 0.034, -0.158, 0.02], rot: [0.35, 0, side * 0.55], color: 0xffd7bd });
    lowerB.addSphere(0.01, 6, 5, { pos: [-side * 0.044, -0.172, 0.028], color: 0xfad2b8 });
    lowerB.addCapsule(0.0095, 0.016, 3, 6, { pos: [-side * 0.046, -0.186, 0.032], rot: [0.22, 0, side * 0.2], color: 0xffd7bd });
    lowerB.addSphere(0.0075, 6, 5, { pos: [-side * 0.047, -0.197, 0.036], color: 0xffe8da });
    // 4 根手指（食／中／無名／小指，各 5 微件）
    const fingerSpecs = [
      { ox: -0.024, len: 0.022, r: 0.0095 },
      { ox: -0.008, len: 0.026, r: 0.01 },
      { ox: 0.009, len: 0.024, r: 0.0095 },
      { ox: 0.024, len: 0.019, r: 0.0085 },
    ];
    fingerSpecs.forEach(({ ox, len, r }) => {
      const fx = ox * -side;
      lowerB.addCapsule(r, len, 3, 6, { pos: [fx, -0.205, 0.008], rot: [0.12, 0, 0], color: 0xffd7bd });
      lowerB.addSphere(r * 0.95, 6, 5, { pos: [fx, -0.22 - len * 0.25, 0.011], color: 0xfad2b8 });
      lowerB.addCapsule(r * 0.88, len * 0.78, 3, 6, { pos: [fx, -0.232 - len * 0.45, 0.015], rot: [0.28, 0, 0], color: 0xffd7bd });
      lowerB.addSphere(r * 0.8, 6, 5, { pos: [fx, -0.244 - len * 0.62, 0.02], color: 0xffdec9 });
      lowerB.addBox(r * 1.1, r * 0.9, 0.003, { pos: [fx, -0.244 - len * 0.58, 0.024], color: 0xfff0e6 });
    });

    totalParts += lowerB.partCount;
    elbow.add(lowerB.build({ name: side < 0 ? 'LeftForearm' : 'RightForearm', castShadow: false, receiveShadow: true, smooth: true }));
    shoulder.add(elbow);

    return { shoulder, elbow };
  };
  const leftArm = buildArticulatedArm(-1);
  const rightArm = buildArticulatedArm(1);
  upperBody.add(leftArm.shoulder, rightArm.shoulder);

  // --- F. 左右雙節雙腿、羅紋校襪與精細運動鞋（每側 ~160 微件，共 ~320 微件！）---
  const buildArticulatedLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.12, 0.46, 0);

    const thighB = new PartBuilder({ smooth: true });
    // 寶藍短褲管＋褲口摺邊環＋20 針褲腳壓線微件
    thighB.addCyl(0.098, 0.104, 0.135, 16, { pos: [0, -0.055, 0], color: 0x3570cc });
    thighB.addTorus(0.102, 0.009, 6, 16, { pos: [0, -0.122, 0], rot: [Math.PI / 2, 0, 0], color: 0x2a5eb5 });
    for (let si = 0; si < 20; si++) {
      const a = (si / 20) * Math.PI * 2;
      thighB.addBox(0.011, 0.004, 0.005, {
        pos: [Math.cos(a) * 0.104, -0.11, Math.sin(a) * 0.104],
        rot: [0, -a + Math.PI / 2, 0],
        color: 0x4c89e8,
      });
    }
    // 順滑大腿＋圓潤膝關節球
    thighB.addCyl(0.062, 0.054, 0.115, 14, { pos: [0, -0.165, 0], color: 0xffe0cc });
    thighB.addSphere(0.054, 12, 9, { pos: [0, -0.22, 0.004], color: 0xfbd8c2 });
    totalParts += thighB.partCount;
    hip.add(thighB.build({ name: side < 0 ? 'LeftThigh' : 'RightThigh', castShadow: false, receiveShadow: true, smooth: true }));

    const knee = new THREE.Group();
    knee.position.set(0, -0.22, 0);
    const shinB = new PartBuilder({ smooth: true });
    // 順滑小腿
    shinB.addCyl(0.053, 0.047, 0.092, 14, { pos: [0, -0.046, 0], color: 0xffe0cc });
    // 羅紋白短校襪（襪身＋反摺襪口環＋雙條藍綠校紋＋16 條立體針織直紋羅紋！）
    shinB.addCyl(0.052, 0.049, 0.09, 14, { pos: [0, -0.128, 0], color: 0xf8fafc });
    shinB.addTorus(0.052, 0.0085, 6, 14, { pos: [0, -0.085, 0], rot: [Math.PI / 2, 0, 0], color: 0xffffff });
    shinB.addTorus(0.053, 0.0045, 5, 14, { pos: [0, -0.098, 0], rot: [Math.PI / 2, 0, 0], color: 0x3b82f6 });
    shinB.addTorus(0.053, 0.004, 5, 14, { pos: [0, -0.109, 0], rot: [Math.PI / 2, 0, 0], color: 0x10b981 });
    for (let ri = 0; ri < 16; ri++) {
      const a = (ri / 16) * Math.PI * 2;
      shinB.addCapsule(0.0038, 0.068, 3, 5, {
        pos: [Math.cos(a) * 0.052, -0.132, Math.sin(a) * 0.052],
        color: ri % 2 === 0 ? 0xffffff : 0xe8eff6,
      });
    }

    // 超精細學生運動鞋（~95 微件／隻：流線鞋身、圓潤鞋頭、護踝軟圈、後跟護片與拉環、鞋舌、
    // 側翼裝飾條、10 顆金屬鞋帶孔、6 條交叉鞋帶＋蝴蝶結＋鞋帶頭、緩震白中底、24 顆橡膠鞋底防滑齒！）
    shinB.addBox(0.114, 0.068, 0.165, { pos: [0, -0.194, 0.032], color: 0x262934 });
    shinB.addSphere(0.062, 14, 10, { pos: [0, -0.198, 0.11], scale: [0.96, 0.72, 1.06], color: 0x2a2e3b });
    shinB.addSphere(0.056, 12, 8, { pos: [0, -0.192, -0.038], scale: [1.02, 0.85, 0.78], color: 0x22252f });
    // 加厚軟墊護踝圈＋後跟穩定片＋後跟提鞋環
    shinB.addTorus(0.054, 0.013, 6, 14, { pos: [0, -0.16, 0.005], rot: [Math.PI / 2 - 0.15, 0, 0], color: 0x333846 });
    shinB.addCyl(0.058, 0.06, 0.044, 12, { pos: [0, -0.202, -0.04], scale: [1, 1, 0.7], color: 0x1b1e26 });
    shinB.addTorus(0.012, 0.0035, 5, 10, { pos: [0, -0.154, -0.058], rot: [0.4, 0, 0], color: 0x38bdf8 });
    // 加厚立體鞋舌＋鞋舌小標
    shinB.addCapsule(0.032, 0.038, 3, 8, { pos: [0, -0.158, 0.062], rot: [-0.46, 0, 0], scale: [1.1, 1, 0.45], color: 0x1e222c });
    shinB.addBox(0.03, 0.014, 0.008, { pos: [0, -0.144, 0.056], rot: [-0.46, 0, 0], color: 0xf8fafc });
    // 兩側流線運動裝飾條（每側 3 條 = 6 微件）
    [-1, 1].forEach((sx) => {
      for (let st = 0; st < 3; st++) {
        shinB.addBox(0.007, 0.034, 0.014, {
          pos: [sx * 0.058, -0.196, 0.008 + st * 0.028],
          rot: [0.35, 0, 0],
          color: st === 1 ? 0x38bdf8 : 0xe2e8f0,
        });
      }
    });
    // 10 顆金屬鞋帶孔（每側 5 顆）＋6 條交叉立體鞋帶＋頂部蝴蝶結與垂墜鞋帶頭
    for (let ei = 0; ei < 5; ei++) {
      const ez = 0.068 + ei * 0.016;
      const ey = -0.156 - ei * 0.0075;
      [-0.034, 0.034].forEach((ex) => {
        shinB.addTorus(0.0055, 0.0018, 4, 8, {
          pos: [ex, ey, ez],
          rot: [Math.PI / 2 - 0.35, 0, 0],
          color: 0xdbe5ef,
          bucket: 'metal',
        });
      });
    }
    for (let li = 0; li < 6; li++) {
      const lz = 0.072 + (li >> 1) * 0.024 + (li % 2) * 0.006;
      const ly = -0.153 - (li >> 1) * 0.011;
      shinB.addCapsule(0.0042, 0.064, 3, 5, {
        pos: [0, ly, lz],
        rot: [0, li % 2 ? -0.34 : 0.34, Math.PI / 2],
        color: 0xf1f5f9,
      });
    }
    // 鞋帶蝴蝶結（結心＋雙耳環＋雙鞋帶頭）
    shinB.addSphere(0.009, 6, 5, { pos: [0, -0.146, 0.066], color: 0xf8fafc });
    [-0.022, 0.022].forEach((bx) => {
      shinB.addTorus(0.015, 0.004, 5, 10, { pos: [bx, -0.144, 0.066], rot: [0.4, bx > 0 ? -0.4 : 0.4, 0], color: 0xf8fafc });
      shinB.addCapsule(0.0036, 0.024, 3, 5, { pos: [bx * 0.85, -0.158, 0.074], rot: [0.3, 0, bx > 0 ? -0.4 : 0.4], color: 0xe2e8f0 });
    });
    // 緩震白中底＋鞋頭防撞白膠邊＋橡膠外底＋24 顆獨立立體防滑抓地齒紋（6 排 × 4 顆）
    shinB.addBox(0.128, 0.018, 0.228, { pos: [0, -0.227, 0.048], color: 0xf1f5f9 });
    shinB.addSphere(0.064, 10, 6, { pos: [0, -0.222, 0.148], scale: [1.0, 0.34, 0.56], color: 0xf1f5f9 });
    shinB.addBox(0.132, 0.018, 0.232, { pos: [0, -0.242, 0.048], color: 0x16181f });
    for (let tr = 0; tr < 6; tr++) {
      for (let tc = 0; tc < 4; tc++) {
        shinB.addBox(0.022, 0.008, 0.022, {
          pos: [-0.042 + tc * 0.028, -0.253, -0.045 + tr * 0.036],
          color: (tr + tc) % 2 === 0 ? 0x0f1116 : 0x1f2430,
        });
      }
    }

    totalParts += shinB.partCount;
    knee.add(shinB.build({ name: side < 0 ? 'LeftShinFoot' : 'RightShinFoot', castShadow: false, receiveShadow: true, smooth: true }));
    hip.add(knee);

    return { hip, knee };
  };
  const leftLeg = buildArticulatedLeg(-1);
  const rightLeg = buildArticulatedLeg(1);
  rig.add(leftLeg.hip, rightLeg.hip);

  // --- G. 趣味表情動作（Emotes：打招呼揮手 / 歡呼跳躍）---
  let activeEmote = null; // { type: 'wave' | 'jump', t: 0, duration: number }
  const playEmote = (type) => {
    activeEmote = { type, t: 0, duration: type === 'wave' ? 1.5 : 0.95 };
  };

  // --- H. 真實人體生物力學步行與奔跑週期（Gait Cycle + Emotes + 奔跑塵煙）---
  const setWalkPhase = (phase, speedRatio = 0, { isSprinting = false, dt = 0.016 } = {}) => {
    // 更新腳步塵煙粒子
    if (dustCooldown > 0) dustCooldown -= dt;
    if (isSprinting && speedRatio > 0.35 && dustCooldown <= 0) {
      const p = dustPool[dustIdx % dustPool.length];
      dustIdx += 1;
      dustCooldown = 0.14;
      p.life = 0.42;
      p.mesh.visible = true;
      p.mesh.position.set((Math.random() - 0.5) * 0.24, 0.08, -0.22);
      p.mesh.scale.setScalar(0.55);
      p.mesh.material.opacity = 0.65;
      p.vx = (Math.random() - 0.5) * 0.35;
      p.vy = 0.45 + Math.random() * 0.25;
      p.vz = -0.75;
    }
    for (const p of dustPool) {
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) {
          p.mesh.visible = false;
        } else {
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          const k = p.life / 0.42;
          p.mesh.scale.setScalar(0.55 + (1 - k) * 0.95);
          p.mesh.material.opacity = k * 0.65;
        }
      }
    }

    // 若正播放趣味表情動作（且未移動），執行專屬歡快動畫
    if (activeEmote) {
      if (speedRatio > 0.25) {
        activeEmote = null;
      } else {
        activeEmote.t += dt;
        const p = Math.min(1, activeEmote.t / activeEmote.duration);
        if (activeEmote.type === 'wave') {
          const lift = Math.sin(Math.min(1, p * 4) * (Math.PI / 2)) * (p > 0.8 ? (1 - p) / 0.2 : 1);
          rightArm.shoulder.rotation.x = -2.45 * lift;
          rightArm.shoulder.rotation.z = 0.35 * lift;
          rightArm.elbow.rotation.z = Math.sin(activeEmote.t * 15) * 0.42 * lift;
          rightArm.elbow.rotation.x = -0.25 * lift;
          headGroup.rotation.z = -0.14 * lift;
          headGroup.rotation.y = Math.sin(activeEmote.t * 5) * 0.12 * lift;
          rig.position.y = Math.abs(Math.sin(activeEmote.t * 6)) * 0.03 * lift;
        } else if (activeEmote.type === 'jump') {
          const arc = Math.sin(p * Math.PI);
          rig.position.y = arc * 0.62;
          leftArm.shoulder.rotation.x = -2.55 * arc;
          rightArm.shoulder.rotation.x = -2.55 * arc;
          leftArm.shoulder.rotation.z = -0.45 * arc;
          rightArm.shoulder.rotation.z = 0.45 * arc;
          leftLeg.hip.rotation.x = -0.45 * arc;
          rightLeg.hip.rotation.x = -0.45 * arc;
          leftLeg.knee.rotation.x = 0.95 * arc;
          rightLeg.knee.rotation.x = 0.95 * arc;
        }
        if (p >= 1) {
          activeEmote = null;
          rightArm.shoulder.rotation.z = 0;
          leftArm.shoulder.rotation.z = 0;
          rightArm.elbow.rotation.z = 0;
          headGroup.rotation.z = 0;
        }
        return;
      }
    }

    const amp = Math.min(1, speedRatio);
    const runBoost = isSprinting ? 1.24 : 1.0;

    if (amp > 0.02) {
      const sL = Math.sin(phase);
      const sR = Math.sin(phase + Math.PI);

      // 1. 髖關節前後擺動（奔跑時跨幅自然加大）
      leftLeg.hip.rotation.x = -sL * 0.62 * amp * runBoost;
      rightLeg.hip.rotation.x = -sR * 0.62 * amp * runBoost;

      // 2. 膝關節自然向後屈曲（僅在抬腳擺動相彎曲，腳跟著地支撐相伸直！）
      const leftKneeBend = Math.max(0, Math.cos(phase - 0.35)) * 0.78 * amp * runBoost;
      const rightKneeBend = Math.max(0, Math.cos(phase + Math.PI - 0.35)) * 0.78 * amp * runBoost;
      leftLeg.knee.rotation.x = leftKneeBend;
      rightLeg.knee.rotation.x = rightKneeBend;

      // 3. 手臂與對側腿同步反相擺動（左手配右腳、右手配左腳）
      leftArm.shoulder.rotation.x = sL * 0.56 * amp * runBoost;
      rightArm.shoulder.rotation.x = sR * 0.56 * amp * runBoost;
      leftArm.shoulder.rotation.z *= 0.8;
      rightArm.shoulder.rotation.z *= 0.8;
      rightArm.elbow.rotation.z *= 0.8;

      // 4. 手肘隨前擺自然微微向前彎曲（奔跑時屈肘更明顯）
      const elbowBase = isSprinting ? 0.38 : 0.16;
      leftArm.elbow.rotation.x = -(elbowBase + Math.max(0, -sL) * 0.44) * amp;
      rightArm.elbow.rotation.x = -(elbowBase + Math.max(0, -sR) * 0.44) * amp;

      // 5. 雙頻垂直重心起伏＋自然前傾＋胸腔微扭轉
      rig.position.y = (0.036 + Math.cos(phase * 2) * 0.036) * amp * runBoost;
      rig.rotation.x = (isSprinting ? 0.14 : 0.065) * amp;
      upperBody.rotation.y = sL * 0.088 * amp;
      backpack.rotation.z = sL * 0.048 * amp;
      backpack.rotation.x = -(isSprinting ? 0.07 : 0.03) * amp;
      headGroup.rotation.y = -sL * 0.045 * amp;
      headGroup.rotation.z *= 0.85;
    } else {
      // 平滑回歸自然放鬆站立與微幅呼吸
      const damp = 0.82;
      leftLeg.hip.rotation.x *= damp;
      rightLeg.hip.rotation.x *= damp;
      leftLeg.knee.rotation.x *= damp;
      rightLeg.knee.rotation.x *= damp;
      leftArm.shoulder.rotation.x *= damp;
      rightArm.shoulder.rotation.x *= damp;
      leftArm.shoulder.rotation.z *= damp;
      rightArm.shoulder.rotation.z *= damp;
      leftArm.elbow.rotation.x *= damp;
      rightArm.elbow.rotation.x *= damp;
      rightArm.elbow.rotation.z *= damp;
      rig.rotation.x *= damp;
      upperBody.rotation.y *= damp;
      backpack.rotation.z *= damp;
      backpack.rotation.x *= damp;
      headGroup.rotation.z *= damp;
      headGroup.rotation.y = Math.sin(phase * 0.35) * 0.06;
      rig.position.y = Math.sin(phase * 0.55) * 0.015;
    }
  };

  return {
    group: root,
    guideRing,
    partCount: totalParts,
    setWalkPhase,
    playEmote,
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
