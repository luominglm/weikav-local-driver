// 桌面端（Electron）桥：把电量 / 灯光状态同步到系统托盘，并接收托盘菜单指令
// 浏览器环境下 window.weikavNative 不存在，这里全部降级为 no-op。

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function trayColor(s) {
  if (s.charging) return '#1d6fe0';
  if (s.percent === null || s.percent === undefined) return '#64748b';
  if (s.percent <= 15) return '#dc2626';
  if (s.percent <= 35) return '#b45309';
  return '#15803d';
}

/**
 * 在 16px 逻辑尺寸（按 DPI 放大）的透明画布上绘制托盘电量图标：
 * 高对比「有色圆角徽章 + 白色粗体数字」，深浅任务栏都清晰；充电中为蓝色徽章。
 */
export function paintTrayIcon(size, s) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const font = (px) => `900 ${px}px "Segoe UI", "Microsoft YaHei", Arial, sans-serif`;

  const badge = (bg, text, scale) => {
    const m = Math.max(1, Math.round(size * 0.05));
    ctx.fillStyle = bg;
    roundRect(ctx, m, m, size - m * 2, size - m * 2, Math.max(2.5, size * 0.24));
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    const maxW = size - m * 2 - Math.max(1.5, size * 0.10);
    let px = Math.max(6, Math.round(size * scale));
    ctx.font = font(px);
    while (ctx.measureText(text).width > maxW && px > 5) {
      px -= 1;
      ctx.font = font(px);
    }
    // 光学垂直居中（大写数字在 middle 基线略偏上，微调 2%）
    ctx.fillText(text, size / 2, size * 0.52);
  };

  if (!s.connected) {
    badge('#64748b', 'W', 0.7);
    return c;
  }
  const pct = s.percent;
  if (pct === null || pct === undefined) {
    badge('#64748b', '–', 0.8);
    return c;
  }
  const text = String(Math.max(0, Math.min(100, Math.round(pct))));
  badge(trayColor(s), text, text.length >= 3 ? 0.44 : 0.62);
  return c;
}

export function createDesktopBridge(app) {
  const native = typeof window !== 'undefined' ? window.weikavNative : null;
  if (!native) return null;

  let lastIconKey = '';
  let lastImgKey = '';
  let disposed = false;

  const snapshot = () => {
    const dev = app.state.device;
    const b = app.state.battery;
    const nextIn = b.nextPollAt ? Math.max(0, Math.ceil((b.nextPollAt - Date.now()) / 1000)) : null;
    return {
      connected: !!dev,
      model: dev ? dev.profile.model : '',
      demo: dev ? !!dev.demo : false,
      percent: b.percent ?? null,
      charging: !!b.charging,
      paused: !!b.paused,
      nextIn,
      intervalSec: b.intervalSec,
      lightOn: dev && app.state.effect ? app.state.effect.mode !== 0 : null,
    };
  };

  const sync = () => {
    if (disposed || !native) return;
    const s = snapshot();
    try {
      native.reportState(s);
    } catch { /* ignore */ }

    const imgKey = [s.connected, s.percent, s.charging, s.model, s.demo].join('|');
    if (imgKey !== lastImgKey) {
      lastImgKey = imgKey;
      try {
        const dpr = Math.max(1, Math.min(3, Math.round(window.devicePixelRatio || 1)));
        const size = Math.round(16 * dpr);
        const key = `${imgKey}|${size}`;
        if (key !== lastIconKey) {
          lastIconKey = key;
          const canvas = paintTrayIcon(size, s);
          native.setTrayImage(canvas.toDataURL('image/png'));
        }
      } catch (err) {
        console.warn('[native tray icon]', err);
      }
    }
  };

  const onCommand = (cmd) => {
    if (cmd === 'refresh-battery') app.refreshBattery();
    else if (cmd === 'light-off') app.setLightPower(false);
    else if (cmd === 'light-on') app.setLightPower(true);
  };

  const offs = [
    app.bus.on('battery', sync),
    app.bus.on('device', sync),
    app.bus.on('effect', sync),
    app.bus.on('settings', sync),
    native.onCommand(onCommand),
  ];

  return {
    sync,
    dispose() {
      disposed = true;
      for (const off of offs) {
        try { off?.(); } catch { /* ignore */ }
      }
    },
  };
}
