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
  }) {
    this.container = container;
    this.pinLayer = pinLayer;
    this.campusData = campusData;
    this.onRoomSelect = onRoomSelect;
    this.onProgress = onProgress || (() => {});
    this.onPhase1Ready = onPhase1Ready || (() => {});
    this.onPhase2Ready = onPhase2Ready || (() => {});
    this.onStudentRoomChange = onStudentRoomChange || (() => {});

    this.isTouchDevice =
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      navigator.maxTouchPoints > 1;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;

    this.proceduralCampusGroup = new THREE.Group();
    this.proceduralCampusGroup.name = 'ProceduralCampus';
    this.customModelGroup = null;
    this.floorGroups = new Map(); // floorId -> { group, baseY, floorH, levelIndex, interiorBuilt, detailBuilt, roomMeta[] }
    this.hallFlatRoofGroup = null;
    this.roofGroup = null;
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

    // 3D 男學生漫遊狀態
    this.student = null;
    this.walkMode = false;
    this.studentFloorId = 'GF';
    this.studentWalkPhase = 0;
    this.studentRoomId = null;
    this.studentKeys = { up: false, down: false, left: false, right: false };
    this.joystickInput = { x: 0, y: 0 };
    this.walkTarget = null; // 點地行走目標 { x, z }
    this._walkPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Raycaster 與防誤觸追蹤
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

    // 渲染生命週期
    this.clock = new THREE.Clock();
    this.rafId = null;
    this.isPaused = false;
    this._projVec = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._moveVec = new THREE.Vector3();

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
  }

  requestShadowUpdate() {
    if (this.renderer) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  _setupLightingAndSky() {
    const skyGeo = new THREE.SphereGeometry(185, 24, 16);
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
    // 依裝置自動調適陰影品質（iPad/行動端 1024×1024，桌面端 2048×2048）
    const shadowRes = this.isTouchDevice ? 1024 : 2048;
    sunLight.shadow.mapSize.width = shadowRes;
    sunLight.shadow.mapSize.height = shadowRes;
    sunLight.shadow.camera.near = 8;
    sunLight.shadow.camera.far = 140;
    const d = 42;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
    this.scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xb5dcff, 0.56);
    rimLight.position.set(-28, 24, -28);
    this.scene.add(rimLight);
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

      // 樓板、外凸腰線與底層踢腳線
      b.addBox(23.94, 0.24, 4.65, { pos: [-3.03, 0.12, 3.9], color: 0xeef2f0 });
      b.addBox(24.24, 0.12, 4.92, { pos: [-3.03, 0.12, 3.9], color: 0xffffff });
      b.addBox(29.6, 0.22, 1.8, { pos: [-0.2, 0.11, 0.75], color: 0xf4f0e8 });

      if (isGround || isHallFloor) {
        b.addBox(17.34, 0.24, 8.2, { pos: [-3.67, 0.12, -4.0], color: 0xeef2f0 });
        b.addBox(17.56, 0.12, 8.42, { pos: [-3.67, 0.12, -4.0], color: 0xffffff });
      }

      b.addBox(9.75, 0.24, 8.05, { pos: [9.85, 0.12, -4.08], color: 0xeef2f0 });
      b.addBox(10.02, 0.12, 8.3, { pos: [9.85, 0.12, -4.08], color: 0xffffff });
      b.addBox(3.92, 0.24, 7.95, { pos: [16.65, 0.12, -4.15], color: 0xeef2f0 });

      if (!isGround) {
        b.addBox(5.32, 0.22, 2.7, { pos: [11.6, 0.11, 2.95], color: 0xf2f4f2 });
        b.addBox(4.36, 0.24, 5.75, { pos: [16.43, 0.12, 4.45], color: 0xeef2f0 });
        b.addBox(4.64, 0.12, 6.02, { pos: [16.43, 0.12, 4.45], color: 0xffffff });
        b.addBox(1.85, 0.2, 5.4, { pos: [13.34, 0.1, 4.45], color: 0xf4f5f4 });
      }

      // 主結構端牆、ST 1 / ST 2 樓梯塔與突出承重柱
      b.addBox(0.32, floorH, 4.75, { pos: [-14.96, floorH / 2, 3.9], color: 0xf8faf9 });
      b.addBox(2.66, floorH, 3.9, { pos: [-13.67, floorH / 2, -0.35], color: 0xf8faf9 });
      b.addBox(3.85, floorH, 7.85, { pos: [16.65, floorH / 2, -4.15], color: 0xf6f8f9 });
      b.addBox(2.66, floorH, 4.65, { pos: [7.61, floorH / 2, 3.9], color: 0xf8faf9 });
      b.addBox(0.28, floorH, 8.0, { pos: [5.0, floorH / 2, -4.08], color: 0xf7f9fa });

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
    const mainRoofY = f6Cfg ? f6Cfg.elevation + f6Cfg.height : 17.1;
    this._buildWestFacadeSign(mainRoofY);
  }

  /**
   * Phase 1：建立用室彩色地板、低矮隔間牆、遊戲翡翠熱點與點擊熱區（家具由懶加載按需生成）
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

    const wallMat = assetsPool.getPartitionWallMaterial();
    const wallH = Math.min(1.22, floorH * 0.52);
    [-1, 1].forEach((side) => {
      const partWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, wallH, d - 0.24), wallMat);
      partWall.position.set(side * ((w - 0.16) / 2), 0.3 + wallH / 2, 0);
      roomGroup.add(partWall);
    });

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
      const f6Cfg = this.campusData.floors.find((f) => f.id === '6F');
      const mainRoofY = f6Cfg ? f6Cfg.elevation + f6Cfg.height : 17.1;
      this.roofGroup = createDetailedRooftop(mainRoofY);
      this.roofGroup.visible = this.activeFloorId === 'ALL';
      this.proceduralCampusGroup.add(this.roofGroup);
      this._registerPopIn(this.roofGroup);
    });

    // 3. 手工切面感頂點擾動 Low-Poly 樹林（InstancedMesh）
    this._phase2Queue.push(() => {
      const treeSpecs = [
        [-28, -14.5, 1.45], [-23.5, -16.0, 1.75], [-18.5, -13.8, 1.55], [-13.5, -15.5, 1.85],
        [-8.5, -13.2, 1.45], [-3.5, -15.4, 1.72], [1.5, -14.2, 1.58], [6.5, -15.8, 1.8],
        [12.0, -14.2, 1.62], [17.8, -15.0, 1.75], [22.8, -13.2, 1.65], [25.6, -8.5, 1.5],
        [-26, -9.8, 1.4], [-20.5, -9.5, 1.5], [-16.2, -10.8, 1.32], [-9.8, -10.8, 1.28],
        [-3.5, -10.8, 1.25], [2.5, -11.0, 1.35], [22.5, -4.5, 1.4], [24.8, 0.5, 1.55],
        [22.4, 6.6, 1.9], [24.2, 10.8, 1.52],
        [2.6, 10.4, 1.35], [-1.8, 10.8, 1.15],
        [-30.2, 1.2, 1.3], [-30.6, 8.2, 1.4], [-29.0, 14.0, 1.2],
      ];
      const trees = createInstancedLowPolyTrees(treeSpecs);
      this.scene.add(trees);
      this._registerPopIn(trees);
    });

    // 4. 花槽灌木、長椅、路燈、護柱、候車亭圍欄、回收箱、單車架、小同學與飄浮白雲
    this._phase2Queue.push(() => {
      const planters = createPlanterShrubs([
        { x: -11.2, z: 10.6, w: 3.4, d: 1.3 },
        { x: 17.8, z: 11.0, w: 3.6, d: 1.45 },
        { x: -16.2, z: -2.4, w: 2.6, d: 1.3 },
      ]);
      this.scene.add(planters);
      this._registerPopIn(planters);

      const props = createInstancedCampusProps({
        benches: [
          [-7.6, 11.0, 0], [-4.2, 11.0, 0], [5.6, 11.5, 0], [14.2, 11.8, -Math.PI / 2],
        ],
        lamps: [
          [-14.2, 12.6, Math.PI], [-6.2, 12.6, Math.PI], [4.2, 12.6, Math.PI],
          [14.5, 12.8, Math.PI], [21.0, 11.2, -Math.PI / 2],
        ],
        bollards: [
          [9.2, 12.2], [10.4, 12.2], [11.6, 12.2], [12.8, 12.2],
          [14.0, 12.2], [15.2, 12.2], [16.4, 12.2], [17.6, 12.2],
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

    // 樓梯塔 ST 2 西向深灰百葉窗 + ST 1 東向通風高窗
    b.addBox(0.14, floorH * 0.45, 1.65, { pos: [-15.02, floorH * 0.54, -0.35], color: 0x5c7c91, bucket: 'glass' });
    b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 + floorH * 0.24, -0.35], color: 0xffffff });
    b.addBox(0.2, 0.08, 1.78, { pos: [-15.02, floorH * 0.54 - floorH * 0.24, -0.35], color: 0xffffff });
    [-0.18, 0.04, 0.24].forEach((oy) => {
      b.addBox(0.16, 0.045, 1.6, { pos: [-15.04, floorH * 0.54 + oy, -0.35], color: 0x3b4852, bucket: 'metal' });
    });
    b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -2.6], color: 0x6ba7c9, bucket: 'glass' });
    b.addBox(0.14, floorH * 0.34, 1.9, { pos: [18.58, floorH * 0.62, -5.8], color: 0x6ba7c9, bucket: 'glass' });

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

    // 東翼新翼窗戶與連廊欄杆
    if (!isGround) {
      addCorridorRailing(b, { xStart: 9.0, xEnd: 14.22, y: 0.12, z: 4.25, accentColor: 0xd0ead9 });
      addCorridorRailing(b, { xStart: 12.44, xEnd: 14.24, y: 0.12, z: 7.08, accentColor: 0xd0ead9 });
      addDetailedWindowBay(b, { x: 15.38, y: 0.12, z: 7.2, w: 1.82, floorH: floorH - 0.12, facing: 1, hasAC: isHallFloor });
      addDetailedWindowBay(b, { x: 17.48, y: 0.12, z: 7.2, w: 1.82, floorH: floorH - 0.12, facing: 1, hasAC: isHallFloor });
    }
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
     2. 【互動亮點】可操控 3D 男學生漫遊系統（支援鍵盤、iPad 虛擬搖桿與點地行走）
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
      this.onStudentRoomChange(null);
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

  teleportStudentToFloor(floorId, { snapCamera = true } = {}) {
    if (!this.student || floorId === 'ALL') return;
    const info = this.floorGroups.get(floorId);
    if (!info) return;

    this.studentFloorId = floorId;
    this.ensureFloorInterior(floorId);
    this.walkTarget = null;

    // 依樓層選擇安全開闊的走廊／廣場出生點
    const spawnY = info.baseY + (floorId === 'GF' ? 0.16 : 0.24);
    const spawnPos = floorId === 'GF' ? { x: 10.6, z: 8.6 } : { x: 2.0, z: 0.75 };
    this.student.group.position.set(spawnPos.x, spawnY, spawnPos.z);
    this.student.group.rotation.y = floorId === 'GF' ? Math.PI : 0;

    if (snapCamera) {
      this.controls.minDistance = 6;
      this.controls.maxDistance = 34;
      const camPos = [spawnPos.x + 6.5, spawnY + 9.5, spawnPos.z + 11.5];
      const tgtPos = [spawnPos.x, spawnY + 1.0, spawnPos.z];
      this.flyTo(camPos, tgtPos, 0.85);
    }

    this._checkStudentRoomProximity();
  }

  _updateBoyStudent(dt, elapsed) {
    if (!this.student) return;

    if (!this.walkMode) {
      // 非漫遊模式時，男學生在廣場親切待機微動
      this.student.setWalkPhase(elapsed * 2.4, 0);
      return;
    }

    // 合併鍵盤與 iPad 虛擬搖桿輸入
    let inX = this.joystickInput.x;
    let inY = this.joystickInput.y;
    if (this.studentKeys.left) inX -= 1;
    if (this.studentKeys.right) inX += 1;
    if (this.studentKeys.up) inY -= 1;
    if (this.studentKeys.down) inY += 1;

    const inputMag = Math.hypot(inX, inY);
    const pos = this.student.group.position;
    let speedRatio = 0;

    if (inputMag > 0.08) {
      // 以鏡頭水平面向為基準計算移動方向（直覺好操作！）
      this.camera.getWorldDirection(this._camFwd);
      this._camFwd.y = 0;
      if (this._camFwd.lengthSq() < 0.0001) this._camFwd.set(0, 0, -1);
      this._camFwd.normalize();
      this._camRight.crossVectors(this._camFwd, new THREE.Vector3(0, 1, 0)).normalize();

      const clampedMag = Math.min(1, inputMag);
      const nx = inX / inputMag;
      const ny = inY / inputMag;

      this._moveVec
        .set(0, 0, 0)
        .addScaledVector(this._camRight, nx)
        .addScaledVector(this._camFwd, -ny)
        .normalize();

      const moveSpeed = 6.2 * clampedMag * dt;
      const prevX = pos.x;
      const prevZ = pos.z;

      pos.x += this._moveVec.x * moveSpeed;
      pos.z += this._moveVec.z * moveSpeed;
      this._clampStudentPosition(pos);

      const dx = pos.x - prevX;
      const dz = pos.z - prevZ;

      // 平滑轉向行進方向
      const targetYaw = Math.atan2(this._moveVec.x, this._moveVec.z);
      this._lerpAngleY(this.student.group, targetYaw, Math.min(1, dt * 12));

      // 第三人稱柔和跟隨鏡頭（同時保留手動旋轉視角自由！）
      this.camera.position.x += dx;
      this.camera.position.z += dz;
      this.controls.target.x += dx;
      this.controls.target.z += dz;

      speedRatio = clampedMag;
      this.studentWalkPhase += dt * 11.5 * clampedMag;
    } else if (this.walkTarget) {
      // 點地自動行走至目標點
      const dxT = this.walkTarget.x - pos.x;
      const dzT = this.walkTarget.z - pos.z;
      const dist = Math.hypot(dxT, dzT);
      if (dist < 0.3) {
        this.walkTarget = null;
      } else {
        const step = Math.min(dist, 6.0 * dt);
        const mx = (dxT / dist) * step;
        const mz = (dzT / dist) * step;
        const prevX = pos.x;
        const prevZ = pos.z;
        pos.x += mx;
        pos.z += mz;
        this._clampStudentPosition(pos);
        const adx = pos.x - prevX;
        const adz = pos.z - prevZ;
        this.camera.position.x += adx;
        this.camera.position.z += adz;
        this.controls.target.x += adx;
        this.controls.target.z += adz;
        this._lerpAngleY(this.student.group, Math.atan2(mx, mz), Math.min(1, dt * 12));
        speedRatio = 0.9;
        this.studentWalkPhase += dt * 10.5;
      }
    }

    this.student.setWalkPhase(speedRatio > 0 ? this.studentWalkPhase : elapsed * 2.4, speedRatio);
    if (this.student.guideRing.visible) {
      const s = 1 + Math.sin(elapsed * 4.0) * 0.08;
      this.student.guideRing.scale.set(s, s, 1);
    }

    // 偵測男學生是否走進任何用室
    this._checkStudentRoomProximity();
  }

  _clampStudentPosition(pos) {
    if (this.studentFloorId === 'GF') {
      pos.x = Math.max(-28.0, Math.min(21.5, pos.x));
      pos.z = Math.max(-7.5, Math.min(13.8, pos.z));
    } else {
      pos.x = Math.max(-14.6, Math.min(18.1, pos.x));
      pos.z = Math.max(-7.6, Math.min(6.9, pos.z));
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
    const sx = this.student.group.position.x;
    const sz = this.student.group.position.z;

    let foundRoom = null;
    for (const room of this.campusData.rooms) {
      if (room.floorId !== this.studentFloorId) continue;
      const { x, z, w, d } = room.bounds;
      if (
        sx >= x - w / 2 - 0.15 &&
        sx <= x + w / 2 + 0.15 &&
        sz >= z - d / 2 - 0.15 &&
        sz <= z + d / 2 + 0.15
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
     4. 樓層切換與分層透視動畫（含按需懶加載家具 + 結束後刷新靜態陰影）
     ========================================================================== */
  setFloor(floorId, { animateCamera = true } = {}) {
    this.activeFloorId = floorId;
    const floorCfg = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    const isOverview = floorId === 'ALL';
    const targetLevel = isOverview ? 99 : FLOOR_ORDER.indexOf(floorId);

    // 首次檢視目標樓層時即時建立其超高細節室內家具（Lazy Interior Building）
    if (!isOverview) {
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
      const shouldHide = !isOverview && levelIndex > targetLevel;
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
      const hideFlatRoof = !isOverview && targetLevel < 2;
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
      const hideRoof = !isOverview;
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
      this.facadeSignGroup.visible = isOverview;
    }

    // 若處於男學生漫遊模式並切換樓層，同步讓男學生乘電梯到該層繼續探索！
    if (this.walkMode && !isOverview && floorId !== this.studentFloorId) {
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
     5. 防誤觸點擊判定（< 5px）與漫遊點地移動＋鍵盤控制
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

    // 桌面鍵盤 WASD / 方向鍵控制男學生走動
    const setKey = (code, pressed) => {
      if (code === 'KeyW' || code === 'ArrowUp') this.studentKeys.up = pressed;
      if (code === 'KeyS' || code === 'ArrowDown') this.studentKeys.down = pressed;
      if (code === 'KeyA' || code === 'ArrowLeft') this.studentKeys.left = pressed;
      if (code === 'KeyD' || code === 'ArrowRight') this.studentKeys.right = pressed;
      if (pressed) this.walkTarget = null;
    };
    window.addEventListener('keydown', (e) => {
      if (!this.walkMode) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        setKey(e.code, true);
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

    const floorInfo = this.floorGroups.get(this.studentFloorId);
    const y = floorInfo ? floorInfo.baseY + 0.2 : 0.2;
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

  _handleResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  }

  /* ==========================================================================
     6. 渲染循環（含 Phase 2 < 8ms 分幀執行、Pop-in 動效、閒置樓層內裝懶加載）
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
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;

      this._processBackgroundQueue();
      this._updateTweens(dt);
      this._updatePopIns(dt);
      this._updateBoyStudent(dt, elapsed);
      this.controls.update();
      this._animateAtmosphere(dt, elapsed);
      this.renderer.render(this.scene, this.camera);
      this._updateFloatingPins();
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
