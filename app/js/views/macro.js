// 宏（快捷指令）页：录制 / 编辑键盘鼠标动作序列，按官网协议写入设备，并可绑定到任意物理按键
// 设备端存储与触发完全板载：写入后按下绑定的按键即由键盘固件直接回放，驱动无需常驻运行
import { ICONS, esc, toast } from '../core/ui.js';
import {
  MACRO_ACTION, MACRO_DEFAULT_DELAY, MACRO_MAX_DELAY, MACRO_MIN_DELAY, MACRO_MODES, MACRO_MOUSE_KEYS,
  MACRO_NAME_MAX, MAX_MACROS, clampDelay, cloneMacros, codeLabel, defaultMacroUi, humanMs, isMouseAction,
  keyCodeFromEventCode, macroActionName, macroBlockBytes, macroDuration, macroModeOf, macroUsedBytes,
  nextFreeMacroId,
} from '../core/macro-codec.js';
import { bytesEqual, computeLayout, decodeKey, encodeKey, splitEntries } from '../core/keymap-codec.js';

/** 视觉宽度：中文按 2 个字符计（按键标签自适应字号） */
function visualLen(text) {
  let n = 0;
  for (const ch of String(text)) n += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return n;
}

function labelClass(text) {
  const n = visualLen(text);
  if (n >= 7) return 'len-7';
  if (n >= 5) return 'len-5';
  if (n === 4) return 'len-4';
  return '';
}

/** 导入 JSON 的动作清洗 */
function sanitizeImportedAction(a) {
  if (!a || typeof a !== 'object') return null;
  const actionType = [MACRO_ACTION.MOUSE, MACRO_ACTION.MOUSE_ALT, MACRO_ACTION.KEYBOARD].includes(+a.actionType)
    ? +a.actionType : null;
  if (actionType === null) return null;
  const keyCode = Number(a.keyCode ?? a.value);
  if (!Number.isFinite(keyCode) || keyCode < 0 || keyCode > 255) return null;
  return {
    actionType,
    keyCode: Math.round(keyCode),
    isPress: !!a.isPress,
    delay: clampDelay(a.delay ?? MACRO_DEFAULT_DELAY),
  };
}

export const MacroView = {
  id: 'macro',
  label: '宏',
  icon: ICONS.macro,
  title: '宏 · 快捷指令',
  subtitle: () => '录制按键序列（含延时）绑定到物理键 · 存在键盘板载内存，写入后由固件直接回放',
  needsDevice: true,

  _capacity(dev) {
    return Number(dev?.info?.macroSpaceSize) || 4096;
  },

  render(ctx) {
    const dev = ctx.state.device;
    if (!dev) return '';
    return `
      <div class="keymap macro-page">
        <div class="panel km-toolbar">
          <div class="km-info">
            <span class="km-title">${esc(dev.profile.model)}</span>
            <span class="km-sub" data-live="macro-summary">${esc(this._summaryText(ctx))}</span>
            <span class="edit-chip" data-live="macro-dirty">未修改</span>
          </div>
          <div class="km-actions">
            <button class="btn ghost sm" data-macro-act="reload" type="button">${ICONS.refresh}<span>重新读取</span></button>
            <button class="btn ghost sm" data-macro-act="revert" type="button">${ICONS.reset}<span>放弃修改</span></button>
            <button class="btn primary sm" data-macro-act="write" data-live="macro-write-btn" type="button" disabled>${ICONS.check}<span>写入设备</span></button>
          </div>
        </div>

        <div class="macro-main">
          <aside class="panel macro-list-panel" data-macro-list>${this._listHtml(ctx)}</aside>
          <section class="panel macro-editor-panel" data-macro-editor>${this._editorHtml(ctx)}</section>
        </div>
      </div>`;
  },

  _summaryText(ctx) {
    const ma = ctx.state.macro;
    const km = ctx.state.keymap;
    const list = ma?.work || [];
    const bound = (km?.entries || []).filter((e) => e.pageType === 6).length;
    if (!ma?.work) return '正在读取快捷指令…';
    return `${list.length} 个快捷指令 · 已绑定 ${bound} 个按键`;
  },

  /* ---------- 左侧：快捷指令列表 + 存储占用 ---------- */

  _listHtml(ctx) {
    const ma = ctx.state.macro;
    const dev = ctx.state.device;
    const km = ctx.state.keymap;
    if (!ma?.work) {
      return `<div class="macro-list-empty">${ICONS.info}<span>正在读取设备内的快捷指令…</span></div>`;
    }
    const list = ma.work;
    const cap = this._capacity(dev);
    const used = macroUsedBytes(list);
    const pct = Math.min(100, Math.max(0, Math.round((used / cap) * 100)));
    const boundOf = (id) => (km?.entries || []).filter((e) => e.pageType === 6 && e.param1 === id).length;
    return `
      <div class="panel-head compact macro-list-head">
        <h3>${ICONS.macro}<span>快捷指令</span></h3>
        <span class="muted">${list.length} / ${MAX_MACROS}</span>
      </div>
      <button class="btn primary sm block" data-macro-op="new" type="button" ${ma.recording || ma.saving ? 'disabled' : ''}>${ICONS.plus}<span>新建快捷指令</span></button>
      <div class="macro-list" role="listbox" aria-label="快捷指令列表">
        ${list.length ? list.map((m) => {
          const bound = boundOf(m.id);
          const on = m.id === ma.selectedId;
          return `<button class="macro-item ${on ? 'on' : ''} ${bound ? 'is-bound' : ''}" data-macro-id="${m.id}" role="option" aria-selected="${on}" type="button">
            <span class="mi-id">M${m.id + 1}</span>
            <span class="mi-main">
              <strong>${esc(m.name || `M${m.id + 1}`)}</strong>
              <small>${m.actions?.length ? `${m.actions.length} 个动作` : '空快捷指令'}${bound ? ` · 已绑定 ${bound} 键` : ''}</small>
            </span>
          </button>`;
        }).join('') : `<div class="macro-list-empty">${ICONS.info}<span>还没有快捷指令<br/>点击「新建快捷指令」开始录制</span></div>`}
      </div>
      <div class="macro-mem">
        <div class="mm-head"><span>设备宏空间</span><small>${used} / ${cap} 字节</small></div>
        <div class="mm-bar" title="已用 ${used} 字节 / 共 ${cap} 字节（含 400 字节指令表）"><i class="${pct >= 90 ? 'hot' : ''}" style="width:${pct}%"></i></div>
        <div class="macro-io">
          <button class="btn ghost xs" data-macro-op="import" type="button" ${ma.recording ? 'disabled' : ''}>${ICONS.info}<span>导入 JSON</span></button>
          <button class="btn ghost xs" data-macro-op="export" type="button">${ICONS.info}<span>导出 JSON</span></button>
          <input type="file" accept="application/json,.json" data-macro-file hidden />
        </div>
      </div>`;
  },

  /* ---------- 右侧：快捷指令编辑 ---------- */

  _cur(ctx) {
    const ma = ctx.state.macro;
    return ma?.work?.find((x) => x.id === ma.selectedId) || null;
  },

  _editorHtml(ctx) {
    const ma = ctx.state.macro;
    const m = this._cur(ctx);
    if (!m) {
      return `<div class="picker-empty macro-empty">
        <div class="pe-ico">${ICONS.macro}</div>
        <strong>${ma?.work ? '选择或新建一条快捷指令' : '正在读取设备内的快捷指令…'}</strong>
        <p>快捷指令可以把一串按键动作（含按下 / 抬起与延时）绑定到一个物理按键上：点击左侧「新建快捷指令」，按「开始录制」直接按键录入，再在下方键盘点选物理键完成绑定，最后点击顶部「写入设备」。</p>
      </div>`;
    }
    return `${this._headHtml(ctx, m)}${this._ctrlHtml(ctx, m)}${this._actionsWrapHtml(ctx, m)}${this._bindHtml(ctx, m)}`;
  },

  _headHtml(ctx, m) {
    const actions = m.actions || [];
    return `
      <div class="macro-head">
        <div class="mh-main">
          <span class="mh-badge">M${m.id + 1}</span>
          <input class="macro-name" data-macro-name type="text" maxlength="${MACRO_NAME_MAX}" value="${esc(m.name || `M${m.id + 1}`)}" aria-label="快捷指令名称" spellcheck="false" autocomplete="off" />
          <span class="muted mh-meta" data-live="macro-meta">${actions.length} 个动作 · 占用 ${macroBlockBytes(m)} 字节</span>
        </div>
        <div class="mh-actions">
          <button class="btn ghost sm" data-macro-op="copy" type="button" ${maBusy(ctx) ? 'disabled' : ''}>${ICONS.plus}<span>复制</span></button>
          <button class="btn ghost sm" data-macro-op="delete" type="button" ${maBusy(ctx) ? 'disabled' : ''}>${ICONS.close}<span>删除</span></button>
        </div>
      </div>`;
  },

  _ctrlHtml(ctx, m) {
    const ma = ctx.state.macro;
    const ui = ma.ui;
    const rec = !!ma.recording;
    const cap = !!ma.capturing;
    const fixed = ui.intervalMode === 'fixed';
    return `
      <div class="macro-ctrl">
        <div class="mc-record">
          <button class="btn sm macro-rec-btn ${rec ? 'danger' : 'primary'}" data-macro-op="${rec ? 'stop-record' : 'start-record'}" data-live="macro-rec-btn" type="button">
            ${rec ? `${ICONS.close}<span>结束录制</span>` : `${ICONS.macro}<span>开始录制</span>`}
          </button>
          <span class="mc-hint ${rec ? 'is-rec' : ''}" data-live="macro-rec-hint">${rec
            ? '<i class="rec-dot"></i>正在录制：直接在键盘上按键，自动记录按下 / 抬起与时间间隔；点击「结束录制」停止'
            : '点击「开始录制」后直接在键盘上按键即可录入；鼠标动作可用右侧按钮单独插入'}</span>
        </div>
        <div class="mc-opts">
          <div class="mc-opt">
            <span class="mc-k">动作间隔</span>
            <div class="segmented" data-macro-interval role="radiogroup" aria-label="动作间隔方式">
              <button type="button" data-interval="record" class="${ui.intervalMode === 'record' ? 'on' : ''}" ${rec ? 'disabled' : ''}>记录实际间隔</button>
              <button type="button" data-interval="fixed" class="${fixed ? 'on' : ''}" ${rec ? 'disabled' : ''}>固定间隔</button>
            </div>
            ${fixed ? `<span class="mc-fixed"><input type="number" data-macro-fixed min="${MACRO_MIN_DELAY}" max="${MACRO_MAX_DELAY}" step="5" value="${ui.fixedDelay}" aria-label="固定间隔毫秒" ${rec ? 'disabled' : ''}/><small>ms</small></span>` : ''}
          </div>
          <div class="mc-opt">
            <span class="mc-k">手动插入</span>
            <button class="btn ghost sm" data-macro-op="capture-key" data-live="macro-capture-btn" type="button" ${rec ? 'disabled' : ''}>${cap ? '请按下目标按键…' : '+ 单键动作'}</button>
            <select data-macro-mouse aria-label="鼠标动作按键" ${rec ? 'disabled' : ''}>
              ${MACRO_MOUSE_KEYS.map((k) => `<option value="${k.value}" ${ui.mouseKey === k.value ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
            </select>
            <button class="btn ghost sm" data-macro-op="insert-mouse" type="button" ${rec ? 'disabled' : ''}>+ 鼠标动作</button>
          </div>
        </div>
      </div>`;
  },

  _actionsWrapHtml(ctx, m) {
    const ma = ctx.state.macro;
    const actions = m.actions || [];
    const rec = !!ma.recording;
    const stat = actions.length ? `${actions.length} 步 · 总延时约 ${humanMs(macroDuration(actions))}` : '尚未录制动作';
    return `
      <div class="macro-actions-wrap">
        <div class="ma-head">
          <span class="ma-title">动作记录 <small class="muted">${stat}</small></span>
          <button class="btn ghost xs" data-macro-op="clear" type="button" ${!actions.length || rec ? 'disabled' : ''}>清空动作</button>
        </div>
        <div class="macro-actions" data-live="macro-actions">${this._actionRowsHtml(actions, ma.ui.cursor, rec)}</div>
      </div>`;
  },

  _actionRowsHtml(actions, cursor, rec) {
    if (!actions.length) {
      return `<div class="macro-actions-empty">${ICONS.info}<span>暂无动作 —— 点击「开始录制」直接按键，或用「+ 单键动作 / + 鼠标动作」插入；点击某一行可选中插入位置（新动作插在选中行之后，未选中则追加到末尾）</span></div>`;
    }
    return `
      <div class="ma-row ma-row-head">
        <span class="ma-no">#</span>
        <span class="ma-type">类型</span>
        <span class="ma-act">按键 / 动作</span>
        <span class="ma-delay">延时（毫秒）</span>
        <span class="ma-btns">操作</span>
      </div>
      ${actions.map((a, i) => {
        const mouse = isMouseAction(a);
        return `<div class="ma-row ${cursor === i ? 'on' : ''} ${a.isPress ? 'is-down' : 'is-up'}" data-action-idx="${i}">
          <span class="ma-no">${i + 1}</span>
          <span class="ma-type"><i class="ma-type-tag ${mouse ? 'is-mouse' : 'is-kb'}">${mouse ? '鼠标' : '键盘'}</i></span>
          <span class="ma-act"><b>${esc(macroActionName(a))}</b><em class="ma-press ${a.isPress ? 'down' : 'up'}">${a.isPress ? '按下' : '抬起'}</em></span>
          <span class="ma-delay"><input type="number" data-action-delay="${i}" min="${MACRO_MIN_DELAY}" max="${MACRO_MAX_DELAY}" step="5" value="${a.delay}" aria-label="第 ${i + 1} 步延时（毫秒）" ${rec ? 'disabled' : ''}/><small>ms</small></span>
          <span class="ma-btns">
            <button type="button" data-action-move="${i}" data-dir="-1" title="上移" aria-label="上移" ${i === 0 || rec ? 'disabled' : ''}>↑</button>
            <button type="button" data-action-move="${i}" data-dir="1" title="下移" aria-label="下移" ${i === actions.length - 1 || rec ? 'disabled' : ''}>↓</button>
            <button type="button" data-action-del="${i}" title="删除动作" aria-label="删除动作" ${rec ? 'disabled' : ''}>${ICONS.close}</button>
          </span>
        </div>`;
      }).join('')}`;
  },

  /* ---------- 绑定到按键（键盘 + 表单） ---------- */

  _keyInfo(ctx, slot, k) {
    const km = ctx.state.keymap;
    const fv = km?.frameVersion ?? (ctx.state.device.info?.frameVersion || 0);
    const decoded = decodeKey(km?.entries?.[slot], fv, (id) => ctx.app.macroName(id));
    if (!decoded) return { main: k.name, custom: false, page: null, decoded: null };
    return { main: decoded.name, custom: true, page: decoded.page, decoded };
  },

  _keyHtml(ctx, k) {
    const ma = ctx.state.macro;
    const info = this._keyInfo(ctx, k.value, k);
    const isMacro = info.page === 'MACRO';
    const cls = ['kb-key', info.custom ? 'custom' : '', isMacro ? 'macro' : '', ma.ui.bindSlot === k.value ? 'selected' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" data-macro-key="${k.value}" style="left:calc(var(--u) * ${k.x.toFixed(3)});top:calc(var(--u) * ${k.y.toFixed(3)});width:calc(var(--u) * ${k.w.toFixed(3)});height:calc(var(--u) * ${k.h});" title="${esc(k.name)}${info.custom ? ' → ' + esc(info.main) : ''}">
      <span class="kb-key-main ${labelClass(info.main)}">${esc(info.main)}</span>
      ${info.custom ? `<span class="kb-key-sub">${esc(k.name)}</span>` : ''}
      <i class="kb-key-dot"></i>
    </button>`;
  },

  _bindHtml(ctx) {
    const dev = ctx.state.device;
    const layout = computeLayout(dev.profile);
    return `
      <div class="macro-bind">
        <div class="mb-kb">
          <div class="ma-head">
            <span class="ma-title">绑定到按键 <small class="muted">点选物理键后设置触发方式，随「写入设备」一起下发键表</small></span>
          </div>
          <div class="kb-scroll macro-kb-scroll">
            <div class="kb macro-kb" data-macro-kb style="width:calc(var(--u) * ${layout.width});height:calc(var(--u) * ${layout.height})">
              ${layout.keys.map((k) => this._keyHtml(ctx, k)).join('')}
            </div>
          </div>
        </div>
        <div class="mb-form" data-live="mb-form">${this._bindFormHtml(ctx)}</div>
      </div>`;
  },

  _bindFormHtml(ctx) {
    const ma = ctx.state.macro;
    const km = ctx.state.keymap;
    const dev = ctx.state.device;
    const ui = ma.ui;
    const slot = ui.bindSlot;
    const empty = `<div class="mb-empty">${ICONS.info}<span>点击左侧键盘上的任意物理键，为它绑定快捷指令，并选择触发方式（常规 / 重复播放 / 再次按键结束）。</span></div>`;
    if (!ma.work || slot === null || slot === undefined) return empty;
    const layout = computeLayout(dev.profile);
    const keyInfo = layout.keys.find((k) => k.value === slot) || { name: `#${slot}`, value: slot };
    const fv = km?.frameVersion ?? (dev.info?.frameVersion || 0);
    const decoded = decodeKey(km?.entries?.[slot], fv, (id) => ctx.app.macroName(id));
    const macros = ma.work;
    const fallback = decoded?.page === 'MACRO' ? decoded.value : (ma.selectedId ?? 'none');
    const rawSel = ui.bindMacro !== null && ui.bindMacro !== undefined ? ui.bindMacro : fallback;
    const selId = rawSel === null || rawSel === undefined ? 'none' : String(rawSel);
    const mode = ui.bindMode ?? 0;
    const repeat = ui.bindRepeat ?? 1;
    const curLabel = decoded ? decoded.name : `${keyInfo.name}（默认）`;
    const chosen = selId === 'none' ? null : macros.find((m) => m.id === Number(selId));
    return `
      <div class="mb-key-line">
        <span class="pk-phys">${esc(keyInfo.name)}</span>
        <span class="pk-arrow">${ICONS.arrowRight}</span>
        <span class="mb-cur ${decoded ? 'is-custom' : ''}">${esc(curLabel)}</span>
      </div>
      <label class="mb-field">
        <span class="mb-k">快捷指令</span>
        <select data-bind-macro aria-label="选择要绑定的快捷指令">
          <option value="none" ${selId === 'none' ? 'selected' : ''}>不绑定（恢复默认映射）</option>
          ${macros.map((m) => `<option value="${m.id}" ${selId === String(m.id) ? 'selected' : ''}>M${m.id + 1} · ${esc(m.name || `M${m.id + 1}`)}${m.actions?.length ? '' : '（空）'}</option>`).join('')}
        </select>
      </label>
      <div class="mb-field">
        <span class="mb-k">触发方式</span>
        <div class="mb-modes" role="radiogroup" aria-label="宏触发方式">
          ${MACRO_MODES.map((md) => `<button type="button" class="mb-mode ${mode === md.value ? 'on' : ''}" data-bind-mode="${md.value}" role="radio" aria-checked="${mode === md.value}" title="${esc(md.desc)}">
            <b>${esc(md.label)}</b><small>${esc(md.short)}</small>
          </button>`).join('')}
        </div>
      </div>
      ${mode === 1 ? `<label class="mb-field mb-repeat-field">
        <span class="mb-k">重复次数</span>
        <span class="mb-repeat"><input type="number" data-bind-repeat min="1" max="255" step="1" value="${repeat}" aria-label="重复播放次数"/><small>次</small></span>
      </label>` : ''}
      <div class="mb-mode-desc">${esc(macroModeOf(mode).desc)}</div>
      ${chosen && !chosen.actions?.length ? `<div class="mb-tip">${ICONS.warn}<span>「${esc(chosen.name)}」还没有动作，绑定前请先录制或插入动作</span></div>` : ''}
      <div class="mb-actions">
        <button type="button" class="btn primary sm" data-macro-op="bind-apply" type="button">${ICONS.check}<span>${selId === 'none' ? '恢复默认映射' : '绑定到此键'}</span></button>
        ${decoded ? `<button type="button" class="btn ghost sm" data-macro-op="bind-clear" type="button">${ICONS.reset}<span>恢复默认</span></button>` : ''}
      </div>`;
  },

  /* ---------- 交互逻辑 ---------- */

  mount(root, ctx) {
    const { app, state } = ctx;
    const dev = state.device;
    const session = dev.session;
    const layout = computeLayout(dev.profile);
    const keyBySlot = new Map(layout.keys.map((k) => [k.value, k]));

    // 与改键 / 高级键页共用键表编辑缓存（未写入的修改跨页保留）
    const km = state.keymap || (state.keymap = {
      base: null, work: null, entries: null, edited: new Set(), selected: null,
      tab: 'keyboard', query: '', frameVersion: dev.info?.frameVersion || 0, cands: [],
    });
    km.edited = km.edited || new Set();
    km.frameVersion = dev.info?.frameVersion || 0;

    const ma = state.macro || (state.macro = {
      base: null, work: null, selectedId: null, dirty: false, saving: false, loaded: false, ui: defaultMacroUi(),
    });
    ma.ui = { ...defaultMacroUi(), ...(ma.ui || {}) };
    ma.recording = false;
    ma.capturing = false;

    const capacity = () => Number(dev.info?.macroSpaceSize) || 4096;

    const cur = () => ma.work?.find((x) => x.id === ma.selectedId) || null;
    const fv = () => km.frameVersion ?? (dev.info?.frameVersion || 0);
    const decodeSlot = (slot) => decodeKey(km.entries?.[slot], fv(), (id) => app.macroName(id));

    /* ----- 变更检测 ----- */
    const actionsSig = (m) => JSON.stringify(m.actions || []);
    const changedMacroCount = () => {
      if (!ma.work) return 0;
      const baseMap = new Map((ma.base || []).map((m) => [m.id, m]));
      const workIds = new Set(ma.work.map((m) => m.id));
      let n = 0;
      for (const m of ma.work) {
        const b = baseMap.get(m.id);
        if (!b) {
          if (m.actions?.length) n++;
        } else if (actionsSig(b) !== actionsSig(m)) n++;
      }
      for (const b of ma.base || []) {
        if (!workIds.has(b.id) && (b.actions?.length || 0) > 0) n++;
      }
      return n;
    };
    const dirtyCount = () => changedMacroCount() + (km.edited?.size || 0);

    /* ----- 键盘适配 ----- */
    const fitKeyboard = () => {
      const kb = root.querySelector('[data-macro-kb]');
      const scroller = root.querySelector('.macro-kb-scroll');
      if (!kb || !scroller) return;
      const avail = scroller.clientWidth - 10;
      const u = Math.max(24, Math.min(50, Math.floor(avail / layout.width)));
      kb.style.setProperty('--u', `${u}px`);
    };
    const ro = ('ResizeObserver' in window) ? new ResizeObserver(() => fitKeyboard()) : null;
    let observedScroller = null;
    const bindScroller = () => {
      if (!ro) return;
      const sc = root.querySelector('.macro-kb-scroll');
      if (!sc) return;
      if (observedScroller && observedScroller !== sc) ro.unobserve(observedScroller);
      ro.observe(sc);
      observedScroller = sc;
    };

    /* ----- 局部重绘 ----- */
    const paintChrome = () => {
      const n = dirtyCount();
      const chip = root.querySelector('[data-live="macro-dirty"]');
      if (chip) {
        chip.textContent = n ? `已修改 ${n} 项` : '未修改';
        chip.classList.toggle('on', n > 0);
      }
      const btn = root.querySelector('[data-live="macro-write-btn"]');
      if (btn) {
        btn.disabled = n === 0 || !!ma.saving;
        const lbl = btn.querySelector('span');
        if (lbl) lbl.textContent = ma.saving ? '写入中…' : '写入设备';
      }
      const sum = root.querySelector('[data-live="macro-summary"]');
      if (sum) sum.textContent = this._summaryText(ctx);
      const m = cur();
      const meta = root.querySelector('[data-live="macro-meta"]');
      if (meta && m) meta.textContent = `${m.actions?.length || 0} 个动作 · 占用 ${macroBlockBytes(m)} 字节`;
    };

    const paintList = () => {
      const host = root.querySelector('[data-macro-list]');
      if (host) host.innerHTML = this._listHtml(ctx);
    };

    const paintKeys = () => {
      layout.keys.forEach((k) => {
        const el = root.querySelector(`.kb-key[data-macro-key="${k.value}"]`);
        if (!el) return;
        const info = this._keyInfo(ctx, k.value, k);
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
        el.classList.toggle('macro', info.page === 'MACRO');
        el.classList.toggle('selected', ma.ui.bindSlot === k.value);
        el.title = `${k.name}${info.custom ? ' → ' + info.main : ''}`;
      });
    };

    const paintBindForm = () => {
      const host = root.querySelector('[data-live="mb-form"]');
      if (host) host.innerHTML = this._bindFormHtml(ctx);
    };

    const paintActions = () => {
      const m = cur();
      if (!m) return;
      const actions = m.actions || [];
      const host = root.querySelector('[data-live="macro-actions"]');
      if (host) host.innerHTML = this._actionRowsHtml(actions, ma.ui.cursor, !!ma.recording);
      const title = root.querySelector('.macro-actions-wrap .ma-title');
      if (title) {
        const stat = actions.length ? `${actions.length} 步 · 总延时约 ${humanMs(macroDuration(actions))}` : '尚未录制动作';
        title.innerHTML = `动作记录 <small class="muted">${stat}</small>`;
      }
      const clearBtn = root.querySelector('[data-macro-op="clear"]');
      if (clearBtn) clearBtn.disabled = !actions.length || !!ma.recording;
      paintChrome();
    };

    const paintEditor = () => {
      const host = root.querySelector('[data-macro-editor]');
      if (!host) return;
      host.innerHTML = this._editorHtml(ctx);
      bindScroller();
      fitKeyboard();
      paintChrome();
    };

    /* ----- 选择 / 复位 ----- */
    const resetUiForMacro = () => {
      ma.ui.cursor = null;
      ma.ui.bindSlot = null;
      ma.ui.bindMacro = null;
      ma.ui.bindMode = 0;
      ma.ui.bindRepeat = 1;
    };

    const selectMacro = (id) => {
      if (ma.recording) {
        toast('info', '正在录制中，请先结束录制再切换快捷指令');
        return;
      }
      ma.capturing = false;
      ma.selectedId = id;
      resetUiForMacro();
      paintList();
      paintEditor();
      paintChrome();
    };

    const selectBindSlot = (slot) => {
      ma.ui.bindSlot = slot;
      const decoded = decodeSlot(slot);
      if (decoded?.page === 'MACRO') {
        ma.ui.bindMacro = decoded.value;
        ma.ui.bindMode = decoded.macro?.mode ?? 0;
        ma.ui.bindRepeat = decoded.macro?.repeat || 1;
      } else {
        ma.ui.bindMacro = null;
        ma.ui.bindMode = 0;
        ma.ui.bindRepeat = 1;
      }
      paintKeys();
      paintBindForm();
      // 窄布局下表单落在键盘下方：点击物理键后若表单在视口外，平滑滚入可见区域
      root.querySelector('.mb-form')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    };

    /* ----- 键表槽位写入（暂存） ----- */
    const applyBytesToSlot = (slot, bytes) => {
      km.work.set(bytes, slot * 4);
      km.entries[slot] = { pageType: bytes[0], param1: bytes[1], param2: bytes[2], param3: bytes[3] };
      const baseBytes = km.base.subarray(slot * 4, slot * 4 + 4);
      if (bytesEqual(bytes, baseBytes)) km.edited.delete(slot);
      else km.edited.add(slot);
    };

    /* ----- 容量检查 ----- */
    const ensureCapacity = (extra) => {
      if (macroUsedBytes(ma.work || []) + extra <= capacity()) return true;
      const cap = capacity();
      toast('warn', `快捷指令内存不足（设备宏空间 ${cap} 字节），请先删除或精简其它快捷指令`, { duration: 4200 });
      return false;
    };

    /* ----- 读取 ----- */
    const load = async (force = false) => {
      const host = root.querySelector('.macro-main');
      host?.classList.add('is-loading');
      try {
        const needKm = force || !km.work;
        const needMacro = force || !ma.work;
        const [kt, macros] = await Promise.all([
          needKm ? session.getKeyTable() : Promise.resolve(null),
          needMacro ? session.getMacros() : Promise.resolve(null),
        ]);
        if (kt) {
          km.base = kt.raw.slice();
          km.work = kt.raw.slice();
          km.entries = splitEntries(km.work);
          km.edited = new Set();
          km.selected = null;
          km.frameVersion = dev.info?.frameVersion || 0;
        }
        if (macros) {
          const list = macros.map((m) => ({ id: m.id, name: app.macroName(m.id), actions: m.actions }));
          ma.base = cloneMacros(list);
          ma.work = cloneMacros(list);
          if (!ma.work.some((m) => m.id === ma.selectedId)) ma.selectedId = ma.work[0]?.id ?? null;
          resetUiForMacro();
        }
        ma.dirty = countMacrosDirty(ma.base, ma.work);
        ma.saving = false;
        paintList();
        paintEditor();
        paintChrome();
      } catch (err) {
        toast('warn', `读取快捷指令失败：${err?.message || err}`);
        paintList();
        paintChrome();
      } finally {
        host?.classList.remove('is-loading');
      }
    };
    const countMacrosDirty = (base, work) => {
      if (!base || !work) return false;
      const sig = (list) => JSON.stringify(list.map((m) => ({ id: m.id, actions: m.actions || [] })));
      return sig(base) !== sig(work);
    };

    /* ----- 动作插入 / 录制 ----- */
    const intervalDelay = () => (ma.ui.intervalMode === 'fixed' ? clampDelay(ma.ui.fixedDelay) : MACRO_DEFAULT_DELAY);

    const insertActions = (m, items) => {
      m.actions = m.actions || [];
      const need = items.length * 4 + (m.actions.length === 0 ? 4 : 0);
      if (!ensureCapacity(need)) return false;
      let at = m.actions.length;
      const c = ma.ui.cursor;
      if (c !== null && c !== undefined && m.actions[c]) at = c + 1;
      m.actions.splice(at, 0, ...items);
      ma.ui.cursor = at + items.length - 1;
      return true;
    };

    let recLastT = 0;

    const pushRecordedAction = (a, now) => {
      const m = cur();
      if (!m) return;
      m.actions = m.actions || [];
      const need = m.actions.length === 0 ? 8 : 4;
      if (!ensureCapacity(need)) {
        stopRecording();
        return;
      }
      if (ma.ui.intervalMode === 'record' && m.actions.length && recLastT) {
        const delta = Math.round(now - recLastT);
        m.actions[m.actions.length - 1].delay = clampDelay(delta || MACRO_DEFAULT_DELAY);
      }
      a.delay = intervalDelay();
      m.actions.push(a);
      recLastT = now;
      ma.ui.cursor = m.actions.length - 1;
      paintActions();
    };

    const onRecKeyDown = (e) => {
      if (!ma.recording) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const usage = keyCodeFromEventCode(e.code);
      if (!usage) {
        toast('info', `按键 ${codeLabel(e.code)} 暂不支持录制`, { duration: 1800 });
        return;
      }
      pushRecordedAction({ actionType: MACRO_ACTION.KEYBOARD, keyCode: usage, isPress: true, delay: MACRO_DEFAULT_DELAY }, Date.now());
    };

    const onRecKeyUp = (e) => {
      if (!ma.recording) return;
      e.preventDefault();
      e.stopPropagation();
      const usage = keyCodeFromEventCode(e.code);
      if (!usage) return;
      pushRecordedAction({ actionType: MACRO_ACTION.KEYBOARD, keyCode: usage, isPress: false, delay: MACRO_DEFAULT_DELAY }, Date.now());
    };

    const onWinBlur = () => {
      if (ma.recording) {
        stopRecording();
        toast('info', '窗口失去焦点，已结束录制');
      }
      if (ma.capturing) {
        ma.capturing = false;
        paintEditor();
      }
    };

    const startRecording = () => {
      if (!cur() || ma.recording) return;
      ma.capturing = false;
      ma.recording = true;
      recLastT = 0;
      window.addEventListener('keydown', onRecKeyDown, true);
      window.addEventListener('keyup', onRecKeyUp, true);
      window.addEventListener('blur', onWinBlur);
      paintEditor();
      toast('info', '开始录制：直接在键盘上按键，再次点击「结束录制」或切换快捷指令前先停止', { duration: 2400 });
    };

    const stopRecording = () => {
      if (!ma.recording) return;
      ma.recording = false;
      window.removeEventListener('keydown', onRecKeyDown, true);
      window.removeEventListener('keyup', onRecKeyUp, true);
      window.removeEventListener('blur', onWinBlur);
      const m = cur();
      if (m?.actions?.length) ma.ui.cursor = m.actions.length - 1;
      paintEditor();
      const n = m?.actions?.length || 0;
      toast('ok', n ? `录制结束，共 ${n} 个动作，点击「写入设备」保存到键盘` : '录制结束，未录入任何动作');
    };

    const onCaptureKeyDown = (e) => {
      if (!ma.capturing) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const usage = keyCodeFromEventCode(e.code);
      ma.capturing = false;
      if (!usage) {
        toast('info', `按键 ${codeLabel(e.code)} 暂不支持插入`, { duration: 1800 });
        paintEditor();
        return;
      }
      const m = cur();
      if (!m) return;
      const d = intervalDelay();
      const ok = insertActions(m, [
        { actionType: MACRO_ACTION.KEYBOARD, keyCode: usage, isPress: true, delay: d },
        { actionType: MACRO_ACTION.KEYBOARD, keyCode: usage, isPress: false, delay: d },
      ]);
      paintEditor();
      if (ok) toast('ok', `已插入 ${codeLabel(e.code)} 按下 / 抬起`);
    };

    const startCapture = () => {
      if (ma.recording || !cur()) return;
      if (ma.capturing) {
        ma.capturing = false;
        paintEditor();
        return;
      }
      ma.capturing = true;
      paintEditor();
      toast('info', '请按下要插入的按键（任意单键，将生成 按下 + 抬起 两步动作）', { duration: 2400 });
    };

    /* ----- 快捷指令列表操作 ----- */
    const resetOnPick = () => {
      ma.ui.cursor = null;
      ma.ui.bindSlot = null;
      ma.ui.bindMacro = null;
      ma.ui.bindMode = 0;
      ma.ui.bindRepeat = 1;
    };

    const opNew = () => {
      if (!ma.work || ma.recording) return;
      const id = nextFreeMacroId(ma.work);
      if (id < 0) {
        toast('warn', `快捷指令槽位已满（最多 ${MAX_MACROS} 条）`);
        return;
      }
      if (!ensureCapacity(8)) return;
      const m = { id, name: `M${id + 1}`, actions: [] };
      ma.work.push(m);
      ma.work.sort((a, b) => a.id - b.id);
      ma.selectedId = id;
      resetOnPick();
      paintList();
      paintEditor();
      paintChrome();
      toast('info', `已新建 M${id + 1}，点击「开始录制」或在下方插入动作`);
    };

    const opCopy = () => {
      const m = cur();
      if (!m || ma.recording) return;
      const id = nextFreeMacroId(ma.work);
      if (id < 0) {
        toast('warn', `快捷指令槽位已满（最多 ${MAX_MACROS} 条）`);
        return;
      }
      const actions = (m.actions || []).map((a) => ({ ...a }));
      const need = actions.length ? 4 + actions.length * 4 : 0;
      if (!ensureCapacity(need)) return;
      const name = `${m.name || `M${m.id + 1}`}_copy`.slice(0, MACRO_NAME_MAX);
      const n = { id, name, actions };
      ma.work.push(n);
      ma.work.sort((a, b) => a.id - b.id);
      app.setMacroName(id, name);
      ma.selectedId = id;
      resetOnPick();
      paintList();
      paintEditor();
      paintChrome();
      toast('ok', `已复制为 M${id + 1}（${name}）`);
    };

    const opDelete = () => {
      const m = cur();
      if (!m || ma.recording) return;
      const bound = (km.entries || [])
        .map((e, slot) => ({ e, slot }))
        .filter(({ e }) => e.pageType === 6 && e.param1 === m.id);
      if (bound.length) {
        const names = bound.slice(0, 3).map(({ slot }) => keyBySlot.get(slot)?.name || `#${slot}`).join('、');
        toast('warn', `「${m.name}」已绑定到按键 ${names}${bound.length > 3 ? ' 等' : ''}，请先在下方键盘选中该键并「恢复默认」后再删除`, { duration: 4500 });
        return;
      }
      ma.work = ma.work.filter((x) => x.id !== m.id);
      app.deleteMacroName(m.id);
      const next = ma.work.find((x) => x.id > m.id) || ma.work[ma.work.length - 1] || null;
      ma.selectedId = next ? next.id : null;
      resetOnPick();
      paintList();
      paintEditor();
      paintChrome();
      toast('info', `已删除快捷指令「${m.name}」（写入设备后生效）`);
    };

    const opExport = () => {
      if (!ma.work) return;
      try {
        const payload = {
          app: 'WEIKAV Local Driver',
          kind: 'macro-export',
          version: 1,
          exportedAt: new Date().toISOString(),
          macros: ma.work.map((m) => ({ id: m.id, name: m.name, actions: m.actions || [] })),
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'weikav-macros.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast('ok', `已导出 ${payload.macros.length} 条快捷指令为 weikav-macros.json`);
      } catch (err) {
        toast('warn', `导出失败：${err?.message || err}`);
      }
    };

    const opImport = async (file) => {
      if (!file || !ma.work) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const arr = Array.isArray(data) ? data : (Array.isArray(data?.macros) ? data.macros : null);
        if (!arr) throw new Error('JSON 中缺少 macros 数组');
        const src = [];
        for (const item of arr) {
          if (!item || !Array.isArray(item.actions)) continue;
          const actions = item.actions.map(sanitizeImportedAction).filter(Boolean);
          const name = String(item.name || '').trim().slice(0, MACRO_NAME_MAX) || '导入宏';
          src.push({ name, actions });
        }
        if (!src.length) throw new Error('没有可导入的快捷指令（动作格式不符）');
        let added = 0;
        let skipped = 0;
        for (const item of src) {
          const id = nextFreeMacroId(ma.work);
          if (id < 0) {
            skipped++;
            continue;
          }
          const need = item.actions.length ? 4 + item.actions.length * 4 : 0;
          if (macroUsedBytes(ma.work) + need > capacity()) {
            skipped++;
            continue;
          }
          const m = { id, name: item.name, actions: item.actions };
          ma.work.push(m);
          ma.work.sort((a, b) => a.id - b.id);
          app.setMacroName(id, item.name);
          ma.selectedId = id;
          added++;
        }
        if (added) resetOnPick();
        paintList();
        paintEditor();
        paintChrome();
        if (added) toast('ok', `已导入 ${added} 条快捷指令${skipped ? `，${skipped} 条因空间或槽位不足被跳过` : ''}，写入设备后生效`);
        else toast('warn', `未能导入：${skipped ? '设备快捷指令空间或槽位不足' : '没有有效数据'}`);
      } catch (err) {
        toast('warn', `导入失败：${err?.message || err}`);
      }
    };

    /* ----- 写入 / 回退 ----- */
    const write = async () => {
      if (ma.saving) return;
      const mN = changedMacroCount();
      const kN = km.edited?.size || 0;
      if (!mN && !kN) return;
      if (ma.recording) {
        toast('info', '正在录制中，请先结束录制再写入');
        return;
      }
      ma.saving = true;
      km.saving = true;
      paintChrome();
      try {
        if (mN) await session.setMacros(ma.work);
        if (kN) {
          await session.setKeyTable(km.work);
          km.base = km.work.slice();
          km.edited = new Set();
        }
        if (mN) ma.base = cloneMacros(ma.work);
        ma.dirty = false;
        const parts = [];
        if (mN) parts.push(`快捷指令（${mN} 项）`);
        if (kN) parts.push(`按键绑定（${kN} 个键）`);
        toast('ok', `已写入设备：${parts.join('、')}`);
      } catch (err) {
        toast('warn', `写入失败：${err?.message || err}`);
      } finally {
        ma.saving = false;
        km.saving = false;
        paintChrome();
        paintList();
        paintKeys();
        paintBindForm();
      }
    };

    const revert = () => {
      if (ma.recording) stopRecording();
      ma.capturing = false;
      if (ma.base) {
        ma.work = cloneMacros(ma.base);
        if (!ma.work.some((m) => m.id === ma.selectedId)) ma.selectedId = ma.work[0]?.id ?? null;
        // 名称存在本地设置里：放弃修改时把已删 / 已改名的宏名恢复为写入时的状态，并清掉未写入新宏的残留名称
        const baseIds = new Set(ma.work.map((m) => m.id));
        for (const m of ma.work) app.setMacroName(m.id, m.name || '');
        const savedNames = app.settings.macroNames?.[dev.profile.model] || {};
        for (const key of Object.keys(savedNames)) {
          if (!baseIds.has(Number(key))) app.deleteMacroName(Number(key));
        }
      }
      if (km.base) {
        km.work = km.base.slice();
        km.entries = splitEntries(km.work);
        km.edited = new Set();
      }
      resetOnPick();
      paintList();
      paintEditor();
      paintChrome();
      toast('info', '已放弃未写入的修改');
    };

    const doBind = () => {
      const slot = ma.ui.bindSlot;
      if (slot === null || slot === undefined || !km.work) return;
      if (ma.recording) return;
      const raw = ma.ui.bindMacro !== null && ma.ui.bindMacro !== undefined ? ma.ui.bindMacro : (ma.selectedId ?? 'none');
      if (raw === 'none') {
        doClearBind();
        return;
      }
      const m = ma.work.find((x) => x.id === Number(raw));
      if (!m) {
        toast('warn', '请选择要绑定的快捷指令');
        return;
      }
      if (!m.actions?.length) {
        toast('warn', `快捷指令「${m.name}」还没有动作，请先录制或插入动作`);
        return;
      }
      const mode = ma.ui.bindMode ?? 0;
      const repeat = mode === 1 ? Math.max(1, Math.min(255, ma.ui.bindRepeat || 1)) : 0;
      const bytes = encodeKey({ page: 'MACRO', param1: m.id, param2: mode, param3: repeat }, km.frameVersion);
      applyBytesToSlot(slot, bytes);
      paintList();
      paintKeys();
      paintBindForm();
      paintChrome();
      const keyName = keyBySlot.get(slot)?.name || `#${slot}`;
      toast('ok', `已将「${m.name}」绑定到 ${keyName}（${macroModeOf(mode).label}${mode === 1 ? ` ×${repeat}` : ''}），写入设备后生效`);
    };

    const doClearBind = () => {
      const slot = ma.ui.bindSlot;
      if (slot === null || slot === undefined || !km.work) return;
      applyBytesToSlot(slot, encodeKey({ page: 'DEFAULT' }));
      ma.ui.bindMacro = 'none';
      ma.ui.bindMode = 0;
      ma.ui.bindRepeat = 1;
      paintList();
      paintKeys();
      paintBindForm();
      paintChrome();
      toast('info', `已恢复 ${keyBySlot.get(slot)?.name || '该键'} 的默认映射，写入设备后生效`);
    };

    /* ----- 事件 ----- */
    const onClick = (e) => {
      // 键盘物理键（绑定选择）
      const keyEl = e.target.closest('[data-macro-key]');
      if (keyEl) {
        if (!km.work) {
          toast('info', '按键映射还在读取中，请稍候');
          return;
        }
        selectBindSlot(+keyEl.dataset.macroKey);
        return;
      }

      // 快捷指令列表
      const item = e.target.closest('.macro-item');
      if (item) {
        selectMacro(+item.dataset.macroId);
        return;
      }

      // 动作行操作
      const moveBtn = e.target.closest('[data-action-move]');
      if (moveBtn) {
        const m = cur();
        if (!m || ma.recording) return;
        const i = +moveBtn.dataset.actionMove;
        const j = i + (+moveBtn.dataset.dir);
        if (j < 0 || j >= m.actions.length) return;
        [m.actions[i], m.actions[j]] = [m.actions[j], m.actions[i]];
        if (ma.ui.cursor === i) ma.ui.cursor = j;
        else if (ma.ui.cursor === j) ma.ui.cursor = i;
        paintActions();
        return;
      }
      const delBtn = e.target.closest('[data-action-del]');
      if (delBtn) {
        const m = cur();
        if (!m || ma.recording) return;
        const i = +delBtn.dataset.actionDel;
        m.actions.splice(i, 1);
        if (ma.ui.cursor === i) ma.ui.cursor = m.actions[i] ? i : (m.actions.length ? m.actions.length - 1 : null);
        else if (ma.ui.cursor > i) ma.ui.cursor--;
        paintActions();
        return;
      }
      const modeBtn = e.target.closest('[data-bind-mode]');
      if (modeBtn) {
        ma.ui.bindMode = +modeBtn.dataset.bindMode;
        paintBindForm();
        return;
      }
      const intervalBtn = e.target.closest('[data-interval]');
      if (intervalBtn && !intervalBtn.disabled) {
        ma.ui.intervalMode = intervalBtn.dataset.interval;
        ma.capturing = false;
        paintEditor();
        return;
      }
      const row = e.target.closest('.ma-row[data-action-idx]');
      if (row && !e.target.closest('input, button')) {
        const idx = +row.dataset.actionIdx;
        ma.ui.cursor = ma.ui.cursor === idx ? null : idx;
        root.querySelectorAll('.ma-row[data-action-idx]').forEach((el) => el.classList.toggle('on', +el.dataset.actionIdx === ma.ui.cursor));
        return;
      }

      // 动作 / 列表 / 绑定按钮
      const opBtn = e.target.closest('[data-macro-op]');
      if (opBtn && !opBtn.disabled) {
        const op = opBtn.dataset.macroOp;
        if (op === 'new') opNew();
        else if (op === 'copy') opCopy();
        else if (op === 'delete') opDelete();
        else if (op === 'export') opExport();
        else if (op === 'import') root.querySelector('[data-macro-file]')?.click();
        else if (op === 'start-record') startRecording();
        else if (op === 'stop-record') stopRecording();
        else if (op === 'capture-key') startCapture();
        else if (op === 'insert-mouse') {
          const m = cur();
          if (!m || ma.recording) return;
          const mk = MACRO_MOUSE_KEYS.find((k) => k.value === ma.ui.mouseKey) || MACRO_MOUSE_KEYS[0];
          const d = intervalDelay();
          const ok = insertActions(m, [
            { actionType: MACRO_ACTION.MOUSE, keyCode: mk.value, isPress: true, delay: d },
            { actionType: MACRO_ACTION.MOUSE, keyCode: mk.value, isPress: false, delay: d },
          ]);
          ma.capturing = false;
          paintEditor();
          if (ok) toast('ok', `已插入 ${mk.name} 按下 / 抬起`);
        } else if (op === 'clear') {
          const m = cur();
          if (!m || ma.recording || !m.actions?.length) return;
          m.actions = [];
          ma.ui.cursor = null;
          paintEditor();
          toast('info', '已清空当前快捷指令的全部动作（写入设备后生效）');
        } else if (op === 'bind-apply') doBind();
        else if (op === 'bind-clear') doClearBind();
        return;
      }

      // 顶部工具栏
      const act = e.target.closest('[data-macro-act]');
      if (act) {
        const a = act.dataset.macroAct;
        if (a === 'write') write();
        else if (a === 'revert') revert();
        else if (a === 'reload') {
          if (ma.recording) stopRecording();
          ma.capturing = false;
          state.keymap = null;
          state.macro = null;
          app.render();
        }
      }
    };

    const onInput = (e) => {
      const el = e.target;
      if (el.matches('[data-macro-name]')) {
        const m = cur();
        if (!m) return;
        m.name = el.value.slice(0, MACRO_NAME_MAX);
        app.setMacroName(m.id, m.name.trim() || `M${m.id + 1}`);
        paintList();
        return;
      }
      if (el.matches('[data-action-delay]')) {
        const m = cur();
        const i = +el.dataset.actionDelay;
        if (!m?.actions?.[i]) return;
        const v = Number(el.value);
        if (!Number.isFinite(v) || v < 0) return;
        m.actions[i].delay = Math.min(60000, Math.round(v));
        return;
      }
      if (el.matches('[data-macro-fixed]')) {
        const v = Number(el.value);
        if (Number.isFinite(v) && v >= 0) ma.ui.fixedDelay = Math.min(60000, Math.round(v));
        return;
      }
      if (el.matches('[data-bind-repeat]')) {
        const v = Number(el.value);
        if (Number.isFinite(v) && v >= 1) ma.ui.bindRepeat = Math.min(255, Math.round(v));
      }
    };

    const onChange = (e) => {
      const el = e.target;
      if (el.matches('[data-macro-name]')) {
        const m = cur();
        if (!m) return;
        const nm = app.setMacroName(m.id, el.value);
        m.name = nm;
        el.value = nm;
        paintList();
        paintChrome();
        return;
      }
      if (el.matches('[data-action-delay]')) {
        const m = cur();
        const i = +el.dataset.actionDelay;
        if (!m?.actions?.[i]) return;
        m.actions[i].delay = clampDelay(el.value);
        el.value = m.actions[i].delay;
        paintActions();
        return;
      }
      if (el.matches('[data-macro-fixed]')) {
        ma.ui.fixedDelay = clampDelay(el.value);
        el.value = ma.ui.fixedDelay;
        return;
      }
      if (el.matches('[data-bind-repeat]')) {
        ma.ui.bindRepeat = Math.max(1, Math.min(255, Math.round(Number(el.value) || 1)));
        el.value = ma.ui.bindRepeat;
        return;
      }
      if (el.matches('[data-bind-macro]')) {
        ma.ui.bindMacro = el.value === 'none' ? 'none' : Number(el.value);
        paintBindForm();
        return;
      }
      if (el.matches('[data-macro-mouse]')) {
        ma.ui.mouseKey = Number(el.value) || 1;
        return;
      }
      if (el.matches('[data-macro-file]')) {
        const f = el.files?.[0];
        el.value = '';
        if (f) opImport(f);
      }
    };

    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    window.addEventListener('keydown', onCaptureKeyDown, true);

    ctx.onDispose(() => {
      if (ma.recording) {
        ma.recording = false;
        window.removeEventListener('keydown', onRecKeyDown, true);
        window.removeEventListener('keyup', onRecKeyUp, true);
        window.removeEventListener('blur', onWinBlur);
      }
      ma.capturing = false;
      window.removeEventListener('keydown', onCaptureKeyDown, true);
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('change', onChange);
      ro?.disconnect();
    });

    /* ----- 初始化 ----- */
    if (!km.work || !ma.work) {
      load();
    } else {
      bindScroller();
      fitKeyboard();
      paintChrome();
    }
  },
};

function maBusy(ctx) {
  const ma = ctx.state.macro;
  return !!(ma?.recording || ma?.saving);
}
