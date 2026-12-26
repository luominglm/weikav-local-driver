// 高级键页：SOCD / MT 双效点击 / TGL 切换开关 / CB 组合键
// 说明：高级键与改键共用同一张 128 槽位键表（state.keymap），保存后同样通过「写入设备」整表下发。
import { ICONS, esc, toast } from '../core/ui.js';
import { ADV_BY_ID, BASIC_KEYS, MODIFIER_KEYS, SOCD_MODES, keyName, socdModeName } from '../core/device-options.js';
import {
  bytesEqual, computeLayout, decodeAdvanced, decodeKey, encodeAdvanced, encodeKey, isAdvancedEntry, splitEntries,
} from '../core/keymap-codec.js';

/** 每种类型需要绑定的键位字段 */
const FIELDS = {
  SOCD: [
    { k: 'key1', label: '按键 1', pool: 'basic', hint: '参与优先级判定的第一个按键' },
    { k: 'key2', label: '按键 2', pool: 'basic', hint: '参与优先级判定的第二个按键' },
  ],
  MT: [
    { k: 'tap', label: '单击键', pool: 'basic', hint: '轻点一下时触发' },
    { k: 'hold', label: '按住键', pool: 'basic', hint: '按住不放时触发' },
  ],
  TGL: [
    { k: 'key', label: '触发键', pool: 'basic', hint: '单击切换开启 / 关闭持续触发' },
  ],
  CB: [
    { k: 'mod1', label: '修饰键 1', pool: 'mod', hint: '左侧修饰键' },
    { k: 'mod2', label: '修饰键 2', pool: 'mod', optional: true, hint: '可再叠加一个修饰键' },
    { k: 'regular', label: '常规键', pool: 'basic', hint: '组合中最后按下的普通按键' },
  ],
};

const MT_MIN = 10;
const MT_MAX = 1000;
const MT_STEP = 10;

function defaultsFor(type) {
  if (type === 'SOCD') return { type: 'SOCD', mode: 3, key1: 0, key2: 0 };
  if (type === 'MT') return { type: 'MT', tap: 0, hold: 0, time: 400 };
  if (type === 'TGL') return { type: 'TGL', key: 0 };
  if (type === 'CB') return { type: 'CB', mod1: 0, mod2: 0, regular: 0 };
  return null;
}

function draftFromEntry(entry) {
  if (!isAdvancedEntry(entry)) return null;
  const d = decodeAdvanced(entry);
  if (!d) return null;
  return { ...defaultsFor(d.type), ...d };
}

/** 校验草稿，返回错误文案；空串表示可以保存 */
function validate(d) {
  if (!d) return '请选择一种高级键类型';
  switch (d.type) {
    case 'SOCD':
      if (!d.key1 || !d.key2) return '请为按键 1 与按键 2 各选择一个按键';
      if (d.key1 === d.key2) return '按键 1 与按键 2 不能是同一个键';
      return '';
    case 'MT':
      if (!d.tap || !d.hold) return '请选择单击键与按住键';
      if (d.tap === d.hold) return '单击键与按住键不能是同一个键';
      if (!(d.time >= MT_MIN && d.time <= MT_MAX)) return `触发时间需在 ${MT_MIN} – ${MT_MAX} ms 之间`;
      return '';
    case 'TGL':
      if (!d.key) return '请选择触发键';
      return '';
    case 'CB':
      if (!d.mod1 && !d.mod2) return '至少选择 1 个修饰键';
      if (!d.regular) return '请选择常规键';
      if (d.mod1 && d.mod2 && d.mod1 === d.mod2) return '两个修饰键不能重复';
      return '';
    default:
      return '不支持的高级键类型';
  }
}

function summaryOf(d) {
  if (!d) return '';
  switch (d.type) {
    case 'SOCD':
      return `${d.key1 ? keyName(d.key1) : '按键 1'} / ${d.key2 ? keyName(d.key2) : '按键 2'} · ${socdModeName(d.mode)}`;
    case 'MT':
      return `单击 ${d.tap ? keyName(d.tap) : '—'} · 按住 ${d.hold ? keyName(d.hold) : '—'} · ${d.time} ms`;
    case 'TGL':
      return `切换 ${d.key ? keyName(d.key) : '—'}`;
    case 'CB':
      return [d.mod1 && keyName(d.mod1), d.mod2 && keyName(d.mod2), d.regular && keyName(d.regular)].filter(Boolean).join(' + ') || '—';
    default:
      return '';
  }
}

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

function pctOf(v, min, max) {
  return `${Math.round(((v - min) / (max - min)) * 100)}%`;
}

export const AdvancedView = {
  id: 'advanced',
  label: '高级键',
  icon: ICONS.chip,
  title: '高级键',
  subtitle: () => 'SOCD 双键优先级、MT 双效点击、TGL 切换开关与 CB 组合键',
  needsDevice: true,

  render(ctx) {
    const dev = ctx.state.device;
    if (!dev) return '';
    const layout = computeLayout(dev.profile);
    const km = ctx.state.keymap;
    const advCfg = dev.profile.advancedKeys || {};
    const max = advCfg.max || 40;
    const bound = km?.entries ? km.entries.filter(isAdvancedEntry).length : 0;
    const fv = km?.frameVersion ?? (dev.info?.frameVersion || 0);
    return `
      <div class="keymap adv-page">
        <div class="panel km-toolbar">
          <div class="km-info">
            <span class="km-title">${esc(dev.profile.model)}</span>
            <span class="km-sub">${layout.keys.length} 个按键 · 槽位 0 - 127</span>
            <span class="edit-chip adv-count" data-live="adv-count">已绑定 ${bound} / ${max}</span>
            <span class="edit-chip" data-live="edit-count">未修改</span>
          </div>
          <div class="km-actions">
            <button class="btn ghost sm" data-adv-act="reload">${ICONS.refresh}<span>重新读取</span></button>
            <button class="btn ghost sm" data-adv-act="revert">${ICONS.reset}<span>放弃修改</span></button>
            <button class="btn primary sm" data-adv-act="write" data-live="write-btn">${ICONS.check}<span>写入设备</span></button>
          </div>
        </div>

        <div class="km-main">
          <section class="panel kb-panel">
            <div class="kb-scroll">
              <div class="kb" data-kb style="width:calc(var(--u) * ${layout.width});height:calc(var(--u) * ${layout.height})">
                ${layout.keys.map((k) => this._keyHtml(k, this._infoOf(km?.entries?.[k.value], k, fv, ctx.app))).join('')}
              </div>
            </div>
            <div class="kb-legend">
              <span><i class="lg lg-default"></i>默认映射</span>
              <span><i class="lg lg-adv-socd"></i>SOCD</span>
              <span><i class="lg lg-adv-mt"></i>MT</span>
              <span><i class="lg lg-adv-tgl"></i>TGL</span>
              <span><i class="lg lg-adv-cb"></i>CB</span>
              <span><i class="lg lg-selected"></i>当前选中</span>
              <span class="muted">提示：点击键盘上的按键为其绑定高级功能</span>
            </div>
          </section>

          <aside class="panel picker-panel adv-panel" data-adv-panel>
            ${this._panelHtml(ctx)}
          </aside>
        </div>
      </div>`;
  },

  _infoOf(entry, k, fv, app) {
    const decoded = decodeKey(entry, fv, (id) => app?.macroName?.(id));
    if (!decoded) return { main: k.name, sub: '', custom: false, advType: null };
    const adv = isAdvancedEntry(entry) ? (decoded.adv?.type || 'SOCD') : null;
    return { main: decoded.name, sub: k.name, custom: true, advType: adv };
  },

  _keyHtml(k, info) {
    const main = info.main || k.name;
    const cls = ['kb-key', info.custom ? 'custom' : '', info.advType ? `adv adv-${info.advType.toLowerCase()}` : ''].filter(Boolean).join(' ');
    return `<button class="${cls}" data-slot="${k.value}"
      style="left:calc(var(--u) * ${k.x.toFixed(3)});top:calc(var(--u) * ${k.y.toFixed(3)});width:calc(var(--u) * ${k.w.toFixed(3)});height:calc(var(--u) * ${k.h});"
      title="${esc(k.name)}${info.custom ? ' → ' + esc(main) : ''}">
      <span class="kb-key-main ${labelClass(main)}">${esc(main)}</span>
      ${info.sub ? `<span class="kb-key-sub">${esc(info.sub)}</span>` : ''}
      <i class="kb-key-dot"></i>
    </button>`;
  },

  _emptyHtml() {
    return `
      <div class="picker-empty">
        <div class="pe-ico">${ICONS.chip}</div>
        <strong>选择一个按键绑定高级功能</strong>
        <p>点击左侧键盘上的任意按键，再选择 SOCD、MT 双效点击、TGL 切换开关或 CB 组合键，设置参数后保存，最后点「写入设备」下发。</p>
      </div>`;
  },

  _candHtml(pool, query) {
    const list = pool === 'mod' ? MODIFIER_KEYS : BASIC_KEYS;
    const q = (query || '').trim().toLowerCase();
    const shown = q ? list.filter((c) => c.name.toLowerCase().includes(q)) : list;
    if (!shown.length) return `<div class="cand-empty">没有匹配的按键</div>`;
    return shown.map((c) => `<button class="cand" data-adv-key="${c.value}" title="${esc(c.name)}">${esc(c.name)}</button>`).join('');
  },

  _panelHtml(ctx) {
    const dev = ctx.state.device;
    const km = ctx.state.keymap;
    const slot = km?.selected;
    if (slot === null || slot === undefined) return this._emptyHtml();
    const layout = computeLayout(dev.profile);
    const keyInfo = layout.keys.find((k) => k.value === slot) || { name: `#${slot}`, value: slot };
    const fv = km?.frameVersion ?? (dev.info?.frameVersion || 0);
    const entry = km?.entries?.[slot];
    const decoded = decodeKey(entry, fv, (id) => ctx.app?.macroName?.(id));
    const allowed = (dev.profile.advancedKeys?.types || []).filter((t) => ADV_BY_ID[t]);
    const draft = km.advDraft;
    const err = draft ? validate(draft) : '';
    const fields = draft ? FIELDS[draft.type] || [] : [];
    const active = km.advField && fields.some((f) => f.k === km.advField) ? km.advField : fields[0]?.k;
    const activeField = fields.find((f) => f.k === active);
    const hasEntry = isAdvancedEntry(entry);

    return `
      <div class="picker-head">
        <div class="picker-key">
          <span class="pk-phys">${esc(keyInfo.name)}</span>
          <span class="pk-arrow">${ICONS.arrowRight}</span>
          <span class="pk-cur ${decoded ? 'is-custom' : ''}">${esc(decoded ? decoded.name : keyInfo.name + '（默认）')}</span>
        </div>
        ${hasEntry ? `<button class="btn ghost xs" data-adv="clear" title="移除该键的高级功能，恢复默认映射">${ICONS.close}<span>清除</span></button>` : ''}
      </div>

      ${allowed.length ? `
        <div class="adv-types" role="tablist" aria-label="高级键类型">
          ${allowed.map((t) => {
            const meta = ADV_BY_ID[t];
            return `<button class="adv-type adv-t-${t.toLowerCase()} ${draft?.type === t ? 'on' : ''}" data-adv-type="${t}" role="tab" aria-selected="${draft?.type === t}">
              <b>${esc(meta.title)}</b><small>${esc(meta.sub)}</small>
            </button>`;
          }).join('')}
        </div>
      ` : `<div class="adv-notice">${ICONS.info}<span>当前型号（${esc(dev.profile.model)}）未配置高级键能力</span></div>`}

      ${draft ? `
        <div class="adv-desc">
          <span class="adv-tag adv-tag-${draft.type.toLowerCase()}">${draft.type}</span>
          <p>${esc(ADV_BY_ID[draft.type]?.desc || '')}</p>
        </div>

        ${draft.type === 'SOCD' ? `
          <div class="adv-section-title">优先级模式</div>
          <div class="adv-modes" role="radiogroup" aria-label="SOCD 模式">
            ${SOCD_MODES.map((m) => `
              <button class="adv-mode ${draft.mode === m.value ? 'on' : ''}" data-adv-mode="${m.value}" role="radio" aria-checked="${draft.mode === m.value}">
                <span class="am-radio"><i></i></span>
                <span class="am-text"><b>${esc(m.name)}</b><small>${esc(m.desc)}</small></span>
              </button>`).join('')}
          </div>
        ` : ''}

        <div class="adv-section-title">${draft.type === 'MT' ? '触发键位' : draft.type === 'CB' ? '组合键位' : draft.type === 'TGL' ? '触发键' : '参与按键'}</div>
        <div class="adv-fields">
          ${fields.map((f) => {
            const set = !!draft[f.k];
            return `<button class="adv-field ${active === f.k ? 'active' : ''} ${set ? 'has' : ''}" data-adv-field="${f.k}" title="${esc(f.hint || '')}">
              <span class="af-label">${esc(f.label)}${f.optional ? '<em>可选</em>' : ''}</span>
              <span class="af-val">${set ? esc(keyName(draft[f.k])) : '点击选择'}</span>
            </button>`;
          }).join('')}
        </div>

        ${draft.type === 'MT' ? `
          <div class="adv-time">
            <div class="ctrl-row">
              <label for="mt-time">触发时间</label>
              <span class="ctrl-val"><b data-live="adv-time">${draft.time}</b><small>ms</small></span>
            </div>
            <input type="range" id="mt-time" min="${MT_MIN}" max="${MT_MAX}" step="${MT_STEP}" value="${draft.time}" data-adv-time style="--fill:${pctOf(draft.time, MT_MIN, MT_MAX)}"/>
            <div class="ticks"><span>${MT_MIN}ms 更快</span><span>${MT_MAX}ms 更稳</span></div>
          </div>
        ` : ''}

        ${activeField ? `
          <div class="adv-picker">
            <div class="adv-picker-head">
              <span>为 <b>${esc(activeField.label)}</b> 选择按键</span>
              <span class="muted">${activeField.pool === 'mod' ? '仅修饰键' : '基础按键'}</span>
            </div>
            <div class="picker-search">
              <input type="search" placeholder="搜索按键名称，例如 A / 空格 / Ctrl" value="${esc(km.advQuery || '')}" data-adv-search />
            </div>
            <div class="picker-grid" data-live="adv-cands">${this._candHtml(activeField.pool, km.advQuery)}</div>
          </div>
        ` : ''}

        <div class="adv-summary">
          <span class="as-k">效果</span>
          <span class="as-v" data-live="adv-summary">${esc(summaryOf(draft))}</span>
        </div>
        ${err ? `<div class="adv-error" data-live="adv-error">${ICONS.warn}<span>${esc(err)}</span></div>` : `<div class="adv-error hidden" data-live="adv-error"></div>`}

        <div class="adv-actions">
          <button class="btn ghost sm" data-adv="reset">取消</button>
          <button class="btn primary sm" data-adv="save" data-live="adv-save" ${err ? 'disabled' : ''}>${ICONS.check}<span>保存到槽位</span></button>
        </div>
      ` : (allowed.length ? `
        <div class="adv-pick-type">${ICONS.info}<span>在上方选择一种高级键类型后开始配置</span></div>
      ` : '')}
    `;
  },

  mount(root, ctx) {
    const { app, state } = ctx;
    const dev = state.device;
    const session = dev.session;
    const layout = computeLayout(dev.profile);
    const keyBySlot = new Map(layout.keys.map((k) => [k.value, k]));

    // 与改键页共用同一份键表缓存，保证两页之间编辑状态一致
    const km = state.keymap || (state.keymap = {
      base: null, work: null, entries: null, edited: new Set(), selected: null,
      tab: 'keyboard', query: '', frameVersion: dev.info?.frameVersion || 0, cands: [],
    });
    km.edited = km.edited || new Set();
    km.frameVersion = dev.info?.frameVersion || 0;
    km.advDraft = km.advDraft || null;
    km.advField = km.advField || null;
    km.advQuery = km.advQuery || '';

    const kbEl = () => root.querySelector('[data-kb]');
    const panelEl = () => root.querySelector('[data-adv-panel]');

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
    const infoOf = (slot) => {
      const k = keyBySlot.get(slot) || { name: `#${slot}`, value: slot };
      return this._infoOf(km.entries?.[slot], k, km.frameVersion, app);
    };

    const paintKey = (slot) => {
      const el = root.querySelector(`.kb-key[data-slot="${slot}"]`);
      const k = keyBySlot.get(slot);
      if (!el || !k) return;
      const info = infoOf(slot);
      el.classList.toggle('custom', info.custom);
      el.classList.toggle('adv', !!info.advType);
      el.classList.remove('adv-socd', 'adv-mt', 'adv-tgl', 'adv-cb');
      if (info.advType) el.classList.add(`adv-${info.advType.toLowerCase()}`);
      const main = el.querySelector('.kb-key-main');
      if (main) {
        main.textContent = info.main;
        main.className = `kb-key-main ${labelClass(info.main)}`;
      }
      let sub = el.querySelector('.kb-key-sub');
      if (info.sub) {
        if (!sub) {
          sub = document.createElement('span');
          sub.className = 'kb-key-sub';
          el.appendChild(sub);
        }
        sub.textContent = info.sub;
      } else if (sub) {
        sub.remove();
      }
      el.title = `${k.name}${info.custom ? ' → ' + info.main : ''}`;
    };

    const paintChrome = () => {
      const advCfg = dev.profile.advancedKeys || {};
      const max = advCfg.max || 40;
      const bound = km.entries ? km.entries.filter(isAdvancedEntry).length : 0;
      const cnt = root.querySelector('[data-live="adv-count"]');
      if (cnt) cnt.textContent = `已绑定 ${bound} / ${max}`;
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

    const paintSelection = () => {
      root.querySelectorAll('.kb-key').forEach((el) => el.classList.toggle('selected', +el.dataset.slot === km.selected));
    };

    const paintPanel = () => {
      const p = panelEl();
      if (!p) return;
      p.innerHTML = this._panelHtml(ctx);
    };

    /** 只刷新校验 / 汇总相关的局部 DOM（不重建面板，避免输入框失焦） */
    const paintDraftState = () => {
      const d = km.advDraft;
      const errEl = root.querySelector('[data-live="adv-error"]');
      const sumEl = root.querySelector('[data-live="adv-summary"]');
      const saveBtn = root.querySelector('[data-live="adv-save"]');
      if (sumEl) sumEl.textContent = summaryOf(d);
      const err = d ? validate(d) : '';
      if (errEl) {
        errEl.classList.toggle('hidden', !err);
        errEl.innerHTML = err ? `${ICONS.warn}<span>${esc(err)}</span>` : '';
      }
      if (saveBtn) saveBtn.disabled = !!err || !d;
      // 字段显示值同步
      if (d) {
        (FIELDS[d.type] || []).forEach((f) => {
          const btn = root.querySelector(`.adv-field[data-adv-field="${f.k}"]`);
          if (!btn) return;
          const v = btn.querySelector('.af-val');
          if (v) v.textContent = d[f.k] ? keyName(d[f.k]) : '点击选择';
          btn.classList.toggle('has', !!d[f.k]);
        });
      }
    };

    const selectSlot = (slot) => {
      km.selected = slot;
      km.advDraft = draftFromEntry(km.entries?.[slot]);
      km.advField = km.advDraft ? (FIELDS[km.advDraft.type]?.[0]?.k || null) : null;
      km.advQuery = '';
      paintSelection();
      paintPanel();
    };

    /* ----- 读取 / 写入整表 ----- */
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
        km.advDraft = null;
        km.advField = null;
        km.advQuery = '';
        km.saving = false;
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(+el.dataset.slot));
        paintChrome();
        paintSelection();
        paintPanel();
      } catch (err) {
        toast('warn', `读取按键映射失败：${err?.message || err}`);
      } finally {
        kb?.classList.remove('is-loading');
      }
    };

    const write = async () => {
      if (!km.edited.size || km.saving || !km.work) return;
      km.saving = true;
      paintChrome();
      try {
        await session.setKeyTable(km.work);
        km.base = km.work.slice();
        km.edited = new Set();
        toast('ok', '高级键设置已写入设备');
      } catch (err) {
        toast('warn', `写入失败：${err?.message || err}`);
      } finally {
        km.saving = false;
        paintChrome();
        paintPanel();
      }
    };

    const applyBytes = (slot, bytes) => {
      km.work.set(bytes, slot * 4);
      km.entries[slot] = { pageType: bytes[0], param1: bytes[1], param2: bytes[2], param3: bytes[3] };
      const baseBytes = km.base.subarray(slot * 4, slot * 4 + 4);
      if (bytesEqual(bytes, baseBytes)) km.edited.delete(slot);
      else km.edited.add(slot);
      paintKey(slot);
      paintChrome();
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

      const typeBtn = e.target.closest('[data-adv-type]');
      if (typeBtn) {
        const t = typeBtn.dataset.advType;
        if (!km.advDraft || km.advDraft.type !== t) {
          km.advDraft = defaultsFor(t);
          km.advQuery = '';
        }
        km.advField = FIELDS[t]?.[0]?.k || null;
        paintPanel();
        return;
      }

      const modeBtn = e.target.closest('[data-adv-mode]');
      if (modeBtn && km.advDraft) {
        km.advDraft.mode = +modeBtn.dataset.advMode;
        paintPanel();
        return;
      }

      const fieldBtn = e.target.closest('[data-adv-field]');
      if (fieldBtn && km.advDraft) {
        km.advField = fieldBtn.dataset.advField;
        km.advQuery = '';
        paintPanel();
        return;
      }

      const cand = e.target.closest('[data-adv-key]');
      if (cand && km.advDraft && km.advField) {
        km.advDraft[km.advField] = +cand.dataset.advKey;
        const fields = FIELDS[km.advDraft.type] || [];
        const curIdx = fields.findIndex((f) => f.k === km.advField);
        // 优先跳到下一个还没填的必填字段；都填过了（例如修改预设好的高级键）则按顺序切到下一字段
        const nextEmpty = fields.find((f) => !f.optional && !km.advDraft[f.k]);
        km.advField = nextEmpty ? nextEmpty.k : (fields[curIdx + 1]?.k || km.advField);
        km.advQuery = '';
        paintPanel();
        return;
      }

      const advAct = e.target.closest('[data-adv]')?.dataset.adv;
      if (advAct === 'save' && km.advDraft && km.selected !== null) {
        if (validate(km.advDraft)) return;
        const bytes = encodeAdvanced(km.advDraft.type, km.advDraft);
        applyBytes(km.selected, bytes);
        const slotName = keyBySlot.get(km.selected)?.name || `#${km.selected}`;
        toast('ok', `已在 ${slotName} 上配置 ${km.advDraft.type}，点击「写入设备」后生效`);
        paintPanel();
        return;
      }
      if (advAct === 'clear' && km.selected !== null && km.work) {
        const k = keyBySlot.get(km.selected);
        applyBytes(km.selected, encodeKey({ page: 'DEFAULT' }));
        km.advDraft = null;
        km.advField = null;
        paintPanel();
        toast('info', `已清除 ${k?.name || '#' + km.selected} 的高级功能`);
        return;
      }
      if (advAct === 'reset') {
        km.advDraft = draftFromEntry(km.entries?.[km.selected]);
        km.advField = km.advDraft ? (FIELDS[km.advDraft.type]?.[0]?.k || null) : null;
        km.advQuery = '';
        paintPanel();
        return;
      }

      const act = e.target.closest('[data-adv-act]')?.dataset.advAct;
      if (act === 'write') write();
      if (act === 'revert') {
        if (!km.base) return;
        km.work = km.base.slice();
        km.entries = splitEntries(km.work);
        km.edited = new Set();
        km.advDraft = draftFromEntry(km.entries[km.selected]);
        km.advField = km.advDraft ? (FIELDS[km.advDraft.type]?.[0]?.k || null) : null;
        root.querySelectorAll('.kb-key').forEach((el) => paintKey(+el.dataset.slot));
        paintChrome();
        paintPanel();
        toast('info', '已放弃未写入的修改');
      }
      if (act === 'reload') {
        state.keymap = null;
        app.render();
      }
    };

    const onInput = (e) => {
      const el = e.target;
      if (el.dataset.advSearch !== undefined) {
        km.advQuery = el.value;
        const draft = km.advDraft;
        const f = draft ? (FIELDS[draft.type] || []).find((x) => x.k === km.advField) : null;
        const grid = root.querySelector('[data-live="adv-cands"]');
        if (grid && f) grid.innerHTML = this._candHtml(f.pool, km.advQuery);
        return;
      }
      if (el.dataset.advTime !== undefined && km.advDraft && km.advDraft.type === 'MT') {
        km.advDraft.time = Math.min(MT_MAX, Math.max(MT_MIN, +el.value || 400));
        el.style.setProperty('--fill', pctOf(km.advDraft.time, MT_MIN, MT_MAX));
        const txt = root.querySelector('[data-live="adv-time"]');
        if (txt) txt.textContent = km.advDraft.time;
        paintDraftState();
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
      km.advDraft = km.selected !== null ? draftFromEntry(km.entries?.[km.selected]) : null;
      const fields = km.advDraft ? FIELDS[km.advDraft.type] || [] : [];
      km.advField = fields.some((f) => f.k === km.advField) ? km.advField : fields[0]?.k || null;
      paintChrome();
      paintSelection();
      paintPanel();
    }
  },
};
