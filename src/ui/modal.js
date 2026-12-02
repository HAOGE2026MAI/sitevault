// Shared modal helpers. `openModal` owns the backdrop, focus and Esc/backdrop
// dismissal; callers get an `onClose` callback exactly once.

import { icon } from './icons.js';
import { $, escapeHtml, attr } from './common.js';

let modalState = null;
const modalStack = [];

export function isModalOpen() {
  return Boolean(modalState);
}

function renderModal(state) {
  const { title, body, footer = '', size = 'md', onMount, onClose } = state;
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop">
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${attr(title)}">
      <header class="modal-head">
        <h2>${escapeHtml(title)}</h2>
        <button class="icon-btn" data-modal-close aria-label="关闭">${icon('x', 18)}</button>
      </header>
      <div class="modal-body">${body}</div>
      ${footer ? `<footer class="modal-foot">${footer}</footer>` : ''}
    </div>
  </div>`;
  root.classList.add('open');
  document.body.classList.add('modal-open');
  const backdrop = root.querySelector('.modal-backdrop');
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeModal(false);
    }
  });
  root.querySelector('[data-modal-close]').addEventListener('click', () => closeModal(false));
  modalState = state;
  onMount?.(root.querySelector('.modal'));

  window.requestAnimationFrame(() => root.querySelector('.modal')?.classList.add('in'));
  const first = root.querySelector(
    '.modal-body input:not([type="hidden"]), .modal-body select, .modal-body textarea, .modal-body button'
  );
  first?.focus();
}

export function openModal(options) {
  if (modalState && modalState !== options && !modalStack.includes(modalState)) {
    modalStack.push(modalState);
  }
  renderModal(options);
}

export function closeModal(result = false) {
  const root = $('#modal-root');
  if (!root || !root.classList.contains('open')) {
    return;
  }
  const state = modalState;
  modalState = null;
  const previous = popPreviousModal(state);
  state?.onClose?.(result);
  // A close handler may open a replacement modal (e.g. preset manager returns
  // to the picker); never restore a stale view over it.
  if (modalState) {
    return;
  }
  if (previous) {
    renderModal(previous);
  } else {
    root.classList.remove('open');
    root.innerHTML = '';
    document.body.classList.remove('modal-open');
  }
}

function popPreviousModal(state) {
  while (modalStack.length) {
    const previous = modalStack.pop();
    if (previous !== state) {
      return previous;
    }
  }
  return null;
}

export function confirmDialog({ title, message, confirmLabel = '确定', danger = false }) {
  return new Promise((resolve) => {
    // Confirmation is an overlay, not a replacement modal: the parent view
    // keeps its DOM and event listeners while the user answers.
    const layer = document.createElement('div');
    layer.className = 'confirm-backdrop';
    layer.innerHTML = `<div class="modal modal-sm in" role="alertdialog" aria-modal="true" aria-label="${attr(title)}">
      <header class="modal-head"><h2>${escapeHtml(title)}</h2></header>
      <div class="modal-body"><p class="confirm-text">${escapeHtml(message)}</p></div>
      <footer class="modal-foot">
        <button class="btn ghost" data-confirm="no">取消</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-confirm="yes">${escapeHtml(confirmLabel)}</button>
      </footer>
    </div>`;
    document.body.appendChild(layer);
    const hadModalOpen = Boolean(document.querySelector('#modal-root.open'));
    document.body.classList.add('modal-open');

    let settled = false;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    };
    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      layer.remove();
      if (!hadModalOpen) {
        document.body.classList.remove('modal-open');
      }
      resolve(value);
    };
    document.addEventListener('keydown', onKey, true);

    layer.querySelector('[data-confirm="no"]').addEventListener('click', () => finish(false));
    layer.querySelector('[data-confirm="yes"]').addEventListener('click', () => finish(true));
    layer.addEventListener('click', (event) => {
      if (event.target === layer) {
        finish(false);
      }
    });
    layer.querySelector('[data-confirm="yes"]').focus();
  });
}
