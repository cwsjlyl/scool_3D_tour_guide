/**
 * ============================================================================
 * js/ui.js — 磨砂玻璃介面控制、實景相片畫廊、用室清單與小遊戲 Iframe 播放器
 * ============================================================================
 * 職責：
 * 1. 樓層切換控制面板（Elevator Dock）與狀態同步
 * 2. 用室資訊磨砂玻璃卡片、實景相片輪播畫廊（支援滑動與燈箱放大）
 * 3. 用室快速搜尋與分類篩選側邊抽屜（Directory Drawer）
 * 4. 學科小遊戲全螢幕美化 Iframe 播放器（附載入動畫、返回按鈕與新分頁備用按鈕）
 * 5. 新手手勢操作指引（localStorage 記憶）與背景音樂切換（預留 MP3 音檔接口）
 * 6. WebGL 不支援時之 2D 降級瀏覽介面渲染
 */

const ONBOARDING_STORAGE_KEY = 'cwsj_3d_tour_onboarded_v1';

export class CampusUIController {
  /**
   * @param {Object} options
   * @param {Object} options.campusData - 校園資料 JSON
   * @param {Function} options.onSelectFloor - (floorId) => void
   * @param {Function} options.onSelectRoom - (roomId) => void
   * @param {Function} options.onCloseRoom - () => void
   * @param {Function} options.onResetView - () => void
   * @param {Function} options.onGameToggle - (isOpen) => void（用於開啟遊戲時自動暫停 3D 渲染）
   */
  constructor({
    campusData,
    onSelectFloor,
    onSelectRoom,
    onCloseRoom,
    onResetView,
    onGameToggle,
  }) {
    this.campusData = campusData;
    this.onSelectFloor = onSelectFloor;
    this.onSelectRoom = onSelectRoom;
    this.onCloseRoom = onCloseRoom;
    this.onResetView = onResetView;
    this.onGameToggle = onGameToggle;

    // 畫廊與篩選狀態
    this.currentRoom = null;
    this.galleryIndex = 0;
    this.directoryFilter = 'all';
    this.directoryQuery = '';
    this.toastTimer = null;

    // 背景音樂狀態（支援自訂 MP3 檔案或內建柔和環境音）
    this.bgmEnabled = false;
    this.bgmAudio = null;
    this.audioCtx = null;
    this.chimeTimer = null;

    this._cacheElements();
    this._renderFloorButtons();
    this._renderDirectoryList();
    this._bindEvents();
  }

  _cacheElements() {
    this.el = {
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingBar: document.getElementById('loading-progress-bar'),
      loadingText: document.getElementById('loading-status-text'),

      activeFloorSubtitle: document.getElementById('active-floor-subtitle'),
      floorButtons: document.getElementById('floor-buttons'),
      floorInfoDot: document.getElementById('floor-info-dot'),
      floorInfoText: document.getElementById('floor-info-text'),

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
     1. 載入畫面與 Toast 提示
     ========================================================================== */
  updateLoading(percent, text) {
    if (this.el.loadingBar) this.el.loadingBar.style.width = `${Math.min(100, percent)}%`;
    if (this.el.loadingText && text) this.el.loadingText.textContent = text;
  }

  hideLoading() {
    if (!this.el.loadingOverlay) return;
    this.el.loadingOverlay.classList.add('opacity-0', 'pointer-events-none');
    setTimeout(() => {
      this.el.loadingOverlay.classList.add('hidden');
    }, 650);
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
     2. 樓層切換按鈕渲染與更新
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
     3. 用室資訊磨砂玻璃卡片與實景相片輪播畫廊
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

    // 亮點特色標籤
    this.el.roomHighlights.innerHTML = '';
    if (room.highlights && room.highlights.length > 0) {
      this.el.roomHighlightsWrap.classList.remove('hidden');
      room.highlights.forEach((tag) => {
        const span = document.createElement('span');
        span.className =
          'inline-flex items-center rounded-xl bg-emerald-950/6 px-2.5 py-1 text-xs font-semibold text-slate-700';
        span.textContent = `✦ ${tag}`;
        this.el.roomHighlights.appendChild(span);
      });
    } else {
      this.el.roomHighlightsWrap.classList.add('hidden');
    }

    // 實景相片輪播
    this._renderGallery();

    // 學科互動小遊戲專屬卡片
    if (room.game && room.game.gameUrl) {
      this.el.roomGameCard.classList.remove('hidden');
      this.el.roomGameSubject.textContent = `🎮 ${room.game.subject || '學科小遊戲'}`;
      this.el.roomGameTitle.textContent = room.game.title;
      this.el.roomGameDesc.textContent = room.game.description || '';
      this.el.btnLaunchGameNewTab.href = room.game.gameUrl;
    } else {
      this.el.roomGameCard.classList.add('hidden');
    }

    // 同層其他用室快捷切換
    this.el.roomSiblings.innerHTML = '';
    const siblings = this.campusData.rooms.filter(
      (r) => r.floorId === room.floorId && r.id !== room.id
    );
    siblings.forEach((sib) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'inline-flex items-center gap-1 rounded-xl border border-slate-300/70 bg-white/75 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-800 transition';
      btn.innerHTML = `${sib.name}${sib.game ? ' <span class="text-[10px]">🎮</span>' : ''}`;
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
    this.el.galleryImage.src = photo.url;
    this.el.galleryImage.alt = photo.caption || this.currentRoom.name;
    this.el.galleryCaption.textContent = photo.caption || this.currentRoom.name;

    const multi = photos.length > 1;
    this.el.galleryPrev.classList.toggle('hidden', !multi);
    this.el.galleryNext.classList.toggle('hidden', !multi);

    this.el.galleryDots.innerHTML = '';
    if (multi) {
      photos.forEach((_, idx) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = `h-1.5 rounded-full transition-all ${
          idx === this.galleryIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'
        }`;
        dot.setAttribute('aria-label', `切換至第 ${idx + 1} 張相片`);
        dot.addEventListener('click', () => {
          this.galleryIndex = idx;
          this._renderGallery();
        });
        this.el.galleryDots.appendChild(dot);
      });
    }
  }

  _stepGallery(delta) {
    const photos = this.currentRoom?.photos || [];
    if (photos.length <= 1) return;
    this.galleryIndex = (this.galleryIndex + delta + photos.length) % photos.length;
    this._renderGallery();
  }

  /* ==========================================================================
     4. 用室快速搜尋與分類清單（Directory Drawer）
     ========================================================================== */
  openDirectory() {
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
        <div class="py-12 text-center text-sm text-slate-500">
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
      card.className =
        'w-full flex items-center gap-3 rounded-2xl bg-white/75 p-2.5 text-left border border-white/90 shadow-sm hover:bg-white hover:shadow-md hover:border-emerald-300 transition';

      card.innerHTML = `
        <img src="${thumb}" alt="${this._escapeHtml(room.name)}" loading="lazy" class="h-14 w-16 shrink-0 rounded-xl object-cover bg-slate-200" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 mb-0.5">
            <span class="rounded-md px-1.5 py-0.5 text-[10px] font-extrabold text-white" style="background:${floor?.accentColor || '#2e8b6f'}">${floor?.label || room.floorId}</span>
            <span class="text-[11px] font-semibold text-slate-500 truncate">${this._escapeHtml(room.code)}</span>
            ${room.game ? '<span class="ml-auto shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">🎮 遊戲</span>' : ''}
          </div>
          <p class="truncate text-sm font-bold text-slate-800">${this._escapeHtml(room.name)}</p>
          <p class="truncate text-[11px] text-slate-500">${this._escapeHtml(room.game ? room.game.title : room.description)}</p>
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
     5. 學科小遊戲雙模式啟動器（全螢幕美化 Iframe 或新分頁）
     ========================================================================== */
  launchRoomGame(room) {
    if (!room?.game?.gameUrl) return;
    const { title, subject, gameUrl, openMode } = room.game;

    if (openMode === 'newTab') {
      window.open(gameUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    // 預設 embed 模式：開啟全螢幕美化 Iframe 視窗並通知主程式暫停 3D 渲染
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
    // 釋放 Iframe 記憶體與遊戲音效
    this.el.gameIframe.src = 'about:blank';
    this.onGameToggle(false);
  }

  /* ==========================================================================
     6. 相片燈箱與新手操作指引（localStorage）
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
      // Safari 無痕模式可能停用 localStorage，安全略過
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

  /* ==========================================================================
     7. 背景音樂切換（預留 MP3 接口 + 內建輕柔五聲音階校園風鈴氛圍音）
     ========================================================================== */
  toggleBgm() {
    this.bgmEnabled = !this.bgmEnabled;
    this.el.btnToggleBgm.setAttribute('aria-pressed', String(this.bgmEnabled));
    this.el.iconBgmOff.classList.toggle('hidden', this.bgmEnabled);
    this.el.iconBgmOn.classList.toggle('hidden', !this.bgmEnabled);

    if (this.bgmEnabled) {
      this._startBgm();
      this.showToast('已開啟校園輕音樂 🎵');
    } else {
      this._stopBgm();
      this.showToast('已靜音 🔇');
    }
  }

  _startBgm() {
    // ------------------------------------------------------------------------
    // 【預留背景音樂檔案接口】
    // 如欲使用自訂校園背景音樂，請將 MP3 放至 `assets/audio/campus-bgm.mp3`，
    // 並取消下方 6 行註解即可自動改為循環播放該音檔：
    // ------------------------------------------------------------------------
    /*
    if (!this.bgmAudio) {
      this.bgmAudio = new Audio('assets/audio/campus-bgm.mp3');
      this.bgmAudio.loop = true;
      this.bgmAudio.volume = 0.28;
    }
    this.bgmAudio.play().catch(() => {});
    return;
    */

    // 預設免外部音檔：使用 Web Audio API 輕柔合成溫暖鋼琴風鈴和弦
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.audioCtx) this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

    const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]; // C 大調五聲音階
    let step = 0;

    const playSoftNote = () => {
      if (!this.bgmEnabled || !this.audioCtx) return;
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = notes[step % notes.length];
      step += Math.random() > 0.45 ? 1 : 2;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.04, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 2.25);
    };

    playSoftNote();
    this.chimeTimer = setInterval(playSoftNote, 2400);
  }

  _stopBgm() {
    if (this.bgmAudio) this.bgmAudio.pause();
    if (this.chimeTimer) {
      clearInterval(this.chimeTimer);
      this.chimeTimer = null;
    }
  }

  /* ==========================================================================
     8. WebGL 不支援時之 2D 相容模式渲染
     ========================================================================== */
  showWebGLFallback() {
    this.hideLoading();
    this.el.webglFallback.classList.remove('hidden');
    this.el.fallbackRoomGrid.innerHTML = '';

    this.campusData.rooms.forEach((room) => {
      const floor = this.campusData.floors.find((f) => f.id === room.floorId);
      const photo = room.photos?.[0]?.url || this.campusData.school.exteriorPhoto;

      const card = document.createElement('article');
      card.className = 'glass-panel rounded-2xl overflow-hidden shadow-md flex flex-col';
      card.innerHTML = `
        <img src="${photo}" alt="${this._escapeHtml(room.name)}" loading="lazy" class="aspect-[4/3] w-full object-cover" />
        <div class="p-4 flex-1 flex flex-col">
          <div class="flex items-center gap-1.5 mb-1">
            <span class="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style="background:${floor?.accentColor || '#2e8b6f'}">${floor?.label || room.floorId}</span>
            <span class="text-xs font-semibold text-slate-500">${this._escapeHtml(room.code)}</span>
          </div>
          <h3 class="text-base font-extrabold text-slate-900">${this._escapeHtml(room.name)}</h3>
          <p class="mt-1 text-xs text-slate-600 leading-relaxed flex-1">${this._escapeHtml(room.description)}</p>
          ${
            room.game
              ? `<button type="button" class="fallback-play-btn mt-3 w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition">🎮 進入「${this._escapeHtml(room.game.title)}」</button>`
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
     9. 事件繫結
     ========================================================================== */
  _bindEvents() {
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

    // 複製帶有 Hash 的分享連結（方便直接貼到 WhatsApp）
    this.el.btnShareRoom.addEventListener('click', async () => {
      const shareUrl = window.location.href;
      try {
        await navigator.clipboard.writeText(shareUrl);
        this.showToast('已複製用室連結，可直接貼上至 WhatsApp 分享！');
      } catch {
        this.showToast('請直接複製瀏覽器網址列分享此用室');
      }
    });

    // 畫廊切換與手機滑動手勢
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

    // 燈箱關閉
    this.el.btnCloseLightbox.addEventListener('click', () => this.closeLightbox());
    this.el.lightboxModal.addEventListener('click', (e) => {
      if (e.target === this.el.lightboxModal) this.closeLightbox();
    });

    // 小遊戲啟動與關閉
    this.el.btnLaunchGame.addEventListener('click', () => this.launchRoomGame(this.currentRoom));
    this.el.btnCloseGame.addEventListener('click', () => this.closeGameModal());
    this.el.gameIframe.addEventListener('load', () => {
      if (this.el.gameIframe.src && this.el.gameIframe.src !== 'about:blank') {
        this.el.gameLoading.classList.add('hidden');
      }
    });

    // 搜尋與篩選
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

    // 鍵盤 ESC 快捷關閉彈窗
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this.el.lightboxModal.classList.contains('hidden')) {
        this.closeLightbox();
      } else if (!this.el.gameModal.classList.contains('hidden')) {
        this.closeGameModal();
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
