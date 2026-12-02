# 決策紀錄

同一個點子下次要做之前，先看這裡，不用重查一次。

---

## 外部參考評估：紅外線站台視域（結論：參考後自己做小的）

**查的日期**：2026-12-02　**要做的**：紅外線（熱像）站台的偵蒐涵蓋圖＋盲區分原因
（地形、低窪、建物、防風林、堤防、地球曲率、鏡頭俯角、扇區外、浪遮），手機 PWA 上算。

### 結論

**參考後自己做小的。** 找到的視域程式不是授權不能用（GPL／AGPL／沒附授權），
就是綁在 ArcGIS、Cesium、VC Map 這類 3D 引擎上，手機 PWA（Leaflet）搬不過來。
演算法本身是教科書級的「沿方位射線、記住目前最大仰角」，不需要套件。

### 看過的候選（GitHub API 搜 `viewshed`、npm 搜 `viewshed`）

| 名稱 | 星數 | 最近更新 | 授權 | 實際在做什麼 | 合不合用 |
|---|---|---|---|---|---|
| [inveneo/RFAnalysisJS](https://github.com/inveneo/RFAnalysisJS) | 19 | 2017-11 | GPL-3.0 | 無線電鏈路的地形剖面 | ✗ GPL、八年沒更新 |
| [lperezmo/viewshed](https://github.com/lperezmo/viewshed) | — | — | AGPL-3.0 | ArcGIS 上的視域 | ✗ AGPL、要 ArcGIS |
| [virtualcitySYSTEMS/map-viewshed](https://github.com/virtualcitySYSTEMS/map-viewshed)（npm `@vcmap/viewshed` 4.1.1） | — | — | MIT | VC Map 3D 引擎的外掛 | ✗ 綁 3D 引擎 |
| npm `cesiumjs-open-sensor` | — | — | — | Cesium 的感測器錐體 | ✗ 綁 Cesium、手機吃不消 |
| [Aiooioo/arcgis-jsapi-viewshed](https://github.com/Aiooioo/arcgis-jsapi-viewshed) 等 | 0–1 | — | 沒附授權 | ArcGIS／展示用 | ✗ 不能抄 |

### 我們要做、它們都沒有的

1. **盲區分原因**：每一塊看不到的地方要講是被什麼擋（山、低窪、建物、樹林、堤防、曲率、俯角、扇區外、浪）。
2. **熱像儀的偵測／辨認／識別距離（DRI）**，再依濕度、霧、雨折減——海邊潮濕對長波紅外線影響很大。
3. **手機上算得動**：Web Worker 算、免金鑰資料、看過的地方離線也能算。

### 資料來源（都免金鑰）

- **地形**：AWS Terrain Tiles（`src/lib/dem.ts`，台灣約 30 公尺網格，屬地表模型 DSM）。
- **建物、樹林、堤防、圍牆**：OpenStreetMap（Overpass，ODbL，畫面要註明 © OpenStreetMap）。
  有 `height` 用 `height`，有樓層數用「樓層 × 3.2 公尺」，都沒有用各類預設（面板可改）。
- **沒用、但評估過的台灣開放資料**：
  - 林業及自然保育署「[全臺保安林分布概略圖](https://data.gov.tw/dataset/9928)」：政府資料開放授權第 1 版，
    可篩出「防風保安林」，但它是**概略圖**（範圍示意），而且要另做下載轉檔管線。
    第一版先用 OSM 樹林；之後若 OSM 漏很多，再用 GitHub Actions 定期抓這份轉成圖磚（比照無人機禁限航區的做法）。
  - 內政部國土測繪中心「三維建物模型」：全國都有，但沒查到正式的開放下載頁與授權條款（只看到成果報告與
    圖資樣本條款），**沒查到就不用**。

### 已知限制（寫在面板的說明裡）

- 地形是 30 公尺網格，小土堤、田埂抓不到；建物、樹林只有 OSM 有畫的才算。
- 高架道路（例如台 61 線）的橋面會擋一段、橋下看得到，這種「懸空障礙」第一版沒算。
- 天候折減是粗估模型（見 `src/lib/irStation.ts` 檔頭），不是廠商的實測值。
