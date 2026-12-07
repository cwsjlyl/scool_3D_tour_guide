# 彩雲聖若瑟小學｜3D 虛擬校園導覽（2026–2027）

以 **Architectural Diorama（微縮建築模型）** 風格打造的零建置 3D 互動校園導覽網頁，專為電腦、手機及學校 iPad 設計，可直接部署至 **GitHub Pages**。

## ✨ 核心特色

- **按 2026–2027 平面圖精準立體化**：完整呈現 G/F 至 6/F 雙翼交錯校舍、標誌性西側樓梯塔校徽與直排校名、有蓋操場、戶外籃球場與綠化山坡。
- **PBR 溫暖日光渲染**：採用 `ACESFilmicToneMapping`、`SRGBColorSpace`、`HemisphereLight` 與 `PCFSoftShadowMap` 軟陰影，營造精緻立體微縮模型質感。
- **分層透視與平滑鏡頭**：點擊任一樓層即以 GSAP 動畫平滑移開上層結構，透視室內平面佈局並飛向最佳視角。
- **混合式視覺體驗**：3D 空間定位＋高清實景相片輪播畫廊（已最佳化為 WebP 並修正 EXIF 方向，支援燈箱放大）。
- **學科互動小遊戲中心（Game Hub）**：無縫串接數學 3D 賽車、STEAM 創客、康雍乾歷史像素、3D 海洋探索、3D 地球探索、英語及常識等互動小遊戲，並支援全螢幕 Iframe 與新分頁雙模式。
- **iPad / Safari 極致效能治理**：限制 `PixelRatio <= 2`、使用 `InstancedMesh` 減少 Draw Calls、防誤觸點擊判定（`< 5px`）以及切換分頁／遊玩小遊戲時自動暫停 3D 渲染。
- **URL Hash 深度分享**：自動同步 `#floor=4F&room=4f-404-steam-room`，並內建 Open Graph 預覽圖方便 WhatsApp 分享。

## 📁 專案結構

```text
scool_3D_tour_guide/
├── index.html               # 主頁面、UI 容器、Open Graph 標籤與 Three.js Import Map
├── css/
│   └── style.css            # 磨砂玻璃（Glassmorphism）樣式、響應式佈局與動效
├── data/
│   └── campusData.json      # 全部樓層、用室座標、文字介紹、相片路徑與小遊戲網址
├── js/
│   ├── main.js              # 應用程式入口、狀態管理、URL Hash 路由與生命週期控制
│   ├── models.js            # 【核心】高細節低多邊形 3D 組件工廠（多組件拼裝 + Geometry Merging + InstancedMesh）
│   ├── scene.js             # Three.js 3D 場景組裝、2048 軟陰影管線、分層動畫與預留 GLB 接口
│   └── ui.js                # 樓層切換、用室卡片、相片畫廊、搜尋清單與小遊戲播放器
└── assets/
    ├── photos/              # 校園實景 WebP 相片、校徽與 OG 封面圖（含操作說明）
    └── models/              # 預留日後替換 Blender 烘焙 .glb 校舍模型（含操作說明）
```

## 🛠️ 日常維護指南（免寫程式）

1. **修改／新增用室或小遊戲網址**：直接編輯 `data/campusData.json` 中的 `rooms` 陣列，修改 `game.gameUrl` 或 `openMode`（`"embed"` / `"newTab"`）即可。
2. **替換實景相片**：將新相片（建議 WebP）放進 `assets/photos/`，並在 `data/campusData.json` 更新對應 `photos` 路徑。
3. **未來升級 Blender `.glb` 模型**：詳見 `assets/models/README.md` 與 `js/scene.js` 內的 `loadCustomGLBModel()` 註解。
4. **自訂背景音樂**：將 MP3 放至 `assets/audio/campus-bgm.mp3`，取消 `js/ui.js` 中 `_startBgm()` 內的註解即可。
