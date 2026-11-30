// PWA 更新：替代 vite-plugin-pwa 默认注入的 registerSW.js（那个只在冷启动 load 时注册一次）。
//
// iPad 主屏应用的坑（2026-11 实测：二期发布后老设备迟迟不更新）：
//  - 从主屏点开多半是「后台恢复」不是重新导航，浏览器不会去检查 sw.js；
//  - 新版预缓存几 MB，下载中途切走被挂起 → 安装作废，下次从头来。
// 对策：每次回前台 + 每 30 分钟主动 reg.update()；新 SW 接管（autoUpdate = skipWaiting + clientsClaim）
// 后不立刻刷新——孩子可能正在答题——等 App 报告「安全时机」（在星系图上）再整页重载。
// 进度在 localStorage 里实时落盘，重载不丢。

const CHECK_EVERY_MS = 30 * 60 * 1000;

let updateReady = false;
let safeNow = false;

const reload = () => location.reload();

/** App 在「当前可以无损重载」与否变化时调用（星系图且无弹窗 = 安全）。 */
export function setSafeToReload(safe: boolean): void {
  safeNow = safe;
  if (safe && updateReady) reload();
}

export function registerPwa(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  // 首次安装时 controller 为空，clientsClaim 也会触发 controllerchange——那不是「更新」，不该刷新。
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    updateReady = true;
    if (safeNow) reload();
  });

  const base = import.meta.env.BASE_URL;
  navigator.serviceWorker
    .register(`${base}sw.js`, { scope: base })
    .then((reg) => {
      const check = () => { reg.update().catch(() => { /* 离线：下次再查 */ }); };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      window.setInterval(check, CHECK_EVERY_MS);
    })
    .catch(() => { /* 不支持/私密模式：照常在线使用 */ });
}
