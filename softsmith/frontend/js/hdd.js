(function () {
  const THEME_KEY = 'ss_theme';

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    applyTheme(saved === 'dark' ? 'dark' : 'light');
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  initTheme();

  let toastContainer = null;
  function ensureToastContainer() {
    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.className = 'toast-container';
      toastContainer.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastContainer);
    }
    return toastContainer;
  }

  function toast(message, type = 'info') {
    const container = ensureToastContainer();
    const el = document.createElement('div');
    el.className = `toast ${type === 'ok' ? 'toast-ok' : type === 'err' ? 'toast-err' : type === 'warn' ? 'toast-warn' : ''}`;
    el.setAttribute('role', 'status');
    const span = document.createElement('span');
    span.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn-ghost btn-sm';
    close.style.color = 'inherit';
    close.style.minHeight = '28px';
    close.style.padding = '0 6px';
    close.setAttribute('aria-label', 'Tutup notifikasi');
    close.textContent = 'x';
    close.addEventListener('click', () => el.remove());
    el.append(span, close);
    container.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function openModal({ title, contentHtml, onMount, footerButtons = [] }) {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const modal = document.createElement('div');
    modal.className = 'modal';

    const header = document.createElement('div');
    header.className = 'modal-header';
    const h2 = document.createElement('h2');
    h2.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-icon';
    closeBtn.setAttribute('aria-label', 'Tutup jendela');
    closeBtn.textContent = 'x';
    header.append(h2, closeBtn);

    const body = document.createElement('div');
    if (typeof contentHtml === 'string') {
      body.innerHTML = contentHtml;
    } else if (contentHtml instanceof Node) {
      body.appendChild(contentHtml);
    }

    modal.append(header, body);

    if (footerButtons.length) {
      const footer = document.createElement('div');
      footer.className = 'modal-footer';
      for (const b of footerButtons) {
        const btn = document.createElement('button');
        btn.type = b.type || 'button';
        btn.className = `btn ${b.className || 'btn-secondary'}`;
        btn.textContent = b.label;
        btn.addEventListener('click', () => b.onClick?.(close, modal));
        footer.appendChild(btn);
      }
      modal.appendChild(footer);
    }

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    function onKeyDown(e) {
      if (e.key === 'Escape') close();
    }
    function close() {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    }

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', onKeyDown);
    if (onMount) onMount(modal, close);
    closeBtn.focus();
    return { close, modal };
  }

  function confirmDialog({ title, message, confirmLabel = 'Ya, lanjutkan', danger = false }) {
    return new Promise((resolve) => {
      const { close } = openModal({
        title,
        contentHtml: `<p style="margin:0;color:var(--muted)"></p>`,
        onMount(modal) {
          modal.querySelector('p').textContent = message;
        },
        footerButtons: [
          {
            label: 'Batal',
            className: 'btn-secondary',
            onClick: () => {
              close();
              resolve(false);
            },
          },
          {
            label: confirmLabel,
            className: danger ? 'btn-danger' : 'btn-primary',
            onClick: () => {
              close();
              resolve(true);
            },
          },
        ],
      });
    });
  }

  function formatRupiah(value) {
    const n = Number(value) || 0;
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
  }

  function formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '-';
    return new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function statusBadge(status) {
    const map = {
      aman: { cls: 'badge-ok', label: 'Aman' },
      menipis: { cls: 'badge-warn', label: 'Menipis' },
      segera: { cls: 'badge-warn', label: 'Segera' },
      kedaluwarsa: { cls: 'badge-err', label: 'Kedaluwarsa' },
      habis: { cls: 'badge-err', label: 'Habis' },
    };
    const info = map[status] || { cls: 'badge-neutral', label: status || '-' };
    return `<span class="badge ${info.cls}">${escapeHtml(info.label)}</span>`;
  }

  window.HDD = {
    toast,
    openModal,
    confirmDialog,
    toggleTheme,
    formatRupiah,
    formatDate,
    escapeHtml,
    statusBadge,
  };
})();
