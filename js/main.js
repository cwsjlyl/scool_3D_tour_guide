/**
 * ============================================================================
 * js/main.js — 應用程式主入口、狀態管理、URL Hash 路由與效能生命週期控制
 * ============================================================================
 * 職責：
 * 1. 非同步載入 `data/campusData.json` 校園資料（數據與畫面完全分離）
 * 2. 偵測 WebGL 支援：支援則啟動 3D 場景，不支援則自動切換至 2D 相容導覽介面
 * 3. 協調 `CampusSceneManager` (3D) 與 `CampusUIController` (UI) 雙向狀態
 * 4. URL Hash 狀態記憶與深度連結（例如 `#floor=4F&room=4f-404-steam-room`）
 * 5. 監聽 `visibilitychange` 與小遊戲開啟狀態，自動暫停 3D 渲染以節省 iPad 電量與記憶體
 */

import { CampusSceneManager } from './scene.js';
import { CampusUIController } from './ui.js';

const appState = {
  campusData: null,
  sceneManager: null,
  ui: null,
  activeFloorId: 'ALL',
  selectedRoomId: null,
  isGameModalOpen: false,
  isUpdatingHash: false,
};

/* ==========================================================================
   啟動主流程
   ========================================================================== */
async function bootstrap() {
  try {
    // 1. 載入校園樓層、用室實景與小遊戲設定檔
    const res = await fetch('data/campusData.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`無法載入校園設定檔 (HTTP ${res.status})`);
    const campusData = await res.json();
    appState.campusData = campusData;

    // 2. 初始化 UI 控制器
    const ui = new CampusUIController({
      campusData,
      onSelectFloor: (floorId) => handleSelectFloor(floorId),
      onSelectRoom: (roomId) => handleSelectRoom(roomId),
      onCloseRoom: () => handleCloseRoom(),
      onResetView: () => handleResetView(),
      onGameToggle: (isOpen) => handleGameToggle(isOpen),
    });
    appState.ui = ui;

    // 3. 檢測 WebGL 支援（防呆降級）
    if (!CampusSceneManager.isWebGLSupported()) {
      ui.showWebGLFallback();
      return;
    }

    // 4. 建立 3D 微縮校園場景
    const sceneManager = new CampusSceneManager({
      container: document.getElementById('three-container'),
      pinLayer: document.getElementById('pin-layer'),
      campusData,
      onRoomSelect: (roomId) => handleSelectRoom(roomId),
      onProgress: (pct, text) => ui.updateLoading(pct, text),
    });
    appState.sceneManager = sceneManager;

    // ------------------------------------------------------------------------
    // 【日後替換 Blender 烘焙 `.glb` 校舍模型範例】
    // 將 `.glb` 放入 `assets/models/cwsj-campus.glb` 並取消以下註解即可一鍵切換：
    // await sceneManager.loadCustomGLBModel('assets/models/cwsj-campus.glb');
    // ------------------------------------------------------------------------

    // 5. 繫結效能生命週期（分頁隱藏自動暫停渲染）與 URL Hash 監聽
    bindLifecycleEvents();

    // 6. 淡出載入畫面，並依據網址 Hash 決定開場動作
    setTimeout(() => {
      ui.hideLoading();
      const initialHash = parseHashState();
      if (initialHash.roomId || (initialHash.floorId && initialHash.floorId !== 'ALL')) {
        applyHashState(initialHash);
      } else {
        ui.setActiveFloor('ALL');
        sceneManager.playIntroAnimation();
        // 首次到訪於進場動畫完成後顯示輕量手勢指引
        setTimeout(() => ui.maybeShowOnboarding(), 1300);
      }
    }, 420);
  } catch (err) {
    console.error('[CWSJ 3D] 啟動失敗：', err);
    const loadingText = document.getElementById('loading-status-text');
    if (loadingText) {
      loadingText.textContent = `載入發生錯誤：${err.message}，請重新整理頁面。`;
    }
  }
}

/* ==========================================================================
   核心互動狀態協調
   ========================================================================== */
function handleSelectFloor(floorId, { syncHash = true } = {}) {
  const validFloor = appState.campusData.floors.find((f) => f.id === floorId);
  const targetId = validFloor ? validFloor.id : 'ALL';

  appState.activeFloorId = targetId;
  appState.selectedRoomId = null;

  appState.ui.setActiveFloor(targetId);
  appState.ui.hideRoomDetail();

  if (appState.sceneManager) {
    appState.sceneManager.clearRoomSelection();
    appState.sceneManager.setFloor(targetId, { animateCamera: true });
  }

  if (syncHash) updateUrlHash(targetId, null);
}

function handleSelectRoom(roomId, { syncHash = true } = {}) {
  const room = appState.campusData.rooms.find((r) => r.id === roomId);
  if (!room) return;

  appState.activeFloorId = room.floorId;
  appState.selectedRoomId = room.id;

  appState.ui.setActiveFloor(room.floorId);
  appState.ui.showRoomDetail(room);

  if (appState.sceneManager) {
    appState.sceneManager.focusRoom(room.id);
  }

  if (syncHash) updateUrlHash(room.floorId, room.id);
}

function handleCloseRoom() {
  appState.selectedRoomId = null;
  if (appState.sceneManager) {
    appState.sceneManager.clearRoomSelection();
  }
  updateUrlHash(appState.activeFloorId, null);
}

function handleResetView() {
  appState.activeFloorId = 'ALL';
  appState.selectedRoomId = null;
  appState.ui.setActiveFloor('ALL');
  appState.ui.hideRoomDetail();
  if (appState.sceneManager) {
    appState.sceneManager.resetView();
  }
  updateUrlHash('ALL', null);
  appState.ui.showToast('已重設為校園全景視角');
}

/* ==========================================================================
   效能生命週期控制（分頁切換 + 遊玩小遊戲時自動暫停 3D 渲染）
   ========================================================================== */
function handleGameToggle(isOpen) {
  appState.isGameModalOpen = isOpen;
  syncRenderPauseState();
}

function syncRenderPauseState() {
  if (!appState.sceneManager) return;
  const shouldPause = document.hidden || appState.isGameModalOpen;
  appState.sceneManager.setPaused(shouldPause);
}

function bindLifecycleEvents() {
  // iPad / 手機切換分頁或鎖屏時，即時暫停 WebGL 循環節省電量與防止記憶體回收
  document.addEventListener('visibilitychange', () => {
    syncRenderPauseState();
  });

  // 監聽瀏覽器手動修改 Hash 或上一頁／下一頁
  window.addEventListener('hashchange', () => {
    if (appState.isUpdatingHash) return;
    const state = parseHashState();
    applyHashState(state);
  });
}

/* ==========================================================================
   URL Hash 狀態記憶與解析（例：#floor=4F&room=4f-404-steam-room）
   ========================================================================== */
function parseHashState() {
  const raw = window.location.hash.replace(/^#/, '').trim();
  if (!raw) return { floorId: null, roomId: null };

  const params = new URLSearchParams(raw);
  const floorId = params.get('floor');
  const roomId = params.get('room');
  return { floorId, roomId };
}

function applyHashState({ floorId, roomId }) {
  if (roomId) {
    const room = appState.campusData.rooms.find((r) => r.id === roomId);
    if (room) {
      handleSelectRoom(room.id, { syncHash: false });
      return;
    }
  }
  if (floorId) {
    handleSelectFloor(floorId, { syncHash: false });
    return;
  }
  handleSelectFloor('ALL', { syncHash: false });
}

function updateUrlHash(floorId, roomId) {
  const params = new URLSearchParams();
  if (floorId && floorId !== 'ALL') {
    params.set('floor', floorId);
  }
  if (roomId) {
    params.set('room', roomId);
  }
  const queryStr = params.toString();
  const nextHash = queryStr ? `#${queryStr}` : '';

  if (window.location.hash === nextHash) return;

  appState.isUpdatingHash = true;
  if (nextHash) {
    history.replaceState(null, '', nextHash);
  } else {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  setTimeout(() => {
    appState.isUpdatingHash = false;
  }, 50);
}

// 啟動應用程式
bootstrap();
