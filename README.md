<img src="icons/icon128.png" width="72" align="right" alt="QR Open">

# QR Open — 二维码识别并打开链接（Chrome 扩展）

右键网页 / 邮件里的二维码图片 → 识别 → 直接打开链接。也支持在扩展弹窗里拖图、粘贴截图、选文件。

## 安装（开发者模式）

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）
2. 打开右上角「开发者模式」
3. 点「加载已解压的扩展程序」，选择本目录（`I:\Projects\qr-open`）
4. 之后在任何网页的图片上右键 → **「识别二维码并打开」**

## 工作流程

```
右键图片
  └─ contextMenus (contexts: ['image']) 拿到 info.srcUrl
       └─ background service worker
            ├─ fetch(srcUrl) → Blob          （host_permissions: <all_urls>）
            ├─ zxing-wasm 解码（本地 wasm，SW 启动即预热）
            ├─ 第一档：标准对齐图，tryHarder=false（最快）
            └─ 第二档：失败才 tryHarder/tryRotate/tryInvert/tryDownscale
                 ├─ http/https 链接 → chrome.tabs.create 打开新标签
                 └─ 非链接（文本/vCard/WiFi…）→ 通知 + 存入弹窗历史
```

其他细节：

- `blob:` 图片 URL 走 `chrome.scripting.executeScript` 在页面里转成 dataURL 再解码
- 同一 `srcUrl` 结果有内存缓存（最多 100 条），重复识别即出
- 识别过程在标签页图标上显示角标 `…`，成功 `✓`，非链接 `!`，失败 `✗`（2 秒后自动消失）
- 弹窗（点工具栏图标）里显示最近 20 条识别记录，可复制 / 打开

## 目录

```
manifest.json      MV3 清单
background.js      service worker：右键菜单、抓图、解码、打开链接
popup.html/js/css  兜底界面：拖图 / 粘贴 / 选文件 / 历史
decoder/           zxing-wasm（v3.1.9，本地打包，不走 CDN）
icons/             图标
```

## 权限说明

- `contextMenus`：右键菜单
- `<all_urls>`（host_permissions）：后台 fetch 任意域名下的图片（跨域图片必须）
- `notifications`：非链接结果 / 报错提示
- `storage`：历史记录
- `scripting` + `activeTab`：读取页面内 `blob:` 图片

## 更新解码器

zxing-wasm 文件来自 npm 包 `zxing-wasm@3.1.9`：

- `dist/es/share.js` → `decoder/share.js`
- `dist/es/reader/index.js` → `decoder/reader.js`
- `dist/reader/zxing_reader.wasm` → `decoder/zxing_reader.wasm`

⚠️ 拷贝后需把 `decoder/reader.js` 第一行的 `from "../share.js"` 改成 `from "./share.js"`（因为平铺了目录结构），以及 manifest 里保留 `content_security_policy.extension_pages` 的 `'wasm-unsafe-eval'`（MV3 默认 CSP 不允许实例化 wasm）。

## 实测（本机）

- zxing-wasm 解码 150×150 示例二维码：**0.3~0.7ms/次**（热身后）
- 从 `handleImageUrl` 到新标签页打开：**~79ms**（含 fetch 图片）
- 服务 worker 首次唤醒含 wasm 加载：**~18ms**（已提前预热时）

## 测试钩子

`globalThis.__qrOpen = { recognize, decodeBlob, toOpenableLink, handleImageUrl }` 暴露在 service worker 里，方便在 DevTools 里手动调试。
