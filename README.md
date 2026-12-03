# 闽考小助手 · 福建省考刷题与考情分析平台

> 题库与界面分离、支持多格式自主导卷、2026 福建真实考情分差定位与选岗、自带 API Key（BYOK）申论 AI 批改。
> 同一套代码支持 **网页版 / PWA**、**Windows 桌面端（Tauri 2 `.exe`）** 与 **Android 手机端（Capacitor 7 `.apk`）**。

---

## 快速上线：3 步云端一键生成 EXE / APK 与直链下载页

你无需在本地折腾 Rust 编译链或 Android Studio，全部由 GitHub Actions 在云端自动打包并生成分享下载页：

### 第 1 步：在 GitHub 新建空仓库并推送本项目

1. 登录 GitHub，点击右上角 **+** → **New repository**，仓库名可填如 `minkao-assistant`（公开仓库免费享有完整 Actions 与 Pages 额度，**不要勾选** Initialize with README）。
2. 在本目录（`G:\.工作夹\.创业？\省考刷题平台`）打开 PowerShell，将下面命令里的 `<你的GitHub用户名>` 和 `<仓库名>` 替换后执行：

```powershell
git init -b main
git add .
git commit -m "init: 闽考小助手全端工程与自动打包配置"
git remote add origin https://github.com/<你的GitHub用户名>/<仓库名>.git
git push -u origin main
```

### 第 2 步：开启 GitHub Pages

1. 进入仓库页面 → **Settings** → 左侧 **Pages**。
2. 在 **Build and deployment → Source** 下拉框中，选择 **GitHub Actions**。

### 第 3 步：一键触发云端出包

1. 进入仓库 **Actions** 标签页，在左侧点击 **「构建并发布 EXE 与 APK」**。
2. 点击右侧 **Run workflow**（默认版本 `v1.0.0`），等待约 6–10 分钟，GitHub Actions 会自动完成：
   - 在 Windows 云端编译出 **NSIS 安装向导版 `.exe`** 与 **绿色免安装便携版 `.exe`**
   - 在 Linux 云端生成并签名 **Android 安装包 `.apk`**
   - 自动创建 **GitHub Release** 并计算 `SHA256SUMS.txt`
   - 自动把 **直链下载中心** 与 **网页版** 部署上线

### 你的永久分享链接

构建完成后，即可直接把下面两个链接发给朋友或放进 B站 / 小红书 / 抖音简介：

- **全端直链下载页（自动识别访客手机/电脑并拉取最新安装包）**：
  `https://<你的GitHub用户名>.github.io/<仓库名>/download.html`
- **免安装网页版 / PWA 立即刷题**：
  `https://<你的GitHub用户名>.github.io/<仓库名>/`

---

## 进阶可选配置：Android 固定发布签名证书

> 首次不配置也能直接生成可安装的签名 APK；但若未来发新版本希望老用户**直接覆盖安装并保留本地刷题记录/错题本**，建议配置一次固定密钥库（Keystore）：

1. 本地生成永久签名文件（仅生成一次，妥善保管文件与密码）：
   ```powershell
   keytool -genkeypair -v -keystore minkao-release.keystore -alias minkao -keyalg RSA -keysize 2048 -validity 10000
   ```
2. 转为 Base64：
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("minkao-release.keystore")) | Set-Clipboard
   ```
3. 打开 GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，添加以下 4 项：
   - `ANDROID_KEYSTORE_BASE64`：剪贴板中的 Base64 字符串
   - `ANDROID_KEYSTORE_PASSWORD`：密钥库密码
   - `ANDROID_KEY_ALIAS`：别名（如 `minkao`）
   - `ANDROID_KEY_PASSWORD`：密钥密码

---

## 本地开发命令（在 `app/` 目录下）

```powershell
npm install            # 安装依赖
npm test               # 运行核心引擎单测（28 项）
npm run dev            # 本地开发预览
npm run build          # 生成静态产物 app/dist/
npm run tauri:build    # 本地构建 Tauri 2 Windows EXE（需已安装 Rust 与 VS C++ Build Tools）
npm run cap:prepare    # 初始化/同步 Capacitor Android 工程到 app/android/
```
