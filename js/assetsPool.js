/**
 * ============================================================================
 * js/assetsPool.js — 【效能核心】全域幾何體、材質與紋理快取池（Assets Pool）
 * ============================================================================
 * 職責：
 * 1. 集中建立並快取所有共享 `THREE.Material`（消光低多邊形固體、金屬、微反光玻璃、
 *    發光體、隔間牆、台座木石草皮等），嚴禁在迴圈內重複 `new` 相同材質。
 * 2. 提供基礎共享 `BufferGeometry` 與決定性「頂點微擾動（Vertex Jittering）」工具，
 *    為樹冠、灌木與白雲賦予手工雕塑般的立體低多邊形切面質感。
 * 3. 快取輕量 Canvas 程式化紋理（512×512 ~ 512×768：籃球場、有蓋操場四線跑道、
 *    一樓禮堂羽毛球實木地板、前庭磚塊、東／西校名招牌、男學生校徽口袋）。
 */

import * as THREE from 'three';

/* ============================================================================
   1. 頂點微擾動工具（Vertex Jittering — 創造手工雕塑感低多邊形切面）
   ============================================================================ */
export function applyVertexJitter(geometry, amount = 0.08, seed = 1) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  // 以空間座標作為雜湊鍵，確保共點頂點同步位移而不產生裂縫
  const cache = new Map();

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const key = `${Math.round(vx * 100)},${Math.round(vy * 100)},${Math.round(vz * 100)}`;

    let offset = cache.get(key);
    if (!offset) {
      const h1 = Math.sin(vx * 12.9898 + vy * 78.233 + vz * 37.719 + seed * 19.31) * 43758.5453;
      const h2 = Math.sin(vx * 39.346 + vy * 11.135 + vz * 83.155 + seed * 41.73) * 24634.6345;
      const h3 = Math.sin(vx * 73.156 + vy * 52.235 + vz * 9.151 + seed * 67.19) * 19283.7465;
      offset = [
        ((h1 - Math.floor(h1)) * 2 - 1) * amount,
        ((h2 - Math.floor(h2)) * 2 - 1) * amount,
        ((h3 - Math.floor(h3)) * 2 - 1) * amount,
      ];
      cache.set(key, offset);
    }
    pos.setXYZ(i, vx + offset[0], vy + offset[1], vz + offset[2]);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/* ============================================================================
   2. 全域材質與紋理快取池（單例 AssetsPool）
   ============================================================================ */
class CampusAssetsPool {
  constructor() {
    this.materials = new Map();
    this.textures = new Map();
    this.geometries = new Map();
  }

  /**
   * 取得共用頂點色 PBR 材質（供 PartBuilder 與 InstancedMesh 共享，壓低記憶體與 Shader 編譯次數）
   */
  getVertexColorMaterial(kind) {
    const key = `vc_${kind}`;
    if (this.materials.has(key)) return this.materials.get(key);

    let mat;
    switch (kind) {
      case 'metal':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.32,
          metalness: 0.62,
          flatShading: true,
        });
        break;
      case 'glass':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.1,
          metalness: 0.36,
          transparent: true,
          opacity: 0.72,
          flatShading: false,
        });
        break;
      case 'glow':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          emissive: 0xffffff,
          emissiveIntensity: 0.56,
          roughness: 0.24,
          metalness: 0.04,
        });
        break;
      case 'foliage':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.82,
          metalness: 0.02,
          flatShading: true,
        });
        break;
      case 'bark':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.0,
          flatShading: true,
        });
        break;
      case 'solid_smooth':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.58,
          metalness: 0.04,
          flatShading: false,
        });
        break;
      case 'metal_smooth':
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.28,
          metalness: 0.68,
          flatShading: false,
        });
        break;
      case 'solid':
      default:
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.72,
          metalness: 0.04,
          flatShading: true,
        });
        break;
    }

    this.materials.set(key, mat);
    return mat;
  }

  /**
   * 取得共用純色平切面標準材質（快取鍵為 color + roughness + metalness + opacity）
   */
  getStandardMaterial(color, { roughness = 0.72, metalness = 0.04, flatShading = true, opacity = 1 } = {}) {
    const key = `std_${color}_${roughness}_${metalness}_${flatShading ? 1 : 0}_${opacity}`;
    if (this.materials.has(key)) return this.materials.get(key);

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      flatShading,
      transparent: opacity < 1,
      opacity,
    });
    this.materials.set(key, mat);
    return mat;
  }

  /**
   * 共用透明點擊碰撞材質（42 間用室共享單一材質實例）
   */
  getHitMaterial() {
    if (!this.materials.has('hit_invisible')) {
      this.materials.set(
        'hit_invisible',
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
      );
    }
    return this.materials.get('hit_invisible');
  }

  /**
   * 共用房間透視隔間牆材質
   */
  getPartitionWallMaterial() {
    if (!this.materials.has('partition_wall')) {
      this.materials.set(
        'partition_wall',
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.65,
          transparent: true,
          opacity: 0.72,
        })
      );
    }
    return this.materials.get('partition_wall');
  }

  /**
   * 共用遊戲熱點翡翠寶石幾何體與材質（8 間含小遊戲用室共享）
   */
  getGameGemAssets() {
    if (!this.geometries.has('game_gem')) {
      this.geometries.set('game_gem', new THREE.OctahedronGeometry(0.26, 0));
    }
    if (!this.materials.has('game_gem')) {
      this.materials.set(
        'game_gem',
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.62,
          roughness: 0.2,
          metalness: 0.3,
          flatShading: true,
        })
      );
    }
    return {
      geometry: this.geometries.get('game_gem'),
      material: this.materials.get('game_gem'),
    };
  }

  /**
   * 取得共用白雲材質
   */
  getCloudMaterial() {
    if (!this.materials.has('cloud_mat')) {
      this.materials.set(
        'cloud_mat',
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.94,
          metalness: 0.0,
          flatShading: true,
          transparent: true,
          opacity: 0.92,
        })
      );
    }
    return this.materials.get('cloud_mat');
  }

  /* ==========================================================================
     3. 輕量程式化 Canvas 紋理快取（512×512 ~ 512×768，確保載入極速）
     ========================================================================== */
  getPaverTexture() {
    if (this.textures.has('paver')) return this.textures.get('paver');
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    // 還原 校舍外圍_google map.png & 校舍_3.jpg 香港校園經典暖沙啡／赤土色人字／交錯連鎖地磚
    ctx.fillStyle = '#b99d7f';
    ctx.fillRect(0, 0, 256, 256);

    const shades = ['#c2a687', '#b59879', '#c8ae90', '#ad9072', '#be9f80'];
    const brickW = 32;
    const brickH = 16;
    for (let row = 0; row < 256 / brickH; row++) {
      const y = row * brickH;
      const offset = row % 2 === 0 ? 0 : brickW / 2;
      for (let col = -1; col <= 256 / brickW; col++) {
        const x = col * brickW + offset;
        const shade = shades[(row * 7 + col * 13 + 32) % shades.length];
        ctx.fillStyle = shade;
        ctx.fillRect(x + 1, y + 1, brickW - 2, brickH - 2);
      }
    }
    // 細緻磚縫陰影
    ctx.strokeStyle = 'rgba(92, 74, 56, 0.28)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y <= 256; y += brickH) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(11, 7);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.textures.set('paver', tex);
    return tex;
  }

  getBasketballCourtTexture() {
    if (this.textures.has('basketball')) return this.textures.get('basketball');
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 768;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#cf6d55';
    ctx.fillRect(0, 0, 512, 768);
    ctx.strokeStyle = 'rgba(255,255,255,0.82)';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, 480, 736);
    ctx.strokeRect(42, 42, 428, 684);

    ctx.fillStyle = '#2d8465';
    ctx.fillRect(66, 66, 380, 636);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.strokeRect(82, 86, 348, 596);

    ctx.beginPath();
    ctx.moveTo(82, 384);
    ctx.lineTo(430, 384);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(256, 384, 54, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#3c9c78';
    ctx.fillRect(184, 86, 144, 120);
    ctx.strokeRect(184, 86, 144, 120);
    ctx.beginPath();
    ctx.arc(256, 206, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(256, 130, 132, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();

    ctx.fillRect(184, 562, 144, 120);
    ctx.strokeRect(184, 562, 144, 120);
    ctx.beginPath();
    ctx.arc(256, 562, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(256, 638, 132, 1.1 * Math.PI, 1.9 * Math.PI);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.textures.set('basketball', tex);
    return tex;
  }

  getCoveredTrackTexture() {
    if (this.textures.has('covered_track')) return this.textures.get('covered_track');
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#8b4538';
    ctx.fillRect(0, 0, 512, 512);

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
    ctx.beginPath();
    ctx.moveTo(padX + 78, padY);
    ctx.lineTo(padX + 78, padY + trackH);
    ctx.stroke();

    for (let i = 0; i < 4; i++) {
      ctx.fillText(String(i + 1), padX + 42, padY + (i + 0.5) * laneH);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set('covered_track', tex);
    return tex;
  }

  getHallBadmintonTexture() {
    if (this.textures.has('hall_badminton')) return this.textures.get('hall_badminton');
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 384;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#cfa876';
    ctx.fillRect(0, 0, 512, 384);

    ctx.strokeStyle = 'rgba(130, 88, 42, 0.16)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 384; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    const cx = 148;
    const cy = 44;
    const cw = 320;
    const ch = 296;
    ctx.strokeRect(cx, cy, cw, ch);
    ctx.strokeRect(cx + 18, cy + 16, cw - 36, ch - 32);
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
    this.textures.set('hall_badminton', tex);
    return tex;
  }

  getEastSignTexture() {
    if (this.textures.has('east_sign')) return this.textures.get('east_sign');
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 160;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 768, 160);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1e293b';
    ctx.font = '800 58px "Noto Sans TC", "PingFang TC", sans-serif';
    ctx.fillText('彩 雲 聖 若 瑟 小 學', 384, 58);
    ctx.font = '700 32px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText("Choi Wan St. Joseph's Primary School", 384, 120);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set('east_sign', tex);
    return tex;
  }

  getWestSignTexture() {
    if (this.textures.has('west_sign')) return this.textures.get('west_sign');
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 1024;
    const ctx = c.getContext('2d');
    const chars = ['彩', '雲', '聖', '若', '瑟', '小', '學'];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 102px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
    chars.forEach((ch, idx) => {
      const cy = 110 + idx * 130;
      ctx.fillStyle = 'rgba(20, 45, 58, 0.22)';
      ctx.fillText(ch, 132, cy + 5);
      ctx.fillStyle = '#1d3544';
      ctx.fillText(ch, 128, cy);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set('west_sign', tex);
    return tex;
  }

  /**
   * 繪製男學生白恤衫口袋上的彩雲校徽迷你貼圖（還原 男學生+書包.png）
   */
  getStudentPocketBadgeTexture() {
    if (this.textures.has('student_badge')) return this.textures.get('student_badge');
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    // 口袋外縫線
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, 108, 108);
    // 彩雲校徽迷你雲朵
    ctx.fillStyle = '#3b82f6';
    ctx.beginPath();
    ctx.arc(46, 66, 22, 0, Math.PI * 2);
    ctx.arc(68, 56, 24, 0, Math.PI * 2);
    ctx.arc(88, 68, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(48, 66, 16, 0, Math.PI * 2);
    ctx.arc(68, 58, 18, 0, Math.PI * 2);
    ctx.arc(86, 68, 13, 0, Math.PI * 2);
    ctx.fill();
    // 彩色 CWSJ 字母點綴
    ctx.font = '900 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ef4444';
    ctx.fillText('C', 47, 72);
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('W', 62, 72);
    ctx.fillStyle = '#10b981';
    ctx.fillText('S', 76, 72);
    ctx.fillStyle = '#2563eb';
    ctx.fillText('J', 88, 72);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set('student_badge', tex);
    return tex;
  }

  /**
   * 柔和圓形腳底接地陰影貼圖（給移動中的 3D 男學生使用，零陰影重繪成本）
   */
  getSoftShadowBlobTexture() {
    if (this.textures.has('shadow_blob')) return this.textures.get('shadow_blob');
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, 'rgba(15, 35, 28, 0.42)');
    grad.addColorStop(0.55, 'rgba(15, 35, 28, 0.16)');
    grad.addColorStop(1, 'rgba(15, 35, 28, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    this.textures.set('shadow_blob', tex);
    return tex;
  }
}

export const assetsPool = new CampusAssetsPool();
