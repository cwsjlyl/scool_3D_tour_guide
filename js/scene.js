/**
 * ============================================================================
 * js/scene.js — Three.js 3D 校園場景建構、PBR 光影管線與互動核心
 * ============================================================================
 * 職責：
 * 1. 建構高質感微縮建築模型風格（Architectural Diorama）的彩雲聖若瑟小學 3D 校舍
 *    （按 2026-2027 平面圖比例還原 G/F 至 6/F 雙翼交錯結構、有蓋操場與戶外籃球場）
 * 2. PBR 光影管線：ACESFilmicToneMapping + SRGBColorSpace + HemisphereLight + 軟陰影日光
 * 3. iPad / Safari 效能治理：限制 PixelRatio <= 2、InstancedMesh 繪製重複物件、暫停渲染控制
 * 4. 樓層分層透視動畫（GSAP 平滑抬升淡出目標樓層以上結構）
 * 5. 防誤觸 Raycaster 點擊偵測（位移 < 5px 才判定點擊）與 3D 浮動標籤螢幕投影
 * 6. 預留 Blender 烘焙 `.glb` 模型替換接口（loadCustomGLBModel）
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const FLOOR_HEIGHT = 3.1;
const FLOOR_ORDER = ['GF', '1F', '2F', '3F', '4F', '5F', '6F'];

export class CampusSceneManager {
  /**
   * @param {Object} options
   * @param {HTMLElement} options.container - 3D 畫布掛載容器
   * @param {HTMLElement} options.pinLayer - HTML 3D 浮動標籤容器
   * @param {Object} options.campusData - 由 campusData.json 載入的校園資料
   * @param {Function} options.onRoomSelect - 點擊用室時的回呼函式 (roomId) => void
   * @param {Function} [options.onProgress] - 載入進度回呼 (percent, label) => void
   */
  constructor({ container, pinLayer, campusData, onRoomSelect, onProgress }) {
    this.container = container;
    this.pinLayer = pinLayer;
    this.campusData = campusData;
    this.onRoomSelect = onRoomSelect;
    this.onProgress = onProgress || (() => {});

    // 場景核心物件
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;

    // 校舍與樓層管理
    this.proceduralCampusGroup = new THREE.Group();
    this.proceduralCampusGroup.name = 'ProceduralCampus';
    this.customModelGroup = null;
    this.floorGroups = new Map(); // floorId -> { group, baseY, levelIndex, materials }
    this.roofGroup = null;
    this.facadeSignGroup = null;

    // 互動與選取狀態
    this.roomEntries = new Map(); // roomId -> { data, hitMesh, highlightMesh, pinEl, anchorPos }
    this.clickableMeshes = [];
    this.activeFloorId = 'ALL';
    this.selectedRoomId = null;
    this.hoveredRoomId = null;

    // 動態元素（雲朵、校旗、發光環）
    this.clouds = [];
    this.flagMesh = null;
    this.selectionRing = null;

    // Raycaster 與防誤觸位移追蹤
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

    // 渲染生命週期控制
    this.clock = new THREE.Clock();
    this.rafId = null;
    this.isPaused = false;
    this.cameraTween = null;

    // 暫存投影向量避免每幀 GC
    this._projVec = new THREE.Vector3();

    this._init();
  }

  /**
   * 檢測瀏覽器是否支援 WebGL
   */
  static isWebGLSupported() {
    try {
      const canvas = document.createElement('canvas');
      return !!(
        window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
      );
    } catch {
      return false;
    }
  }

  _init() {
    this.onProgress(20, '初始化 PBR 渲染管線與日光陰影…');
    this._setupRendererAndScene();
    this._setupLightingAndSky();
    this._setupControls();

    this.onProgress(45, '鋪設微縮校園底座、戶外籃球場與綠化樹林…');
    this._buildDioramaBaseAndGrounds();
    this._buildOutdoorBasketballCourt();
    this._buildInstancedTreesAndProps();
    this._buildDriftingClouds();

    this.onProgress(72, '按 2026–2027 平面圖立體建構七層校舍…');
    this._buildSchoolBuilding();
    this.scene.add(this.proceduralCampusGroup);

    this.onProgress(88, '建立用室互動熱點與浮動標籤…');
    this._buildFloatingPins();
    this._setupSelectionRing();
    this._bindEvents();

    this.onProgress(100, '校園導覽準備就緒！');
    this._startLoop();
  }

  /* ==========================================================================
     1. 渲染器、相機與場景初始化（PBR + iPad 效能治理）
     ========================================================================== */
  _setupRendererAndScene() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdceef5);
    this.scene.fog = new THREE.Fog(0xe7f2f0, 72, 165);

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 260);
    // 開場遠景起始點，將由 playIntroAnimation() 優雅飛入 3/4 鳥瞰視角
    this.camera.position.set(46, 42, 58);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });

    // 【iPad / Safari 效能關鍵】強制限制像素比 <= 2，避免高 DPI 螢幕 GPU 過載
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);

    // PBR 色調映射與色彩空間（告別廉價塑膠感）
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    // 開啟軟陰影（PCFSoftShadowMap）
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.appendChild(this.renderer.domElement);
  }

  /* ==========================================================================
     2. 溫暖日光與天空穹頂（HemisphereLight + DirectionalLight）
     ========================================================================== */
  _setupLightingAndSky() {
    // 漸層天空穹頂：柔和天藍至溫暖日光地平線
    const skyGeo = new THREE.SphereGeometry(180, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x7dbbe6) },
        midColor: { value: new THREE.Color(0xcce8f6) },
        bottomColor: { value: new THREE.Color(0xfaf3e3) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          vec3 col = h > 0.0
            ? mix(midColor, topColor, pow(clamp(h, 0.0, 1.0), 0.65))
            : mix(midColor, bottomColor, clamp(-h * 3.0, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // 天空與暖地反光（HemisphereLight）
    const hemiLight = new THREE.HemisphereLight(0xe6f4ff, 0xe8d9be, 0.95);
    hemiLight.position.set(0, 50, 0);
    this.scene.add(hemiLight);

    // 主陽光（溫暖柔和日光 + 軟陰影）
    const isSmallScreen = window.innerWidth < 768;
    const sunLight = new THREE.DirectionalLight(0xfff4e0, 1.85);
    sunLight.position.set(34, 48, 32);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = isSmallScreen ? 1024 : 1536;
    sunLight.shadow.mapSize.height = isSmallScreen ? 1024 : 1536;
    sunLight.shadow.camera.near = 8;
    sunLight.shadow.camera.far = 135;
    const d = 38;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    this.scene.add(sunLight);

    // 背面冷色補光（提升建築立體層次，避免背光面死黑）
    const fillLight = new THREE.DirectionalLight(0xbadfff, 0.52);
    fillLight.position.set(-28, 22, -26);
    this.scene.add(fillLight);
  }

  /* ==========================================================================
     3. OrbitControls 鏡頭控制（防穿地與流暢阻尼）
     ========================================================================== */
  _setupControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.75;

    // 限制縮放距離與俯仰角，徹底防止鏡頭穿入地下穿幫
    this.controls.minDistance = 12;
    this.controls.maxDistance = 76;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI * 0.465;

    const defTarget = this.campusData.school.defaultCamera.target;
    this.controls.target.set(defTarget[0], defTarget[1], defTarget[2]);
  }

  /* ==========================================================================
     4. 微縮建築模型底座、前庭廣場、花圃與旗桿
     ========================================================================== */
  _buildDioramaBaseAndGrounds() {
    const baseGroup = new THREE.Group();
    baseGroup.name = 'CampusGrounds';

    // 溫暖淺木色微縮展示底座（Architectural Model Plinth）
    const plinthGeo = new RoundedBoxGeometry(66, 2.2, 42, 4, 0.65);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xdccbb2,
      roughness: 0.78,
      metalness: 0.04,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(-1.5, -1.35, 0.5);
    plinth.receiveShadow = true;
    baseGroup.add(plinth);

    // 翠綠草坪基底
    const lawnGeo = new RoundedBoxGeometry(63.4, 0.45, 39.4, 3, 0.2);
    const lawnMat = new THREE.MeshStandardMaterial({
      color: 0x8cc686,
      roughness: 0.92,
      metalness: 0.0,
    });
    const lawn = new THREE.Mesh(lawnGeo, lawnMat);
    lawn.position.set(-1.5, -0.18, 0.5);
    lawn.receiveShadow = true;
    baseGroup.add(lawn);

    // 校舍周圍暖色石磚前庭與步道（還原校舍實景的淡啡米色階磚廣場）
    const plazaTex = this._createPaverTexture();
    const plazaGeo = new RoundedBoxGeometry(44, 0.14, 24.5, 2, 0.06);
    const plazaMat = new THREE.MeshStandardMaterial({
      map: plazaTex,
      roughness: 0.85,
      metalness: 0.02,
    });
    const plaza = new THREE.Mesh(plazaGeo, plazaMat);
    plaza.position.set(3.2, 0.05, 2.6);
    plaza.receiveShadow = true;
    baseGroup.add(plaza);

    // 校舍正面入口小花園圓形花槽（參照校舍.jpg 右下方大樹花壇）
    const planterMat = new THREE.MeshStandardMaterial({ color: 0xe9e4d9, roughness: 0.8 });
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x6b5643, roughness: 0.95 });
    const planterRing = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.6, 0.55, 24), planterMat);
    planterRing.position.set(17.5, 0.32, 9.8);
    planterRing.castShadow = true;
    planterRing.receiveShadow = true;
    baseGroup.add(planterRing);

    const planterSoil = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.15, 0.58, 24), soilMat);
    planterSoil.position.set(17.5, 0.34, 9.8);
    baseGroup.add(planterSoil);

    // 校園旗桿與飄揚校旗
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.25 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 8.2, 10), poleMat);
    pole.position.set(14.0, 4.1, 10.6);
    pole.castShadow = true;
    baseGroup.add(pole);

    const poleBase = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.45, 12), planterMat);
    poleBase.position.set(14.0, 0.25, 10.6);
    baseGroup.add(poleBase);

    const flagGeo = new THREE.PlaneGeometry(1.7, 1.05, 8, 4);
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0x2e8b6f,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
    this.flagMesh = new THREE.Mesh(flagGeo, flagMat);
    this.flagMesh.position.set(14.88, 7.55, 10.6);
    this.flagMesh.castShadow = true;
    baseGroup.add(this.flagMesh);

    // 校園前緣巴士站風格綠色有蓋候車亭（呼應校舍.jpg 正下方街景）
    const shelterMat = new THREE.MeshStandardMaterial({
      color: 0x5aa684,
      roughness: 0.4,
      metalness: 0.15,
      transparent: true,
      opacity: 0.86,
    });
    const shelterRoof = new THREE.Mesh(new RoundedBoxGeometry(6.8, 0.22, 1.65, 2, 0.08), shelterMat);
    shelterRoof.position.set(11.5, 2.1, 15.2);
    shelterRoof.castShadow = true;
    baseGroup.add(shelterRoof);

    // 學校圍牆矮石基座
    const curbMat = new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.75 });
    const frontCurb = new THREE.Mesh(new RoundedBoxGeometry(58, 0.45, 0.4, 2, 0.08), curbMat);
    frontCurb.position.set(-1.5, 0.28, 16.5);
    frontCurb.castShadow = true;
    frontCurb.receiveShadow = true;
    baseGroup.add(frontCurb);

    this.scene.add(baseGroup);
  }

  /* ==========================================================================
     5. 戶外籃球場與迷你跑道（還原校舍.jpg 左下角綠色球場與藍色觀眾席）
     ========================================================================== */
  _buildOutdoorBasketballCourt() {
    const courtGroup = new THREE.Group();
    courtGroup.name = 'OutdoorCourt';

    // 跑道與籃球場畫布材質（高解析度清晰邊線）
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 768;
    const ctx = canvas.getContext('2d');

    // 外圍紅磚色迷你跑道
    ctx.fillStyle = '#cf6d55';
    ctx.fillRect(0, 0, 512, 768);

    // 跑道白色分隔線
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, 472, 728);
    ctx.strokeRect(42, 42, 428, 684);

    // 內圈翠綠標準籃球場
    ctx.fillStyle = '#2d8263';
    ctx.fillRect(66, 66, 380, 636);

    // 球場白色標線
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.strokeRect(84, 88, 344, 592);

    // 中線與中圈
    ctx.beginPath();
    ctx.moveTo(84, 384);
    ctx.lineTo(428, 384);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(256, 384, 54, 0, Math.PI * 2);
    ctx.stroke();

    // 兩端禁區與三分弧線
    ctx.fillStyle = '#3b9b76';
    ctx.fillRect(184, 88, 144, 118);
    ctx.strokeRect(184, 88, 144, 118);
    ctx.beginPath();
    ctx.arc(256, 130, 128, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.stroke();

    ctx.fillRect(184, 562, 144, 118);
    ctx.strokeRect(184, 562, 144, 118);
    ctx.beginPath();
    ctx.arc(256, 638, 128, 1.12 * Math.PI, 1.88 * Math.PI);
    ctx.stroke();

    const courtTex = new THREE.CanvasTexture(canvas);
    courtTex.colorSpace = THREE.SRGBColorSpace;
    courtTex.anisotropy = 4;

    const courtSlab = new THREE.Mesh(
      new RoundedBoxGeometry(11.8, 0.18, 17.6, 2, 0.06),
      new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.78, metalness: 0.02 })
    );
    courtSlab.position.set(-22.8, 0.08, 5.2);
    courtSlab.receiveShadow = true;
    courtGroup.add(courtSlab);

    // 兩個籃球架（南北各一）
    const hoopPostMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.35 });
    const boardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.88,
    });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35 });

    [-1, 1].forEach((dir) => {
      const zPos = 5.2 + dir * 7.2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.1, 8), hoopPostMat);
      post.position.set(-22.8, 1.55, zPos);
      post.castShadow = true;
      courtGroup.add(post);

      const board = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 0.08), boardMat);
      board.position.set(-22.8, 2.8, zPos - dir * 0.45);
      board.castShadow = true;
      courtGroup.add(board);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.04, 8, 16), rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(-22.8, 2.48, zPos - dir * 0.78);
      courtGroup.add(rim);
    });

    // 球場旁藍色有蓋觀眾長椅（呼應校舍.jpg 左下方實景）
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x56b4e9, roughness: 0.35, metalness: 0.1 });
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x7fd1f5, roughness: 0.5 });
    [2.5, 7.6].forEach((bz) => {
      const roof = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.12, 3.4, 2, 0.04), canopyMat);
      roof.position.set(-16.2, 1.95, bz);
      roof.castShadow = true;
      courtGroup.add(roof);

      const seat = new THREE.Mesh(new RoundedBoxGeometry(0.6, 0.36, 3.0, 2, 0.05), benchMat);
      seat.position.set(-16.1, 0.4, bz);
      seat.castShadow = true;
      courtGroup.add(seat);
    });

    this.scene.add(courtGroup);
  }

  /* ==========================================================================
     6. InstancedMesh 綠化樹木、校園圍欄與長椅（極致減少 Draw Calls）
     ========================================================================== */
  _buildInstancedTreesAndProps() {
    const dummy = new THREE.Object3D();

    // --- A. 校園綠化樹木（後山綠帶 + 入口花壇大樹 + 兩側行道樹）---
    const treePositions = [
      // 後方翠綠山坡樹林（呼應彩雲邨背山綠意）
      [-28, -13, 1.4], [-24, -14.5, 1.7], [-19, -12.5, 1.5], [-14, -14, 1.8],
      [-9, -12.5, 1.35], [-4, -14.2, 1.65], [1, -13.5, 1.5], [6, -14.8, 1.75],
      [12, -13.5, 1.55], [18, -14.2, 1.7], [23, -12.5, 1.6], [26, -8.5, 1.45],
      [-26, -8.2, 1.35], [-21, -7.8, 1.5], [-16, -9.2, 1.25], [-10, -8.8, 1.3],
      [-4, -8.2, 1.2], [2, -9.5, 1.35], [22, -4.5, 1.3], [24.5, 0.5, 1.4],
      [25.5, 6.2, 1.25], [24.0, 11.2, 1.3],
      // 正門大樹花壇（校舍.jpg 右下方標誌性大樹）
      [17.5, 9.8, 1.55],
      // 西側草地與前庭點綴樹木
      [-29.5, 1.5, 1.25], [-30.0, 8.5, 1.35], [-28.5, 14.0, 1.15],
      [21.8, 13.8, 1.15],
    ];

    const count = treePositions.length;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.8, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c5a43, roughness: 0.92 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;

    // 雙層圓潤低多邊形樹冠（Diorama 溫暖手作模型感）
    const foliageGeo1 = new THREE.IcosahedronGeometry(1.45, 1);
    const foliageMat1 = new THREE.MeshStandardMaterial({
      color: 0x4b9460,
      roughness: 0.85,
      flatShading: true,
    });
    const foliageInst1 = new THREE.InstancedMesh(foliageGeo1, foliageMat1, count);
    foliageInst1.castShadow = true;
    foliageInst1.receiveShadow = true;

    const foliageGeo2 = new THREE.IcosahedronGeometry(1.05, 1);
    const foliageMat2 = new THREE.MeshStandardMaterial({
      color: 0x6db674,
      roughness: 0.82,
      flatShading: true,
    });
    const foliageInst2 = new THREE.InstancedMesh(foliageGeo2, foliageMat2, count);
    foliageInst2.castShadow = true;

    const shadeColor = new THREE.Color();
    treePositions.forEach(([x, z, s], i) => {
      dummy.position.set(x, 0.9 * s, z);
      dummy.rotation.set(0, i * 1.1, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 2.4 * s, z);
      dummy.scale.set(s, s * 0.92, s);
      dummy.updateMatrix();
      foliageInst1.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x + 0.35 * s, 3.25 * s, z - 0.25 * s);
      dummy.scale.set(s, s * 0.88, s);
      dummy.updateMatrix();
      foliageInst2.setMatrixAt(i, dummy.matrix);

      // 每棵樹微調色相，增添自然層次
      shadeColor.setHSL(0.35 + ((i % 5) - 2) * 0.012, 0.38, 0.42 + (i % 3) * 0.04);
      foliageInst1.setColorAt(i, shadeColor);
    });

    trunkInst.instanceMatrix.needsUpdate = true;
    foliageInst1.instanceMatrix.needsUpdate = true;
    foliageInst1.instanceColor.needsUpdate = true;
    foliageInst2.instanceMatrix.needsUpdate = true;
    this.scene.add(trunkInst, foliageInst1, foliageInst2);

    // --- B. 校園圍欄立柱（InstancedMesh）---
    const fencePosts = [];
    for (let x = -30; x <= 27; x += 2.8) {
      fencePosts.push([x, 16.5]);
    }
    const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.35, 6);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.45, roughness: 0.4 });
    const fenceInst = new THREE.InstancedMesh(postGeo, postMat, fencePosts.length);
    fencePosts.forEach(([x, z], i) => {
      dummy.position.set(x, 1.0, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fenceInst.setMatrixAt(i, dummy.matrix);
    });
    fenceInst.instanceMatrix.needsUpdate = true;
    this.scene.add(fenceInst);

    // --- C. 前庭暖木長椅與校園路燈（InstancedMesh）---
    const benchCoords = [
      [-9.5, 10.6, 0], [-2.5, 10.6, 0], [4.5, 10.6, 0], [11.0, 12.6, 0],
    ];
    const benchGeo = new RoundedBoxGeometry(2.1, 0.42, 0.65, 2, 0.06);
    const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0xb98052, roughness: 0.75 });
    const benchInst = new THREE.InstancedMesh(benchGeo, benchWoodMat, benchCoords.length);
    benchInst.castShadow = true;
    benchCoords.forEach(([x, z, rotY], i) => {
      dummy.position.set(x, 0.35, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      benchInst.setMatrixAt(i, dummy.matrix);
    });
    benchInst.instanceMatrix.needsUpdate = true;
    this.scene.add(benchInst);

    const lampCoords = [[-13.5, 12.2], [-3.5, 12.2], [7.5, 12.2], [19.8, 12.2]];
    const lampPoleGeo = new THREE.CylinderGeometry(0.06, 0.09, 4.4, 8);
    const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, postMat, lampCoords.length);
    const lampHeadGeo = new THREE.SphereGeometry(0.24, 10, 10);
    const lampHeadMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffe4a0,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    });
    const lampHeadInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, lampCoords.length);
    lampCoords.forEach(([x, z], i) => {
      dummy.position.set(x, 2.2, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampPoleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, 4.45, z);
      dummy.updateMatrix();
      lampHeadInst.setMatrixAt(i, dummy.matrix);
    });
    lampPoleInst.instanceMatrix.needsUpdate = true;
    lampHeadInst.instanceMatrix.needsUpdate = true;
    this.scene.add(lampPoleInst, lampHeadInst);
  }

  /* ==========================================================================
     7. 緩慢飄動的低多邊形雲朵
     ========================================================================== */
  _buildDriftingClouds() {
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
      transparent: true,
      opacity: 0.92,
    });

    const cloudConfigs = [
      { x: -32, y: 31, z: -24, scale: 1.4, speed: 0.42 },
      { x: 6, y: 34, z: -30, scale: 1.8, speed: 0.30 },
      { x: 35, y: 29, z: -18, scale: 1.25, speed: 0.48 },
      { x: -18, y: 36, z: 16, scale: 1.1, speed: 0.36 },
      { x: 24, y: 33, z: 22, scale: 1.35, speed: 0.33 },
    ];

    const puffGeo = new THREE.IcosahedronGeometry(1.8, 1);
    cloudConfigs.forEach((cfg) => {
      const grp = new THREE.Group();
      const offsets = [
        [0, 0, 0, 1.15],
        [-1.7, -0.25, 0.2, 0.85],
        [1.75, -0.2, -0.15, 0.9],
        [0.4, 0.55, 0.35, 0.78],
      ];
      offsets.forEach(([ox, oy, oz, os]) => {
        const puff = new THREE.Mesh(puffGeo, cloudMat);
        puff.position.set(ox, oy, oz);
        puff.scale.set(os * 1.15, os * 0.72, os * 0.95);
        grp.add(puff);
      });
      grp.position.set(cfg.x, cfg.y, cfg.z);
      grp.scale.setScalar(cfg.scale);
      grp.userData = { speed: cfg.speed, baseY: cfg.y };
      this.clouds.push(grp);
      this.scene.add(grp);
    });
  }

  /* ==========================================================================
     8. 按 2026-2027 平面圖精確建構七層 CWSJ 校舍（G/F ~ 6/F + 天台）
     ========================================================================== */
  _buildSchoolBuilding() {
    // 共用建築材質（每層獨立複製透明度控制所需的材質陣列以便 GSAP 分層淡出）
    const makeFloorMaterials = () => ({
      whiteWall: new THREE.MeshStandardMaterial({ color: 0xf7f9fa, roughness: 0.62, metalness: 0.04 }),
      mintTrim: new THREE.MeshStandardMaterial({ color: 0xcbe6d5, roughness: 0.58, metalness: 0.04 }),
      slab: new THREE.MeshStandardMaterial({ color: 0xeef1f0, roughness: 0.72, metalness: 0.02 }),
      corridorFloor: new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.78 }),
      glass: new THREE.MeshStandardMaterial({
        color: 0x6ea8c9,
        roughness: 0.14,
        metalness: 0.38,
        transparent: true,
        opacity: 0.74,
      }),
      windowFrame: new THREE.MeshStandardMaterial({ color: 0xdbe3e8, roughness: 0.45, metalness: 0.35 }),
      blueAwning: new THREE.MeshStandardMaterial({ color: 0x3a88c4, roughness: 0.42, metalness: 0.12 }),
      railing: new THREE.MeshStandardMaterial({ color: 0x9ec4b2, roughness: 0.45, metalness: 0.25 }),
    });

    // 依樓層逐層建構（G/F 到 6/F）
    FLOOR_ORDER.forEach((floorId, levelIndex) => {
      const baseY = levelIndex * FLOOR_HEIGHT;
      const group = new THREE.Group();
      group.name = `Floor_${floorId}`;
      group.position.y = baseY;

      const mats = makeFloorMaterials();
      const isGround = floorId === 'GF';
      const isHallFloor = floorId === '1F';

      // --- 8.1 樓板結構（精確還原 PDF 雙翼交錯平面：主教學左翼 + 中央後翼 + 東翼 + 連接走廊）---
      // 左翼主樓板（Bays 1–4 + 西樓梯塔）
      const leftSlab = new THREE.Mesh(
        new RoundedBoxGeometry(20.9, 0.28, 5.2, 2, 0.08),
        mats.slab
      );
      leftSlab.position.set(-4.35, 0.14, 3.6);
      leftSlab.castShadow = true;
      leftSlab.receiveShadow = true;
      group.add(leftSlab);

      // 中央副翼樓板（Bays 5–6 + 東樓梯核，向北退縮）
      const midSlab = new THREE.Mesh(
        new RoundedBoxGeometry(11.4, 0.28, 5.2, 2, 0.08),
        mats.slab
      );
      midSlab.position.set(11.5, 0.14, -3.8);
      midSlab.castShadow = true;
      midSlab.receiveShadow = true;
      group.add(midSlab);

      // 連接中庭走廊橋樑（貫通左翼、中央副翼與東翼）
      const corridorSlab = new THREE.Mesh(
        new RoundedBoxGeometry(29.8, 0.24, 2.7, 2, 0.06),
        mats.corridorFloor
      );
      corridorSlab.position.set(3.8, 0.12, -0.15);
      corridorSlab.castShadow = true;
      corridorSlab.receiveShadow = true;
      group.add(corridorSlab);

      // 東翼樓板（Bay 7：1/F~6/F 設有 107~607 室，G/F 保留為架空入口花園）
      if (!isGround) {
        const eastSlab = new THREE.Mesh(
          new RoundedBoxGeometry(4.9, 0.28, 5.2, 2, 0.08),
          mats.slab
        );
        eastSlab.position.set(17.25, 0.14, 3.6);
        eastSlab.castShadow = true;
        eastSlab.receiveShadow = true;
        group.add(eastSlab);
      } else {
        // 東翼地下支撐柱（呈現高架底層通透入口空間）
        [15.2, 19.3].forEach((px) => {
          [1.4, 5.7].forEach((pz) => {
            const col = new THREE.Mesh(new RoundedBoxGeometry(0.55, FLOOR_HEIGHT, 0.55, 2, 0.08), mats.whiteWall);
            col.position.set(px, FLOOR_HEIGHT / 2, pz);
            col.castShadow = true;
            group.add(col);
          });
        });
      }

      // --- 8.2 西側標誌性樓梯塔（純白圓角體塊 + 樓梯間採光窗）---
      const stairTower = new THREE.Mesh(
        new RoundedBoxGeometry(2.75, FLOOR_HEIGHT, 5.1, 3, 0.22),
        mats.whiteWall
      );
      stairTower.position.set(-13.4, FLOOR_HEIGHT / 2, 3.6);
      stairTower.castShadow = true;
      stairTower.receiveShadow = true;
      group.add(stairTower);

      // 樓梯塔西面窄窗
      const stairWin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 1.65), mats.glass);
      stairWin.position.set(-14.78, FLOOR_HEIGHT * 0.55, 3.6);
      group.add(stairWin);

      // 東側樓梯與升降機核心筒
      const eastCore = new THREE.Mesh(
        new RoundedBoxGeometry(2.15, FLOOR_HEIGHT, 5.0, 2, 0.16),
        mats.whiteWall
      );
      eastCore.position.set(16.1, FLOOR_HEIGHT / 2, -3.8);
      eastCore.castShadow = true;
      eastCore.receiveShadow = true;
      group.add(eastCore);

      // --- 8.3 主建築立面外牆與薄荷綠窗肚飾板（高度還原校舍.jpg 風格）---
      this._buildWingFacade(group, {
        startX: -12.0,
        endX: 6.0,
        zFace: 6.1,
        bayCount: 4,
        isGround,
        isHallFloor,
        mats,
      });

      // 中央副翼北面與南面窗牆
      this._buildBackWingShell(group, mats, isGround);

      // 東翼外立面（1/F ~ 6/F）
      if (!isGround) {
        this._buildEastWingShell(group, mats);
      }

      // 走廊護欄（面向中庭）
      const railBar = new THREE.Mesh(new RoundedBoxGeometry(28.5, 0.78, 0.14, 2, 0.04), mats.mintTrim);
      railBar.position.set(3.8, 0.62, -1.38);
      railBar.castShadow = true;
      group.add(railBar);

      // --- 8.4 依據 campusData.json 建構該層所有互動用室模組 ---
      const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
      floorRooms.forEach((room) => {
        this._buildInteractiveRoomBlock(group, room, baseY, mats);
      });

      this.floorGroups.set(floorId, { group, baseY, levelIndex });
      this.proceduralCampusGroup.add(group);
    });

    // --- 8.5 天台結構（女兒牆、安全護欄、太陽能板與天台綠化）---
    this._buildRooftop();

    // --- 8.6 西樓梯塔外牆「彩雲聖若瑟小學」直排校名與 CWSJ 雲朵校徽 ---
    this._buildSchoolLogoAndSign();
  }

  /**
   * 建構主教學翼（左翼 Bays 1–4）南向經典白＋薄荷綠窗牆立面
   */
  _buildWingFacade(group, { startX, endX, zFace, bayCount, isGround, isHallFloor, mats }) {
    const totalW = endX - startX;
    const bayW = totalW / bayCount;

    // 垂直白色柱墩
    for (let i = 0; i <= bayCount; i++) {
      const px = startX + i * bayW;
      const pillar = new THREE.Mesh(
        new RoundedBoxGeometry(0.46, FLOOR_HEIGHT, 0.56, 2, 0.08),
        mats.whiteWall
      );
      pillar.position.set(px, FLOOR_HEIGHT / 2, zFace - 0.15);
      pillar.castShadow = true;
      group.add(pillar);
    }

    if (isGround) {
      // 地下經典藍色遮陽篷（還原校舍.jpg 地下長條藍棚）
      const awning = new THREE.Mesh(
        new RoundedBoxGeometry(totalW + 0.4, 0.16, 1.35, 2, 0.05),
        mats.blueAwning
      );
      awning.position.set((startX + endX) / 2, 2.48, zFace + 0.55);
      awning.rotation.x = 0.18;
      awning.castShadow = true;
      group.add(awning);

      // 地下左右兩端（家長資源室與祈禱室）玻璃門窗，中央有蓋操場保持開揚通風
      [0, 3].forEach((bayIdx) => {
        const cx = startX + (bayIdx + 0.5) * bayW;
        const win = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.7, 2.2, 0.14), mats.glass);
        win.position.set(cx, 1.25, zFace - 0.05);
        group.add(win);
      });
      return;
    }

    // 1/F ~ 6/F：薄荷綠窗下飾板 + 反光窗戶群
    for (let i = 0; i < bayCount; i++) {
      const cx = startX + (i + 0.5) * bayW;
      const spandrelH = isHallFloor && i >= 2 ? 0.65 : 1.08;
      const spandrel = new THREE.Mesh(
        new RoundedBoxGeometry(bayW - 0.42, spandrelH, 0.28, 2, 0.04),
        mats.mintTrim
      );
      spandrel.position.set(cx, spandrelH / 2 + 0.18, zFace - 0.08);
      spandrel.castShadow = true;
      spandrel.receiveShadow = true;
      group.add(spandrel);

      // 窗戶玻璃（1/F 禮堂採用較高大窗，呼應校舍.jpg）
      const winH = isHallFloor && i >= 2 ? 1.85 : 1.38;
      const winY = spandrelH + 0.18 + winH / 2;
      const win = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.52, winH, 0.12), mats.glass);
      win.position.set(cx, winY, zFace - 0.08);
      group.add(win);

      // 窗框橫樑與分格
      const topBeam = new THREE.Mesh(
        new RoundedBoxGeometry(bayW - 0.35, 0.24, 0.34, 2, 0.04),
        mats.whiteWall
      );
      topBeam.position.set(cx, FLOOR_HEIGHT - 0.14, zFace - 0.08);
      group.add(topBeam);
    }
  }

  /**
   * 建構中央副翼（Bays 5–6）外牆結構
   */
  _buildBackWingShell(group, mats, isGround) {
    // 北向背牆＋窗帶
    const backWall = new THREE.Mesh(
      new RoundedBoxGeometry(9.2, 1.15, 0.26, 2, 0.04),
      isGround ? mats.whiteWall : mats.mintTrim
    );
    backWall.position.set(10.5, 0.72, -6.28);
    backWall.castShadow = true;
    group.add(backWall);

    const backWin = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1.4, 0.12), mats.glass);
    backWin.position.set(10.5, 2.02, -6.28);
    group.add(backWin);

    const backHeader = new THREE.Mesh(new RoundedBoxGeometry(9.3, 0.34, 0.32, 2, 0.04), mats.whiteWall);
    backHeader.position.set(10.5, FLOOR_HEIGHT - 0.17, -6.28);
    group.add(backHeader);

    // 左端山牆
    const westEnd = new THREE.Mesh(new RoundedBoxGeometry(0.32, FLOOR_HEIGHT, 4.9, 2, 0.06), mats.whiteWall);
    westEnd.position.set(5.9, FLOOR_HEIGHT / 2, -3.8);
    westEnd.castShadow = true;
    group.add(westEnd);

    // 地下正門入口雨篷
    if (isGround) {
      const canopy = new THREE.Mesh(new RoundedBoxGeometry(5.6, 0.24, 2.1, 2, 0.08), mats.whiteWall);
      canopy.position.set(10.5, 2.75, -0.55);
      canopy.castShadow = true;
      group.add(canopy);
    }
  }

  /**
   * 建構東翼（Bay 7：107~607 室）純白＋薄荷綠立面
   */
  _buildEastWingShell(group, mats) {
    const cx = 17.25;
    // 南向立面
    const spandrel = new THREE.Mesh(new RoundedBoxGeometry(4.5, 1.08, 0.28, 2, 0.04), mats.mintTrim);
    spandrel.position.set(cx, 0.72, 6.02);
    spandrel.castShadow = true;
    group.add(spandrel);

    const frontWin = new THREE.Mesh(new THREE.BoxGeometry(4.1, 1.38, 0.12), mats.glass);
    frontWin.position.set(cx, 1.98, 6.02);
    group.add(frontWin);

    const header = new THREE.Mesh(new RoundedBoxGeometry(4.8, 0.32, 0.34, 2, 0.04), mats.whiteWall);
    header.position.set(cx, FLOOR_HEIGHT - 0.16, 6.02);
    group.add(header);

    // 東側面純白外牆＋側窗
    const eastWall = new THREE.Mesh(new RoundedBoxGeometry(0.32, FLOOR_HEIGHT, 5.0, 2, 0.06), mats.whiteWall);
    eastWall.position.set(19.55, FLOOR_HEIGHT / 2, 3.6);
    eastWall.castShadow = true;
    group.add(eastWall);

    const sideAccent = new THREE.Mesh(new RoundedBoxGeometry(0.36, 1.1, 2.8, 2, 0.04), mats.mintTrim);
    sideAccent.position.set(19.56, 0.78, 3.6);
    group.add(sideAccent);
  }

  /**
   * 建構單一可互動用室（分層透視室內地板、隔間矮牆、微縮主題擺設與點擊熱區）
   */
  _buildInteractiveRoomBlock(floorGroup, room, floorBaseY) {
    const { x, z, w, d } = room.bounds;
    const roomColor = new THREE.Color(room.color || '#4ca3dd');

    const roomGroup = new THREE.Group();
    roomGroup.position.set(x, 0, z);

    // 1. 室內彩色主題地板（選取或滑鼠懸停時發亮）
    const floorMat = new THREE.MeshStandardMaterial({
      color: roomColor.clone().lerp(new THREE.Color(0xffffff), 0.38),
      roughness: 0.58,
      metalness: 0.05,
      emissive: roomColor.clone(),
      emissiveIntensity: 0.04,
    });
    const floorPlate = new THREE.Mesh(
      new RoundedBoxGeometry(w - 0.22, 0.18, d - 0.22, 2, 0.05),
      floorMat
    );
    floorPlate.position.y = 0.34;
    floorPlate.receiveShadow = true;
    roomGroup.add(floorPlate);

    // 2. 透視用低矮隔間牆（既能清晰辨識每間房的平面邊界，又不遮擋俯視視線）
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      transparent: true,
      opacity: 0.78,
    });
    const wallH = 1.42;
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, wallH, d - 0.35), wallMat);
    leftWall.position.set(-(w - 0.26) / 2, 0.34 + wallH / 2, 0);
    roomGroup.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, wallH, d - 0.35), wallMat);
    rightWall.position.set((w - 0.26) / 2, 0.34 + wallH / 2, 0);
    roomGroup.add(rightWall);

    // 3. 微縮室內家具點綴（依用室類型呈現可愛立體細節）
    this._addMiniatureRoomProps(roomGroup, room, roomColor);

    // 4. 透明 Raycaster 點擊碰撞盒（涵蓋整個用室立體範圍，方便手機手指精準點擊）
    const hitGeo = new THREE.BoxGeometry(w - 0.1, FLOOR_HEIGHT - 0.25, d - 0.1);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.y = FLOOR_HEIGHT / 2;
    hitMesh.userData = { roomId: room.id, floorId: room.floorId };
    roomGroup.add(hitMesh);

    // 5. 若該用室包含「學科互動小遊戲」，加上一顆優雅旋轉的小遊戲亮點水晶球
    if (room.game) {
      const gemMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.55,
        roughness: 0.2,
        metalness: 0.3,
      });
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), gemMat);
      gem.position.set(0, 1.55, 0);
      roomGroup.add(gem);
      roomGroup.userData.gameGem = gem;
    }

    floorGroup.add(roomGroup);
    this.clickableMeshes.push(hitMesh);

    this.roomEntries.set(room.id, {
      data: room,
      roomGroup,
      hitMesh,
      highlightMat: floorMat,
      baseColor: floorMat.color.clone(),
      accentColor: roomColor,
      anchorPos: new THREE.Vector3(x, floorBaseY + 2.35, z),
      pinEl: null,
    });
  }

  /**
   * 依用室類型在室內加入微縮傢具模型，令分層透視時更具精緻手作模型感
   */
  _addMiniatureRoomProps(roomGroup, room, accentColor) {
    const { w, d } = room.bounds;
    const deskMat = new THREE.MeshStandardMaterial({ color: 0xf7efe2, roughness: 0.7 });
    const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.55 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x9c6e49, roughness: 0.78 });

    if (room.id === '1f-hall') {
      // 禮堂舞台
      const stage = new THREE.Mesh(new RoundedBoxGeometry(2.6, 0.45, d - 0.9, 2, 0.05), woodMat);
      stage.position.set(w / 2 - 1.6, 0.62, 0);
      roomGroup.add(stage);
      return;
    }

    if (room.id === '3f-301-library') {
      // 圖書館雲朵閱讀桌與彩色書架
      [-1.8, 0.6, 2.5].forEach((tx, idx) => {
        const table = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.36, 12), idx % 2 === 0 ? accentMat : deskMat);
        table.position.set(tx, 0.58, 0.35);
        roomGroup.add(table);
      });
      const shelf = new THREE.Mesh(new RoundedBoxGeometry(w - 1.5, 0.95, 0.45, 2, 0.04), woodMat);
      shelf.position.set(0, 0.88, -d / 2 + 0.65);
      roomGroup.add(shelf);
      return;
    }

    if (room.id === '4f-404-steam-room') {
      // STEAM ROOM 創客長工作枱與 3D 打印機陣列
      [-2.2, 0.2, 2.4].forEach((tx) => {
        const bench = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.42, 0.95, 2, 0.04), deskMat);
        bench.position.set(tx, 0.6, 0.4);
        roomGroup.add(bench);
      });
      [-2.6, -1.6, -0.6].forEach((px) => {
        const printer = new THREE.Mesh(new RoundedBoxGeometry(0.52, 0.55, 0.52, 2, 0.04), accentMat);
        printer.position.set(px, 0.78, -d / 2 + 0.65);
        roomGroup.add(printer);
      });
      return;
    }

    // 一般課室與特別室：整齊微縮桌組
    const cols = Math.min(4, Math.max(2, Math.floor(w / 2.2)));
    for (let c = 0; c < cols; c++) {
      const rx = -((cols - 1) * 1.45) / 2 + c * 1.45;
      [-0.65, 0.75].forEach((rz) => {
        const desk = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.36, 0.58, 2, 0.04), deskMat);
        desk.position.set(rx, 0.58, rz);
        roomGroup.add(desk);
      });
    }
  }

  /**
   * 建構天台女兒牆、安全護欄、太陽能板與天台小花園
   */
  _buildRooftop() {
    const roofY = FLOOR_ORDER.length * FLOOR_HEIGHT;
    const grp = new THREE.Group();
    grp.name = 'RoofGroup';
    grp.position.y = roofY;

    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe6ece9, roughness: 0.85 });
    const parapetMat = new THREE.MeshStandardMaterial({ color: 0xf7f9fa, roughness: 0.65 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.22, metalness: 0.55 });
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x6fb577, roughness: 0.88 });

    // 主左翼天台板＋女兒牆
    const mainRoof = new THREE.Mesh(new RoundedBoxGeometry(20.9, 0.35, 5.2, 2, 0.08), roofMat);
    mainRoof.position.set(-4.35, 0.18, 3.6);
    mainRoof.castShadow = true;
    mainRoof.receiveShadow = true;
    grp.add(mainRoof);

    // 太陽能光電板（環保綠色校園細節）
    [-9.5, -5.5, -1.5, 2.5].forEach((sx) => {
      const panel = new THREE.Mesh(new RoundedBoxGeometry(2.8, 0.1, 1.85, 2, 0.03), solarMat);
      panel.position.set(sx, 0.68, 3.5);
      panel.rotation.x = 0.22;
      panel.castShadow = true;
      grp.add(panel);
    });

    // 中央副翼天台板＋天台綠化花圃
    const midRoof = new THREE.Mesh(new RoundedBoxGeometry(11.4, 0.35, 5.2, 2, 0.08), roofMat);
    midRoof.position.set(11.5, 0.18, -3.8);
    midRoof.castShadow = true;
    midRoof.receiveShadow = true;
    grp.add(midRoof);

    const roofGarden = new THREE.Mesh(new RoundedBoxGeometry(6.8, 0.28, 2.6, 2, 0.08), greenMat);
    roofGarden.position.set(10.5, 0.42, -3.8);
    grp.add(roofGarden);

    // 東翼天台板
    const eastRoof = new THREE.Mesh(new RoundedBoxGeometry(4.9, 0.35, 5.2, 2, 0.08), roofMat);
    eastRoof.position.set(17.25, 0.18, 3.6);
    eastRoof.castShadow = true;
    eastRoof.receiveShadow = true;
    grp.add(eastRoof);

    // 樓梯塔天台出入口機房
    const stairHead = new THREE.Mesh(new RoundedBoxGeometry(2.7, 1.7, 4.9, 3, 0.18), parapetMat);
    stairHead.position.set(-13.4, 1.0, 3.6);
    stairHead.castShadow = true;
    grp.add(stairHead);

    const eastHead = new THREE.Mesh(new RoundedBoxGeometry(2.1, 1.6, 4.7, 2, 0.14), parapetMat);
    eastHead.position.set(16.1, 0.95, -3.8);
    eastHead.castShadow = true;
    grp.add(eastHead);

    // 走廊頂蓋
    const corrRoof = new THREE.Mesh(new RoundedBoxGeometry(29.8, 0.26, 2.65, 2, 0.06), roofMat);
    corrRoof.position.set(3.8, 0.15, -0.15);
    corrRoof.castShadow = true;
    grp.add(corrRoof);

    this.roofGroup = grp;
    this.roofGroup.userData.baseY = roofY;
    this.proceduralCampusGroup.add(grp);
  }

  /**
   * 建構西樓梯塔外牆「彩雲聖若瑟小學」直排立體招牌與 CWSJ 雲朵校徽（精準還原校舍.jpg）
   */
  _buildSchoolLogoAndSign() {
    const signGroup = new THREE.Group();
    signGroup.name = 'SchoolFacadeSign';

    // 1. 高清 Canvas 繪製直排校名「彩雲聖若瑟小學」
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 1024);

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

    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;

    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      transparent: true,
      roughness: 0.4,
    });
    const signPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 8.6), signMat);
    signPlane.position.set(-13.4, 14.3, 6.22);
    signGroup.add(signPlane);

    // 2. 載入真實校徽 CWSJ logo.png 貼於校名上方
    const texLoader = new THREE.TextureLoader();
    texLoader.load(this.campusData.school.logo, (logoTex) => {
      logoTex.colorSpace = THREE.SRGBColorSpace;
      const logoMat = new THREE.MeshStandardMaterial({
        map: logoTex,
        transparent: true,
        roughness: 0.35,
      });
      const logoPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.25, 1.3), logoMat);
      logoPlane.position.set(-13.4, 19.75, 6.22);
      signGroup.add(logoPlane);
    });

    this.facadeSignGroup = signGroup;
    this.proceduralCampusGroup.add(signGroup);
  }

  /* ==========================================================================
     9. 建立 3D 螢幕投影浮動標籤（HTML Pins）
     ========================================================================== */
  _buildFloatingPins() {
    this.pinLayer.innerHTML = '';

    this.roomEntries.forEach((entry, roomId) => {
      const { data } = entry;
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'room-pin';
      pin.dataset.roomId = roomId;
      pin.setAttribute('aria-label', `${data.floorId} ${data.name}`);

      const gameBadge = data.game
        ? `<span class="room-pin-game-badge">🎮 遊戲</span>`
        : '';

      pin.innerHTML = `
        <span class="room-pin-pill">
          <span class="room-pin-dot" style="background:${data.color || '#2e8b6f'}"></span>
          <span>${data.name}</span>
          ${gameBadge}
        </span>
        <div class="room-pin-stem"></div>
      `;

      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onRoomSelect(roomId);
      });

      this.pinLayer.appendChild(pin);
      entry.pinEl = pin;
    });
  }

  /**
   * 選取用室時於室內浮現柔和脈動光環
   */
  _setupSelectionRing() {
    const ringGeo = new THREE.RingGeometry(0.9, 1.25, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
  }

  /* ==========================================================================
     10. 樓層切換與 GSAP 分層透視動畫
     ========================================================================== */
  setFloor(floorId, { animateCamera = true } = {}) {
    this.activeFloorId = floorId;
    const floorCfg = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    const isOverview = floorId === 'ALL';
    const targetLevel = isOverview ? 99 : FLOOR_ORDER.indexOf(floorId);

    const hasGSAP = typeof window.gsap !== 'undefined';

    // 1. 抬升並隱藏目標樓層以上之樓層（分層剖面透視）
    this.floorGroups.forEach(({ group, baseY, levelIndex }) => {
      const shouldHide = !isOverview && levelIndex > targetLevel;
      const targetY = shouldHide ? baseY + 15.5 : baseY;

      if (hasGSAP) {
        if (!shouldHide) group.visible = true;
        window.gsap.to(group.position, {
          y: targetY,
          duration: 0.78,
          ease: shouldHide ? 'power2.inOut' : 'power3.out',
          onComplete: () => {
            if (shouldHide) group.visible = false;
          },
        });
      } else {
        group.position.y = targetY;
        group.visible = !shouldHide;
      }
    });

    // 2. 天台與外牆直排招牌：僅於全景模式顯示，切換單一樓層時優雅移開
    if (this.roofGroup) {
      const roofBaseY = this.roofGroup.userData.baseY;
      const hideRoof = !isOverview;
      if (hasGSAP) {
        if (!hideRoof) this.roofGroup.visible = true;
        window.gsap.to(this.roofGroup.position, {
          y: hideRoof ? roofBaseY + 16 : roofBaseY,
          duration: 0.75,
          ease: 'power2.inOut',
          onComplete: () => {
            if (hideRoof) this.roofGroup.visible = false;
          },
        });
      } else {
        this.roofGroup.visible = !hideRoof;
      }
    }

    if (this.facadeSignGroup) {
      this.facadeSignGroup.visible = isOverview;
    }

    // 3. 鏡頭平滑移動至該樓層最佳鳥瞰角度
    if (animateCamera && floorCfg?.camera) {
      this.flyTo(floorCfg.camera.position, floorCfg.camera.target, 1.05);
    }
  }

  /**
   * 聚焦至指定用室（自動切換至所屬樓層並平滑飛向該用室）
   */
  focusRoom(roomId) {
    const entry = this.roomEntries.get(roomId);
    if (!entry) return;

    this.selectedRoomId = roomId;
    const { data, anchorPos } = entry;

    // 切換至該用室所在樓層（不套用樓層預設鏡頭，改由下方飛往精準用室鏡頭）
    if (this.activeFloorId !== data.floorId) {
      this.setFloor(data.floorId, { animateCamera: false });
    }

    // 更新選取高亮狀態
    this._updateRoomHighlights();

    // 顯示室內選取光環
    if (this.selectionRing) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(data.bounds.x, anchorPos.y - 1.82, data.bounds.z);
    }

    // 計算溫和的 3/4 俯視聚焦位置（向右微偏以避開桌面右側資訊卡）
    const isDesktop = window.innerWidth >= 768;
    const offsetX = isDesktop ? 5.5 : 3.2;
    const camPos = [
      data.bounds.x + offsetX + 5.5,
      anchorPos.y + 9.2,
      data.bounds.z + 13.5,
    ];
    const targetPos = [
      data.bounds.x + (isDesktop ? 2.2 : 0),
      anchorPos.y - 1.1,
      data.bounds.z,
    ];

    this.flyTo(camPos, targetPos, 1.05);
  }

  /**
   * 清除用室選取狀態
   */
  clearRoomSelection() {
    this.selectedRoomId = null;
    if (this.selectionRing) this.selectionRing.visible = false;
    this._updateRoomHighlights();
  }

  /**
   * 開場 3/4 鳥瞰進場動畫
   */
  playIntroAnimation() {
    const def = this.campusData.school.defaultCamera;
    this.flyTo(def.position, def.target, 1.65);
  }

  /**
   * 重設回校園全景預設視角
   */
  resetView() {
    this.clearRoomSelection();
    this.setFloor('ALL', { animateCamera: true });
  }

  /**
   * GSAP 平滑鏡頭飛行動畫
   */
  flyTo(posArr, targetArr, duration = 1.0) {
    if (this.cameraTween) {
      this.cameraTween.kill();
      this.cameraTween = null;
    }

    if (typeof window.gsap !== 'undefined') {
      const tl = window.gsap.timeline();
      tl.to(
        this.camera.position,
        {
          x: posArr[0],
          y: posArr[1],
          z: posArr[2],
          duration,
          ease: 'power3.inOut',
        },
        0
      );
      tl.to(
        this.controls.target,
        {
          x: targetArr[0],
          y: targetArr[1],
          z: targetArr[2],
          duration,
          ease: 'power3.inOut',
          onUpdate: () => this.controls.update(),
        },
        0
      );
      this.cameraTween = tl;
    } else {
      this.camera.position.set(...posArr);
      this.controls.target.set(...targetArr);
      this.controls.update();
    }
  }

  /* ==========================================================================
     11. 防誤觸 Raycaster 點擊判定（< 5px 才判定為點擊用室）與事件監聽
     ========================================================================== */
  _bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      this.isPointerDown = true;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
    });

    dom.addEventListener('pointerup', (e) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;

      // 【防誤觸核心】計算按下與放開的位移距離，>= 5px 視為拖曳旋轉視角而非點擊
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) >= 5) return;

      const hitRoomId = this._raycastRoom(e.clientX, e.clientY);
      if (hitRoomId) {
        this.onRoomSelect(hitRoomId);
      }
    });

    // 桌面端滑鼠懸停高亮反饋
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const hitRoomId = this._raycastRoom(e.clientX, e.clientY);
      if (hitRoomId !== this.hoveredRoomId) {
        this.hoveredRoomId = hitRoomId;
        dom.style.cursor = hitRoomId ? 'pointer' : 'grab';
        this._updateRoomHighlights();
      }
    });

    window.addEventListener('resize', () => this._handleResize());
  }

  _raycastRoom(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 僅偵測目前可見樓層內的用室熱區
    const visibleTargets = this.clickableMeshes.filter((mesh) => {
      const f = this.floorGroups.get(mesh.userData.floorId);
      if (!f || !f.group.visible) return false;
      // 單層透視模式下，優先精準點選目標樓層用室
      if (this.activeFloorId !== 'ALL') {
        return mesh.userData.floorId === this.activeFloorId;
      }
      return true;
    });

    const hits = this.raycaster.intersectObjects(visibleTargets, false);
    return hits.length > 0 ? hits[0].object.userData.roomId : null;
  }

  _updateRoomHighlights() {
    this.roomEntries.forEach((entry, roomId) => {
      const isSelected = roomId === this.selectedRoomId;
      const isHovered = roomId === this.hoveredRoomId;
      entry.highlightMat.emissiveIntensity = isSelected ? 0.42 : isHovered ? 0.24 : 0.04;
      if (entry.pinEl) {
        entry.pinEl.classList.toggle('selected', isSelected);
      }
    });
  }

  _handleResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  }

  /* ==========================================================================
     12. 渲染循環與暫停控制（節省 iPad 電量與記憶體）
     ========================================================================== */
  setPaused(paused) {
    if (this.isPaused === paused) return;
    this.isPaused = paused;
    if (paused) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else {
      this.clock.getDelta();
      this._startLoop();
    }
  }

  _startLoop() {
    if (this.rafId !== null || this.isPaused) return;
    const tick = () => {
      if (this.isPaused) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;

      this.controls.update();
      this._animateAtmosphere(dt, elapsed);
      this.renderer.render(this.scene, this.camera);
      this._updateFloatingPins();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _animateAtmosphere(dt, elapsed) {
    // 緩慢飄動的低多邊形雲朵
    for (const cloud of this.clouds) {
      cloud.position.x += cloud.userData.speed * dt;
      cloud.position.y = cloud.userData.baseY + Math.sin(elapsed * 0.45 + cloud.position.z) * 0.35;
      if (cloud.position.x > 52) cloud.position.x = -52;
    }

    // 校旗輕柔擺動
    if (this.flagMesh) {
      this.flagMesh.rotation.y = Math.sin(elapsed * 2.4) * 0.16;
    }

    // 選取用室脈動光環
    if (this.selectionRing && this.selectionRing.visible) {
      const s = 1 + Math.sin(elapsed * 3.5) * 0.14;
      this.selectionRing.scale.set(s, s, 1);
    }

    // 小遊戲亮點寶石緩慢旋轉
    this.roomEntries.forEach(({ roomGroup }) => {
      const gem = roomGroup.userData.gameGem;
      if (gem) {
        gem.rotation.y = elapsed * 1.6;
        gem.position.y = 1.55 + Math.sin(elapsed * 2.6) * 0.14;
      }
    });
  }

  /**
   * 將 3D 用室座標即時投影至 2D 螢幕空間，更新浮動標籤位置與顯示過濾
   */
  _updateFloatingPins() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const isOverview = this.activeFloorId === 'ALL';

    this.roomEntries.forEach((entry, roomId) => {
      const { pinEl, data, anchorPos } = entry;
      if (!pinEl) return;

      // 全景模式：僅顯示精選代表用室（featuredInOverview），避免標籤過密遮擋校舍
      // 單層模式：顯示該樓層所有用室標籤
      const shouldShow = isOverview
        ? data.featuredInOverview || roomId === this.selectedRoomId
        : data.floorId === this.activeFloorId;

      if (!shouldShow) {
        if (entry._lastVisible !== false) {
          pinEl.style.display = 'none';
          entry._lastVisible = false;
        }
        return;
      }

      this._projVec.copy(anchorPos);
      this._projVec.project(this.camera);

      // 若位於鏡頭後方則隱藏
      if (this._projVec.z > 1) {
        if (entry._lastVisible !== false) {
          pinEl.style.display = 'none';
          entry._lastVisible = false;
        }
        return;
      }

      const sx = Math.round((this._projVec.x * 0.5 + 0.5) * width * 2) / 2;
      const sy = Math.round((-this._projVec.y * 0.5 + 0.5) * height * 2) / 2;

      if (entry._lastVisible !== true) {
        pinEl.style.display = 'block';
        entry._lastVisible = true;
      }
      if (entry._lastSx !== sx || entry._lastSy !== sy) {
        pinEl.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
        entry._lastSx = sx;
        entry._lastSy = sy;
      }
    });
  }

  /**
   * 產生柔和暖色地磚紋理
   */
  _createPaverTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#e7dfd0';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(145, 130, 108, 0.22)';
    ctx.lineWidth = 2;
    const step = 32;
    for (let x = 0; x <= 256; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    for (let y = 0; y <= 256; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(7, 4);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ==========================================================================
     13. 【預留升級接口】一鍵載入 Blender 烘焙光影 `.glb` 校舍模型
     ==========================================================================
     使用說明：
     1. 將 Blender 匯出（建議啟用 Draco 壓縮）的 `.glb` 放至 `assets/models/cwsj-campus.glb`
     2. 在 js/main.js 初始化完成後呼叫：
        await sceneManager.loadCustomGLBModel('assets/models/cwsj-campus.glb');
     3. 若模型內的樓層群組依序命名為 Floor_GF、Floor_1F ... Floor_6F，將自動接軌樓層透視功能！
     ========================================================================== */
  async loadCustomGLBModel(path) {
    // ------------------------------------------------------------------------
    // 若要啟用外部 Blender 模型，請取消下方註解即可一鍵替換程式生成的幾何校舍：
    // ------------------------------------------------------------------------
    /*
    const loader = new GLTFLoader();
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/');
    loader.setDRACOLoader(dracoLoader);

    return new Promise((resolve, reject) => {
      loader.load(
        path,
        (gltf) => {
          const model = gltf.scene;
          model.traverse((child) => {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });

          // 隱藏程式生成的預設校舍，改為顯示自訂烘焙模型
          this.proceduralCampusGroup.visible = false;
          if (this.customModelGroup) {
            this.scene.remove(this.customModelGroup);
          }
          this.customModelGroup = model;
          this.scene.add(model);

          dracoLoader.dispose();
          resolve(model);
        },
        (xhr) => {
          if (xhr.total) {
            const pct = Math.round((xhr.loaded / xhr.total) * 100);
            this.onProgress(pct, `正在載入自訂 3D 模型 (${pct}%)…`);
          }
        },
        (err) => {
          console.error('[CWSJ 3D] 載入自訂 GLB 模型失敗：', err);
          dracoLoader.dispose();
          reject(err);
        }
      );
    });
    */
    console.info(`[CWSJ 3D] loadCustomGLBModel("${path}") 為預留升級接口，詳見 assets/models/README.md。`);
    return null;
  }
}
