# 3D 自訂模型資料夾 (`assets/models/`)

本資料夾預留用於存放日後以 **Blender** 製作並烘焙好光影的 `.glb` / `.gltf` 校舍模型（支援 Draco 幾何壓縮）。

## 如何一鍵切換至自訂 Blender `.glb` 模型

1. 在 Blender 中完成校舍建模與材質烘焙後，匯出為 **glTF Binary (`.glb`)**，建議勾選 **Draco Compression** 以縮小檔案體積（建議單檔小於 10MB 以確保手機與 iPad 流暢載入）。
2. 將檔案放入本資料夾，例如：`assets/models/cwsj-campus.glb`。
3. 打開 `js/scene.js`，搜尋 `loadCustomGLBModel` 函式：
   - 取消該函式內與呼叫處的註解；
   - 將預設程式化生成的幾何校舍群組 `proceduralCampusGroup.visible = false` 隱藏；
   - 傳入模型路徑 `await sceneManager.loadCustomGLBModel('assets/models/cwsj-campus.glb')`。
4. 若 `.glb` 內的樓層節點分別命名為 `Floor_GF`、`Floor_1F` ... `Floor_6F`，即可沿用現有的樓層切換透視與 GSAP 淡出動畫！
