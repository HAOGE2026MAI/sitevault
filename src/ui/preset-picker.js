// Searchable picker for the built-in site catalog. Only fills title + URL;
// the caller decides what to do with the selection.

import { icon } from './icons.js';
import { escapeHtml, attr, avatarHtml, bindAvatars } from './common.js';
import { openModal, closeModal } from './modal.js';
import { SITE_PRESETS, filterPresets, findPreset } from '../lib/presets.js';

/**
 * @param {(preset: object|null|undefined) => void} onSelect
 *   preset object, null for "custom", undefined when the picker was cancelled.
 */
export function openPresetPicker({ presets = SITE_PRESETS, categories = [], onSelect, onManage } = {}) {
  let category = 'all';
  let query = '';
  let settled = false;
  let suspended = false;

  const finish = (value) => {
    if (settled) {
      return;
    }
    settled = true;
    closeModal();
    onSelect?.(value);
  };

  openModal({
    title: '选择常用网站',
    size: 'lg',
    body: `
      <div class="preset-search">
        ${icon('search', 16)}
        <input id="preset-search" type="search" placeholder="搜索网站：GitHub、邮箱、云服务…" autocomplete="off" spellcheck="false">
      </div>
      <div class="preset-tabs" id="preset-tabs">
        ${[{ id: 'all', label: '全部' }, ...categories].map(
          (item) =>
            `<button type="button" class="preset-tab ${item.id === 'all' ? 'active' : ''}" data-preset-cat="${item.id}">${escapeHtml(item.label)}</button>`
        ).join('')}
      </div>
      <div class="preset-grid" id="preset-grid"></div>
      <p class="field-hint">选择后自动填入名称和网址。2FA 可以留空，只保存网址 + 账号 + 密码也能正常使用。</p>
    `,
    footer: `<button class="btn ghost" id="preset-manage">${icon('settings', 15)} 管理常用网站</button><span class="spacer"></span><button class="btn ghost" id="preset-cancel">取消</button>`,
    onClose: () => {
      // Closing in order to open the preset manager must not cancel the picker.
      if (!settled && !suspended) {
        settled = true;
        onSelect?.(undefined);
      }
    },
    onMount: (modal) => {
      const grid = modal.querySelector('#preset-grid');
      const search = modal.querySelector('#preset-search');
      const tabs = modal.querySelector('#preset-tabs');

      const render = () => {
        const list = filterPresets(query, category, presets, categories);
        grid.innerHTML = list.length
          ? list
              .map(
                (preset) => `<button type="button" class="preset-card" data-preset-id="${attr(preset.id)}">
                  ${avatarHtml({ site: preset.domain, url: preset.url, logo: preset.logo || preset.logoPath, allowFavicon: preset.custom === true, size: 32 })}
                  <span class="preset-copy">
                    <span class="preset-name">${escapeHtml(preset.name)}</span>
                    <span class="preset-domain">${escapeHtml(preset.domain)}</span>
                  </span>
                </button>`
              )
              .join('')
          : '<div class="preset-empty">没有匹配的网站，换个关键词试试</div>';
        bindAvatars(grid);
      };

      search.addEventListener('input', () => {
        query = search.value;
        render();
      });

      tabs.addEventListener('click', (event) => {
        const tab = event.target.closest('[data-preset-cat]');
        if (!tab) {
          return;
        }
        category = tab.dataset.presetCat;
        tabs.querySelectorAll('.preset-tab').forEach((button) => {
          button.classList.toggle('active', button === tab);
        });
        render();
      });

      grid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-preset-id]');
        if (card) {
          finish(findPreset(card.dataset.presetId, presets));
        }
      });

      modal.querySelector('#preset-manage').addEventListener('click', () => {
        if (!onManage) {
          return;
        }
        suspended = true;
        closeModal();
        onManage();
      });
      modal.querySelector('#preset-cancel').addEventListener('click', () => closeModal());

      render();
      window.setTimeout(() => search.focus(), 20);
    },
  });
}
