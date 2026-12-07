/**
 * ============================================================================
 * js/models.js — 高細節低多邊形 3D 組件工廠（Procedural Low-Poly Prefab Factory）
 * ============================================================================
 * 設計準則：
 * 1. 嚴禁以單一 BoxGeometry 代表建築、房間或家具；所有物件均由 6 至 20+ 個
 *    精巧子幾何體組合而成，並善用 `flatShading: true` 呈現低多邊形切面美感。
 * 2. 空間尺寸嚴格參照《學校圖則.pdf》（AB/5221 GP008–GP015，1m = 0.72 單位）；
 *    用室用途對應《2627學校平面圖_new.pdf》；外型與室內裝潢深度還原各室實景相片。
 * 3. 效能兼顧：透過 `BufferGeometryUtils.mergeGeometries` 依材質分組（固體頂點色、
 *    玻璃反光、金屬、發光體）合併靜態零件，並對大量重複物件（樹木、長椅、路燈、
 *    圍欄）使用 `THREE.InstancedMesh`，確保學校 iPad 與 Safari 流暢運行。
 */

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

/* ============================================================================
   共用的高細節幾何合併引擎（PartBuilder）
   ============================================================================ */
export class PartBuilder {
  constructor() {
    this.buckets = {
      solid: [], // 消光切面低多邊形（帶頂點色，flatShading: true）
      metal: [], // 霧面金屬零件（鋁窗框、欄杆、桌腳、燈柱、舞蹈把桿）
      glass: [], // 半透明微反光玻璃（窗戶、鏡牆、籃板、展櫃）
      glow: [],  // 自發光元素（電腦螢幕、LED 屏、路燈罩、宮燈）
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
  } = {}) {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    if (g.attributes.tangent) g.deleteAttribute('tangent');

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

    const specs = [
      {
        key: 'solid',
        mat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.72,
          metalness: 0.04,
          flatShading: true,
        }),
        cast: castShadow,
        recv: receiveShadow,
      },
      {
        key: 'metal',
        mat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.32,
          metalness: 0.6,
          flatShading: true,
        }),
        cast: castShadow,
        recv: receiveShadow,
      },
      {
        key: 'glass',
        mat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.1,
          metalness: 0.38,
          transparent: true,
          opacity: 0.72,
          flatShading: false,
        }),
        cast: false,
        recv: false,
      },
      {
        key: 'glow',
        mat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          emissive: 0xffffff,
          emissiveIntensity: 0.52,
          roughness: 0.25,
          metalness: 0.05,
        }),
        cast: false,
        recv: false,
      },
    ];

    for (const s of specs) {
      const list = this.buckets[s.key];
      if (!list.length) continue;
      const merged = BufferGeometryUtils.mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, s.mat);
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
   1. 校舍立體建築外觀組件（依《學校圖則.pdf》與 校舍.jpg / 校舍_2~3.jpg 精準比例）
   ============================================================================ */

/**
 * 精緻立體窗戶組件（14 個子零件）：
 * 外凸窗框(4邊) + 薄荷綠窗下飾板 + 窗台 + 頂部遮陽簷 + 內縮微反光藍灰玻璃 + 十字窗櫺 + 窗口冷氣機
 */
export function addDetailedWindowBay(b, {
  x, y, z,
  w = 2.38,
  floorH = 2.3,
  facing = 1, // +1 = 朝南 (+Z), -1 = 朝北 (-Z)
  hasAC = true,
  spandrelColor = 0xbfe4d2,
  frameColor = 0xf4f7f6,
}) {
  const dir = facing;
  const wallZ = z;
  const spandrelH = floorH * 0.34;
  const winH = floorH * 0.48;
  const topBeamH = floorH - spandrelH - winH;

  // 1. 窗下薄荷綠外牆飾板 + 外凸窗台
  b.addBox(w + 0.06, spandrelH, 0.22, { pos: [x, y + spandrelH / 2, wallZ], color: spandrelColor });
  b.addBox(w + 0.14, 0.09, 0.32, { pos: [x, y + spandrelH + 0.02, wallZ + dir * 0.05], color: 0xf7f9fa });

  // 2. 四邊外凸立體鋁質窗框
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

  // 4. 頂部外凸遮陽簷（Visor）+ 上方結構橫樑
  b.addBox(w + 0.16, 0.09, 0.38, {
    pos: [x, y + spandrelH + winH + 0.04, wallZ + dir * 0.12],
    rot: [dir * 0.1, 0, 0],
    color: 0xffffff,
  });
  b.addBox(w + 0.08, Math.max(0.16, topBeamH), 0.26, {
    pos: [x, y + spandrelH + winH + topBeamH / 2, wallZ],
    color: 0xf7f9fa,
  });

  // 5. 窗口式冷氣機與托架（呼應 校舍_2.jpg）
  if (hasAC) {
    const acX = x - w * 0.28;
    const acY = winCY - winH * 0.16;
    b.addBox(0.46, 0.3, 0.28, { pos: [acX, acY, wallZ + dir * 0.14], color: 0xe6ebea });
    b.addBox(0.36, 0.2, 0.04, { pos: [acX, acY, wallZ + dir * 0.29], color: 0x5c6b73, bucket: 'metal' });
    b.addBox(0.5, 0.04, 0.32, { pos: [acX, acY - 0.17, wallZ + dir * 0.14], color: 0x9aa8b0, bucket: 'metal' });
  }
}

/**
 * 一樓（4.3m 高樓底）禮堂／走廊高挑格柵大窗組件（含窗外分體式冷氣室外機群，對應 校舍.jpg & 校舍_2.jpg）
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
    b.addBox(0.88, 0.05, 0.4, { pos: [ux, uy - 0.3, z + 0.32], color: 0x7c8b94, bucket: 'metal' });
  }
}

/**
 * 走廊立體欄杆（底牆 + 立柱 + 半透明隔板 + 金屬圓管扶手）
 */
export function addCorridorRailing(b, { xStart, xEnd, y, z, accentColor = 0xcfe8d8 }) {
  const len = xEnd - xStart;
  const cx = (xStart + xEnd) / 2;

  b.addBox(len, 0.46, 0.16, { pos: [cx, y + 0.28, z], color: accentColor });
  b.addBox(len + 0.08, 0.07, 0.22, { pos: [cx, y + 0.53, z], color: 0xffffff });
  b.addBox(len - 0.12, 0.24, 0.05, { pos: [cx, y + 0.69, z], color: 0xbce3ed, bucket: 'glass' });
  b.addBox(len + 0.08, 0.06, 0.09, { pos: [cx, y + 0.85, z], color: 0xdbe5ea, bucket: 'metal' });

  const steps = Math.max(2, Math.round(len / 2.2));
  for (let i = 0; i <= steps; i++) {
    const px = xStart + (len * i) / steps;
    b.addBox(0.07, 0.34, 0.1, { pos: [px, y + 0.68, z], color: 0xb9c7cf, bucket: 'metal' });
  }
}

/**
 * 2/F 禮堂天台平台（FLAT ROOF，位於 1/F 大禮堂正上方、2/F 走廊後方，對應《學校圖則.pdf》SECTION S2-S2 與 校舍.jpg 左側淺綠平台）
 */
export function createHallFlatRoof(y) {
  const group = new THREE.Group();
  group.name = 'HallFlatRoof';
  group.position.y = y;
  group.userData.baseY = y;

  const b = new PartBuilder();
  // 覆蓋 1/F 禮堂（x: -12.34 → +5.0, z: -8.1 → -0.05）
  const cx = -3.67;
  const cz = -4.08;
  const w = 17.34;
  const d = 8.05;

  b.addBox(w, 0.24, d, { pos: [cx, 0.12, cz], color: 0xdce6e0 });
  // 外圍薄荷綠女兒矮牆與白頂帽（還原 校舍.jpg 最左後方薄荷綠建築頂部）
  b.addBox(w + 0.16, 0.58, 0.22, { pos: [cx, 0.42, cz - d / 2], color: 0xbfe4d2 });
  b.addBox(0.22, 0.58, d + 0.16, { pos: [cx - w / 2, 0.42, cz], color: 0xbfe4d2 });
  b.addBox(w + 0.24, 0.09, 0.28, { pos: [cx, 0.72, cz - d / 2], color: 0xffffff });
  b.addBox(0.28, 0.09, d + 0.24, { pos: [cx - w / 2, 0.72, cz], color: 0xffffff });

  // 平台上方綠色鐵絲安全圍網（校舍.jpg 左下方可見綠色安全網）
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

  // 禮堂排氣天窗與冷氣喉管微縮細節
  [-8.2, -3.6, 1.0].forEach((vx) => {
    b.addBox(1.5, 0.36, 1.1, { pos: [vx, 0.38, -4.4], color: 0xcbd5e1, bucket: 'metal' });
    b.addBox(1.62, 0.08, 1.22, { pos: [vx, 0.58, -4.4], color: 0x94a3b8, bucket: 'metal' });
  });

  group.add(b.build({ name: 'HallFlatRoofMesh' }));
  return group;
}

/**
 * 東翼正門立面、雙語校名牌樓、大門玻璃門框、階梯與藍色遮陽篷（精準還原 校舍_3.jpg 與《學校圖則.pdf》G/F）
 */
export function createEastMainEntranceLandmark() {
  const group = new THREE.Group();
  group.name = 'EastMainEntranceLandmark';

  const b = new PartBuilder();

  // 1. 東翼（G2→G1: x = 14.26 → 18.60，前探至 z = +7.35）地下雙拱門柱與百葉立面
  const baseX = 16.43;
  const faceZ = 7.28;
  [14.34, 16.25, 18.54].forEach((px) => {
    b.addBox(0.36, 2.5, 0.44, { pos: [px, 1.25, faceZ], color: 0xf7f9fa });
  });
  // 雙語校名厚橫樑
  b.addBox(4.56, 0.78, 0.5, { pos: [baseX, 2.15, faceZ + 0.05], color: 0xf8faf9 });
  // 右側銀灰金屬水平百葉格柵（校舍_3.jpg 右下角）
  b.addBox(2.0, 0.85, 0.22, { pos: [17.4, 0.44, faceZ - 0.04], color: 0xe6eae8 });
  for (let i = 0; i < 5; i++) {
    b.addBox(1.94, 0.06, 0.12, { pos: [17.4, 1.0 + i * 0.14, faceZ - 0.02], color: 0x64748b, bucket: 'metal' });
  }
  // 左側入口大門玻璃門框與迎賓台階
  b.addBox(1.62, 0.1, 0.14, { pos: [15.3, 1.76, faceZ - 0.1], color: 0x475569, bucket: 'metal' });
  b.addBox(1.48, 1.7, 0.06, { pos: [15.3, 0.88, faceZ - 0.16], color: 0x7cb3d1, bucket: 'glass' });
  b.addBox(1.95, 0.1, 0.65, { pos: [15.3, 0.06, faceZ + 0.36], color: 0xe3dcd0 });
  b.addBox(1.95, 0.1, 0.38, { pos: [15.3, 0.14, faceZ + 0.22], color: 0xeee8de });

  // 2. 中間校門（連接主樓 G4 與東翼 G2 的門廊，x = 8.94 → 14.26）
  const gateX = 11.6;
  b.addBox(5.4, 0.22, 2.5, { pos: [gateX, 2.4, 5.45], color: 0xf7f9fa });
  b.addBox(3.1, 0.12, 0.16, { pos: [gateX, 1.98, 6.25], color: 0x4b3b34, bucket: 'metal' });
  [-0.78, 0.78].forEach((ox) => {
    b.addBox(1.42, 1.92, 0.1, { pos: [gateX + ox, 0.98, 6.25], color: 0x5c463c });
    b.addBox(0.5, 0.65, 0.14, { pos: [gateX + ox, 1.32, 6.25], color: 0x8cc2db, bucket: 'glass' });
  });
  // 彩色迎賓橫額（校舍_3.jpg 中間大門上方）
  b.addBox(4.4, 0.56, 0.16, { pos: [gateX, 2.26, 6.52], color: 0x3b82c4 });
  b.addBox(4.14, 0.42, 0.2, { pos: [gateX, 2.26, 6.54], color: 0xf4b942 });

  // 3. 主翼地下正面藍色波浪遮陽雨篷（G12→G5，對應 校舍_2.jpg）
  b.addBox(18.8, 0.12, 1.35, { pos: [-3.0, 2.2, 6.82], rot: [0.18, 0, 0], color: 0x3482bf });
  for (let x = -11.6; x <= 5.8; x += 2.85) {
    b.addBox(0.07, 0.07, 1.38, { pos: [x, 2.15, 6.82], rot: [0.18, 0, 0], color: 0xdbe6ed, bucket: 'metal' });
    b.addBox(0.06, 0.55, 0.06, { pos: [x, 1.94, 6.45], rot: [-0.62, 0, 0], color: 0x94a3b8, bucket: 'metal' });
  }

  group.add(b.build({ name: 'EntranceArchitecture' }));

  // 4. 東翼雙語橫排校名招牌
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 200;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 1024, 200);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1e293b';
  ctx.font = '800 76px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText('彩 雲 聖 若 瑟 小 學', 512, 74);
  ctx.font = '700 42px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText("Choi Wan St. Joseph's Primary School", 512, 152);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const signMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4.35, 0.78),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.35 })
  );
  signMesh.position.set(baseX, 2.15, faceZ + 0.32);
  group.add(signMesh);

  return group;
}

/**
 * 高細節天台微縮設施（依《學校圖則.pdf》GP011 & GP015 ELEVATION E2）：
 * - 主校舍天台（y = 17.10）：太陽能板陣列、ST 2 樓梯天台機房、安全綠網、花槽
 * - 東翼新翼頂層（y = 17.10 → 19.60，比主樓高出一整層！還原 校舍_2.jpg 右側高聳東翼！）
 *   內含 Staff Common Room 外觀＋頂層上蓋儲水缸群（27,000L 消防缸 + 5,000L 沖廁／食水缸）
 */
export function createDetailedRooftop(mainRoofY) {
  const group = new THREE.Group();
  group.name = 'RoofGroup';
  group.position.y = mainRoofY;
  group.userData.baseY = mainRoofY;

  const b = new PartBuilder();

  // 1. 主校舍 6/F 頂板與女兒牆（主前翼 G13→G4 + 後翼 G5.6→G1 + 連廊）
  const mainSlabs = [
    { x: -3.03, z: 3.9, w: 24.05, d: 4.85 },  // 主教學前翼
    { x: 11.7, z: -4.85, w: 13.7, d: 6.6 },   // 後翼核心（x01/x02 + ST1）
    { x: 1.8, z: 0.75, w: 26.8, d: 2.0 },     // 貫通走廊頂板
    { x: -13.65, z: -0.3, w: 2.8, d: 4.2 },   // ST 2 西樓梯塔頂板
  ];
  mainSlabs.forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.28, d, { pos: [x, 0.14, z], color: 0xe3eae7 });
    b.addBox(w + 0.26, 0.14, d + 0.26, { pos: [x, 0.3, z], color: 0xffffff });
  });
  // 主樓四周白色高女兒牆（ELEVATION E2 標示 1250mm 女兒牆）
  b.addBox(24.1, 0.85, 0.22, { pos: [-3.03, 0.56, 6.22], color: 0xf7f9fa });
  b.addBox(0.22, 0.85, 4.9, { pos: [-14.98, 0.56, 3.9], color: 0xf7f9fa });
  b.addBox(0.22, 0.85, 4.9, { pos: [8.94, 0.56, 3.9], color: 0xf7f9fa });

  // 2. 主天台綠色鋼管安全圍欄（呼應 校舍.jpg 屋頂圍網）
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

  // 3. ST 2 西樓梯天台機房（GP011 ROOF PLAN 右上角）
  b.addBox(2.55, 1.75, 3.9, { pos: [-13.65, 1.16, -0.3], color: 0xf7f9fa });
  b.addBox(2.78, 0.16, 4.12, { pos: [-13.65, 2.08, -0.3], color: 0xd9e8df });
  b.addBox(0.1, 1.25, 0.82, { pos: [-12.35, 0.92, -0.3], color: 0x64748b, bucket: 'metal' });

  // 4. 太陽能光電板陣列（4 組，置於主教學翼天台）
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

  // 5. 【關鍵建築還原】東翼新翼頂層（7/F Staff Common Room，高出主樓一整層，完全符合 GP015 ELEVATION E2 與 校舍_2.jpg！）
  const annexH = 2.45;
  const ax = 16.43;
  const az = 4.45;
  const aw = 4.46;
  const ad = 5.85;
  // 底板與頂板
  b.addBox(aw, 0.24, ad, { pos: [ax, 0.12, az], color: 0xeef2f0 });
  b.addBox(aw + 0.26, 0.24, ad + 0.26, { pos: [ax, annexH + 0.12, az], color: 0xffffff });
  // 東翼頂層白色外框與薄荷綠牆板
  b.addBox(aw, annexH, ad - 0.2, { pos: [ax, annexH / 2, az], color: 0xf7f9fa });
  b.addBox(0.32, 1.25, 3.6, { pos: [ax + aw / 2 - 0.04, 1.05, az], color: 0xd5eadc });
  // 南面高窗（對應 校舍_2.jpg 與 ELEVATION E2 東翼頂層窗）
  addDetailedWindowBay(b, { x: ax - 1.02, y: 0.08, z: az + ad / 2 - 0.06, w: 1.86, floorH: annexH - 0.1, facing: 1, hasAC: false });
  addDetailedWindowBay(b, { x: ax + 1.02, y: 0.08, z: az + ad / 2 - 0.06, w: 1.86, floorH: annexH - 0.1, facing: 1, hasAC: false });
  // 西側 New Balcony 連廊（接回 ST 1 樓梯塔）
  b.addBox(1.85, 0.22, 5.4, { pos: [13.25, 0.12, 4.4], color: 0xf2f4f2 });
  b.addBox(1.85, 0.22, 5.4, { pos: [13.25, annexH + 0.12, 4.4], color: 0xffffff });
  addCorridorRailing(b, { xStart: 12.4, xEnd: 14.2, y: 0.12, z: 7.05, accentColor: 0xd0ead9 });
  // 東翼天台安全綠網
  addRoofRail(ax - aw / 2 + 0.1, az + ad / 2 - 0.1, ax + aw / 2 - 0.1, az + ad / 2 - 0.1, annexH);
  addRoofRail(ax + aw / 2 - 0.1, az - ad / 2 + 0.1, ax + aw / 2 - 0.1, az + ad / 2 - 0.1, annexH);

  // ST 1 樓梯塔上延至東翼屋頂 + 儲水缸房（GP011 & GP013 UPPER ROOF: 27000L 消防缸 + 5000L 食水／沖廁缸！）
  b.addBox(3.75, annexH + 0.2, 4.4, { pos: [16.55, (annexH + 0.2) / 2, -2.2], color: 0xf7f9fa });
  b.addBox(3.96, 0.2, 4.62, { pos: [16.55, annexH + 0.3, -2.2], color: 0xe3eae7 });
  // 大型不鏽鋼／石屎消防水缸（27,000L）＋兩座 5,000L 圓柱水塔
  b.addBox(2.2, 1.35, 1.85, { pos: [16.2, annexH + 1.05, -2.35], color: 0xdbe5e8, bucket: 'metal' });
  b.addBox(2.32, 0.12, 1.98, { pos: [16.2, annexH + 1.76, -2.35], color: 0xbacbd1, bucket: 'metal' });
  [[-1.25, -3.5], [-1.25, -1.9]].forEach(([ox, oz]) => {
    const tx = 15.6 + ox;
    b.addCyl(0.56, 0.58, 1.25, 10, { pos: [tx, annexH + 0.96, oz], color: 0xcfe0e5, bucket: 'metal' });
    b.addCone(0.6, 0.28, 10, { pos: [tx, annexH + 1.7, oz], color: 0xb0c6cd, bucket: 'metal' });
  });

  // 6. 後翼天台分體冷氣室外機與生態花槽
  [[7.2, -3.2], [8.5, -3.2], [9.8, -3.2], [11.1, -3.2]].forEach(([ax2, az2]) => {
    b.addBox(0.86, 0.12, 0.58, { pos: [ax2, 0.34, az2], color: 0xbec7c4 });
    b.addBox(0.8, 0.62, 0.48, { pos: [ax2, 0.72, az2], color: 0xf1f5f4 });
    b.addCyl(0.22, 0.22, 0.05, 10, { pos: [ax2 - 0.1, 0.72, az2 + 0.24], rot: [Math.PI / 2, 0, 0], color: 0x374151, bucket: 'metal' });
  });
  [{ x: 9.2, z: -6.2, w: 4.8, d: 1.45 }].forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.36, d, { pos: [x, 0.46, z], color: 0xa97851 });
    b.addBox(w - 0.24, 0.32, d - 0.24, { pos: [x, 0.5, z], color: 0x6b503b });
    for (let ox = -w * 0.36; ox <= w * 0.36; ox += 0.78) {
      b.addDodeca(0.32, 0, { pos: [x + ox, 0.84, z + ((ox * 11) % 0.16)], color: 0x56a664 });
      b.addIco(0.2, 0, { pos: [x + ox + 0.14, 0.98, z - 0.08], color: 0x7bc777 });
    }
  });

  group.add(b.build({ name: 'RooftopDetails' }));
  return group;
}

/* ============================================================================
   2. 用室內部高細節微縮家具工廠（完全依照各用室真實相片還原！）
   ============================================================================ */

/**
 * 單組多零件學生桌椅（還原 classroom-standard.webp：草綠桌面 + 金屬腳 + 綠色椅子）
 */
function addStudentDeskAndChair(b, x, z, {
  deskTopColor = 0x9ed462,
  chairColor = 0x7cb844,
  rotY = 0,
} = {}) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);

  b.addBox(0.68, 0.055, 0.44, { pos: [x, 0.76, z], rot: [0, rotY, 0], color: deskTopColor });
  b.addBox(0.56, 0.08, 0.32, { pos: [x, 0.68, z], rot: [0, rotY, 0], color: 0x7f8c96, bucket: 'metal' });
  [[-0.28, -0.16], [0.28, -0.16], [-0.28, 0.16], [0.28, 0.16]].forEach(([lx, lz]) => {
    const px = x + lx * cos - lz * sin;
    const pz = z + lx * sin + lz * cos;
    b.addBox(0.04, 0.36, 0.04, { pos: [px, 0.56, pz], color: 0x64748b, bucket: 'metal' });
  });

  const cx = x - 0.3 * sin;
  const cz = z + 0.3 * cos;
  b.addBox(0.32, 0.045, 0.3, { pos: [cx, 0.58, cz], rot: [0, rotY, 0], color: chairColor });
  const bx = x - 0.43 * sin;
  const bz = z + 0.43 * cos;
  b.addBox(0.32, 0.24, 0.045, { pos: [bx, 0.72, bz], rot: [0, rotY, 0], color: chairColor });
  [-0.12, 0.12].forEach((ox) => {
    const px = cx + ox * cos;
    const pz = cz + ox * sin;
    b.addBox(0.035, 0.2, 0.24, { pos: [px, 0.48, pz], rot: [0, rotY, 0], color: 0x64748b, bucket: 'metal' });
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

  // 301–302 圖書館專屬：書架端頭可愛綠色小樹造型裝飾板（3f-301-library.webp）
  if (withTreeEnd) {
    const [tx, tz] = toW(0.8, 0.02);
    b.addBox(0.06, 0.45, 0.16, { pos: [tx, 0.65, tz], rot: [0, rotY, 0], color: 0x8b5a2b });
    b.addIco(0.28, 0, { pos: [tx, 1.12, tz], color: 0x66bb6a });
    b.addIco(0.2, 0, { pos: [tx, 1.32, tz], color: 0x8bc34a });
  }

  const bookPalette = [0xe76f51, 0x2a9d8f, 0xe9c46a, 0x457b9d, 0xf4a261, 0x8367c7, 0x52b788];
  [0.58, 0.92, 1.26].forEach((rowY, rIdx) => {
    for (let i = 0; i < 6; i++) {
      const lx = -0.54 + i * 0.21;
      const bh = 0.22 + ((i + rIdx) % 3) * 0.035;
      const [px, pz] = toW(lx, 0.03);
      b.addBox(0.13, bh, 0.22, {
        pos: [px, rowY - (0.28 - bh) / 2, pz],
        rot: [0, rotY, i === 5 ? 0.16 : 0],
        color: bookPalette[(i * 2 + rIdx * 3) % bookPalette.length],
      });
    }
  });
}

function addDesktopPC(b, x, y, z, rotY = 0) {
  b.addBox(0.22, 0.03, 0.16, { pos: [x, y + 0.02, z], rot: [0, rotY, 0], color: 0x334155, bucket: 'metal' });
  b.addBox(0.045, 0.14, 0.045, { pos: [x, y + 0.1, z - 0.03], rot: [0, rotY, 0], color: 0x475569, bucket: 'metal' });
  b.addBox(0.42, 0.26, 0.045, { pos: [x, y + 0.24, z - 0.03], rot: [0, rotY, 0], color: 0x1e293b });
  b.addBox(0.36, 0.21, 0.055, { pos: [x, y + 0.24, z - 0.02], rot: [0, rotY, 0], color: 0x38bdf8, bucket: 'glow' });
  b.addBox(0.3, 0.025, 0.11, { pos: [x, y + 0.02, z + 0.14], rot: [0, rotY, 0], color: 0x475569 });
}

function add3DPrinter(b, x, y, z) {
  b.addBox(0.48, 0.09, 0.44, { pos: [x, y + 0.045, z], color: 0x1e293b });
  // 封閉式黑色機殼框架（還原 4f-404-steam-room.webp 靠窗整排黑框 3D 打印機）
  [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]].forEach(([ox, oz]) => {
    b.addBox(0.05, 0.46, 0.05, { pos: [x + ox, y + 0.3, z + oz], color: 0x1e293b, bucket: 'metal' });
  });
  b.addBox(0.48, 0.05, 0.44, { pos: [x, y + 0.54, z], color: 0x1e293b });
  b.addBox(0.34, 0.04, 0.3, { pos: [x, y + 0.12, z], color: 0x94a3b8, bucket: 'metal' });
  b.addBox(0.11, 0.11, 0.11, { pos: [x, y + 0.33, z], color: 0x0ea5e9 });
  b.addBox(0.09, 0.09, 0.09, { pos: [x, y + 0.19, z], color: 0x34d399, bucket: 'glow' });
}

/**
 * 程式化 Canvas 地板紋理：有蓋操場紅磚四線跑道（還原 gf-covered-playground.webp）
 */
function createCoveredPlaygroundTrackMesh(w, d) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#8b4538';
  ctx.fillRect(0, 0, 512, 512);

  // 4 條亮黃色跑道邊線與白色號碼 1, 2, 3, 4
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 6;
  const padX = 48;
  const padY = 44;
  const trackW = 512 - padX * 2;
  const trackH = 512 - padY * 2;
  ctx.strokeRect(padX, padY, trackW, trackH);

  const laneH = trackH / 4;
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 1; i < 4; i++) {
    const ly = padY + i * laneH;
    ctx.beginPath();
    ctx.moveTo(padX, ly);
    ctx.lineTo(padX + trackW, ly);
    ctx.stroke();
  }
  // 起跑橫線
  ctx.beginPath();
  ctx.moveTo(padX + 78, padY);
  ctx.lineTo(padX + 78, padY + trackH);
  ctx.stroke();

  for (let i = 0; i < 4; i++) {
    ctx.fillText(String(i + 1), padX + 42, padY + (i + 0.5) * laneH);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.5, d - 0.5),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.44;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 程式化 Canvas 地板紋理：一樓大禮堂實木羽毛球場地板（還原 1f-hall.webp）
 */
function createHallBadmintonFloorMesh(w, d) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#cfa876';
  ctx.fillRect(0, 0, 512, 384);

  // 細緻實木條紋
  ctx.strokeStyle = 'rgba(130, 88, 42, 0.16)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 384; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // 白色標準羽毛球場線（置於舞台右側場地）
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  const cx = 148;
  const cy = 44;
  const cw = 320;
  const ch = 296;
  ctx.strokeRect(cx, cy, cw, ch);
  ctx.strokeRect(cx + 18, cy + 16, cw - 36, ch - 32);
  // 中線與發球線
  ctx.beginPath();
  ctx.moveTo(cx + cw / 2, cy);
  ctx.lineTo(cx + cw / 2, cy + ch);
  ctx.moveTo(cx + cw / 2 - 42, cy);
  ctx.lineTo(cx + cw / 2 - 42, cy + ch);
  ctx.moveTo(cx + cw / 2 + 42, cy);
  ctx.lineTo(cx + cw / 2 + 42, cy + ch);
  ctx.moveTo(cx, cy + ch / 2);
  ctx.lineTo(cx + cw / 2 - 42, cy + ch / 2);
  ctx.moveTo(cx + cw / 2 + 42, cy + ch / 2);
  ctx.lineTo(cx + cw, cy + ch / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.5, d - 0.5),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.52 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.44;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 依據用室資料建立專屬的多組件低多邊形室內家具群組（深度還原所有實景相片！）
 */
export function createRoomInteriorFurniture(room) {
  const b = new PartBuilder();
  const { w, d } = room.bounds;

  // --- 1. G/F 有蓋操場（還原 gf-covered-playground.webp：四線紅磚跑道 + LED 顯示台 + 長椅）---
  if (room.id === 'gf-covered-playground') {
    const group = new THREE.Group();
    group.name = `Interior_${room.id}`;
    group.add(createCoveredPlaygroundTrackMesh(w, d));

    // 北側 LED 顯示幕小舞台（「全日制上課」螢幕 + 兩側喇叭 + 白色長凳）
    b.addBox(2.8, 0.26, 1.05, { pos: [0, 0.55, -d / 2 + 0.9], color: 0xbac4cc });
    b.addBox(1.85, 1.05, 0.1, { pos: [0, 1.28, -d / 2 + 0.55], color: 0x1e293b });
    b.addBox(1.68, 0.88, 0.12, { pos: [0, 1.28, -d / 2 + 0.57], color: 0x7dd3fc, bucket: 'glow' });
    // 兩側長凳與藍色保護柱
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

  // --- 2. G/F 正門及詢問處（還原 gf-main-entrance.webp：聖若瑟像壁龕 + 玻璃獎盃櫃 + 弧形詢問處 + 兩座膠囊展柱）---
  if (room.id === 'gf-main-entrance') {
    // 左側米色直條飾面主牆 + 中央聖若瑟像壁龕 + 兩側玻璃獎盃櫃
    const wx = -1.8;
    const wz = -d / 2 + 0.72;
    b.addBox(4.4, 1.55, 0.42, { pos: [wx, 1.18, wz], color: 0xe6dfd3 });
    // 聖若瑟像基座與塑像（低多邊形暖金袍塑像）
    b.addBox(0.68, 0.68, 0.46, { pos: [wx, 0.76, wz + 0.1], color: 0xf3eee6 });
    b.addCyl(0.14, 0.2, 0.65, 8, { pos: [wx, 1.42, wz + 0.12], color: 0x8b5a2b });
    b.addIco(0.14, 1, { pos: [wx, 1.82, wz + 0.12], color: 0xf2cfb3 });
    // 兩側玻璃獎盃展櫃與金色獎盃
    [-1.25, 1.25].forEach((ox) => {
      b.addBox(1.15, 1.35, 0.46, { pos: [wx + ox, 1.12, wz + 0.08], color: 0xcce6f4, bucket: 'glass' });
      [-0.32, 0, 0.32].forEach((tx) => {
        b.addCyl(0.08, 0.05, 0.26, 7, { pos: [wx + ox + tx, 1.28, wz + 0.08], color: 0xf4c430, bucket: 'metal' });
        b.addCyl(0.07, 0.04, 0.22, 7, { pos: [wx + ox + tx, 0.88, wz + 0.08], color: 0xeab308, bucket: 'metal' });
      });
    });
    // 兩座圓潤直立彩色展柱（藍與薄荷綠「堅毅／明辨是非」充氣展柱）
    b.addCyl(0.34, 0.34, 0.92, 10, { pos: [wx - 1.3, 0.88, wz + 0.85], color: 0x7ab8e8 });
    b.addCyl(0.32, 0.32, 0.88, 10, { pos: [wx + 1.3, 0.86, wz + 0.85], color: 0x8ad6c2 });
    // 右側弧形淺灰詢問處櫃檯 + 主題橫額背牆 + 電腦
    const rx = 2.15;
    const rz = -0.6;
    b.addBox(2.9, 0.78, 0.68, { pos: [rx, 0.8, rz], color: 0xbac3cc });
    b.addBox(3.0, 0.08, 0.78, { pos: [rx, 1.2, rz], color: 0xe6d9b8 });
    b.addBox(3.2, 1.28, 0.14, { pos: [rx, 1.06, rz - 1.35], color: 0x3b82c4 });
    b.addBox(2.9, 0.96, 0.18, { pos: [rx, 1.08, rz - 1.33], color: 0xf4c430 });
    addDesktopPC(b, rx - 0.5, 1.24, rz, 0);
    // 綠色訪客椅
    b.addBox(0.38, 0.34, 0.38, { pos: [rx + 1.65, 0.6, rz + 0.8], color: 0x4ca64c });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 3. G/F 家長資源室（還原 gf-parent-resource.webp：薄荷綠門 + 黑板投映幕 + 多彩方格收納櫃 + 木桌）---
  if (room.id === 'gf-parent-resource') {
    // 綠色黑板與上方白色投映幕盒
    b.addBox(2.3, 0.92, 0.08, { pos: [-0.4, 1.18, -d / 2 + 0.42], color: 0x1e5638 });
    b.addBox(1.8, 0.14, 0.14, { pos: [-0.4, 1.72, -d / 2 + 0.48], color: 0xf1f5f9 });
    // 右側薄荷綠大門標記
    b.addBox(0.82, 1.45, 0.1, { pos: [1.3, 1.12, -d / 2 + 0.44], color: 0x7cd6c4 });
    // 右牆多彩方格木書櫃（藍／綠／黃／紅分格）
    b.addBox(0.46, 1.45, 2.2, { pos: [w / 2 - 0.55, 1.12, 0.4], color: 0x9c6d44 });
    [0x2563eb, 0x16a34a, 0xeab308, 0xef4444].forEach((c, i) => {
      b.addBox(0.4, 0.28, 0.46, { pos: [w / 2 - 0.58, 0.68 + (i % 2) * 0.42, -0.35 + i * 0.5], color: c });
    });
    // 溫馨原木會議桌＋兩張椅
    b.addBox(1.7, 0.08, 1.05, { pos: [-0.4, 0.82, 0.65], color: 0xd4a36a });
    [[-0.72, 0.22], [0.72, 0.22], [-0.72, 1.08], [0.72, 1.08]].forEach(([px, pz]) => {
      b.addBox(0.06, 0.4, 0.06, { pos: [-0.4 + px, 0.6, pz], color: 0x64748b, bucket: 'metal' });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 4. G/F 祈禱室（還原 gf-prayer-room.webp：白磚十字架祭台 + 粉彩小圓凳 + 聖人畫像木隔牆 + 彩虹抱枕長椅）---
  if (room.id === 'gf-prayer-room') {
    // 白色磚紋主牆與暖木台階祭台
    b.addBox(2.2, 1.65, 0.14, { pos: [-0.65, 1.24, -d / 2 + 0.42], color: 0xf4f2ec });
    b.addBox(2.25, 0.22, 1.0, { pos: [-0.65, 0.52, -d / 2 + 0.92], color: 0xb08256 });
    b.addBox(1.1, 0.44, 0.52, { pos: [-0.65, 0.84, -d / 2 + 0.82], color: 0x5c3a21 });
    // 花束點綴
    b.addCyl(0.14, 0.11, 0.26, 8, { pos: [-0.65, 0.78, -d / 2 + 1.24], color: 0xf472b6 });
    // 主牆木十字架
    b.addBox(0.09, 0.78, 0.07, { pos: [-0.65, 1.48, -d / 2 + 0.52], color: 0x8f562a });
    b.addBox(0.46, 0.09, 0.07, { pos: [-0.65, 1.62, -d / 2 + 0.52], color: 0x8f562a });
    // 兩排粉彩小圓凳（粉紅／粉藍／粉綠，完全還原相片！）
    const stoolColors = [0x8bc34a, 0x9ccc65, 0xf48fb1, 0x81d4fa];
    for (let i = 0; i < 4; i++) {
      const sz = -0.35 + i * 0.55;
      b.addCyl(0.16, 0.16, 0.24, 8, { pos: [-1.45, 0.54, sz], color: stoolColors[i % 4] });
      b.addCyl(0.16, 0.16, 0.24, { pos: [0.15, 0.54, sz], color: stoolColors[(i + 2) % 4] });
    }
    // 右側淺木聖人畫像隔牆 + 深藍軟墊長椅與彩虹抱枕
    b.addBox(0.12, 1.5, 2.3, { pos: [0.9, 1.15, 0.55], color: 0xd6c7ae });
    b.addBox(0.78, 0.34, 1.75, { pos: [1.45, 0.58, 0.65], color: 0x1e293b });
    [0.05, 0.65, 1.25].forEach((pz, i) => {
      b.addBox(0.26, 0.26, 0.32, { pos: [1.2, 0.85, pz], rot: [0, 0, -0.22], color: [0xf472b6, 0xfacc15, 0x60a5fa][i] });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 5. 1/F 大禮堂（還原 1f-hall.webp 與《學校圖則.pdf》西側舞台：實木羽毛球地板 + 紅藍絲絨幕布舞台 + 巨型 LED 屏 + 合唱台階 + 紅布鋼琴）---
  if (room.id === '1f-hall') {
    const group = new THREE.Group();
    group.name = `Interior_${room.id}`;
    group.add(createHallBadmintonFloorMesh(w, d));

    // 西側大型主舞台（符合《學校圖則.pdf》1ST/F PLAN：Platform 在西端 Grid 11→10！）
    const sx = -w / 2 + 1.85;
    b.addBox(3.1, 0.56, d - 1.1, { pos: [sx, 0.72, 0], color: 0xa6774c });
    // 舞台前黑色三層合唱階梯（Choir Risers）
    for (let step = 0; step < 3; step++) {
      b.addBox(0.38, 0.14 + step * 0.12, 4.2, {
        pos: [sx + 1.82 + (2 - step) * 0.38, 0.5 + step * 0.06, 0],
        color: 0x262d36,
        bucket: 'metal',
      });
    }
    // 兩側深胡桃木「愛主愛人 / 篤信力學」直條校訓柱＋酒紅色絲絨外幕＋寶藍色內幕
    const curtainX = sx + 1.15;
    b.addBox(0.36, 2.05, 0.85, { pos: [curtainX, 1.98, -d / 2 + 0.95], color: 0x5c3621 });
    b.addBox(0.36, 2.05, 0.85, { pos: [curtainX, 1.98, d / 2 - 0.95], color: 0x5c3621 });
    // 酒紅絲絨外幕與橫幔
    b.addBox(0.32, 1.95, 0.65, { pos: [curtainX + 0.05, 1.92, -d / 2 + 1.65], color: 0x8f1d2c });
    b.addBox(0.32, 1.95, 0.65, { pos: [curtainX + 0.05, 1.92, d / 2 - 1.65], color: 0x8f1d2c });
    b.addBox(0.36, 0.34, d - 1.3, { pos: [curtainX + 0.06, 2.86, 0], color: 0x7a1624 });
    // 寶藍絲絨內幕＋中央巨型深灰 LED 大螢幕
    b.addBox(0.24, 1.75, 0.85, { pos: [sx - 0.4, 1.84, -2.0], color: 0x24558f });
    b.addBox(0.24, 1.75, 0.85, { pos: [sx - 0.4, 1.84, 2.0], color: 0x24558f });
    b.addBox(0.18, 1.65, 3.1, { pos: [sx - 0.55, 1.82, 0], color: 0x1e252e });
    // 右下角紅布蓋罩鋼琴（1f-hall.webp 右側台前）
    b.addBox(0.75, 0.82, 1.25, { pos: [sx + 1.95, 0.85, d / 2 - 1.35], color: 0x9e1c28 });

    group.add(b.build({ name: 'AssemblyHallStage' }));
    return group;
  }

  // --- 6. 1/F 106 社工室（還原 1f-106-social-worker.webp：焦糖橙雙人沙發 + 桌遊書櫃 + 兩張黑方凳 + 迷你籃球框）---
  if (room.id === '1f-106-social-worker') {
    // 明亮焦糖橙雙人皮革沙發＋多彩抱枕
    b.addBox(1.55, 0.32, 0.72, { pos: [0.35, 0.58, -0.8], color: 0xe68a2e });
    b.addBox(1.55, 0.44, 0.2, { pos: [0.35, 0.82, -1.08], color: 0xd4781c });
    b.addBox(0.32, 0.32, 0.14, { pos: [0.65, 0.86, -0.86], rot: [0.2, -0.25, 0.12], color: 0x1e3a8a });
    // 右牆高大木書架＋桌遊盒
    addBookshelfWithBooks(b, w / 2 - 0.52, 0.2, -Math.PI / 2);
    // 左側兩張黑色收納方凳＋背牆黑板＋迷你 24 號籃球板
    [-1.25, -0.75].forEach((ox) => {
      b.addBox(0.42, 0.42, 0.42, { pos: [ox, 0.62, -0.95], color: 0x1e293b });
    });
    b.addBox(0.55, 0.38, 0.06, { pos: [-1.0, 1.42, -d / 2 + 0.42], color: 0xf8fafc });
    b.addTorus(0.11, 0.025, 6, 10, { pos: [-1.0, 1.32, -d / 2 + 0.56], rot: [Math.PI / 2, 0, 0], color: 0xdc2626 });
    // 社工辦公桌＋電腦
    b.addBox(1.3, 0.08, 0.68, { pos: [-0.2, 0.8, 0.95], color: 0xd9c2a3 });
    addDesktopPC(b, -0.2, 0.85, 0.95, Math.PI);
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 7. 1/F 105 支援組用室（還原 1f-105-support.webp：深藍大型壁報板 + 木十字架 + 四人原木分組桌與黃椅 + 摺門隔間）---
  if (room.id === '1f-105-support') {
    // 深藍大型壁報板與木十字架
    b.addBox(2.9, 0.96, 0.08, { pos: [0.2, 1.25, -d / 2 + 0.42], color: 0x1e2d5c });
    b.addBox(0.07, 0.4, 0.06, { pos: [1.1, 1.92, -d / 2 + 0.44], color: 0x6b3e1e });
    b.addBox(0.24, 0.07, 0.06, { pos: [1.1, 2.0, -d / 2 + 0.44], color: 0x6b3e1e });
    // 左側米色活動摺門隔板
    b.addBox(0.14, 1.65, d - 0.8, { pos: [-w / 2 + 0.45, 1.22, 0], color: 0xeae2d0 });
    // 兩組四人原木分組課桌與暖黃椅子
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

  // --- 8. 1/F 107 英語室（還原 1f-107-english.webp：橙/青綠/黃/粉藍六角分組桌 + 寶藍椅 + 整排淺木儲物櫃）---
  if (room.id === '1f-107-english') {
    const groups = [
      { x: -0.95, z: -0.75, c: 0xf48c42 }, // 橙
      { x: 0.95, z: -0.75, c: 0x8ac926 },  // 青綠
      { x: -0.95, z: 1.05, c: 0xffca3a },  // 亮黃
      { x: 0.95, z: 1.05, c: 0x8ecae6 },   // 粉藍
    ];
    groups.forEach(({ x, z, c }) => {
      b.addCyl(0.64, 0.64, 0.07, 6, { pos: [x, 0.8, z], color: c });
      b.addCyl(0.08, 0.11, 0.38, 6, { pos: [x, 0.58, z], color: 0x94a3b8, bucket: 'metal' });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.45;
        b.addBox(0.28, 0.3, 0.28, { pos: [x + Math.cos(a) * 0.78, 0.56, z + Math.sin(a) * 0.78], color: 0x2563eb });
      }
    });
    // 整排淺橡木直立儲物櫃
    b.addBox(w - 0.7, 1.32, 0.42, { pos: [0, 1.05, -d / 2 + 0.46], color: 0xdcc7a8 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 9. 2/F 202 視藝室（還原 2f-202-visual-arts.webp：蒙德里安紅黃藍白黑幾何展櫃＋主題柱＋大型藝術畫枱！）---
  if (room.id === '2f-202-visual-arts') {
    // 蒙德里安紅／藍／黃／白／黑方格收納展示櫃（靠後牆整排）
    const mondrianColors = [0xd62828, 0x1d4ed8, 0xfacc15, 0xf8fafc, 0x111827, 0x1d4ed8, 0xd62828, 0xf8fafc];
    b.addBox(w - 0.7, 1.28, 0.48, { pos: [0, 1.04, -d / 2 + 0.5], color: 0x111827 });
    for (let i = 0; i < 6; i++) {
      const mx = -w / 2 + 0.7 + i * ((w - 1.4) / 5);
      b.addBox(0.55, 0.48, 0.52, { pos: [mx, 0.74, -d / 2 + 0.52], color: mondrianColors[i % mondrianColors.length] });
      b.addBox(0.55, 0.48, 0.52, { pos: [mx, 1.28, -d / 2 + 0.52], color: mondrianColors[(i + 3) % mondrianColors.length] });
    }
    // 蒙德里安立柱（紅藍黃色塊）
    b.addBox(0.42, 0.5, 0.42, { pos: [w / 2 - 0.55, 0.65, 1.8], color: 0xd62828 });
    b.addBox(0.42, 0.5, 0.42, { pos: [w / 2 - 0.55, 1.16, 1.8], color: 0x1d4ed8 });
    b.addBox(0.42, 0.35, 0.42, { pos: [w / 2 - 0.55, 1.58, 1.8], color: 0xfacc15 });

    // 3 組大型黑框白／黃／藍面視藝分組工作枱
    const tableConfigs = [
      { x: -0.95, z: -0.5, top: 0xf8fafc, trim: 0xfacc15 },
      { x: 0.95, z: -0.5, top: 0xf8fafc, trim: 0x1d4ed8 },
      { x: 0.0, z: 1.45, top: 0xf8fafc, trim: 0xd62828 },
    ];
    tableConfigs.forEach(({ x, z, top, trim }) => {
      b.addBox(1.5, 0.08, 1.2, { pos: [x, 0.82, z], color: 0x111827 });
      b.addBox(1.38, 0.09, 0.82, { pos: [x, 0.83, z + 0.14], color: top });
      b.addBox(1.38, 0.09, 0.28, { pos: [x, 0.83, z - 0.4], color: trim });
      [[-0.68, -0.52], [0.68, -0.52], [-0.68, 0.52], [0.68, 0.52]].forEach(([ox, oz]) => {
        b.addBox(0.06, 0.4, 0.06, { pos: [x + ox, 0.6, z + oz], color: 0x111827, bucket: 'metal' });
      });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 10. 3/F 306 音樂室（還原 3f-306-music.webp：黃/紅/藍/綠四色彩虹排椅 + 藍色爵士鼓組 + 彩虹壁畫牆 + 淺紫矮櫃）---
  if (room.id === '3f-306-music') {
    // 彩虹音符主牆（藍天背景＋紅黃綠彩虹條）
    b.addBox(w - 0.8, 1.35, 0.1, { pos: [0, 1.08, -d / 2 + 0.4], color: 0x60a5fa });
    b.addBox(w - 1.2, 0.14, 0.14, { pos: [0, 1.48, -d / 2 + 0.42], color: 0xfacc15 });
    b.addBox(w - 1.2, 0.14, 0.14, { pos: [0, 1.32, -d / 2 + 0.42], color: 0xef4444 });
    // 左側淺紫色靠窗矮櫃
    b.addBox(0.45, 0.62, d - 1.0, { pos: [-w / 2 + 0.48, 0.72, 0.15], color: 0x9b8ec4 });
    // 藍色爵士鼓組＋金色銅鈸（相片左後角）
    b.addCyl(0.32, 0.32, 0.35, 10, { pos: [-1.55, 0.68, -0.9], rot: [Math.PI / 2, 0, 0.3], color: 0x1d4ed8 });
    b.addCyl(0.16, 0.16, 0.18, 8, { pos: [-1.35, 0.96, -0.92], color: 0x2563eb });
    b.addCyl(0.22, 0.22, 0.03, 10, { pos: [-1.85, 1.15, -0.82], color: 0xf4c430, bucket: 'metal' });
    b.addCyl(0.025, 0.025, 0.72, 6, { pos: [-1.85, 0.78, -0.82], color: 0x94a3b8, bucket: 'metal' });

    // 4 排標誌性四色彩虹座椅（前排黃 → 紅 → 藍 → 後排綠！）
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

  // --- 11. 3/F 301–302 圖書館（還原 3f-301-library.webp：花朵造型彩桌 + 森林小樹端頭書架 + 紫色檢索櫃）---
  if (room.id === '3f-301-library') {
    // 兩列深木色開放式書架（附可愛綠色小樹端頭）
    [-3.1, -1.35, 0.4].forEach((bx) => {
      addBookshelfWithBooks(b, bx, -d / 2 + 0.65, 0, { withTreeEnd: true });
      addBookshelfWithBooks(b, bx, -d / 2 + 1.85, 0, { withTreeEnd: true });
    });
    // 右側紫色靠窗檢索電腦櫃
    b.addBox(2.6, 0.68, 0.55, { pos: [2.8, 0.74, -d / 2 + 0.58], color: 0x6d4cb5 });
    addDesktopPC(b, 2.8, 1.1, -d / 2 + 0.58, 0);

    // 4 組花朵／四葉草造型彩色閱讀桌（黃、珊瑚粉、青綠、暖米）＋藍黃學生椅
    const flowerTables = [
      { x: -2.2, z: 0.9, c: 0xf4d35e, chair: 0x2563eb },
      { x: -0.1, z: 1.55, c: 0xf4978e, chair: 0xf4c430 },
      { x: 1.85, z: 0.85, c: 0x90be6d, chair: 0x2563eb },
      { x: 2.95, z: 1.8, c: 0xf6e3ba, chair: 0xf4c430 },
    ];
    flowerTables.forEach(({ x, z, c, chair }) => {
      // 四片花瓣拼成花朵桌面
      b.addCyl(0.55, 0.55, 0.06, 8, { pos: [x, 0.78, z], color: c });
      for (let p = 0; p < 4; p++) {
        const a = (p * Math.PI) / 2 + 0.4;
        b.addCyl(0.34, 0.34, 0.06, 8, { pos: [x + Math.cos(a) * 0.42, 0.78, z + Math.sin(a) * 0.42], color: c });
        b.addBox(0.28, 0.28, 0.28, { pos: [x + Math.cos(a) * 0.92, 0.56, z + Math.sin(a) * 0.92], color: chair });
      }
      b.addCyl(0.09, 0.13, 0.36, 8, { pos: [x, 0.56, z], color: 0xe2e8f0, bucket: 'metal' });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 12. 3/F 307 華彩軒（還原 3f-307-chinese-culture.webp：深胡桃木書法桌 + 宣紙毛筆架 + 月洞門水墨牆 + 古瓦簷 + 宮燈）---
  if (room.id === '3f-307-chinese-culture') {
    // 背牆圓形月洞門水墨壁畫＋左右深灰中式古瓦簷
    b.addBox(w - 0.65, 1.45, 0.12, { pos: [0, 1.12, -d / 2 + 0.42], color: 0xf0eadc });
    b.addTorus(0.68, 0.07, 6, 16, { pos: [0, 1.15, -d / 2 + 0.5], color: 0x3f4a4c });
    [-1.15, 1.15].forEach((rx) => {
      b.addBox(0.95, 0.18, 0.24, { pos: [rx, 1.65, -d / 2 + 0.52], rot: [0.3, 0, 0], color: 0x3b3532 });
    });
    // 3 排深胡桃木中式書法長桌＋宣紙＋毛筆架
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
    // 中式暖光宮燈
    [-0.9, 0.9].forEach((lx) => {
      b.addCyl(0.14, 0.14, 0.32, 6, { pos: [lx, 1.78, 0], color: 0xfef08a, bucket: 'glow' });
      b.addCyl(0.18, 0.18, 0.06, 6, { pos: [lx, 1.96, 0], color: 0x5c2d16 });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 13. 4/F 406 多用途活動室（還原 4f-406-multipurpose.webp：落地大鏡牆 + 雙層不鏽鋼舞蹈把桿 + 粉藍白入牆展示櫃！）---
  if (room.id === '4f-406-multipurpose') {
    // 整面反光落地大鏡牆（左／後牆）＋雙層不鏽鋼舞蹈把桿（Dance Barre）
    b.addBox(w - 0.9, 1.48, 0.08, { pos: [0, 1.16, -d / 2 + 0.42], color: 0xbce6f7, bucket: 'glass' });
    b.addBox(w - 0.84, 0.07, 0.1, { pos: [0, 1.9, -d / 2 + 0.43], color: 0xf8fafc });
    // 雙層橫把桿與直立支撐柱
    [0.86, 1.12].forEach((by) => {
      b.addBox(w - 1.1, 0.045, 0.045, { pos: [0, by, -d / 2 + 0.72], color: 0xdbe5eb, bucket: 'metal' });
    });
    for (let px = -w / 2 + 0.85; px <= w / 2 - 0.8; px += 1.15) {
      b.addCyl(0.03, 0.03, 0.82, 6, { pos: [px, 0.8, -d / 2 + 0.72], color: 0x94a3b8, bucket: 'metal' });
    }
    // 右牆粉藍＋白色入牆展示與儲物櫃（還原相片右側粉藍白造型櫃）
    b.addBox(0.55, 1.55, d - 0.95, { pos: [w / 2 - 0.55, 1.18, 0.05], color: 0xf8fafc });
    b.addBox(0.58, 0.62, d - 1.35, { pos: [w / 2 - 0.57, 0.76, 0.05], color: 0x8bcbe8 });
    b.addBox(0.58, 0.52, 1.25, { pos: [w / 2 - 0.57, 1.44, -0.55], color: 0x8bcbe8 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 14. 4/F 404–405 STEAM ROOM（還原 4f-404-steam-room.webp：雙開間、整排 3D 打印機與電腦、藍邊白桌＋鮮綠椅、粉藍創客櫃、無人機飛環）---
  if (room.id === '4f-404-steam-room') {
    // 靠窗整排深灰創客工作長台（放置 4 部黑框 3D 打印機 + 3 部電腦）
    b.addBox(w - 1.2, 0.42, 0.68, { pos: [-0.2, 0.62, d / 2 - 0.64], color: 0x334155 });
    b.addBox(w - 1.14, 0.06, 0.74, { pos: [-0.2, 0.85, d / 2 - 0.64], color: 0xe2e8f0 });
    [-3.6, -2.55, -1.5, -0.45].forEach((px) => add3DPrinter(b, px, 0.88, d / 2 - 0.64));
    [0.85, 1.95, 3.05].forEach((px) => addDesktopPC(b, px, 0.88, d / 2 - 0.64, Math.PI));

    // 後牆粉藍白創客儲物展示櫃（還原相片右側粉藍櫃）
    b.addBox(w - 1.6, 1.45, 0.48, { pos: [0, 1.14, -d / 2 + 0.5], color: 0xf8fafc });
    b.addBox(w - 2.0, 0.56, 0.52, { pos: [0, 0.72, -d / 2 + 0.52], color: 0x8bcbe8 });

    // 4 組白面藍邊實驗工作枱＋鮮綠色椅子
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
    // 天花垂吊藍白無人機穿越飛環
    b.addTorus(0.5, 0.04, 6, 16, { pos: [-1.1, 1.72, 0.0], rot: [0, 0.35, 0], color: 0x38bdf8, bucket: 'glow' });
    b.addTorus(0.42, 0.038, 6, 16, { pos: [1.5, 1.68, -0.2], rot: [0, -0.3, 0], color: 0x2dd4bf, bucket: 'glow' });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 15. 4/F 403 多用途活動室（視藝展覽，還原 4f-403-art-gallery.webp：草皮模型屋展台 + 紅桌布手作展台 + 海洋魚群藍紗網）---
  if (room.id === '4f-403-art-gallery') {
    // 中央翠綠人工草皮大展台＋4 座彩色微縮模型屋！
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
    // 右側大紅桌布點心手作展台
    b.addBox(1.15, 0.44, 1.25, { pos: [1.55, 0.64, 0.45], color: 0x9e1c28 });
    b.addBox(1.05, 0.04, 1.15, { pos: [1.55, 0.88, 0.45], color: 0xd9a066 });
    // 後側半透明海洋主題吊飾紗網與白展台
    b.addBox(1.25, 1.4, 0.16, { pos: [-1.45, 1.14, -1.2], color: 0x7dd3fc, bucket: 'glass' });
    b.addBox(0.55, 0.72, 1.5, { pos: [-1.95, 0.78, 0.65], color: 0xf5f0e6 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 16. 4/F 402 正向室（還原 4f-402-positive-ed.webp：黃藍格仔軟墊 + 3 張矮木桌與黃色笑臉咕𠱸 + 深藍分組桌！）---
  if (room.id === '4f-402-positive-ed') {
    // 標誌性黃藍格仔防撞軟墊區（4×4 棋盤格）
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const isYellow = (r + c) % 2 === 0;
        b.addBox(0.68, 0.05, 0.68, {
          pos: [-1.35 + c * 0.68, 0.45, -1.8 + r * 0.68],
          color: isYellow ? 0xfacc15 : 0x60a5fa,
        });
      }
    }
    // 軟墊上 3 張矮木和式小桌＋黃色笑臉圓咕𠱸
    [[-0.85, -1.2], [0.25, -1.15], [-0.35, -0.35]].forEach(([tx, tz]) => {
      b.addBox(0.68, 0.045, 0.42, { pos: [tx, 0.68, tz], color: 0xd4a36a });
      b.addBox(0.62, 0.22, 0.04, { pos: [tx, 0.56, tz - 0.18], color: 0xcbd5e1, bucket: 'metal' });
      b.addBox(0.62, 0.22, 0.04, { pos: [tx, 0.56, tz + 0.18], color: 0xcbd5e1, bucket: 'metal' });
      b.addIco(0.16, 1, { pos: [tx - 0.1, 0.82, tz], scale: [1.1, 0.65, 1.0], color: 0xfbbf24 });
      b.addIco(0.14, 1, { pos: [tx + 0.14, 0.8, tz + 0.04], scale: [1.1, 0.65, 1.0], color: 0xf59e0b });
    });
    // 前區深海軍藍分組課桌（還原相片右下角深藍桌）
    [-0.9, 0.85].forEach((dx) => {
      b.addBox(1.45, 0.06, 0.95, { pos: [dx, 0.8, 1.65], color: 0x26356b });
      [[-0.6, -0.38], [0.6, -0.38], [-0.6, 0.38], [0.6, 0.38]].forEach(([ox, oz]) => {
        b.addBox(0.05, 0.38, 0.05, { pos: [dx + ox, 0.59, 1.65 + oz], color: 0x64748b, bucket: 'metal' });
      });
    });
    // 靠窗藍色低矮儲物櫃
    b.addBox(w - 0.8, 0.62, 0.42, { pos: [0, 0.72, -d / 2 + 0.48], color: 0x5c85b5 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 17. 4/F 401 中西樂室（還原 4f-401-orchestra.webp：紫色排練椅陣列 + 黑色數碼鋼琴 + 古箏與譜架 + 黃邊京劇文化展板）---
  if (room.id === '4f-401-orchestra') {
    // 黃邊淺綠「國粹京劇文化」主題大展板
    b.addBox(0.1, 1.05, 3.6, { pos: [w / 2 - 0.42, 1.24, -0.4], color: 0xeab308 });
    b.addBox(0.12, 0.86, 3.35, { pos: [w / 2 - 0.44, 1.24, -0.4], color: 0x86c9a3 });

    // 黑色直立數碼鋼琴＋琴凳（相片左側）
    b.addBox(0.52, 0.82, 1.25, { pos: [-1.45, 0.84, 0.9], color: 0x181c22 });
    b.addBox(0.24, 0.06, 1.15, { pos: [-1.18, 0.86, 0.9], color: 0xf8fafc });
    b.addBox(0.32, 0.32, 0.68, { pos: [-0.82, 0.58, 0.9], color: 0x1e293b });

    // 後排 3 架木質古箏（A字架＋箏身）＋黑色譜架＋中式堂鼓
    [-1.1, 0.15, 1.35].forEach((gx) => {
      b.addBox(0.95, 0.1, 0.32, { pos: [gx, 0.88, -2.05], color: 0x8f562a });
      b.addBox(0.06, 0.44, 0.28, { pos: [gx - 0.34, 0.64, -2.05], color: 0x262d36, bucket: 'metal' });
      b.addBox(0.06, 0.44, 0.28, { pos: [gx + 0.34, 0.64, -2.05], color: 0x262d36, bucket: 'metal' });
      // 譜架
      b.addCyl(0.025, 0.035, 0.65, 6, { pos: [gx, 0.74, -1.6], color: 0x1e293b, bucket: 'metal' });
      b.addBox(0.34, 0.24, 0.04, { pos: [gx, 1.08, -1.6], rot: [-0.45, 0, 0], color: 0x1e293b });
    });
    b.addCyl(0.22, 0.22, 0.32, 10, { pos: [1.55, 0.6, -1.2], color: 0x9e1c28 });

    // 標誌性紫色金屬框排練椅陣列（3排 × 4張）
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

  // --- 18. 4/F 407 教學資源室（還原 4f-407-teaching-resource.webp：寶藍開放教具架 + L型米白電腦桌 + 紫色排椅 + 深黑板）---
  if (room.id === '4f-407-teaching-resource') {
    // 靠窗整排寶藍色開放式教具收納架
    b.addBox(w - 0.75, 0.78, 0.5, { pos: [0, 0.8, -d / 2 + 0.5], color: 0x3b6cb7 });
    // 右牆大型深灰黑板與互動電子屏
    b.addBox(0.1, 1.05, 3.4, { pos: [w / 2 - 0.4, 1.24, 0.2], color: 0x1f2937 });
    // L 型米白教師電腦工作站＋鮮綠椅
    b.addBox(1.35, 0.48, 0.65, { pos: [0.55, 0.66, -0.75], color: 0xede6d6 });
    b.addBox(0.65, 0.48, 1.1, { pos: [0.15, 0.66, -0.15], color: 0xede6d6 });
    addDesktopPC(b, 0.6, 0.92, -0.75, Math.PI / 2);
    b.addBox(0.32, 0.3, 0.32, { pos: [0.95, 0.58, -0.15], color: 0x65a30d });
    // 兩排紫色討論座椅
    for (let i = 0; i < 5; i++) {
      const iz = -0.9 + i * 0.75;
      b.addBox(0.34, 0.05, 0.32, { pos: [-1.1, 0.58, iz], color: 0x7c5bc4 });
      b.addBox(0.34, 0.26, 0.05, { pos: [-1.24, 0.74, iz], rot: [0, Math.PI / 2, 0], color: 0x6a49b3 });
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 19. 6/F 601 & 606 多用途活動室（桌遊）---
  if (room.id.includes('boardgame')) {
    const boardColors = [0xf59e0b, 0x10b981, 0x6366f1, 0xec4899];
    const positions = w > 5.0
      ? [[-1.3, -0.4], [1.3, -0.4], [-1.3, 0.95], [1.3, 0.95]]
      : [[-0.95, -0.8], [0.95, -0.8], [-0.95, 1.05], [0.95, 1.05]];
    positions.forEach(([tx, tz], idx) => {
      b.addCyl(0.6, 0.6, 0.07, 10, { pos: [tx, 0.78, tz], color: 0xf8fafc });
      b.addCyl(0.08, 0.12, 0.36, 8, { pos: [tx, 0.58, tz], color: 0x94a3b8, bucket: 'metal' });
      // 桌面上彩色棋盤與立體小棋子
      b.addBox(0.46, 0.03, 0.46, { pos: [tx, 0.83, tz], color: boardColors[idx % 4] });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.4;
        b.addBox(0.26, 0.26, 0.26, { pos: [tx + Math.cos(a) * 0.74, 0.55, tz + Math.sin(a) * 0.74], color: 0x6366f1 });
      }
    });
    addBookshelfWithBooks(b, 0, -d / 2 + 0.52, 0);
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- 20. 行政室（101 校務處 / 102 校長室 / 103 校監室 / 201 文書助理 / 303–305 特大教員室）---
  if (room.category === 'admin') {
    if (room.id === '1f-102-principal' || room.id === '1f-103-supervisor') {
      // 行政主管實木辦公桌＋會客沙發＋書櫃
      b.addBox(1.5, 0.46, 0.78, { pos: [0, 0.66, -1.2], color: 0x7c4f2d });
      addDesktopPC(b, 0.2, 0.92, -1.2, 0);
      b.addBox(0.45, 0.45, 0.45, { pos: [0, 0.66, -1.9], color: 0x1e293b });
      // 會客茶几＋兩張扶手椅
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

  // --- 21. 標準課室（還原 classroom-standard.webp：草綠課桌椅分組 + 深藍班級壁報板 + 電子互動白板與黑板 + 講桌 + 矮書櫃）---
  const isDeepRoom = d > w;
  if (isDeepRoom) {
    // 縱深較長的課室（如 207/507/607 東翼及 501/502/602 後翼）
    // 前黑板＋發光電子互動大屏
    b.addBox(2.3, 0.86, 0.08, { pos: [0, 1.24, -d / 2 + 0.42], color: 0x1e293b });
    b.addBox(1.05, 0.66, 0.1, { pos: [0.55, 1.24, -d / 2 + 0.44], color: 0xe0f2fe, bucket: 'glow' });
    b.addBox(0.85, 0.44, 0.48, { pos: [0.9, 0.66, -d / 2 + 1.1], color: 0xd9c2a3 });
    // 後方深藍壁報板＋矮書架
    b.addBox(2.2, 0.72, 0.08, { pos: [0, 1.22, d / 2 - 0.4], color: 0x1e3a6e });
    b.addBox(w - 1.0, 0.58, 0.34, { pos: [0, 0.7, d / 2 - 0.52], color: 0xd9c2a3 });
    // 3 排 × 2 列草綠課桌椅
    [-0.88, 0.88].forEach((dx) => {
      [-0.85, 0.2, 1.25].forEach((dz) => {
        addStudentDeskAndChair(b, dx, dz, { deskTopColor: 0x9ed462, chairColor: 0x7cb844 });
      });
    });
  } else {
    // 主翼橫向課室（203–206, 503–506, 603–605）
    b.addBox(0.08, 0.86, 2.35, { pos: [w / 2 - 0.4, 1.24, 0], color: 0x1e293b });
    b.addBox(0.1, 0.66, 1.05, { pos: [w / 2 - 0.42, 1.24, -0.5], color: 0xe0f2fe, bucket: 'glow' });
    b.addBox(0.5, 0.44, 0.85, { pos: [w / 2 - 1.05, 0.66, -0.8], color: 0xd9c2a3 });
    // 後牆深藍班級壁報板
    b.addBox(0.08, 0.74, 2.4, { pos: [-w / 2 + 0.4, 1.22, 0], color: 0x1e3a6e });
    b.addBox(0.36, 0.58, d - 1.2, { pos: [-w / 2 + 0.56, 0.7, 0], color: 0xd9c2a3 });
    // 3 列 × 2 排草綠小組課桌椅（朝向右側黑板）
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
   3. 校園戶外微縮環境與造景工廠（樹木、花槽、籃球場、長椅、路燈、白雲）
   ============================================================================ */

export function createInstancedLowPolyTrees(treeSpecs) {
  const trunkBuilder = new PartBuilder();
  trunkBuilder.addCyl(0.2, 0.3, 0.95, 7, { pos: [0, 0.48, 0], color: 0x6e4c36 });
  trunkBuilder.addCyl(0.15, 0.21, 0.9, 7, { pos: [0.06, 1.32, 0.04], rot: [0.06, 0, -0.09], color: 0x7b563d });
  trunkBuilder.addCyl(0.1, 0.16, 0.72, 6, { pos: [0.12, 1.98, 0.05], rot: [0, 0, -0.05], color: 0x7b563d });
  trunkBuilder.addCyl(0.07, 0.11, 0.82, 6, { pos: [-0.28, 1.72, 0.12], rot: [0.22, 0, 0.62], color: 0x745039 });
  trunkBuilder.addCyl(0.06, 0.1, 0.76, 6, { pos: [0.36, 1.84, -0.14], rot: [-0.25, 0, -0.58], color: 0x745039 });
  const trunkGeo = trunkBuilder.buildSingleGeometry('solid');

  const canopyBuilder = new PartBuilder();
  canopyBuilder.addIco(1.18, 1, { pos: [0.08, 2.55, 0.04], rot: [0.3, 0.5, 0.1], scale: [1.1, 0.88, 1.05], color: 0x458e57 });
  canopyBuilder.addDodeca(0.92, 0, { pos: [-0.72, 2.25, 0.38], rot: [0.6, 0.2, 0.4], color: 0x57a663 });
  canopyBuilder.addIco(0.86, 0, { pos: [0.76, 2.38, -0.32], rot: [0.1, 0.9, 0.5], color: 0x3b7f4d });
  canopyBuilder.addDodeca(0.74, 0, { pos: [0.12, 3.25, -0.1], rot: [0.4, 0.7, 0.2], color: 0x72bc6f });
  canopyBuilder.addIco(0.68, 0, { pos: [-0.25, 2.55, -0.68], rot: [0.8, 0.3, 0.1], color: 0x62b068 });
  const canopyGeo = canopyBuilder.buildSingleGeometry('solid');

  const count = treeSpecs.length;
  const trunkInst = new THREE.InstancedMesh(
    trunkGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true }),
    count
  );
  const canopyInst = new THREE.InstancedMesh(
    canopyGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, flatShading: true }),
    count
  );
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

    tint.setHSL(0.0, 0.0, 0.92 + (i % 4) * 0.05);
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
    b.addBox(w, 0.42, d, { pos: [x, 0.22, z], color: 0xe6dfd3 });
    b.addBox(w + 0.08, 0.07, d + 0.08, { pos: [x, 0.44, z], color: 0xf4f0e8 });
    b.addBox(w - 0.24, 0.36, d - 0.24, { pos: [x, 0.26, z], color: 0x664d3b });

    const steps = Math.max(2, Math.round(w / 0.85));
    for (let i = 0; i < steps; i++) {
      const bx = x - w * 0.34 + (w * 0.68 * i) / Math.max(1, steps - 1);
      const bz = z + ((i % 2 === 0 ? 1 : -1) * d * 0.12);
      b.addDodeca(0.34, 0, { pos: [bx, 0.64, bz], rot: [i, idx, 0.4], color: 0x4fa35f });
      b.addIco(0.22, 0, { pos: [bx + 0.15, 0.76, bz - 0.08], rot: [0.3, i, 0.2], color: 0x76c274 });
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

  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 1152;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#cf6d55';
  ctx.fillRect(0, 0, 768, 1152);
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 5;
  ctx.strokeRect(24, 24, 720, 1104);
  ctx.strokeRect(62, 62, 644, 1028);

  ctx.fillStyle = '#2d8465';
  ctx.fillRect(98, 98, 572, 956);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.strokeRect(122, 128, 524, 896);

  ctx.beginPath();
  ctx.moveTo(122, 576);
  ctx.lineTo(646, 576);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(384, 576, 82, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#3c9c78';
  ctx.fillRect(276, 128, 216, 180);
  ctx.strokeRect(276, 128, 216, 180);
  ctx.beginPath();
  ctx.arc(384, 308, 66, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(384, 195, 198, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();

  ctx.fillRect(276, 844, 216, 180);
  ctx.strokeRect(276, 844, 216, 180);
  ctx.beginPath();
  ctx.arc(384, 844, 66, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(384, 957, 198, 1.1 * Math.PI, 1.9 * Math.PI);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(11.6, 0.22, 17.4),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.02 })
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

  // 球場旁 2 座藍色有蓋觀眾長椅（對應 校舍.jpg 左下方實景）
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
    b.addCyl(0.045, 0.045, 2.5, 6, { pos: [-29.1, 1.35, z], color: 0x3b7d63, bucket: 'metal' });
  }
  b.addBox(0.05, 0.05, 17.3, { pos: [-29.1, 2.55, 4.4], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(0.03, 2.3, 17.2, { pos: [-29.1, 1.35, 4.4], color: 0x62a888, bucket: 'glass' });

  group.add(b.build({ name: 'CourtStructures' }));
  return group;
}

export function createFlagpoleDais(x, z) {
  const group = new THREE.Group();
  group.name = 'FlagpoleDais';

  const b = new PartBuilder();
  b.addCyl(1.05, 1.18, 0.2, 12, { pos: [x, 0.11, z], color: 0xe4ddd0 });
  b.addCyl(0.7, 0.78, 0.2, 12, { pos: [x, 0.31, z], color: 0xf2ece1 });
  b.addCyl(0.055, 0.09, 7.6, 10, { pos: [x, 4.15, z], color: 0xe2e8f0, bucket: 'metal' });
  b.addIco(0.14, 1, { pos: [x, 8.02, z], color: 0xf4c430, bucket: 'metal' });
  group.add(b.build({ name: 'FlagpoleBase' }));

  const flagGeo = new THREE.PlaneGeometry(1.6, 0.98, 8, 4);
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(x + 0.82, 7.32, z);
  flagMesh.castShadow = true;
  group.add(flagMesh);

  return { group, flagMesh };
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

  const bWoodInst = new THREE.InstancedMesh(
    benchWood.buildSingleGeometry('solid'),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, flatShading: true }),
    benches.length
  );
  const bMetalInst = new THREE.InstancedMesh(
    benchMetal.buildSingleGeometry('metal'),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.55, flatShading: true }),
    benches.length
  );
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

  const lampMetal = new PartBuilder();
  lampMetal.addCyl(0.13, 0.18, 0.4, 8, { pos: [0, 0.2, 0], color: 0x475569, bucket: 'metal' });
  lampMetal.addCyl(0.055, 0.09, 4.0, 8, { pos: [0, 2.38, 0], color: 0x64748b, bucket: 'metal' });
  lampMetal.addBox(0.075, 0.075, 0.9, { pos: [0, 4.46, 0.4], rot: [-0.22, 0, 0], color: 0x64748b, bucket: 'metal' });
  lampMetal.addCone(0.26, 0.16, 8, { pos: [0, 4.58, 0.82], color: 0x334155, bucket: 'metal' });
  const lampGlow = new PartBuilder();
  lampGlow.addIco(0.16, 1, { pos: [0, 4.44, 0.82], color: 0xfff3c4, bucket: 'glow' });

  const lMetalInst = new THREE.InstancedMesh(
    lampMetal.buildSingleGeometry('metal'),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.6, flatShading: true }),
    lamps.length
  );
  const lGlowInst = new THREE.InstancedMesh(
    lampGlow.buildSingleGeometry('glow'),
    new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xffe8a3, emissiveIntensity: 0.75, roughness: 0.2 }),
    lamps.length
  );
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

  if (bollards && bollards.length) {
    const bolB = new PartBuilder();
    bolB.addCyl(0.075, 0.075, 0.78, 8, { pos: [0, 0.39, 0], color: 0xf4b942 });
    bolB.addCyl(0.085, 0.085, 0.11, 8, { pos: [0, 0.66, 0], color: 0xffffff });
    const bolInst = new THREE.InstancedMesh(
      bolB.buildSingleGeometry('solid'),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, flatShading: true }),
      bollards.length
    );
    bolInst.castShadow = true;
    bollards.forEach(([x, z], i) => {
      dummy.position.set(x, 0.08, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bolInst.setMatrixAt(i, dummy.matrix);
    });
    bolInst.instanceMatrix.needsUpdate = true;
    group.add(bolInst);
  }

  return group;
}

export function createFrontPerimeterAndShelter() {
  const b = new PartBuilder();
  b.addBox(58, 0.34, 0.36, { pos: [-1.5, 0.22, 16.5], color: 0xd9dee0 });
  b.addBox(58, 0.055, 0.075, { pos: [-1.5, 1.32, 16.5], color: 0x64748b, bucket: 'metal' });
  b.addBox(58, 0.045, 0.055, { pos: [-1.5, 0.84, 16.5], color: 0x64748b, bucket: 'metal' });
  for (let x = -30; x <= 27; x += 2.2) {
    b.addBox(0.065, 1.0, 0.065, { pos: [x, 0.86, 16.5], color: 0x64748b, bucket: 'metal' });
  }

  const sx = -4.5;
  const sz = 14.8;
  [[-2.8, -0.6], [2.8, -0.6], [-2.8, 0.6], [2.8, 0.6]].forEach(([ox, oz]) => {
    b.addCyl(0.055, 0.055, 2.15, 6, { pos: [sx + ox, 1.15, sz + oz], color: 0x3b7d63, bucket: 'metal' });
  });
  b.addBox(6.4, 0.13, 1.75, { pos: [sx, 2.28, sz], rot: [0.1, 0, 0], color: 0x52a684, bucket: 'glass' });
  b.addBox(6.5, 0.075, 0.11, { pos: [sx, 2.22, sz + 0.85], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(6.5, 0.075, 0.11, { pos: [sx, 2.36, sz - 0.85], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(5.2, 1.1, 0.075, { pos: [sx, 1.26, sz - 0.56], color: 0xcbe8ee, bucket: 'glass' });

  return b.build({ name: 'FrontPerimeterAndShelter' });
}

export function createLowPolyClouds(cloudConfigs) {
  const clouds = [];
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
    transparent: true,
    opacity: 0.92,
  });

  cloudConfigs.forEach((cfg) => {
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
