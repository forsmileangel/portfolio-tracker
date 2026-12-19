# 趨勢 K 線變色轉移包

說明文件是上一層資料夾的《04-趨勢K線變色轉移方法.md》，請先讀它。

| 資料夾 | 內容 |
|---|---|
| `reference/trend-core.js` | 參考實作（從正式程式逐字抽出的計算函式） |
| `fixtures/` | 六份測資（Yahoo 日線回應格式）＋一份小時線 |
| `golden/` | 18 個標準答案檔 |
| `tools/compare.js` | 比對工具 |
| `tools/make-output.js` | 用參考實作產生輸出的範本 |

確認轉移包沒壞（需要 Node.js，不用裝套件）：

```
node tools/make-output.js out
node tools/compare.js golden out
```

最後一行應該是「相同 18 個檔案、不同 0 個、沒有交出來 0 個」。

驗收你自己的實作：產出同名的 18 個檔到一個資料夾，再執行 `node tools/compare.js golden <你的資料夾>`。

測資裡的價格是 2026-12-19 從 Yahoo 抓的公開行情，只用來對答案。
