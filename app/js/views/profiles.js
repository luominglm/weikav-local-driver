// 板载配置页：查看 / 切换键盘板载配置位，并在本地为每个配置位命名
import { ICONS, esc } from '../core/ui.js';
import { activeProfileIndex, maxProfilesOf } from '../core/keyboard-session.js';

export const ProfilesView = {
  id: 'profiles',
  label: '板载配置',
  icon: ICONS.layers,
  title: '板载配置',
  subtitle: () => '设备板载配置位 · 切换与本地命名',
  needsDevice: true,

  render(ctx) {
    const { state, app } = ctx;
    const dev = state.device;
    const info = dev.info || {};
    const max = maxProfilesOf(info);
    const cur = activeProfileIndex(info);
    const busy = !!state.profileSwitching;
    const nameOf = (i) => app.profileName(i, dev.profile.model);
    const card = (i) => {
      const active = i === cur;
      const label = nameOf(i);
      const custom = label !== `配置 ${i + 1}`;
      return `
        <article class="pf-card ${active ? 'is-active' : ''}" data-pf-card="${i}" aria-current="${active ? 'true' : 'false'}">
          <div class="pf-card-top">
            <span class="pf-slot">P${i + 1}</span>
            <span class="pf-badges">
              ${active ? `<span class="pf-badge is-active">${ICONS.check}<span>当前使用</span></span>` : ''}
              ${custom ? '<span class="pf-badge">本地命名</span>' : ''}
            </span>
          </div>
          <div class="pf-card-main">
            <strong class="pf-name" title="${esc(label)}">${esc(label)}</strong>
            <span class="pf-sub">板载配置位 ${i + 1} · ${active ? '当前已载入' : '切换后立即载入该配置位的键位、灯效与宏'}</span>
          </div>
          <div class="pf-actions">
            <button class="btn ${active ? 'ghost' : 'primary'} sm" data-action="switch-profile" data-index="${i}" ${active || busy ? 'disabled' : ''}>
              ${active ? ICONS.check : ICONS.refresh}<span>${active ? '当前使用中' : busy ? '切换中…' : '切换到此配置'}</span>
            </button>
            <button class="btn ghost sm" data-action="rename-profile" data-index="${i}" ${busy ? 'disabled' : ''}>
              ${ICONS.edit}<span>重命名</span>
            </button>
          </div>
        </article>`;
    };

    return `
      <div class="profiles-page">
        <section class="panel pf-hero">
          <div class="pf-hero-main">
            <span class="pf-hero-ico">${ICONS.layers}</span>
            <div>
              <h3>板载配置 <span class="pf-count">${cur + 1} / ${max}</span></h3>
              <p>键盘固件自带 <b>${max}</b> 个板载配置位，当前使用 <b>${esc(nameOf(cur))}</b>。切换后设备会立即载入该配置位保存的改键、高级键、灯效、宏与设备设置，适合为游戏 / 办公等不同场景分别保存一套配置。</p>
            </div>
          </div>
          <div class="pf-hero-actions">
            <span class="sync-status ${busy ? 'is-busy' : 'is-ok'}">${busy ? '正在切换配置…' : '已同步设备'}</span>
            <button class="btn ghost sm" data-action="reload-profiles" ${busy ? 'disabled' : ''}>${ICONS.refresh}<span>刷新状态</span></button>
          </div>
        </section>

        <div class="pf-grid" role="list" aria-label="板载配置位">
          ${Array.from({ length: max }, (_, i) => card(i)).join('')}
        </div>

        <div class="pf-info-grid">
          <section class="panel pf-info">
            <div class="panel-head">
              <h3>${ICONS.info}<span>切换时会发生什么</span></h3>
              <span class="muted">命令 0x90 · 通知 0xFA / 0x04</span>
            </div>
            <ul class="pf-list">
              <li><b>整机配置切换</b><span>每个板载配置位独立保存键表、灯效、宏（快捷指令）与设备设置；切换后驱动会重新读取设备，各页面自动显示新配置位的内容。</span></li>
              <li><b>键盘快捷键切换也会同步</b><span>用键盘上的配置切换快捷键切换时，设备会上报 0xFA / 0x04 通知，驱动收到后自动刷新当前配置位并重新读取设置。</span></li>
              <li><b>名称只保存在本机</b><span>配置位名称保存在本地设置里（按型号记忆），不会写入键盘固件，也不会影响设备上的配置内容。</span></li>
            </ul>
          </section>
          <section class="panel pf-info">
            <div class="panel-head">
              <h3>${ICONS.chip}<span>设备信息</span></h3>
              <span class="muted">${esc(dev.profile.displayName)}</span>
            </div>
            <div class="pf-meta">
              <div><span class="k">型号</span><span class="v">${esc(dev.profile.model)}</span></div>
              <div><span class="k">连接方式</span><span class="v">${dev.demo ? '体验模式（虚拟设备）' : dev.transport === '24g' ? '2.4G 无线' : 'USB 有线'}</span></div>
              <div><span class="k">当前配置位</span><span class="v">P${cur + 1} · ${esc(nameOf(cur))}</span></div>
              <div><span class="k">板载配置位数量</span><span class="v">${max} 个${Number(info.maxProfile) > 1 ? '' : '（设备上报为单配置位）'}</span></div>
            </div>
          </section>
        </div>

        <div class="modal-mask" data-live="profile-rename-modal" aria-hidden="true">
          <div class="modal-card pf-modal" role="dialog" aria-modal="true" aria-label="重命名板载配置">
            <div class="modal-ico pf-modal-ico">${ICONS.edit}</div>
            <h3>重命名板载配置</h3>
            <p data-live="pf-rename-tip">名称只保存在本机，不会写入键盘。</p>
            <input class="pf-input" type="text" maxlength="20" data-live="pf-rename-input" placeholder="例如：游戏 / 办公 / 灯效展示" aria-label="配置名称" autocomplete="off" spellcheck="false"/>
            <div class="modal-actions">
              <button class="btn ghost" data-pf-modal="cancel">取消</button>
              <button class="btn primary" data-pf-modal="save">${ICONS.check}<span>保存名称</span></button>
            </div>
          </div>
        </div>
      </div>`;
  },

  mount(root, ctx) {
    const { app, state, toast } = ctx;
    let renameIndex = -1;

    const modal = () => root.querySelector('[data-live="profile-rename-modal"]');
    const input = () => root.querySelector('[data-live="pf-rename-input"]');
    const setModal = (open, index = -1) => {
      const m = modal();
      if (!m) return;
      renameIndex = open ? index : -1;
      m.classList.toggle('open', open);
      m.setAttribute('aria-hidden', open ? 'false' : 'true');
      if (open) {
        const dev = state.device;
        const label = app.profileName(index, dev?.profile?.model);
        const tip = root.querySelector('[data-live="pf-rename-tip"]');
        if (tip) tip.textContent = `P${index + 1} · 名称只保存在本机，不会写入键盘（最多 20 个字符）。`;
        const el = input();
        if (el) {
          el.value = label === `配置 ${index + 1}` ? '' : label;
          el.placeholder = `配置 ${index + 1}`;
          setTimeout(() => { el.focus(); el.select(); }, 30);
        }
      }
    };

    const saveRename = () => {
      const dev = state.device;
      if (renameIndex < 0 || !dev) return;
      const el = input();
      const idx = renameIndex;
      const def = `配置 ${idx + 1}`;
      const label = app.setProfileName(idx, el ? el.value : '', dev.profile.model);
      setModal(false);
      if (label === def) toast('info', `P${idx + 1} 已恢复默认名称`);
      else toast('ok', `P${idx + 1} 已命名为「${label}」`);
    };

    const onClick = async (e) => {
      const modalAct = e.target.closest('[data-pf-modal]')?.dataset.pfModal;
      if (modalAct === 'cancel') {
        setModal(false);
        return;
      }
      if (modalAct === 'save') {
        saveRename();
        return;
      }
      if (e.target === modal()) {
        setModal(false);
        return;
      }
      const actEl = e.target.closest('[data-action]');
      const act = actEl?.dataset.action;
      if (act === 'switch-profile') {
        await app.switchProfile(Number(actEl.dataset.index));
        return;
      }
      if (act === 'rename-profile') {
        setModal(true, Number(actEl.dataset.index));
        return;
      }
      if (act === 'reload-profiles') {
        const ok = await app.refreshProfileState();
        if (ok) toast('ok', '已刷新板载配置状态');
      }
    };

    const onKey = (e) => {
      const m = modal();
      if (!m?.classList.contains('open')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setModal(false);
      } else if (e.key === 'Enter' && e.target === input()) {
        e.preventDefault();
        saveRename();
      }
    };

    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKey);
    ctx.onDispose(() => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('keydown', onKey);
    });
  },
};
