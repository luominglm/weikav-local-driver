// VIA 设备（NUT65 一代 / NUT108）灯效页：qmk_rgblight 全局控制
// 官方 SDK 语义：效果/亮度/速度走 custom [3,2/1/3] 通道；颜色 [12]/[13] 主/次色；保存 [0x09,3]
// 关灯实现：亮度写 0（官方效果表从 id 2 起、无显式关灯命令，亮度 0 语义无歧义）
import { VIA_KEYBOARDS } from '../data/via-keyboards.js';
import { ICONS, esc, toast } from '../core/ui.js';

const hueToRgb = (h, s) => {
  // QMK rgblight hue/sat 0-255 → rgb
  const hp = (h / 255) * 360;
  const sp = s / 255;
  const c = (1 - Math.abs(2 * 0.5 - 1)) * sp;
  const x = c * (1 - Math.abs(((hp / 60) % 2) - 1));
  const m = 0.5 - c / 2;
  const seg = Math.floor(hp / 60) % 6;
  const table = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][seg] || [0, 0, 0];
  return table.map((v) => Math.round((v + m) * 255));
};
const rgbHex = (r, g, b) => '#' + [r, g, b].map((v) => (v || 0).toString(16).padStart(2, '0')).join('').toUpperCase();

const SWATCHES = [
  ['#ff2b2b', '红'], ['#ff8b00', '橙'], ['#ffe600', '黄'], ['#2bff5e', '绿'],
  ['#00c8ff', '青'], ['#3a5bff', '蓝'], ['#b44bff', '紫'], ['#ffffff', '白'],
];

export const ViaLightingView = {
  id: 'lighting',
  label: '灯效',
  icon: ICONS.light,
  title: '灯效',
  subtitle: () => 'VIA 灯效（qmk_rgblight）· 效果 / 颜色 / 亮度 / 速度',
  needsDevice: true,

  render(ctx) {
    const dev = ctx.state.device;
    const viaDef = VIA_KEYBOARDS[dev.profile.viaKey];
    const effects = viaDef?.lighting.effects || [];
    const spd = viaDef?.lighting.speed;
    const lg = viaDef?.lighting.lightness;
    const vl = ctx.state.viaLight || {};
    const off = vl.brightness === 0;
    const color = rgbHex(...hueToRgb(vl.hue, vl.sat));
    return `
      <div class="lighting-grid">
        <section class="panel fx-panel">
          <div class="panel-head">
            <h3>${ICONS.palette}<span>灯效列表</span></h3>
            <div class="fx-head-right">
              <span class="muted">共 <strong>${effects.length + 1}</strong> 项 · 当前 <strong class="accent-text" data-live="vl-cur">${vl.modeName || '—'}</strong></span>
              <button class="light-switch ${off ? '' : 'on'}" data-vl="toggle" role="switch" aria-checked="${!off}" title="灯光开关">
                <i></i><span data-live="vl-switch-label">${off ? '灯光已关' : '灯光已开'}</span>
              </button>
            </div>
          </div>
          <div class="fx-group">
            <div class="fx-group-head"><h4>VIA 内置灯效</h4><span>qmk_rgblight</span><i class="fg-line"></i><span class="fg-count">${effects.length + 1}</span></div>
            <div class="fx-grid">
              <button class="fx-card off-card ${off ? 'selected' : ''}" data-vl-mode="off">
                <span class="fx-name">关闭灯光</span>
                <span class="fx-band is-off"></span>
              </button>
              ${effects.map(([name, id]) => `
                <button class="fx-card ${!off && vl.mode === id ? 'selected' : ''}" data-vl-mode="${id}">
                  <span class="fx-name">${esc(name)}</span>
                  <span class="fx-band ${this._rainbowish(name) ? 'is-rainbow' : ''}" style="--c:${this._bandColor(name)}"></span>
                </button>`).join('')}
            </div>
          </div>
        </section>

        <aside class="panel ctrl-panel">
          <div class="ctrl-top">
            <span class="ctrl-kicker">${ICONS.sliders}<span>效果参数</span></span>
            <span class="sync-status" data-live="vl-sync">${vl.saving ? '写入中…' : '已同步'}</span>
          </div>
          <div class="ctrl-preview">
            <div class="cp-orb ${off ? 'is-solid' : this._rainbowish(vl.modeName) ? 'is-rainbow is-anim' : 'is-solid'}" style="--c:${color};--dur:1.8s"><i></i></div>
            <div class="cp-text">
              <span class="cp-kicker">当前灯效</span>
              <strong class="cp-name" data-live="vl-name">${off ? '灯光已关闭' : esc(vl.modeName || '—')}</strong>
              <div class="cp-tags"><span>VIA 协议</span></div>
            </div>
          </div>
          <div class="ctrl-off" data-live="vl-off" ${off ? '' : 'hidden'}>
            <strong>灯光已关闭</strong>
            <p>点击上方任意灯效即可重新点亮。</p>
          </div>
          <div class="ctrl-block">
            <div class="ctrl-row">
              <label for="vl-color">颜色</label>
              <span class="rgb-text" data-live="vl-color-text">hue ${vl.hue ?? 0} · sat ${vl.sat ?? 0}</span>
            </div>
            <div class="color-line">
              <input type="color" id="vl-color" value="${color}" data-vl="color" aria-label="灯效颜色"/>
              <code data-live="vl-color-hex">${color}</code>
            </div>
            <div class="swatches">
              ${SWATCHES.map(([hex, name]) => `<button class="swatch" style="--sw:${hex}" data-vl-swatch="${hex}" title="${name}" aria-label="${name}"></button>`).join('')}
            </div>
          </div>
          <div class="ctrl-block">
            <div class="ctrl-row">
              <label for="vl-brightness">亮度</label>
              <span class="ctrl-val"><b data-live="vl-brightness-val">${vl.brightness ?? 0}</b><small>/ ${lg?.max ?? 180}</small></span>
            </div>
            <input type="range" id="vl-brightness" min="0" max="${lg?.max ?? 180}" step="${lg?.step || 20}" value="${vl.brightness ?? 0}" data-vl="brightness"/>
          </div>
          <div class="ctrl-block">
            <div class="ctrl-row">
              <label for="vl-speed">速度</label>
              <span class="ctrl-val"><b data-live="vl-speed-val">${vl.speed ?? 0}</b><small>/ ${spd?.max ?? 255}</small></span>
            </div>
            <input type="range" id="vl-speed" min="${spd?.min ?? 51}" max="${spd?.max ?? 255}" step="${spd?.step || 51}" value="${vl.speed ?? spd?.max ?? 255}" data-vl="speed"/>
            <div class="ticks"><span>慢</span><span>快</span></div>
          </div>
        </aside>
      </div>`;
  },

  _rainbowish(name) {
    return /Rainbow|Cycle|Rain|Splash|Beacon|Pinwheel|Spiral|Flow|Fractal|Chevron|Jellybean|Gradient|Band|Reactive/i.test(String(name));
  },
  _bandColor(name) {
    return /Splash|Reactive/i.test(String(name)) ? 'var(--accent, #3a5bff)' : 'transparent';
  },

  async mount(root, ctx) {
    const { state } = ctx;
    const dev = state.device;
    const session = dev.session;
    const viaDef = VIA_KEYBOARDS[dev.profile.viaKey];
    const effects = viaDef?.lighting.effects || [];
    const effectName = (id) => effects.find(([, i]) => i === id)?.[0] || `效果 #${id}`;

    const vl = state.viaLight || (state.viaLight = { mode: null, modeName: '', brightness: 0, speed: 0, hue: 0, sat: 255, saving: false, loading: false });

    /* ----- 写入（带防抖统一 save） ----- */
    let timer = null;
    const persist = (immediate = false) => {
      const run = async () => {
        vl.saving = true;
        paintSync();
        try {
          if (vl.mode !== null) await session.setRGBMode(vl.mode);
          await session.setBrightness(vl.brightness);
          await session.setSpeed(vl.speed);
          await session.setColor(1, vl.hue, vl.sat);
          await session.saveLighting();
          vl.saving = false;
          paintSync();
          toast('ok', '灯效已保存到键盘');
        } catch (err) {
          vl.saving = false;
          paintSync();
          toast('warn', `写入灯效失败：${err?.message || err}`);
        }
      };
      clearTimeout(timer);
      if (immediate) run();
      else timer = setTimeout(run, 600);
      ctx.onDispose(() => clearTimeout(timer));
    };

    const paintSync = () => {
      const el = root.querySelector('[data-live="vl-sync"]');
      if (el) el.textContent = vl.saving ? '写入中…' : '已同步';
    };
    const paintState = () => {
      const off = vl.brightness === 0;
      const sw = root.querySelector('[data-live="vl-switch-label"]');
      if (sw) sw.textContent = off ? '灯光已关' : '灯光已开';
      root.querySelector('[data-vl="toggle"]')?.classList.toggle('on', !off);
      const offBox = root.querySelector('[data-live="vl-off"]');
      if (offBox) offBox.hidden = !off;
      root.querySelectorAll('[data-vl-mode]').forEach((el) => {
        const id = el.dataset.vlMode;
        el.classList.toggle('selected', id === 'off' ? off : (!off && String(vl.mode) === id));
      });
      const cur = root.querySelector('[data-live="vl-cur"]');
      if (cur) cur.textContent = off ? '已关闭' : (vl.modeName || '—');
      const name = root.querySelector('[data-live="vl-name"]');
      if (name) name.textContent = off ? '灯光已关闭' : (vl.modeName || '—');
    };
    const paintColor = () => {
      const color = rgbHex(...hueToRgb(vl.hue, vl.sat));
      const input = root.querySelector('[data-vl="color"]');
      if (input) input.value = color;
      const hex = root.querySelector('[data-live="vl-color-hex"]');
      if (hex) hex.textContent = color;
      const txt = root.querySelector('[data-live="vl-color-text"]');
      if (txt) txt.textContent = `hue ${vl.hue} · sat ${vl.sat}`;
      const orb = root.querySelector('.cp-orb');
      if (orb) orb.style.setProperty('--c', color);
    };

    const selectMode = (mode) => {
      if (mode === 'off') {
        vl._lastMode = vl.mode && vl.brightness > 0 ? vl.mode : vl._lastMode;
        vl._lastBrightness = vl.brightness > 0 ? vl.brightness : vl._lastBrightness;
        vl.brightness = 0;
        paintState();
        persist();
        return;
      }
      vl.mode = +mode;
      vl.modeName = effectName(vl.mode);
      if (vl.brightness === 0) vl.brightness = vl._lastBrightness || viaDef?.lighting.lightness?.max || 180;
      paintState();
      const bInput = root.querySelector('#vl-brightness');
      if (bInput) { bInput.value = vl.brightness; root.querySelector('[data-live="vl-brightness-val"]').textContent = vl.brightness; }
      persist();
    };
    const toggle = () => {
      if (vl.brightness > 0) selectMode('off');
      else {
        vl.brightness = vl._lastBrightness || viaDef?.lighting.lightness?.max || 180;
        if (vl.mode === null) vl.mode = effects[0]?.[1] ?? 0;
        vl.modeName = effectName(vl.mode);
        const bInput = root.querySelector('#vl-brightness');
        if (bInput) { bInput.value = vl.brightness; root.querySelector('[data-live="vl-brightness-val"]').textContent = vl.brightness; }
        paintState();
        persist();
      }
    };

    /* ----- 读取当前状态 ----- */
    const load = async () => {
      try {
        const [mode, brightness, speed, color] = await Promise.all([
          session.getRGBMode(), session.getBrightness(), session.getSpeed(), session.getColor(1),
        ]);
        vl.mode = mode;
        vl.modeName = effectName(mode);
        vl.brightness = brightness;
        vl.speed = speed;
        vl.hue = color.hue;
        vl.sat = color.sat;
        paintState();
        paintColor();
        const b = root.querySelector('#vl-brightness');
        if (b) b.value = vl.brightness;
        const s = root.querySelector('#vl-speed');
        if (s) s.value = vl.speed;
        root.querySelector('[data-live="vl-brightness-val"]').textContent = vl.brightness;
        root.querySelector('[data-live="vl-speed-val"]').textContent = vl.speed;
      } catch (err) {
        toast('warn', `读取灯效状态失败：${err?.message || err}`);
      }
    };

    /* ----- 事件 ----- */
    const onClick = (e) => {
      const mode = e.target.closest('[data-vl-mode]')?.dataset.vlMode;
      if (mode !== undefined && e.target.closest('[data-vl-mode]')) { selectMode(mode); return; }
      if (e.target.closest('[data-vl="toggle"]')) { toggle(); return; }
      const swatch = e.target.closest('[data-vl-swatch]');
      if (swatch) {
        const [r, g, b] = hexToHueSat(swatch.dataset.vlSwatch);
        vl.hue = r; vl.sat = g;
        paintColor();
        persist();
      }
    };
    const hexToHueSat = (hex) => {
      const n = parseInt(hex.slice(1), 16);
      const r = (n >> 16) & 0xff, g = (n >> 8) & 0xff, b = n & 0xff;
      const max = Math.max(r, g, b) || 1, min = Math.min(r, g, b);
      const d = max - min;
      let h = 0;
      if (d) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h = Math.round((h * 60 + 360) % 360);
      }
      const sat = max ? Math.round((d / max) * 255) : 0;
      return [Math.round((h / 360) * 255), sat];
    };
    const onInput = (e) => {
      const t = e.target;
      if (t.dataset.vl === 'brightness') {
        vl.brightness = +t.value;
        root.querySelector('[data-live="vl-brightness-val"]').textContent = vl.brightness;
        paintState();
        persist();
      } else if (t.dataset.vl === 'speed') {
        vl.speed = +t.value;
        root.querySelector('[data-live="vl-speed-val"]').textContent = vl.speed;
        persist();
      } else if (t.dataset.vl === 'color') {
        const [h, s] = hexToHueSat(t.value);
        vl.hue = h; vl.sat = s;
        paintColor();
        persist();
      }
    };
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    ctx.onDispose(() => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      clearTimeout(timer);
    });

    await load();
  },
};
