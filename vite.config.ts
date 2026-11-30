import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';

// 版本号 = 提交日期 + 短哈希，显示在家长设置底部：排查「iPad 上到底是哪一版」。
const gitVersion = () => {
  try { return execSync('git log -1 --format=%cd·%h --date=format:%Y-%m-%d', { encoding: 'utf8' }).trim(); }
  catch { return 'dev'; }
};

export default defineConfig({
  base: '/child-pinyin-app/',
  define: { __APP_VERSION__: JSON.stringify(gitVersion()) },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      // 自己注册（src/pwa.ts）：回前台主动查更新 + 在安全时机重载；不用插件注入的 registerSW.js。
      injectRegister: false,
      manifest: {
        name: '拼音星球',
        short_name: '拼音星球',
        lang: 'zh-CN',
        display: 'fullscreen',
        orientation: 'landscape',
        background_color: '#EAF6FF',
        theme_color: '#4FA8F0',
        start_url: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          // maskable：安全区留白由 icon 背景铺满整块，可作 any + maskable。
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // 预缓存壳 + 音频 + 图标，实现离线可用。
      // mp3 必须在列：拼音发音是预生成音频，漏了断网即无声。
      // skipWaiting/clientsClaim 必须显式开：injectRegister:false 时插件不再替 autoUpdate 打开，
      // 新 SW 会卡在 waiting 永不接管（2026-11 本地验证踩到）。
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2,mp3}'],
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
});
