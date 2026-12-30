// VIA 设备（NUT65 一代 / NUT108）改键页：QMK VIA keymap 矩阵读写
// 布局来自 via-keyboards.js（官方专驱 VIA 定义），键码为 16bit QMK keycode
import { VIA_KEYBOARDS } from '../data/via-keyboards.js';
import { KEYCODE_GROUPS, layerOpKeys, describeKeycode, QK, modCombo, layerTap, KC_NO, KC_TRNS } from '../core/via-keycodes.js';
import { ICONS, esc, toast } from '../core/ui.js';

/** VIA 布局键 → 渲染键（过滤堆叠占位键：NUT108 row6 的 21 个占位共享同一坐标） */
function renderKeys(viaDef) {
  const seen = new Set();
  const out = [];
  for (const k of viaDef.layouts.keys) {
    const gk = `${k.x}|${k.y}`;
    if (seen.has(gk)) continue;
    seen.add(gk);
    out.push(k);
  }
  return out;
}

function labelClass(text) {
  const n = [...String(text)].reduce((a, ch) => a + (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
  if (n >= 7) return 'len-7';
  if (n >= 5) return 'len-5';
  if (n === 4) return 'len-4';
  return '';
}

export const ViaKeymapView = {
  id: 'keymap',
  label: '改键',
  icon: ICONS.keyboard,
  title: '改键',
  subtitle: () => 'VIA 层键位 · 点选按键 → 选择新功能 → 写入设备',
  needsDevice: true,

  render(ctx) {
    const dev = ctx.state.device;
    if (!dev) return '';
    const viaDef = VIA_KEYBOARDS[dev.profile.viaKey];
    const layers = dev.info?.layerCount || 1;
    const layerTabs = Array.from({ length: layers }, (_, i) =>
      `<button class="km-layer ${i === 0 ? 'on' : ''}" data-vk-layer="${i}"><span>Layer ${i}</span></button>`).join('');
    return `
      <div class="keymap">
        <div class="panel km-toolbar">
          <div class="km-info">
            <span class="km-title">${esc(dev.profile.model)}</span>
            <span class="km-sub">${viaDef ? `${renderKeys(viaDef).length} 个按键 · ` : ''}VIA 协议 v${(dev.info?.viaProtocol || 0).toString(16)} · ${layers} 层</span>
            <span class="edit-chip" data-live="edit-count">未修改</span>
          </div>
          <div class="km-actions">
            <button class="btn ghost sm" data-vk="reload">${ICONS.refresh}<span>重新读取</span></button>
            <button class="btn ghost sm" data-vk="revert">${ICONS.reset}<span>放弃修改</span></button>
            <button class="btn primary sm" data-vk="write" data-live="write-btn">${ICONS.check}<span>写入设备</span></button>
          </div>
        </div>
        <div class="km-layerbar">${layerTabs}</div>
        <div class="km-main">
          <section class="panel kb-panel">
            <div class="kb-scroll">
              <div class="kb" data-vk-kb style="width:calc(var(--u) * ${viaDef ? viaDef.layouts.width + 1 : 20});height:calc(var(--u) * ${viaDef ? viaDef.layouts.height + 1 : 6})">
                ${viaDef ? renderKeys(viaDef).map((k, i) => this._keyHtml(k, i, k.value)).join('') : ''}
              </div>
            </div>
            <div class="kb-legend">
              <span><i class="lg lg-default"></i>默认映射</span>
              <span><i class="lg lg-custom"></i>已修改</span>
              <span><i class="lg lg-selected"></i>当前选中</span>
              <span class="muted">VIA 设备 · 每层独立键位，写入即时生效</span>
            </div>
          </section>
          <aside class="panel picker-panel" data-vk-picker>
            ${this._pickerEmptyHtml()}
          </aside>
        </div>
      </div>`;
  },

  _keyHtml(k, idx, text) {
    return `<button class="kb-key" data-vk-key="${idx}"
      style="left:calc(var(--u) * ${(k.x + 1).toFixed(3)});top:calc(var(--u) * ${(k.y + 0.5).toFixed(3)});width:calc(var(--u) * ${k.w.toFixed(3)});height:calc(var(--u) * ${k.h.toFixed(3)})"
      title="${esc(k.value)} [r${k.row}c${k.col}]">
      <span class="kb-key-main ${labelClass(text)}">${esc(text)}</span>
      <i class="kb-key-dot"></i>
    </button>`;
  },

  _pickerEmptyHtml() {
    return `
      <div class="picker-empty">
        <div class="pe-ico">${ICONS.keyboard}</div>
        <strong>选择一个按键</strong>
        <p>点击左侧键盘按键，查看当前层映射并改键。修改先暂存，点击「写入设备」下发（QMK keycode，即时生效）。</p>
      </div>`;
  },

  _pickerBodyHtml(km, dev, app) {
    if (km.selected === null || km.selected === undefined) return this._pickerEmptyHtml();
    const kc = km.layers[km.layer][km.selected];
    const info = describeKeycode(kc) || { text: `0x${kc.toString(16).toUpperCase()}`, kind: 'raw' };
    const groups = KEYCODE_GROUPS.map((g) => `
      <div class="kp-group">
        <div class="kp-group-title">${esc(g.title)}</div>
        <div class="kp-keys">${g.keys.map((k) => `
          <button class="kp-key ${kc === k.kc ? 'on' : ''}" data-vk-kc="${k.kc}" ${k.hint ? `title="${esc(k.hint)}"` : ''}>${esc(k.label)}</button>`).join('')}
        </div>
      </div>`).join('');
    const layerOps = layerOpKeys(dev.info?.layerCount || 4).map((k) => `
      <button class="kp-key wide ${kc === k.kc ? 'on' : ''}" data-vk-kc="${k.kc}" title="${esc(k.hint || '')}">${esc(k.label)}</button>`).join('');
    const baseKeys = KEYCODE_GROUPS[0].keys; // 字母作为组合键基础
    const mods = [
      { id: 0x01, label: 'Ctrl' }, { id: 0x02, label: 'Shift' }, { id: 0x04, label: 'Alt' }, { id: 0x08, label: 'Win' },
    ];
    const layersN = dev.info?.layerCount || 4;
    return `
      <div class="picker-body">
        <div class="picker-head">
          <div>
            <div class="ph-name">${esc(dev.profile.model)} · ${esc(km.keys[km.selected]?.value || '')}</div>
            <div class="ph-sub">当前映射：<b>${esc(info.text)}</b>（0x${kc.toString(16).toUpperCase().padStart(4, '0')}）</div>
          </div>
          <button class="btn ghost sm" data-vk-kc="${KC_TRNS}" title="透传：交由下层处理">透传</button>
          <button class="btn ghost sm" data-vk-kc="${KC_NO}" title="禁用该键">禁用</button>
        </div>
        <div class="picker-scroll">
          ${groups}
          <div class="kp-group"><div class="kp-group-title">层切换</div>
            <div class="kp-keys wrap">${layerOps}</div>
          </div>
          <div class="kp-group"><div class="kp-group-title">组合键（修饰 + 字母）</div>
            <div class="kp-combo">
              <div class="kp-modsel">${mods.map((m) => `<label class="kp-mod"><input type="checkbox" data-vk-mod="${m.id}"><span>${m.label}</span></label>`).join('')}</div>
              <div class="kp-keys wrap">${baseKeys.map((k) => `<button class="kp-key" data-vk-combo="${k.kc}">${esc(k.label)}</button>`).join('')}</div>
            </div>
          </div>
          <div class="kp-group"><div class="kp-group-title">LT 切层点击（层 + 字母）</div>
            <div class="kp-combo">
              <div class="kp-modsel">${Array.from({ length: layersN }, (_, l) => `<label class="kp-mod"><input type="radio" name="vk-lt" data-vk-lt-layer="${l}"><span>L${l}</span></label>`).join('')}</div>
              <div class="kp-keys wrap">${baseKeys.map((k) => `<button class="kp-key" data-vk-lt="${k.kc}">${esc(k.label)}</button>`).join('')}</div>
            </div>
          </div>
        </div>
      </div>`;
  },

  async mount(root, ctx) {
    const { app, state } = ctx;
    const dev = state.device;
    const session = dev.session;
    const viaDef = VIA_KEYBOARDS[dev.profile.viaKey];
    const kbEl = () => root.querySelector('[data-vk-kb]');
    const pickerEl = () => root.querySelector('[data-vk-picker]');

    const km = {
      layer: 0,
      layers: null, // layers[层][matrixIdx] keycode
      keys: renderKeys(viaDef), // 渲染键（与 matrixIdx 对应：key.row*cols+key.col）
      cols: viaDef?.matrix.cols || 1,
      rows: viaDef?.matrix.rows || 1,
      base: null,
      edited: new Set(), // `${layer}:${idx}`
      selected: null,
      saving: false,
    };
    const matrixIdxOf = (k) => k.row * km.cols + k.col;

    /* ----- 缩放 ----- */
    const fitKeyboard = () => {
      const kb = kbEl();
      const scroller = root.querySelector('.kb-scroll');
      if (!kb || !scroller) return;
      const u = Math.max(26, Math.min(50, Math.floor((scroller.clientWidth - 12) / (viaDef.layouts.width + 1))));
      kb.style.setProperty('--u', `${u}px`);
    };
    fitKeyboard();
    const ro = ('ResizeObserver' in window) ? new ResizeObserver(fitKeyboard) : null;
    if (ro) ro.observe(root.querySelector('.kb-scroll'));
    ctx.onDispose(() => ro?.disconnect());

    /* ----- 渲染辅助 ----- */
    const keyEl = (layer, idx) => root.querySelector(`.kb-key[data-vk-key="${idx}"]`);
    const keyText = (layer, idx) => {
      const kc = km.layers[layer][idx];
      const info = describeKeycode(kc);
      return info ? info.text : (kc ? `0x${kc.toString(16)}` : '');
    };
    const paintKey = (layer, idx) => {
      const el = keyEl(layer, idx);
      if (!el) return;
      const kc = km.layers[layer][idx];
      const text = keyText(layer, idx);
      const main = el.querySelector('.kb-key-main');
      if (main) {
        main.textContent = text;
        main.className = `kb-key-main ${labelClass(text)}`;
      }
      el.classList.toggle('custom', kc !== km.base[layer][idx]);
      const k = km.keys[idx];
      el.title = `${k.value} [r${k.row}c${k.col}] → ${text || '无'}（L${layer}）`;
    };
    const paintEditCount = () => {
      const chip = root.querySelector('[data-live="edit-count"]');
      if (chip) {
        chip.textContent = km.edited.size ? `已修改 ${km.edited.size} 项` : '未修改';
        chip.classList.toggle('on', km.edited.size > 0);
      }
      const btn = root.querySelector('[data-live="write-btn"]');
      if (btn) btn.disabled = km.edited.size === 0 || km.saving;
      const lbl = btn?.querySelector('span');
      if (lbl) lbl.textContent = km.saving ? '写入中…' : '写入设备';
    };
    const paintPicker = () => {
      const p = pickerEl();
      if (!p) return;
      p.innerHTML = this._pickerBodyHtml(km, dev, ctx.app);
      root.querySelectorAll('.kb-key').forEach((el) => {
        el.classList.toggle('selected', +el.dataset.vkKey === km.selected);
      });
    };
    const paintLayerTabs = () => {
      root.querySelectorAll('.km-layer').forEach((el) => el.classList.toggle('on', +el.dataset.vkLayer === km.layer));
    };
    const selectKey = (idx) => {
      km.selected = idx;
      paintPicker();
    };
    const setKeycode = (kc) => {
      if (km.selected === null || !km.layers) return;
      km.layers[km.layer][km.selected] = kc;
      const ekey = `${km.layer}:${km.selected}`;
      if (kc === km.base[km.layer][km.selected]) km.edited.delete(ekey);
      else km.edited.add(ekey);
      paintKey(km.layer, km.selected);
      paintEditCount();
      paintPicker();
    };

    /* ----- 读取设备键表 ----- */
    const load = async () => {
      const kb = kbEl();
      kb?.classList.add('is-loading');
      try {
        const layers = await session.readMatrix(km.rows, km.cols);
        km.layers = layers;
        km.base = layers.map((a) => a.slice());
        km.edited = new Set();
        km.selected = null;
        km.saving = false;
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(km.layer, +el.dataset.vkKey));
        paintEditCount();
        paintPicker();
      } catch (err) {
        toast('warn', `读取 VIA 键表失败：${err?.message || err}`);
      } finally {
        kb?.classList.remove('is-loading');
      }
    };

    /* ----- 写入（逐键 setKey：只下发修改项） ----- */
    const save = async () => {
      if (!km.edited.size || km.saving) return;
      const total = km.edited.size;
      km.saving = true;
      paintEditCount();
      try {
        let last = 0;
        for (const ekey of km.edited) {
          const [layer, idx] = ekey.split(':').map(Number);
          const k = km.keys[idx];
          const kc = km.layers[layer][idx];
          await session.setKey(layer, k.row, k.col, kc);
          // 串行节奏：防止部分固件对密集命令丢包
          if (Date.now() - last < 8) await new Promise((r) => setTimeout(r, 8));
          last = Date.now();
        }
        km.base = km.layers.map((a) => a.slice());
        km.edited = new Set();
        paintEditCount();
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(km.layer, +el.dataset.vkKey));
        toast('ok', `已写入 ${total} 项键位`);
      } catch (err) {
        toast('warn', `写入失败：${err?.message || err}`);
      } finally {
        km.saving = false;
        paintEditCount();
      }
    };

    /* ----- 事件（委托 + 视图销毁清理） ----- */
    const onClick = (e) => {
      const layer = e.target.closest('.km-layer');
      if (layer) {
        km.layer = +layer.dataset.vkLayer;
        km.selected = null;
        paintLayerTabs();
        root.querySelectorAll('.kb-key').forEach((el2) => paintKey(km.layer, +el2.dataset.vkKey));
        paintPicker();
        return;
      }
      const key = e.target.closest('[data-vk-key]');
      if (key) { selectKey(+key.dataset.vkKey); return; }
      const act = e.target.closest('[data-vk]')?.dataset.vk;
      if (act === 'reload') { load(); return; }
      if (act === 'revert') {
        if (!km.layers) return;
        km.layers = km.base.map((a) => a.slice());
        km.edited = new Set();
        root.querySelectorAll('.kb-key').forEach((el2) => paintKey(km.layer, +el2.dataset.vkKey));
        paintEditCount();
        paintPicker();
        toast('ok', '已放弃修改');
        return;
      }
      if (act === 'write') { save(); return; }
      const kcBtn = e.target.closest('[data-vk-kc]');
      if (kcBtn) { setKeycode(+kcBtn.dataset.vkKc); return; }
      const combo = e.target.closest('[data-vk-combo]');
      if (combo) {
        const mask = [...root.querySelectorAll('[data-vk-mod]:checked')].reduce((a, c) => a | +c.dataset.vkMod, 0);
        if (!mask) { toast('warn', '请先勾选修饰键（Ctrl/Shift/Alt/Win）'); return; }
        setKeycode(modCombo(mask, +combo.dataset.vkCombo));
        return;
      }
      const lt = e.target.closest('[data-vk-lt]');
      if (lt) {
        const layer = root.querySelector('[data-vk-lt-layer]:checked')?.dataset.vkLtLayer;
        if (layer === undefined) { toast('warn', '请先选择 LT 层'); return; }
        setKeycode(layerTap(+layer, +lt.dataset.vkLt));
      }
    };
    root.addEventListener('click', onClick);
    ctx.onDispose(() => root.removeEventListener('click', onClick));

    await load();
  },
};
