/**
 * ============================================================================
 * js/scene.js — Three.js 3D 場景組裝、圖則精準立體化、電影級光影管線與互動核心
 * ============================================================================
 * 職責：
 * 1. 嚴格依據《學校圖則.pdf》（AB/5221 GP008–GP015，1m = 0.72 單位）的真實開間、
 *    進深與樓層高度（G/F 3.45m、1/F 禮堂層 4.30m、2/F–6/F 3.20m + 東翼頂層高出一層
 *    + 2/F 禮堂天台平台）組裝七層校舍，並對應《2627學校平面圖_new.pdf》全部 42 間用室。
 * 2. 電影級 PBR 光影管線：ACESFilmicToneMapping + SRGBColorSpace + HemisphereLight +
 *    2048x2048 PCFSoftShadowMap 軟陰影日光 + FogExp2 柔和遠景霧 + 展覽模型台座。
 * 3. iPad / Safari 效能治理：限制 PixelRatio <= 2、搭配 models.js 的 Geometry Merging
 *    與 InstancedMesh 大幅壓低 Draw Calls，並支援切換分頁／開啟遊戲時自動暫停渲染。
 * 4. 樓層分層透視動畫（GSAP 平滑向上揭開並淡出目標樓層以上結構與禮堂天台，展現微縮內裝）。
 * 5. 防誤觸 Raycaster 點擊判定（位移 < 5px 才判定點擊用室）與 3D 浮動標籤投影。
 * 6. 預留 Blender 烘焙 `.glb` 模型一鍵替換接口（loadCustomGLBModel）。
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
  createHallFlatRoof,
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

const FLOOR_ORDER = ['GF', '1F', '2F', '3F', '4F', '5F', '6F'];

export class CampusSceneManager {
  constructor({ container, pinLayer, campusData, onRoomSelect, onProgress }) {
    this.container = container;
    this.pinLayer = pinLayer;
    this.campusData = campusData;
    this.onRoomSelect = onRoomSelect;
    this.onProgress = onProgress || (() => {});

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;

    this.proceduralCampusGroup = new THREE.Group();
    this.proceduralCampusGroup.name = 'ProceduralCampus';
    this.customModelGroup = null;
    this.floorGroups = new Map(); // floorId -> { group, baseY, floorH, levelIndex }
    this.hallFlatRoofGroup = null;
    this.roofGroup = null;
    this.facadeSignGroup = null;
    this.entranceLandmark = null;

    this.roomEntries = new Map();
    this.clickableMeshes = [];
    this.activeFloorId = 'ALL';
    this.selectedRoomId = null;
    this.hoveredRoomId = null;

    this.clouds = [];
    this.flagMesh = null;
    this.selectionRing = null;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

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

    this.onProgress(74, '依建築圖則真實比例拼裝七層校舍與 42 間用室微縮內裝…');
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
     1. 渲染器與場景初始化
     ========================================================================== */
  _setupRendererAndScene() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdceef5);
    this.scene.fog = new THREE.FogExp2(0xe8f2ef, 0.0052);

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 260);
    this.camera.position.set(44, 38, 54);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });

    // 【iPad / Safari 效能治理】強制限制像素比 <= 2
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.07;

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.appendChild(this.renderer.domElement);
  }

  /* ==========================================================================
     2. 溫暖日光、天空穹頂與 2048x2048 軟陰影
     ========================================================================== */
  _setupLightingAndSky() {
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

    const hemiLight = new THREE.HemisphereLight(0xe6f4ff, 0xead9bc, 0.98);
    hemiLight.position.set(0, 50, 0);
    this.scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff4de, 1.88);
    sunLight.position.set(34, 48, 32);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 8;
    sunLight.shadow.camera.far = 140;
    const d = 42;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.025;
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xb5dcff, 0.56);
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

    this.controls.minDistance = 10;
    this.controls.maxDistance = 78;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.468;

    const defTarget = this.campusData.school.defaultCamera.target;
    this.controls.target.set(defTarget[0], defTarget[1], defTarget[2]);
  }

  /* ==========================================================================
     4. 建築展覽模型台座
     ========================================================================== */
  _buildExhibitionPlinthAndGrounds() {
    const baseGroup = new THREE.Group();
    baseGroup.name = 'ExhibitionPlinthBase';

    const woodBase = new THREE.Mesh(
      new RoundedBoxGeometry(69.0, 1.8, 45.6, 4, 0.55),
      new THREE.MeshStandardMaterial({ color: 0xba9872, roughness: 0.76, metalness: 0.04 })
    );
    woodBase.position.set(-1.5, -1.55, 0.2);
    woodBase.receiveShadow = true;
    baseGroup.add(woodBase);

    const stoneTrim = new THREE.Mesh(
      new RoundedBoxGeometry(67.0, 0.7, 43.6, 3, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xe8e0d2, roughness: 0.82 })
    );
    stoneTrim.position.set(-1.5, -0.5, 0.2);
    stoneTrim.receiveShadow = true;
    baseGroup.add(stoneTrim);

    const lawn = new THREE.Mesh(
      new RoundedBoxGeometry(64.8, 0.36, 41.4, 3, 0.16),
      new THREE.MeshStandardMaterial({ color: 0x8cc684, roughness: 0.92 })
    );
    lawn.position.set(-1.5, -0.14, 0.2);
    lawn.receiveShadow = true;
    baseGroup.add(lawn);

    const plazaTex = this._createPaverTexture();
    const plaza = new THREE.Mesh(
      new RoundedBoxGeometry(45.5, 0.16, 26.5, 2, 0.06),
      new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.84, metalness: 0.02 })
    );
    plaza.position.set(2.8, 0.06, 2.2);
    plaza.receiveShadow = true;
    baseGroup.add(plaza);

    this.scene.add(baseGroup);
  }

  /* ==========================================================================
     5. 戶外校園微縮造景
     ========================================================================== */
  _buildOutdoorEnvironment() {
    // 1. 戶外籃球場與雙線迷你跑道 + 3D 籃球架 + 藍色觀眾棚（位於主樓西側，對應 Site Plan GP049）
    this.scene.add(createOutdoorCourtDiorama());

    // 2. 升旗台與飄揚旗幟（置於主樓 G4 與東翼 G2 前庭廣場之間）
    const { group: flagGroup, flagMesh } = createFlagpoleDais(8.6, 8.8);
    this.flagMesh = flagMesh;
    this.scene.add(flagGroup);

    // 3. 多層次 Low-Poly 樹木（後山樹林嚴格置於 z <= -10.6，避免與後翼／禮堂穿模）
    const treeSpecs = [
      [-28, -14.5, 1.45], [-23.5, -16.0, 1.75], [-18.5, -13.8, 1.55], [-13.5, -15.5, 1.85],
      [-8.5, -13.2, 1.45], [-3.5, -15.4, 1.72], [1.5, -14.2, 1.58], [6.5, -15.8, 1.8],
      [12.0, -14.2, 1.62], [17.8, -15.0, 1.75], [22.8, -13.2, 1.65], [25.6, -8.5, 1.5],
      [-26, -9.8, 1.4], [-20.5, -9.5, 1.5], [-16.2, -10.8, 1.32], [-9.8, -10.8, 1.28],
      [-3.5, -10.8, 1.25], [2.5, -11.0, 1.35], [22.5, -4.5, 1.4], [24.8, 0.5, 1.55],
      // 東翼右側參天大榕樹（還原 校舍_2.jpg 右側大樹）
      [22.4, 6.6, 1.9], [24.2, 10.8, 1.52],
      // 主校舍前庭遮蔭雙大樹（還原 校舍_2.jpg 中前景大樹）
      [2.6, 10.4, 1.35], [-1.8, 10.8, 1.15],
      // 西側草地與前緣綠蔭
      [-30.2, 1.2, 1.3], [-30.6, 8.2, 1.4], [-29.0, 14.0, 1.2],
    ];
    this.scene.add(createInstancedLowPolyTrees(treeSpecs));

    // 4. 校園花槽與矮灌木造景
    this.scene.add(
      createPlanterShrubs([
        { x: -11.2, z: 10.6, w: 3.4, d: 1.3 },
        { x: 17.8, z: 11.0, w: 3.6, d: 1.45 },
        { x: -16.2, z: -2.4, w: 2.6, d: 1.3 },
      ])
    );

    // 5. 多零件長椅、弧臂路燈與校門黃色護柱（InstancedMesh）
    this.scene.add(
      createInstancedCampusProps({
        benches: [
          [-7.6, 11.0, 0],
          [-4.2, 11.0, 0],
          [5.6, 11.5, 0],
          [14.2, 11.8, -Math.PI / 2],
        ],
        lamps: [
          [-14.2, 12.6, Math.PI],
          [-6.2, 12.6, Math.PI],
          [4.2, 12.6, Math.PI],
          [14.5, 12.8, Math.PI],
          [21.0, 11.2, -Math.PI / 2],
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
      { x: -34, y: 29.0, z: -24, scale: 1.35, speed: 0.42 },
      { x: 6, y: 31.5, z: -31, scale: 1.75, speed: 0.30 },
      { x: 36, y: 27.5, z: -18, scale: 1.2, speed: 0.48 },
      { x: -16, y: 33.5, z: 17, scale: 1.1, speed: 0.36 },
      { x: 25, y: 30.5, z: 22, scale: 1.3, speed: 0.33 },
    ]);
    this.clouds.forEach((c) => this.scene.add(c));
  }

  /* ==========================================================================
     6. 依《學校圖則.pdf》真實軸網、層高與量體拼裝七層校舍（G/F ~ 6/F + 2/F 平台 + 東翼高層）
     ========================================================================== */
  _buildCompositeSchoolBuilding() {
    FLOOR_ORDER.forEach((floorId, levelIndex) => {
      const floorCfg = this.campusData.floors.find((f) => f.id === floorId);
      const baseY = floorCfg ? floorCfg.elevation : levelIndex * 2.4;
      const floorH = floorCfg ? floorCfg.height : 2.3;

      const group = new THREE.Group();
      group.name = `Floor_${floorId}`;
      group.position.y = baseY;

      const isGround = floorId === 'GF';
      const isHallFloor = floorId === '1F';
      const b = new PartBuilder();

      // --- 6.1 真實軸網樓板與外凸腰線（1m = 0.72 單位，G13 = -15.0 → G1 = +18.6）---
      // 主前翼樓板（G13 → G4：x = -15.0 → +8.94, w = 23.94, z = +1.6 → +6.2）
      b.addBox(23.94, 0.24, 4.65, { pos: [-3.03, 0.12, 3.9], color: 0xeef2f0 });
      b.addBox(24.24, 0.12, 4.92, { pos: [-3.03, 0.12, 3.9], color: 0xffffff });

      // 貫通中庭走廊樓板（Access Balcony: z = -0.1 → +1.65）
      b.addBox(29.6, 0.22, 1.8, { pos: [-0.2, 0.11, 0.75], color: 0xf4f0e8 });

      // G/F 有蓋操場與 1/F 大禮堂深後部樓板（B→C: x = -12.34 → +5.0, z = -8.1 → +1.6）
      if (isGround || isHallFloor) {
        b.addBox(17.34, 0.24, 8.2, { pos: [-3.67, 0.12, -4.0], color: 0xeef2f0 });
        b.addBox(17.56, 0.12, 8.42, { pos: [-3.67, 0.12, -4.0], color: 0xffffff });
      }

      // 中央後翼核心樓板（G5.6 → G1.9: x = +5.0 → +14.7, z = -8.1 → -0.1）
      b.addBox(9.75, 0.24, 8.05, { pos: [9.85, 0.12, -4.08], color: 0xeef2f0 });
      b.addBox(10.02, 0.12, 8.3, { pos: [9.85, 0.12, -4.08], color: 0xffffff });

      // ST 1 樓梯與洗手間核心樓板（x = +14.7 → +18.6, z = -8.1 → -0.2）
      b.addBox(3.92, 0.24, 7.95, { pos: [16.65, 0.12, -4.15], color: 0xeef2f0 });

      // 主翼（G4）與東翼（G2）之間的凹廊連橋（1/F–6/F，還原 校舍_2.jpg 中央白色＋薄荷綠連廊！）
      if (!isGround) {
        b.addBox(5.32, 0.22, 2.7, { pos: [11.6, 0.11, 2.95], color: 0xf2f4f2 });
        addCorridorRailing(b, { xStart: 9.0, xEnd: 14.22, y: 0.12, z: 4.25, accentColor: 0xd0ead9 });
      }

      // 東翼新翼樓板（G2 → G1: x = +14.26 → +18.60, z = +1.6 → +7.30，前探出主樓 1.1 單位！）
      if (!isGround) {
        b.addBox(4.36, 0.24, 5.75, { pos: [16.43, 0.12, 4.45], color: 0xeef2f0 });
        b.addBox(4.64, 0.12, 6.02, { pos: [16.43, 0.12, 4.45], color: 0xffffff });
        // 西側 New Balcony（G3 → G2）
        b.addBox(1.85, 0.2, 5.4, { pos: [13.34, 0.1, 4.45], color: 0xf4f5f4 });
        addCorridorRailing(b, { xStart: 12.44, xEnd: 14.24, y: 0.12, z: 7.08, accentColor: 0xd0ead9 });
      }

      // --- 6.2 結構立柱、西樓梯塔（ST 2）與東樓梯洗手間核（ST 1）---
      // 西端封閉純白端牆（x = -14.96，對應 校舍.jpg 掛上直排校名招牌的純白西牆！）
      b.addBox(0.32, floorH, 4.75, { pos: [-14.96, floorH / 2, 3.9], color: 0xf8faf9 });

      // 西後角樓梯塔 ST 2（G13 → G12, B → C: x = -15.0 → -12.34, z = -2.3 → +1.6，附深灰百葉梯間窗）
      b.addBox(2.66, floorH, 3.9, { pos: [-13.67, floorH / 2, -0.35], color: 0xf8faf9 });
      b.addBox(0.14, floorH * 0.45, 1.65, { pos: [-15.02, floorH * 0.54, -0.35], color: 0x5c7c91, bucket: 'glass' });
      b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 + floorH * 0.24, -0.35], color: 0xffffff });
      b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 - floorH * 0.24, -0.35], color: 0xffffff });
      [-0.18, 0.04, 0.24].forEach((oy) => {
        b.addBox(0.16, 0.045, 1.6, { pos: [-15.04, floorH * 0.54 + oy, -0.35], color: 0x3b4852, bucket: 'metal' });
      });

      // 東樓梯塔與洗手間核 ST 1（G2 → G1, B → C）
      b.addBox(3.85, floorH, 7.85, { pos: [16.65, floorH / 2, -4.15], color: 0xf6f8f9 });
      // ST 1 東側面小型通風高窗
      b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -2.6], color: 0x6ba7c9, bucket: 'glass' });
      b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -5.8], color: 0x6ba7c9, bucket: 'glass' });

      // 主前翼東端儲物室實心白立面（G5 → G4: x = +6.28 → +8.94，還原 校舍_2.jpg 主樓最右側純白實牆帶！）
      b.addBox(2.66, floorH, 4.65, { pos: [7.61, floorH / 2, 3.9], color: 0xf8faf9 });

      // 主教學翼南向 9 根突出白色結構立柱（G13 → G5，8 個 3.7m 標準跨距 = 2.66 單位/跨！）
      const bayStart = -15.0;
      const bayW = 2.66;
      for (let i = 0; i <= 8; i++) {
        const px = bayStart + i * bayW;
        b.addBox(0.28, floorH, 0.52, { pos: [px, floorH / 2, 6.12], color: 0xffffff });
      }

      // --- 6.3 高細節立體窗戶組件（完全對齊《學校圖則.pdf》ELEVATION E2 與 校舍_2.jpg）---
      if (isGround) {
        // G/F 南向：左端家長資源室(Bay 0-1)與右端祈禱室(Bay 6-7)玻璃門窗；中央有蓋操場開揚柱廊
        [0, 1, 6, 7].forEach((idx) => {
          const cx = bayStart + (idx + 0.5) * bayW;
          b.addBox(bayW - 0.34, floorH - 0.55, 0.08, { pos: [cx, (floorH - 0.3) / 2, 6.02], color: 0x6ba7c9, bucket: 'glass' });
          b.addBox(bayW - 0.28, 0.08, 0.16, { pos: [cx, floorH - 0.36, 6.04], color: 0xdbe5eb, bucket: 'metal' });
          b.addBox(0.055, floorH - 0.55, 0.12, { pos: [cx, (floorH - 0.3) / 2, 6.04], color: 0xdbe5eb, bucket: 'metal' });
        });
        // G/F 有蓋操場北側與西側開揚低牆＋高窗（呼應 校舍.jpg 最左下方）
        b.addBox(17.3, floorH, 0.24, { pos: [-3.67, floorH / 2, -8.02], color: 0xbfe4d2 });
        b.addBox(0.26, floorH, 8.1, { pos: [-12.34, floorH / 2, -4.0], color: 0xbfe4d2 });
        b.addBox(0.3, 0.52, 6.5, { pos: [-12.36, floorH * 0.68, -4.2], color: 0x5c7c91, bucket: 'glass' });
      } else if (isHallFloor) {
        // 1/F 南向（4.3m 高樓底）：Bay 0 為女洗手間高窗，Bay 1-7 為高挑格柵窗＋窗外 4 部冷氣主機（校舍.jpg！）
        for (let i = 0; i < 8; i++) {
          const cx = bayStart + (i + 0.5) * bayW;
          if (i === 0) {
            // Bay 0 (G13→G12 女洗手間薄荷綠實牆＋高氣窗，完全符合 校舍.jpg & 校舍_2.jpg 左下角！)
            b.addBox(bayW - 0.26, floorH, 0.26, { pos: [cx, floorH / 2, 6.02], color: 0xbfe4d2 });
            b.addBox(bayW - 0.42, 0.48, 0.08, { pos: [cx, floorH - 0.52, 6.06], color: 0x5c7c91, bucket: 'glass' });
          } else {
            addHallTallWindowBay(b, {
              x: cx,
              y: 0.12,
              z: 6.02,
              w: bayW - 0.3,
              floorH: floorH - 0.12,
              hasOutdoorUnit: i >= 2 && i <= 5,
            });
          }
        }
        // 1/F 大禮堂北牆與西牆（薄荷綠外牆＋頂部氣窗，與 校舍.jpg 左下方完全一致！）
        b.addBox(17.3, floorH, 0.26, { pos: [-3.67, floorH / 2, -8.02], color: 0xbfe4d2 });
        b.addBox(0.28, floorH, 8.1, { pos: [-12.34, floorH / 2, -4.0], color: 0xbfe4d2 });
        for (let k = 0; k < 5; k++) {
          b.addBox(2.4, 0.62, 0.08, { pos: [-9.8 + k * 3.1, floorH * 0.72, -8.08], color: 0x5f99bc, bucket: 'glass' });
        }
      } else {
        // 2/F ~ 6/F 南向：每層 8 跨完整高細節立體窗戶（含窗框、窗台、遮陽簷、藍灰玻璃、窗櫺與冷氣機）
        for (let i = 0; i < 8; i++) {
          const cx = bayStart + (i + 0.5) * bayW;
          addDetailedWindowBay(b, {
            x: cx,
            y: 0.12,
            z: 6.02,
            w: bayW - 0.3,
            floorH: floorH - 0.12,
            facing: 1,
            hasAC: true,
          });
        }
      }

      // 中央後翼（x01/x02 / 圖書館 / 校務處）北向 4 跨立體窗戶＋西端山牆
      for (let i = 0; i < 4; i++) {
        const cx = 5.15 + (i + 0.5) * 2.35;
        addDetailedWindowBay(b, {
          x: cx,
          y: 0.12,
          z: -8.02,
          w: 2.08,
          floorH: floorH - 0.12,
          facing: -1,
          hasAC: !isGround,
          spandrelColor: isGround ? 0xf2f4f2 : 0xc4e5d3,
        });
      }
      b.addBox(0.28, floorH, 8.0, { pos: [5.0, floorH / 2, -4.08], color: 0xf7f9fa });

      // 東翼新翼（107~607，1/F ~ 6/F）南面雙窗與東側薄荷綠嵌板立面（還原 校舍_3.jpg）
      if (!isGround) {
        [14.34, 16.43, 18.54].forEach((px) => {
          b.addBox(0.32, floorH, 0.44, { pos: [px, floorH / 2, 7.26], color: 0xffffff });
        });
        addDetailedWindowBay(b, {
          x: 15.38,
          y: 0.12,
          z: 7.2,
          w: 1.82,
          floorH: floorH - 0.12,
          facing: 1,
          hasAC: isHallFloor,
        });
        addDetailedWindowBay(b, {
          x: 17.48,
          y: 0.12,
          z: 7.2,
          w: 1.82,
          floorH: floorH - 0.12,
          facing: 1,
          hasAC: isHallFloor,
        });
        // 東側面純白框架＋薄荷綠立面嵌板（對應 校舍_3.jpg 右側面）
        b.addBox(0.3, floorH, 5.65, { pos: [18.56, floorH / 2, 4.45], color: 0xf7f9fa });
        b.addBox(0.34, floorH * 0.56, 3.6, { pos: [18.6, floorH * 0.48, 4.45], color: 0xd5eadc });
        b.addBox(0.38, 0.14, 5.8, { pos: [18.58, floorH - 0.08, 4.45], color: 0xffffff });
      }

      // 2/F ~ 6/F 走廊北向欄杆（俯瞰 2/F 禮堂天台平台！）
      if (!isGround && !isHallFloor) {
        addCorridorRailing(b, {
          xStart: -12.2,
          xEnd: 4.9,
          y: 0.12,
          z: -0.05,
          accentColor: floorCfg?.accentColor
            ? new THREE.Color(floorCfg.accentColor).lerp(new THREE.Color(0xffffff), 0.62)
            : 0xcfe8d8,
        });
      }

      group.add(b.build({ name: `Shell_${floorId}` }));

      // --- 6.4 建構該層每間用室的互動地板與高細節微縮家具 ---
      const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
      floorRooms.forEach((room) => {
        this._buildInteractiveRoom(group, room, baseY, floorH);
      });

      this.floorGroups.set(floorId, { group, baseY, floorH, levelIndex });
      this.proceduralCampusGroup.add(group);
    });

    // --- 6.5 2/F 禮堂天台平台（位於 y = 5.60，切換至 G/F 或 1/F 時自動掀開以露出一樓大禮堂！）---
    const f2Cfg = this.campusData.floors.find((f) => f.id === '2F');
    this.hallFlatRoofGroup = createHallFlatRoof(f2Cfg ? f2Cfg.elevation : 5.6);
    this.proceduralCampusGroup.add(this.hallFlatRoofGroup);

    // --- 6.6 地下東翼正門雙語牌樓、深啡校門與藍色遮陽篷（還原 校舍_3.jpg）---
    this.entranceLandmark = createEastMainEntranceLandmark();
    this.proceduralCampusGroup.add(this.entranceLandmark);

    // --- 6.7 高細節天台微縮設施（含高出主樓一整層的東翼頂層與水塔，對應 ELEVATION E2 & 校舍_2.jpg）---
    const f6Cfg = this.campusData.floors.find((f) => f.id === '6F');
    const mainRoofY = f6Cfg ? f6Cfg.elevation + f6Cfg.height : 17.1;
    this.roofGroup = createDetailedRooftop(mainRoofY);
    this.proceduralCampusGroup.add(this.roofGroup);

    // --- 6.8 西側外牆「彩雲聖若瑟小學」直排立體招牌與 CWSJ 雲朵校徽（精準還原 校舍.jpg！）---
    this._buildWestFacadeSign(mainRoofY);
  }

  /**
   * 建構單一互動用室：實景配色地板 + 低矮透視隔間牆 + 高細節微縮家具 + 碰撞熱區
   */
  _buildInteractiveRoom(floorGroup, room, floorBaseY, floorH) {
    const { x, z, w, d } = room.bounds;
    const accentColor = new THREE.Color(room.color || '#4ca3dd');
    const baseFloorColor = room.floorColor
      ? new THREE.Color(room.floorColor)
      : accentColor.clone().lerp(new THREE.Color(0xffffff), 0.44);

    const roomGroup = new THREE.Group();
    roomGroup.position.set(x, 0, z);

    // 1. 實景配色地板（懸停／選取時散發柔和主題發光提示）
    const floorMat = new THREE.MeshStandardMaterial({
      color: baseFloorColor,
      roughness: 0.56,
      metalness: 0.04,
      emissive: accentColor.clone(),
      emissiveIntensity: 0.03,
    });
    const floorPlate = new THREE.Mesh(
      new RoundedBoxGeometry(w - 0.14, 0.14, d - 0.14, 2, 0.035),
      floorMat
    );
    floorPlate.position.y = 0.3;
    floorPlate.receiveShadow = true;
    roomGroup.add(floorPlate);

    // 2. 低矮透視隔間牆（保留俯視全景視野，不遮擋精細室內家具）
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      transparent: true,
      opacity: 0.72,
    });
    const wallH = Math.min(1.22, floorH * 0.52);
    [-1, 1].forEach((side) => {
      const partWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, wallH, d - 0.24), wallMat);
      partWall.position.set(side * ((w - 0.16) / 2), 0.3 + wallH / 2, 0);
      roomGroup.add(partWall);
    });

    // 3. 高細節多組件低多邊形室內家具（依實景相片量身訂造）
    const furnitureGroup = createRoomInteriorFurniture(room);
    roomGroup.add(furnitureGroup);

    // 4. 透明 Raycaster 點擊熱區
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.06, floorH - 0.18, d - 0.06),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
    );
    hitMesh.position.y = floorH / 2;
    hitMesh.userData = { roomId: room.id, floorId: room.floorId };
    roomGroup.add(hitMesh);

    // 5. 若用室含學科小遊戲，加上緩慢自轉的翡翠發光菱形熱點
    if (room.game) {
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.26, 0),
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.6,
          roughness: 0.2,
          metalness: 0.3,
          flatShading: true,
        })
      );
      const gemY = Math.min(1.85, floorH * 0.74);
      gem.position.set(0, gemY, 0);
      roomGroup.add(gem);
      roomGroup.userData.gameGem = gem;
      roomGroup.userData.gemBaseY = gemY;
    }

    floorGroup.add(roomGroup);
    this.clickableMeshes.push(hitMesh);

    this.roomEntries.set(room.id, {
      data: room,
      roomGroup,
      hitMesh,
      highlightMat: floorMat,
      floorBaseY,
      floorH,
      anchorPos: new THREE.Vector3(x, floorBaseY + floorH * 0.88, z),
      pinEl: null,
      _lastVisible: null,
      _lastSx: null,
      _lastSy: null,
    });
  }

  /**
   * 建構西側外牆「彩雲聖若瑟小學」直排招牌與真實 CWSJ 雲朵校徽（精準還原 校舍.jpg：位於面向籃球場的西側面！）
   */
  _buildWestFacadeSign(mainRoofY) {
    const signGroup = new THREE.Group();
    signGroup.name = 'SchoolFacadeSign';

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
      new THREE.PlaneGeometry(1.9, 7.6),
      new THREE.MeshStandardMaterial({ map: signTex, transparent: true, roughness: 0.4 })
    );
    // 貼於主校舍純白西端牆（x = -15.14，面向 -X 籃球場方向，與 校舍.jpg 100% 吻合！）
    signPlane.position.set(-15.15, mainRoofY * 0.64, 4.1);
    signPlane.rotation.y = -Math.PI / 2;
    signGroup.add(signPlane);

    const texLoader = new THREE.TextureLoader();
    texLoader.load(this.campusData.school.logo, (logoTex) => {
      logoTex.colorSpace = THREE.SRGBColorSpace;
      const logoPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(2.15, 1.24),
        new THREE.MeshStandardMaterial({ map: logoTex, transparent: true, roughness: 0.35 })
      );
      logoPlane.position.set(-15.15, mainRoofY * 0.91, 4.1);
      logoPlane.rotation.y = -Math.PI / 2;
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
      new THREE.RingGeometry(0.88, 1.24, 28),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
      })
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
  }

  /* ==========================================================================
     8. 樓層切換與 GSAP 分層透視動畫（含 2/F 禮堂天台自動掀開！）
     ========================================================================== */
  setFloor(floorId, { animateCamera = true } = {}) {
    this.activeFloorId = floorId;
    const floorCfg = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    const isOverview = floorId === 'ALL';
    const targetLevel = isOverview ? 99 : FLOOR_ORDER.indexOf(floorId);
    const hasGSAP = typeof window.gsap !== 'undefined';

    this.floorGroups.forEach(({ group, baseY, levelIndex }) => {
      const shouldHide = !isOverview && levelIndex > targetLevel;
      const targetY = shouldHide ? baseY + 15 : baseY;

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

    // 2/F 禮堂天台平台：查看 G/F 或 1/F 時自動向上揭開，讓大禮堂與有蓋操場一覽無遺！
    if (this.hallFlatRoofGroup) {
      const flatBaseY = this.hallFlatRoofGroup.userData.baseY;
      const hideFlatRoof = !isOverview && targetLevel < 2;
      if (hasGSAP) {
        if (!hideFlatRoof) this.hallFlatRoofGroup.visible = true;
        window.gsap.to(this.hallFlatRoofGroup.position, {
          y: hideFlatRoof ? flatBaseY + 15 : flatBaseY,
          duration: 0.76,
          ease: 'power2.inOut',
          onComplete: () => {
            if (hideFlatRoof) this.hallFlatRoofGroup.visible = false;
          },
        });
      } else {
        this.hallFlatRoofGroup.position.y = hideFlatRoof ? flatBaseY + 15 : flatBaseY;
        this.hallFlatRoofGroup.visible = !hideFlatRoof;
      }
    }

    if (this.roofGroup) {
      const roofBaseY = this.roofGroup.userData.baseY;
      const hideRoof = !isOverview;
      if (hasGSAP) {
        if (!hideRoof) this.roofGroup.visible = true;
        window.gsap.to(this.roofGroup.position, {
          y: hideRoof ? roofBaseY + 15 : roofBaseY,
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
    const { data, floorBaseY, floorH } = entry;

    if (this.activeFloorId !== data.floorId) {
      this.setFloor(data.floorId, { animateCamera: false });
    }

    this._updateRoomHighlights();

    if (this.selectionRing) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(data.bounds.x, floorBaseY + 0.42, data.bounds.z);
    }

    const isDesktop = window.innerWidth >= 768;
    const roomSpan = Math.max(data.bounds.w, data.bounds.d);
    const zoomDist = Math.max(11.5, roomSpan * 1.15);
    const offsetX = isDesktop ? 4.4 : 2.6;
    const camPos = [
      data.bounds.x + offsetX + zoomDist * 0.34,
      floorBaseY + floorH + zoomDist * 0.72,
      data.bounds.z + zoomDist * 0.95,
    ];
    const targetPos = [
      data.bounds.x + (isDesktop ? 1.8 : 0),
      floorBaseY + floorH * 0.42,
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
     10. 渲染循環與暫停控制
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
        gem.position.y = (roomGroup.userData.gemBaseY || 1.7) + Math.sin(elapsed * 2.6) * 0.12;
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
