/**
 * ============================================================================
 * js/scene.js — Three.js 3D 場景、兩階段極速漸進載入、靜態陰影快取與男學生漫遊引擎
 * ============================================================================
 * 效能與互動核心：
 * 1. 【兩階段極速載入】：
 *    - Phase 1（< 1s）：僅建構展覽台座、校舍主體結構樓板、籃球場、燈光與 3D 男學生，
 *      完成後立即隱藏 Loading 並開放互動（零人為延遲）。
 *    - Phase 2（背景分幀 < 8ms/frame）：透過任務佇列將 16 零件立體窗戶、外牆排水管、
 *      天台設施、頂點擾動樹林、單車架與回收箱逐批 Scale Pop-in 無感組裝。
 *    - 室內微縮家具懶加載（Lazy Interior Building）：按樓層首次檢視或背景閒置時建構並快取。
 * 2. 【靜態陰影快取】：設定 `renderer.shadowMap.autoUpdate = false`，僅在 Phase 1、
 *    Phase 2 及樓層切換結束時手動觸發一次陰影更新；iPad/行動端自動降為 1024×1024。
 * 3. 【可操控 3D 男學生漫遊】：根據《男學生+書包.png》製作可移動角色，支援桌面鍵盤
 *    （WASD／方向鍵）、iPad 虛擬搖桿與點地行走，搭配第三人稱鏡頭跟隨與自動感應進入用室。
 * 4. 【零外部動畫庫】：內建輕量原生 Easing Tween 引擎，移除 GSAP 腳本下載阻塞。
 * 5. 【預留 Blender `.glb` 升級接口】：保留 `loadCustomGLBModel(path)` 附 Draco 解碼設定。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

import { assetsPool } from './assetsPool.js';
import {
  PartBuilder,
  addDetailedWindowBay,
  addHallTallWindowBay,
  addExteriorDrainpipe,
  addCorridorRailing,
  addCorridorRailingZ,
  addStaircaseFlight,
  createRear1FGardenTerrace,
  createHallFlatRoof,
  createEastMainEntranceLandmark,
  createDetailedRooftop,
  createRoomInteriorFurniture,
  createBoyStudentCharacter,
  createInstancedLowPolyTrees,
  createPlanterShrubs,
  createOutdoorCourtDiorama,
  createCampusLifeProps,
  createInstancedCampusProps,
  createFrontPerimeterAndShelter,
  createLowPolyClouds,
} from './models.js';

const FLOOR_ORDER = ['GF', '1F', '2F', '3F', '4F', '5F', '6F'];
const WALK_FLOOR_ORDER = ['GF', '1F', '2F', '3F', '4F', '5F', '6F', 'ROOF'];
const WALK_FLOOR_LABELS = {
  GF: 'G/F 地下',
  '1F': '1/F 一樓',
  '2F': '2/F 二樓',
  '3F': '3/F 三樓',
  '4F': '4/F 四樓',
  '5F': '5/F 五樓',
  '6F': '6/F 六樓',
  ROOF: '天台 (ROOF)',
};

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class CampusSceneManager {
  constructor({
    container,
    pinLayer,
    campusData,
    onRoomSelect,
    onProgress,
    onPhase1Ready,
    onPhase2Ready,
    onStudentRoomChange,
    onStudentStairChange,
    onStudentFloorChange,
    onStudentMove,
    onToast,
  }) {
    this.container = container;
    this.pinLayer = pinLayer;
    this.campusData = campusData;
    this.onRoomSelect = onRoomSelect;
    this.onProgress = onProgress || (() => {});
    this.onPhase1Ready = onPhase1Ready || (() => {});
    this.onPhase2Ready = onPhase2Ready || (() => {});
    this.onStudentRoomChange = onStudentRoomChange || (() => {});
    this.onStudentStairChange = onStudentStairChange || (() => {});
    this.onStudentFloorChange = onStudentFloorChange || (() => {});
    this.onStudentMove = onStudentMove || (() => {});
    this.onToast = onToast || (() => {});

    this.isTouchDevice =
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      navigator.maxTouchPoints > 1;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this._envRenderTarget = null;
    this._viewW = this.container.clientWidth || window.innerWidth;
    this._viewH = this.container.clientHeight || window.innerHeight;

    this.proceduralCampusGroup = new THREE.Group();
    this.proceduralCampusGroup.name = 'ProceduralCampus';
    this.customModelGroup = null;
    this.floorGroups = new Map(); // floorId -> { group, baseY, floorH, levelIndex, interiorBuilt, detailBuilt, roomMeta[] }
    this.hallFlatRoofGroup = null;
    this.roofGroup = null;
    this.mainRoofY = 17.1;
    this.facadeSignGroup = null;
    this.entranceLandmark = null;

    this.roomEntries = new Map();
    this.clickableMeshes = [];
    this.activeFloorId = 'ALL';
    this.selectedRoomId = null;
    this.hoveredRoomId = null;

    // 動態與漸進式任務佇列
    this.clouds = [];
    this.selectionRing = null;
    this._tweens = [];
    this._cameraTween = null;
    this._phase2Queue = [];
    this._phase2Total = 0;
    this._phase2Done = false;
    this._popInTargets = [];
    this._lazyInteriorOrder = ['GF', '1F', '2F', '3F', '4F', '5F', '6F'];

    // 3D 男學生漫遊、樓梯上落、奔跑加速、雙視角鏡頭與 2D 物理碰撞狀態
    this.student = null;
    this.walkMode = false;
    this.walkCameraMode = 'overview'; // 'overview' | 'close'
    this.isSprinting = false;
    this.sprintToggle = false;
    this.studentFloorId = 'GF';
    this.studentWalkPhase = 0;
    this.studentRoomId = null;
    this.studentStairZone = null; // 'ST2' | 'ST1' | null
    this._lastStairKey = null;
    this.isClimbingStairs = false;
    this.studentKeys = { up: false, down: false, left: false, right: false, shift: false };
    this.joystickInput = { x: 0, y: 0 };
    this.walkTarget = null; // 點地行走目標 { x, z }
    this._walkStuckTime = 0;
    this._minimapAccum = 0;
    this._walkPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._floorColliderCache = new Map(); // floorId -> { walkable[], obstacles[], circles[] }

    // Raycaster 與防誤觸追蹤
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

    // 渲染生命週期與零 GC 預分配向量池
    this.clock = new THREE.Clock();
    this.rafId = null;
    this.isPaused = false;
    this._projVec = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._moveVec = new THREE.Vector3();
    this._upVec = new THREE.Vector3(0, 1, 0);
    this._followCamTarget = new THREE.Vector3();
    this._followCamPos = new THREE.Vector3();

    this._initPhase1();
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

  /* ==========================================================================
     Phase 1：極速首屏建構（目標 < 1 秒內立即可見與可互動！）
     ========================================================================== */
  _initPhase1() {
    this.onProgress(25, '初始化光影與靜態陰影快取管線…');
    this._setupRendererAndScene();
    this._setupLightingAndSky();
    this._setupControls();

    this.onProgress(55, '建構展覽台座、校舍主體與籃球場…');
    this._buildExhibitionPlinthAndGrounds();
    this.scene.add(createOutdoorCourtDiorama());
    this._buildPhase1SchoolSkeleton();
    this.scene.add(this.proceduralCampusGroup);

    this.onProgress(85, '準備 3D 男學生角色與互動用室標記…');
    this._setupBoyStudentAvatar();
    this._buildFloatingPins();
    this._setupSelectionRing();
    this._bindEvents();

    // 手動觸發 Phase 1 靜態陰影繪製一次
    this.requestShadowUpdate();
    this.renderer.render(this.scene, this.camera);

    // 排程 Phase 2 背景細節任務佇列（每幀 < 8ms 無感組裝）
    this._enqueuePhase2Tasks();

    this.onProgress(100, '已就緒！');
    this._startLoop();
    queueMicrotask(() => this.onPhase1Ready(this));
  }

  /* ==========================================================================
     1. 渲染器、靜態陰影快取與 iPad 效能治理
     ========================================================================== */
  _setupRendererAndScene() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdceef5);
    this.scene.fog = new THREE.FogExp2(0xe8f2ef, 0.0052);

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 260);
    this.camera.position.set(42, 36, 52);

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

    // 【靜態陰影按需更新】關閉每幀自動重算，大幅提升 iPad 幀率！
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.container.appendChild(this.renderer.domElement);
    this._setupProceduralEnvironment();

    // 【架構穩健性】WebGL Context 遺失保護與自動復原（iPad Safari 背景休眠防護）
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.setPaused(true);
      this.onToast('圖形上下文暫停中，正在自動復原…');
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this._setupProceduralEnvironment();
      this.requestShadowUpdate();
      this.setPaused(false);
      this.onToast('3D 場景已自動復原 ✨');
    });
  }

  /**
   * 【畫質升級 1】零網路下載程式化 PMREM 環境反射貼圖（IBL）
   * 賦予玻璃窗、金屬欄杆、水樽與 1,000+ 微件柔滑男學生逼真的高光與環境漫反射層次！
   */
  _setupProceduralEnvironment() {
    if (!this.renderer || !this.scene) return;
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0xcce4f4);
      const boxGeo = new THREE.BoxGeometry(10, 10, 10);
      const ceilLight = new THREE.Mesh(
        new THREE.PlaneGeometry(8, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff8e7, side: THREE.DoubleSide })
      );
      ceilLight.position.set(0, 4.9, 0);
      ceilLight.rotation.x = Math.PI / 2;
      envScene.add(ceilLight);

      const warmWall = new THREE.Mesh(
        new THREE.PlaneGeometry(8, 5),
        new THREE.MeshBasicMaterial({ color: 0xffe4c4, side: THREE.DoubleSide })
      );
      warmWall.position.set(4.9, 1.5, 0);
      warmWall.rotation.y = -Math.PI / 2;
      envScene.add(warmWall);

      const coolWall = new THREE.Mesh(
        new THREE.PlaneGeometry(8, 5),
        new THREE.MeshBasicMaterial({ color: 0x9ec9ed, side: THREE.DoubleSide })
      );
      coolWall.position.set(-4.9, 1.5, 0);
      coolWall.rotation.y = Math.PI / 2;
      envScene.add(coolWall);

      const gnd = new THREE.Mesh(
        new THREE.PlaneGeometry(10, 10),
        new THREE.MeshBasicMaterial({ color: 0x8ea88b, side: THREE.DoubleSide })
      );
      gnd.position.set(0, -4.9, 0);
      gnd.rotation.x = -Math.PI / 2;
      envScene.add(gnd);

      if (this._envRenderTarget) this._envRenderTarget.dispose();
      this._envRenderTarget = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = this._envRenderTarget.texture;
      if ('environmentIntensity' in this.scene) {
        this.scene.environmentIntensity = 0.42;
      }
      boxGeo.dispose();
      ceilLight.geometry.dispose();
      warmWall.geometry.dispose();
      coolWall.geometry.dispose();
      gnd.geometry.dispose();
      pmrem.dispose();
    } catch {
      // 略過不支援環境貼圖之舊版驅動
    }
  }

  requestShadowUpdate() {
    if (this.renderer) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  _setupLightingAndSky() {
    const skyGeo = new THREE.SphereGeometry(185, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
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
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));

    // 夜空微閃星穹（依實際時間僅在暮光與夜晚柔滑浮現）
    const starCount = 160;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = ((i * 2.399963) % (Math.PI * 2));
      const elev = 0.18 + ((i * 0.6180339) % 1) * 0.78;
      const r = 168;
      starPos[i * 3] = Math.cos(theta) * Math.cos(elev) * r;
      starPos[i * 3 + 1] = Math.sin(elev) * r;
      starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(elev) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xfff8dc,
      size: 1.4,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.starField = new THREE.Points(starGeo, starMat);
    this.starField.visible = false;
    this.scene.add(this.starField);

    this.hemiLight = new THREE.HemisphereLight(0xe6f4ff, 0xead9bc, 0.98);
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4de, 1.88);
    this.sunLight.position.set(34, 48, 32);
    this.sunLight.castShadow = true;
    // 依裝置自動調適陰影品質（iPad/行動端 1024×1024，桌面端 2048×2048）
    const shadowRes = this.isTouchDevice ? 1024 : 2048;
    this.sunLight.shadow.mapSize.width = shadowRes;
    this.sunLight.shadow.mapSize.height = shadowRes;
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 140;
    const d = 42;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0xb5dcff, 0.56);
    this.rimLight.position.set(-28, 24, -28);
    this.scene.add(this.rimLight);

    // 動態自適應畫質狀態（Tier 2 高清 -> Tier 1 平衡 -> Tier 0 省電順暢）
    this.qualityTier = 2;
    this.currentFps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._highFpsStreak = 0;
    this._qualityCooldown = 0;

    // 依訪客實際當地時間即時套用晨／日／昏／夜自然光影氛圍（每分鐘平滑自動同步）
    this._tmpColorA = new THREE.Color();
    this._tmpColorB = new THREE.Color();
    this.currentTimePhase = 'day';
    this.applyRealTimeLighting(new Date());
    this._timeSyncTimer = setInterval(() => {
      if (!this.isPaused) this.applyRealTimeLighting(new Date());
    }, 60000);
  }

  /**
   * 依真實當地時間平滑插值計算晨昏／日夜自然光影、天空漸層、太陽軌跡與夜間溫馨窗燈
   */
  applyRealTimeLighting(date = new Date()) {
    if (!this.skyMat || !this.sunLight || !this.hemiLight || !this.rimLight) return;

    const hour = date.getHours() + date.getMinutes() / 60;
    const keyframes = [
      {
        h: 0.0,
        top: 0x101c3b, mid: 0x1f3561, bot: 0x2c4268, fog: 0x1e3256,
        sunCol: 0xa6c8ff, sunInt: 0.72, sunPos: [-24, 38, 24],
        hemiSky: 0x5c7ec2, hemiGnd: 0x3b3d54, hemiInt: 0.64,
        rimCol: 0x7aa4e8, rimInt: 0.42, exp: 0.96, night: 1.0, phase: 'night',
      },
      {
        h: 5.2,
        top: 0x182952, mid: 0x354b7a, bot: 0x73637d, fog: 0x394a72,
        sunCol: 0xffb88c, sunInt: 0.85, sunPos: [38, 18, 20],
        hemiSky: 0x8ea4d6, hemiGnd: 0x6b5c61, hemiInt: 0.72,
        rimCol: 0x9bb5e8, rimInt: 0.44, exp: 0.99, night: 0.72, phase: 'dawn',
      },
      {
        h: 6.8,
        top: 0x679fd9, mid: 0xd9e4f5, bot: 0xfad2b8, fog: 0xefe1d4,
        sunCol: 0xffd5a6, sunInt: 1.52, sunPos: [40, 26, 22],
        hemiSky: 0xd9ecff, hemiGnd: 0xdec4a4, hemiInt: 0.88,
        rimCol: 0xb9d8ff, rimInt: 0.5, exp: 1.04, night: 0.12, phase: 'dawn',
      },
      {
        h: 9.0,
        top: 0x74b7e6, mid: 0xd0eaf7, bot: 0xfcf4e3, fog: 0xe8f2ef,
        sunCol: 0xfff4de, sunInt: 1.88, sunPos: [34, 48, 32],
        hemiSky: 0xe6f4ff, hemiGnd: 0xead9bc, hemiInt: 0.98,
        rimCol: 0xb5dcff, rimInt: 0.56, exp: 1.07, night: 0.0, phase: 'day',
      },
      {
        h: 15.2,
        top: 0x72b4e4, mid: 0xd4ebf6, bot: 0xfcf2de, fog: 0xe9f0eb,
        sunCol: 0xfff0d4, sunInt: 1.82, sunPos: [14, 46, 36],
        hemiSky: 0xe6f2ff, hemiGnd: 0xe8d5b5, hemiInt: 0.96,
        rimCol: 0xb5d8ff, rimInt: 0.54, exp: 1.06, night: 0.0, phase: 'day',
      },
      {
        h: 17.6,
        top: 0x4f72b5, mid: 0xd69f8c, bot: 0xfac082, fog: 0xe8c7b0,
        sunCol: 0xffb366, sunInt: 1.58, sunPos: [-36, 20, 28],
        hemiSky: 0xffd9ba, hemiGnd: 0x9c7668, hemiInt: 0.82,
        rimCol: 0xa3b9eb, rimInt: 0.48, exp: 1.03, night: 0.25, phase: 'dusk',
      },
      {
        h: 19.2,
        top: 0x1e305e, mid: 0x4d4c78, bot: 0x9c6e78, fog: 0x3b4368,
        sunCol: 0xb8c8f5, sunInt: 0.82, sunPos: [-30, 28, 24],
        hemiSky: 0x7488bf, hemiGnd: 0x4d485c, hemiInt: 0.68,
        rimCol: 0x89a8e0, rimInt: 0.44, exp: 0.98, night: 0.82, phase: 'dusk',
      },
      {
        h: 20.6,
        top: 0x101c3b, mid: 0x1f3561, bot: 0x2c4268, fog: 0x1e3256,
        sunCol: 0xa6c8ff, sunInt: 0.72, sunPos: [-24, 38, 24],
        hemiSky: 0x5c7ec2, hemiGnd: 0x3b3d54, hemiInt: 0.64,
        rimCol: 0x7aa4e8, rimInt: 0.42, exp: 0.96, night: 1.0, phase: 'night',
      },
      {
        h: 24.0,
        top: 0x101c3b, mid: 0x1f3561, bot: 0x2c4268, fog: 0x1e3256,
        sunCol: 0xa6c8ff, sunInt: 0.72, sunPos: [-24, 38, 24],
        hemiSky: 0x5c7ec2, hemiGnd: 0x3b3d54, hemiInt: 0.64,
        rimCol: 0x7aa4e8, rimInt: 0.42, exp: 0.96, night: 1.0, phase: 'night',
      },
    ];

    let a = keyframes[0];
    let b = keyframes[keyframes.length - 1];
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (hour >= keyframes[i].h && hour <= keyframes[i + 1].h) {
        a = keyframes[i];
        b = keyframes[i + 1];
        break;
      }
    }
    const span = Math.max(0.001, b.h - a.h);
    const t = Math.max(0, Math.min(1, (hour - a.h) / span));
    const lerp = (u, v) => u + (v - u) * t;
    const lerpHex = (target, c1, c2) => {
      this._tmpColorA.setHex(c1);
      this._tmpColorB.setHex(c2);
      target.copy(this._tmpColorA).lerp(this._tmpColorB, t);
    };

    lerpHex(this.skyMat.uniforms.topColor.value, a.top, b.top);
    lerpHex(this.skyMat.uniforms.midColor.value, a.mid, b.mid);
    lerpHex(this.skyMat.uniforms.bottomColor.value, a.bot, b.bot);
    lerpHex(this.scene.background, a.fog, b.fog);
    if (this.scene.fog) lerpHex(this.scene.fog.color, a.fog, b.fog);

    lerpHex(this.sunLight.color, a.sunCol, b.sunCol);
    this.sunLight.intensity = lerp(a.sunInt, b.sunInt);
    this.sunLight.position.set(
      lerp(a.sunPos[0], b.sunPos[0]),
      lerp(a.sunPos[1], b.sunPos[1]),
      lerp(a.sunPos[2], b.sunPos[2])
    );

    lerpHex(this.hemiLight.color, a.hemiSky, b.hemiSky);
    lerpHex(this.hemiLight.groundColor, a.hemiGnd, b.hemiGnd);
    this.hemiLight.intensity = lerp(a.hemiInt, b.hemiInt);

    lerpHex(this.rimLight.color, a.rimCol, b.rimCol);
    this.rimLight.intensity = lerp(a.rimInt, b.rimInt);

    if (this.renderer) {
      this.renderer.toneMappingExposure = lerp(a.exp, b.exp);
    }

    const night = lerp(a.night, b.night);
    this.currentTimePhase = t < 0.5 ? a.phase : b.phase;

    // 暮光與夜晚自動點亮路燈球泡、發光徽標與課室溫馨暖黃窗光
    const glowMat = assetsPool.getVertexColorMaterial('glow');
    if (glowMat) {
      glowMat.emissiveIntensity = 0.34 + night * 1.15;
    }
    const glassMat = assetsPool.getVertexColorMaterial('glass');
    if (glassMat && glassMat.emissive) {
      glassMat.emissive.setHex(0xf5c86e);
      glassMat.emissiveIntensity = night * 0.22;
    }

    if (this.starField) {
      const starAlpha = Math.max(0, (night - 0.35) / 0.65);
      this.starField.visible = starAlpha > 0.02;
      this.starField.material.opacity = starAlpha * 0.85;
    }

    this.requestShadowUpdate();
  }

  _setupControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = this.isTouchDevice ? 0.65 : 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.75;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 78;
    this.controls.minPolarAngle = 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.468;

    const defTarget = this.campusData.school.defaultCamera.target;
    this.controls.target.set(defTarget[0], defTarget[1], defTarget[2]);
  }

  _buildExhibitionPlinthAndGrounds() {
    const baseGroup = new THREE.Group();
    baseGroup.name = 'ExhibitionPlinthBase';

    const woodBase = new THREE.Mesh(
      new RoundedBoxGeometry(69.0, 1.8, 45.6, 3, 0.55),
      assetsPool.getStandardMaterial(0xba9872, { roughness: 0.76, metalness: 0.04, flatShading: false })
    );
    woodBase.position.set(-1.5, -1.55, 0.2);
    woodBase.receiveShadow = true;
    baseGroup.add(woodBase);

    const stoneTrim = new THREE.Mesh(
      new RoundedBoxGeometry(67.0, 0.7, 43.6, 2, 0.3),
      assetsPool.getStandardMaterial(0xe8e0d2, { roughness: 0.82, flatShading: false })
    );
    stoneTrim.position.set(-1.5, -0.5, 0.2);
    stoneTrim.receiveShadow = true;
    baseGroup.add(stoneTrim);

    const lawn = new THREE.Mesh(
      new RoundedBoxGeometry(64.8, 0.36, 41.4, 2, 0.16),
      assetsPool.getStandardMaterial(0x8cc684, { roughness: 0.92, flatShading: false })
    );
    lawn.position.set(-1.5, -0.14, 0.2);
    lawn.receiveShadow = true;
    baseGroup.add(lawn);

    const plaza = new THREE.Mesh(
      new RoundedBoxGeometry(45.5, 0.16, 26.5, 2, 0.06),
      new THREE.MeshStandardMaterial({ map: assetsPool.getPaverTexture(), roughness: 0.84, metalness: 0.02 })
    );
    plaza.position.set(2.8, 0.06, 2.2);
    plaza.receiveShadow = true;
    baseGroup.add(plaza);

    this.scene.add(baseGroup);
  }

  /* ==========================================================================
     Phase 1：校舍主體結構樓板、承重結構與用室互動底板（快速建構）
     ========================================================================== */
  _buildPhase1SchoolSkeleton() {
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

      // 樓板、外凸腰線與加闊貫通左右樓梯（ST 2 ↔ ST 1，z ∈ [-2.02, +1.70]）之主走廊底板
      b.addBox(23.94, 0.24, 4.65, { pos: [-3.03, 0.12, 3.9], color: 0xeef2f0 });
      b.addBox(24.24, 0.12, 4.92, { pos: [-3.03, 0.12, 3.9], color: 0xffffff });
      b.addBox(33.6, 0.22, 3.72, { pos: [1.8, 0.11, -0.16], color: 0xf4f0e8 });
      if (!isGround && !isHallFloor) {
        b.addBox(17.6, 0.12, 0.18, { pos: [-3.7, 0.12, -2.02], color: 0xffffff });
      }

      if (isGround || isHallFloor) {
        b.addBox(17.34, 0.24, 8.2, { pos: [-3.67, 0.12, -4.0], color: 0xeef2f0 });
        b.addBox(17.56, 0.12, 8.42, { pos: [-3.67, 0.12, -4.0], color: 0xffffff });
      }

      b.addBox(9.75, 0.24, 6.08, { pos: [9.85, 0.12, -5.06], color: 0xeef2f0 });
      b.addBox(10.02, 0.12, 6.26, { pos: [9.85, 0.12, -5.06], color: 0xffffff });
      b.addBox(3.92, 0.24, 7.95, { pos: [16.65, 0.12, -4.15], color: 0xeef2f0 });

      if (!isGround) {
        b.addBox(5.32, 0.22, 2.7, { pos: [11.6, 0.11, 2.95], color: 0xf2f4f2 });
        b.addBox(4.36, 0.24, 5.75, { pos: [16.43, 0.12, 4.45], color: 0xeef2f0 });
        b.addBox(4.64, 0.12, 6.02, { pos: [16.43, 0.12, 4.45], color: 0xffffff });
        b.addBox(1.85, 0.2, 5.4, { pos: [13.34, 0.1, 4.45], color: 0xf4f5f4 });
      }

      // 主結構端牆、左右開敞式多級樓梯（ST 2 與 ST 1 完全收於加闊走廊線內，絕不突出建築物外！）、後翼洗手間及承重柱
      b.addBox(0.32, floorH, 4.75, { pos: [-14.96, floorH / 2, 3.9], color: 0xf8faf9 });

      // 左側樓梯（ST 2，z ∈ [-1.975, +1.075]，朝東向加闊主走廊敞開，與走廊北緣完全齊平！）
      b.addBox(2.66, 0.24, 3.12, { pos: [-13.67, 0.12, -0.45], color: 0xeef2f0 });
      addStaircaseFlight(b, {
        x: -13.67,
        z: -0.45,
        w: 2.52,
        d: 3.05,
        floorH,
        hasUpper: true,
        openDir: 'east',
      });

      // 右側後翼洗手間核心（z = -8.08 ~ -2.08）＋右側樓梯（ST 1，z ∈ [-1.85, +1.35]，朝西向加闊走廊敞開！）
      b.addBox(3.85, floorH, 6.0, { pos: [16.65, floorH / 2, -5.08], color: 0xf6f8f9 });
      b.addBox(3.85, 0.24, 3.3, { pos: [16.65, 0.12, -0.25], color: 0xeef2f0 });
      addStaircaseFlight(b, {
        x: 16.55,
        z: -0.25,
        w: 3.55,
        d: 3.2,
        floorH,
        hasUpper: true,
        openDir: 'west',
      });

      b.addBox(2.66, floorH, 4.65, { pos: [7.61, floorH / 2, 3.9], color: 0xf8faf9 });
      b.addBox(0.28, floorH, 6.12, { pos: [5.0, floorH / 2, -5.02], color: 0xf7f9fa });

      const bayStart = -15.0;
      const bayW = 2.66;
      for (let i = 0; i <= 8; i++) {
        b.addBox(0.28, floorH, 0.52, { pos: [bayStart + i * bayW, floorH / 2, 6.12], color: 0xffffff });
      }

      if (isGround || isHallFloor) {
        b.addBox(17.3, floorH, 0.24, { pos: [-3.67, floorH / 2, -8.02], color: 0xbfe4d2 });
        b.addBox(0.26, floorH, 8.1, { pos: [-12.34, floorH / 2, -4.0], color: 0xbfe4d2 });
      }
      if (!isGround) {
        [14.34, 16.43, 18.54].forEach((px) => {
          b.addBox(0.32, floorH, 0.44, { pos: [px, floorH / 2, 7.26], color: 0xffffff });
        });
        b.addBox(0.3, floorH, 5.65, { pos: [18.56, floorH / 2, 4.45], color: 0xf7f9fa });
        b.addBox(0.34, floorH * 0.56, 3.6, { pos: [18.6, floorH * 0.48, 4.45], color: 0xd5eadc });
        b.addBox(0.38, 0.14, 5.8, { pos: [18.58, floorH - 0.08, 4.45], color: 0xffffff });
      }

      group.add(b.build({ name: `BaseSkeleton_${floorId}` }));

      // 一樓後方（禮堂西側與 ST 2 之間，對應附圖 4 紫色區域）加入種滿植物的空中園藝平台！
      if (isHallFloor) {
        group.add(createRear1FGardenTerrace(baseY));
      }

      // 建立該層用室互動地板與碰撞熱區（室內高細節家具延後至懶加載，極速首屏！）
      const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
      const roomMeta = [];
      floorRooms.forEach((room) => {
        const meta = this._buildInteractiveRoomShell(group, room, baseY, floorH);
        roomMeta.push(meta);
      });

      this.floorGroups.set(floorId, {
        group,
        baseY,
        floorH,
        levelIndex,
        floorCfg,
        roomMeta,
        detailBuilt: false,
        interiorBuilt: false,
      });
      this.proceduralCampusGroup.add(group);
    });

    // 2/F 禮堂天台平台、正門牌樓與西牆校名（無旗桿！）
    const f2Cfg = this.campusData.floors.find((f) => f.id === '2F');
    this.hallFlatRoofGroup = createHallFlatRoof(f2Cfg ? f2Cfg.elevation : 5.6);
    this.proceduralCampusGroup.add(this.hallFlatRoofGroup);

    this.entranceLandmark = createEastMainEntranceLandmark();
    this.proceduralCampusGroup.add(this.entranceLandmark);

    const f6Cfg = this.campusData.floors.find((f) => f.id === '6F');
    this.mainRoofY = f6Cfg ? f6Cfg.elevation + f6Cfg.height : 17.1;
    this._buildWestFacadeSign(this.mainRoofY);
  }

  /**
   * Phase 1：建立用室彩色地板、實體隔間牆（含真實門口開口）、遊戲翡翠熱點與點擊熱區
   */
  _buildInteractiveRoomShell(floorGroup, room, floorBaseY, floorH) {
    const { x, z, w, d } = room.bounds;
    const accentColor = new THREE.Color(room.color || '#4ca3dd');
    const baseFloorColor = room.floorColor
      ? new THREE.Color(room.floorColor)
      : accentColor.clone().lerp(new THREE.Color(0xffffff), 0.44);

    const roomGroup = new THREE.Group();
    roomGroup.position.set(x, 0, z);

    const floorMat = new THREE.MeshStandardMaterial({
      color: baseFloorColor,
      roughness: 0.56,
      metalness: 0.04,
      emissive: accentColor.clone(),
      emissiveIntensity: 0.03,
    });
    const floorPlate = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.14, 0.14, d - 0.14),
      floorMat
    );
    floorPlate.position.y = 0.3;
    floorPlate.receiveShadow = true;
    roomGroup.add(floorPlate);

    const isOpenSpace = room.id === 'gf-covered-playground' || room.id === 'gf-main-entrance';
    const isEastAnnex = x > 14.0 && z > 1.8;

    if (!isOpenSpace) {
      const wallMat = assetsPool.getPartitionWallMaterial();
      const wallH = Math.min(1.22, floorH * 0.52);

      if (isEastAnnex) {
        // 東翼新翼用室：北／南／東側為實牆，西側朝向連廊保留寬敞 2.0 單位門口！
        const northWall = new THREE.Mesh(new THREE.BoxGeometry(w - 0.16, wallH, 0.1), wallMat);
        northWall.position.set(0, 0.3 + wallH / 2, -(d - 0.16) / 2);
        roomGroup.add(northWall);

        const doorGap = 2.1;
        const pierD = Math.max(0.4, (d - 0.24 - doorGap) / 2);
        [-1, 1].forEach((sideZ) => {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.1, wallH, pierD), wallMat);
          pier.position.set(-(w - 0.16) / 2, 0.3 + wallH / 2, sideZ * (doorGap / 2 + pierD / 2));
          roomGroup.add(pier);
        });
      } else {
        // 南／北翼用室：左右兩側實心隔間牆，朝走廊一面保留寬敞 2.0 單位門口！
        [-1, 1].forEach((side) => {
          const partWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, wallH, d - 0.24), wallMat);
          partWall.position.set(side * ((w - 0.16) / 2), 0.3 + wallH / 2, 0);
          roomGroup.add(partWall);
        });

        const doorZ = z > 1.0 ? -(d - 0.16) / 2 : (d - 0.16) / 2;
        const doorGap = room.id === '1f-hall' ? 3.2 : 2.0;
        const pierW = (w - 0.22 - doorGap) / 2;
        if (pierW > 0.32) {
          [-1, 1].forEach((sideX) => {
            const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, wallH * 0.88, 0.1), wallMat);
            pier.position.set(sideX * (doorGap / 2 + pierW / 2), 0.3 + (wallH * 0.88) / 2, doorZ);
            roomGroup.add(pier);
          });
        }
      }
    }

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.06, floorH - 0.18, d - 0.06),
      assetsPool.getHitMaterial()
    );
    hitMesh.position.y = floorH / 2;
    hitMesh.userData = { roomId: room.id, floorId: room.floorId };
    roomGroup.add(hitMesh);

    if (room.game) {
      const { geometry, material } = assetsPool.getGameGemAssets();
      const gem = new THREE.Mesh(geometry, material);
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

    return { room, roomGroup };
  }

  /* ==========================================================================
     Phase 2：背景分幀無感組裝（每幀嚴格控制 < 8ms + 輕快 Scale Pop-in！）
     ========================================================================== */
  _enqueuePhase2Tasks() {
    // 1. 逐層加入高細節立體窗戶、室內百葉簾、外牆排水渠管與走廊欄杆
    FLOOR_ORDER.forEach((floorId) => {
      this._phase2Queue.push(() => this._buildFloorFacadeDetails(floorId));
    });

    // 2. 高細節天台設施（東翼頂層、水塔、太陽能板、避雷針、天線、冷氣機）
    this._phase2Queue.push(() => {
      this.roofGroup = createDetailedRooftop(this.mainRoofY);
      this.roofGroup.visible = this.activeFloorId === 'ALL' || this.studentFloorId === 'ROOF';
      this.proceduralCampusGroup.add(this.roofGroup);
      this._registerPopIn(this.roofGroup);
    });

    // 3. 深翠香港榕樹及周邊綠林（依《校舍外圍_google map.png》精準對齊圓形大樹花槽與東翼大榕樹！）
    this._phase2Queue.push(() => {
      const treeSpecs = [
        // 後山翠綠樹群
        [-28, -14.5, 1.48], [-23.5, -16.0, 1.78], [-18.5, -13.8, 1.58], [-13.5, -15.5, 1.88],
        [-8.5, -13.2, 1.48], [-3.5, -15.4, 1.75], [1.5, -14.2, 1.62], [6.5, -15.8, 1.82],
        [12.0, -14.2, 1.65], [17.8, -15.0, 1.78], [22.8, -13.2, 1.68], [25.6, -8.5, 1.55],
        [-26, -9.8, 1.42], [-20.5, -9.5, 1.52], [-16.2, -10.8, 1.35], [-9.8, -10.8, 1.3],
        [-3.5, -10.8, 1.28], [2.5, -11.0, 1.38], [22.5, -4.5, 1.45], [24.8, 0.5, 1.62],
        // 東翼正門右側茂盛大榕樹（對應 校舍外圍_google map.png 右側濃密綠蔭）
        [22.2, 6.2, 2.15], [24.4, 9.8, 1.72], [20.8, 12.2, 1.42],
        // 主校舍前標誌性圓形灰石花槽內雙株大樹（x=-1.6, z=9.4）
        [-2.35, 9.1, 1.46], [-0.85, 9.65, 1.28],
        // 西側籃球場外圍綠化樹木（對應 校舍_1.jpg）
        [-30.2, 1.2, 1.35], [-30.6, 8.2, 1.45], [-29.0, 14.0, 1.25], [-16.2, 13.6, 1.35],
      ];
      const trees = createInstancedLowPolyTrees(treeSpecs);
      this.scene.add(trees);
      this._registerPopIn(trees);
    });

    // 4. 花槽灌木、長椅、銀灰球頂路燈、灰柱＋黃U形護欄、候車亭圍欄、回收箱、單車架、小同學與飄浮白雲
    this._phase2Queue.push(() => {
      const planters = createPlanterShrubs([
        { x: -11.4, z: 9.8, w: 3.4, d: 1.3 },
        { x: 18.8, z: 10.6, w: 3.2, d: 1.35 },
        { x: -16.2, z: -2.4, w: 2.6, d: 1.3 },
      ]);
      this.scene.add(planters);
      this._registerPopIn(planters);

      const props = createInstancedCampusProps({
        benches: [
          [-7.8, 10.6, 0], [3.6, 10.8, 0], [15.4, 11.4, -Math.PI / 2],
        ],
        lamps: [
          [-14.2, 13.4, Math.PI], [-5.2, 13.4, Math.PI], [3.4, 13.4, Math.PI],
          [16.2, 13.4, Math.PI], [21.2, 11.4, -Math.PI / 2],
        ],
        // 正門車路邊交替式「深灰圓石護柱＋亮黃U形鋼架」（精準還原 校舍外圍_google map.png）
        bollards: [
          [4.8, 13.55], [6.4, 13.55], [8.0, 13.55], [9.6, 13.55],
          [11.2, 13.55], [12.8, 13.55], [14.4, 13.55], [16.0, 13.55],
        ],
      });
      this.scene.add(props);
      this._registerPopIn(props);
    });

    this._phase2Queue.push(() => {
      const life = createCampusLifeProps();
      this.scene.add(life);
      this._registerPopIn(life);

      const perimeter = createFrontPerimeterAndShelter();
      this.scene.add(perimeter);
      this._registerPopIn(perimeter);

      this.clouds = createLowPolyClouds([
        { x: -34, y: 29.0, z: -24, scale: 1.35, speed: 0.42 },
        { x: 6, y: 31.5, z: -31, scale: 1.75, speed: 0.30 },
        { x: 36, y: 27.5, z: -18, scale: 1.2, speed: 0.48 },
        { x: -16, y: 33.5, z: 17, scale: 1.1, speed: 0.36 },
        { x: 25, y: 30.5, z: 22, scale: 1.3, speed: 0.33 },
      ]);
      this.clouds.forEach((c) => this.scene.add(c));
    });

    // 5. Phase 2 結束：更新一次靜態陰影並啟動閒置樓層內裝預建
    this._phase2Queue.push(() => {
      this._phase2Done = true;
      this.requestShadowUpdate();
      this.onPhase2Ready();
    });

    this._phase2Total = this._phase2Queue.length;
  }

  _buildFloorFacadeDetails(floorId) {
    const info = this.floorGroups.get(floorId);
    if (!info || info.detailBuilt) return;
    info.detailBuilt = true;

    const { group, floorH, floorCfg } = info;
    const isGround = floorId === 'GF';
    const isHallFloor = floorId === '1F';
    const b = new PartBuilder();

    const bayStart = -15.0;
    const bayW = 2.66;

    // 樓梯塔 ST 2 西向深灰百葉窗 + ST 1 東向樓梯與洗手間高窗
    b.addBox(0.14, floorH * 0.45, 1.65, { pos: [-15.02, floorH * 0.54, -0.45], color: 0x5c7c91, bucket: 'glass' });
    b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 + floorH * 0.24, -0.45], color: 0xffffff });
    b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 - floorH * 0.24, -0.45], color: 0xffffff });
    [-0.18, 0.04, 0.24].forEach((oy) => {
      b.addBox(0.16, 0.045, 1.6, { pos: [-15.04, floorH * 0.54 + oy, -0.45], color: 0x3b4852, bucket: 'metal' });
    });
    b.addBox(0.14, floorH * 0.38, 1.75, { pos: [18.58, floorH * 0.58, -0.25], color: 0x6ba7c9, bucket: 'glass' });
    b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -3.5], color: 0x6ba7c9, bucket: 'glass' });
    b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -6.2], color: 0x6ba7c9, bucket: 'glass' });

    // 外牆直立排水渠管（含固定箍環與彎頭）
    addExteriorDrainpipe(b, { x: -14.72, y0: 0, y1: floorH, z: 6.18, dirZ: 1 });
    addExteriorDrainpipe(b, { x: 6.52, y0: 0, y1: floorH, z: 6.18, dirZ: 1 });

    // 南向 8 跨精細窗戶群
    if (isGround) {
      [0, 1].forEach((idx) => {
        const cx = bayStart + (idx + 0.5) * bayW;
        b.addBox(bayW - 0.34, floorH - 0.55, 0.08, { pos: [cx, (floorH - 0.3) / 2, 6.02], color: 0x6ba7c9, bucket: 'glass' });
        b.addBox(bayW - 0.28, 0.08, 0.16, { pos: [cx, floorH - 0.36, 6.04], color: 0xdbe5eb, bucket: 'metal' });
        b.addBox(0.055, floorH - 0.55, 0.12, { pos: [cx, (floorH - 0.3) / 2, 6.04], color: 0xdbe5eb, bucket: 'metal' });
      });
      b.addBox(0.3, 0.52, 6.5, { pos: [-12.36, floorH * 0.68, -4.2], color: 0x5c7c91, bucket: 'glass' });
    } else if (isHallFloor) {
      for (let i = 0; i < 8; i++) {
        const cx = bayStart + (i + 0.5) * bayW;
        if (i === 0) {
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
      for (let k = 0; k < 5; k++) {
        b.addBox(2.4, 0.62, 0.08, { pos: [-9.8 + k * 3.1, floorH * 0.72, -8.08], color: 0x5f99bc, bucket: 'glass' });
      }
    } else {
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

    // 後翼北向 4 跨窗戶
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

    // 東翼新翼窗戶與連廊矮牆欄杆（第 1–6 層 07 室對開面向街邊緣補齊矮牆及欄杆，對應附圖 1 紅筆標示！）
    if (!isGround) {
      addCorridorRailing(b, { xStart: 9.0, xEnd: 12.44, y: 0.12, z: 4.25, accentColor: 0xd0ead9 });
      addCorridorRailingZ(b, { x: 12.44, zStart: 4.25, zEnd: 7.08, y: 0.12, accentColor: 0xd0ead9 });
      addCorridorRailing(b, { xStart: 12.44, xEnd: 14.34, y: 0.12, z: 7.08, accentColor: 0xd0ead9 });
      addDetailedWindowBay(b, { x: 15.38, y: 0.12, z: 7.2, w: 1.82, floorH: floorH - 0.12, facing: 1, hasAC: isHallFloor });
      addDetailedWindowBay(b, { x: 17.48, y: 0.12, z: 7.2, w: 1.82, floorH: floorH - 0.12, facing: 1, hasAC: isHallFloor });
    }
    if (!isGround && !isHallFloor) {
      addCorridorRailing(b, {
        xStart: -12.38,
        xEnd: 4.98,
        y: 0.12,
        z: -1.96,
        accentColor: floorCfg?.accentColor
          ? new THREE.Color(floorCfg.accentColor).lerp(new THREE.Color(0xffffff), 0.62)
          : 0xcfe8d8,
      });
    }

    const detailGroup = b.build({ name: `FacadeDetails_${floorId}` });
    group.add(detailGroup);
    this._registerPopIn(detailGroup);
  }

  /**
   * 樓層室內高細節家具懶加載（首次點擊該樓層或背景閒置時建構並快取）
   */
  ensureFloorInterior(floorId) {
    const info = this.floorGroups.get(floorId);
    if (!info || info.interiorBuilt) return;
    info.interiorBuilt = true;

    info.roomMeta.forEach(({ room, roomGroup }) => {
      const furniture = createRoomInteriorFurniture(room);
      roomGroup.add(furniture);
      this._registerPopIn(furniture);
    });
  }

  _registerPopIn(obj) {
    obj.scale.set(0.01, 0.01, 0.01);
    this._popInTargets.push({ obj, t: 0 });
  }

  _buildWestFacadeSign(mainRoofY) {
    const signGroup = new THREE.Group();
    signGroup.name = 'SchoolFacadeSign';

    const signPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 7.6),
      new THREE.MeshStandardMaterial({ map: assetsPool.getWestSignTexture(), transparent: true, roughness: 0.4 })
    );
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
     2. 【互動亮點】可操控 3D 男學生漫遊、真實物理防穿牆與全樓層樓梯上落系統
     ========================================================================== */
  _setupBoyStudentAvatar() {
    this.student = createBoyStudentCharacter({ scale: 1.05 });
    // 預設站立於正門廣場迎賓位置
    this.student.group.position.set(11.4, 0.14, 8.8);
    this.student.group.rotation.y = 0.25;
    this.scene.add(this.student.group);
  }

  setWalkMode(enabled) {
    this.walkMode = Boolean(enabled);
    this.walkTarget = null;
    this.isClimbingStairs = false;
    if (this.student) {
      this.student.guideRing.visible = this.walkMode;
    }

    if (this.walkMode) {
      // 若目前在全景鳥瞰，自動切到 G/F 讓學生從正門廣場出發漫遊
      const targetFloor = this.activeFloorId === 'ALL' ? 'GF' : this.activeFloorId;
      this.studentFloorId = targetFloor;
      this.setFloor(targetFloor, { animateCamera: false });
      this.teleportStudentToFloor(targetFloor, { snapCamera: true });
    } else {
      this.studentRoomId = null;
      this.studentStairZone = null;
      this._lastStairKey = null;
      this.onStudentRoomChange(null);
      this.onStudentStairChange(null);
      this.controls.minDistance = 8;
      this.controls.maxDistance = 78;
    }
  }

  setJoystickInput(dx, dy) {
    this.joystickInput.x = dx;
    this.joystickInput.y = dy;
    if (Math.hypot(dx, dy) > 0.08) {
      this.walkTarget = null;
    }
  }

  _getFloorWalkY(floorId) {
    if (floorId === 'ROOF') {
      return this.mainRoofY + 0.37;
    }
    const info = this.floorGroups.get(floorId);
    if (!info) return 0.16;
    return info.baseY + (floorId === 'GF' ? 0.16 : 0.24);
  }

  _getStairZones(floorId) {
    if (floorId === 'ROOF') {
      return [
        {
          id: 'ST2',
          label: '西翼天台樓梯口 (ST 2)',
          minX: -12.35,
          maxX: -10.2,
          minZ: -1.8,
          maxZ: 1.4,
          spawnX: -11.35,
          spawnZ: -0.25,
          faceYaw: Math.PI / 2,
        },
        {
          id: 'ST1',
          label: '東翼天台樓梯口 (ST 1)',
          minX: 12.6,
          maxX: 14.45,
          minZ: -1.75,
          maxZ: 1.55,
          spawnX: 13.5,
          spawnZ: -0.15,
          faceYaw: -Math.PI / 2,
        },
      ];
    }
    return [
      {
        id: 'ST2',
        label: '西翼樓梯 (ST 2)',
        minX: -14.85,
        maxX: -12.22,
        minZ: -1.95,
        maxZ: 1.05,
        spawnX: -12.75,
        spawnZ: -0.25,
        faceYaw: Math.PI / 2,
      },
      {
        id: 'ST1',
        label: '東翼樓梯 (ST 1)',
        minX: 14.62,
        maxX: 18.25,
        minZ: -1.82,
        maxZ: 1.32,
        spawnX: 15.25,
        spawnZ: -0.15,
        faceYaw: -Math.PI / 2,
      },
    ];
  }

  setSprintMode(enabled) {
    this.sprintToggle = Boolean(enabled);
  }

  playStudentEmote(type) {
    if (!this.student || !this.walkMode) return;
    this.student.playEmote(type);
  }

  toggleWalkCameraMode() {
    this.walkCameraMode = this.walkCameraMode === 'overview' ? 'close' : 'overview';
    if (this.walkMode && this.student) {
      const p = this.student.group.position;
      if (this.walkCameraMode === 'close') {
        this.controls.minDistance = 2.6;
        this.controls.maxDistance = 14;
        const yaw = this.student.group.rotation.y;
        const camPos = [p.x - Math.sin(yaw) * 4.4, p.y + 2.8, p.z - Math.cos(yaw) * 4.4];
        this.flyTo(camPos, [p.x, p.y + 1.15, p.z], 0.65);
      } else {
        this.controls.minDistance = 6;
        this.controls.maxDistance = 36;
        this.flyTo([p.x + 6.5, p.y + 9.5, p.z + 11.5], [p.x, p.y + 1.0, p.z], 0.65);
      }
    }
    return this.walkCameraMode;
  }

  teleportStudentToFloor(floorId, { snapCamera = true, stairSide = null } = {}) {
    if (!this.student || floorId === 'ALL') return;
    if (floorId !== 'ROOF' && !this.floorGroups.has(floorId)) return;

    this.studentFloorId = floorId;
    if (floorId !== 'ROOF') {
      this.ensureFloorInterior(floorId);
    } else if (!this.roofGroup) {
      this.roofGroup = createDetailedRooftop(this.mainRoofY);
      this.proceduralCampusGroup.add(this.roofGroup);
    }
    this.walkTarget = null;

    const spawnY = this._getFloorWalkY(floorId);
    let spawnPos;
    let faceYaw = 0;

    if (stairSide) {
      const zone = this._getStairZones(floorId).find((z) => z.id === stairSide);
      if (zone) {
        spawnPos = { x: zone.spawnX, z: zone.spawnZ };
        faceYaw = zone.faceYaw;
      }
    }
    if (!spawnPos) {
      if (floorId === 'GF') {
        spawnPos = { x: 10.6, z: 8.6 };
        faceYaw = Math.PI;
      } else if (floorId === 'ROOF') {
        spawnPos = { x: -11.35, z: -0.25 };
        faceYaw = Math.PI / 2;
      } else {
        spawnPos = { x: 2.0, z: 0.15 };
        faceYaw = 0;
      }
    }

    this.student.group.position.set(spawnPos.x, spawnY, spawnPos.z);
    this.student.group.rotation.y = faceYaw;

    if (snapCamera) {
      if (this.walkCameraMode === 'close') {
        this.controls.minDistance = 2.6;
        this.controls.maxDistance = 14;
        const camPos = [
          spawnPos.x - Math.sin(faceYaw) * 4.4,
          spawnY + 2.8,
          spawnPos.z - Math.cos(faceYaw) * 4.4,
        ];
        this.flyTo(camPos, [spawnPos.x, spawnY + 1.15, spawnPos.z], 0.75);
      } else {
        this.controls.minDistance = 6;
        this.controls.maxDistance = 36;
        const camPos = [spawnPos.x + 6.5, spawnY + 9.5, spawnPos.z + 11.5];
        const tgtPos = [spawnPos.x, spawnY + 1.0, spawnPos.z];
        this.flyTo(camPos, tgtPos, 0.85);
      }
    }

    this._checkStudentRoomProximity();
    this._checkStudentStairZone(true);
    this.onStudentMove({ x: spawnPos.x, z: spawnPos.z, yaw: faceYaw, floorId });
  }

  /**
   * 玩家透過左右兩側樓梯上／落一層（嚴格限制：天台不可再上，地下不可再落！）
   */
  climbStairs(delta) {
    if (!this.walkMode || !this.student || this.isClimbingStairs) return false;
    const step = delta > 0 ? 1 : -1;
    const curIdx = WALK_FLOOR_ORDER.indexOf(this.studentFloorId);
    const nextIdx = curIdx + step;

    if (nextIdx < 0) {
      this.onToast('已經在地下（G/F），不可再落一層！');
      return false;
    }
    if (nextIdx >= WALK_FLOOR_ORDER.length) {
      this.onToast('已經到達天台（ROOF）最高層，不可再上一層！');
      return false;
    }

    const nextFloorId = WALK_FLOOR_ORDER[nextIdx];
    const side = this.studentStairZone || (this.student.group.position.x < 0 ? 'ST2' : 'ST1');
    const targetZone = this._getStairZones(nextFloorId).find((z) => z.id === side) || this._getStairZones(nextFloorId)[0];

    if (nextFloorId === 'ROOF' && !this.roofGroup) {
      this.roofGroup = createDetailedRooftop(this.mainRoofY);
      this.proceduralCampusGroup.add(this.roofGroup);
    }

    this.isClimbingStairs = true;
    this.walkTarget = null;
    const startPos = this.student.group.position.clone();
    const endY = this._getFloorWalkY(nextFloorId);
    const endX = targetZone.spawnX;
    const endZ = targetZone.spawnZ;

    // 同步切換目標樓層（不觸發 teleport，交由階梯攀爬動畫銜接）
    this.studentFloorId = nextFloorId;
    this.setFloor(nextFloorId, { animateCamera: false, skipWalkTeleport: true });

    const startCam = this.camera.position.clone();
    const startTgt = this.controls.target.clone();
    const camOffset = startCam.clone().sub(startTgt);
    const endTgt = new THREE.Vector3(endX, endY + 1.0, endZ);
    const endCam = endTgt.clone().add(camOffset);

    // 朝向旋轉後的樓梯深處（ST 2 向西攀爬，ST 1 向東攀爬）
    this.student.group.rotation.y = side === 'ST2' ? -Math.PI / 2 : Math.PI / 2;

    this._runTween({
      tag: 'student_climb',
      duration: 0.58,
      ease: easeInOutCubic,
      onUpdate: (t) => {
        const stairBackX = Math.sin(t * Math.PI) * (side === 'ST2' ? -0.95 : 0.95);
        this.student.group.position.set(
          startPos.x + (endX - startPos.x) * t + stairBackX,
          startPos.y + (endY - startPos.y) * t,
          startPos.z + (endZ - startPos.z) * t
        );
        this.studentWalkPhase += 0.34;
        this.student.setWalkPhase(this.studentWalkPhase, 0.95, { isSprinting: false, dt: 0.016 });
        this.camera.position.lerpVectors(startCam, endCam, t);
        this.controls.target.lerpVectors(startTgt, endTgt, t);
        this.controls.update();
      },
      onComplete: () => {
        this.student.group.position.set(endX, endY, endZ);
        this.student.group.rotation.y = targetZone.faceYaw;
        this.isClimbingStairs = false;
        this.onStudentFloorChange(nextFloorId);
        this._checkStudentRoomProximity();
        this._checkStudentStairZone(true);
        this.onStudentMove({ x: endX, z: endZ, yaw: targetZone.faceYaw, floorId: nextFloorId });
        const dirText = step > 0 ? '登上' : '步落';
        this.onToast(`🪜 已沿${side === 'ST2' ? '西翼樓梯' : '東翼樓梯'}${dirText} ${WALK_FLOOR_LABELS[nextFloorId]}`);
      },
    });

    return true;
  }

  /* ==========================================================================
     2B. 真實物理 2D 防穿牆與樓板邊界碰撞引擎（Circle vs AABB + 平滑貼牆滑行）
     ========================================================================== */
  _getFloorColliders(floorId) {
    if (this._floorColliderCache.has(floorId)) {
      return this._floorColliderCache.get(floorId);
    }

    const walkable = [];
    const obstacles = [];
    const circles = [];

    if (floorId === 'GF') {
      // 地下全校園開放廣場、籃球場與室內地坪
      walkable.push({ minX: -27.6, maxX: 21.8, minZ: -7.75, maxZ: 15.55 });

      // 標誌性圓形灰石大樹花槽（平滑弧形防穿透！）
      circles.push({ x: -1.6, z: 9.4, r: 2.82 });

      // Store 實體建築核心與洗手間核心
      obstacles.push({ minX: 6.24, maxX: 8.98, minZ: 1.54, maxZ: 6.26 });
      obstacles.push({ minX: 14.68, maxX: 18.62, minZ: -8.1, maxZ: -2.02 });
      // 分隔有蓋操場與正門大堂的實體結構牆（留出 z > -1.96 加闊走廊通道！）
      obstacles.push({ minX: 4.82, maxX: 5.18, minZ: -8.1, maxZ: -1.96 });
      // 校舍北外牆與西外牆
      obstacles.push({ minX: -12.5, maxX: 5.1, minZ: -8.25, maxZ: -7.85 });
      obstacles.push({ minX: -12.52, maxX: -12.16, minZ: -8.1, maxZ: -2.15 });
      obstacles.push({ minX: -15.16, maxX: -14.76, minZ: 1.4, maxZ: 6.3 });
      // 前庭深墨綠圍欄（留出東側寬敞校門車道 x >= 8.85 進出！）
      obstacles.push({ minX: -14.65, maxX: 6.28, minZ: 11.96, maxZ: 12.26 });
      obstacles.push({ minX: 6.2, maxX: 7.2, minZ: 11.45, maxZ: 12.15 });
      obstacles.push({ minX: 7.1, maxX: 8.0, minZ: 10.95, maxZ: 11.55 });
      obstacles.push({ minX: 7.9, maxX: 8.82, minZ: 10.48, maxZ: 11.05 });
      // 綠色候車亭玻璃背板與東側白色機房牆
      obstacles.push({ minX: -10.9, maxX: -5.5, minZ: 14.08, maxZ: 14.42 });
      obstacles.push({ minX: 18.8, maxX: 22.35, minZ: 7.05, maxZ: 7.48 });
      // 轉向後左右樓梯三面外牆（ST 2 朝東敞開、ST 1 朝西敞開，完全齊平於加闊走廊線內！）
      obstacles.push({ minX: -15.05, maxX: -12.35, minZ: -2.08, maxZ: -1.88 });
      obstacles.push({ minX: -15.05, maxX: -12.48, minZ: 0.96, maxZ: 1.16 });
      obstacles.push({ minX: -15.08, maxX: -14.8, minZ: -2.05, maxZ: 1.15 });
      obstacles.push({ minX: 14.72, maxX: 18.45, minZ: -1.98, maxZ: -1.78 });
      obstacles.push({ minX: 14.88, maxX: 18.45, minZ: 1.24, maxZ: 1.44 });
      obstacles.push({ minX: 18.22, maxX: 18.55, minZ: -1.95, maxZ: 1.42 });
    } else if (floorId === 'ROOF') {
      // 天台可步行平臺（主樓天台、加闊連廊、後翼天台）
      walkable.push({ minX: -14.7, maxX: 8.72, minZ: 1.5, maxZ: 5.95 });
      walkable.push({ minX: -12.25, maxX: 14.35, minZ: -1.85, maxZ: 1.72 });
      walkable.push({ minX: 5.1, maxX: 14.35, minZ: -7.8, maxZ: 0.05 });

      // ST 2 樓梯屋仔與東翼高層建築
      obstacles.push({ minX: -15.0, maxX: -12.35, minZ: -2.06, maxZ: 1.14 });
      obstacles.push({ minX: 14.25, maxX: 18.7, minZ: -4.5, maxZ: 7.4 });
      // 4 組太陽能光電板陣列
      [-10.4, -5.6, -0.8, 4.0].forEach((sx) => {
        obstacles.push({ minX: sx - 1.58, maxX: sx + 1.58, minZ: 2.82, maxZ: 4.78 });
      });
      // 後翼 4 組分體冷氣機
      obstacles.push({ minX: 6.72, maxX: 11.58, minZ: -3.54, maxZ: -2.86 });
    } else {
      // 1/F–6/F：嚴格限制於真實建築樓板與加闊主走廊範圍內，絕不會懸空走出大廈外！
      walkable.push({ minX: -14.75, maxX: 8.8, minZ: 1.5, maxZ: 5.95 }); // 南主翼
      walkable.push({ minX: -14.78, maxX: 18.25, minZ: -1.86, maxZ: 1.66 }); // 加闊貫通主走廊（對齊北緣 z = -1.96 欄杆！）
      walkable.push({ minX: 5.1, maxX: 14.6, minZ: -7.85, maxZ: 0.08 }); // 北後翼
      walkable.push({ minX: 8.85, maxX: 14.42, minZ: 1.48, maxZ: 4.2 }); // 東連廊平台
      walkable.push({ minX: 12.48, maxX: 18.38, minZ: 1.5, maxZ: 7.05 }); // 東新翼＋走道
      walkable.push({ minX: -14.78, maxX: -12.22, minZ: -1.92, maxZ: 1.05 }); // 西樓梯 ST2
      walkable.push({ minX: 14.65, maxX: 18.22, minZ: -1.8, maxZ: 1.32 }); // 東樓梯 ST1

      if (floorId === '1F') {
        // 1/F 專屬大禮堂樓板（2/F 以上此區為挑空平台，嚴禁走出 z = -1.96 走廊欄杆！）
        walkable.push({ minX: -12.15, maxX: 4.92, minZ: -7.85, maxZ: 0.12 });
      }

      // 實體承重核心：Store 房、東洗手間、北後翼西牆（至 z = -1.96）與 07 室對開面向街矮牆欄杆！
      obstacles.push({ minX: 6.24, maxX: 8.98, minZ: 1.58, maxZ: 6.24 });
      obstacles.push({ minX: 14.68, maxX: 18.62, minZ: -8.1, maxZ: -2.02 });
      obstacles.push({ minX: 4.86, maxX: 5.14, minZ: -8.1, maxZ: -1.96 });
      obstacles.push({ minX: 12.34, maxX: 12.54, minZ: 4.2, maxZ: 7.15 }); // 07 室對開西向街邊矮牆欄杆
      obstacles.push({ minX: 12.4, maxX: 14.4, minZ: 6.98, maxZ: 7.18 }); // 07 室對開南向街邊矮牆欄杆

      // 轉向後左右樓梯間三面外牆（ST 2 朝東敞開、ST 1 朝西敞開！）
      obstacles.push({ minX: -15.05, maxX: -12.35, minZ: -2.08, maxZ: -1.88 });
      obstacles.push({ minX: -15.05, maxX: -12.48, minZ: 0.96, maxZ: 1.16 });
      obstacles.push({ minX: -15.08, maxX: -14.8, minZ: -2.05, maxZ: 1.15 });
      obstacles.push({ minX: 14.72, maxX: 18.45, minZ: -1.98, maxZ: -1.78 });
      obstacles.push({ minX: 14.88, maxX: 18.45, minZ: 1.24, maxZ: 1.44 });
      obstacles.push({ minX: 18.22, maxX: 18.55, minZ: -1.95, maxZ: 1.42 });
    }

    // 為該層所有封閉用室自動生成「實體隔間牆＋寬敞門口通道」物理碰撞盒！
    const wallT = 0.14;
    const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
    for (const room of floorRooms) {
      if (room.id === 'gf-covered-playground' || room.id === 'gf-main-entrance') continue;
      const { x, z, w, d } = room.bounds;
      const isEastAnnex = x > 14.0 && z > 1.8;

      if (isEastAnnex) {
        // 東新翼用室：北牆封閉，西牆留出寬敞 2.1 單位門口
        obstacles.push({
          minX: x - w / 2,
          maxX: x + w / 2,
          minZ: z - d / 2 - wallT / 2,
          maxZ: z - d / 2 + wallT / 2,
        });
        const doorGap = 2.1;
        const pierD = Math.max(0.35, (d - 0.24 - doorGap) / 2);
        const wx = x - w / 2 + 0.08;
        obstacles.push({
          minX: wx - wallT / 2,
          maxX: wx + wallT / 2,
          minZ: z - d / 2,
          maxZ: z - d / 2 + pierD,
        });
        obstacles.push({
          minX: wx - wallT / 2,
          maxX: wx + wallT / 2,
          minZ: z + d / 2 - pierD,
          maxZ: z + d / 2,
        });
      } else {
        // 左右實心隔間牆（嚴禁橫向穿牆進出隔壁課室！）
        const lx = x - w / 2 + 0.08;
        const rx = x + w / 2 - 0.08;
        obstacles.push({
          minX: lx - wallT / 2,
          maxX: lx + wallT / 2,
          minZ: z - d / 2 + 0.06,
          maxZ: z + d / 2 - 0.06,
        });
        obstacles.push({
          minX: rx - wallT / 2,
          maxX: rx + wallT / 2,
          minZ: z - d / 2 + 0.06,
          maxZ: z + d / 2 - 0.06,
        });

        // 朝走廊一側之門柱短牆（中間保留 2.0 單位寬門洞供自然進出）
        const doorZ = z > 1.0 ? z - d / 2 + 0.08 : z + d / 2 - 0.08;
        const doorGap = room.id === '1f-hall' ? 3.2 : 2.0;
        const pierW = (w - 0.22 - doorGap) / 2;
        if (pierW > 0.32) {
          obstacles.push({
            minX: x - w / 2 + 0.06,
            maxX: x - doorGap / 2,
            minZ: doorZ - wallT / 2,
            maxZ: doorZ + wallT / 2,
          });
          obstacles.push({
            minX: x + doorGap / 2,
            maxX: x + w / 2 - 0.06,
            minZ: doorZ - wallT / 2,
            maxZ: doorZ + wallT / 2,
          });
        }
      }
    }

    const result = { walkable, obstacles, circles };
    this._floorColliderCache.set(floorId, result);
    return result;
  }

  _isInsideWalkable(x, z, walkable) {
    for (const r of walkable) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        return true;
      }
    }
    return false;
  }

  _resolveCircleObstacles(x, z, radius, obstacles, circles) {
    let rx = x;
    let rz = z;
    // 1. Circle vs AABB（最短分離軸推離，確保貼牆流暢滑行）
    for (const box of obstacles) {
      const closestX = Math.max(box.minX, Math.min(rx, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(rz, box.maxZ));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        if (distSq > 0.000001) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          rx += (dx / dist) * overlap;
          rz += (dz / dist) * overlap;
        } else {
          // 圓心若極端陷入盒內，推向最近邊界
          const penLeft = Math.abs(rx - box.minX);
          const penRight = Math.abs(box.maxX - rx);
          const penTop = Math.abs(rz - box.minZ);
          const penBot = Math.abs(box.maxZ - rz);
          const minPen = Math.min(penLeft, penRight, penTop, penBot);
          if (minPen === penLeft) rx = box.minX - radius;
          else if (minPen === penRight) rx = box.maxX + radius;
          else if (minPen === penTop) rz = box.minZ - radius;
          else rz = box.maxZ + radius;
        }
      }
    }
    // 2. Circle vs Circle（圓形大樹花槽平滑繞行）
    for (const c of circles) {
      const dx = rx - c.x;
      const dz = rz - c.z;
      const minD = c.r + radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minD * minD && distSq > 0.000001) {
        const dist = Math.sqrt(distSq);
        rx = c.x + (dx / dist) * minD;
        rz = c.z + (dz / dist) * minD;
      }
    }
    return { x: rx, z: rz };
  }

  _resolveStudentMovement(prevX, prevZ, deltaX, deltaZ) {
    const { walkable, obstacles, circles } = this._getFloorColliders(this.studentFloorId);
    const radius = 0.32;
    const totalDist = Math.hypot(deltaX, deltaZ);
    const steps = Math.max(1, Math.ceil(totalDist / 0.16)); // 子步進防高速穿薄牆
    const sx = deltaX / steps;
    const sz = deltaZ / steps;

    let curX = prevX;
    let curZ = prevZ;

    for (let i = 0; i < steps; i++) {
      // 分軸解算：先 X 後 Z，遇到斜牆自然貼牆滑行不卡頓！
      const tryX = this._resolveCircleObstacles(curX + sx, curZ, radius, obstacles, circles);
      if (this._isInsideWalkable(tryX.x, tryX.z, walkable)) {
        curX = tryX.x;
        curZ = tryX.z;
      }

      const tryZ = this._resolveCircleObstacles(curX, curZ + sz, radius, obstacles, circles);
      if (this._isInsideWalkable(tryZ.x, tryZ.z, walkable)) {
        curX = tryZ.x;
        curZ = tryZ.z;
      }
    }

    return { x: curX, z: curZ };
  }

  _updateBoyStudent(dt, elapsed) {
    if (!this.student) return;
    if (this.isClimbingStairs) return;

    if (!this.walkMode) {
      // 非漫遊模式時，男學生在廣場親切待機微動
      this.student.setWalkPhase(elapsed * 2.4, 0, { isSprinting: false, dt });
      return;
    }

    // 合併鍵盤與 iPad 虛擬搖桿輸入
    let inX = this.joystickInput.x;
    let inY = this.joystickInput.y;
    if (this.studentKeys.left) inX -= 1;
    if (this.studentKeys.right) inX += 1;
    if (this.studentKeys.up) inY -= 1;
    if (this.studentKeys.down) inY += 1;

    this.isSprinting = this.sprintToggle || this.studentKeys.shift;
    const speedMult = this.isSprinting ? 1.62 : 1.0;

    const inputMag = Math.hypot(inX, inY);
    const pos = this.student.group.position;
    let speedRatio = 0;

    if (inputMag > 0.08) {
      this._walkStuckTime = 0;
      // 【效能優化】使用預分配 _upVec，渲染循環全程零堆記憶體配置！
      this.camera.getWorldDirection(this._camFwd);
      this._camFwd.y = 0;
      if (this._camFwd.lengthSq() < 0.0001) this._camFwd.set(0, 0, -1);
      this._camFwd.normalize();
      this._camRight.crossVectors(this._camFwd, this._upVec).normalize();

      const clampedMag = Math.min(1, inputMag);
      const nx = inX / inputMag;
      const ny = inY / inputMag;

      this._moveVec
        .set(0, 0, 0)
        .addScaledVector(this._camRight, nx)
        .addScaledVector(this._camFwd, -ny)
        .normalize();

      const moveSpeed = 5.8 * speedMult * clampedMag * dt;
      const prevX = pos.x;
      const prevZ = pos.z;

      const resolved = this._resolveStudentMovement(
        prevX,
        prevZ,
        this._moveVec.x * moveSpeed,
        this._moveVec.z * moveSpeed
      );
      pos.x = resolved.x;
      pos.z = resolved.z;

      const dx = pos.x - prevX;
      const dz = pos.z - prevZ;
      const actualDist = Math.hypot(dx, dz);

      const targetYaw = Math.atan2(this._moveVec.x, this._moveVec.z);
      this._lerpAngleY(this.student.group, targetYaw, Math.min(1, dt * 12));

      this.camera.position.x += dx;
      this.camera.position.z += dz;
      this.controls.target.x += dx;
      this.controls.target.z += dz;

      const actualRatio = moveSpeed > 0.0001 ? Math.min(1, actualDist / moveSpeed) : 0;
      speedRatio = clampedMag * actualRatio;
      this.studentWalkPhase += dt * (this.isSprinting ? 15.8 : 11.2) * speedRatio;
    } else if (this.walkTarget) {
      const dxT = this.walkTarget.x - pos.x;
      const dzT = this.walkTarget.z - pos.z;
      const dist = Math.hypot(dxT, dzT);
      if (dist < 0.3) {
        this.walkTarget = null;
        this._walkStuckTime = 0;
      } else {
        const step = Math.min(dist, 5.6 * speedMult * dt);
        const mx = (dxT / dist) * step;
        const mz = (dzT / dist) * step;
        const prevX = pos.x;
        const prevZ = pos.z;

        const resolved = this._resolveStudentMovement(prevX, prevZ, mx, mz);
        pos.x = resolved.x;
        pos.z = resolved.z;

        const adx = pos.x - prevX;
        const adz = pos.z - prevZ;
        const moved = Math.hypot(adx, adz);

        if (moved < step * 0.14) {
          this._walkStuckTime += dt;
          if (this._walkStuckTime > 0.22) {
            this.walkTarget = null;
            this._walkStuckTime = 0;
          }
        } else {
          this._walkStuckTime = 0;
        }

        this.camera.position.x += adx;
        this.camera.position.z += adz;
        this.controls.target.x += adx;
        this.controls.target.z += adz;
        this._lerpAngleY(this.student.group, Math.atan2(mx, mz), Math.min(1, dt * 12));
        speedRatio = step > 0.0001 ? Math.min(0.95, moved / step) : 0;
        this.studentWalkPhase += dt * (this.isSprinting ? 15.2 : 10.6) * speedRatio;
      }
    }

    this.student.setWalkPhase(
      speedRatio > 0.03 ? this.studentWalkPhase : elapsed * 2.4,
      speedRatio,
      { isSprinting: this.isSprinting, dt }
    );
    if (this.student.guideRing.visible) {
      const s = 1 + Math.sin(elapsed * 4.0) * 0.08;
      this.student.guideRing.scale.set(s, s, 1);
    }

    // 即時偵測男學生所在用室、左右樓梯上落區與小地圖座標更新（節流 ~15fps 零負擔）
    this._checkStudentRoomProximity();
    this._checkStudentStairZone(false);
    this._minimapAccum += dt;
    if (this._minimapAccum >= 0.065) {
      this._minimapAccum = 0;
      this.onStudentMove({
        x: pos.x,
        z: pos.z,
        yaw: this.student.group.rotation.y,
        floorId: this.studentFloorId,
      });
    }
  }

  _lerpAngleY(obj, target, alpha) {
    let diff = target - obj.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    obj.rotation.y += diff * alpha;
  }

  _checkStudentRoomProximity() {
    if (!this.walkMode || !this.student) return;
    if (this.studentFloorId === 'ROOF') {
      if (this.studentRoomId !== null) {
        this.studentRoomId = null;
        this.onStudentRoomChange(null);
      }
      return;
    }

    const sx = this.student.group.position.x;
    const sz = this.student.group.position.z;

    let foundRoom = null;
    for (const room of this.campusData.rooms) {
      if (room.floorId !== this.studentFloorId) continue;
      const { x, z, w, d } = room.bounds;
      if (
        sx >= x - w / 2 - 0.1 &&
        sx <= x + w / 2 + 0.1 &&
        sz >= z - d / 2 - 0.1 &&
        sz <= z + d / 2 + 0.1
      ) {
        foundRoom = room;
        break;
      }
    }

    const foundId = foundRoom ? foundRoom.id : null;
    if (foundId !== this.studentRoomId) {
      this.studentRoomId = foundId;
      this.onStudentRoomChange(foundRoom);
    }
  }

  _checkStudentStairZone(forceEmit = false) {
    if (!this.walkMode || !this.student) return;
    const sx = this.student.group.position.x;
    const sz = this.student.group.position.z;
    const zones = this._getStairZones(this.studentFloorId);

    let activeZone = null;
    for (const z of zones) {
      if (sx >= z.minX && sx <= z.maxX && sz >= z.minZ && sz <= z.maxZ) {
        activeZone = z;
        break;
      }
    }

    const zoneKey = activeZone ? `${this.studentFloorId}:${activeZone.id}` : null;
    this.studentStairZone = activeZone ? activeZone.id : null;

    if (!forceEmit && zoneKey === this._lastStairKey) return;
    this._lastStairKey = zoneKey;

    if (!activeZone) {
      this.onStudentStairChange(null);
      return;
    }

    const curIdx = WALK_FLOOR_ORDER.indexOf(this.studentFloorId);
    const upFloorId = curIdx < WALK_FLOOR_ORDER.length - 1 ? WALK_FLOOR_ORDER[curIdx + 1] : null;
    const downFloorId = curIdx > 0 ? WALK_FLOOR_ORDER[curIdx - 1] : null;

    this.onStudentStairChange({
      side: activeZone.id,
      label: activeZone.label,
      floorId: this.studentFloorId,
      floorLabel: WALK_FLOOR_LABELS[this.studentFloorId],
      canGoUp: Boolean(upFloorId),
      canGoDown: Boolean(downFloorId),
      upFloorId,
      downFloorId,
      upLabel: upFloorId ? WALK_FLOOR_LABELS[upFloorId] : '已達天台最高層',
      downLabel: downFloorId ? WALK_FLOOR_LABELS[downFloorId] : '已達地下最底層',
    });
  }

  /* ==========================================================================
     3. 浮動標籤、選取光環與原生輕量 Tween 動畫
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

  _runTween({ duration = 0.75, ease = easeOutCubic, onUpdate, onComplete, tag = null }) {
    if (tag) {
      this._tweens = this._tweens.filter((tw) => tw.tag !== tag);
    }
    const tw = { elapsed: 0, duration, ease, onUpdate, onComplete, tag };
    this._tweens.push(tw);
    return tw;
  }

  _updateTweens(dt) {
    if (!this._tweens.length) return;
    const remaining = [];
    for (const tw of this._tweens) {
      tw.elapsed += dt;
      const raw = Math.min(1, tw.elapsed / tw.duration);
      const val = tw.ease(raw);
      tw.onUpdate(val);
      if (raw >= 1) {
        if (tw.onComplete) tw.onComplete();
      } else {
        remaining.push(tw);
      }
    }
    this._tweens = remaining;
  }

  /* ==========================================================================
     4. 樓層切換與分層透視動畫（支援 G/F–6/F、天台 ROOF 與靜態陰影刷新）
     ========================================================================== */
  setFloor(floorId, { animateCamera = true, skipWalkTeleport = false } = {}) {
    this.activeFloorId = floorId;
    const floorCfg = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    const isOverview = floorId === 'ALL';
    const isRoof = floorId === 'ROOF';
    const targetLevel = isOverview || isRoof ? 99 : FLOOR_ORDER.indexOf(floorId);

    // 首次檢視目標樓層時即時建立其超高細節室內家具（Lazy Interior Building）
    if (!isOverview && !isRoof) {
      this.ensureFloorInterior(floorId);
    }

    let shadowScheduled = false;
    const scheduleShadow = () => {
      if (!shadowScheduled) {
        shadowScheduled = true;
        this.requestShadowUpdate();
      }
    };

    this.floorGroups.forEach(({ group, baseY, levelIndex }, fid) => {
      const shouldHide = !isOverview && !isRoof && levelIndex > targetLevel;
      const startY = group.position.y;
      const endY = shouldHide ? baseY + 15 : baseY;
      if (!shouldHide) group.visible = true;

      this._runTween({
        tag: `floor_${fid}`,
        duration: 0.68,
        ease: shouldHide ? easeInOutCubic : easeOutCubic,
        onUpdate: (t) => {
          group.position.y = startY + (endY - startY) * t;
        },
        onComplete: () => {
          if (shouldHide) group.visible = false;
          scheduleShadow();
        },
      });
    });

    if (this.hallFlatRoofGroup) {
      const flatBaseY = this.hallFlatRoofGroup.userData.baseY;
      const hideFlatRoof = !isOverview && !isRoof && targetLevel < 2;
      const startY = this.hallFlatRoofGroup.position.y;
      const endY = hideFlatRoof ? flatBaseY + 15 : flatBaseY;
      if (!hideFlatRoof) this.hallFlatRoofGroup.visible = true;
      this._runTween({
        tag: 'hall_flat_roof',
        duration: 0.66,
        ease: easeInOutCubic,
        onUpdate: (t) => {
          this.hallFlatRoofGroup.position.y = startY + (endY - startY) * t;
        },
        onComplete: () => {
          if (hideFlatRoof) this.hallFlatRoofGroup.visible = false;
          scheduleShadow();
        },
      });
    }

    if (this.roofGroup) {
      const roofBaseY = this.roofGroup.userData.baseY;
      const hideRoof = !isOverview && !isRoof;
      const startY = this.roofGroup.position.y;
      const endY = hideRoof ? roofBaseY + 15 : roofBaseY;
      if (!hideRoof) this.roofGroup.visible = true;
      this._runTween({
        tag: 'main_roof',
        duration: 0.65,
        ease: easeInOutCubic,
        onUpdate: (t) => {
          this.roofGroup.position.y = startY + (endY - startY) * t;
        },
        onComplete: () => {
          if (hideRoof) this.roofGroup.visible = false;
          scheduleShadow();
        },
      });
    }

    if (this.facadeSignGroup) {
      this.facadeSignGroup.visible = isOverview || isRoof;
    }

    // 【畫質升級 2】動態收緊單層陰影視錐體（單層瀏覽時陰影像素密度提升 2.25×，零額外 GPU 負載！）
    if (this.sunLight) {
      const frustumHalf = isOverview || floorId === 'GF' ? 42 : 28;
      if (this.sunLight.shadow.camera.right !== frustumHalf) {
        this.sunLight.shadow.camera.left = -frustumHalf;
        this.sunLight.shadow.camera.right = frustumHalf;
        this.sunLight.shadow.camera.top = frustumHalf;
        this.sunLight.shadow.camera.bottom = -frustumHalf;
        this.sunLight.shadow.camera.updateProjectionMatrix();
        scheduleShadow();
      }
    }

    // 若處於男學生漫遊模式並經由樓層面板切換樓層，同步讓男學生到達該層繼續探索！
    if (this.walkMode && !skipWalkTeleport && !isOverview && floorId !== this.studentFloorId) {
      this.teleportStudentToFloor(floorId, { snapCamera: animateCamera });
      return;
    }

    if (animateCamera && floorCfg?.camera) {
      this.flyTo(floorCfg.camera.position, floorCfg.camera.target, 0.92);
    }
  }

  focusRoom(roomId) {
    const entry = this.roomEntries.get(roomId);
    if (!entry) return;

    this.selectedRoomId = roomId;
    const { data, floorBaseY, floorH } = entry;
    this.ensureFloorInterior(data.floorId);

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

    this.flyTo(camPos, targetPos, 0.95);
  }

  clearRoomSelection() {
    this.selectedRoomId = null;
    if (this.selectionRing) this.selectionRing.visible = false;
    this._updateRoomHighlights();
  }

  playIntroAnimation() {
    const def = this.campusData.school.defaultCamera;
    this.flyTo(def.position, def.target, 1.35);
  }

  resetView() {
    if (this.walkMode) {
      this.setWalkMode(false);
    }
    this.clearRoomSelection();
    this.setFloor('ALL', { animateCamera: true });
  }

  flyTo(posArr, targetArr, duration = 0.9) {
    const p0 = this.camera.position.clone();
    const p1 = new THREE.Vector3(...posArr);
    const t0 = this.controls.target.clone();
    const t1 = new THREE.Vector3(...targetArr);

    this._cameraTween = this._runTween({
      tag: 'camera_fly',
      duration,
      ease: easeInOutCubic,
      onUpdate: (k) => {
        this.camera.position.lerpVectors(p0, p1, k);
        this.controls.target.lerpVectors(t0, t1, k);
        this.controls.update();
      },
    });
  }

  /* ==========================================================================
     5. 防誤觸點擊判定（< 5px）與漫遊點地移動＋鍵盤控制（WASD + Shift 加速 + E/Q 樓梯）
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

      // 若處於男學生漫遊模式，點地讓男學生走向點擊位置！
      if (this.walkMode) {
        const pt = this._raycastWalkFloor(e.clientX, e.clientY);
        if (pt) {
          this.walkTarget = { x: pt.x, z: pt.z };
          this._walkStuckTime = 0;
          return;
        }
      }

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

    // 桌面鍵盤 WASD / 方向鍵移動、Shift 加速跑、E 上一層 / Q 落一層
    const setKey = (code, pressed) => {
      if (code === 'KeyW' || code === 'ArrowUp') this.studentKeys.up = pressed;
      if (code === 'KeyS' || code === 'ArrowDown') this.studentKeys.down = pressed;
      if (code === 'KeyA' || code === 'ArrowLeft') this.studentKeys.left = pressed;
      if (code === 'KeyD' || code === 'ArrowRight') this.studentKeys.right = pressed;
      if (code === 'ShiftLeft' || code === 'ShiftRight') this.studentKeys.shift = pressed;
      if (pressed && code !== 'ShiftLeft' && code !== 'ShiftRight') this.walkTarget = null;
    };
    window.addEventListener('keydown', (e) => {
      if (!this.walkMode) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        setKey(e.code, true);
      } else if (e.code === 'KeyE' && this.studentStairZone) {
        this.climbStairs(1);
      } else if (e.code === 'KeyQ' && this.studentStairZone) {
        this.climbStairs(-1);
      }
    });
    window.addEventListener('keyup', (e) => setKey(e.code, false));

    window.addEventListener('resize', () => this._handleResize());
  }

  _raycastWalkFloor(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const y = this._getFloorWalkY(this.studentFloorId);
    this._walkPlane.constant = -y;
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this._walkPlane, hit) ? hit : null;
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

  _getTargetPixelRatio() {
    const raw = window.devicePixelRatio || 1;
    if (this.qualityTier >= 2) return Math.min(raw, 2);
    if (this.qualityTier === 1) return Math.min(raw, 1.25);
    return 1;
  }

  _applyQualityTier(tier) {
    const clamped = Math.max(0, Math.min(2, tier));
    if (clamped === this.qualityTier) return;
    this.qualityTier = clamped;
    if (!this.renderer) return;

    this.renderer.setPixelRatio(this._getTargetPixelRatio());
    const enableShadows = this.qualityTier >= 1;
    if (this.sunLight) this.sunLight.castShadow = enableShadows;
    this.renderer.shadowMap.enabled = enableShadows;
    if (enableShadows) this.requestShadowUpdate();
  }

  /**
   * 動態 FPS 偵測與三段自適應畫質降級（Dynamic DPR Scaling）
   * 確保舊款 iPad／行動裝置在低於 35 FPS 時平滑下調解析度，維持流暢互動體驗。
   */
  _updateAdaptiveQuality(rawDt) {
    if (rawDt <= 0 || rawDt > 0.5) return;
    if (this._qualityCooldown > 0) {
      this._qualityCooldown -= rawDt;
      return;
    }

    this._fpsAccum += rawDt;
    this._fpsFrames += 1;
    if (this._fpsFrames < 30) return;

    const avgFps = this._fpsFrames / this._fpsAccum;
    this.currentFps = Math.round(avgFps);
    this._fpsAccum = 0;
    this._fpsFrames = 0;

    if (avgFps < 35 && this.qualityTier === 2) {
      this._highFpsStreak = 0;
      this._applyQualityTier(1);
      this._qualityCooldown = 3.5;
    } else if (avgFps < 26 && this.qualityTier === 1) {
      this._highFpsStreak = 0;
      this._applyQualityTier(0);
      this._qualityCooldown = 4.5;
    } else if (avgFps > 52 && this.qualityTier < 2) {
      this._highFpsStreak += 1;
      if (this._highFpsStreak >= 4) {
        this._highFpsStreak = 0;
        this._applyQualityTier(this.qualityTier + 1);
        this._qualityCooldown = 5.0;
      }
    } else {
      this._highFpsStreak = 0;
    }
  }

  _handleResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this._viewW = w;
    this._viewH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this._getTargetPixelRatio());
  }

  /* ==========================================================================
     6. 渲染循環（含 Phase 2 < 8ms 分幀執行、動態畫質自適應與閒置樓層內裝懶加載）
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
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      this._startLoop();
    }
  }

  _processBackgroundQueue() {
    const start = performance.now();
    // Phase 2 高細節外觀與環境分批執行（嚴格控制在每幀 < 8ms！）
    while (this._phase2Queue.length > 0 && performance.now() - start < 7.5) {
      const task = this._phase2Queue.shift();
      task();
    }
    // Phase 2 完成後，利用完全閒置時間逐層預建室內高細節家具（每次 1 層）
    if (this._phase2Done && this._lazyInteriorOrder.length > 0 && performance.now() - start < 4) {
      const nextFloor = this._lazyInteriorOrder.shift();
      this.ensureFloorInterior(nextFloor);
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
      const rawDt = this.clock.getDelta();
      const dt = Math.min(rawDt, 0.05);
      const elapsed = this.clock.elapsedTime;

      this._processBackgroundQueue();
      this._updateTweens(dt);
      this._updatePopIns(dt);
      this._updateBoyStudent(dt, elapsed);
      this.controls.update();
      this._animateAtmosphere(dt, elapsed);
      this.renderer.render(this.scene, this.camera);
      this._updateFloatingPins();
      if (this._phase2Done) {
        this._updateAdaptiveQuality(rawDt);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _updatePopIns(dt) {
    if (!this._popInTargets.length) return;
    const next = [];
    for (const item of this._popInTargets) {
      item.t = Math.min(1, item.t + dt * 4.2);
      const s = 0.01 + 0.99 * easeOutCubic(item.t);
      item.obj.scale.set(s, s, s);
      if (item.t < 1) next.push(item);
    }
    this._popInTargets = next;
  }

  _animateAtmosphere(dt, elapsed) {
    for (const cloud of this.clouds) {
      cloud.position.x += cloud.userData.speed * dt;
      cloud.position.y = cloud.userData.baseY + Math.sin(elapsed * 0.45 + cloud.position.z) * 0.35;
      if (cloud.position.x > 54) cloud.position.x = -54;
    }

    if (this.selectionRing && this.selectionRing.visible) {
      const s = 1 + Math.sin(elapsed * 3.5) * 0.14;
      this.selectionRing.scale.set(s, s, 1);
    }

    // 【流暢度升級】自動剔除已隱藏樓層的浮動寶石運算，減少無謂矩陣更新
    this.roomEntries.forEach(({ roomGroup, data }) => {
      const gem = roomGroup.userData.gameGem;
      if (!gem) return;
      const f = this.floorGroups.get(data.floorId);
      if (f && !f.group.visible) return;
      gem.rotation.y = elapsed * 1.6;
      gem.position.y = (roomGroup.userData.gemBaseY || 1.7) + Math.sin(elapsed * 2.6) * 0.12;
    });
  }

  _updateFloatingPins() {
    // 【流暢度升級】讀取快取視口尺寸，杜絕每幀強制瀏覽器 Layout Reflow！
    const width = this._viewW;
    const height = this._viewH;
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

  /* ==========================================================================
     7. 【預留升級接口】一鍵載入 Blender 烘焙光影 `.glb` 校舍模型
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
          this.requestShadowUpdate();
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
