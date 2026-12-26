// 键盘配色选择弹窗：概览页 / 侧栏设备卡片 / 设备列表共用
import { ICONS, esc } from './ui.js';
import { colorwaysFor, resolveSkin } from './colorways.js';
import { DEVICE_PROFILES } from '../data/device-profiles.js';

let bound = false;

export function initColorwayModal(app) {
  if (bound) return;
  bound = true;
  const mask = document.getElementById('style-modal');
  if (!mask) return;
  const card = mask.querySelector('.style-card');
  let model = null;

  const close = () => {
    mask.classList.remove('open');
    mask.setAttribute('aria-hidden', 'true');
  };

  const paint = () => {
    if (!card || !model) return;
    const profile = typeof model === 'string'
      ? (DEVICE_PROFILES.find((p) => p.model === model) || { model, image: null })
      : model;
    const modelName = profile.model;
    const list = colorwaysFor(profile);
    const skin = resolveSkin(profile, app.settings.colorwayByModel || {});
    const active = skin.colorway;
    const previewImg = active ? active.image : profile.image;
    const activeName = active ? active.name : '默认官方效果图';

    const preview = !previewImg
      ? `<div class="style-empty-art"><span>${esc(modelName)}</span><small>暂无产品图</small></div>`
      : `<img src="${esc(previewImg)}" alt="${esc(modelName)} · ${esc(activeName)}" draggable="false"/>`;

    const cards = [
      profile.image ? `
        <button class="style-item ${active ? '' : 'on'}" data-style-pick="default" type="button" aria-pressed="${!active}">
          <span class="style-thumb is-render"><img src="${esc(profile.image)}" alt="默认效果图" draggable="false" loading="lazy"/></span>
          <span class="style-item-name">默认效果图</span>
          ${active ? '' : `<span class="style-check">${ICONS.check}</span>`}
        </button>` : '',
      ...list.map((c) => `
        <button class="style-item ${active?.id === c.id ? 'on' : ''}" data-style-pick="${esc(c.id)}" type="button" aria-pressed="${active?.id === c.id}" title="${esc(c.name)}">
          <span class="style-thumb is-render"><img src="${esc(c.image)}" alt="${esc(c.name)}" draggable="false" loading="lazy"/></span>
          <span class="style-item-name">${esc(c.name)}</span>
          ${active?.id === c.id ? `<span class="style-check">${ICONS.check}</span>` : ''}
        </button>`).join(''),
    ].filter(Boolean).join('');

    card.innerHTML = `
      <div class="style-head">
        <div class="style-head-t">
          <span class="style-kicker">${ICONS.palette}<span>键盘配色</span></span>
          <h3>${esc(modelName)} 外观样式</h3>
          <p>${list.length ? `取自维咖官网（weikavcn.com）的 ${list.length} 款官方配色，按默认外观同格式的顶视效果图重绘，点击即切换并在下次连接时保留` : '该型号暂未收录官网配色，仅展示官方默认效果图'}</p>
        </div>
        <button class="style-close" data-style-close type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="style-preview is-render">
        <div class="style-stage">${preview}</div>
        <div class="style-preview-bar">
          <span class="style-preview-name">${ICONS.check}<span>${esc(activeName)}</span></span>
          <span class="style-preview-sub">${active ? '官网配色' : '当前使用'}</span>
        </div>
      </div>
      ${cards ? `<div class="style-grid" role="group" aria-label="可选配色">${cards}</div>` : ''}
      <div class="style-foot">
        <span class="muted">配色只影响驱动里的外观展示，不会写入键盘固件。</span>
        <button class="btn primary sm" data-style-close type="button">完成</button>
      </div>`;
  };

  mask.addEventListener('click', (e) => {
    if (e.target === mask || e.target.closest('[data-style-close]')) return close();
    const pick = e.target.closest('[data-style-pick]');
    if (!pick) return;
    const id = pick.dataset.stylePick;
    app.setColorway(model, id === 'default' ? '' : id);
    paint();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mask.classList.contains('open')) close();
  });

  app.openColorwayModal = (profileOrModel) => {
    if (!profileOrModel) return;
    model = profileOrModel;
    paint();
    mask.classList.add('open');
    mask.setAttribute('aria-hidden', 'false');
  };
  app.closeColorwayModal = close;
}
