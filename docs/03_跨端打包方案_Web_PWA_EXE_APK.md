# 跨端打包方案：一套 Web 代码平滑交付 Web / PWA / EXE / APK

> 文档定位：基于本项目现有前端工程 `app/`（Vite 5 + React 18 + 纯静态 JSON 题库 + IndexedDB 本地存储 + `base: './'`），给出**零代码重构**的三阶段跨端分发与打包实操方案。
>
> **工程落地上线状态（已配置就绪）**：
> - Tauri 2 桌面端配置与图标：`app/src-tauri/`（已启用 `tauri-plugin-http` 免 CORS 与简体中文 NSIS 安装向导）
> - Capacitor 7 安卓端配置与自动化脚本：`app/capacitor.config.ts`、`app/assets/`、`app/scripts/prepare-android.mjs`
> - 极简直链下载中心页：`app/public/download.html`（自动匹配 Releases 中的 `.exe` / `.apk`）
> - GitHub Actions 云端一键出包与 Pages 部署：`.github/workflows/release-build.yml`、`.github/workflows/deploy-pages.yml`（详见根目录 `README.md`）

---

## 1. 总体架构：一套源码，四端运行

本平台从第一天即采用「**纯静态前端 + 题库数据分离 + 本地持久化**」架构，无任何服务端数据库依赖，天然适合多端复用同一份 `app/dist/` 构建产物：

```text
app/src/ + app/public/data/
        │
        ▼  npm run build（输出纯静态 app/dist/）
        ├──► 1. Web 静态站 / PWA（零门槛：打开即用，手机与电脑桌面一键“安装”）
        ├──► 2. Tauri 2（Windows 轻量原生 EXE / MSI，~6MB，天然绕过 BYOK CORS）
        └──► 3. Capacitor（Android 原生 APK / AAB，自带原生 HTTP 层绕过 CORS）
```

### 为什么不直接全用一套壳？

- **立即可用（0 分钟成本）**：用 **PWA**，电脑浏览器和手机浏览器直接安装到桌面，完全离线刷题。
- **Windows 桌面版（EXE）**：首选 **Tauri 2**，相比 Electron 体积缩小 15 倍、内存占用低 5 倍，且可通过官方 HTTP 插件让 DeepSeek/硅基流动/通义千问等 BYOK 接口彻底摆脱浏览器 CORS。
- **Android 手机版（APK）**：现阶段首选 **Capacitor**（而非 Tauri 2 Mobile），因为 Capacitor 不要求在 Windows 本机配置复杂的 Rust Android 交叉编译靶标与 NDK 绑定，只需标准 Android Studio / Gradle 即可稳定产出 APK，且内置 `CapacitorHttp` 同样原生免 CORS。

---

## 2. 阶段一：PWA 立即安装（Web / 桌面 / 手机通用）

### 2.1 核心文件配置（已内置于 `app/public/`）

1. **`app/public/manifest.json`**：
   - `display: "standalone"`（隐藏浏览器地址栏，获得原生应用沉浸感）
   - `start_url: "./"`、`scope: "./"`（配合 Vite `base: './'` 支持任意子目录部署）
   - `theme_color: "#1F4E5F"`（青黛主色状态栏）、`background_color: "#FAF9F6"`（宣纸白启动底色）
   - 提供 `192×192` 与 `512×512` 图标（含 `purpose: "any maskable"`）
2. **`app/public/sw.js` 离线缓存策略**：
   - **App Shell（HTML/JS/CSS）**：`Network-First` 或 `Cache-First`（带版本号，如 `fj-exam-v1`），保证断网秒开。
   - **题库与考情 JSON（`./data/**/*.json`）**：`Stale-While-Revalidate`，离线可读已缓存真题，联网后台静默更新。
   - **第三方 AI 接口（所有跨域 POST 请求）**：**严禁拦截缓存**，直接放行，避免流式 SSE 中断或敏感 Key 落入 Cache Storage。

### 2.2 用户安装指南

- **Windows Chrome / Edge**：部署到 HTTPS 站点（如 Cloudflare Pages / GitHub Pages / Vercel）或本地 `npm run preview` 后，点击地址栏右侧「安装应用」图标，即生成独立窗口桌面快捷方式。
- **Android Chrome / Edge**：访问站点 → 右上角菜单 →「添加到主屏幕 / 安装应用」。
- **iOS Safari**：访问站点 → 底部「分享」按钮 →「添加到主屏幕」（需在 `index.html` 中声明 `<meta name="apple-mobile-web-app-capable" content="yes">`）。

---

## 3. 阶段二：Windows 轻量 EXE —— Tauri 2（深度对比 Electron）

### 3.1 Tauri 2 vs Electron 核心对比

| 对比维度 | **Tauri 2（推荐）** | **Electron** | 对本平台的实际影响 |
| :--- | :--- | :--- | :--- |
| **渲染内核** | 复用 Windows 10/11 原生 **WebView2** | 每个安装包内置一整套 Chromium + Node.js | 刷题平台是标准现代 Web 页面，WebView2 兼容性与渲染一致度极高 |
| **安装包体积** | **约 4–10 MB**（含 2026 真题与考情数据包后约 6–12 MB） | **约 95–150 MB** | 方便发给考友、挂在 GitHub Release 或网盘直接下载 |
| **运行时内存** | **约 40–70 MB** | **约 250–450 MB** | 考生常同时开 PDF/网课/浏览器，轻量 EXE 不卡顿 |
| **安全模型** | 默认拒绝权限（Capabilities 白名单）+ Rust 内存安全 | 需手动收紧 `contextIsolation` / `nodeIntegration` | 处理用户 BYOK 密钥与本地文件更安全 |
| **BYOK CORS 处理** | 官方 `@tauri-apps/plugin-http`（Rust `reqwest` 发起请求） | 需通过 IPC 转发到 Node 主进程或放开 webSecurity | Tauri 插件 API 与标准 `fetch` 几乎完全一致，接入成本极低 |
| **构建环境门槛** | 需安装 Rust 工具链 + Visual Studio C++ Build Tools | 仅需 Node.js | 仅在**开发者打包电脑**需要安装一次，最终用户的 EXE 开箱即用 |

### 3.2 推荐目录结构（不侵入现有 `app/src/`）

```text
省考刷题平台/
├── docs/
├── scripts/
└── app/
    ├── dist/                       # Vite 构建产物
    ├── public/
    ├── src/
    ├── package.json
    ├── vite.config.js
    └── src-tauri/                  # Tauri 2 专属目录（按需初始化）
        ├── Cargo.toml
        ├── tauri.conf.json
        ├── capabilities/
        │   └── default.json
        ├── icons/
        └── src/
            ├── main.rs
            └── lib.rs
```

### 3.3 关键配置模板

#### ① `app/src-tauri/tauri.conf.json`

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "福建省考刷题平台",
  "version": "1.0.0",
  "identifier": "com.fujianexam.studio",
  "build": {
    "beforeDevCommand": "npm run dev",
    "devUrl": "http://127.0.0.1:5173",
    "beforeBuildCommand": "npm run build",
    "frontendDist": "../dist"
  },
  "app": {
    "windows": [
      {
        "title": "福建省考刷题平台",
        "width": 1240,
        "height": 820,
        "minWidth": 390,
        "minHeight": 640,
        "resizable": true,
        "center": true
      }
    ],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": ["nsis", "msi"],
    "windows": {
      "webviewInstallMode": { "type": "embedBootstrapper" }
    }
  }
}
```

#### ② 接入 `@tauri-apps/plugin-http` 彻底消除 BYOK CORS

在 `app/src-tauri/capabilities/default.json` 中声明 HTTP 白名单权限（支持 HTTPS 主流模型端点及本地 Ollama）：

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "默认桌面窗口能力与 BYOK 原生 HTTP 放行",
  "windows": ["main"],
  "permissions": [
    "core:default",
    {
      "identifier": "http:default",
      "allow": [
        { "url": "https://**" },
        { "url": "http://localhost:11434/**" },
        { "url": "http://127.0.0.1:11434/**" }
      ]
    }
  ]
}
```

并在 `app/src-tauri/src/lib.rs` 中注册插件：`.plugin(tauri_plugin_http::init())`。

### 3.4 Windows 实操命令清单

```powershell
# 0. 前置环境（仅首次配置打包机）：
#    - 安装 Rustup (https://rustup.rs)
#    - 安装 Visual Studio Build Tools（勾选「使用 C++ 的桌面开发」）
#    - Windows 10/11 通常已自带 Microsoft Edge WebView2

# 1. 进入前端工程目录
cd G:\.工作夹\.创业？\省考相关\省考刷题平台\app

# 2. 安装 Tauri 2 CLI 与官方 HTTP 插件
npm install -D @tauri-apps/cli@^2
npm install @tauri-apps/api@^2 @tauri-apps/plugin-http@^2

# 3. 初始化 src-tauri 目录（按上文 tauri.conf.json 核对 devUrl 与 frontendDist）
npx tauri init

# 4. 在 Rust 侧添加 HTTP 插件依赖
cd src-tauri
cargo add tauri-plugin-http
cd ..

# 5. 桌面端热重载联调
npx tauri dev

# 6. 构建正式 Windows 安装包（NSIS .exe 与 .msi）
npx tauri build
# 产物输出路径：
# app/src-tauri/target/release/bundle/nsis/福建省考刷题平台_1.0.0_x64-setup.exe
# app/src-tauri/target/release/福建省考刷题平台.exe（绿色免安装单文件）
```

---

## 4. 阶段三：Android 安装包 APK —— Capacitor 方案

### 4.1 目录结构

```text
app/
├── dist/
├── capacitor.config.ts             # Capacitor 核心配置
└── android/                        # 原生 Android Gradle 工程（由 CLI 自动生成）
    └── app/build/outputs/apk/
        ├── debug/app-debug.apk     # 自用/测试直接安装
        └── release/app-release.apk # 签名发布版
```

### 4.2 核心配置模板：`app/capacitor.config.ts`

```ts
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fujianexam.studio',
  appName: '福建刷题',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // 关键：启用原生 HTTP 拦截，自动接管 fetch，手机端 BYOK 直连免 CORS
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
```

### 4.3 Android APK 实操命令清单

```powershell
# 0. 前置环境（仅首次配置打包机）：
#    - 安装 JDK 17（或随 Android Studio 内置的 JBR）
#    - 安装 Android Studio（安装 Android SDK Platform 34+ 与 Build-Tools）
#    - 配置环境变量 ANDROID_HOME（如 C:\Users\<用户名>\AppData\Local\Android\Sdk）

# 1. 进入前端目录
cd G:\.工作夹\.创业？\省考相关\省考刷题平台\app

# 2. 安装 Capacitor 核心与 Android 平台包
npm install @capacitor/core @capacitor/android
npm install -D @capacitor/cli

# 3. 初始化配置（会生成 capacitor.config.ts，随后按上文补入 CapacitorHttp）
npx cap init "福建刷题" "com.fujianexam.studio" --web-dir dist

# 4. 生成原生 Android 工程目录
npx cap add android

# 5. 每次前端代码或题库更新后：构建并同步资源到 Android
npm run build
npx cap sync android

# 6A. 方式一（推荐自用）：命令行直接编译 Debug APK，无需打开 IDE
cd android
.\gradlew.bat assembleDebug
# 产物位置：app/android/app/build/outputs/apk/debug/app-debug.apk
# 直接传到手机点击安装即可使用！

# 6B. 方式二（正式公开发布）：用 Android Studio 生成签名 Release APK
cd ..
npx cap open android
# 在 Android Studio 顶部菜单选择：Build -> Generate Signed Bundle / APK -> APK
```

> **手机端联调提示**：启用 `CapacitorHttp` 后，若调用流式 SSE 接口发现某些 Android 机型分片合并为一次性返回，可在 `byok.js` 中自动降级为非流式接收，同样可完整输出结构化批改报告。

---

## 5. 跨端代码兼容检查清单（确保未来零重构）

为保证 `app/` 当前开发的代码未来执行上述命令即可直接出包，开发阶段必须遵守以下 5 条约束：

1. **资源路径一律相对路径**：所有读取静态 JSON 的路径必须写 `./data/papers/index.json`（或基于 `import.meta.env.BASE_URL` 拼接），**严禁**写硬编码根路径 `/data/...`（防止在非根路径或自定义协议加载失败）。
2. **禁止依赖服务器端路由**：前端导航使用内部状态或 Hash 路由，不依赖 Nginx `try_files` 级别的 History API 服务端回退。
3. **底层网络请求可注入**：`byok.js` 内部通过统一的 `resolveFetcher()` 获取 `fetch` 实现——检测 `window.__TAURI_INTERNALS__` 时优先走 Tauri HTTP 插件，其余环境回退全局 `fetch`（Capacitor 启用 `CapacitorHttp` 后会自动透明接管全局 `fetch`）。
4. **移动端安全区适配**：底部 4 Tab 导航栏与沉浸刷题底部操作条必须加上 `padding-bottom: env(safe-area-inset-bottom);`，防止被全面屏手势横条遮挡。
5. **PDF/大文件导入纯本地化**：导入自定义试卷全程在客户端内存完成解析并存入 `IndexedDB`，不依赖任何云端上传接口，确保离线 EXE/APK 同样可用。
