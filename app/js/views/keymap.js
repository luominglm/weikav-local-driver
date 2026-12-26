// 改键页：可视化键盘布局 + 键值选择面板（批量写入设备）
import { KEYCODES } from '../data/keycodes.js';
import { ICONS, esc, toast } from '../core/ui.js';
import { bytesEqual, computeLayout, decodeKey, defaultBytesForKey, encodeKey, splitEntries } from '../core/keymap-codec.js';

const TABS = [
  { id: 'keyboard', label: '基础按键' },
  { id: 'func', label: '功能键' },
  { id: 'media', label: '多媒体' },
  { id: 'mouse', label: '鼠标' },
  { id: 'macro', label: '宏' },
];

function uniqByValue(list) {
  const seen = new Set();
  return list.filter((k) => {
    const key = `${k.page}:${k.value}:${k.param1 || 0}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 视觉宽度：中文按 2 个字符计 */
function visualLen(s) {
  let n = 0;
  for (const ch of String(s)) n += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return n;
}

function labelClass(text) {
  const n = visualLen(text);
  if (n >= 7) return 'len-7';
  if (n >= 5) return 'len-5';
  if (n === 4) return 'len-4';
  return '';
}

/** 取当前固件版本可用的功能键表 */
function funcList(frameVersion) {
  if (frameVersion > 0) return KEYCODES.funcV2;
  // 旧固件的 FUNC 表值域很小，只保留常用项（1-40）
  return KEYCODES.func.filter((k) => k.value <= 40);
}

export const KeymapView = {
  id: 'keymap',
  label: '改键',
  icon: ICONS.keyboard,
  title: '改键',
  subtitle: () => '点选按键 → 选择新功能 → 写入设备',
  needsDevice: true,

  render(ctx) {
    const dev = ctx.state.device;
    if (!dev) return '';
    const layout = computeLayout(dev.profile);
    return `
      <div class="keymap">
        <div class="panel km-toolbar">
          <div class="km-info">
            <span class="km-title">${esc(dev.profile.model)}</span>
            <span class="km-sub">${layout.keys.length} 个按键 · 槽位 0 - 127</span>
            <span class="edit-chip" data-live="edit-count">未修改</span>
          </div>
          <div class="km-actions">
            <button class="btn ghost sm" data-km="reload">${ICONS.refresh}<span>重新读取</span></button>
            <button class="btn ghost sm" data-km="revert">${ICONS.reset}<span>放弃修改</span></button>
            <button class="btn primary sm" data-km="write" data-live="write-btn">${ICONS.check}<span>写入设备</span></button>
          </div>
        </div>

        <div class="km-main">
          <section class="panel kb-panel">
            <div class="kb-scroll">
              <div class="kb" data-kb style="width:calc(var(--u) * ${layout.width});height:calc(var(--u) * ${layout.height})">
                ${layout.keys.map((k) => this._keyHtml(k)).join('')}
              </div>
            </div>
            <div class="kb-legend">
              <span><i class="lg lg-default"></i>默认映射</span>
              <span><i class="lg lg-custom"></i>已修改</span>
              <span><i class="lg lg-selected"></i>当前选中</span>
              <span class="muted">提示：按键右上角小字为物理键位</span>
            </div>
          </section>

          <aside class="panel picker-panel" data-picker>
            ${this._pickerEmptyHtml()}
          </aside>
        </div>
      </div>`;
  },

  _keyHtml(k, info) {
    const main = info ? info.main : k.name;
    const sub = info && info.custom ? k.name : '';
    return `<button class="kb-key ${info?.custom ? 'custom' : ''}" data-slot="${k.value}"
      style="left:calc(var(--u) * ${k.x.toFixed(3)});top:calc(var(--u) * ${k.y.toFixed(3)});width:calc(var(--u) * ${k.w.toFixed(3)});height:calc(var(--u) * ${k.h});"
      title="${esc(k.name)}${info?.custom ? ' → ' + esc(main) : ''}">
      <span class="kb-key-main ${labelClass(main)}">${esc(main)}</span>
      ${sub ? `<span class="kb-key-sub">${esc(sub)}</span>` : ''}
      <i class="kb-key-dot"></i>
    </button>`;
  },

  _pickerEmptyHtml() {
    return `
      <div class="picker-empty">
        <div class="pe-ico">${ICONS.keyboard}</div>
        <strong>选择一个按键</strong>
        <p>点击左侧键盘上的任意按键，查看当前映射并改键。修改会先暂存，确认无误后点击「写入设备」一次性下发。</p>
      </div>`;
  },

  _pickerBodyHtml(state, dev, app) {
    const slot = state.selected;
    if (slot === null || slot === undefined) return this._pickerEmptyHtml();
    const layout = computeLayout(dev.profile);
    const keyInfo = layout.keys.find((k) => k.value === slot) || { name: `#${slot}`, value: slot };
    const frameVersion = state.frameVersion || 0;
    const entry = state.entries[slot];
    const decoded = decodeKey(entry, frameVersion, (id) => app?.macroName?.(id));
    const isEdited = state.edited.has(slot);
    const list = state.cands || [];
    const q = (state.query || '').trim().toLowerCase();
    const shown = q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list;
    const macroEmpty = state.tab === 'macro'
      ? (!state.macroReady ? `<div class="cand-empty">正在读取设备上的快捷指令…</div>`
        : `<div class="cand-empty">设备里还没有快捷指令，请先到「宏」页录制一条</div>`)
      : `<div class="cand-empty">没有匹配的按键</div>`;

    return `
      <div class="picker-head">
        <div class="picker-key">
          <span class="pk-phys">${esc(keyInfo.name)}</span>
          <span class="pk-arrow">${ICONS.arrowRight}</span>
          <span class="pk-cur ${decoded ? 'is-custom' : ''}">${esc(decoded ? decoded.name : keyInfo.name + '（默认）')}</span>
        </div>
        <button class="btn ghost xs" data-pick="default" title="恢复这个键的默认映射">${ICONS.reset}<span>恢复默认</span></button>
      </div>

      <div class="picker-tabs">
        ${TABS.map((t) => `<button class="ptab ${t.id === state.tab ? 'on' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
      </div>
      <div class="picker-search">
        <input type="search" placeholder="搜索按键名称，例如 Win / 音量 / 播放" value="${esc(state.query || '')}" data-pick="search" />
      </div>
      <div class="picker-grid">
        ${shown.length ? shown.map((c, i) => `
          <button class="cand" data-idx="${list.indexOf(c)}" title="${esc(c.name)}">${esc(c.name)}</button>`).join('') : macroEmpty}
      </div>
      <div class="picker-foot">
        ${state.tab === 'func' ? `<span class="muted">功能键由固件版本决定：当前 ${frameVersion > 0 ? 'V2 功能表' : 'V1 功能表'}</span>` : ''}
        ${state.tab === 'mouse' ? `<span class="muted">鼠标键需设备支持鼠标模拟</span>` : ''}
        ${state.tab === 'macro' ? `<span class="muted">选中后按「常规」方式触发（按下播放一次）；重复次数等可在「宏」页设置</span>` : ''}
        ${isEdited ? `<span class="muted">该键已修改，写入设备后生效</span>` : ''}
      </div>`;
  },

  mount(root, ctx) {
    const { app, bus, state, settings } = ctx;
    const dev = state.device;
    const session = dev.session;
    const layout = computeLayout(dev.profile);
    const keyBySlot = new Map(layout.keys.map((k) => [k.value, k]));

    // 视图本地编辑状态
    const km = state.keymap || (state.keymap = { base: null, work: null, entries: null, edited: new Set(), selected: null, tab: 'keyboard', query: '', frameVersion: dev.info?.frameVersion || 0, cands: [] });
    km.tab = km.tab || 'keyboard';
    km.query = km.query || '';
    km.edited = km.edited || new Set();
    km.frameVersion = dev.info?.frameVersion || 0;

    const kbEl = () => root.querySelector('[data-kb]');
    const pickerEl = () => root.querySelector('[data-picker]');

    /* ----- 布局缩放 ----- */
    const fitKeyboard = () => {
      const kb = kbEl();
      const scroller = root.querySelector('.kb-scroll');
      if (!kb || !scroller) return;
      const avail = scroller.clientWidth - 12;
      const u = Math.max(26, Math.min(50, Math.floor(avail / layout.width)));
      kb.style.setProperty('--u', `${u}px`);
    };
    fitKeyboard();
    const ro = ('ResizeObserver' in window) ? new ResizeObserver(fitKeyboard) : null;
    if (ro) ro.observe(root.querySelector('.kb-scroll'));
    ctx.onDispose(() => ro?.disconnect());

    /* ----- 渲染辅助 ----- */
    const tabsList = () => {
      switch (km.tab) {
        case 'func': return funcList(km.frameVersion);
        case 'media': return uniqByValue(KEYCODES.consumer);
        case 'mouse': return uniqByValue(KEYCODES.mouse);
        case 'macro': return (state.macro?.work || []).map((m) => ({
          name: m.name || `M${m.id + 1}`,
          page: 'MACRO',
          value: m.id,
          param1: m.id,
          param2: 0,
          param3: 0,
        }));
        default: return uniqByValue(KEYCODES.keyboard);
      }
    };
    const refreshCands = () => {
      km.macroReady = !!state.macro?.work;
      km.cands = tabsList();
    };
    refreshCands();

    const infoOf = (slot) => {
      const decoded = decodeKey(km.entries?.[slot], km.frameVersion, (id) => app.macroName?.(id));
      const k = keyBySlot.get(slot) || { name: `#${slot}`, value: slot };
      return { main: decoded ? decoded.name : k.name, custom: !!decoded };
    };

    const paintKey = (slot) => {
      const el = root.querySelector(`.kb-key[data-slot="${slot}"]`);
      if (!el) return;
      const k = keyBySlot.get(slot);
      if (!k) return;
      const info = infoOf(slot);
      const main = el.querySelector('.kb-key-main');
      if (main) {
        main.textContent = info.main;
        main.className = `kb-key-main ${labelClass(info.main)}`;
      }
      let sub = el.querySelector('.kb-key-sub');
      if (info.custom) {
        if (!sub) {
          sub = document.createElement('span');
          sub.className = 'kb-key-sub';
          el.appendChild(sub);
        }
        sub.textContent = k.name;
      } else if (sub) {
        sub.remove();
      }
      el.classList.toggle('custom', info.custom);
      el.title = `${k.name}${info.custom ? ' → ' + info.main : ''}`;
    };

    const paintEditCount = () => {
      const chip = root.querySelector('[data-live="edit-count"]');
      const n = km.edited.size;
      if (chip) {
        chip.textContent = n ? `已修改 ${n} 项` : '未修改';
        chip.classList.toggle('on', n > 0);
      }
      const btn = root.querySelector('[data-live="write-btn"]');
      if (btn) btn.disabled = n === 0 || km.saving;
      const lbl = btn?.querySelector('span');
      if (lbl) lbl.textContent = km.saving ? '写入中…' : '写入设备';
    };

    const paintPicker = () => {
      const p = pickerEl();
      if (!p) return;
      p.innerHTML = this._pickerBodyHtml(km, dev, app);
      root.querySelectorAll('.kb-key').forEach((el) => el.classList.toggle('selected', +el.dataset.slot === km.selected));
    };

    const selectSlot = (slot) => {
      km.selected = slot;
      km.tab = 'keyboard';
      km.query = '';
      refreshCands();
      root.querySelectorAll('.kb-key').forEach((el) => el.classList.toggle('selected', +el.dataset.slot === slot));
      paintPicker();
    };

    const applyToSlot = (sel) => {
      const slot = km.selected;
      if (slot === null || slot === undefined || !km.work) return;
      const bytes = encodeKey(sel, km.frameVersion);
      km.work.set(bytes, slot * 4);
      km.entries[slot] = { pageType: bytes[0], param1: bytes[1], param2: bytes[2], param3: bytes[3] };
      // 与基准比较，决定是否算“已修改”
      const baseBytes = km.base.subarray(slot * 4, slot * 4 + 4);
      if (bytesEqual(bytes, baseBytes)) km.edited.delete(slot);
      else km.edited.add(slot);
      paintKey(slot);
      paintEditCount();
      paintPicker();
    };

    /* ----- 读取设备键表 ----- */
    const load = async () => {
      const kb = kbEl();
      kb?.classList.add('is-loading');
      try {
        const { raw } = await session.getKeyTable();
        km.base = raw.slice();
        km.work = raw.slice();
        km.entries = splitEntries(km.work);
        km.edited = new Set();
        km.selected = null;
        km.saving = false;
        // 全量刷新按键显示
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(+el.dataset.slot));
        paintEditCount();
        paintPicker();
      } catch (err) {
        toast('warn', `读取按键映射失败：${err?.message || err}`);
      } finally {
        kb?.classList.remove('is-loading');
      }
    };

    /* ----- 写入设备 ----- */
    const write = async () => {
      if (!km.edited.size || km.saving || !km.work) return;
      // 重新构造完整 512 字节（按槽位 4 字节）
      km.saving = true;
      paintEditCount();
      try {
        await session.setKeyTable(km.work);
        km.base = km.work.slice();
        km.edited = new Set();
        toast('ok', '按键映射已写入设备');
      } catch (err) {
        toast('warn', `写入失败：${err?.message || err}`);
      } finally {
        km.saving = false;
        paintEditCount();
        paintPicker();
      }
    };

    /* ----- 事件 ----- */
    const onClick = (e) => {
      const keyEl = e.target.closest('.kb-key');
      if (keyEl) {
        if (!km.work) {
          toast('info', '按键映射还在读取中，请稍候');
          return;
        }
        selectSlot(+keyEl.dataset.slot);
        return;
      }
      const cand = e.target.closest('.cand');
      if (cand) {
        const sel = km.cands[+cand.dataset.idx];
        if (sel) applyToSlot(sel);
        return;
      }
      const tab = e.target.closest('[data-tab]');
      if (tab) {
        km.tab = tab.dataset.tab;
        km.query = '';
        refreshCands();
        paintPicker();
        if (km.tab === 'macro' && !state.macro?.work) {
          // 首次切到「宏」分类时按需读取一次设备宏
          app.ensureMacros?.().then(() => {
            if (state.keymap !== km || km.tab !== 'macro') return;
            refreshCands();
            paintPicker();
          });
        }
        return;
      }
      const pick = e.target.closest('[data-pick]')?.dataset.pick;
      if (pick === 'default') {
        applyToSlot({ page: 'DEFAULT' });
        return;
      }
      const kmAct = e.target.closest('[data-km]')?.dataset.km;
      if (kmAct === 'write') write();
      if (kmAct === 'revert') {
        if (!km.base) return;
        km.work = km.base.slice();
        km.entries = splitEntries(km.work);
        km.edited = new Set();
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(+el.dataset.slot));
        paintEditCount();
        paintPicker();
        toast('info', '已放弃未写入的修改');
      }
      if (kmAct === 'reload') {
        state.keymap = null;
        app.render();
      }
    };

    const onInput = (e) => {
      if (e.target.dataset.pick === 'search') {
        km.query = e.target.value;
        refreshCands();
        // 只刷新候选区，保持输入框焦点
        const grid = root.querySelector('.picker-grid');
        if (grid) {
          const q = km.query.trim().toLowerCase();
          const shown = q ? km.cands.filter((c) => c.name.toLowerCase().includes(q)) : km.cands;
          grid.innerHTML = shown.length
            ? shown.map((c) => `<button class="cand" data-idx="${km.cands.indexOf(c)}" title="${esc(c.name)}">${esc(c.name)}</button>`).join('')
            : `<div class="cand-empty">${km.tab === 'macro' && !km.macroReady ? '正在读取设备上的快捷指令…' : km.tab === 'macro' && !(state.macro?.work || []).length ? '设备里还没有快捷指令，请先到「宏」页录制一条' : '没有匹配的按键'}</div>`;
        }
      }
    };

    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    ctx.onDispose(() => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
    });

    // 初始化
    if (!km.work) load();
    else {
      root.querySelectorAll('.kb-key').forEach((el) => paintKey(+el.dataset.slot));
      paintEditCount();
      paintPicker();
    }
  },
};
