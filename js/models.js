/**
 * ============================================================================
 * js/models.js — 高細節低多邊形 3D 組件工廠（Procedural Low-Poly Prefab Factory）
 * ============================================================================
 * 設計準則：
 * 1. 嚴禁以單一 BoxGeometry 代表建築、房間或家具；所有物件均由 6 至 20+ 個
 *    精巧子幾何體組合而成，並善用 `flatShading: true` 呈現低多邊形切面美感。
 * 2. 效能兼顧：透過 `BufferGeometryUtils.mergeGeometries` 依材質分組（固體頂點色、
 *    玻璃反光、金屬、發光體）合併靜態零件，並對大量重複物件（樹木、長椅、路燈、
 *    圍欄）使用 `THREE.InstancedMesh`，在極高細節下依然壓低 Draw Calls，確保
 *    學校 iPad 與 Safari 流暢運行。
 */

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

/* ============================================================================
   共用的高細節幾何合併引擎（PartBuilder）
   ============================================================================
   可收集任意數量的子零件（盒體、圓柱、多面體、圓錐、環形），自動套用位移／旋轉／縮放
   與頂點顏色，最後依材質桶合併成極少數 Draw Call 的 THREE.Group！
   ============================================================================ */
export class PartBuilder {
  constructor() {
    this.buckets = {
      solid: [],  // 消光切面低多邊形（帶頂點色，flatShading: true）
      metal: [],  // 霧面金屬零件（鋁窗框、欄杆、桌腳、燈柱）
      glass: [],  // 半透明微反光玻璃（窗戶、籃板、展櫃）
      glow: [],   // 自發光元素（電腦螢幕、路燈罩、宮燈）
    };
    this._mat = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._euler = new THREE.Euler();
    this._pos = new THREE.Vector3();
    this._scale = new THREE.Vector3();
    this._color = new THREE.Color();
  }

  /**
   * 將單一基礎幾何體正規化並寫入頂點顏色，加入指定材質桶
   */
  addRaw(rawGeo, {
    pos = [0, 0, 0],
    rot = [0, 0, 0],
    scale = [1, 1, 1],
    color = 0xffffff,
    bucket = 'solid',
  } = {}) {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    // 統一移除 UV 屬性，確保不同幾何體（Box / Cylinder / Icosahedron）合併時屬性完全一致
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

    // 寫入頂點色，使不同顏色的眾多子零件可合併為單一 Draw Call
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

  /**
   * 合併各材質桶，輸出高細節但極低 Draw Call 的 THREE.Group
   */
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
          roughness: 0.34,
          metalness: 0.58,
          flatShading: true,
        }),
        cast: castShadow,
        recv: receiveShadow,
      },
      {
        key: 'glass',
        mat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.12,
          metalness: 0.32,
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
          emissiveIntensity: 0.55,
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

  /**
   * 僅合併單一桶為 BufferGeometry（供 InstancedMesh 使用）
   */
  buildSingleGeometry(bucketKey = 'solid') {
    const list = this.buckets[bucketKey];
    if (!list.length) return null;
    const merged = BufferGeometryUtils.mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    return merged;
  }
}

/* ============================================================================
   1. 校舍立體建築外觀組件（窗戶、走廊欄杆、正門校名雨遮、天台設施）
   ============================================================================ */

/**
 * 精緻立體窗戶組件（14 個子零件）：
 * 外凸窗框(4邊) + 窗台 + 頂部遮陽簷 + 內縮微反光藍灰玻璃 + 十字窗櫺 + 窗口式冷氣機與支架
 * 高度還原「校舍_2.jpg」實景中的每間課室雙窗立面！
 */
export function addDetailedWindowBay(b, {
  x, y, z,
  w = 2.05,
  h = 1.42,
  facing = 1, // +1 = 朝南 (+Z), -1 = 朝北 (-Z)
  hasAC = true,
  spandrelColor = 0xbfe4d2,
  frameColor = 0xf4f7f6,
}) {
  const dir = facing;
  const wallZ = z;

  // 1. 窗下薄荷綠外牆飾板 + 外凸腰線飾條
  b.addBox(w + 0.06, 1.05, 0.24, { pos: [x, y + 0.56, wallZ], color: spandrelColor });
  b.addBox(w + 0.14, 0.12, 0.34, { pos: [x, y + 1.08, wallZ + dir * 0.06], color: 0xf7f9fa }); // 外凸窗台

  // 2. 四邊外凸立體鋁質窗框
  const winCY = y + 1.12 + h / 2;
  const fDepth = 0.22;
  const fThick = 0.09;
  b.addBox(w, fThick, fDepth, { pos: [x, winCY + h / 2 - fThick / 2, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(w, fThick, fDepth, { pos: [x, winCY - h / 2 + fThick / 2, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(fThick, h, fDepth, { pos: [x - w / 2 + fThick / 2, winCY, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });
  b.addBox(fThick, h, fDepth, { pos: [x + w / 2 - fThick / 2, winCY, wallZ + dir * 0.02], color: frameColor, bucket: 'metal' });

  // 3. 內縮微反光藍灰玻璃 + 十字分格窗櫺
  b.addBox(w - 0.14, h - 0.14, 0.06, { pos: [x, winCY, wallZ - dir * 0.04], color: 0x6ba7c9, bucket: 'glass' });
  b.addBox(0.05, h - 0.12, 0.1, { pos: [x, winCY, wallZ], color: 0xd9e3e8, bucket: 'metal' });
  b.addBox(w - 0.12, 0.05, 0.1, { pos: [x, winCY + 0.22, wallZ], color: 0xd9e3e8, bucket: 'metal' });

  // 4. 頂部外凸遮陽簷（Visor / Sunshade）+ 上方結構橫樑
  b.addBox(w + 0.16, 0.12, 0.44, {
    pos: [x, winCY + h / 2 + 0.08, wallZ + dir * 0.14],
    rot: [dir * 0.12, 0, 0],
    color: 0xffffff,
  });
  b.addBox(w + 0.08, 0.26, 0.28, { pos: [x, winCY + h / 2 + 0.22, wallZ], color: 0xf7f9fa });

  // 5. 窗口式冷氣機與底部托架（香港校舍標誌性細節）
  if (hasAC) {
    const acX = x - w * 0.28;
    const acY = winCY - h * 0.18;
    b.addBox(0.52, 0.36, 0.32, { pos: [acX, acY, wallZ + dir * 0.16], color: 0xe6ebea });
    b.addBox(0.42, 0.24, 0.05, { pos: [acX, acY, wallZ + dir * 0.33], color: 0x5c6b73, bucket: 'metal' });
    b.addBox(0.56, 0.05, 0.36, { pos: [acX, acY - 0.2, wallZ + dir * 0.16], color: 0x9aa8b0, bucket: 'metal' });
  }
}

/**
 * 一樓禮堂高挑格柵大窗組件（含窗外分體式冷氣室外機群，呼應 校舍_2.jpg 與 校舍.jpg）
 */
export function addHallTallWindowBay(b, { x, y, z, w = 2.05, hasOutdoorUnit = false }) {
  // 矮飾板 + 窗台
  b.addBox(w + 0.06, 0.56, 0.24, { pos: [x, y + 0.32, z], color: 0xbfe4d2 });
  b.addBox(w + 0.14, 0.11, 0.34, { pos: [x, y + 0.62, z + 0.06], color: 0xf7f9fa });

  // 高挑大窗（1.95 高）+ 三層橫格窗櫺
  const winH = 1.96;
  const winCY = y + 0.66 + winH / 2;
  b.addBox(w - 0.12, winH - 0.1, 0.06, { pos: [x, winCY, z - 0.04], color: 0x5f99bc, bucket: 'glass' });
  // 外框與分格
  b.addBox(w, 0.09, 0.22, { pos: [x, winCY + winH / 2, z + 0.02], color: 0xf0f4f5, bucket: 'metal' });
  b.addBox(w, 0.09, 0.22, { pos: [x, winCY - winH / 2, z + 0.02], color: 0xf0f4f5, bucket: 'metal' });
  [-0.55, 0, 0.55].forEach((ox) => {
    b.addBox(0.05, winH, 0.11, { pos: [x + ox, winCY, z], color: 0xd4dfe5, bucket: 'metal' });
  });
  [-0.45, 0.35].forEach((oy) => {
    b.addBox(w - 0.08, 0.05, 0.11, { pos: [x, winCY + oy, z], color: 0xd4dfe5, bucket: 'metal' });
  });
  // 頂部橫樑
  b.addBox(w + 0.1, 0.32, 0.32, { pos: [x, winCY + winH / 2 + 0.2, z + 0.02], color: 0xffffff });

  // 禮堂窗外分體式冷氣室外機（呼應校舍正面地下藍棚上方一整排冷氣主機）
  if (hasOutdoorUnit) {
    const ux = x;
    const uy = y + 0.36;
    b.addBox(0.82, 0.58, 0.38, { pos: [ux, uy, z + 0.34], color: 0xf1f5f4 });
    b.addCyl(0.21, 0.21, 0.06, 10, { pos: [ux - 0.12, uy, z + 0.54], rot: [Math.PI / 2, 0, 0], color: 0x3b4852, bucket: 'metal' });
    b.addBox(0.86, 0.06, 0.42, { pos: [ux, uy - 0.32, z + 0.34], color: 0x7c8b94, bucket: 'metal' });
  }
}

/**
 * 走廊立體欄杆（底牆 + 立柱 + 半透明隔板 + 金屬圓管扶手）
 */
export function addCorridorRailing(b, { xStart, xEnd, y, z, accentColor = 0xcfe8d8 }) {
  const len = xEnd - xStart;
  const cx = (xStart + xEnd) / 2;

  // 底部實心女兒矮牆
  b.addBox(len, 0.58, 0.18, { pos: [cx, y + 0.36, z], color: accentColor });
  // 矮牆頂部白色壓頂線
  b.addBox(len + 0.08, 0.08, 0.24, { pos: [cx, y + 0.67, z], color: 0xffffff });
  // 半透明安全隔板
  b.addBox(len - 0.12, 0.28, 0.05, { pos: [cx, y + 0.85, z], color: 0xbce3ed, bucket: 'glass' });
  // 頂部不鏽鋼圓管扶手
  b.addBox(len + 0.08, 0.07, 0.1, { pos: [cx, y + 1.03, z], color: 0xdbe5ea, bucket: 'metal' });

  // 規律立柱
  const steps = Math.max(2, Math.round(len / 2.2));
  for (let i = 0; i <= steps; i++) {
    const px = xStart + (len * i) / steps;
    b.addBox(0.08, 0.42, 0.12, { pos: [px, y + 0.84, z], color: 0xb9c7cf, bucket: 'metal' });
  }
}

/**
 * 東翼正門立面、雙語校名牌樓、大門玻璃門框、階梯與彩繪迎賓門楣（精準還原 校舍_3.jpg）
 */
export function createEastMainEntranceLandmark() {
  const group = new THREE.Group();
  group.name = 'EastMainEntranceLandmark';

  const b = new PartBuilder();

  // 1. 東翼地下雙拱門柱與迎賓階梯（對應 校舍_3.jpg 右側正門大樓）
  const baseX = 17.25;
  const faceZ = 6.02;
  // 左、中、右三根粗壯白柱
  [14.95, 16.95, 19.55].forEach((px) => {
    b.addBox(0.42, 3.1, 0.52, { pos: [px, 1.55, faceZ], color: 0xf7f9fa });
  });
  // 上方雙語校名厚橫樑（Signage Beam）
  b.addBox(5.1, 0.92, 0.56, { pos: [baseX, 2.74, faceZ + 0.06], color: 0xf8faf9 });
  // 右側銀灰金屬水平百葉格柵（校舍_3.jpg 右下角經典百葉窗）
  b.addBox(2.35, 1.05, 0.24, { pos: [18.25, 0.55, faceZ - 0.05], color: 0xe6eae8 });
  for (let i = 0; i < 6; i++) {
    b.addBox(2.28, 0.07, 0.14, { pos: [18.25, 1.24 + i * 0.16, faceZ - 0.02], color: 0x64748b, bucket: 'metal' });
  }
  // 左側入口大門玻璃門框與兩級迎賓台階
  b.addBox(1.85, 0.12, 0.16, { pos: [15.95, 2.24, faceZ - 0.12], color: 0x475569, bucket: 'metal' });
  b.addBox(1.65, 2.15, 0.06, { pos: [15.95, 1.12, faceZ - 0.18], color: 0x7cb3d1, bucket: 'glass' });
  b.addBox(2.2, 0.12, 0.72, { pos: [15.95, 0.08, faceZ + 0.42], color: 0xe3dcd0 });
  b.addBox(2.2, 0.12, 0.42, { pos: [15.95, 0.18, faceZ + 0.26], color: 0xeee8de });

  // 2. 中間校門（連接主樓與東翼的入口門廊，對應 校舍_3.jpg 中央深啡色鐵門與彩色橫額）
  const gateX = 11.4;
  // 門廊雨遮頂蓋
  b.addBox(6.4, 0.26, 2.6, { pos: [gateX, 2.95, 4.9], color: 0xf7f9fa });
  // 雙開深啡金屬校門（含門框、門扇與玻璃視窗）
  b.addBox(3.4, 0.14, 0.18, { pos: [gateX, 2.38, 5.7], color: 0x4b3b34, bucket: 'metal' });
  [-0.85, 0.85].forEach((ox) => {
    b.addBox(1.55, 2.28, 0.12, { pos: [gateX + ox, 1.15, 5.7], color: 0x5c463c });
    b.addBox(0.55, 0.75, 0.16, { pos: [gateX + ox, 1.55, 5.7], color: 0x8cc2db, bucket: 'glass' });
  });
  // 彩色迎賓橫額框
  b.addBox(4.8, 0.66, 0.18, { pos: [gateX, 2.75, 5.96], color: 0x3b82c4 });
  b.addBox(4.5, 0.5, 0.22, { pos: [gateX, 2.75, 5.98], color: 0xf4b942 });

  // 3. 地下校舍正面入口藍色波浪遮陽雨篷 + 支撐斜撐 + 玻璃拉門（校舍_2.jpg 左下）
  b.addBox(18.6, 0.14, 1.45, { pos: [-3.0, 2.52, 6.68], rot: [0.2, 0, 0], color: 0x3482bf });
  for (let x = -11.5; x <= 5.5; x += 2.8) {
    b.addBox(0.08, 0.08, 1.48, { pos: [x, 2.46, 6.68], rot: [0.2, 0, 0], color: 0xdbe6ed, bucket: 'metal' });
    b.addBox(0.07, 0.65, 0.07, { pos: [x, 2.22, 6.26], rot: [-0.65, 0, 0], color: 0x94a3b8, bucket: 'metal' });
  }

  group.add(b.build({ name: 'EntranceArchitecture' }));

  // 4. 高清 Canvas 繪製東翼雙語橫排校名招牌（「彩雲聖若瑟小學 / Choi Wan St. Joseph's Primary School」）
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
    new THREE.PlaneGeometry(4.8, 0.92),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.35 })
  );
  signMesh.position.set(baseX, 2.74, faceZ + 0.36);
  group.add(signMesh);

  return group;
}

/**
 * 高細節天台微縮設施（分體冷氣室外機群、立體儲水塔、太陽能板陣列、綠化花槽、安全護欄）
 */
export function createDetailedRooftop(roofY) {
  const group = new THREE.Group();
  group.name = 'RoofGroup';
  group.position.y = roofY;
  group.userData.baseY = roofY;

  const b = new PartBuilder();

  // 1. 三翼天台樓板與四周白色女兒牆（Parapet）
  const slabs = [
    { x: -4.35, z: 3.6, w: 21.0, d: 5.3 },
    { x: 11.5, z: -3.8, w: 11.5, d: 5.3 },
    { x: 17.25, z: 3.6, w: 5.0, d: 5.3 },
    { x: 3.8, z: -0.15, w: 29.8, d: 2.7 },
  ];
  slabs.forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.32, d, { pos: [x, 0.16, z], color: 0xe3eae7 });
    // 外凸屋簷線
    b.addBox(w + 0.3, 0.16, d + 0.3, { pos: [x, 0.34, z], color: 0xffffff });
  });

  // 2. 天台安全鋼管護欄（呼應 校舍.jpg 屋頂綠色鐵絲網／安全欄杆）
  const addRoofRail = (x1, z1, x2, z2) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    b.addBox(0.06, 0.06, len, { pos: [mx, 1.15, mz], rot: [0, angle, 0], color: 0x6ba68a, bucket: 'metal' });
    b.addBox(0.05, 0.05, len, { pos: [mx, 0.78, mz], rot: [0, angle, 0], color: 0x6ba68a, bucket: 'metal' });
    const count = Math.max(2, Math.round(len / 2.2));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      b.addBox(0.07, 0.86, 0.07, { pos: [x1 + dx * t, 0.76, z1 + dz * t], color: 0x6ba68a, bucket: 'metal' });
    }
  };
  // 主翼天台圍欄
  addRoofRail(-14.6, 6.1, 6.0, 6.1);
  addRoofRail(-14.6, 1.1, -14.6, 6.1);
  addRoofRail(6.0, 1.1, 6.0, 6.1);
  // 東翼與後翼圍欄
  addRoofRail(14.8, 6.1, 19.6, 6.1);
  addRoofRail(19.6, 1.1, 19.6, 6.1);
  addRoofRail(5.9, -6.3, 17.1, -6.3);

  // 3. 樓梯塔天台出入口機房（附檢修門、百葉窗與雨簷）
  [
    { x: -13.4, z: 3.6, w: 2.6, d: 4.5 },
    { x: 16.1, z: -3.8, w: 2.1, d: 4.3 },
  ].forEach(({ x, z, w, d }) => {
    b.addBox(w, 1.85, d, { pos: [x, 1.24, z], color: 0xf7f9fa });
    b.addBox(w + 0.24, 0.18, d + 0.24, { pos: [x, 2.22, z], color: 0xd9e8df });
    b.addBox(0.12, 1.35, 0.85, { pos: [x + w / 2 + 0.04, 1.0, z], color: 0x64748b, bucket: 'metal' });
    b.addBox(0.8, 0.38, 0.12, { pos: [x, 1.65, z + d / 2 + 0.04], color: 0x94a3b8, bucket: 'metal' });
  });

  // 4. 太陽能光電板陣列（含金屬支架、深藍太陽能片與銀框格線，共 4 組）
  [-9.8, -5.8, -1.8, 2.2].forEach((sx) => {
    // 傾斜支架四支腳
    [-1.1, 1.1].forEach((ox) => {
      b.addBox(0.08, 0.65, 0.08, { pos: [sx + ox, 0.65, 2.7], color: 0x94a3b8, bucket: 'metal' });
      b.addBox(0.08, 0.32, 0.08, { pos: [sx + ox, 0.48, 4.35], color: 0x94a3b8, bucket: 'metal' });
    });
    // 銀色外框與深藍光伏面板
    b.addBox(2.95, 0.08, 2.05, { pos: [sx, 0.84, 3.52], rot: [0.24, 0, 0], color: 0xdce4ea, bucket: 'metal' });
    b.addBox(2.78, 0.1, 1.88, { pos: [sx, 0.85, 3.52], rot: [0.24, 0, 0], color: 0x1d436b });
    // 面板格線
    b.addBox(0.04, 0.11, 1.88, { pos: [sx, 0.86, 3.52], rot: [0.24, 0, 0], color: 0x8bb8e0, bucket: 'metal' });
    b.addBox(2.78, 0.11, 0.04, { pos: [sx, 0.86, 3.52], rot: [0.24, 0, 0], color: 0x8bb8e0, bucket: 'metal' });
  });

  // 5. 高架立體儲水塔（4 支鋼架腳 + 橫撐 + 圓筒水缸 + 圓頂蓋 + 爬梯 + 水管）
  const tx = 13.4;
  const tz = -3.8;
  [[-0.65, -0.65], [0.65, -0.65], [-0.65, 0.65], [0.65, 0.65]].forEach(([ox, oz]) => {
    b.addBox(0.1, 1.15, 0.1, { pos: [tx + ox, 0.9, tz + oz], color: 0x64748b, bucket: 'metal' });
  });
  b.addBox(1.5, 0.14, 1.5, { pos: [tx, 1.48, tz], color: 0x94a3b8, bucket: 'metal' });
  b.addCyl(0.86, 0.88, 1.55, 12, { pos: [tx, 2.32, tz], color: 0xdbe5e8, bucket: 'metal' });
  b.addCone(0.9, 0.42, 12, { pos: [tx, 3.3, tz], color: 0xc2d4d9, bucket: 'metal' });
  b.addCyl(0.08, 0.08, 1.35, 6, { pos: [tx + 0.96, 1.2, tz], color: 0x475569, bucket: 'metal' });

  // 6. 天台分體式冷氣室外機組（主機箱 + 風扇護網 + 底座 + 冷媒管，共 5 部）
  [
    [16.1, 2.4], [17.3, 2.4], [18.5, 2.4], [7.4, -2.5], [8.7, -2.5],
  ].forEach(([ax, az]) => {
    b.addBox(0.92, 0.14, 0.62, { pos: [ax, 0.4, az], color: 0xbec7c4 });
    b.addBox(0.86, 0.68, 0.52, { pos: [ax, 0.8, az], color: 0xf1f5f4 });
    // 風扇圓形格柵與葉片中心
    b.addCyl(0.24, 0.24, 0.06, 10, { pos: [ax - 0.12, 0.82, az + 0.26], rot: [Math.PI / 2, 0, 0], color: 0x374151, bucket: 'metal' });
    b.addCyl(0.08, 0.08, 0.08, 8, { pos: [ax - 0.12, 0.82, az + 0.27], rot: [Math.PI / 2, 0, 0], color: 0x9ca3af, bucket: 'metal' });
    b.addBox(0.18, 0.42, 0.06, { pos: [ax + 0.26, 0.8, az + 0.26], color: 0xcbd5e1, bucket: 'metal' });
  });

  // 7. 天台生態花槽（木圍框 + 泥土 + 多叢 Low-Poly 灌木與小花）
  [
    { x: 9.8, z: -4.4, w: 3.4, d: 1.4 },
    { x: 17.25, z: 4.5, w: 3.2, d: 1.3 },
  ].forEach(({ x, z, w, d }) => {
    b.addBox(w, 0.38, d, { pos: [x, 0.52, z], color: 0xa97851 });
    b.addBox(w - 0.24, 0.34, d - 0.24, { pos: [x, 0.56, z], color: 0x6b503b });
    for (let ox = -w * 0.34; ox <= w * 0.35; ox += 0.72) {
      b.addDodeca(0.34, 0, { pos: [x + ox, 0.92, z + ((ox * 13) % 0.18)], color: 0x56a664 });
      b.addIco(0.22, 0, { pos: [x + ox + 0.16, 1.06, z - 0.1], color: 0x7bc777 });
    }
  });

  group.add(b.build({ name: 'RooftopDetails' }));
  return group;
}

/* ============================================================================
   2. 用室內部高細節微縮家具工廠（依用室類型專屬拼裝）
   ============================================================================ */

/**
 * 單組多零件學生桌椅（桌面 + 4支金屬桌腳 + 桌下書箱 + 椅面 + 椅背 + 2支椅腳框 = 9 零件）
 */
function addStudentDeskAndChair(b, x, z, {
  deskTopColor = 0xf2dec0,
  chairColor = 0x5ea3cf,
  rotY = 0,
} = {}) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const tx = (lx, lz) => [x + lx * cos - lz * sin, x + lx * sin + lz * cos];

  // 桌面與書斗
  b.addBox(0.76, 0.06, 0.48, { pos: [x, 0.84, z], rot: [0, rotY, 0], color: deskTopColor });
  b.addBox(0.64, 0.1, 0.36, { pos: [x, 0.75, z], rot: [0, rotY, 0], color: 0x8d9aa6, bucket: 'metal' });
  // 4 支金屬桌腳
  [[-0.32, -0.18], [0.32, -0.18], [-0.32, 0.18], [0.32, 0.18]].forEach(([lx, lz]) => {
    const px = x + lx * cos - lz * sin;
    const pz = z + lx * sin + lz * cos;
    b.addBox(0.045, 0.42, 0.045, { pos: [px, 0.62, pz], color: 0x64748b, bucket: 'metal' });
  });

  // 椅子（置於桌面後方 +0.34）
  const cx = x - 0.34 * sin;
  const cz = z + 0.34 * cos;
  b.addBox(0.36, 0.05, 0.34, { pos: [cx, 0.64, cz], rot: [0, rotY, 0], color: chairColor });
  const bx = x - 0.49 * sin;
  const bz = z + 0.49 * cos;
  b.addBox(0.36, 0.28, 0.05, { pos: [bx, 0.79, bz], rot: [0, rotY, 0], color: chairColor });
  [-0.14, 0.14].forEach((ox) => {
    const px = cx + ox * cos;
    const pz = cz + ox * sin;
    b.addBox(0.04, 0.22, 0.28, { pos: [px, 0.52, pz], rot: [0, rotY, 0], color: 0x64748b, bucket: 'metal' });
  });
}

/**
 * 電子白板／黑板組件（外鋁框 + 板面 + 粉筆槽 + 講台）
 */
function addWhiteboardAndPodium(b, x, z, rotY = 0) {
  b.addBox(2.2, 0.92, 0.08, { pos: [x, 1.32, z], rot: [0, rotY, 0], color: 0x94a3b8, bucket: 'metal' });
  b.addBox(2.04, 0.76, 0.1, { pos: [x, 1.32, z], rot: [0, rotY, 0], color: 0xf8fafc });
  b.addBox(1.85, 0.06, 0.18, { pos: [x, 0.85, z + 0.06], rot: [0, rotY, 0], color: 0xcbd5e1, bucket: 'metal' });
  // 教師講台與講桌
  b.addBox(1.1, 0.12, 0.75, { pos: [x + 0.7, 0.46, z + 0.65], color: 0xc9a074 });
  b.addBox(0.75, 0.46, 0.48, { pos: [x + 0.7, 0.75, z + 0.65], color: 0xa97b50 });
}

/**
 * 多層書架（木框 + 3層隔板 + 15+ 本錯落多彩低多邊形書本）
 */
function addBookshelfWithBooks(b, x, z, rotY = 0) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const toW = (lx, lz) => [x + lx * cos - lz * sin, z + lx * sin + lz * cos];

  // 書架外框（左右側板 + 背板 + 上下與中層隔板）
  [-0.78, 0.78].forEach((ox) => {
    const [px, pz] = toW(ox, 0);
    b.addBox(0.08, 1.35, 0.4, { pos: [px, 1.08, pz], rot: [0, rotY, 0], color: 0x9c6d44 });
  });
  const [bx, bz] = toW(0, -0.17);
  b.addBox(1.6, 1.35, 0.06, { pos: [bx, 1.08, bz], rot: [0, rotY, 0], color: 0x825937 });
  [0.44, 0.86, 1.28, 1.7].forEach((sy) => {
    b.addBox(1.62, 0.06, 0.4, { pos: [x, sy, z], rot: [0, rotY, 0], color: 0xb07d50 });
  });

  // 錯落排列的多彩低多邊形書本群
  const bookPalette = [0xe76f51, 0x2a9d8f, 0xe9c46a, 0x457b9d, 0xf4a261, 0x8367c7, 0x52b788];
  [0.64, 1.06, 1.48].forEach((rowY, rIdx) => {
    for (let i = 0; i < 6; i++) {
      const lx = -0.58 + i * 0.23;
      const bh = 0.26 + ((i + rIdx) % 3) * 0.04;
      const tilt = i === 5 ? 0.18 : 0;
      const [px, pz] = toW(lx, 0.04);
      b.addBox(0.14, bh, 0.24, {
        pos: [px, rowY - (0.34 - bh) / 2, pz],
        rot: [0, rotY, tilt],
        color: bookPalette[(i * 2 + rIdx * 3) % bookPalette.length],
      });
    }
  });
}

/**
 * 桌上型電腦組件（底座 + 支架 + 顯示器外殼 + 微發光螢幕 + 鍵盤）
 */
function addDesktopPC(b, x, y, z, rotY = 0) {
  b.addBox(0.24, 0.03, 0.18, { pos: [x, y + 0.02, z], rot: [0, rotY, 0], color: 0x334155, bucket: 'metal' });
  b.addBox(0.05, 0.16, 0.05, { pos: [x, y + 0.11, z - 0.03], rot: [0, rotY, 0], color: 0x475569, bucket: 'metal' });
  b.addBox(0.46, 0.3, 0.05, { pos: [x, y + 0.26, z - 0.03], rot: [0, rotY, 0], color: 0x1e293b });
  b.addBox(0.4, 0.24, 0.06, { pos: [x, y + 0.26, z - 0.02], rot: [0, rotY, 0], color: 0x38bdf8, bucket: 'glow' });
  b.addBox(0.34, 0.03, 0.12, { pos: [x, y + 0.02, z + 0.16], rot: [0, rotY, 0], color: 0x475569 });
}

/**
 * 微縮 3D 打印機模型（龍門框 + 底座 + 打印熱床 + 擠出頭 + 料卷 + 微發光作業燈）
 */
function add3DPrinter(b, x, y, z) {
  b.addBox(0.54, 0.1, 0.5, { pos: [x, y + 0.05, z], color: 0x1e293b });
  b.addBox(0.06, 0.52, 0.06, { pos: [x - 0.22, y + 0.34, z - 0.18], color: 0x334155, bucket: 'metal' });
  b.addBox(0.06, 0.52, 0.06, { pos: [x + 0.22, y + 0.34, z - 0.18], color: 0x334155, bucket: 'metal' });
  b.addBox(0.52, 0.06, 0.08, { pos: [x, y + 0.58, z - 0.18], color: 0x334155, bucket: 'metal' });
  b.addBox(0.36, 0.04, 0.34, { pos: [x, y + 0.13, z + 0.04], color: 0x94a3b8, bucket: 'metal' });
  // 擠出頭與小模型作品
  b.addBox(0.12, 0.12, 0.12, { pos: [x, y + 0.36, z], color: 0x0ea5e9 });
  b.addBox(0.1, 0.1, 0.1, { pos: [x, y + 0.2, z + 0.04], color: 0x34d399, bucket: 'glow' });
  // 頂部耗材捲軸
  b.addCyl(0.12, 0.12, 0.08, 10, { pos: [x + 0.12, y + 0.68, z - 0.18], rot: [0, 0, Math.PI / 2], color: 0xf97316 });
}

/**
 * 依據用室資料建立專屬的多組件低多邊形室內家具群組
 */
export function createRoomInteriorFurniture(room) {
  const b = new PartBuilder();
  const { w, d } = room.bounds;

  // --- A. 404–405 STEAM ROOM（還原 4f-404-steam-room.webp：綠椅協作長桌、3D 打印機、電腦站、無人機飛環）---
  if (room.id === '4f-404-steam-room') {
    // 靠窗工作長台（放置 3 部 3D 打印機 + 3 部編程電腦）
    b.addBox(w - 1.2, 0.44, 0.72, { pos: [0, 0.64, -d / 2 + 0.65], color: 0x334155 });
    b.addBox(w - 1.12, 0.06, 0.78, { pos: [0, 0.88, -d / 2 + 0.65], color: 0xe2e8f0 });
    [-2.8, -1.8, -0.8].forEach((px) => add3DPrinter(b, px, 0.91, -d / 2 + 0.65));
    [0.5, 1.5, 2.5].forEach((px) => addDesktopPC(b, px, 0.91, -d / 2 + 0.65, 0));

    // 3 組白藍邊協作實驗桌 + 鮮綠色人體工學椅
    [-2.4, 0.0, 2.4].forEach((tx) => {
      b.addBox(1.55, 0.07, 0.92, { pos: [tx, 0.86, 0.55], color: 0xf8fafc });
      b.addBox(1.6, 0.04, 0.96, { pos: [tx, 0.84, 0.55], color: 0x2563eb });
      [[-0.68, -0.38], [0.68, -0.38], [-0.68, 0.38], [0.68, 0.38]].forEach(([ox, oz]) => {
        b.addBox(0.06, 0.44, 0.06, { pos: [tx + ox, 0.62, 0.55 + oz], color: 0x334155, bucket: 'metal' });
      });
      // 鮮綠色課室椅
      [-0.4, 0.4].forEach((cx) => {
        [-0.62, 0.62].forEach((cz) => {
          b.addBox(0.32, 0.05, 0.3, { pos: [tx + cx, 0.64, 0.55 + cz], color: 0x4ca64c });
          b.addBox(0.32, 0.28, 0.05, { pos: [tx + cx, 0.79, 0.55 + cz + (cz > 0 ? 0.13 : -0.13)], color: 0x3d8f3d });
        });
      });
    });
    // 天花垂吊無人機穿越飛環
    b.addTorus(0.55, 0.045, 6, 16, { pos: [-0.8, 1.85, 0.1], rot: [0, 0.4, 0], color: 0x38bdf8, bucket: 'glow' });
    b.addTorus(0.45, 0.04, 6, 16, { pos: [1.4, 1.8, -0.2], rot: [0, -0.3, 0], color: 0x2dd4bf, bucket: 'glow' });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- B. 301–302 圖書館（還原 3f-301-library.webp：多層書架＋多彩書本、雲朵閱讀桌、閱讀沙發軟墊）---
  if (room.id === '3f-301-library') {
    [-2.7, -0.8, 1.1, 3.0].forEach((bx) => addBookshelfWithBooks(b, bx, -d / 2 + 0.55, 0));
    // 三組色彩繽紛的圓潤／雲朵閱讀桌＋小圓椅
    [
      { x: -2.0, z: 0.65, c: 0xf4d35e, chair: 0x2a62b6 },
      { x: 0.4, z: 0.85, c: 0xf4978e, chair: 0xf4c430 },
      { x: 2.5, z: 0.55, c: 0x90be6d, chair: 0x3a86ff },
    ].forEach(({ x, z, c, chair }) => {
      b.addCyl(0.74, 0.74, 0.07, 10, { pos: [x, 0.8, z], color: c });
      b.addCyl(0.1, 0.14, 0.38, 8, { pos: [x, 0.58, z], color: 0xe2e8f0, bucket: 'metal' });
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.4;
        b.addCyl(0.18, 0.18, 0.24, 8, { pos: [x + Math.cos(a) * 0.92, 0.54, z + Math.sin(a) * 0.92], color: chair });
      }
    });
    // 閱讀角造型軟墊沙發
    b.addBox(1.5, 0.28, 0.62, { pos: [-3.4, 0.56, 1.3], color: 0x6c8cd5 });
    b.addBox(1.5, 0.42, 0.16, { pos: [-3.4, 0.78, 1.54], color: 0x5574bd });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- C. 1/F 禮堂（高低舞台 + 台階 + 紅色幕布框架 + 講台 + 整齊觀眾席）---
  if (room.id === '1f-hall') {
    // 舞台地台與台階
    const sx = w / 2 - 1.45;
    b.addBox(2.2, 0.46, d - 0.9, { pos: [sx, 0.65, 0], color: 0x9e6f47 });
    b.addBox(0.36, 0.24, 1.5, { pos: [sx - 1.25, 0.54, 0], color: 0xb68559 });
    // 舞台兩側勃根地紅幕布與頂部橫幔
    b.addBox(0.32, 1.55, 0.62, { pos: [sx - 0.85, 1.55, -d / 2 + 0.75], color: 0x9b2c3b });
    b.addBox(0.32, 1.55, 0.62, { pos: [sx - 0.85, 1.55, d / 2 - 0.75], color: 0x9b2c3b });
    b.addBox(0.36, 0.28, d - 0.9, { pos: [sx - 0.85, 2.25, 0], color: 0x82202e });
    // 舞台木講台
    b.addBox(0.45, 0.68, 0.52, { pos: [sx - 0.45, 1.22, 0], color: 0x7a4e2d });
    // 觀眾席整齊排列長椅（4 排 × 2 列）
    for (let row = 0; row < 4; row++) {
      const rx = -w / 2 + 1.15 + row * 1.15;
      [-0.9, 0.9].forEach((rz) => {
        b.addBox(0.42, 0.08, 1.35, { pos: [rx, 0.64, rz], color: 0x3b6e8c });
        b.addBox(0.08, 0.34, 1.35, { pos: [rx - 0.18, 0.82, rz], color: 0x2c5670 });
        b.addBox(0.36, 0.22, 0.08, { pos: [rx, 0.52, rz - 0.58], color: 0x64748b, bucket: 'metal' });
        b.addBox(0.36, 0.22, 0.08, { pos: [rx, 0.52, rz + 0.58], color: 0x64748b, bucket: 'metal' });
      });
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- D. 107 英語室（還原 1f-107-english.webp：橙/綠/黃/藍六角分組桌與彩牆）---
  if (room.id === '1f-107-english') {
    const groups = [
      { x: -0.9, z: -0.6, c: 0xf48c42 },
      { x: 0.9, z: -0.6, c: 0x8ac926 },
      { x: -0.9, z: 0.85, c: 0xffca3a },
      { x: 0.9, z: 0.85, c: 0x72c8e8 },
    ];
    groups.forEach(({ x, z, c }) => {
      b.addCyl(0.58, 0.58, 0.07, 6, { pos: [x, 0.8, z], color: c });
      b.addCyl(0.08, 0.12, 0.38, 6, { pos: [x, 0.58, z], color: 0x94a3b8, bucket: 'metal' });
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        b.addBox(0.26, 0.28, 0.26, { pos: [x + Math.cos(a) * 0.72, 0.58, z + Math.sin(a) * 0.72], color: 0x2563eb });
      }
    });
    // 淺木色整排儲物櫃
    b.addBox(w - 0.8, 1.25, 0.4, { pos: [0, 1.02, -d / 2 + 0.45], color: 0xdcc7a8 });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- E. 307 華彩軒（還原 3f-307-chinese-culture.webp：古風實木書法桌、毛筆架、中式宮燈）---
  if (room.id === '3f-307-chinese-culture') {
    [-0.95, 0.95].forEach((tx) => {
      [-0.75, 0.65].forEach((tz) => {
        // 深胡桃木書法長桌
        b.addBox(1.25, 0.07, 0.62, { pos: [tx, 0.84, tz], color: 0x5c3a21 });
        [[-0.54, -0.24], [0.54, -0.24], [-0.54, 0.24], [0.54, 0.24]].forEach(([ox, oz]) => {
          b.addBox(0.06, 0.44, 0.06, { pos: [tx + ox, 0.6, tz + oz], color: 0x4a2e1a });
        });
        // 桌面白宣紙與直立毛筆架
        b.addBox(0.68, 0.02, 0.42, { pos: [tx - 0.12, 0.88, tz], color: 0xfbf7ec });
        b.addBox(0.22, 0.34, 0.06, { pos: [tx + 0.4, 1.04, tz - 0.14], color: 0x4a2e1a });
      });
    });
    // 懸掛中式暖光宮燈
    [-0.9, 0.9].forEach((lx) => {
      b.addCyl(0.14, 0.14, 0.34, 6, { pos: [lx, 1.85, 0], color: 0xfef08a, bucket: 'glow' });
      b.addCyl(0.18, 0.18, 0.06, 6, { pos: [lx, 2.04, 0], color: 0x7c2d12 });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- F. 音樂室 / 中西樂室（微縮三角鋼琴 + 譜架 + 階梯排練座）---
  if (room.id === '3f-306-music' || room.id === '4f-401-orchestra') {
    // 微縮黑色三角鋼琴（琴身 + 掀開琴蓋 + 琴鍵盤 + 3腳 + 琴凳）
    b.addBox(1.1, 0.3, 1.15, { pos: [-0.95, 0.95, -0.85], color: 0x1e242b });
    b.addBox(1.05, 0.05, 1.08, { pos: [-0.95, 1.24, -0.9], rot: [0, 0, -0.32], color: 0x111827 });
    b.addBox(0.95, 0.07, 0.22, { pos: [-0.95, 0.88, -0.2], color: 0xf8fafc });
    [[-1.4, -1.3], [-0.5, -1.3], [-0.95, -0.35]].forEach(([px, pz]) => {
      b.addCyl(0.05, 0.04, 0.45, 6, { pos: [px, 0.62, pz], color: 0x111827 });
    });
    b.addBox(0.62, 0.28, 0.28, { pos: [-0.95, 0.58, 0.16], color: 0x334155 });
    // 譜架與排練椅
    [0.5, 1.25].forEach((mx) => {
      [-0.5, 0.65].forEach((mz) => {
        b.addCyl(0.03, 0.04, 0.58, 6, { pos: [mx, 0.72, mz - 0.28], color: 0x475569, bucket: 'metal' });
        b.addBox(0.32, 0.22, 0.04, { pos: [mx, 1.04, mz - 0.28], rot: [-0.45, 0, 0], color: 0xf8fafc });
        b.addBox(0.32, 0.28, 0.32, { pos: [mx, 0.56, mz + 0.15], color: 0x7c67c9 });
      });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- G. 視藝室 / 視藝展覽（藝術大工作枱 + 三腳畫架與彩畫框）---
  if (room.id === '2f-202-visual-arts' || room.id === '4f-403-art-gallery') {
    [-0.9, 0.9].forEach((ex, i) => {
      // 木質三腳畫架 + 彩色畫布
      b.addBox(0.06, 1.15, 0.06, { pos: [ex - 0.18, 0.98, -0.8], rot: [0.18, 0, 0.12], color: 0xa47148 });
      b.addBox(0.06, 1.15, 0.06, { pos: [ex + 0.18, 0.98, -0.8], rot: [0.18, 0, -0.12], color: 0xa47148 });
      b.addBox(0.06, 1.15, 0.06, { pos: [ex, 0.98, -1.15], rot: [-0.28, 0, 0], color: 0xa47148 });
      b.addBox(0.68, 0.54, 0.06, { pos: [ex, 1.14, -0.78], rot: [0.15, 0, 0], color: i === 0 ? 0xf4978e : 0x72c8e8 });
    });
    // 視藝創作長桌
    b.addBox(2.4, 0.08, 1.05, { pos: [0, 0.84, 0.75], color: 0xf5ebe0 });
    [[-1.05, 0.35], [1.05, 0.35], [-1.05, 1.15], [1.05, 1.15]].forEach(([px, pz]) => {
      b.addBox(0.08, 0.44, 0.08, { pos: [px, 0.62, pz], color: 0x64748b, bucket: 'metal' });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- H. 祈禱室（祭台 + 十字架 + 溫馨木長凳）---
  if (room.id === 'gf-prayer-room') {
    b.addBox(1.3, 0.52, 0.65, { pos: [0, 0.68, -1.15], color: 0xb08256 });
    b.addBox(1.36, 0.08, 0.72, { pos: [0, 0.95, -1.15], color: 0xfdfaf4 });
    // 十字架
    b.addBox(0.1, 0.95, 0.08, { pos: [0, 1.5, -1.6], color: 0xd4a34f });
    b.addBox(0.56, 0.1, 0.08, { pos: [0, 1.68, -1.6], color: 0xd4a34f });
    // 三排木長凳
    [-0.1, 0.65, 1.4].forEach((pz) => {
      b.addBox(2.3, 0.08, 0.36, { pos: [0, 0.64, pz], color: 0xa47148 });
      b.addBox(2.3, 0.28, 0.07, { pos: [0, 0.78, pz + 0.16], color: 0x8f5e38 });
    });
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- I. 有蓋操場 / 正門（開放空間：展示櫃、詢問櫃檯、休憩長凳）---
  if (room.id === 'gf-covered-playground' || room.id === 'gf-main-entrance') {
    if (room.id === 'gf-main-entrance') {
      // L 型詢問處接待櫃檯 + 電腦
      b.addBox(2.4, 0.72, 0.68, { pos: [-1.4, 0.76, -0.4], color: 0xf4efe6 });
      b.addBox(2.46, 0.08, 0.76, { pos: [-1.4, 1.14, -0.4], color: 0x2e8b6f });
      addDesktopPC(b, -1.4, 1.18, -0.4, 0);
      // 迎賓沙發區
      b.addBox(1.8, 0.36, 0.68, { pos: [2.0, 0.6, 0.4], color: 0xe69f5c });
      b.addBox(1.8, 0.44, 0.16, { pos: [2.0, 0.85, 0.68], color: 0xd48742 });
    } else {
      // 有蓋操場：乒乓球桌與休息長椅
      [-1.8, 1.8].forEach((px) => {
        b.addBox(1.6, 0.07, 0.95, { pos: [px, 0.82, 0], color: 0x2563eb });
        b.addBox(0.04, 0.16, 0.98, { pos: [px, 0.92, 0], color: 0xf8fafc, bucket: 'metal' });
        b.addBox(0.08, 0.4, 0.75, { pos: [px - 0.55, 0.6, 0], color: 0x475569, bucket: 'metal' });
        b.addBox(0.08, 0.4, 0.75, { pos: [px + 0.55, 0.6, 0], color: 0x475569, bucket: 'metal' });
      });
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- J. 行政／教員室／支援／正向室／桌遊室（依分類精細配對）---
  if (room.category === 'support' || room.id.includes('boardgame')) {
    const tableC = room.id.includes('boardgame') ? 0x818cf8 : 0x73c29c;
    [-0.95, 0.95].forEach((tx) => {
      b.addCyl(0.62, 0.62, 0.07, 10, { pos: [tx, 0.78, 0.2], color: tableC });
      b.addCyl(0.09, 0.14, 0.36, 8, { pos: [tx, 0.58, 0.2], color: 0x94a3b8, bucket: 'metal' });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.4;
        b.addBox(0.28, 0.26, 0.28, { pos: [tx + Math.cos(a) * 0.78, 0.56, 0.2 + Math.sin(a) * 0.78], color: 0xf5d0a9 });
      }
    });
    b.addBox(w - 1.1, 1.15, 0.42, { pos: [0, 0.96, -d / 2 + 0.45], color: 0xd9c3a5 });
    return b.build({ name: `Interior_${room.id}` });
  }

  if (room.category === 'admin') {
    const cols = Math.max(2, Math.min(5, Math.floor(w / 2.2)));
    for (let c = 0; c < cols; c++) {
      const dx = -((cols - 1) * 1.95) / 2 + c * 1.95;
      [-0.65, 0.75].forEach((dz) => {
        b.addBox(1.2, 0.07, 0.65, { pos: [dx, 0.84, dz], color: 0xe8d9c5 });
        b.addBox(0.32, 0.44, 0.56, { pos: [dx + 0.4, 0.6, dz], color: 0xc2d0db });
        addDesktopPC(b, dx - 0.15, 0.88, dz, 0);
      });
    }
    return b.build({ name: `Interior_${room.id}` });
  }

  // --- K. 標準課室（完整電子白板＋講台＋多組四腳桌椅＋靠牆儲物櫃）---
  addWhiteboardAndPodium(b, 0, -d / 2 + 0.36, 0);
  // 後排靠牆學生儲物櫃
  b.addBox(w - 1.0, 1.02, 0.38, { pos: [0, 0.92, d / 2 - 0.42], color: 0xc9d9e6 });
  // 整齊多組四腳課桌椅
  const cols = Math.max(2, Math.min(8, Math.floor((w - 0.8) / 1.45)));
  const span = (cols - 1) * 1.38;
  for (let c = 0; c < cols; c++) {
    const dx = -span / 2 + c * 1.38;
    addStudentDeskAndChair(b, dx, -0.25, { chairColor: 0x5aa1c9 });
    addStudentDeskAndChair(b, dx, 0.85, { chairColor: 0x5aa1c9 });
  }
  return b.build({ name: `Interior_${room.id}` });
}

/* ============================================================================
   3. 校園戶外微縮環境與造景工廠（樹木、花槽、籃球場、長椅、路燈、白雲）
   ============================================================================ */

/**
 * 多層次 Low-Poly 樹木（InstancedMesh 實例化）：
 * 每棵樹由「三段微彎樹幹 + 兩條分枝 + 5 團不同大小與角度的 Icosahedron/Dodecahedron 樹冠」組成！
 */
export function createInstancedLowPolyTrees(treeSpecs) {
  const trunkBuilder = new PartBuilder();
  // 三段微彎樹幹 + 兩條傾斜分枝
  trunkBuilder.addCyl(0.2, 0.3, 0.95, 7, { pos: [0, 0.48, 0], color: 0x6e4c36 });
  trunkBuilder.addCyl(0.15, 0.21, 0.9, 7, { pos: [0.06, 1.32, 0.04], rot: [0.06, 0, -0.09], color: 0x7b563d });
  trunkBuilder.addCyl(0.1, 0.16, 0.72, 6, { pos: [0.12, 1.98, 0.05], rot: [0, 0, -0.05], color: 0x7b563d });
  trunkBuilder.addCyl(0.07, 0.11, 0.82, 6, { pos: [-0.28, 1.72, 0.12], rot: [0.22, 0, 0.62], color: 0x745039 });
  trunkBuilder.addCyl(0.06, 0.1, 0.76, 6, { pos: [0.36, 1.84, -0.14], rot: [-0.25, 0, -0.58], color: 0x745039 });
  const trunkGeo = trunkBuilder.buildSingleGeometry('solid');

  // 5 團大小、多面體類型與色調各異的切面低多邊形樹冠
  const canopyBuilder = new PartBuilder();
  canopyBuilder.addIco(1.18, 1, { pos: [0.08, 2.55, 0.04], rot: [0.3, 0.5, 0.1], scale: [1.1, 0.88, 1.05], color: 0x458e57 });
  canopyBuilder.addDodeca(0.92, 0, { pos: [-0.72, 2.25, 0.38], rot: [0.6, 0.2, 0.4], color: 0x57a663 });
  canopyBuilder.addIco(0.86, 0, { pos: [0.76, 2.38, -0.32], rot: [0.1, 0.9, 0.5], color: 0x3b7f4d });
  canopyBuilder.addDodeca(0.74, 0, { pos: [0.12, 3.25, -0.1], rot: [0.4, 0.7, 0.2], color: 0x72bc6f });
  canopyBuilder.addIco(0.68, 0, { pos: [-0.25, 2.55, -0.68], rot: [0.8, 0.3, 0.1], color: 0x62b068 });
  const canopyGeo = canopyBuilder.buildSingleGeometry('solid');

  const count = treeSpecs.length;
  const trunkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    flatShading: true,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    flatShading: true,
  });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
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

    // 每棵樹微幅色調變化（保持自然溫暖陽光綠）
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

/**
 * 校園花槽與矮灌木造景（木／石花槽 + 多叢切面灌木 + 彩色小花點綴）
 */
export function createPlanterShrubs(planters) {
  const b = new PartBuilder();
  const flowerColors = [0xf4a261, 0xf28482, 0xf6bd60, 0xfff3b0];

  planters.forEach(({ x, z, w, d }, idx) => {
    b.addBox(w, 0.44, d, { pos: [x, 0.24, z], color: 0xe6dfd3 });
    b.addBox(w + 0.08, 0.08, d + 0.08, { pos: [x, 0.46, z], color: 0xf4f0e8 });
    b.addBox(w - 0.24, 0.38, d - 0.24, { pos: [x, 0.28, z], color: 0x664d3b });

    const steps = Math.max(2, Math.round(w / 0.85));
    for (let i = 0; i < steps; i++) {
      const bx = x - w * 0.34 + (w * 0.68 * i) / Math.max(1, steps - 1);
      const bz = z + ((i % 2 === 0 ? 1 : -1) * d * 0.12);
      b.addDodeca(0.36, 0, { pos: [bx, 0.66, bz], rot: [i, idx, 0.4], color: 0x4fa35f });
      b.addIco(0.24, 0, { pos: [bx + 0.16, 0.78, bz - 0.08], rot: [0.3, i, 0.2], color: 0x76c274 });
      // 點綴小花朵
      b.addIco(0.09, 0, {
        pos: [bx - 0.1, 0.92, bz + 0.12],
        color: flowerColors[(i + idx) % flowerColors.length],
      });
    }
  });

  return b.build({ name: 'CampusPlanterShrubs' });
}

/**
 * 戶外標準籃球場、雙線迷你跑道、高細節立體籃球架與藍色有蓋觀眾長椅（Procedural Canvas + Composite 3D）
 */
export function createOutdoorCourtDiorama() {
  const group = new THREE.Group();
  group.name = 'OutdoorCourtDiorama';

  // 1. 高解析度程式化 Canvas 跑道與籃球場紋理
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 1152;
  const ctx = canvas.getContext('2d');

  // 外圍紅磚跑道
  ctx.fillStyle = '#cf6d55';
  ctx.fillRect(0, 0, 768, 1152);
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 5;
  ctx.strokeRect(24, 24, 720, 1104);
  ctx.strokeRect(62, 62, 644, 1028);

  // 內場翠綠籃球場
  ctx.fillStyle = '#2d8465';
  ctx.fillRect(98, 98, 572, 956);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.strokeRect(122, 128, 524, 896);

  // 中線與中圈
  ctx.beginPath();
  ctx.moveTo(122, 576);
  ctx.lineTo(646, 576);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(384, 576, 82, 0, Math.PI * 2);
  ctx.stroke();

  // 兩端禁區、罰球圈與三分線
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
    new THREE.BoxGeometry(11.8, 0.22, 17.6),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.02 })
  );
  slab.position.set(-22.8, 0.1, 5.2);
  slab.receiveShadow = true;
  group.add(slab);

  // 2. 高細節立體籃球架（底座 + 立柱 + 斜撐臂 + 彎臂 + 半透明籃板 + 橘色籃框 + 籃網 = 9 零件 × 2 座）
  const b = new PartBuilder();
  [-1, 1].forEach((dir) => {
    const zBase = 5.2 + dir * 7.55;
    const xC = -22.8;
    // 配重底座與保護軟墊
    b.addBox(1.1, 0.45, 1.25, { pos: [xC, 0.32, zBase], color: 0x334155 });
    b.addBox(0.32, 1.85, 0.32, { pos: [xC, 1.35, zBase - dir * 0.25], color: 0x2563eb });
    // 主支撐柱與斜向伸臂
    b.addCyl(0.09, 0.11, 2.75, 8, { pos: [xC, 1.65, zBase - dir * 0.25], color: 0x475569, bucket: 'metal' });
    b.addBox(0.14, 0.14, 1.05, { pos: [xC, 2.95, zBase - dir * 0.65], rot: [dir * 0.18, 0, 0], color: 0x475569, bucket: 'metal' });
    b.addBox(0.08, 0.85, 0.08, { pos: [xC, 2.48, zBase - dir * 0.56], rot: [-dir * 0.55, 0, 0], color: 0x64748b, bucket: 'metal' });
    // 半透明籃板 + 白色外框 + 紅色瞄準框
    const boardZ = zBase - dir * 1.1;
    b.addBox(1.62, 1.08, 0.08, { pos: [xC, 2.92, boardZ], color: 0xe8f5fc, bucket: 'glass' });
    b.addBox(1.68, 0.07, 0.11, { pos: [xC, 3.44, boardZ], color: 0xffffff });
    b.addBox(1.68, 0.07, 0.11, { pos: [xC, 2.4, boardZ], color: 0xffffff });
    b.addBox(0.46, 0.34, 0.1, { pos: [xC, 2.78, boardZ - dir * 0.02], color: 0xef4444 });
    // 橘色籃框與白色微縮籃網
    b.addTorus(0.28, 0.04, 6, 14, { pos: [xC, 2.58, boardZ - dir * 0.34], rot: [Math.PI / 2, 0, 0], color: 0xf97316 });
    b.addCone(0.22, 0.34, 8, { pos: [xC, 2.38, boardZ - dir * 0.34], rot: [Math.PI, 0, 0], color: 0xf8fafc, bucket: 'glass' });
  });

  // 3. 球場旁 2 座藍色有蓋觀眾長椅（呼應 校舍.jpg 左下方實景：4 柱 + 弧頂藍棚 + 雙排座椅）
  [2.4, 7.8].forEach((bz) => {
    const bx = -16.1;
    // 4 支金屬棚架立柱
    [[-0.5, -1.45], [0.5, -1.45], [-0.5, 1.45], [0.5, 1.45]].forEach(([ox, oz]) => {
      b.addCyl(0.045, 0.045, 1.9, 6, { pos: [bx + ox, 1.05, bz + oz], color: 0xdbe5eb, bucket: 'metal' });
    });
    // 傾斜藍色半圓頂雨遮
    b.addBox(1.38, 0.1, 3.35, { pos: [bx, 2.02, bz], rot: [0, 0, 0.14], color: 0x4cb0e8 });
    b.addBox(1.42, 0.08, 3.4, { pos: [bx, 1.96, bz], rot: [0, 0, 0.14], color: 0xe2e8f0, bucket: 'metal' });
    // 藍白色雙段座位與椅背
    b.addBox(0.45, 0.08, 2.85, { pos: [bx + 0.08, 0.56, bz], color: 0x77cff5 });
    b.addBox(0.08, 0.36, 2.85, { pos: [bx + 0.3, 0.78, bz], color: 0x5abae8 });
  });

  // 4. 球場周邊防護圍網立柱與橫桿
  for (let z = -3.4; z <= 13.8; z += 2.85) {
    b.addCyl(0.045, 0.045, 2.6, 6, { pos: [-28.8, 1.4, z], color: 0x3b7d63, bucket: 'metal' });
  }
  b.addBox(0.05, 0.05, 17.5, { pos: [-28.8, 2.65, 5.2], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(0.03, 2.4, 17.4, { pos: [-28.8, 1.4, 5.2], color: 0x62a888, bucket: 'glass' });

  group.add(b.build({ name: 'CourtStructures' }));
  return group;
}

/**
 * 升旗台與旗桿（多級圓形石台 + 旗桿 + 頂端金球 + 動態飄揚旗幟）
 */
export function createFlagpoleDais(x, z) {
  const group = new THREE.Group();
  group.name = 'FlagpoleDais';

  const b = new PartBuilder();
  b.addCyl(1.15, 1.28, 0.22, 12, { pos: [x, 0.12, z], color: 0xe4ddd0 });
  b.addCyl(0.75, 0.85, 0.22, 12, { pos: [x, 0.34, z], color: 0xf2ece1 });
  b.addCyl(0.06, 0.1, 8.6, 10, { pos: [x, 4.65, z], color: 0xe2e8f0, bucket: 'metal' });
  b.addIco(0.16, 1, { pos: [x, 9.05, z], color: 0xf4c430, bucket: 'metal' });
  group.add(b.build({ name: 'FlagpoleBase' }));

  const flagGeo = new THREE.PlaneGeometry(1.75, 1.08, 8, 4);
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(x + 0.9, 8.28, z);
  flagMesh.castShadow = true;
  group.add(flagMesh);

  return { group, flagMesh };
}

/**
 * 校園長椅（多條木板 + 金屬支架）、弧臂路燈（燈柱 + 彎臂 + 發光燈罩）與圍牆護欄（InstancedMesh）
 */
export function createInstancedCampusProps({ benches, lamps, bollards }) {
  const group = new THREE.Group();
  group.name = 'InstancedCampusProps';
  const dummy = new THREE.Object3D();

  // --- A. 高細節校園木長椅（3條座板 + 2條背板 + 3個金屬支架 = 8 零件，InstancedMesh）---
  const benchWood = new PartBuilder();
  [-0.18, 0, 0.18].forEach((oz) => {
    benchWood.addBox(2.05, 0.06, 0.14, { pos: [0, 0.48, oz], color: 0xb97f4f });
  });
  [0.68, 0.86].forEach((oy) => {
    benchWood.addBox(2.05, 0.13, 0.06, { pos: [0, oy, -0.28], rot: [-0.15, 0, 0], color: 0xa66e42 });
  });
  const benchMetal = new PartBuilder();
  [-0.82, 0, 0.82].forEach((ox) => {
    benchMetal.addBox(0.08, 0.48, 0.52, { pos: [ox, 0.24, 0], color: 0x334155, bucket: 'metal' });
    benchMetal.addBox(0.07, 0.45, 0.07, { pos: [ox, 0.68, -0.25], rot: [-0.15, 0, 0], color: 0x334155, bucket: 'metal' });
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

  // --- B. 高細節弧臂校園路燈（底座 + 燈柱 + 彎臂 + 燈罩 + 發光燈球 = 6 零件，InstancedMesh）---
  const lampMetal = new PartBuilder();
  lampMetal.addCyl(0.14, 0.2, 0.45, 8, { pos: [0, 0.22, 0], color: 0x475569, bucket: 'metal' });
  lampMetal.addCyl(0.06, 0.1, 4.3, 8, { pos: [0, 2.55, 0], color: 0x64748b, bucket: 'metal' });
  lampMetal.addBox(0.08, 0.08, 0.95, { pos: [0, 4.78, 0.42], rot: [-0.22, 0, 0], color: 0x64748b, bucket: 'metal' });
  lampMetal.addCone(0.28, 0.18, 8, { pos: [0, 4.92, 0.86], color: 0x334155, bucket: 'metal' });
  const lampGlow = new PartBuilder();
  lampGlow.addIco(0.18, 1, { pos: [0, 4.76, 0.86], color: 0xfff3c4, bucket: 'glow' });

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

  // --- C. 校門黃色防撞護柱（呼應 校舍_2.jpg 正門黃色人行道欄柱）---
  if (bollards && bollards.length) {
    const bolB = new PartBuilder();
    bolB.addCyl(0.08, 0.08, 0.85, 8, { pos: [0, 0.42, 0], color: 0xf4b942 });
    bolB.addCyl(0.09, 0.09, 0.12, 8, { pos: [0, 0.72, 0], color: 0xffffff });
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

/**
 * 校園前緣巴士站候車亭＋行人安全圍欄（多零件拼裝，呼應 校舍_2.jpg）
 */
export function createFrontPerimeterAndShelter() {
  const b = new PartBuilder();
  // 矮圍牆基座與金屬行人欄杆
  b.addBox(58, 0.36, 0.38, { pos: [-1.5, 0.24, 16.5], color: 0xd9dee0 });
  b.addBox(58, 0.06, 0.08, { pos: [-1.5, 1.38, 16.5], color: 0x64748b, bucket: 'metal' });
  b.addBox(58, 0.05, 0.06, { pos: [-1.5, 0.88, 16.5], color: 0x64748b, bucket: 'metal' });
  for (let x = -30; x <= 27; x += 2.2) {
    b.addBox(0.07, 1.05, 0.07, { pos: [x, 0.9, 16.5], color: 0x64748b, bucket: 'metal' });
  }

  // 綠色有蓋候車亭（4 支柱 + 圓弧綠棚 + 廣告燈箱 + 長椅）
  const sx = -4.5;
  const sz = 14.8;
  [[-2.8, -0.6], [2.8, -0.6], [-2.8, 0.6], [2.8, 0.6]].forEach(([ox, oz]) => {
    b.addCyl(0.06, 0.06, 2.25, 6, { pos: [sx + ox, 1.2, sz + oz], color: 0x3b7d63, bucket: 'metal' });
  });
  b.addBox(6.4, 0.14, 1.8, { pos: [sx, 2.38, sz], rot: [0.1, 0, 0], color: 0x52a684, bucket: 'glass' });
  b.addBox(6.5, 0.08, 0.12, { pos: [sx, 2.32, sz + 0.88], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(6.5, 0.08, 0.12, { pos: [sx, 2.46, sz - 0.88], color: 0x3b7d63, bucket: 'metal' });
  b.addBox(5.2, 1.15, 0.08, { pos: [sx, 1.32, sz - 0.58], color: 0xcbe8ee, bucket: 'glass' });

  return b.build({ name: 'FrontPerimeterAndShelter' });
}

/**
 * 多切面低多邊形白雲（每朵雲由 6~7 個大小各異的 Icosahedron 拼合而成）
 */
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
