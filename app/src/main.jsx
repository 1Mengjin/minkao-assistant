import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/practice.css';
import App from './App.jsx';

const rootEl = document.getElementById('root');
createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// 注册 PWA 离线缓存 Service Worker（仅在 Web 生产环境及 HTTP(S) 下启用，原生壳内禁用以防缓存阻塞升级）
const isNativeShell = Boolean(
  window.__TAURI_INTERNALS__ ||
  window.Capacitor?.isNativePlatform?.() ||
  window.location.hostname === 'tauri.localhost'
);

if (!isNativeShell && import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:/.test(window.location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
