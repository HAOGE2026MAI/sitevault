// Manage the preset catalog: rename / recategorize built-ins, add and edit
// custom sites. Everything is stored in chrome.storage.local by the worker.

import { icon } from './icons.js';
import { escapeHtml, attr, send, toast, avatarHtml, bindAvatars, resizeImageFile } from './common.js';
import { openModal, confirmDialog } from './modal.js';
import { SITE_PRESETS, DEFAULT_CATEGORIES, mergePresets } from '../lib/presets.js';

function categoryOptions(selected, categories) {
  return categories.map(
    (item) => `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(item.label)}</option>`
  ).join('');
}

export function openPresetManager({ store = { custom: [], overrides: {} }, onChanged, onClose } = {}) {
  let activeStore = store;
  let categories = store.categories || DEFAULT_CATEGORIES;
  let merged = mergePresets(SITE_PRESETS, store.custom, store.overrides, categories);
  let query = '';
  let editing = null; // { id, custom, name, url, category } | null
  let editingCategory = null;
  let view = 'sites'; // sites | categories
  let busy = false;

  const applyStore = (nextStore) => {
    activeStore = nextStore;
    categories = nextStore.categories || DEFAULT_CATEGORIES;
    merged = mergePresets(SITE_PRESETS, nextStore.custom, nextStore.overrides, categories);
    onChanged?.(nextStore);
  };

  openModal({
    title: '管理常用网站',
    size: 'lg',
    body: `
      <div class="preset-admin-toolbar">
        <div class="preset-search">
          ${icon('search', 16)}
          <input id="preset-admin-search" type="search" placeholder="搜索名称或网址…" autocomplete="off" spellcheck="false">
        </div>
        <button type="button" class="btn primary" id="preset-admin-add">${icon('plus', 15)} 添加自定义网站</button>
      </div>
      <div class="preset-admin-views">
        <button type="button" class="preset-view-btn active" data-admin-view="sites">常用网站</button>
        <button type="button" class="preset-view-btn" data-admin-view="categories">类别管理</button>
      </div>
      <div id="preset-admin-form-wrap" hidden></div>
      <div class="preset-admin-list" id="preset-admin-list"></div>
      <div id="preset-category-list" hidden></div>
      <p class="field-hint" id="preset-admin-hint">内置网站可以改名称和分类；自定义网站还能改网址、删除。修改立即生效，已保存的账号不受影响。</p>
    `,
    onClose,
    onMount: (modal) => {
      const listEl = modal.querySelector('#preset-admin-list');
      const formWrap = modal.querySelector('#preset-admin-form-wrap');
      const search = modal.querySelector('#preset-admin-search');
      const categoryList = modal.querySelector('#preset-category-list');
      const hint = modal.querySelector('#preset-admin-hint');

      const renderList = () => {
        const needle = query.trim().toLowerCase();
        const list = merged.filter(
          (preset) =>
            !needle ||
            [preset.name, preset.domain, preset.url, ...(preset.aliases || [])]
              .join(' ')
              .toLowerCase()
              .includes(needle)
        );
        listEl.innerHTML = list.length
          ? list
              .map(
                (preset) => `<div class="preset-admin-row">
                  ${avatarHtml({ site: preset.domain, url: preset.url, logo: preset.logo || preset.logoPath, allowFavicon: preset.custom === true, size: 26 })}
                  <div class="preset-admin-main">
                    <span class="preset-admin-name">${escapeHtml(preset.name)}</span>
                    <span class="preset-admin-domain">${escapeHtml(preset.domain || '')}</span>
                    ${preset.custom ? '<span class="preset-admin-badge">自定义</span>' : preset.overridden ? '<span class="preset-admin-badge">已修改</span>' : ''}
                  </div>
                  <select class="preset-admin-cat" data-admin-cat="${attr(preset.id)}" title="分类">
                    ${categoryOptions(preset.category, categories)}
                  </select>
                  <div class="preset-admin-actions">
                    <button type="button" class="icon-btn" data-admin-edit="${attr(preset.id)}" title="编辑">${icon('edit', 15)}</button>
                    ${
                      preset.custom
                        ? `<button type="button" class="icon-btn" data-admin-delete="${attr(preset.id)}" title="删除自定义网站">${icon('trash', 15)}</button>`
                        : preset.overridden
                          ? `<button type="button" class="icon-btn" data-admin-reset="${attr(preset.id)}" title="恢复默认名称与分类">${icon('refresh', 15)}</button>`
                          : ''
                    }
                  </div>
                </div>`
              )
              .join('')
          : '<div class="preset-empty">没有匹配的网站</div>';
        bindAvatars(listEl);
      };

      const renderForm = () => {
        if (!editing) {
          formWrap.hidden = true;
          formWrap.innerHTML = '';
          return;
        }
        formWrap.hidden = false;
        formWrap.innerHTML = `<form class="preset-admin-form" id="preset-admin-form" autocomplete="off">
          <div class="preset-admin-form-grid">
            <label class="field"><span>名称</span>
              <input name="name" maxlength="40" value="${attr(editing.name)}" placeholder="例如 我的 NAS" required>
            </label>
            <label class="field"><span>网址</span>
              <input name="url" value="${attr(editing.url)}" placeholder="https://example.com" spellcheck="false">
            </label>
            <label class="field"><span>分类</span>
              <select name="category">${categoryOptions(editing.category, categories)}</select>
            </label>
            <div class="preset-logo-row">
              <span class="logo-preview" id="preset-logo-preview">${avatarHtml({ site: editing.domain, url: editing.url, logo: editing.logo || editing.logoPath, allowFavicon: editing.custom, size: 34 })}</span>
              <input type="hidden" name="logo" value="${attr(editing.logo)}">
              <input type="file" id="preset-logo-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
              <button type="button" class="btn small" id="preset-logo-pick">上传图标</button>
              <button type="button" class="btn ghost small" id="preset-logo-clear">使用网站图标</button>
            </div>
          </div>
          <p class="field-hint">修改内置网址只影响之后的选择与标签匹配，已经保存的账号不会变。</p>
          <div class="preset-admin-form-actions">
            <button type="button" class="btn ghost" id="preset-admin-cancel">取消</button>
            <button type="submit" class="btn primary">保存</button>
          </div>
        </form>`;
        const form = formWrap.querySelector('#preset-admin-form');
        const logoInput = form.querySelector('[name="logo"]');
        const logoPreview = form.querySelector('#preset-logo-preview');
        const logoFile = form.querySelector('#preset-logo-file');
        const paintLogo = () => {
          logoPreview.innerHTML = avatarHtml({
            site: editing.domain,
            url: editing.url,
            logo: logoInput.value || editing.logoPath,
            allowFavicon: editing.custom,
            size: 34,
          });
          bindAvatars(logoPreview);
        };
        logoPreview.innerHTML = avatarHtml({
          site: editing.domain,
          url: editing.url,
          logo: editing.logo || editing.logoPath,
          allowFavicon: editing.custom,
          size: 34,
        });
        bindAvatars(logoPreview);
        form.querySelector('[name="url"]').addEventListener('input', (event) => {
          editing.url = event.target.value;
          if (!logoInput.value) {
            paintLogo();
          }
        });
        form.querySelector('#preset-logo-pick').addEventListener('click', () => logoFile.click());
        form.querySelector('#preset-logo-clear').addEventListener('click', () => {
          logoInput.value = '';
          paintLogo();
        });
        logoFile.addEventListener('change', async () => {
          const file = logoFile.files?.[0];
          logoFile.value = '';
          if (!file) {
            return;
          }
          if (!file.type.startsWith('image/') || file.size > 4 * 1024 * 1024) {
            toast('请选择 4MB 以内的图片', 'warn');
            return;
          }
          try {
            logoInput.value = await resizeImageFile(file, 96);
            paintLogo();
          } catch (error) {
            toast(error.message || '图片处理失败', 'error');
          }
        });
        form.querySelector('[name="name"]').focus();
        formWrap.querySelector('#preset-admin-cancel').addEventListener('click', () => {
          editing = null;
          renderForm();
        });
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (busy) {
            return;
          }
          const data = new FormData(form);
          const payload = {
            id: editing.id || '',
            name: String(data.get('name') || ''),
            category: String(data.get('category') || 'other'),
            url: String(data.get('url') || ''),
            logo: String(data.get('logo') || ''),
          };
          busy = true;
          try {
            const response = await send('presets.save', payload);
            applyStore(response.store);
            editing = null;
            renderForm();
            renderList();
            toast('常用网站已保存', 'success');
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            busy = false;
          }
        });
      };

      const openEditor = (preset) => {
        editing = {
          id: preset?.id || '',
          custom: preset ? Boolean(preset.custom) : true,
          domain: preset?.domain || '',
          name: preset?.name || '',
          url: preset?.url || '',
          logo: preset?.logo || '',
          logoPath: preset?.logoPath || '',
          category: preset?.category || 'dev',
        };
        renderForm();
      };

      search.addEventListener('input', () => {
        query = search.value;
        renderList();
      });

      modal.querySelector('#preset-admin-add').addEventListener('click', () => openEditor(null));

      listEl.addEventListener('click', async (event) => {
        const edit = event.target.closest('[data-admin-edit]');
        if (edit) {
          openEditor(merged.find((preset) => preset.id === edit.dataset.adminEdit));
          return;
        }
        const remove = event.target.closest('[data-admin-delete]');
        if (remove) {
          const preset = merged.find((item) => item.id === remove.dataset.adminDelete);
          const proceed = await confirmDialog({
            title: '删除这个自定义网站？',
            message: `“${preset?.name || ''}”会从常用网站里移除。已经用它创建的账号不受影响。`,
            confirmLabel: '删除',
            danger: true,
          });
          if (!proceed) {
            return;
          }
          const response = await send('presets.delete', { id: remove.dataset.adminDelete });
          applyStore(response.store);
          renderList();
          toast('已删除', 'success');
          return;
        }
        const reset = event.target.closest('[data-admin-reset]');
        if (reset) {
          const response = await send('presets.delete', { id: reset.dataset.adminReset });
          applyStore(response.store);
          renderList();
          toast('已恢复默认名称与分类', 'success');
        }
      });

      listEl.addEventListener('change', async (event) => {
        const select = event.target.closest('[data-admin-cat]');
        if (!select || busy) {
          return;
        }
        const preset = merged.find((item) => item.id === select.dataset.adminCat);
        if (!preset) {
          return;
        }
        busy = true;
        try {
          const response = await send('presets.save', {
            id: preset.id,
            name: preset.name,
            url: preset.url,
            category: select.value,
            logo: preset.logo || '',
          });
          applyStore(response.store);
          renderList();
          toast('分类已更新', 'success');
        } catch (error) {
          toast(error.message, 'error');
          renderList();
        } finally {
          busy = false;
        }
      });

      const renderCategoryForm = () => {
        const formWrap = categoryList.querySelector('#preset-category-form-wrap');
        if (!formWrap) {
          return;
        }
        if (!editingCategory) {
          formWrap.hidden = true;
          formWrap.innerHTML = '';
          return;
        }
        formWrap.hidden = false;
        formWrap.innerHTML = `<form class="preset-admin-form" id="category-form" autocomplete="off">
          <div class="preset-admin-form-grid">
            <label class="field"><span>名称</span>
              <input name="label" maxlength="20" value="${attr(editingCategory.label)}" placeholder="例如 工作" required>
            </label>
            <label class="field"><span>颜色</span>
              <input name="color" type="color" value="${attr(editingCategory.color)}">
            </label>
          </div>
          <p class="field-hint">${editingCategory.isNew ? '新类别会添加到类别列表，可用于网站和账号分类。' : '修改名称和颜色会同步到所有使用此类别的标签。'}</p>
          <div class="preset-admin-form-actions">
            <button type="button" class="btn ghost" id="category-cancel">取消</button>
            <button type="submit" class="btn primary">保存</button>
          </div>
        </form>`;
        formWrap.querySelector('[name="label"]').focus();
      };

      const renderCategoryList = () => {
        categoryList.innerHTML = `
          <div class="preset-admin-toolbar">
            <span class="field-hint">给网站分类加上自定义名称和颜色，用于标签和筛选。</span>
            <button type="button" class="btn primary" id="preset-category-add">${icon('plus', 15)} 新增类别</button>
          </div>
          <div id="preset-category-form-wrap" hidden></div>
          ${categories
            .map(
              (item) => `<div class="preset-admin-row">
                <div class="preset-admin-main">
                  <span class="category-swatch" style="--swatch:${item.color}"></span>
                  <span class="preset-admin-name">${escapeHtml(item.label)}</span>
                  <span class="preset-admin-domain">${attr(item.id)}</span>
                  ${item.id === 'other' ? '<span class="preset-admin-badge">默认</span>' : ''}
                </div>
                <div class="preset-admin-actions">
                  <button type="button" class="icon-btn" data-category-edit="${attr(item.id)}" title="编辑">${icon('edit', 15)}</button>
                  ${
                    item.id === 'other'
                      ? ''
                      : `<button type="button" class="icon-btn" data-category-delete="${attr(item.id)}" title="删除类别">${icon('trash', 15)}</button>`
                  }
                </div>
              </div>`
            )
            .join('')}
        `;
        renderCategoryForm();
      };

      // Delegated once: renderCategoryList() replaces its children, so per-render
      // listeners would stack up and open duplicate confirmations.
      categoryList.addEventListener('click', async (event) => {
        if (event.target.closest('#preset-category-add')) {
          editingCategory = { id: '', label: '', color: '#2563eb', isNew: true };
          renderCategoryForm();
          return;
        }
        const edit = event.target.closest('[data-category-edit]');
        if (edit) {
          editingCategory = { ...categories.find((item) => item.id === edit.dataset.categoryEdit), isNew: false };
          renderCategoryForm();
          return;
        }
        if (event.target.closest('#category-cancel')) {
          editingCategory = null;
          renderCategoryForm();
          return;
        }
        const remove = event.target.closest('[data-category-delete]');
        if (!remove) {
          return;
        }
        const item = categories.find((entry) => entry.id === remove.dataset.categoryDelete);
        const proceed = await confirmDialog({
          title: '删除这个类别？',
          message: `“${item?.label || ''}”会从类别里移除；已使用该类别的常用网站会归到“其他”。已保存账号的类别不受影响。`,
          confirmLabel: '删除',
          danger: true,
        });
        if (!proceed) {
          return;
        }
        try {
          const response = await send('categories.delete', { id: remove.dataset.categoryDelete });
          applyStore(response.store);
          renderCategoryList();
          renderList();
          toast(response.count ? `类别已删除，${response.count} 个网站归到“其他”` : '类别已删除', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      categoryList.addEventListener('submit', async (event) => {
        if (!event.target.closest('#category-form')) {
          return;
        }
        event.preventDefault();
        if (busy || !editingCategory) {
          return;
        }
        const data = new FormData(event.target);
        busy = true;
        try {
          const response = await send('categories.save', {
            id: editingCategory.isNew ? '' : editingCategory.id,
            label: String(data.get('label') || ''),
            color: String(data.get('color') || ''),
          });
          applyStore(response.store);
          editingCategory = null;
          renderCategoryList();
          renderList();
          toast('类别已保存', 'success');
        } catch (error) {
          toast(error.message, 'error');
        } finally {
          busy = false;
        }
      });

      const renderView = () => {
        const sitesActive = view === 'sites';
        modal.querySelectorAll('[data-admin-view]').forEach((button) => {
          button.classList.toggle('active', button.dataset.adminView === view);
        });
        modal.querySelector('#preset-admin-search').parentElement.hidden = !sitesActive;
        modal.querySelector('#preset-admin-add').hidden = !sitesActive;
        listEl.hidden = !sitesActive;
        categoryList.hidden = sitesActive;
        hint.textContent = sitesActive
          ? '内置网站可以改名称和分类；自定义网站还能改网址、删除。修改立即生效，已保存的账号不受影响。'
          : '内置类别可改名和改颜色；新增类别可用于网站和账号分类。“其他”不能删除。';
      };

      modal.querySelectorAll('[data-admin-view]').forEach((button) => {
        button.addEventListener('click', () => {
          view = button.dataset.adminView;
          editing = null;
          editingCategory = null;
          renderForm();
          renderView();
          if (view === 'categories') {
            renderCategoryList();
          }
        });
      });

      renderList();
      renderView();
    },
  });
}

