// 设备设置页：睡眠模式、按键响应时间、回报率、恢复出厂设置（GET/SET_GAME_MODE 0x11 / 0x21）
import { ICONS, esc, toast } from '../core/ui.js';
import { KEY_DELAY_LEVELS, REPORT_RATES, SLEEP_MARKS, SLEEP_MAX, SLEEP_MIN } from '../core/device-options.js';

const RATE_DESC = {
  1000: '兼容性最好，适合办公与笔记本',
  2000: '兼顾续航与响应',
  4000: '电竞级响应，适合高刷显示器',
  8000: '极致低延迟，对 CPU 与线材要求更高',
};

export const DeviceView = {
  id: 'device',
  label: '设备设置',
  icon: ICONS.sliders,
  title: '设备设置',
  subtitle: () => '睡眠模式、按键响应时间与回报率',
  needsDevice: true,

  render(ctx) {
    const gm = ctx.state.gameMode;
    return `
      <div class="device-page">
        <div class="panel dv-bar">
          <div class="km-info">
            <span class="km-title">${esc(ctx.state.device.profile.model)}</span>
            <span class="km-sub">参数实时写入设备 · 修改后自动保存</span>
          </div>
          <div class="km-actions">
            <span class="sync-status" data-live="dv-sync">已同步</span>
            <button class="btn ghost sm" data-dv="reload">${ICONS.refresh}<span>重新读取</span></button>
          </div>
        </div>
        <div id="dv-body">${gm ? this._bodyHtml(ctx) : `<div class="panel loading-panel">${ICONS.refresh}<span>正在读取设备设置…</span></div>`}</div>
        <div class="modal-mask" data-live="dv-reset-modal" aria-hidden="true">${this._resetModalHtml()}</div>
      </div>`;
  },

  _bodyHtml(ctx) {
    const { settings } = ctx;
    const gm = ctx.state.gameMode;
    const prof = ctx.state.device.profile;
    const sc = prof.settings || {};
    const sleepOn = (gm.sleepTime || 0) > 0;
    const sleepVal = sleepOn ? gm.sleepTime : 5;
    const sleepFill = Math.round(((Math.min(SLEEP_MAX, Math.max(SLEEP_MIN, sleepVal)) - SLEEP_MIN) / (SLEEP_MAX - SLEEP_MIN)) * 100);
    const rates = (sc.reportRateList || []).length ? sc.reportRateList : [1000, 4000, 8000];
    const rateOpts = REPORT_RATES.filter((r) => rates.includes(r.hz));

    return `
      <div class="dv-grid">
        <div class="dv-col">
          <section class="panel dv-card">
            <div class="dv-card-head">
              <div class="dv-card-title">
                <span class="dv-ico">${ICONS.moon}</span>
                <div><h3>睡眠模式</h3><p>调整键盘闲置多少分钟后灯光关灯</p></div>
              </div>
              <button class="switch ${sleepOn ? 'on' : ''}" data-dv="sleep-toggle" role="switch" aria-checked="${sleepOn}" aria-label="睡眠模式"><i></i></button>
            </div>
            <div class="dv-sleep ${sleepOn ? '' : 'is-off'}" data-live="sleep-block">
              <div class="dv-sleep-head">
                <span>关闭时间</span>
                <b data-live="sleep-val">${sleepOn ? `${gm.sleepTime} min` : '已关闭'}</b>
              </div>
              <input type="range" min="${SLEEP_MIN}" max="${SLEEP_MAX}" step="1" value="${sleepVal}" data-dv="sleep-range" style="--fill:${sleepFill}%" aria-label="睡眠关闭时间（分钟）" ${sleepOn ? '' : 'disabled'}/>
              <div class="dv-marks">
                ${SLEEP_MARKS.map((m) => `<span class="${m.min === SLEEP_MIN ? 'edge-l' : m.min === SLEEP_MAX ? 'edge-r' : ''}" style="left:${((m.min - SLEEP_MIN) / (SLEEP_MAX - SLEEP_MIN)) * 100}%">${m.label}</span>`).join('')}
              </div>
            </div>
            <p class="hint sm">${ICONS.info}<span>闲置达到设定分钟后关闭灯光以省电；关闭开关后键盘不会自动熄灯。</span></p>
          </section>

          <section class="panel dv-card">
            <div class="dv-card-head">
              <div class="dv-card-title">
                <span class="dv-ico">${ICONS.bolt}</span>
                <div><h3>按键响应时间</h3><p>数值越小响应越快，过低可能因轴体差异产生连击</p></div>
              </div>
            </div>
            <div class="dv-seg" role="radiogroup" aria-label="按键响应时间">
              ${KEY_DELAY_LEVELS.map((n) => `<button class="dv-step ${gm.keyDelay === n ? 'on' : ''}" data-dv="delay" data-val="${n}" role="radio" aria-checked="${gm.keyDelay === n}"><b>${n}</b><span>档</span></button>`).join('')}
            </div>
            <div class="dv-meter">
              ${KEY_DELAY_LEVELS.map((n) => `<i class="${n <= (gm.keyDelay || 3) ? 'on' : ''}"></i>`).join('')}
              <span>当前 <b>${gm.keyDelay || 3}</b> 档</span>
            </div>
            <p class="hint sm warn-text">${ICONS.warn}<span>参数可能会因为不同设备以及周围环境干扰影响产生变化。因轴体种类不同，延迟设定过低可能会引起按键连击，如出现连击问题，请调高延迟设定。</span></p>
          </section>
        </div>

        <div class="dv-col">
          <section class="panel dv-card">
            <div class="dv-card-head">
              <div class="dv-card-title">
                <span class="dv-ico">${ICONS.light}</span>
                <div><h3>回报率</h3><p>键盘每秒向电脑上报按键数据的次数</p></div>
              </div>
            </div>
            ${sc.showReportRate === false ? `
              <div class="dv-empty">${ICONS.info}<span>${esc(prof.model)} 未开放回报率调节，保持固件默认值即可（官方驱动同样不提供此项）</span></div>
            ` : `
              <div class="dv-rates" role="radiogroup" aria-label="回报率">
                ${rateOpts.map((r) => `
                  <button class="dv-rate ${gm.reportRate === r.value ? 'on' : ''}" data-dv="rate" data-val="${r.value}" role="radio" aria-checked="${gm.reportRate === r.value}">
                    <span class="dv-rate-radio"><i></i></span>
                    <span class="dv-rate-main"><b>${r.title}</b><small>${RATE_DESC[r.hz] || ''}</small></span>
                  </button>`).join('')}
              </div>
              <p class="hint sm warn-text">${ICONS.warn}<span>注：切换回报率会重新枚举键盘，需重新连接驱动。若切换后界面失去响应，请重新插拔数据线后再连接。</span></p>
            `}
          </section>

          <section class="panel dv-card dv-danger">
            <div class="dv-card-head">
              <div class="dv-card-title">
                <span class="dv-ico">${ICONS.reset}</span>
                <div><h3>重置设备全部设置</h3><p>清除灯效、改键、高级键、宏（快捷指令）与设备参数，恢复出厂状态</p></div>
              </div>
            </div>
            <div class="dv-reset-row">
              <div class="dv-reset-txt">
                <span>会清空：灯效、改键、高级键、宏（快捷指令）、睡眠 / 响应时间 / 回报率，恢复为出厂状态。</span>
              </div>
              <button class="btn danger" data-dv="reset-open">${ICONS.warn}<span>重置设备所有设置</span></button>
            </div>
          </section>
        </div>
      </div>`;
  },

  _resetModalHtml() {
    return `
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="重置设备全部设置">
        <div class="modal-ico">${ICONS.warn}</div>
        <h3>重置设备全部设置</h3>
        <p>你确定要重置吗？这将重置设备全部设置，且无法撤销。</p>
        <div class="modal-actions">
          <button class="btn ghost" data-dv="reset-cancel">取消</button>
          <button class="btn danger" data-dv="reset-confirm">${ICONS.check}<span>确定重置</span></button>
        </div>
      </div>`;
  },

  mount(root, ctx) {
    const { state } = ctx;
    const session = () => state.device.session;
    let saveTimer = null;
    let saving = false;
    let again = false;

    const body = () => root.querySelector('#dv-body');

    const syncStatus = (text, cls = '') => {
      const el = root.querySelector('[data-live="dv-sync"]');
      if (!el) return;
      el.textContent = text;
      el.className = `sync-status ${cls}`;
    };

    const repaint = () => {
      const b = body();
      if (!b || !state.gameMode) return;
      b.innerHTML = this._bodyHtml(ctx);
    };

    const saveNow = async () => {
      if (!state.gameMode) return;
      if (saving) { again = true; return; }
      saving = true;
      syncStatus('写入中…', 'is-busy');
      try {
        await session().setGameMode(state.gameMode);
        syncStatus('已同步到设备', 'is-ok');
      } catch (err) {
        syncStatus('写入失败', 'is-err');
        toast('warn', `写入设备设置失败：${err?.message || err}`);
      } finally {
        saving = false;
        if (again) { again = false; saveNow(); }
      }
    };

    const scheduleSave = (delay = 260) => {
      syncStatus('待写入…', 'is-pending');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, delay);
    };

    const load = async () => {
      try {
        state.gameMode = await session().getGameMode();
        repaint();
        syncStatus('已同步', '');
      } catch (err) {
        const b = body();
        if (b) {
          b.innerHTML = `
            <div class="panel loading-panel">${ICONS.warn}<span>读取设备设置失败：${esc(err?.message || err)}</span>
              <button class="btn ghost xs" data-dv="reload">${ICONS.refresh}<span>重试</span></button>
            </div>`;
        }
      }
    };

    const openModal = (open) => {
      const m = root.querySelector('[data-live="dv-reset-modal"]');
      if (m) {
        m.classList.toggle('open', open);
        m.setAttribute('aria-hidden', open ? 'false' : 'true');
      }
    };

    const doReset = async () => {
      const btn = root.querySelector('[data-dv="reset-confirm"]');
      if (btn) btn.disabled = true;
      try {
        await session().factoryReset(0xff);
        openModal(false);
        toast('ok', '已发送重置指令，设备将恢复出厂设置', { duration: 4200 });
        // 重置后设备会重启 / 重新枚举，稍后断开连接让用户重新接入
        setTimeout(() => { ctx.app.disconnect({ silent: true }); }, 900);
      } catch (err) {
        if (btn) btn.disabled = false;
        toast('warn', `重置失败：${err?.message || err}`);
      }
    };

    const onClick = (e) => {
      const dv = e.target.closest('[data-dv]')?.dataset.dv;
      if (!dv) return;
      const gm = state.gameMode;
      if (dv === 'reload') {
        state.gameMode = null;
        repaint();
        const b = body();
        if (b) b.innerHTML = `<div class="panel loading-panel">${ICONS.refresh}<span>正在读取设备设置…</span></div>`;
        load();
        return;
      }
      if (!gm) return;
      if (dv === 'sleep-toggle') {
        gm.sleepTime = gm.sleepTime > 0 ? 0 : 5;
        repaint();
        scheduleSave(120);
        return;
      }
      if (dv === 'delay') {
        const n = +e.target.closest('[data-dv]').dataset.val;
        if (gm.keyDelay === n) return;
        gm.keyDelay = n;
        repaint();
        scheduleSave(120);
        return;
      }
      if (dv === 'rate') {
        const n = +e.target.closest('[data-dv]').dataset.val;
        if (gm.reportRate === n) return;
        gm.reportRate = n;
        repaint();
        scheduleSave(120);
        toast('info', '回报率已切换，键盘会重新枚举；如界面失联请重新插拔后再连接', { duration: 5000 });
        return;
      }
      if (dv === 'reset-open') openModal(true);
      if (dv === 'reset-cancel') openModal(false);
      if (dv === 'reset-confirm') doReset();
    };

    const onInput = (e) => {
      const el = e.target;
      if (el.dataset?.dv !== 'sleep-range' || !state.gameMode) return;
      state.gameMode.sleepTime = +el.value;
      el.style.setProperty('--fill', `${Math.round(((+el.value - SLEEP_MIN) / (SLEEP_MAX - SLEEP_MIN)) * 100)}%`);
      const val = root.querySelector('[data-live="sleep-val"]');
      if (val) val.textContent = `${el.value} min`;
      scheduleSave(320);
    };

    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    ctx.onDispose(() => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      clearTimeout(saveTimer);
    });

    if (!state.gameMode) load();
  },
};
