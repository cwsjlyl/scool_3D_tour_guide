/**
 * ============================================================================
 * js/scene.js — Three.js 3D 場景組裝、平面圖立體化、電影級光影管線與互動核心
 * ============================================================================
 * 職責：
 * 1. 呼叫 `js/models.js` 高細節低多邊形組件工廠，按 2026-2027 平面圖與四張實景外觀相片
 *    （校舍.jpg / 校舍_1~3.jpg）精準立體化彩雲聖若瑟小學七層校舍與室內微縮家具
 * 2. 電影級 PBR 光影管線：ACESFilmicToneMapping + SRGBColorSpace + HemisphereLight +
 *    2048x2048 PCFSoftShadowMap 軟陰影日光 + FogExp2 柔和遠景霧 + 展覽模型台座
 * 3. iPad / Safari 效能治理：限制 PixelRatio <= 2、搭配 models.js 的 Geometry Merging
 *    與 InstancedMesh 大幅壓低 Draw Calls，並支援切換分頁／開啟遊戲時自動暫停渲染
 * 4. 樓層分層透視動畫（GSAP 平滑向上揭開並淡出目標樓層以上結構，展現該層微縮內裝）
 * 5. 防誤觸 Raycaster 點擊判定（位移 < 5px 才判定點擊用室）與 3D 浮動標籤投影
 * 6. 預留 Blender 烘焙 `.glb` 模型一鍵替換接口（loadCustomGLBModel）
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

import {
  PartBuilder,
  addDetailedWindowBay,
  addHallTallWindowBay,
  addCorridorRailing,
  createEastMainEntranceLandmark,
  createDetailedRooftop,
  createRoomInteriorFurniture,
  createInstancedLowPolyTrees,
  createPlanterShrubs,
  createOutdoorCourtDiorama,
  createFlagpoleDais,
  createInstancedCampusProps,
  createFrontPerimeterAndShelter,
  createLowPolyClouds,
} from './models.js';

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

    // Three.js 核心
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;

    // 校舍與樓層管理
    this.proceduralCampusGroup = new THREE.Group();
    this.proceduralCampusGroup.name = 'ProceduralCampus';
    this.customModelGroup = null;
    this.floorGroups = new Map(); // floorId -> { group, baseY, levelIndex }
    this.roofGroup = null;
    this.facadeSignGroup = null;
    this.entranceLandmark = null;

    // 互動與選取狀態
    this.roomEntries = new Map();
    this.clickableMeshes = [];
    this.activeFloorId = 'ALL';
    this.selectedRoomId = null;
    this.hoveredRoomId = null;

    // 動態元素
    this.clouds = [];
    this.flagMesh = null;
    this.selectionRing = null;

    // Raycaster 與防誤觸追蹤
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

    // 渲染生命週期
    this.clock = new THREE.Clock();
    this.rafId = null;
    this.isPaused = false;
    this.cameraTween = null;
    this._projVec = new THREE.Vector3();

    this._init();
  }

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
    this.onProgress(18, '初始化電影級 PBR 光影與軟陰影管線…');
    this._setupRendererAndScene();
    this._setupLightingAndSky();
    this._setupControls();

    this.onProgress(42, '建構建築展覽台座、戶外籃球場與多層 Low-Poly 綠化…');
    this._buildExhibitionPlinthAndGrounds();
    this._buildOutdoorEnvironment();

    this.onProgress(74, '拼裝七層高細節校舍立面、窗戶群與室內微縮家具…');
    this._buildCompositeSchoolBuilding();
    this.scene.add(this.proceduralCampusGroup);

    this.onProgress(90, '建立用室互動熱點與 3D 浮動標籤…');
    this._buildFloatingPins();
    this._setupSelectionRing();
    this._bindEvents();

    this.onProgress(100, '3D 微縮校園準備就緒！');
    this._startLoop();
  }

  /* ==========================================================================
     1. 渲染器與場景初始化（PBR 色調映射 + FogExp2 + iPad PixelRatio 治理）
     ========================================================================== */
  _setupRendererAndScene() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdceef5);
    // 柔和環境霧效（FogExp2），營造精緻建築模型空間景深
    this.scene.fog = new THREE.FogExp2(0xe8f2ef, 0.0056);

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 260);
    // 開場遠景起點，由 playIntroAnimation() 優雅飛入 3/4 鳥瞰
    this.camera.position.set(46, 42, 58);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });

    // 【iPad / Safari 效能治理】強制限制像素比 <= 2
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);

    // 電影級 PBR 色彩與曝光管線
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.07;

    // 開啟 2048x2048 高解析度軟陰影
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.appendChild(this.renderer.domElement);
  }

  /* ==========================================================================
     2. 溫暖日光、天空穹頂與 2048x2048 軟陰影
     ========================================================================== */
  _setupLightingAndSky() {
    // 漸層天空穹頂
    const skyGeo = new THREE.SphereGeometry(185, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x78b9e6) },
        midColor: { value: new THREE.Color(0xd0eaf7) },
        bottomColor: { value: new THREE.Color(0xfcf4e3) },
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

    // 天空藍與暖木地面反光（HemisphereLight）
    const hemiLight = new THREE.HemisphereLight(0xe6f4ff, 0xead9bc, 0.96);
    hemiLight.position.set(0, 50, 0);
    this.scene.add(hemiLight);

    // 主陽光（2048x2048 高解析度 PCFSoftShadowMap）
    const sunLight = new THREE.DirectionalLight(0xfff4de, 1.88);
    sunLight.position.set(34, 49, 32);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 8;
    sunLight.shadow.camera.far = 140;
    const d = 40;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.025;
    this.scene.add(sunLight);

    // 柔和背面天空補光，突顯低多邊形切面立體層次
    const rimLight = new THREE.DirectionalLight(0xb5dcff, 0.54);
    rimLight.position.set(-28, 24, -28);
    this.scene.add(rimLight);
  }

  /* ==========================================================================
     3. OrbitControls 鏡頭阻尼與防穿地邊界
     ========================================================================== */
  _setupControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.75;

    this.controls.minDistance = 12;
    this.controls.maxDistance = 76;
    this.controls.minPolarAngle = 0.16;
    this.controls.maxPolarAngle = Math.PI * 0.465;

    const defTarget = this.campusData.school.defaultCamera.target;
    this.controls.target.set(defTarget[0], defTarget[1], defTarget[2]);
  }

  /* ==========================================================================
     4. 建築展覽模型台座（木質外框 + 石材邊緣 + 柔和草地 + 暖色階磚廣場）
     ========================================================================== */
  _buildExhibitionPlinthAndGrounds() {
    const baseGroup = new THREE.Group();
    baseGroup.name = 'ExhibitionPlinthBase';

    // 下層深暖胡桃木展覽台座
    const woodBase = new THREE.Mesh(
      new RoundedBoxGeometry(67.6, 1.8, 43.6, 4, 0.55),
      new THREE.MeshStandardMaterial({ color: 0xba9872, roughness: 0.76, metalness: 0.04 })
    );
    woodBase.position.set(-1.5, -1.55, 0.5);
    woodBase.receiveShadow = true;
    baseGroup.add(woodBase);

    // 中層米白石材展示鑲邊
    const stoneTrim = new THREE.Mesh(
      new RoundedBoxGeometry(65.6, 0.7, 41.6, 3, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xe8e0d2, roughness: 0.82 })
    );
    stoneTrim.position.set(-1.5, -0.5, 0.5);
    stoneTrim.receiveShadow = true;
    baseGroup.add(stoneTrim);

    // 上層柔和草綠基地
    const lawn = new THREE.Mesh(
      new RoundedBoxGeometry(63.4, 0.36, 39.4, 3, 0.16),
      new THREE.MeshStandardMaterial({ color: 0x8cc684, roughness: 0.92 })
    );
    lawn.position.set(-1.5, -0.14, 0.5);
    lawn.receiveShadow = true;
    baseGroup.add(lawn);

    // 校舍前庭與正門暖啡磚廣場（還原 校舍_3.jpg 與 校舍.jpg 的地磚廣場）
    const plazaTex = this._createPaverTexture();
    const plaza = new THREE.Mesh(
      new RoundedBoxGeometry(45.5, 0.16, 25.0, 2, 0.06),
      new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.84, metalness: 0.02 })
    );
    plaza.position.set(3.2, 0.06, 2.8);
    plaza.receiveShadow = true;
    baseGroup.add(plaza);

    this.scene.add(baseGroup);
  }

  /* ==========================================================================
     5. 戶外校園微縮造景（籃球場、升旗台、多層次 Low-Poly 樹林、長椅、路燈、白雲）
     ========================================================================== */
  _buildOutdoorEnvironment() {
    // 1. 戶外籃球場與雙線迷你跑道 + 3D 籃球架 + 藍色觀眾棚
    this.scene.add(createOutdoorCourtDiorama());

    // 2. 升旗台與飄揚旗幟（置於主校舍與正門廣場之間，呼應 校舍_2.jpg 中央旗桿）
    const { group: flagGroup, flagMesh } = createFlagpoleDais(7.6, 8.6);
    this.flagMesh = flagMesh;
    this.scene.add(flagGroup);

    // 3. 多層次 Low-Poly 樹木（三段彎幹 + 分枝 + 5 團切面樹冠，InstancedMesh 僅 2 Draw Calls）
    const treeSpecs = [
      // 後山翠綠樹林（呼應彩雲邨背山綠意）
      [-28, -13, 1.45], [-24, -14.6, 1.75], [-19, -12.8, 1.55], [-14, -14.2, 1.85],
      [-9, -12.6, 1.4], [-4, -14.4, 1.7], [1, -13.6, 1.55], [6, -14.8, 1.8],
      [12, -13.6, 1.6], [18, -14.2, 1.75], [23, -12.5, 1.65], [26, -8.5, 1.5],
      [-26, -8.2, 1.4], [-21, -7.8, 1.55], [-16, -9.2, 1.3], [-10, -8.8, 1.35],
      [-4, -8.2, 1.25], [2, -9.5, 1.4], [22.5, -4.5, 1.4], [24.8, 0.5, 1.55],
      // 東翼右側參天大樹（還原 校舍_2.jpg 右側大榕樹）
      [23.2, 6.4, 1.95], [24.6, 10.6, 1.55],
      // 主校舍前庭遮蔭雙大樹（還原 校舍_2.jpg 中前景大樹）
      [2.2, 10.2, 1.38], [-2.0, 10.6, 1.15],
      // 西側草地與前緣綠蔭
      [-29.6, 1.5, 1.3], [-30.0, 8.5, 1.4], [-28.5, 14.0, 1.2],
    ];
    this.scene.add(createInstancedLowPolyTrees(treeSpecs));

    // 4. 校園花槽與矮灌木造景
    this.scene.add(
      createPlanterShrubs([
        { x: -10.8, z: 10.4, w: 3.4, d: 1.3 },
        { x: 18.2, z: 10.8, w: 3.6, d: 1.5 },
        { x: -15.5, z: -1.8, w: 2.6, d: 1.3 },
        { x: 10.5, z: 1.2, w: 3.0, d: 1.1 },
      ])
    );

    // 5. 多零件長椅、弧臂路燈與校門黃色護柱（InstancedMesh）
    this.scene.add(
      createInstancedCampusProps({
        benches: [
          [-7.6, 10.8, 0],
          [-4.2, 10.8, 0],
          [5.4, 11.4, 0],
          [14.4, 11.8, -Math.PI / 2],
        ],
        lamps: [
          [-13.8, 12.6, Math.PI],
          [-6.2, 12.6, Math.PI],
          [4.2, 12.6, Math.PI],
          [14.5, 12.8, Math.PI],
          [21.2, 11.2, -Math.PI / 2],
        ],
        bollards: [
          [9.2, 12.2], [10.4, 12.2], [11.6, 12.2], [12.8, 12.2], [14.0, 12.2],
          [15.2, 12.2], [16.4, 12.2], [17.6, 12.2],
        ],
      })
    );

    // 6. 校園前緣圍牆護欄與綠色候車亭
    this.scene.add(createFrontPerimeterAndShelter());

    // 7. 緩慢飄動的多切面 Low-Poly 白雲
    this.clouds = createLowPolyClouds([
      { x: -34, y: 31.5, z: -24, scale: 1.35, speed: 0.42 },
      { x: 6, y: 34.5, z: -31, scale: 1.75, speed: 0.30 },
      { x: 36, y: 29.5, z: -18, scale: 1.2, speed: 0.48 },
      { x: -16, y: 36.5, z: 17, scale: 1.1, speed: 0.36 },
      { x: 25, y: 33.5, z: 22, scale: 1.3, speed: 0.33 },
    ]);
    this.clouds.forEach((c) => this.scene.add(c));
  }

  /* ==========================================================================
     6. 按平面圖與四張實景外觀相片，以高細節多組件拼裝七層校舍（G/F ~ 6/F）
     ========================================================================== */
  _buildCompositeSchoolBuilding() {
    FLOOR_ORDER.forEach((floorId, levelIndex) => {
      const baseY = levelIndex * FLOOR_HEIGHT;
      const group = new THREE.Group();
      group.name = `Floor_${floorId}`;
      group.position.y = baseY;

      const isGround = floorId === 'GF';
      const isHallFloor = floorId === '1F';
      const floorCfg = this.campusData.floors.find((f) => f.id === floorId);
      const b = new PartBuilder();

      // --- 6.1 樓板與外凸腰線（Floor Slabs + Protruding Architectural Ledges）---
      // 左翼主教學樓板（Bays 1–4 + 西樓梯塔）
      b.addBox(20.9, 0.28, 5.2, { pos: [-4.35, 0.14, 3.6], color: 0xeef2f0 });
      b.addBox(21.24, 0.14, 5.48, { pos: [-4.35, 0.14, 3.6], color: 0xffffff }); // 外凸腰線飾條

      // 中央副翼樓板（Bays 5–6 + 東樓梯核）
      b.addBox(11.4, 0.28, 5.2, { pos: [11.5, 0.14, -3.8], color: 0xeef2f0 });
      b.addBox(11.72, 0.14, 5.48, { pos: [11.5, 0.14, -3.8], color: 0xffffff });

      // 連接中庭走廊橋樑（貫通三翼，還原 校舍_2.jpg 中間開放式綠色陽台連廊）
      b.addBox(29.8, 0.24, 2.75, { pos: [3.8, 0.12, -0.15], color: 0xf4f0e8 });
      // 主翼與東翼之間前向連廊橋（校舍_2.jpg 中央白色＋薄荷綠疊層連廊）
      if (!isGround) {
        b.addBox(8.8, 0.26, 2.4, { pos: [10.45, 0.14, 3.2], color: 0xf2f4f2 });
        addCorridorRailing(b, { xStart: 6.1, xEnd: 14.8, y: 0.16, z: 4.35, accentColor: 0xd0ead9 });
      }

      // 東翼樓板（1/F~6/F 為 107~607 室；G/F 為正門拱門入口空間）
      if (!isGround) {
        b.addBox(4.95, 0.28, 5.2, { pos: [17.25, 0.14, 3.6], color: 0xeef2f0 });
        b.addBox(5.26, 0.14, 5.48, { pos: [17.25, 0.14, 3.6], color: 0xffffff });
      }

      // --- 6.2 獨立結構立柱（Columns）與西／東樓梯塔 ---
      // 西側標誌性樓梯塔（純白主體 + 突出轉角柱 + 百葉採光階梯窗，對應 校舍.jpg & 校舍_1.jpg）
      b.addBox(2.75, FLOOR_HEIGHT, 5.12, { pos: [-13.4, FLOOR_HEIGHT / 2, 3.6], color: 0xf8faf9 });
      b.addBox(0.36, FLOOR_HEIGHT, 0.36, { pos: [-14.78, FLOOR_HEIGHT / 2, 6.08], color: 0xffffff });
      // 樓梯間西面深灰百葉採光窗（含外框與橫百葉）
      b.addBox(0.14, 1.15, 1.85, { pos: [-14.8, FLOOR_HEIGHT * 0.56, 3.6], color: 0x5c7c91, bucket: 'glass' });
      b.addBox(0.22, 0.1, 1.98, { pos: [-14.8, FLOOR_HEIGHT * 0.56 + 0.6, 3.6], color: 0xffffff });
      b.addBox(0.22, 0.1, 1.98, { pos: [-14.8, FLOOR_HEIGHT * 0.56 - 0.6, 3.6], color: 0xffffff });
      [-0.22, 0.05, 0.32].forEach((oy) => {
        b.addBox(0.18, 0.05, 1.82, { pos: [-14.82, FLOOR_HEIGHT * 0.56 + oy, 3.6], color: 0x3b4852, bucket: 'metal' });
      });

      // 東側樓梯與升降機核心筒
      b.addBox(2.15, FLOOR_HEIGHT, 5.05, { pos: [16.1, FLOOR_HEIGHT / 2, -3.8], color: 0xf7f9fa });

      // 主教學翼南向 9 根突出白色結構立柱（形成 校舍_2.jpg 經典 8 跨深凹立體韻律！）
      const bayStart = -12.0;
      const bayWidth = 2.25; // 8 跨 × 2.25 = 18.0（涵蓋 -12.0 至 +6.0）
      for (let i = 0; i <= 8; i++) {
        const px = bayStart + i * bayWidth;
        b.addBox(0.28, FLOOR_HEIGHT, 0.56, { pos: [px, FLOOR_HEIGHT / 2, 6.02], color: 0xffffff });
      }

      // --- 6.3 高細節立體窗戶組件（8 跨主立面 + 中央副翼 + 東翼立面）---
      if (isGround) {
        // 地下：左右兩端（家長資源室與祈禱室）裝設大片玻璃門窗與鋁框，中央有蓋操場開揚柱廊
        [0, 1, 6, 7].forEach((idx) => {
          const cx = bayStart + (idx + 0.5) * bayWidth;
          b.addBox(bayWidth - 0.34, 2.25, 0.08, { pos: [cx, 1.28, 5.92], color: 0x6ba7c9, bucket: 'glass' });
          b.addBox(bayWidth - 0.28, 0.09, 0.18, { pos: [cx, 2.42, 5.94], color: 0xdbe5eb, bucket: 'metal' });
          b.addBox(0.06, 2.25, 0.14, { pos: [cx, 1.28, 5.94], color: 0xdbe5eb, bucket: 'metal' });
        });
      } else if (isHallFloor) {
        // 1/F：左 3 跨為社工室／支援組窗戶；右 5 跨為禮堂高挑大窗＋窗外分體冷氣室外機（對應 校舍_2.jpg）
        for (let i = 0; i < 8; i++) {
          const cx = bayStart + (i + 0.5) * bayWidth;
          if (i < 3) {
            addDetailedWindowBay(b, { x: cx, y: 0.14, z: 5.94, w: bayWidth - 0.32, facing: 1, hasAC: true });
          } else {
            addHallTallWindowBay(b, {
              x: cx,
              y: 0.14,
              z: 5.94,
              w: bayWidth - 0.32,
              hasOutdoorUnit: i >= 3 && i <= 6,
            });
          }
        }
      } else {
        // 2/F ~ 6/F：每層 8 跨完整高細節立體窗戶（含窗框、窗台、遮陽簷、藍灰玻璃、窗櫺與冷氣機）
        for (let i = 0; i < 8; i++) {
          const cx = bayStart + (i + 0.5) * bayWidth;
          addDetailedWindowBay(b, { x: cx, y: 0.14, z: 5.94, w: bayWidth - 0.32, facing: 1, hasAC: true });
        }
      }

      // 中央副翼（Bays 5–6）北向 4 跨立體窗戶＋西端山牆
      for (let i = 0; i < 4; i++) {
        const cx = 6.0 + (i + 0.5) * 2.25;
        addDetailedWindowBay(b, {
          x: cx,
          y: 0.14,
          z: -6.22,
          w: 1.94,
          facing: -1,
          hasAC: !isGround,
          spandrelColor: isGround ? 0xf2f4f2 : 0xc4e5d3,
        });
      }
      b.addBox(0.32, FLOOR_HEIGHT, 5.0, { pos: [5.9, FLOOR_HEIGHT / 2, -3.8], color: 0xf7f9fa });

      // 東翼（Bay 7：1/F ~ 6/F）精細白框＋薄荷綠嵌板與側向開放走廊（還原 校舍_3.jpg 右側高樓）
      if (!isGround) {
        // 南立面：左半雙跨淺綠嵌板窗、右半純白豎柱與凹廊
        [14.95, 17.25, 19.55].forEach((px) => {
          b.addBox(0.36, FLOOR_HEIGHT, 0.48, { pos: [px, FLOOR_HEIGHT / 2, 6.02], color: 0xffffff });
        });
        addDetailedWindowBay(b, { x: 16.1, y: 0.14, z: 5.94, w: 1.94, facing: 1, hasAC: levelIndex === 1 });
        addDetailedWindowBay(b, { x: 18.4, y: 0.14, z: 5.94, w: 1.94, facing: 1, hasAC: levelIndex === 1 });
        // 東側面白色外框＋淺綠立面嵌板（對應 校舍_3.jpg 右側面）
        b.addBox(0.32, FLOOR_HEIGHT, 5.05, { pos: [19.58, FLOOR_HEIGHT / 2, 3.6], color: 0xf7f9fa });
        b.addBox(0.36, 1.55, 3.3, { pos: [19.62, 1.35, 3.6], color: 0xd5eadc });
        b.addBox(0.42, 0.16, 5.2, { pos: [19.6, FLOOR_HEIGHT - 0.12, 3.6], color: 0xffffff });
      }

      // 中庭北向貫通走廊立體欄杆
      addCorridorRailing(b, {
        xStart: -11.8,
        xEnd: 15.0,
        y: 0.16,
        z: -1.42,
        accentColor: floorCfg?.accentColor ? new THREE.Color(floorCfg.accentColor).lerp(new THREE.Color(0xffffff), 0.62) : 0xcfe8d8,
      });

      // 將整層靜態建築外殼合併為僅 3~4 個 Draw Calls 的群組！
      group.add(b.build({ name: `Shell_${floorId}` }));

      // --- 6.4 建構該層每間用室的互動地板與高細節微縮家具 ---
      const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
      floorRooms.forEach((room) => {
        this._buildInteractiveRoom(group, room, baseY);
      });

      this.floorGroups.set(floorId, { group, baseY, levelIndex });
      this.proceduralCampusGroup.add(group);
    });

    // --- 6.5 地下東翼正門雙語牌樓、深啡校門與藍色遮陽篷（還原 校舍_3.jpg）---
    this.entranceLandmark = createEastMainEntranceLandmark();
    this.proceduralCampusGroup.add(this.entranceLandmark);

    // --- 6.6 高細節天台微縮設施（冷氣室外機、儲水塔、太陽能板、天台花槽、安全圍欄）---
    this.roofGroup = createDetailedRooftop(FLOOR_ORDER.length * FLOOR_HEIGHT);
    this.proceduralCampusGroup.add(this.roofGroup);

    // --- 6.7 西側外牆「彩雲聖若瑟小學」直排立體招牌與 CWSJ 雲朵校徽（還原 校舍.jpg）---
    this._buildWestFacadeSign();
  }

  /**
   * 建構單一互動用室：彩色室內地板 + 透視隔間矮牆 + 高細節多組件微縮家具 + 碰撞熱區
   */
  _buildInteractiveRoom(floorGroup, room, floorBaseY) {
    const { x, z, w, d } = room.bounds;
    const roomColor = new THREE.Color(room.color || '#4ca3dd');

    const roomGroup = new THREE.Group();
    roomGroup.position.set(x, 0, z);

    // 1. 室內彩色主題地板（懸停／選取時發光提示）
    const floorMat = new THREE.MeshStandardMaterial({
      color: roomColor.clone().lerp(new THREE.Color(0xffffff), 0.44),
      roughness: 0.56,
      metalness: 0.04,
      emissive: roomColor.clone(),
      emissiveIntensity: 0.03,
    });
    const floorPlate = new THREE.Mesh(
      new RoundedBoxGeometry(w - 0.22, 0.16, d - 0.22, 2, 0.04),
      floorMat
    );
    floorPlate.position.y = 0.34;
    floorPlate.receiveShadow = true;
    roomGroup.add(floorPlate);

    // 2. 低矮透視隔間牆（含踢腳線與頂部壓條，保留俯視全景視野）
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      transparent: true,
      opacity: 0.72,
    });
    const wallH = 1.38;
    [-1, 1].forEach((side) => {
      const partWall = new THREE.Mesh(new THREE.BoxGeometry(0.12, wallH, d - 0.34), wallMat);
      partWall.position.set(side * ((w - 0.24) / 2), 0.34 + wallH / 2, 0);
      roomGroup.add(partWall);
    });

    // 3. 高細節多組件低多邊形室內家具（由 js/models.js 生成並自動合併降低 Draw Call）
    const furnitureGroup = createRoomInteriorFurniture(room);
    roomGroup.add(furnitureGroup);

    // 4. 透明 Raycaster 點擊熱區（方便手指與滑鼠精準點擊）
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.08, FLOOR_HEIGHT - 0.22, d - 0.08),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
    );
    hitMesh.position.y = FLOOR_HEIGHT / 2;
    hitMesh.userData = { roomId: room.id, floorId: room.floorId };
    roomGroup.add(hitMesh);

    // 5. 若該用室包含學科小遊戲，加上緩慢自轉的翡翠發光菱形熱點
    if (room.game) {
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.3, 0),
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.6,
          roughness: 0.2,
          metalness: 0.3,
          flatShading: true,
        })
      );
      gem.position.set(0, 1.92, 0);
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
      anchorPos: new THREE.Vector3(x, floorBaseY + 2.4, z),
      pinEl: null,
      _lastVisible: null,
      _lastSx: null,
      _lastSy: null,
    });
  }

  /**
   * 建構西側外牆「彩雲聖若瑟小學」直排招牌與真實 CWSJ 雲朵校徽（對應 校舍.jpg & 校舍_1.jpg）
   */
  _buildWestFacadeSign() {
    const signGroup = new THREE.Group();
    signGroup.name = 'SchoolFacadeSign';

    // 直排校名 CanvasTexture
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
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
    const signPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 8.6),
      new THREE.MeshStandardMaterial({ map: signTex, transparent: true, roughness: 0.4 })
    );
    signPlane.position.set(-13.4, 14.3, 6.24);
    signGroup.add(signPlane);

    // 載入 CWSJ 雲朵校徽
    const texLoader = new THREE.TextureLoader();
    texLoader.load(this.campusData.school.logo, (logoTex) => {
      logoTex.colorSpace = THREE.SRGBColorSpace;
      const logoPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(2.25, 1.3),
        new THREE.MeshStandardMaterial({ map: logoTex, transparent: true, roughness: 0.35 })
      );
      logoPlane.position.set(-13.4, 19.75, 6.24);
      signGroup.add(logoPlane);
    });

    this.facadeSignGroup = signGroup;
    this.proceduralCampusGroup.add(signGroup);
  }

  /* ==========================================================================
     7. 建立 3D 浮動標籤（HTML Pins）與選取光環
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

      const gameBadge = data.game ? `<span class="room-pin-game-badge">🎮 遊戲</span>` : '';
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

  _setupSelectionRing() {
    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.28, 28),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
      })
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
  }

  /* ==========================================================================
     8. 樓層切換與 GSAP 分層透視動畫
     ========================================================================== */
  setFloor(floorId, { animateCamera = true } = {}) {
    this.activeFloorId = floorId;
    const floorCfg = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    const isOverview = floorId === 'ALL';
    const targetLevel = isOverview ? 99 : FLOOR_ORDER.indexOf(floorId);
    const hasGSAP = typeof window.gsap !== 'undefined';

    this.floorGroups.forEach(({ group, baseY, levelIndex }) => {
      const shouldHide = !isOverview && levelIndex > targetLevel;
      const targetY = shouldHide ? baseY + 16 : baseY;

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

    if (animateCamera && floorCfg?.camera) {
      this.flyTo(floorCfg.camera.position, floorCfg.camera.target, 1.05);
    }
  }

  focusRoom(roomId) {
    const entry = this.roomEntries.get(roomId);
    if (!entry) return;

    this.selectedRoomId = roomId;
    const { data, anchorPos } = entry;

    if (this.activeFloorId !== data.floorId) {
      this.setFloor(data.floorId, { animateCamera: false });
    }

    this._updateRoomHighlights();

    if (this.selectionRing) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(data.bounds.x, anchorPos.y - 1.9, data.bounds.z);
    }

    const isDesktop = window.innerWidth >= 768;
    const offsetX = isDesktop ? 5.2 : 3.0;
    const camPos = [
      data.bounds.x + offsetX + 5.2,
      anchorPos.y + 8.8,
      data.bounds.z + 13.0,
    ];
    const targetPos = [
      data.bounds.x + (isDesktop ? 2.1 : 0),
      anchorPos.y - 1.15,
      data.bounds.z,
    ];

    this.flyTo(camPos, targetPos, 1.05);
  }

  clearRoomSelection() {
    this.selectedRoomId = null;
    if (this.selectionRing) this.selectionRing.visible = false;
    this._updateRoomHighlights();
  }

  playIntroAnimation() {
    const def = this.campusData.school.defaultCamera;
    this.flyTo(def.position, def.target, 1.65);
  }

  resetView() {
    this.clearRoomSelection();
    this.setFloor('ALL', { animateCamera: true });
  }

  flyTo(posArr, targetArr, duration = 1.0) {
    if (this.cameraTween) {
      this.cameraTween.kill();
      this.cameraTween = null;
    }

    if (typeof window.gsap !== 'undefined') {
      const tl = window.gsap.timeline();
      tl.to(
        this.camera.position,
        { x: posArr[0], y: posArr[1], z: posArr[2], duration, ease: 'power3.inOut' },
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
     9. 防誤觸智慧點擊判定（位移 < 5px 才判定為點擊用室）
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

      // 位移 >= 5px 視為拖曳旋轉視角，不觸發用室彈窗
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) >= 5) return;

      const hitRoomId = this._raycastRoom(e.clientX, e.clientY);
      if (hitRoomId) {
        this.onRoomSelect(hitRoomId);
      }
    });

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

    const visibleTargets = this.clickableMeshes.filter((mesh) => {
      const f = this.floorGroups.get(mesh.userData.floorId);
      if (!f || !f.group.visible) return false;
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
      entry.highlightMat.emissiveIntensity = isSelected ? 0.42 : isHovered ? 0.24 : 0.03;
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
     10. 渲染循環與暫停控制（節省 iPad 電量與記憶體）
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
    for (const cloud of this.clouds) {
      cloud.position.x += cloud.userData.speed * dt;
      cloud.position.y = cloud.userData.baseY + Math.sin(elapsed * 0.45 + cloud.position.z) * 0.35;
      if (cloud.position.x > 54) cloud.position.x = -54;
    }

    if (this.flagMesh) {
      this.flagMesh.rotation.y = Math.sin(elapsed * 2.5) * 0.16;
    }

    if (this.selectionRing && this.selectionRing.visible) {
      const s = 1 + Math.sin(elapsed * 3.5) * 0.14;
      this.selectionRing.scale.set(s, s, 1);
    }

    this.roomEntries.forEach(({ roomGroup }) => {
      const gem = roomGroup.userData.gameGem;
      if (gem) {
        gem.rotation.y = elapsed * 1.6;
        gem.position.y = 1.92 + Math.sin(elapsed * 2.6) * 0.13;
      }
    });
  }

  _updateFloatingPins() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const isOverview = this.activeFloorId === 'ALL';

    this.roomEntries.forEach((entry, roomId) => {
      const { pinEl, data, anchorPos } = entry;
      if (!pinEl) return;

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

  _createPaverTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#e5dccb';
    ctx.fillRect(0, 0, 256, 256);

    // 交錯暖色人行磚紋理（呼應 校舍_3.jpg 前庭地磚）
    ctx.strokeStyle = 'rgba(135, 118, 96, 0.25)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
      const offset = (y / 32) % 2 === 0 ? 0 : 16;
      for (let x = offset; x < 256; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 32);
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 5);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ==========================================================================
     11. 【預留升級接口】一鍵載入 Blender 烘焙光影 `.glb` 校舍模型
     ==========================================================================
     使用步驟：
     1. 將 Blender 匯出並啟用 Draco 壓縮的 `.glb` 放入 `assets/models/cwsj-campus.glb`
     2. 取消下方函式內部的註解，並於 js/main.js 呼叫：
        await sceneManager.loadCustomGLBModel('assets/models/cwsj-campus.glb');
     ========================================================================== */
  async loadCustomGLBModel(path) {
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
          this.proceduralCampusGroup.visible = false;
          if (this.customModelGroup) this.scene.remove(this.customModelGroup);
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
