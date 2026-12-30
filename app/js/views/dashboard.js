// 概览页：设备信息 + 电量环形仪表 + 输入统计
import { ICONS, esc, fmtTime, fmtAgo, fmtPollSec, fmtRemain } from '../core/ui.js';
import { WORK_MODES, activeProfileIndex, maxProfilesOf } from '../core/keyboard-session.js';
import { formatInputCount } from '../core/input-stats.js';

const RING_R = 78;
const RING_C = 2 * Math.PI * RING_R;

const INPUT_TILES = [
  { key: 'today', label: '今日输入', hint: '今天 00:00 起', hot: true },
  { key: 'yesterday', label: '昨天输入', hint: '昨日全天' },
  { key: 'week', label: '本周输入', hint: '周一至今' },
  { key: 'month', label: '本月输入', hint: '本月 1 日起' },
  { key: 'total', label: '总输入', hint: '历史累计' },
];

/** 输入统计卡片的状态文案（依赖数据源：系统级全局监听 / 页面内回退 / 已关闭） */
function inputStatusInfo(app) {
  const mgr = app.inputStats;
  const on = app.settings.inputStatsEnabled !== false;
  const desktop = !!mgr?.isDesktop;
  if (!on) {
    return {
      on: false,
      cls: 'is-off',
      label: '已关闭',
      foot: '输入统计已关闭：不再计数，历史数据保留；打开右上角开关即可继续统计。',
    };
  }
  const source = desktop && mgr?.source !== 'page' ? 'global' : 'page';
  if (source === 'global') {
    return {
      on: true,
      cls: 'is-live',
      label: '系统级监听中',
      foot: '只统计本机键盘按键次数，不记录按了哪些键、不联网上传；退出驱动或关闭开关期间不计数。',
    };
  }
  if (desktop) {
    return {
      on: true,
      cls: 'is-page',
      label: '仅窗口内统计',
      foot: '系统级键盘监听未能启用（可能被安全软件拦截），当前只统计驱动窗口内的按键；重新打开驱动会自动重试。',
    };
  }
  return {
    on: true,
    cls: 'is-page',
    label: '页面内统计',
    foot: '浏览器版只统计当前标签页内的按键；使用桌面版可统计整机键盘输入。',
  };
}

function inputPanelHtml(app) {
  const sum = app.inputStats?.summary() || { today: 0, yesterday: 0, week: 0, month: 0, total: 0 };
  const st = inputStatusInfo(app);
  return `
    <section class="panel input-panel ${st.on ? '' : 'is-off'}" data-live="input-panel">
      <div class="panel-head">
        <h3>${ICONS.keyboard}<span>输入统计</span></h3>
        <div class="input-head">
          <span class="input-state ${st.cls}" data-live="input-state"><i></i><span>${esc(st.label)}</span></span>
          <button class="switch ${st.on ? 'on' : ''}" data-toggle="inputStatsEnabled" role="switch" aria-checked="${st.on}" aria-label="开启或关闭输入统计"><i></i></button>
        </div>
      </div>
      <div class="input-grid">
        ${INPUT_TILES.map((t) => `
          <div class="in-tile${t.hot ? ' is-today' : ''}">
            <span class="in-k">${t.label}</span>
            <strong class="in-v"><span data-live="in-${t.key}">${formatInputCount(sum[t.key])}</span><small>次</small></strong>
            <span class="in-h">${t.hint}</span>
          </div>`).join('')}
      </div>
      <p class="input-foot" data-live="input-foot">${esc(st.foot)}</p>
    </section>`;
}

function levelClass(percent, charging) {
  if (charging) return 'lv-charging';
  if (percent === null || percent === undefined) return 'lv-none';
  if (percent <= 20) return 'lv-low';
  if (percent <= 50) return 'lv-mid';
  return 'lv-good';
}

function ringHtml(percent, charging) {
  const pct = percent === null || percent === undefined ? 0 : Math.max(0, Math.min(100, percent));
  const offset = RING_C * (1 - pct / 100);
  return `
    <svg class="ring" viewBox="0 0 180 180" role="img" aria-label="电量 ${pct}%">
      <defs>
        <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--ring-a)"/>
          <stop offset="100%" stop-color="var(--ring-b)"/>
        </linearGradient>
      </defs>
      <circle class="ring-track" cx="90" cy="90" r="${RING_R}"/>
      <circle class="ring-bar ${levelClass(percent, charging)}" cx="90" cy="90" r="${RING_R}"
        stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"/>
    </svg>`;
}

export const DashboardView = {
  id: 'dashboard',
  label: '概览',
  icon: ICONS.dashboard,
  title: '概览',
  subtitle: () => '设备状态与电量',
  needsDevice: true,

  render(ctx) {
    const { state, settings } = ctx;
    const dev = state.device;
    const b = state.battery;
    const info = dev.info || {};
    const p = dev.profile;
    const ambiguous = state.ambiguous || [];
    const app = ctx.app;
    const cws = app.colorwayList(p);
    const skin = app.skinOf(p);
    const activeCw = skin.colorway;
    // VIA 设备无板载配置概念，maxProfilesOf 依赖私有协议 info 字段，避免无效计算
    const profMax = dev.via ? 0 : maxProfilesOf(info);
    const profCur = dev.via ? 0 : activeProfileIndex(info);
    const profLabel = app.profileName(profCur, p.model);
    const profCustom = profLabel !== `配置 ${profCur + 1}` ? profLabel : '';
    // 部分固件（如 VEGA108 2.4G）把工作模式字节误报为蓝牙，而收录型号均无蓝牙：
    // 上报值与型号档案能力不符时以档案的连接方式为准
    const wmRaw = WORK_MODES[info.workMode] || '';
    const wmTrusted = !!wmRaw && !wmRaw.includes('蓝牙');
    const workLabel = wmTrusted ? wmRaw : (dev.transport === '24g' ? '2.4G 无线' : 'USB 有线');

    return `
      <div class="dash">
        ${dev.demo ? `
          <div class="banner demo">
            ${ICONS.light}
            <div class="grow"><strong>体验模式</strong>：当前连接的是虚拟键盘，界面与真机走同一套协议，数据为模拟值。</div>
            <button class="btn ghost xs" data-demo="charge">${b.charging ? '拔掉电源' : '插入电源'}</button>
            <button class="btn ghost xs" data-demo="-5">电量 -5%</button>
            <button class="btn ghost xs" data-demo="+5">电量 +5%</button>
          </div>` : ''}

        <div class="dash-top">
          <section class="panel device-hero">
            <div class="device-hero-main" data-role="hero-main">
              <div class="device-art ${activeCw ? 'has-colorway' : ''}" data-open-style role="button" tabindex="0" title="点击查看 / 切换键盘配色">
                ${skin.image ? `<img src="${esc(skin.image)}" alt="${esc(p.model)}${activeCw ? ` · ${esc(activeCw.name)}` : ''}" draggable="false"/>` : `<div class="no-art big"><span>${esc(p.model)}</span><small>${p.keyCount} 键</small></div>`}
              </div>
              <div class="device-meta">
                <div class="device-title">
                  <h2>${esc(p.model)}</h2>
                  <span class="tag">${dev.transport === '24g' ? '2.4G 无线' : 'USB 有线'}</span>
                  ${dev.demo ? '<span class="tag tag-demo">体验模式</span>' : ''}
                </div>
                <p class="device-sub">${esc(p.displayName)} · ${p.keyCount} 键布局</p>
                <div class="device-ids">
                  <span class="kv"><span class="k">VID</span><code>0x${(dev.hidDevice.vendorId || p.vid).toString(16).toUpperCase().padStart(4, '0')}</code></span>
                  <span class="kv"><span class="k">PID</span><code>0x${(dev.hidDevice.productId || p.pid).toString(16).toUpperCase().padStart(4, '0')}</code></span>
                  <span class="kv"><span class="k">产品名</span><code title="${esc(dev.hidDevice.productName || '')}">${esc(dev.hidDevice.productName || '—')}</code></span>
                </div>
                ${ambiguous.length > 1 && !dev.demo ? `
                  <div class="model-switch">
                    <label class="k">识别到的型号</label>
                    <select data-model-select>
                      ${ambiguous.map((m) => `<option value="${esc(m.id)}" ${m.id === p.id ? 'selected' : ''}>${esc(m.displayName)} · ${m.keyCount} 键</option>`).join('')}
                    </select>
                    <span class="muted">同一 PID 对应多个型号时，选错会导致按键布局与灯效范围不一致</span>
                  </div>` : ''}
              </div>
            </div>
            <div class="colorway-row">
              <div class="colorway-row-head">
                <span class="colorway-k">${ICONS.palette}<span>键盘配色</span></span>
                <span class="muted">${cws.length ? `读取自维咖官网 · 共 ${cws.length} 款 · 点击切换外观` : '该型号暂无官网配色，当前为默认官方效果图'}</span>
              </div>
              <div class="colorway-list" role="group" aria-label="键盘配色">
                <button class="cw-chip ${activeCw ? '' : 'on'}" data-colorway="default" type="button" aria-pressed="${!activeCw}" title="默认官方效果图">
                  <span class="cw-thumb is-render">${p.image ? `<img src="${esc(p.image)}" alt="默认效果图" draggable="false" loading="lazy"/>` : `<span class="cw-noimg">${esc(p.model)}</span>`}</span>
                  <span class="cw-name">默认外观</span>
                </button>
                ${cws.map((c) => `
                  <button class="cw-chip ${activeCw?.id === c.id ? 'on' : ''}" data-colorway="${esc(c.id)}" type="button" aria-pressed="${activeCw?.id === c.id}" title="${esc(c.name)}">
                    <span class="cw-thumb is-render"><img src="${esc(c.image)}" alt="${esc(c.name)}" draggable="false" loading="lazy"/></span>
                    <span class="cw-name">${esc(c.name)}</span>
                  </button>`).join('')}
              </div>
            </div>
          </section>

          <section class="panel battery-card">
            <div class="panel-head compact">
              <h3>${ICONS.battery}<span>电量</span></h3>
              ${p.capabilities?.battery ? `
              <button class="btn ghost xs" data-action="refresh-battery" ${b.polling ? 'disabled' : ''}>
                ${ICONS.refresh}<span>${b.polling ? '读取中…' : '立即刷新'}</span>
              </button>` : ''}
            </div>
            ${p.capabilities?.battery ? `
            <div class="battery-main">
              <div class="ring-wrap ${levelClass(b.percent, b.charging)}">
                ${ringHtml(b.percent, b.charging)}
                <div class="ring-center">
                  <div class="ring-value"><span data-live="bat-pct">${b.percent === null || b.percent === undefined ? '—' : b.percent}</span><small>%</small></div>
                  <div class="ring-label" data-live="bat-state">${b.percent === null || b.percent === undefined ? '等待读取' : b.charging ? '充电中' : '电池供电'}</div>
                </div>
                ${b.charging ? `<div class="ring-badge">${ICONS.bolt}</div>` : ''}
              </div>
              <div class="battery-side">
                <div class="bat-line"><span class="k">更新方式</span><span class="v" data-live="bat-source">${esc(b.source || '—')}</span></div>
                <div class="bat-line"><span class="k">上次更新</span><span class="v" data-live="bat-updated">${b.lastUpdated ? `${fmtTime(b.lastUpdated)}（${fmtAgo(b.lastUpdated)}）` : '—'}</span></div>
                <div class="bat-line"><span class="k">下次轮询</span><span class="v" data-live="bat-next">${this._nextText(b)}</span></div>
                <div class="bat-line"><span class="k">刷新频率</span><span class="v">${b.paused ? '已暂停' : b.intervalSec > 0 ? `每 ${fmtPollSec(b.intervalSec)}` : '仅手动刷新'}</span></div>
                <div class="bat-links">
                  <button class="link" data-jump="settings">调整电量刷新策略 ${ICONS.arrowRight}</button>
                </div>
              </div>
            </div>` : `
            <div class="battery-main battery-na">
              <p class="muted">${dev.via ? (p.model === 'MAX102'
                ? '有线模式下固件不回报电量；切换到 2.4G 无线模式（插上接收器）即可读取电量。'
                : 'VIA 协议（QMK）未提供电量读取命令，固件也不上报电池信息，故不支持电量显示。') : '该型号暂不支持电量读取。'}</p>
            </div>`}
          </section>
        </div>

        ${inputPanelHtml(app)}

        <div class="stat-grid">
          ${dev.via ? `
          <div class="stat">
            <span class="stat-ico">${ICONS.chip}</span>
            <span class="stat-k">VIA 协议版本</span>
            <strong class="stat-v">0x${(info.viaProtocol || 0).toString(16).toUpperCase().padStart(4, '0')}</strong>
            <span class="stat-h">QMK VIA raw HID · 固件 ${esc(info.productName || p.model)}</span>
          </div>
          <div class="stat">
            <span class="stat-ico">${ICONS.sliders}</span>
            <span class="stat-k">键位层数</span>
            <strong class="stat-v">${info.layerCount ?? '—'} 层</strong>
            <span class="stat-h">矩阵 ${info.matrix ? `${info.matrix.rows}×${info.matrix.cols}` : '—'} · 改键页可分层编辑</span>
          </div>
          <div class="stat">
            <span class="stat-ico">${ICONS.plug}</span>
            <span class="stat-k">工作模式</span>
            <strong class="stat-v">${esc(workLabel)}</strong>
            <span class="stat-h">由连接方式判定</span>
          </div>
          <div class="stat">
            <span class="stat-ico">${ICONS.light}</span>
            <span class="stat-k">灯效指令集</span>
            <strong class="stat-v">QMK RGB</strong>
            <span class="stat-h">qmk_rgblight · VIA 标准</span>
          </div>` : `
          <div class="stat">
            <span class="stat-ico">${ICONS.chip}</span>
            <span class="stat-k">固件版本</span>
            <strong class="stat-v">${esc(info.version || '—')}</strong>
            <span class="stat-h">${info.externalVersionRaw && info.externalVersionRaw !== 0xffff ? `扩展 ${info.externalVersionRaw.toString(16).toUpperCase()}` : '主固件'}</span>
          </div>
          <button class="stat stat-link" data-jump="profiles" type="button" title="打开板载配置">
            <span class="stat-ico">${ICONS.sliders}</span>
            <span class="stat-k">当前配置</span>
            <strong class="stat-v">配置 ${profCur + 1}</strong>
            <span class="stat-h">共 ${profMax} 个板载配置位${profCustom ? ` · ${esc(profCustom)}` : ''} ›</span>
          </button>
          <div class="stat">
            <span class="stat-ico">${ICONS.plug}</span>
            <span class="stat-k">工作模式</span>
            <strong class="stat-v">${esc(workLabel)}</strong>
            <span class="stat-h">${wmTrusted ? '由设备上报' : '固件上报不可靠 · 已按型号档案校正'}</span>
          </div>
          <div class="stat">
            <span class="stat-ico">${ICONS.light}</span>
            <span class="stat-k">灯效指令集</span>
            <strong class="stat-v">V${info.lightingVersion ?? '—'}</strong>
            <span class="stat-h">驱动据此自动适配灯效数据格式</span>
          </div>`}
        </div>

        <div class="quick-grid">
          <button class="quick" data-jump="lighting">
            <span class="quick-ico">${ICONS.light}</span>
            <span class="quick-t"><strong>灯效调节</strong><span>${dev.via ? 'QMK RGB 灯效 · 颜色 / 亮度 / 速度' : '32 种灯效 · 亮度 / 速度 / 颜色'}</span></span>
            ${ICONS.arrowRight}
          </button>
          <button class="quick" data-jump="keymap">
            <span class="quick-ico">${ICONS.keyboard}</span>
            <span class="quick-t"><strong>按键改键</strong><span>${dev.via ? 'VIA 分层键位 · 点选即改' : '可视化布局 · 重映射后写入设备'}</span></span>
            ${ICONS.arrowRight}
          </button>
          ${p.capabilities?.battery ? `
          <button class="quick" data-jump="settings">
            <span class="quick-ico">${ICONS.battery}</span>
            <span class="quick-t"><strong>电量策略</strong><span>${settings.paused ? '轮询已暂停' : `每 ${fmtPollSec(settings.pollSec)}轮询`} · 低电量阈值 ${settings.lowThreshold}%</span></span>
            ${ICONS.arrowRight}
          </button>` : ''}
        </div>

        <section class="panel strategy-panel">
          <div class="panel-head">
            <h3>电量是怎么读取的</h3>
            <span class="muted">克制的轮询 · 不打扰设备</span>
          </div>
          <ol class="steps">
            <li><span class="step-n">1</span><div><strong>连接即读</strong><span>连接时通过设备信息指令（0x10）读取一次电量与充电状态</span></div></li>
            <li><span class="step-n">2</span><div><strong>通知优先</strong><span>键盘插拔电源、休眠唤醒时主动上报（0xFA / 0x02），即时刷新，不产生轮询</span></div></li>
            <li><span class="step-n">3</span><div><strong>低频兜底</strong><span>${b.intervalSec > 0 ? `每 ${fmtPollSec(b.intervalSec)}才补读一次` : '仅连接时读取一次'}；窗口切到后台自动暂停，不可见时不发指令</span></div></li>
            <li><span class="step-n">4</span><div><strong>失败退避</strong><span>设备忙或无响应时指数退避（最长 15 分钟一次），不会连续刷指令</span></div></li>
          </ol>
        </section>
      </div>`;
  },

  _nextText(b) {
    if (b.paused) return '已暂停';
    if (b.intervalSec <= 0) return '仅手动刷新';
    if (b.polling) return '读取中…';
    if (!b.nextPollAt) return '—';
    return fmtRemain((b.nextPollAt - Date.now()) / 1000);
  },

  mount(root, ctx) {
    const { app, bus, state } = ctx;

    const onClick = async (e) => {
      const tog = e.target.closest('[data-toggle="inputStatsEnabled"]');
      if (tog && root.contains(tog)) {
        return app.setInputStatsEnabled(!app.settings.inputStatsEnabled);
      }
      const cw = e.target.closest('[data-colorway]');
      if (cw) {
        const id = cw.dataset.colorway;
        return app.setColorway(state.device?.profile?.model, id === 'default' ? '' : id);
      }
      if (e.target.closest('[data-open-style]')) return app.openColorwayModal?.(state.device?.profile);
      const jump = e.target.closest('[data-jump]')?.dataset.jump;
      if (jump) return app.navigate(jump);
      const act = e.target.closest('[data-action]')?.dataset.action;
      if (act === 'refresh-battery') return app.refreshBattery();
      const demoAct = e.target.closest('[data-demo]')?.dataset.demo;
      if (demoAct) {
        const dev = app.state.device;
        if (!dev?.demo) return;
        const d = dev.hidDevice;
        if (demoAct === 'charge') d.demoSetCharging(!d._info.charging);
        if (demoAct === '-5') d.demoBumpBattery(-5);
        if (demoAct === '+5') d.demoBumpBattery(5);
      }
    };
    const onKey = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!e.target.closest('[data-open-style]')) return;
      e.preventDefault();
      app.openColorwayModal?.(state.device?.profile);
    };
    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKey);
    const onChange = async (e) => {
      const sel = e.target.closest('[data-model-select]');
      if (sel) await app.setProfile(sel.value);
    };
    root.addEventListener('change', onChange);
    ctx.onDispose(() => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('keydown', onKey);
      root.removeEventListener('change', onChange);
    });

    // 电量更新：只改局部 DOM，不重建视图
    const paint = (b) => {
      const pctEl = root.querySelector('[data-live="bat-pct"]');
      if (!pctEl) return; // 已离开概览页
      const dev = state.device;
      if (!dev) return;
      pctEl.textContent = b.percent === null || b.percent === undefined ? '—' : b.percent;
      const stateEl = root.querySelector('[data-live="bat-state"]');
      if (stateEl) stateEl.textContent = b.percent === null || b.percent === undefined ? '等待读取' : b.charging ? '充电中' : '电池供电';
      const srcEl = root.querySelector('[data-live="bat-source"]');
      if (srcEl) srcEl.textContent = b.source || '—';
      const upEl = root.querySelector('[data-live="bat-updated"]');
      if (upEl) upEl.textContent = b.lastUpdated ? `${fmtTime(b.lastUpdated)}（${fmtAgo(b.lastUpdated)}）` : '—';
      const ring = root.querySelector('.ring-bar');
      if (ring) {
        const pct = b.percent === null || b.percent === undefined ? 0 : Math.max(0, Math.min(100, b.percent));
        ring.setAttribute('stroke-dashoffset', (RING_C * (1 - pct / 100)).toFixed(2));
        ring.setAttribute('class', `ring-bar ${levelClass(b.percent, b.charging)}`);
      }
      const wrap = root.querySelector('.ring-wrap');
      if (wrap) {
        ['lv-good', 'lv-mid', 'lv-low', 'lv-charging', 'lv-none'].forEach((c) => wrap.classList.remove(c));
        wrap.classList.add(levelClass(b.percent, b.charging));
        // 充电徽标
        const badge = wrap.querySelector('.ring-badge');
        if (b.charging && !badge) wrap.insertAdjacentHTML('beforeend', `<div class="ring-badge">${ICONS.bolt}</div>`);
        if (!b.charging && badge) badge.remove();
      }
      const refreshBtn = root.querySelector('[data-action="refresh-battery"]');
      if (refreshBtn) {
        refreshBtn.disabled = !!b.polling;
        const lbl = refreshBtn.querySelector('span');
        if (lbl) lbl.textContent = b.polling ? '读取中…' : '立即刷新';
      }
    };

    const paintNext = () => {
      const el = root.querySelector('[data-live="bat-next"]');
      if (el) el.textContent = this._nextText(app.state.battery);
      const upEl = root.querySelector('[data-live="bat-updated"]');
      if (upEl && app.state.battery.lastUpdated) upEl.textContent = `${fmtTime(app.state.battery.lastUpdated)}（${fmtAgo(app.state.battery.lastUpdated)}）`;
    };

    // 输入统计：数字与状态就地刷新（不重建卡片，开关与键盘配色等交互不被打断）
    const paintStats = () => {
      const panel = root.querySelector('[data-live="input-panel"]');
      if (!panel || !app.inputStats) return;
      const sum = app.inputStats.summary();
      for (const t of INPUT_TILES) {
        const el = panel.querySelector(`[data-live="in-${t.key}"]`);
        if (el) el.textContent = formatInputCount(sum[t.key]);
      }
      const st = inputStatusInfo(app);
      panel.classList.toggle('is-off', !st.on);
      const state = panel.querySelector('[data-live="input-state"]');
      if (state) {
        state.className = `input-state ${st.cls}`;
        const lbl = state.querySelector('span');
        if (lbl) lbl.textContent = st.label;
      }
      const foot = panel.querySelector('[data-live="input-foot"]');
      if (foot) foot.textContent = st.foot;
      const sw = panel.querySelector('[data-toggle="inputStatsEnabled"]');
      if (sw) {
        sw.classList.toggle('on', st.on);
        sw.setAttribute('aria-checked', String(st.on));
      }
    };
    ctx.onDispose(bus.on('inputstats', paintStats));
    ctx.onDispose(bus.on('settings', paintStats));

    ctx.onDispose(bus.on('battery', paint));
    const tick = setInterval(paintNext, 1000);
    ctx.onDispose(() => clearInterval(tick));
  },
};
