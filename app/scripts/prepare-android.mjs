/**
 * 初始化并同步 Capacitor Android 原生工程（幂等执行，适用于本地与 GitHub Actions）
 * - 自动添加 android/ 平台目录（若不存在）
 * - 自动生成自适应图标与启动图（@capacitor/assets）
 * - 同步 app/dist 前端构建产物至 Android 工程
 * - 注入版本号（APP_VERSION）、Release 签名配置（环境变量）、明文 HTTP 兼容与宣纸白状态栏样式
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(APP_DIR, 'android');

function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd: APP_DIR, stdio: 'inherit' });
}

function parseSemver(raw) {
  const cleaned = String(raw || '1.0.0').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    return { versionName: '1.0.0', versionCode: 10000 };
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return {
    versionName: `${major}.${minor}.${patch}`,
    versionCode: major * 10000 + minor * 100 + patch,
  };
}

function patchBuildGradle({ versionName, versionCode }) {
  const gradlePath = path.join(ANDROID_DIR, 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) {
    console.warn(`[prepare-android] 未找到 ${gradlePath}，跳过 Gradle 修补`);
    return;
  }

  let content = fs.readFileSync(gradlePath, 'utf8');

  // 1) 更新 versionCode 与 versionName
  content = content
    .replace(/\bversionCode\s+\d+/, `versionCode ${versionCode}`)
    .replace(/\bversionName\s+"[^"]*"/, `versionName "${versionName}"`);

  // 2) 注入环境变量驱动的 signingConfigs.release（仅当尚未注入时）
  const SIGNING_MARKER = '// MINKAO_RELEASE_SIGNING';
  if (!content.includes(SIGNING_MARKER)) {
    const signingBlock = `
    ${SIGNING_MARKER}
    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && !ksPath.trim().isEmpty()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {`;

    content = content.replace(/\n\s*buildTypes\s*\{/, signingBlock);

    content = content.replace(
      /(buildTypes\s*\{[\s\S]*?\brelease\s*\{)/,
      `$1
            if (System.getenv("ANDROID_KEYSTORE_PATH")) {
                signingConfig signingConfigs.release
            }`
    );
  }

  fs.writeFileSync(gradlePath, content, 'utf8');
  console.log(`[prepare-android] 已更新 build.gradle (versionName=${versionName}, versionCode=${versionCode})`);
}

function patchAndroidManifest() {
  const manifestPath = path.join(ANDROID_DIR, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) return;

  let content = fs.readFileSync(manifestPath, 'utf8');
  if (!content.includes('android:usesCleartextTraffic')) {
    content = content.replace(
      /<application\b/,
      '<application\n        android:usesCleartextTraffic="true"'
    );
    fs.writeFileSync(manifestPath, content, 'utf8');
    console.log('[prepare-android] 已为 AndroidManifest.xml 启用 usesCleartextTraffic');
  }
}

function patchStatusBarStyle() {
  const stylesPath = path.join(ANDROID_DIR, 'app', 'src', 'main', 'res', 'values', 'styles.xml');
  if (!fs.existsSync(stylesPath)) return;

  let content = fs.readFileSync(stylesPath, 'utf8');
  const MARKER = '<!-- MINKAO_LIGHT_STATUS_BAR -->';
  if (!content.includes(MARKER)) {
    content = content.replace(
      /(<style[^>]*AppTheme\.NoActionBar[^>]*>)/,
      `$1
        ${MARKER}
        <item name="android:statusBarColor">#FAF9F6</item>
        <item name="android:navigationBarColor">#FAF9F6</item>
        <item name="android:windowLightStatusBar">true</item>`
    );
    fs.writeFileSync(stylesPath, content, 'utf8');
    console.log('[prepare-android] 已注入宣纸白状态栏样式');
  }
}

function main() {
  const distIndex = path.join(APP_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    console.log('[prepare-android] 未检测到 dist/index.html，先执行 npm run build...');
    run('npm run build');
  }

  if (!fs.existsSync(ANDROID_DIR)) {
    run('npx cap add android');
  }

  if (fs.existsSync(path.join(APP_DIR, 'assets', 'icon-only.png'))) {
    run('npx @capacitor/assets generate --android');
  }

  run('npx cap sync android');

  const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
  const verInfo = parseSemver(process.env.APP_VERSION || pkg.version || '1.0.0');

  patchBuildGradle(verInfo);
  patchAndroidManifest();
  patchStatusBarStyle();

  console.log('\n[prepare-android] Capacitor Android 工程准备完成！');
}

main();
