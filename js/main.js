/**
 * ============================================================================
 * js/main.js — 應用程式主入口、極速兩階段啟動、男學生漫遊協調與效能生命週期
 * ============================================================================
 */

import { CampusSceneManager } from './scene.js';
import { CampusUIController } from './ui.js';

const appState = {
  campusData: null,
  sceneManager: null,
  ui: null,
  activeFloorId: 'ALL',
  selectedRoomId: null,
  isWalkMode: false,
  isGameModalOpen: false,
  isUpdatingHash: false,
};

async function bootstrap() {
  try {
    const res = await fetch('data/campusData.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`無法載入校園設定檔 (HTTP ${res.status})`);
    const campusData = await res.json();
    appState.campusData = campusData;

    const ui = new CampusUIController({
      campusData,
      onSelectFloor: (floorId) => handleSelectFloor(floorId),
      onSelectRoom: (roomId) => handleSelectRoom(roomId),
      onCloseRoom: () => handleCloseRoom(),
      onResetView: () => handleResetView(),
      onGameToggle: (isOpen) => handleGameToggle(isOpen),
      onToggleWalkMode: () => handleToggleWalkMode(),
      onJoystickMove: (dx, dy) => {
        if (appState.sceneManager) appState.sceneManager.setJoystickInput(dx, dy);
      },
      onClimbStairs: (delta) => {
        if (appState.sceneManager) appState.sceneManager.climbStairs(delta);
      },
      onToggleSprint: () => {
        const next = !appState.ui.sprintActive;
        appState.ui.setSprintUI(next);
        appState.sceneManager?.setSprintMode(next);
        appState.ui.showToast(next ? '🏃 已開啟加速奔跑模式！' : '🚶 已切換回輕鬆散步速度');
      },
      onToggleWalkCam: () => {
        if (!appState.sceneManager) return;
        const mode = appState.sceneManager.toggleWalkCameraMode();
        appState.ui.setWalkCamUI(mode);
        appState.ui.showToast(mode === 'close' ? '📷 已切換為第三人稱近距離視角' : '🔭 已切換回高空鳥瞰漫遊視角');
      },
      onPlayEmote: (type) => {
        appState.sceneManager?.playStudentEmote(type);
        appState.ui.showToast(type === 'wave' ? '👋 彩雲小同學向大家揮手問好！' : '🎉 彩雲小同學開心地歡呼跳躍！', 1800);
      },
    });
    appState.ui = ui;

    if (!CampusSceneManager.isWebGLSupported()) {
      ui.showWebGLFallback();
      return;
    }

    const sceneManager = new CampusSceneManager({
      container: document.getElementById('three-container'),
      pinLayer: document.getElementById('pin-layer'),
      campusData,
      onRoomSelect: (roomId) => handleSelectRoom(roomId),
      onProgress: (pct, text) => ui.updateLoading(pct, text),
      onStudentRoomChange: (room) => {
        ui.setStudentNearbyRoom(room);
        if (room?.game) {
          ui.collectStampForRoom(room);
        }
      },
      onStudentStairChange: (stairInfo) => ui.setStudentStairZone(stairInfo),
      onStudentFloorChange: (floorId) => handleStudentFloorChanged(floorId),
      onStudentMove: (posInfo) => ui.renderMinimap(posInfo),
      onToast: (msg) => ui.showToast(msg),
      // 【極速首屏】Phase 1 完成立即隱藏 Loading 並直接進入 3D 互動，不顯示開屏簡介彈窗！
      onPhase1Ready: (manager) => {
        appState.sceneManager = manager;
        ui.hideLoading();
        const initialHash = parseHashState();
        if (initialHash.roomId || (initialHash.floorId && initialHash.floorId !== 'ALL')) {
          applyHashState(initialHash);
        } else {
          ui.setActiveFloor('ALL');
          manager.playIntroAnimation();
        }
      },
    });
    appState.sceneManager = sceneManager;
    window.__CWSJ_APP__ = appState;

    // ------------------------------------------------------------------------
    // 【日後替換 Blender 烘焙 `.glb` 校舍模型範例】
    // await sceneManager.loadCustomGLBModel('assets/models/cwsj-campus.glb');
    // ------------------------------------------------------------------------

    bindLifecycleEvents();
    registerServiceWorker();
  } catch (err) {
    console.error('[CWSJ 3D] 啟動失敗：', err);
    const loadingText = document.getElementById('loading-status-text');
    if (loadingText) {
      loadingText.textContent = `載入發生錯誤：${err.message}，請重新整理頁面。`;
    }
  }
}

/* ==========================================================================
   核心互動狀態協調（鳥瞰導覽 + 男學生漫遊＋樓梯上落模式）
   ========================================================================== */
function handleToggleWalkMode() {
  appState.isWalkMode = !appState.isWalkMode;
  appState.ui.setWalkModeUI(appState.isWalkMode);

  if (appState.isWalkMode) {
    appState.ui.hideRoomDetail();
    appState.selectedRoomId = null;
    const targetFloor = appState.activeFloorId === 'ALL' ? 'GF' : appState.activeFloorId;
    appState.activeFloorId = targetFloor;
    appState.ui.setActiveFloor(targetFloor);
    appState.sceneManager?.setWalkMode(true);
    updateUrlHash(targetFloor, null);
    appState.ui.showToast('🎒 已化身彩雲小同學！用搖桿、點地或 WASD 探索，左右樓梯可上落樓層');
  } else {
    appState.sceneManager?.setWalkMode(false);
    if (appState.activeFloorId === 'ROOF') {
      appState.activeFloorId = 'ALL';
      appState.ui.setActiveFloor('ALL');
      appState.sceneManager?.setFloor('ALL', { animateCamera: true });
    }
    appState.ui.showToast('已返回自由鳥瞰視角');
  }
}

function handleStudentFloorChanged(floorId) {
  appState.activeFloorId = floorId;
  appState.selectedRoomId = null;
  appState.ui.setActiveFloor(floorId);
  appState.ui.hideRoomDetail();
  updateUrlHash(floorId === 'ROOF' ? '6F' : floorId, null);
}

function handleSelectFloor(floorId, { syncHash = true } = {}) {
  const validFloor = appState.campusData.floors.find((f) => f.id === floorId);
  const targetId = validFloor ? validFloor.id : 'ALL';

  // 若點擊「全景」，自動結束漫遊模式以欣賞整棟校舍
  if (targetId === 'ALL' && appState.isWalkMode) {
    appState.isWalkMode = false;
    appState.ui.setWalkModeUI(false);
    appState.sceneManager?.setWalkMode(false);
  }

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
  if (room.game) {
    appState.ui.collectStampForRoom(room);
  }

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
  appState.isWalkMode = false;
  appState.ui.setWalkModeUI(false);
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
   效能生命週期控制（分頁隱藏／遊玩小遊戲時自動暫停 3D 渲染）與 PWA 註冊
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
  document.addEventListener('visibilitychange', () => {
    syncRenderPauseState();
    if (!document.hidden && appState.sceneManager) {
      appState.sceneManager.applyRealTimeLighting(new Date());
    }
  });
  window.addEventListener('hashchange', () => {
    if (appState.isUpdatingHash) return;
    applyHashState(parseHashState());
  });
  // 桌面快捷鍵：M 切換柔和背景音樂、V 切換近鏡／鳥瞰、R 重設全景視角
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyM') {
      appState.ui?.toggleBgm();
    } else if (e.code === 'KeyV' && appState.isWalkMode && appState.sceneManager) {
      const mode = appState.sceneManager.toggleWalkCameraMode();
      appState.ui?.setWalkCamUI(mode);
      appState.ui?.showToast(mode === 'close' ? '📷 已切換為第三人稱近距離視角' : '🔭 已切換回高空鳥瞰漫遊視角');
    } else if (e.code === 'KeyR' && !appState.isWalkMode) {
      handleResetView();
    }
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 忽略本機或受限環境下之 Service Worker 註冊錯誤
    });
  });
}

/* ==========================================================================
   URL Hash 狀態記憶與解析
   ========================================================================== */
function parseHashState() {
  const raw = window.location.hash.replace(/^#/, '').trim();
  if (!raw) return { floorId: null, roomId: null };
  const params = new URLSearchParams(raw);
  return { floorId: params.get('floor'), roomId: params.get('room') };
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
  if (floorId && floorId !== 'ALL') params.set('floor', floorId);
  if (roomId) params.set('room', roomId);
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

bootstrap();
