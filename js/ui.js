/**
 * ============================================================================
 * js/ui.js — 純原生磨砂玻璃介面、按需相片畫廊、iPad 虛擬搖桿與小遊戲播放器
 * ============================================================================
 * 職責：
 * 1. 樓層切換電梯面板（Elevator Dock）與狀態同步
 * 2. 用室資訊卡片、完全按需載入（On-demand）實景相片輪播（附骨架屏 Skeleton）
 * 3. 用室快速搜尋抽屜（首次開啟時才渲染縮圖，零首屏相片阻塞）
 * 4. 學科小遊戲雙模式啟動器（GitHub Pages 全螢幕 Iframe／Google Sites 新分頁）
 * 5. 男學生漫遊模式 HUD：iPad 雙指友善虛擬搖桿（Pointer Events）＋所在用室即時感應條
 * 6. 新手操作指引（localStorage）、輕音樂切換與 WebGL 2D 降級介面
 */

const ONBOARDING_STORAGE_KEY = 'cwsj_3d_tour_onboarded_v2';
const STAMP_STORAGE_KEY = 'cwsj_campus_stamps_v1';

export class CampusUIController {
  constructor({
    campusData,
    onSelectFloor,
    onSelectRoom,
    onCloseRoom,
    onResetView,
    onGameToggle,
    onToggleWalkMode,
    onJoystickMove,
    onClimbStairs,
    onToggleSprint,
    onToggleWalkCam,
    onPlayEmote,
  }) {
    this.campusData = campusData;
    this.onSelectFloor = onSelectFloor;
    this.onSelectRoom = onSelectRoom;
    this.onCloseRoom = onCloseRoom;
    this.onResetView = onResetView;
    this.onGameToggle = onGameToggle;
    this.onToggleWalkMode = onToggleWalkMode || (() => {});
    this.onJoystickMove = onJoystickMove || (() => {});
    this.onClimbStairs = onClimbStairs || (() => {});
    this.onToggleSprint = onToggleSprint || (() => {});
    this.onToggleWalkCam = onToggleWalkCam || (() => {});
    this.onPlayEmote = onPlayEmote || (() => {});

    this.currentRoom = null;
    this.galleryIndex = 0;
    this.directoryFilter = 'all';
    this.directoryQuery = '';
    this.directoryRendered = false;
    this.toastTimer = null;

    this.walkModeActive = false;
    this.sprintActive = false;
    this.walkCamMode = 'overview';
    this.studentNearbyRoom = null;
    this.studentStairInfo = null;
    this.nextQuestRoom = null;

    // 校園尋寶集章模式狀態（自動讀取 8 個學科小遊戲用室並持久化至 localStorage）
    this.stampRooms = this.campusData.rooms.filter((r) => Boolean(r.game));
    this.collectedStamps = this._loadStamps();

    // 柔和校園背景音樂狀態（首次互動自動柔和啟動，隨時一鍵靜音）
    this.bgmEnabled = false;
    this.bgmUserMuted = false;
    this.bgmAudio = null;
    this.audioCtx = null;
    this.bgmMasterGain = null;
    this.bgmFilter = null;
    this.bgmTimers = [];

    this._cacheElements();
    this._renderFloorButtons();
    this._updateStampBadge();
    this._updateQuestGuide();
    this._bindEvents();
    this._bindVirtualJoystick();
    this._armBgmAutoStart();
  }

  _cacheElements() {
    this.el = {
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingBar: document.getElementById('loading-progress-bar'),
      loadingText: document.getElementById('loading-status-text'),

      activeFloorSubtitle: document.getElementById('active-floor-subtitle'),
      floorButtons: document.getElementById('floor-buttons'),
      floorInfoPill: document.getElementById('floor-info-pill'),
      floorInfoDot: document.getElementById('floor-info-dot'),
      floorInfoText: document.getElementById('floor-info-text'),

      btnToggleWalk: document.getElementById('btn-toggle-walk'),
      walkBtnLabel: document.getElementById('walk-btn-label'),
      walkHud: document.getElementById('walk-hud'),
      walkJoystick: document.getElementById('walk-joystick'),
      walkJoystickKnob: document.getElementById('walk-joystick-knob'),
      walkFloorPill: document.getElementById('walk-floor-pill'),
      walkFloorText: document.getElementById('walk-floor-text'),
      walkQuestChip: document.getElementById('walk-quest-chip'),
      walkQuestText: document.getElementById('walk-quest-text'),
      minimapFloorTag: document.getElementById('minimap-floor-tag'),
      minimapCanvas: document.getElementById('walk-minimap-canvas'),
      btnWalkSprint: document.getElementById('btn-walk-sprint'),
      btnWalkCam: document.getElementById('btn-walk-cam'),
      walkCamLabel: document.getElementById('walk-cam-label'),
      btnEmoteWave: document.getElementById('btn-emote-wave'),
      btnEmoteJump: document.getElementById('btn-emote-jump'),
      walkStairBanner: document.getElementById('walk-stair-banner'),
      walkStairTitle: document.getElementById('walk-stair-title'),
      walkStairFloor: document.getElementById('walk-stair-floor'),
      btnStairUp: document.getElementById('btn-stair-up'),
      btnStairDown: document.getElementById('btn-stair-down'),
      btnStairUpLabel: document.getElementById('btn-stair-up-label'),
      btnStairDownLabel: document.getElementById('btn-stair-down-label'),
      walkRoomBanner: document.getElementById('walk-room-banner'),
      walkRoomName: document.getElementById('walk-room-name'),
      btnWalkInspectRoom: document.getElementById('btn-walk-inspect-room'),

      btnOpenStamps: document.getElementById('btn-open-stamps'),
      stampCountPill: document.getElementById('stamp-count-pill'),
      stampModal: document.getElementById('stamp-modal'),
      btnCloseStamps: document.getElementById('btn-close-stamps'),
      btnCloseStampsCta: document.getElementById('btn-close-stamps-cta'),
      btnResetStamps: document.getElementById('btn-reset-stamps'),
      stampProgressLabel: document.getElementById('stamp-progress-label'),
      stampProgressPct: document.getElementById('stamp-progress-pct'),
      stampProgressBar: document.getElementById('stamp-progress-bar'),
      stampCompleteBanner: document.getElementById('stamp-complete-banner'),
      stampGrid: document.getElementById('stamp-grid'),

      btnOpenDirectory: document.getElementById('btn-open-directory'),
      btnResetCamera: document.getElementById('btn-reset-camera'),
      btnToggleBgm: document.getElementById('btn-toggle-bgm'),
      iconBgmOff: document.getElementById('icon-bgm-off'),
      iconBgmOn: document.getElementById('icon-bgm-on'),
      btnOpenHelp: document.getElementById('btn-open-help'),

      roomPanel: document.getElementById('room-panel'),
      roomFloorBadge: document.getElementById('room-floor-badge'),
      roomCodeBadge: document.getElementById('room-code-badge'),
      roomCategoryBadge: document.getElementById('room-category-badge'),
      roomTitle: document.getElementById('room-title'),
      btnShareRoom: document.getElementById('btn-share-room'),
      btnCloseRoom: document.getElementById('btn-close-room'),

      galleryWrap: document.getElementById('room-gallery'),
      gallerySkeleton: document.getElementById('gallery-skeleton'),
      galleryImage: document.getElementById('gallery-image'),
      galleryCaption: document.getElementById('gallery-caption'),
      galleryDots: document.getElementById('gallery-dots'),
      galleryPrev: document.getElementById('gallery-prev'),
      galleryNext: document.getElementById('gallery-next'),
      btnZoomPhoto: document.getElementById('btn-zoom-photo'),

      roomGameCard: document.getElementById('room-game-card'),
      roomGameSubject: document.getElementById('room-game-subject'),
      roomGameTitle: document.getElementById('room-game-title'),
      roomGameDesc: document.getElementById('room-game-desc'),
      btnLaunchGame: document.getElementById('btn-launch-game'),
      btnLaunchGameText: document.getElementById('btn-launch-game-text'),
      btnLaunchGameNewTab: document.getElementById('btn-launch-game-newtab'),

      roomDescription: document.getElementById('room-description'),
      roomHighlightsWrap: document.getElementById('room-highlights-wrap'),
      roomHighlights: document.getElementById('room-highlights'),
      roomSiblings: document.getElementById('room-siblings'),

      directoryBackdrop: document.getElementById('directory-backdrop'),
      directoryDrawer: document.getElementById('directory-drawer'),
      btnCloseDirectory: document.getElementById('btn-close-directory'),
      directorySearch: document.getElementById('directory-search'),
      directoryFilters: document.getElementById('directory-filters'),
      directoryList: document.getElementById('directory-list'),

      gameModal: document.getElementById('game-modal'),
      btnCloseGame: document.getElementById('btn-close-game'),
      gameModalSubject: document.getElementById('game-modal-subject'),
      gameModalTitle: document.getElementById('game-modal-title'),
      gameModalRoom: document.getElementById('game-modal-room'),
      gameModalNewTab: document.getElementById('game-modal-newtab'),
      gameLoading: document.getElementById('game-loading'),
      gameIframe: document.getElementById('game-iframe'),

      lightboxModal: document.getElementById('lightbox-modal'),
      btnCloseLightbox: document.getElementById('btn-close-lightbox'),
      lightboxImage: document.getElementById('lightbox-image'),
      lightboxCaption: document.getElementById('lightbox-caption'),

      onboardingModal: document.getElementById('onboarding-modal'),
      btnStartTour: document.getElementById('btn-start-tour'),

      webglFallback: document.getElementById('webgl-fallback'),
      fallbackRoomGrid: document.getElementById('fallback-room-grid'),
      toast: document.getElementById('toast'),
    };
  }

  /* ==========================================================================
     1. 極速隱藏載入畫面與 Toast
     ========================================================================== */
  updateLoading(percent, text) {
    if (this.el.loadingBar) this.el.loadingBar.style.width = `${Math.min(100, percent)}%`;
    if (this.el.loadingText && text) this.el.loadingText.textContent = text;
  }

  hideLoading() {
    if (!this.el.loadingOverlay) return;
    this.el.loadingOverlay.classList.add('fade-out');
    setTimeout(() => {
      this.el.loadingOverlay.classList.add('hidden');
    }, 460);
  }

  showToast(message, duration = 2400) {
    const t = this.el.toast;
    if (!t) return;
    t.textContent = message;
    t.classList.add('toast-visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      t.classList.remove('toast-visible');
    }, duration);
  }

  /* ==========================================================================
     2. 男學生漫遊模式 HUD 與 iPad 多點觸控虛擬搖桿
     ========================================================================== */
  setWalkModeUI(active) {
    this.walkModeActive = Boolean(active);
    if (this.el.btnToggleWalk) {
      this.el.btnToggleWalk.classList.toggle('active', this.walkModeActive);
      this.el.btnToggleWalk.setAttribute('aria-pressed', String(this.walkModeActive));
    }
    if (this.el.walkBtnLabel) {
      this.el.walkBtnLabel.textContent = this.walkModeActive ? '結束漫遊' : '學生漫遊';
    }
    if (this.el.walkHud) {
      this.el.walkHud.classList.toggle('hidden', !this.walkModeActive);
    }
    if (this.el.floorInfoPill) {
      this.el.floorInfoPill.classList.toggle('hidden', this.walkModeActive);
    }
    if (!this.walkModeActive) {
      this.setStudentNearbyRoom(null);
      this.setStudentStairZone(null);
    }
  }

  setWalkFloorLabel(floorId) {
    const names = {
      GF: 'G/F 地下',
      '1F': '1/F 一樓',
      '2F': '2/F 二樓',
      '3F': '3/F 三樓',
      '4F': '4/F 四樓',
      '5F': '5/F 五樓',
      '6F': '6/F 六樓',
      ROOF: '天台 (ROOF)',
    };
    const label = names[floorId] || floorId;
    if (this.el.walkFloorText) {
      const tip =
        floorId === 'ROOF'
          ? '已達天台最高層・可往樓梯落 6/F'
          : floorId === 'GF'
            ? '可往左右兩側樓梯上一層'
            : '可往左右兩側樓梯上落樓層';
      this.el.walkFloorText.textContent = `目前樓層：${label}・${tip}`;
    }
  }

  setStudentStairZone(stairInfo) {
    this.studentStairInfo = stairInfo || null;
    if (!this.el.walkStairBanner) return;
    if (!stairInfo || !this.walkModeActive) {
      this.el.walkStairBanner.classList.add('hidden');
      return;
    }

    this.el.walkStairTitle.textContent = stairInfo.label;
    this.el.walkStairFloor.textContent = stairInfo.floorLabel;
    this.el.btnStairUp.disabled = !stairInfo.canGoUp;
    this.el.btnStairDown.disabled = !stairInfo.canGoDown;
    this.el.btnStairUpLabel.textContent = stairInfo.upLabel;
    this.el.btnStairDownLabel.textContent = stairInfo.downLabel;
    this.el.walkStairBanner.classList.remove('hidden');
  }

  setStudentNearbyRoom(room) {
    this.studentNearbyRoom = room || null;
    if (!this.el.walkRoomBanner) return;
    if (!room || !this.walkModeActive) {
      this.el.walkRoomBanner.classList.add('hidden');
      return;
    }
    this.el.walkRoomName.textContent = room.name;
    this.el.btnWalkInspectRoom.textContent = room.game ? '🎮 查看實景與小遊戲' : '查看用室實景';
    this.el.walkRoomBanner.classList.remove('hidden');
  }

  _bindVirtualJoystick() {
    const pad = this.el.walkJoystick;
    const knob = this.el.walkJoystickKnob;
    if (!pad || !knob) return;

    let activePointerId = null;
    const maxRadius = 36;

    const updateFromClient = (clientX, clientY) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      knob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      this.onJoystickMove(dx / maxRadius, dy / maxRadius);
    };

    const resetStick = () => {
      activePointerId = null;
      knob.style.transform = 'translate3d(0, 0, 0)';
      this.onJoystickMove(0, 0);
    };

    pad.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      activePointerId = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      updateFromClient(e.clientX, e.clientY);
    });

    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.stopPropagation();
      updateFromClient(e.clientX, e.clientY);
    });

    pad.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointerId) return;
      resetStick();
    });

    pad.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== activePointerId) return;
      resetStick();
    });
  }

  /* ==========================================================================
     3. 樓層切換按鈕渲染與更新
     ========================================================================== */
  _renderFloorButtons() {
    this.el.floorButtons.innerHTML = '';
    this.campusData.floors.forEach((floor) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'floor-btn';
      btn.dataset.floorId = floor.id;
      btn.style.setProperty('--floor-accent', floor.accentColor || '#2e8b6f');
      btn.setAttribute('aria-label', floor.fullName);
      btn.innerHTML = `
        <span class="floor-dot"></span>
        <span>${floor.label}</span>
      `;
      btn.addEventListener('click', () => this.onSelectFloor(floor.id));
      this.el.floorButtons.appendChild(btn);
    });
  }

  setActiveFloor(floorId) {
    this.setWalkFloorLabel(floorId);
    if (floorId === 'ROOF') {
      this.el.floorButtons.querySelectorAll('.floor-btn').forEach((btn) => {
        btn.classList.remove('active');
      });
      if (this.el.activeFloorSubtitle) {
        this.el.activeFloorSubtitle.textContent = '天台（太陽能光電板與全景平台・最高層）';
      }
      if (this.el.floorInfoDot) {
        this.el.floorInfoDot.style.backgroundColor = '#0ea5e9';
      }
      if (this.el.floorInfoText) {
        this.el.floorInfoText.textContent = '身處校舍天台（ROOF），可飽覽太陽能板與周邊景致，並從左右樓梯步落 6/F';
      }
      return;
    }

    const floor = this.campusData.floors.find((f) => f.id === floorId) || this.campusData.floors[0];
    this.el.floorButtons.querySelectorAll('.floor-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.floorId === floor.id);
    });

    if (this.el.activeFloorSubtitle) {
      this.el.activeFloorSubtitle.textContent = floor.fullName;
    }
    if (this.el.floorInfoDot) {
      this.el.floorInfoDot.style.backgroundColor = floor.accentColor || '#2e8b6f';
    }
    if (this.el.floorInfoText) {
      this.el.floorInfoText.textContent = floor.summary;
    }
  }

  /* ==========================================================================
     4. 用室資訊卡片與按需載入（On-demand）相片畫廊（附骨架屏）
     ========================================================================== */
  showRoomDetail(room) {
    if (!room) return;
    this.currentRoom = room;
    this.galleryIndex = 0;

    const floor = this.campusData.floors.find((f) => f.id === room.floorId);

    this.el.roomFloorBadge.textContent = floor ? floor.label : room.floorId;
    this.el.roomFloorBadge.style.backgroundColor = floor?.accentColor || '#2e8b6f';
    this.el.roomCodeBadge.textContent = room.code;
    this.el.roomCategoryBadge.textContent = room.categoryLabel || '校園用室';
    this.el.roomTitle.textContent = room.name;
    this.el.roomDescription.textContent = room.description;

    this.el.roomHighlights.innerHTML = '';
    if (room.highlights && room.highlights.length > 0) {
      this.el.roomHighlightsWrap.classList.remove('hidden');
      room.highlights.forEach((tag) => {
        const span = document.createElement('span');
        span.className = 'highlight-chip';
        span.textContent = `✦ ${tag}`;
        this.el.roomHighlights.appendChild(span);
      });
    } else {
      this.el.roomHighlightsWrap.classList.add('hidden');
    }

    this._renderGallery();

    if (room.game && room.game.gameUrl) {
      this.el.roomGameCard.classList.remove('hidden');
      this.el.roomGameSubject.textContent = `🎮 ${room.game.subject || '學科小遊戲'}`;
      this.el.roomGameTitle.textContent = room.game.title;
      this.el.roomGameDesc.textContent = room.game.description || '';
      this.el.btnLaunchGameNewTab.href = room.game.gameUrl;
      if (this.el.btnLaunchGameText) {
        this.el.btnLaunchGameText.textContent =
          room.game.openMode === 'newTab' ? '前往學科小遊戲（新分頁開啟）' : '進入學科小遊戲挑戰';
      }
    } else {
      this.el.roomGameCard.classList.add('hidden');
    }

    this.el.roomSiblings.innerHTML = '';
    const siblings = this.campusData.rooms.filter(
      (r) => r.floorId === room.floorId && r.id !== room.id
    );
    siblings.forEach((sib) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sibling-btn';
      btn.innerHTML = `${this._escapeHtml(sib.name)}${sib.game ? ' <span>🎮</span>' : ''}`;
      btn.addEventListener('click', () => this.onSelectRoom(sib.id));
      this.el.roomSiblings.appendChild(btn);
    });

    this.el.roomPanel.classList.add('open');
    this.el.roomPanel.setAttribute('aria-hidden', 'false');
  }

  hideRoomDetail() {
    this.currentRoom = null;
    this.el.roomPanel.classList.remove('open');
    this.el.roomPanel.setAttribute('aria-hidden', 'true');
  }

  _renderGallery() {
    const photos = this.currentRoom?.photos || [];
    if (photos.length === 0) {
      this.el.galleryWrap.classList.add('hidden');
      return;
    }

    this.el.galleryWrap.classList.remove('hidden');
    const photo = photos[this.galleryIndex] || photos[0];
    const img = this.el.galleryImage;

    // 顯示骨架屏直到該實景相片按需下載完成
    if (this.el.gallerySkeleton) this.el.gallerySkeleton.classList.remove('hidden');
    img.classList.add('loading');

    const finishLoad = () => {
      img.classList.remove('loading');
      if (this.el.gallerySkeleton) this.el.gallerySkeleton.classList.add('hidden');
    };
    img.onload = finishLoad;
    img.onerror = finishLoad;
    img.src = photo.url;
    img.alt = photo.caption || this.currentRoom.name;
    if (img.complete && img.naturalWidth > 0) finishLoad();

    this.el.galleryCaption.textContent = photo.caption || this.currentRoom.name;

    const multi = photos.length > 1;
    this.el.galleryPrev.classList.toggle('hidden', !multi);
    this.el.galleryNext.classList.toggle('hidden', !multi);

    this.el.galleryDots.innerHTML = '';
    if (multi) {
      photos.forEach((_, idx) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = `gallery-dot${idx === this.galleryIndex ? ' active' : ''}`;
        dot.setAttribute('aria-label', `切換至第 ${idx + 1} 張相片`);
        dot.addEventListener('click', () => {
          this.galleryIndex = idx;
          this._renderGallery();
        });
        this.el.galleryDots.appendChild(dot);
      });

      // 【體驗優化】靜默預載下一張實景相片，左右滑動切換零等待
      const nextPhoto = photos[(this.galleryIndex + 1) % photos.length];
      if (nextPhoto?.url && nextPhoto.url !== photo.url) {
        const pre = new Image();
        pre.decoding = 'async';
        pre.src = nextPhoto.url;
      }
    }
  }

  _stepGallery(delta) {
    const photos = this.currentRoom?.photos || [];
    if (photos.length <= 1) return;
    this.galleryIndex = (this.galleryIndex + delta + photos.length) % photos.length;
    this._renderGallery();
  }

  /* ==========================================================================
     5. 用室快速清單抽屜（首次開啟才按需渲染縮圖，不拖慢首屏）
     ========================================================================== */
  openDirectory() {
    if (!this.directoryRendered) {
      this.directoryRendered = true;
      this._renderDirectoryList();
    }
    this.el.directoryBackdrop.classList.remove('hidden');
    this.el.directoryDrawer.classList.add('open');
    this.el.directoryDrawer.setAttribute('aria-hidden', 'false');
    setTimeout(() => this.el.directorySearch.focus(), 220);
  }

  closeDirectory() {
    this.el.directoryBackdrop.classList.add('hidden');
    this.el.directoryDrawer.classList.remove('open');
    this.el.directoryDrawer.setAttribute('aria-hidden', 'true');
  }

  _renderDirectoryList() {
    const q = this.directoryQuery.trim().toLowerCase();
    const filter = this.directoryFilter;

    const matched = this.campusData.rooms.filter((r) => {
      if (filter === 'game' && !r.game) return false;
      if (filter === 'special' && !['special', 'steam', 'arts', 'support'].includes(r.category)) {
        return false;
      }
      if (filter === 'classroom' && r.category !== 'classroom') return false;

      if (!q) return true;
      const haystack = [
        r.name,
        r.code,
        r.floorId,
        r.categoryLabel,
        r.description,
        r.game?.title || '',
        r.game?.subject || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    this.el.directoryList.innerHTML = '';

    if (matched.length === 0) {
      this.el.directoryList.innerHTML = `
        <div class="dir-empty">
          找不到符合「${this._escapeHtml(this.directoryQuery)}」的用室或小遊戲
        </div>
      `;
      return;
    }

    matched.forEach((room) => {
      const floor = this.campusData.floors.find((f) => f.id === room.floorId);
      const thumb = room.photos?.[0]?.url || this.campusData.school.exteriorPhoto;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'dir-card';

      card.innerHTML = `
        <img src="${thumb}" alt="${this._escapeHtml(room.name)}" loading="lazy" class="dir-thumb" />
        <div class="dir-info">
          <div class="dir-top">
            <span class="dir-floor" style="background:${floor?.accentColor || '#2e8b6f'}">${floor?.label || room.floorId}</span>
            <span class="dir-code">${this._escapeHtml(room.code)}</span>
            ${room.game ? '<span class="dir-game-tag">🎮 遊戲</span>' : ''}
          </div>
          <p class="dir-name">${this._escapeHtml(room.name)}</p>
          <p class="dir-desc">${this._escapeHtml(room.game ? room.game.title : room.description)}</p>
        </div>
      `;

      card.addEventListener('click', () => {
        this.closeDirectory();
        this.onSelectRoom(room.id);
      });
      this.el.directoryList.appendChild(card);
    });
  }

  /* ==========================================================================
     6. 學科小遊戲雙模式啟動器（Iframe 內嵌／新分頁開啟）
     ========================================================================== */
  launchRoomGame(room) {
    if (!room?.game?.gameUrl) return;
    const { title, subject, gameUrl, openMode } = room.game;

    if (openMode === 'newTab') {
      window.open(gameUrl, '_blank', 'noopener,noreferrer');
      this.showToast(`已在新分頁開啟「${title}」`);
      return;
    }

    this.el.gameModalSubject.textContent = subject || '學科互動';
    this.el.gameModalTitle.textContent = title;
    this.el.gameModalRoom.textContent = `${room.code} ${room.name}・彩雲聖若瑟小學`;
    this.el.gameModalNewTab.href = gameUrl;

    this.el.gameLoading.classList.remove('hidden');
    this.el.gameModal.classList.remove('hidden');
    this.onGameToggle(true);

    this.el.gameIframe.src = gameUrl;
  }

  closeGameModal() {
    this.el.gameModal.classList.add('hidden');
    this.el.gameIframe.src = 'about:blank';
    this.onGameToggle(false);
  }

  /* ==========================================================================
     7. 相片燈箱、操作指引與柔和多聲部校園輕音樂（Warm Ambient Piano + Celesta）
     ========================================================================== */
  openLightbox() {
    const photo = this.currentRoom?.photos?.[this.galleryIndex];
    if (!photo) return;
    this.el.lightboxImage.src = photo.url;
    this.el.lightboxCaption.textContent = photo.caption || this.currentRoom.name;
    this.el.lightboxModal.classList.remove('hidden');
  }

  closeLightbox() {
    this.el.lightboxModal.classList.add('hidden');
  }

  maybeShowOnboarding() {
    try {
      if (localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1') return;
    } catch {
      // Safari 無痕模式略過
    }
    this.el.onboardingModal.classList.remove('hidden');
  }

  openOnboarding() {
    this.el.onboardingModal.classList.remove('hidden');
  }

  closeOnboarding(remember = true) {
    this.el.onboardingModal.classList.add('hidden');
    if (remember) {
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
      } catch {
        // 忽略儲存錯誤
      }
    }
  }

  _syncBgmIcons() {
    if (!this.el.btnToggleBgm) return;
    this.el.btnToggleBgm.setAttribute('aria-pressed', String(this.bgmEnabled));
    this.el.iconBgmOff.classList.toggle('hidden', this.bgmEnabled);
    this.el.iconBgmOn.classList.toggle('hidden', !this.bgmEnabled);
  }

  /**
   * 依瀏覽器音訊政策，在訪客首次點擊／觸控畫面時柔和自動啟動校園輕音樂
   * （若訪客主動點擊靜音鈕，則尊重選擇不自動重啟）
   */
  _armBgmAutoStart() {
    const tryAutoStart = (e) => {
      if (e.target && this.el.btnToggleBgm && this.el.btnToggleBgm.contains(e.target)) {
        cleanup();
        return;
      }
      if (!this.bgmUserMuted && !this.bgmEnabled) {
        this.bgmEnabled = true;
        this._syncBgmIcons();
        this._startBgm();
      }
      cleanup();
    };
    const cleanup = () => {
      window.removeEventListener('pointerdown', tryAutoStart, true);
      window.removeEventListener('keydown', tryAutoStart, true);
    };
    window.addEventListener('pointerdown', tryAutoStart, { capture: true, passive: true });
    window.addEventListener('keydown', tryAutoStart, { capture: true, passive: true });
  }

  toggleBgm() {
    this.bgmEnabled = !this.bgmEnabled;
    this.bgmUserMuted = !this.bgmEnabled;
    this._syncBgmIcons();

    if (this.bgmEnabled) {
      this._startBgm();
      this.showToast('已開啟柔和校園背景音樂 🎵');
    } else {
      this._stopBgm();
      this.showToast('已靜音 🔇');
    }
  }

  /**
   * 柔和療癒多聲部校園配樂（低通暖色電鋼琴和弦墊音 + 輕柔音樂盒五聲旋律）
   * 若日後放入自訂 `assets/audio/campus-bgm.mp3`，亦可輕鬆改以 Audio 播放。
   */
  _startBgm() {
    this._stopBgm();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const ctx = this.audioCtx;
    const master = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1150;
    filter.Q.value = 0.7;

    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 1.4);

    filter.connect(master);
    master.connect(ctx.destination);
    this.bgmMasterGain = master;
    this.bgmFilter = filter;

    // 溫暖明亮的校園抒情和弦進行（C 大調：Cmaj7 → Am7 → Fmaj7 → G6 → Em7 → Am7 → Dm9 → G7sus4）
    const progression = [
      { bass: 130.81, chord: [261.63, 329.63, 392.0, 493.88], arp: [523.25, 659.25, 783.99, 659.25] },
      { bass: 110.0, chord: [220.0, 261.63, 329.63, 392.0], arp: [523.25, 587.33, 659.25, 523.25] },
      { bass: 174.61, chord: [261.63, 329.63, 349.23, 440.0], arp: [659.25, 783.99, 880.0, 659.25] },
      { bass: 196.0, chord: [246.94, 293.66, 329.63, 392.0], arp: [783.99, 659.25, 587.33, 659.25] },
      { bass: 164.81, chord: [246.94, 293.66, 329.63, 392.0], arp: [659.25, 783.99, 987.77, 783.99] },
      { bass: 110.0, chord: [220.0, 261.63, 329.63, 440.0], arp: [880.0, 783.99, 659.25, 523.25] },
      { bass: 146.83, chord: [261.63, 329.63, 349.23, 440.0], arp: [587.33, 659.25, 783.99, 659.25] },
      { bass: 196.0, chord: [261.63, 293.66, 392.0, 440.0], arp: [659.25, 587.33, 523.25, 587.33] },
    ];

    let barIndex = 0;

    const playVoice = (freq, startAt, duration, peakGain, type = 'sine') => {
      if (!this.bgmEnabled || !this.audioCtx || !this.bgmFilter) return;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startAt);

      env.gain.setValueAtTime(0.0001, startAt);
      env.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.28, duration * 0.2));
      env.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

      osc.connect(env);
      env.connect(this.bgmFilter);
      osc.start(startAt);
      osc.stop(startAt + duration + 0.08);
    };

    const scheduleBar = () => {
      if (!this.bgmEnabled || !this.audioCtx) return;
      const now = ctx.currentTime + 0.06;
      const bar = progression[barIndex % progression.length];
      barIndex += 1;

      // 1. 溫厚低音根音長墊（Warm Pad Bass）
      playVoice(bar.bass, now, 3.7, 0.14, 'sine');

      // 2. 柔和和弦分解電鋼琴（錯開 45ms 營造真人指彈溫度）
      bar.chord.forEach((f, idx) => {
        playVoice(f, now + idx * 0.05, 3.3, 0.065, 'triangle');
      });

      // 3. 輕盈音樂盒旋律點綴（每拍一顆柔音）
      bar.arp.forEach((f, idx) => {
        const beatTime = now + idx * 0.92 + 0.18;
        playVoice(f, beatTime, 1.55, 0.052, 'sine');
        // 極輕微高八度泛音增添水晶溫潤感
        playVoice(f * 2, beatTime + 0.01, 0.7, 0.011, 'sine');
      });
    };

    scheduleBar();
    const timer = setInterval(scheduleBar, 3680);
    this.bgmTimers.push(timer);
  }

  _stopBgm() {
    if (this.bgmAudio) this.bgmAudio.pause();
    this.bgmTimers.forEach((id) => clearInterval(id));
    this.bgmTimers = [];
    if (this.bgmMasterGain && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      try {
        this.bgmMasterGain.gain.cancelScheduledValues(now);
        this.bgmMasterGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } catch {
        // 忽略已關閉之 AudioContext
      }
      this.bgmMasterGain = null;
      this.bgmFilter = null;
    }
  }

  showWebGLFallback() {
    this.hideLoading();
    this.el.webglFallback.classList.remove('hidden');
    this.el.fallbackRoomGrid.innerHTML = '';

    this.campusData.rooms.forEach((room) => {
      const floor = this.campusData.floors.find((f) => f.id === room.floorId);
      const photo = room.photos?.[0]?.url || this.campusData.school.exteriorPhoto;

      const card = document.createElement('article');
      card.className = 'glass-panel fallback-card';
      card.innerHTML = `
        <img src="${photo}" alt="${this._escapeHtml(room.name)}" loading="lazy" />
        <div class="fallback-card-body">
          <div class="dir-top">
            <span class="dir-floor" style="background:${floor?.accentColor || '#2e8b6f'}">${floor?.label || room.floorId}</span>
            <span class="dir-code">${this._escapeHtml(room.code)}</span>
          </div>
          <h3 class="dir-name">${this._escapeHtml(room.name)}</h3>
          <p class="room-desc">${this._escapeHtml(room.description)}</p>
          ${
            room.game
              ? `<button type="button" class="fallback-play-btn">🎮 進入「${this._escapeHtml(room.game.title)}」</button>`
              : ''
          }
        </div>
      `;

      const playBtn = card.querySelector('.fallback-play-btn');
      if (playBtn) {
        playBtn.addEventListener('click', () => this.launchRoomGame(room));
      }
      this.el.fallbackRoomGrid.appendChild(card);
    });
  }

  /* ==========================================================================
     7B. 校園尋寶集章模式（Stamp Rally — 支援 localStorage 持久化與集滿獎勵）
     ========================================================================== */
  _loadStamps() {
    try {
      const raw = localStorage.getItem(STAMP_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      const validIds = new Set(this.stampRooms.map((r) => r.id));
      return new Set(parsed.filter((id) => validIds.has(id)));
    } catch {
      return new Set();
    }
  }

  _saveStamps() {
    try {
      localStorage.setItem(STAMP_STORAGE_KEY, JSON.stringify([...this.collectedStamps]));
    } catch {
      // Safari 無痕模式略過
    }
  }

  collectStampForRoom(room) {
    if (!room || !room.game) return false;
    if (this.collectedStamps.has(room.id)) return false;

    this.collectedStamps.add(room.id);
    this._saveStamps();
    this._updateStampBadge(true);
    this._updateQuestGuide();
    this._playStampChime(this.collectedStamps.size >= this.stampRooms.length);

    const total = this.stampRooms.length;
    const count = this.collectedStamps.size;
    if (count >= total) {
      this.showToast(`🏆 集齊全部 ${total}/${total} 個印章！解鎖「彩雲小小校園大使」榮譽！`, 3600);
    } else {
      this.showToast(`🏅 獲得「${room.name}」學科印章！（${count}/${total}）`, 2800);
    }

    if (this.el.stampModal && !this.el.stampModal.classList.contains('hidden')) {
      this._renderStampGrid();
    }
    return true;
  }

  _updateStampBadge(animate = false) {
    const total = this.stampRooms.length;
    const count = this.collectedStamps.size;
    if (this.el.stampCountPill) {
      this.el.stampCountPill.textContent = `${count}/${total}`;
    }
    if (this.el.btnOpenStamps) {
      this.el.btnOpenStamps.classList.toggle('complete', count >= total && total > 0);
      if (animate) {
        this.el.btnOpenStamps.classList.remove('pulse');
        void this.el.btnOpenStamps.offsetWidth;
        this.el.btnOpenStamps.classList.add('pulse');
      }
    }
  }

  openStampModal() {
    this._renderStampGrid();
    if (this.el.stampModal) {
      this.el.stampModal.classList.remove('hidden');
    }
  }

  closeStampModal() {
    if (this.el.stampModal) {
      this.el.stampModal.classList.add('hidden');
    }
  }

  resetStamps() {
    this.collectedStamps.clear();
    this._saveStamps();
    this._updateStampBadge(false);
    this._updateQuestGuide();
    this._renderStampGrid();
    this.showToast('已重設校園集章紀錄，歡迎重新尋寶！');
  }

  _renderStampGrid() {
    if (!this.el.stampGrid) return;
    const total = this.stampRooms.length;
    const count = this.collectedStamps.size;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;

    if (this.el.stampProgressLabel) {
      this.el.stampProgressLabel.textContent = `收集進度：${count} / ${total} 個學科印章`;
    }
    if (this.el.stampProgressPct) {
      this.el.stampProgressPct.textContent = `${pct}%`;
    }
    if (this.el.stampProgressBar) {
      this.el.stampProgressBar.style.width = `${pct}%`;
    }
    if (this.el.stampCompleteBanner) {
      this.el.stampCompleteBanner.classList.toggle('hidden', count < total || total === 0);
    }

    this.el.stampGrid.innerHTML = '';
    this.stampRooms.forEach((room) => {
      const collected = this.collectedStamps.has(room.id);
      const floor = this.campusData.floors.find((f) => f.id === room.floorId);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `stamp-item${collected ? ' collected' : ''}`;
      item.innerHTML = `
        <span class="stamp-seal" aria-hidden="true">${collected ? '✓' : '★'}</span>
        <div class="stamp-item-body">
          <div class="stamp-item-top">
            <span class="stamp-item-floor" style="background:${floor?.accentColor || '#2e8b6f'}">${floor?.label || room.floorId}</span>
            <span class="stamp-item-status">${collected ? '已集章' : '未探索・點擊前往'}</span>
          </div>
          <p class="stamp-item-name">${this._escapeHtml(room.name)}</p>
          <p class="stamp-item-game">🎮 ${this._escapeHtml(room.game?.title || '')}</p>
        </div>
      `;
      item.addEventListener('click', () => {
        this.closeStampModal();
        this.onSelectRoom(room.id);
      });
      this.el.stampGrid.appendChild(item);
    });
  }

  _playStampChime(isGrandComplete = false) {
    if (!this.bgmEnabled || !this.audioCtx) return;
    const ctx = this.audioCtx;
    const notes = isGrandComplete
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [587.33, 783.99, 1046.5];
    const now = ctx.currentTime + 0.02;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.0001, now + i * 0.09);
      gain.gain.linearRampToValueAtTime(0.08, now + i * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.6);
    });
  }

  /* ==========================================================================
     7C. 資深玩家漫遊增強系統（即時小地圖雷達、尋寶導引、加速跑、近鏡切換）
     ========================================================================== */
  _updateQuestGuide() {
    if (!this.el.walkQuestChip || !this.el.walkQuestText) return;
    const nextRoom = this.stampRooms.find((r) => !this.collectedStamps.has(r.id)) || null;
    this.nextQuestRoom = nextRoom;
    this.el.walkQuestChip.classList.remove('hidden');

    if (!nextRoom) {
      const total = this.stampRooms.length;
      this.el.walkQuestChip.classList.add('complete');
      this.el.walkQuestText.textContent = `🏆 已集齊 ${total}/${total} 印章・彩雲小小校園大使！`;
    } else {
      this.el.walkQuestChip.classList.remove('complete');
      const floor = this.campusData.floors.find((f) => f.id === nextRoom.floorId);
      this.el.walkQuestText.textContent = `下一個未集章：${nextRoom.name}（${floor?.label || nextRoom.floorId}）點擊前往`;
    }
  }

  setSprintUI(active) {
    this.sprintActive = Boolean(active);
    if (this.el.btnWalkSprint) {
      this.el.btnWalkSprint.classList.toggle('active', this.sprintActive);
      this.el.btnWalkSprint.setAttribute('aria-pressed', String(this.sprintActive));
    }
  }

  setWalkCamUI(mode) {
    this.walkCamMode = mode;
    const isClose = mode === 'close';
    if (this.el.btnWalkCam) {
      this.el.btnWalkCam.classList.toggle('active', isClose);
      this.el.btnWalkCam.setAttribute('aria-pressed', String(isClose));
    }
    if (this.el.walkCamLabel) {
      this.el.walkCamLabel.textContent = isClose ? '鳥瞰' : '近鏡';
    }
  }

  renderMinimap({ x, z, yaw, floorId }) {
    const canvas = this.el.minimapCanvas;
    if (!canvas || !this.walkModeActive) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (this.el.minimapFloorTag) {
      this.el.minimapFloorTag.textContent = floorId === 'ROOF' ? '天台雷達' : `${floorId} 雷達`;
    }

    // 座標對應：x ∈ [-18, 20]（G/F 擴大至 [-28, 22]），z ∈ [-10, 16]
    const minX = floorId === 'GF' ? -28 : -16.5;
    const maxX = floorId === 'GF' ? 22 : 19.5;
    const minZ = -9.5;
    const maxZ = floorId === 'GF' ? 16 : 8.5;
    const toPx = (wx) => ((wx - minX) / (maxX - minX)) * (w - 12) + 6;
    const toPy = (wz) => ((wz - minZ) / (maxZ - minZ)) * (h - 12) + 6;

    // 1. 繪製加闊主走廊與當層用室輪廓
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.fillRect(toPx(-15), toPy(-2.0), toPx(18.5) - toPx(-15), toPy(1.68) - toPy(-2.0));

    const floorRooms = this.campusData.rooms.filter((r) => r.floorId === floorId);
    for (const room of floorRooms) {
      const b = room.bounds;
      const rx = toPx(b.x - b.w / 2);
      const ry = toPy(b.z - b.d / 2);
      const rw = Math.max(4, toPx(b.x + b.w / 2) - rx);
      const rh = Math.max(4, toPy(b.z + b.d / 2) - ry);
      ctx.fillStyle = room.game ? 'rgba(245, 158, 11, 0.28)' : 'rgba(46, 139, 111, 0.22)';
      ctx.strokeStyle = 'rgba(26, 77, 62, 0.45)';
      ctx.lineWidth = 1;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);

      // 未集章之學科小遊戲房間標上醒目金色星點
      if (room.game && !this.collectedStamps.has(room.id)) {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(toPx(b.x), toPy(b.z), 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. 繪製左右樓梯綠色標記（ST 2 與 ST 1）
    const stairs =
      floorId === 'ROOF'
        ? [[-11.4, -0.25], [13.5, -0.15]]
        : [[-13.67, -0.45], [16.55, -0.25]];
    ctx.fillStyle = '#10b981';
    for (const [sx, sz] of stairs) {
      ctx.beginPath();
      ctx.arc(toPx(sx), toPy(sz), 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. 繪製男學生即時位置與方向箭頭
    const px = toPx(x);
    const py = toPy(z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-yaw + Math.PI);
    ctx.fillStyle = '#0f766e';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 4.5);
    ctx.lineTo(0, 2);
    ctx.lineTo(-4.5, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /* ==========================================================================
     8. 事件繫結
     ========================================================================== */
  _bindEvents() {
    if (this.el.btnToggleWalk) {
      this.el.btnToggleWalk.addEventListener('click', () => this.onToggleWalkMode());
    }
    if (this.el.btnWalkInspectRoom) {
      this.el.btnWalkInspectRoom.addEventListener('click', () => {
        if (this.studentNearbyRoom) {
          this.onSelectRoom(this.studentNearbyRoom.id);
        }
      });
    }
    if (this.el.walkQuestChip) {
      this.el.walkQuestChip.addEventListener('click', () => {
        if (this.nextQuestRoom) {
          this.onSelectRoom(this.nextQuestRoom.id);
        } else {
          this.openStampModal();
        }
      });
    }
    if (this.el.btnWalkSprint) {
      this.el.btnWalkSprint.addEventListener('click', () => this.onToggleSprint());
    }
    if (this.el.btnWalkCam) {
      this.el.btnWalkCam.addEventListener('click', () => this.onToggleWalkCam());
    }
    if (this.el.btnEmoteWave) {
      this.el.btnEmoteWave.addEventListener('click', () => this.onPlayEmote('wave'));
    }
    if (this.el.btnEmoteJump) {
      this.el.btnEmoteJump.addEventListener('click', () => this.onPlayEmote('jump'));
    }
    if (this.el.btnStairUp) {
      this.el.btnStairUp.addEventListener('click', () => this.onClimbStairs(1));
    }
    if (this.el.btnStairDown) {
      this.el.btnStairDown.addEventListener('click', () => this.onClimbStairs(-1));
    }

    if (this.el.btnOpenStamps) {
      this.el.btnOpenStamps.addEventListener('click', () => this.openStampModal());
    }
    if (this.el.btnCloseStamps) {
      this.el.btnCloseStamps.addEventListener('click', () => this.closeStampModal());
    }
    if (this.el.btnCloseStampsCta) {
      this.el.btnCloseStampsCta.addEventListener('click', () => this.closeStampModal());
    }
    if (this.el.btnResetStamps) {
      this.el.btnResetStamps.addEventListener('click', () => this.resetStamps());
    }
    if (this.el.stampModal) {
      this.el.stampModal.addEventListener('click', (e) => {
        if (e.target === this.el.stampModal) this.closeStampModal();
      });
    }

    this.el.btnOpenDirectory.addEventListener('click', () => this.openDirectory());
    this.el.btnCloseDirectory.addEventListener('click', () => this.closeDirectory());
    this.el.directoryBackdrop.addEventListener('click', () => this.closeDirectory());

    this.el.btnResetCamera.addEventListener('click', () => this.onResetView());
    this.el.btnToggleBgm.addEventListener('click', () => this.toggleBgm());
    this.el.btnOpenHelp.addEventListener('click', () => this.openOnboarding());
    this.el.btnStartTour.addEventListener('click', () => this.closeOnboarding(true));

    this.el.btnCloseRoom.addEventListener('click', () => {
      this.hideRoomDetail();
      this.onCloseRoom();
    });

    this.el.btnShareRoom.addEventListener('click', async () => {
      const shareUrl = window.location.href;
      try {
        await navigator.clipboard.writeText(shareUrl);
        this.showToast('已複製用室連結，可直接貼上至 WhatsApp 分享！');
      } catch {
        this.showToast('請直接複製瀏覽器網址列分享此用室');
      }
    });

    this.el.galleryPrev.addEventListener('click', () => this._stepGallery(-1));
    this.el.galleryNext.addEventListener('click', () => this._stepGallery(1));
    this.el.galleryImage.addEventListener('click', () => this.openLightbox());
    this.el.btnZoomPhoto.addEventListener('click', () => this.openLightbox());

    let touchStartX = 0;
    this.el.galleryWrap.addEventListener(
      'touchstart',
      (e) => {
        touchStartX = e.touches[0].clientX;
      },
      { passive: true }
    );
    this.el.galleryWrap.addEventListener(
      'touchend',
      (e) => {
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) > 40) {
          this._stepGallery(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );

    this.el.btnCloseLightbox.addEventListener('click', () => this.closeLightbox());
    this.el.lightboxModal.addEventListener('click', (e) => {
      if (e.target === this.el.lightboxModal) this.closeLightbox();
    });

    this.el.btnLaunchGame.addEventListener('click', () => {
      this.collectStampForRoom(this.currentRoom);
      this.launchRoomGame(this.currentRoom);
    });
    this.el.btnCloseGame.addEventListener('click', () => this.closeGameModal());
    this.el.gameIframe.addEventListener('load', () => {
      if (this.el.gameIframe.src && this.el.gameIframe.src !== 'about:blank') {
        this.el.gameLoading.classList.add('hidden');
      }
    });

    this.el.directorySearch.addEventListener('input', (e) => {
      this.directoryQuery = e.target.value;
      this._renderDirectoryList();
    });

    this.el.directoryFilters.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.directoryFilter = chip.dataset.filter;
        this.el.directoryFilters
          .querySelectorAll('.filter-chip')
          .forEach((c) => c.classList.toggle('active', c === chip));
        this._renderDirectoryList();
      });
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this.el.lightboxModal.classList.contains('hidden')) {
        this.closeLightbox();
      } else if (!this.el.gameModal.classList.contains('hidden')) {
        this.closeGameModal();
      } else if (this.el.stampModal && !this.el.stampModal.classList.contains('hidden')) {
        this.closeStampModal();
      } else if (this.el.directoryDrawer.classList.contains('open')) {
        this.closeDirectory();
      } else if (this.el.roomPanel.classList.contains('open')) {
        this.hideRoomDetail();
        this.onCloseRoom();
      }
    });
  }

  _escapeHtml(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
