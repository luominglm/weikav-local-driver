// 未连接设备时的欢迎页
import { DEVICE_PROFILES } from '../data/device-profiles.js';
import { ICONS, esc } from '../core/ui.js';

const MODELS = [...new Map(DEVICE_PROFILES.filter((p) => p.transport === 'usb').map((p) => [p.model, p])).values()];

export const WelcomeView = {
  id: 'welcome',
  label: '连接',
  icon: ICONS.plug,
  title: '连接你的维咖键盘',
  subtitle: () => '本地直连 · 无需联网 · 数据只留在本机',
  needsDevice: false,

  render(ctx) {
    const supported = typeof navigator !== 'undefined' && 'hid' in navigator;
    return `
      <div class="welcome">
        ${supported ? '' : `
          <div class="banner warn">
            ${ICONS.warn}
            <div><strong>当前浏览器不支持 WebHID。</strong>请使用 Chrome 或 Edge 打开本驱动（双击 start.bat 会用 Edge 应用窗口启动）。</div>
          </div>`}
        <section class="hero">
          <div class="hero-copy">
            <span class="eyebrow">WEIKAV LOCAL DRIVER</span>
            <h2>一个更顺手的本地驱动，<br/>电量百分比一眼可见。</h2>
            <p class="lead">沿用维咖网页驱动的设备协议，重做了界面与交互：连接更快、信息更清晰，电量刷新克制而准确，并为后续的鼠标、接收器等设备预留了位置。</p>
            <div class="hero-actions">
              <button class="btn primary lg" data-action="pick-device" ${supported ? '' : 'disabled'}>${ICONS.plug}<span>连接键盘设备</span></button>
              <button class="btn ghost lg" data-action="demo">${ICONS.light}<span>先看体验模式</span></button>
            </div>
            <ul class="feature-list">
              <li>${ICONS.battery}<div><strong>电量百分比</strong><span>设备通知即时更新 + 低频兜底轮询（默认 60s，可调 / 可暂停）</span></div></li>
              <li>${ICONS.light}<div><strong>灯效调节</strong><span>32 种灯效，亮度 / 速度 / 方向 / 颜色实时写入</span></div></li>
              <li>${ICONS.keyboard}<div><strong>按键改键</strong><span>可视化键盘，点选按键即可重映射并写入设备</span></div></li>
              <li>${ICONS.layers}<div><strong>板载配置</strong><span>查看 / 切换键盘板载配置位，支持本地命名与快捷键切换同步</span></div></li>
              <li>${ICONS.chip}<div><strong>可扩展设备档案</strong><span>型号注册表 + 电量策略插槽，新增设备只加一条配置</span></div></li>
            </ul>
          </div>
          <div class="hero-art">
            <div class="glow"></div>
            <img src="assets/keyboards/NUT75.png" alt="WEIKAV keyboard" draggable="false"/>
            <div class="chip-float chip-a"><span class="k">电量</span><span class="v">76%</span></div>
            <div class="chip-float chip-b"><span class="k">连接</span><span class="v">USB / 2.4G</span></div>
          </div>
        </section>

        <section class="panel support-panel">
          <div class="panel-head">
            <h3>已收录的型号</h3>
            <span class="muted">按设备 VID / PID 自动识别，同一 PID 多型号时可手动切换</span>
          </div>
          <div class="model-grid">
            ${MODELS.map((m) => `
              <div class="model-card">
                <div class="model-thumb">${m.image ? `<img src="${esc(m.image)}" alt="${esc(m.model)}" loading="lazy"/>` : `<span class="no-art">${esc(m.model)}</span>`}</div>
                <div class="model-meta">
                  <strong>${esc(m.model)}</strong>
                  <span>${m.keyCount} 键 · ${m.transport === 'usb' ? 'USB' : '2.4G'}</span>
                  <code>0x${m.vid.toString(16).toUpperCase().padStart(4, '0')}:0x${m.pid.toString(16).toUpperCase().padStart(4, '0')}</code>
                </div>
              </div>`).join('')}
          </div>
          <p class="hint">${ICONS.info}<span>连接方式：用数据线把键盘接到电脑（或插上 2.4G 接收器），点击「连接键盘设备」，在浏览器弹窗里选中 WEIKAV 设备即可。首次授权后，下次打开会自动重连。</span></p>
        </section>
      </div>`;
  },

  mount(root, ctx) {
    root.onclick = (e) => {
      const act = e.target.closest('[data-action]')?.dataset.action;
      if (act === 'pick-device') ctx.app.openDevicePicker();
      if (act === 'demo') ctx.app.startDemo();
    };
  },
};
