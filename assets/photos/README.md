# 校園用室實景相片資料夾 (`assets/photos/`)

本資料夾存放所有用於 3D 虛擬校園導覽的實景相片（已最佳化為 **WebP** 格式，兼顧高畫質與 iPad／手機快速載入），以及學校標誌與社群分享封面圖。

## 如何替換或新增用室相片

1. **準備相片**：建議將相片寬度壓縮至 `1280px` 左右，並儲存為 `.webp` 格式（亦支援 `.jpg` / `.png`）。
   - 檔名建議使用全英文與連字號（例如 `4f-404-steam-room.webp`），避免中文或空格造成網址編碼問題。
   - 若使用手機拍攝，轉存前請確保已修正 EXIF 旋轉方向。
2. **放入本資料夾**：將相片放入 `assets/photos/`。
3. **更新設定檔**：打開 `data/campusData.json`，找到對應用室的 `photos` 陣列，新增或修改物件：
   ```json
   "photos": [
     {
       "url": "assets/photos/你的新相片.webp",
       "caption": "相片說明文字"
     }
   ]
   ```
4. 儲存後重新整理網頁即可立即生效，無需任何建置（build）步驟。

## 特殊圖片說明

- `cwsj-logo.png`：彩雲聖若瑟小學標誌（顯示於導覽列、載入畫面與 3D 校舍外牆）。
- `og-cover.jpg`：WhatsApp / Facebook 社群分享預覽圖（1200×630）。
- `campus-exterior.webp`：校舍外觀相片。
