'use strict';

// Batch 3 — Dashboard UI for the Seasonal Theme System. Consumes the
// Batch 2 Theme Admin API exactly as implemented. Activation precedence,
// scheduling overlap, and archive/unarchive rules remain backend-owned.

const THEME_TOKEN_KEYS = [
  '--primary',
  '--secondary',
  '--gold',
  '--gold-light',
  '--bg',
  '--card-dark',
  '--rose',
  '--text-on-dark',
  '--text-on-light',
  '--text-muted',
  '--border',
  '--danger',
];

const THEME_EFFECT_OPTIONS = ['none', 'snowfall', 'confetti', 'sparkle'];
const THEME_CARD_STYLE_OPTIONS = ['default', 'festive-border'];
const THEME_BUTTON_STYLE_OPTIONS = ['default', 'festive'];
const THEME_WHEEL_OPTIONS = [
  ['default', 'Default'],
  ['christmas-wreath', 'Christmas Wreath'],
  ['golden-christmas', 'Golden Christmas'],
  ['winter-wonderland', 'Winter Wonderland'],
  ['elegant-burgundy', 'Elegant Burgundy'],
];
const THEME_PAGE_FRAME_OPTIONS = ['none', 'christmas'];
const ALLOWED_PREVIEW_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_PREVIEW_DATA_URL_PREFIX = /^data:image\/(jpeg|png|webp);base64,/i;

const ThemesState = {
  themes: [],
};

let activeThemeModalCleanup = null;

function disposeActiveThemeModal() {
  if (typeof activeThemeModalCleanup === 'function') {
    const cleanupFn = activeThemeModalCleanup;
    activeThemeModalCleanup = null;
    cleanupFn();
  }
}

Views.register('themes', {
  title: 'Themes & Seasonal Events',
  mount(container) {
    renderThemes(container);
  },
});

function renderThemes(container) {
  disposeActiveThemeModal();

  container.innerHTML = `
    <div class="view-header">
      <h2>Themes &amp; Seasonal Events</h2>
      <button class="btn btn-primary" id="theme-new-btn">+ New Theme</button>
    </div>
    <div class="alert alert-info">
      The default Feeling With design is not itself a theme and has no entry below — it is simply what guests
      see whenever no theme here is manually active or currently eligible on its schedule. There is no
      "Restore Default" action: Deactivate or Archive a theme to stop it from applying, and the default design
      (or another eligible scheduled theme) takes over automatically.
    </div>
    <div class="panel">
      <div class="table-wrap" id="theme-table-wrap"><div class="loading-state">Loading…</div></div>
    </div>
  `;

  container.querySelector('#theme-new-btn').addEventListener('click', () => openThemeModal(container, null));

  loadThemes(container);
}

async function loadThemes(container) {
  const wrap = container.querySelector('#theme-table-wrap');
  try {
    const { themes } = await Api.listThemes();
    ThemesState.themes = themes;
    renderThemeTable(container, wrap, themes);
  } catch (err) {
    wrap.innerHTML = `<div class="empty-state">Could not load themes: ${escapeHtml(err.message)}</div>`;
  }
}

function statusBadge(theme) {
  if (theme.archived) return '<span class="badge badge-danger">Archived</span>';
  if (theme.activation.mode === 'manual') return '<span class="badge badge-success">Active (Manual)</span>';
  if (theme.activation.mode === 'scheduled') return '<span class="badge badge-gold">Scheduled</span>';
  return '<span class="badge badge-muted">Inactive</span>';
}

function formatCairoDateTime(utcValue) {
  if (!utcValue) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(utcValue));
  } catch {
    return null;
  }
}

function scheduleCellHtml(theme) {
  const start = formatCairoDateTime(theme.schedule && theme.schedule.startAt);
  if (!start) return '<span style="color:var(--text-muted);">—</span>';
  const end = formatCairoDateTime(theme.schedule && theme.schedule.endAt);
  return `${escapeHtml(start)} &rarr; ${end ? escapeHtml(end) : 'Open-ended'}<br /><span style="color:var(--text-muted); font-size:0.75rem;">Africa/Cairo time</span>`;
}

function renderThemeTable(container, wrap, themes) {
  if (themes.length === 0) {
    wrap.innerHTML = '<div class="empty-state">No themes yet. Create one to get started.</div>';
    return;
  }

  wrap.innerHTML = `
    <table>
      <thead>
        <tr><th>Image</th><th>Theme</th><th>Status</th><th>Schedule</th><th>Actions</th></tr>
      </thead>
      <tbody>
        ${themes
          .map(
            (t) => `
          <tr data-id="${t._id}">
            <td data-label="Image">${
              t.config && t.config.heroImageUrl
                ? `<img class="thumb" src="${escapeHtml(t.config.heroImageUrl)}" alt="" />`
                : '<div class="thumb-placeholder">No img</div>'
            }</td>
            <td data-label="Theme">
              ${escapeHtml(t.name)}<br /><span style="color:var(--text-muted); font-size:0.78rem;">${escapeHtml(t.slug)}</span>
            </td>
            <td data-label="Status">${statusBadge(t)}</td>
            <td data-label="Schedule">${scheduleCellHtml(t)}</td>
            <td data-label="Actions">
              <div class="row-actions">
                <button class="btn btn-secondary btn-sm" data-action="edit">Edit</button>
                ${
                  t.archived
                    ? '<button class="btn btn-secondary btn-sm" data-action="unarchive">Unarchive</button>'
                    : `
                    <button class="btn btn-secondary btn-sm" data-action="schedule">Schedule</button>
                    ${
                      t.activation.mode !== 'manual'
                        ? '<button class="btn btn-secondary btn-sm" data-action="activate">Activate Now</button>'
                        : ''
                    }
                    ${
                      t.activation.mode !== 'off'
                        ? '<button class="btn btn-secondary btn-sm" data-action="deactivate">Deactivate</button>'
                        : ''
                    }
                    <button class="btn btn-danger btn-sm" data-action="archive">Archive</button>
                  `
                }
              </div>
            </td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;

  wrap.querySelectorAll('tr[data-id]').forEach((row) => {
    const id = row.dataset.id;
    const theme = themes.find((t) => t._id === id);

    row.querySelector('[data-action="edit"]')?.addEventListener('click', () => openThemeModal(container, theme));
    row.querySelector('[data-action="schedule"]')?.addEventListener('click', () => openScheduleModal(container, theme));

    row.querySelector('[data-action="activate"]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmAction(
        `Activate "${theme.name}" now? This immediately overrides any scheduled theme and turns off any other manually active theme. The default Feeling With design will not show again until this theme is deactivated or archived.`
      );
      if (!ok) return;
      await withButtonLock(btn, async () => {
        try {
          await Api.activateTheme(id);
          toast('Theme activated.', 'success');
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    row.querySelector('[data-action="deactivate"]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmAction(
        `Deactivate "${theme.name}"? If another theme is currently eligible on its own schedule it may take over immediately; otherwise the default Feeling With design will show. Its own schedule dates are preserved.`
      );
      if (!ok) return;
      await withButtonLock(btn, async () => {
        try {
          await Api.deactivateTheme(id);
          toast('Theme deactivated.', 'success');
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    row.querySelector('[data-action="archive"]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmAction(
        `Archive "${theme.name}"? Its activation will be turned off and it cannot be scheduled or manually activated again until you unarchive it. Its schedule dates are preserved, not cleared.`
      );
      if (!ok) return;
      await withButtonLock(btn, async () => {
        try {
          await Api.archiveTheme(id);
          toast('Theme archived.', 'success');
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    row.querySelector('[data-action="unarchive"]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmAction(
        `Unarchive "${theme.name}"? It stays inactive — unarchiving never automatically reschedules or reactivates a theme. Use Schedule or Activate Now afterward if you want it live again.`
      );
      if (!ok) return;
      await withButtonLock(btn, async () => {
        try {
          await Api.unarchiveTheme(id);
          toast('Theme unarchived.', 'success');
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });
  });
}

// ---------- Create / Edit modal ----------

function tokenRowHtml(key, tokens) {
  const hasValue = Object.prototype.hasOwnProperty.call(tokens, key);
  const value = hasValue ? tokens[key] : '';
  const colorValue = hasValue && /^#([0-9a-fA-F]{6})$/.test(value) ? value : '#000000';
  return `
    <div class="variant-row" data-token-row="${escapeHtml(key)}">
      <label class="checkbox-field" style="flex:2; white-space:nowrap;">
        <input type="checkbox" class="token-toggle" data-token="${escapeHtml(key)}" ${hasValue ? 'checked' : ''} />
        ${escapeHtml(key)}
      </label>
      <input type="color" class="token-color" data-token="${escapeHtml(key)}" value="${colorValue}" ${hasValue ? '' : 'disabled'} style="flex:0 0 46px; padding:2px;" />
      <input type="text" class="token-hex" data-token="${escapeHtml(key)}" value="${hasValue ? escapeHtml(value) : ''}" placeholder="#rrggbb" ${hasValue ? '' : 'disabled'} />
    </div>
  `;
}

function isValidPreviewImageDataUrl(value) {
  if (typeof value !== 'string') return false;
  if (!ALLOWED_PREVIEW_DATA_URL_PREFIX.test(value)) return false;
  if (!window.ThemeValidation || typeof window.ThemeValidation.isValidImageUrl !== 'function') {
    return false;
  }
  return window.ThemeValidation.isValidImageUrl(value);
}

function openThemeModal(container, theme) {
  disposeActiveThemeModal();

  const isEdit = Boolean(theme);
  const root = document.getElementById('modal-root');
  const config = (isEdit && theme.config) || {};
  const tokens = config.tokens || {};

  let modalClosed = false;
  let heroPreviewDataUrl = null;
  let backgroundPreviewDataUrl = null;
  let heroFileReader = null;
  let backgroundFileReader = null;
  let livePreview = null;
  let livePreviewOpen = false;
  const listenerCleanups = [];

  function addTrackedListener(element, eventName, handler) {
    if (!element) return;
    element.addEventListener(eventName, handler);
    listenerCleanups.push(() => {
      element.removeEventListener(eventName, handler);
    });
  }

  function removeAllTrackedListeners() {
    while (listenerCleanups.length > 0) {
      const removeFn = listenerCleanups.pop();
      try {
        removeFn();
      } catch {
        // Ignore cleanup errors on detached nodes.
      }
    }
  }

  function cancelFileReader(kind) {
    const reader = kind === 'hero' ? heroFileReader : backgroundFileReader;
    if (!reader) return;
    if (kind === 'hero') {
      heroFileReader = null;
    } else {
      backgroundFileReader = null;
    }
    reader.onload = null;
    reader.onerror = null;
    reader.onabort = null;
    if (reader.readyState === FileReader.LOADING) {
      try {
        reader.abort();
      } catch {
        // Ignore abort errors during cleanup.
      }
    }
  }

  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal" id="theme-modal" style="max-width:720px;">
        <h3>${isEdit ? 'Edit Theme' : 'New Theme'}</h3>
        <div class="live-preview-toggle-row">
          <button type="button" class="btn btn-secondary btn-sm" id="theme-live-preview-toggle" aria-expanded="false">Show Live Preview</button>
        </div>
        <div class="theme-editor-layout">
        <div class="theme-editor-form-col">
        <form id="theme-form" novalidate>
          <p class="field-error" data-field=""></p>
          <div class="field full">
            <label for="tf-name">Name</label>
            <input type="text" id="tf-name" name="name" value="${isEdit ? escapeHtml(theme.name) : ''}" required />
            <p class="field-error" data-field="name"></p>
            ${
              isEdit
                ? `<p style="color:var(--text-muted); font-size:0.78rem;">Slug: ${escapeHtml(theme.slug)} (set automatically when the theme was first created; editing the name above will not change it, and it cannot currently be edited independently)</p>`
                : ''
            }
          </div>

          <div class="field full">
            <label>Color Tokens (override only the ones you check — everything else keeps the site's current design)</label>
            <div class="checkbox-list" style="flex-direction:column; max-height:260px;">
              ${THEME_TOKEN_KEYS.map((key) => tokenRowHtml(key, tokens)).join('')}
            </div>
            <p class="field-error" data-field="config.tokens"></p>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="tf-effect">Effect</label>
              <select id="tf-effect" name="effect">
                ${THEME_EFFECT_OPTIONS.map((opt) => `<option value="${opt}" ${config.effect === opt ? 'selected' : ''}>${opt}</option>`).join('')}
              </select>
              <p class="field-error" data-field="config.effect"></p>
            </div>
            <div class="field">
              <label for="tf-card-style">Card Style</label>
              <select id="tf-card-style" name="cardStyle">
                ${THEME_CARD_STYLE_OPTIONS.map((opt) => `<option value="${opt}" ${config.cardStyle === opt ? 'selected' : ''}>${opt}</option>`).join('')}
              </select>
              <p class="field-error" data-field="config.cardStyle"></p>
            </div>
            <div class="field">
              <label for="tf-button-style">Button Style</label>
              <select id="tf-button-style" name="buttonStyle">
                ${THEME_BUTTON_STYLE_OPTIONS.map((opt) => `<option value="${opt}" ${config.buttonStyle === opt ? 'selected' : ''}>${opt}</option>`).join('')}
              </select>
              <p class="field-error" data-field="config.buttonStyle"></p>
            </div>
            <div class="field">
              <label for="tf-wheel-theme">Spin Wheel Theme</label>
              <select id="tf-wheel-theme" name="wheelTheme">
                ${THEME_WHEEL_OPTIONS.map(([value, label]) => `<option value="${value}" ${(config.wheelTheme || 'default') === value ? 'selected' : ''}>${label}</option>`).join('')}
              </select>
              <small style="color:var(--text-muted);">Choose the wheel's visual preset independently of card, button, and effect settings.</small>
              <p class="field-error" data-field="config.wheelTheme"></p>
            </div>
          </div>

          <div class="field full">
            <label for="tf-hero-overlay-transparency">Dark Overlay Transparency <output id="tf-hero-overlay-transparency-value">${Number.isInteger(config.heroImageOpacity) ? config.heroImageOpacity : 100}%</output></label>
            <input type="range" id="tf-hero-overlay-transparency" name="heroImageOpacity" min="0" max="100" step="1" value="${Number.isInteger(config.heroImageOpacity) ? config.heroImageOpacity : 100}" />
            <small style="color:var(--text-muted);">100% removes the dark layer; 0% keeps the full dark overlay. The Hero photograph and foreground content never fade.</small>
            <p class="field-error" data-field="config.heroImageOpacity"></p>
          </div>
          <div class="field full">
            <label for="tf-page-frame">Full-page Decorative Frame</label>
            <select id="tf-page-frame" name="pageFrame">
              <option value="none" ${(config.pageFrame || 'none') === 'none' ? 'selected' : ''}>None</option>
              <option value="christmas" ${config.pageFrame === 'christmas' ? 'selected' : ''}>Christmas Garland</option>
              <option value="elegant-ornaments" ${config.pageFrame === 'elegant-ornaments' ? 'selected' : ''}>Elegant Christmas Ornaments</option>
              <option value="winter-wonderland" ${config.pageFrame === 'winter-wonderland' ? 'selected' : ''}>Winter Wonderland</option>
            </select>
            <small style="color:var(--text-muted);">One continuous frame around the viewport — never repeated around individual sections.</small>
            <div class="page-frame-thumbs" id="tf-page-frame-thumbs" role="group" aria-label="Full-page Decorative Frame preview">
              <button type="button" class="page-frame-thumb" data-frame-value="none" aria-pressed="${(config.pageFrame || 'none') === 'none'}"><span class="page-frame-thumb-swatch page-frame-thumb-swatch--none"></span><span>None</span></button>
              <button type="button" class="page-frame-thumb" data-frame-value="christmas" aria-pressed="${config.pageFrame === 'christmas'}"><span class="page-frame-thumb-swatch page-frame-thumb-swatch--christmas"></span><span>Christmas Garland</span></button>
              <button type="button" class="page-frame-thumb" data-frame-value="elegant-ornaments" aria-pressed="${config.pageFrame === 'elegant-ornaments'}"><span class="page-frame-thumb-swatch page-frame-thumb-swatch--elegant-ornaments"></span><span>Elegant Ornaments</span></button>
              <button type="button" class="page-frame-thumb" data-frame-value="winter-wonderland" aria-pressed="${config.pageFrame === 'winter-wonderland'}"><span class="page-frame-thumb-swatch page-frame-thumb-swatch--winter-wonderland"></span><span>Winter Wonderland</span></button>
            </div>
            <p class="field-error" data-field="config.pageFrame"></p>
          </div>
          <div class="field full">
            <label for="tf-hero-headline">Hero Headline</label>
            <input type="text" id="tf-hero-headline" name="heroHeadline" maxlength="80" value="${isEdit ? escapeHtml(config.heroHeadline || '') : ''}" />
            <p class="field-error" data-field="config.heroHeadline"></p>
          </div>
          <div class="field full">
            <label for="tf-hero-subtext">Hero Subtext</label>
            <textarea id="tf-hero-subtext" name="heroSubtext" rows="2" maxlength="160">${isEdit ? escapeHtml(config.heroSubtext || '') : ''}</textarea>
            <p class="field-error" data-field="config.heroSubtext"></p>
          </div>

          <div class="field full">
            <label>Theme Logo</label>
            <div class="image-upload-row">
              ${config.logoImageUrl ? `<img class="image-preview" src="${escapeHtml(config.logoImageUrl)}" alt="Theme logo" />` : '<div class="thumb-placeholder" style="width:84px;height:84px;">No logo</div>'}
              <div>
                <input type="file" id="tf-logo-file" accept="image/jpeg,image/png,image/webp" />
                ${isEdit ? `<div>
                  <button type="button" class="btn btn-secondary btn-sm" id="tf-logo-upload-btn" style="margin-top:8px;">Upload / Replace Logo</button>
                  ${config.logoImageUrl ? '<button type="button" class="btn btn-danger btn-sm" id="tf-logo-clear-btn" style="margin-top:8px;">Remove Logo</button>' : ''}
                </div>` : '<small style="color:var(--text-muted);">Optional. The logo will upload automatically after the theme is created.</small>'}
              </div>
            </div>
            <small style="color:var(--text-muted);">This logo replaces the café logo while this theme is active. Removing it restores the café's default logo.</small>
          </div>
          ${
            isEdit
              ? `
              <div class="field full">
                <label>Hero Image</label>
                <div class="image-upload-row">
                  ${config.heroImageUrl ? `<img class="image-preview" src="${escapeHtml(config.heroImageUrl)}" alt="" />` : '<div class="thumb-placeholder" style="width:84px;height:84px;">No img</div>'}
                  <div>
                    <input type="file" id="tf-hero-file" accept="image/jpeg,image/png,image/webp" />
                    <div>
                      <button type="button" class="btn btn-secondary btn-sm" id="tf-hero-upload-btn" style="margin-top:8px;">Upload / Replace</button>
                      ${config.heroImageUrl ? '<button type="button" class="btn btn-danger btn-sm" id="tf-hero-clear-btn" style="margin-top:8px;">Remove Image</button>' : ''}
                    </div>
                  </div>
                </div>
              </div>
              <div class="field full">
                <label>Background Image</label>
                <div class="image-upload-row">
                  ${config.backgroundImageUrl ? `<img class="image-preview" src="${escapeHtml(config.backgroundImageUrl)}" alt="" />` : '<div class="thumb-placeholder" style="width:84px;height:84px;">No img</div>'}
                  <div>
                    <input type="file" id="tf-background-file" accept="image/jpeg,image/png,image/webp" />
                    <div>
                      <button type="button" class="btn btn-secondary btn-sm" id="tf-background-upload-btn" style="margin-top:8px;">Upload / Replace</button>
                      ${config.backgroundImageUrl ? '<button type="button" class="btn btn-danger btn-sm" id="tf-background-clear-btn" style="margin-top:8px;">Remove Image</button>' : ''}
                    </div>
                  </div>
                </div>
              </div>`
              : `<p style="color:var(--text-muted); font-size:0.85rem;">You can add hero and background images after creating the theme.</p>`
          }

          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" data-action="cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Create Theme'}</button>
          </div>
        </form>
        </div>

        <div class="theme-live-preview-col" id="theme-live-preview-col" style="display:none;">
          <div class="live-preview-panel">
            <div class="live-preview-panel-header">
              <strong style="font-size:0.85rem;">Live Preview</strong>
              <div class="live-preview-viewport-toggle" role="group" aria-label="Preview viewport">
                <button type="button" class="btn btn-secondary btn-sm" data-viewport="desktop" aria-pressed="true">Desktop</button>
                <button type="button" class="btn btn-secondary btn-sm" data-viewport="tablet" aria-pressed="false">Tablet</button>
                <button type="button" class="btn btn-secondary btn-sm" data-viewport="mobile" aria-pressed="false">Mobile</button>
              </div>
            </div>
            <p style="color:var(--text-muted); font-size:0.75rem; margin:0 0 8px;">
              Shows your unsaved changes on the real public menu. Nothing here is saved or made live until you submit the form below.
            </p>
            <div class="live-preview-frame-wrap viewport-desktop" id="theme-live-preview-frame-wrap"></div>
            <div class="live-preview-status" id="theme-live-preview-status">
              <span id="theme-live-preview-status-text">Loading preview…</span>
              <button type="button" class="btn btn-secondary btn-sm" id="theme-live-preview-retry" style="display:none;">Retry</button>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  `;

  const overlayEl = root.querySelector('.modal-overlay');
  const cancelBtn = root.querySelector('[data-action="cancel"]');
  const form = root.querySelector('#theme-form');
  const previewToggleBtn = root.querySelector('#theme-live-preview-toggle');
  const previewCol = root.querySelector('#theme-live-preview-col');
  const previewFrameWrap = root.querySelector('#theme-live-preview-frame-wrap');
  const previewStatusEl = root.querySelector('#theme-live-preview-status');
  const previewStatusTextEl = root.querySelector('#theme-live-preview-status-text');
  const previewRetryBtn = root.querySelector('#theme-live-preview-retry');
  const previewViewportBtns = Array.from(root.querySelectorAll('[data-viewport]'));

  function hidePreviewStatus() {
    previewStatusEl.classList.remove('is-visible');
    previewRetryBtn.style.display = 'none';
  }

  function showPreviewStatus(state, text) {
    previewStatusEl.classList.add('is-visible');
    previewStatusEl.dataset.state = state;
    previewStatusTextEl.textContent = text;
    previewRetryBtn.style.display = state === 'error' ? '' : 'none';
  }

  function stopLivePreview() {
    const instance = livePreview;
    livePreview = null;
    if (instance) {
      instance.destroy();
    }
    previewFrameWrap.innerHTML = '';
    hidePreviewStatus();
  }

  function cleanupModal() {
    if (modalClosed) return;
    modalClosed = true;
    livePreviewOpen = false;
    cancelFileReader('hero');
    cancelFileReader('background');
    heroPreviewDataUrl = null;
    backgroundPreviewDataUrl = null;
    stopLivePreview();
    removeAllTrackedListeners();
    root.innerHTML = '';
  }

  activeThemeModalCleanup = cleanupModal;

  const close = () => {
    if (activeThemeModalCleanup === cleanupModal) {
      activeThemeModalCleanup = null;
    }
    cleanupModal();
  };

  addTrackedListener(cancelBtn, 'click', close);
  addTrackedListener(overlayEl, 'click', (e) => {
    if (e.target.classList.contains('modal-overlay')) close();
  });

  form.querySelectorAll('.token-toggle').forEach((toggle) => {
    const key = toggle.dataset.token;
    const colorInput = form.querySelector(`.token-color[data-token="${CSS.escape(key)}"]`);
    const hexInput = form.querySelector(`.token-hex[data-token="${CSS.escape(key)}"]`);
    addTrackedListener(toggle, 'change', () => {
      colorInput.disabled = !toggle.checked;
      hexInput.disabled = !toggle.checked;
    });
    addTrackedListener(colorInput, 'input', () => {
      hexInput.value = colorInput.value;
    });
    addTrackedListener(hexInput, 'input', () => {
      if (/^#([0-9a-fA-F]{6})$/.test(hexInput.value.trim())) {
        colorInput.value = hexInput.value.trim();
      }
    });
  });

  // Full-page Decorative Frame thumbnails are a convenience on top of the
  // real <select> (which remains the single source of truth submitted with
  // the form): clicking a thumbnail sets the select's value and dispatches
  // a real 'change' event, so every existing listener on the select
  // (including the delegated Live Preview listener below) reacts exactly
  // as if the admin had picked that option from the dropdown themselves.
  const pageFrameSelect = form.querySelector('#tf-page-frame');
  const pageFrameThumbs = Array.from(form.querySelectorAll('.page-frame-thumb'));
  function syncPageFrameThumbs() {
    const current = pageFrameSelect ? pageFrameSelect.value : 'none';
    pageFrameThumbs.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.frameValue === current));
    });
  }
  pageFrameThumbs.forEach((btn) => {
    addTrackedListener(btn, 'click', () => {
      if (!pageFrameSelect) return;
      pageFrameSelect.value = btn.dataset.frameValue;
      pageFrameSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncPageFrameThumbs();
    });
  });
  if (pageFrameSelect) {
    addTrackedListener(pageFrameSelect, 'change', syncPageFrameThumbs);
  }

  function collectLivePreviewConfig() {
    const tokensObj = {};
    form.querySelectorAll('.token-toggle').forEach((toggle) => {
      if (!toggle.checked) return;
      const key = toggle.dataset.token;
      const hexInput = form.querySelector(`.token-hex[data-token="${CSS.escape(key)}"]`);
      const val = hexInput.value.trim();
      if (val) tokensObj[key] = val;
    });
    return {
      tokens: tokensObj,
      effect: form.effect.value,
      cardStyle: form.cardStyle.value,
      buttonStyle: form.buttonStyle.value,
      wheelTheme: form.wheelTheme.value,
      heroHeadline: form.heroHeadline.value.trim(),
      heroSubtext: form.heroSubtext.value.trim(),
      heroImageOpacity: Number(form.heroImageOpacity.value),
      pageFrame: form.pageFrame.value,
      logoImageUrl: (isEdit && config.logoImageUrl) || undefined,
      heroImageUrl: heroPreviewDataUrl || (isEdit && config.heroImageUrl) || undefined,
      backgroundImageUrl: backgroundPreviewDataUrl || (isEdit && config.backgroundImageUrl) || undefined,
    };
  }

  function sendLivePreviewUpdate() {
    if (modalClosed || !livePreviewOpen || !livePreview) return;
    livePreview.sendUpdate(collectLivePreviewConfig());
  }

  async function fetchLivePreviewMenuSnapshot() {
  async function getJson(path) {
    const response = await fetch(path, { method: 'GET', credentials: 'same-origin' });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const message = (body && body.error && body.error.message) || `Public menu request failed (${response.status}).`;
      throw new Error(message);
    }
    return body;
  }

  const [settingsRes, categoriesRes, productsRes, topSellersRes] = await Promise.all([
    getJson('/api/menu/settings'),
    getJson('/api/menu/categories'),
    getJson('/api/menu/products'),
    getJson('/api/menu/top-sellers').catch(() => ({ products: [] })),
  ]);

  const snapshot = {
    settings: settingsRes && settingsRes.settings,
    categories: categoriesRes && categoriesRes.categories,
    products: productsRes && productsRes.products,
    topSellers: (topSellersRes && topSellersRes.products) || [],
  };
  if (
    !snapshot.settings || typeof snapshot.settings !== 'object' || Array.isArray(snapshot.settings) ||
    !Array.isArray(snapshot.categories) || !Array.isArray(snapshot.products) || !Array.isArray(snapshot.topSellers)
  ) {
    throw new Error('The public menu API returned an incomplete preview snapshot.');
  }
  return snapshot;
}

function startLivePreview() {
    if (modalClosed) return;
    stopLivePreview();

    const iframe = document.createElement('iframe');
    iframe.setAttribute('title', 'Live theme preview');
    // Strict sandbox isolation without allow-same-origin.
    iframe.setAttribute('sandbox', 'allow-scripts');
    previewFrameWrap.appendChild(iframe);
    showPreviewStatus('loading', 'Loading preview…');

    let instance = null;
    instance = window.ThemeLivePreview.create({
      iframe,
      previewUrl: '/?themePreview=1',
      getMenuSnapshot: fetchLivePreviewMenuSnapshot,
      onReady: () => {
        if (modalClosed || !livePreviewOpen || livePreview !== instance) return;
        hidePreviewStatus();
        sendLivePreviewUpdate();
      },
      onError: (message) => {
        if (modalClosed || !livePreviewOpen || livePreview !== instance) return;
        showPreviewStatus('error', message || 'The live preview could not be loaded.');
      },
    });
    livePreview = instance;
  }

  addTrackedListener(previewToggleBtn, 'click', () => {
    if (modalClosed) return;
    livePreviewOpen = !livePreviewOpen;
    previewCol.style.display = livePreviewOpen ? '' : 'none';
    previewToggleBtn.textContent = livePreviewOpen ? 'Hide Live Preview' : 'Show Live Preview';
    previewToggleBtn.setAttribute('aria-expanded', String(livePreviewOpen));
    const modalEl = root.querySelector('#theme-modal');
    if (modalEl) {
      modalEl.style.maxWidth = livePreviewOpen ? '1080px' : '720px';
    }
    if (livePreviewOpen) {
      startLivePreview();
    } else {
      stopLivePreview();
    }
  });

  previewViewportBtns.forEach((btn) => {
    addTrackedListener(btn, 'click', () => {
      if (modalClosed) return;
      const viewport = btn.dataset.viewport;
      previewFrameWrap.className = `live-preview-frame-wrap viewport-${viewport}`;
      previewViewportBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    });
  });

  addTrackedListener(previewRetryBtn, 'click', () => {
    if (modalClosed || !livePreview) return;
    showPreviewStatus('loading', 'Loading preview…');
    livePreview.reload(collectLivePreviewConfig());
  });

  const heroOpacityInput = form.querySelector('#tf-hero-overlay-transparency');
  const heroOpacityOutput = form.querySelector('#tf-hero-overlay-transparency-value');
  addTrackedListener(heroOpacityInput, 'input', () => {
    heroOpacityOutput.textContent = `${heroOpacityInput.value}%`;
  });

  addTrackedListener(form, 'input', () => {
    if (livePreviewOpen) sendLivePreviewUpdate();
  });
  addTrackedListener(form, 'change', () => {
    if (livePreviewOpen) sendLivePreviewUpdate();
  });

  function setPreviewDataUrl(kind, value) {
    if (kind === 'hero') {
      heroPreviewDataUrl = value;
    } else {
      backgroundPreviewDataUrl = value;
    }
  }

  function handlePreviewFileSelection(fileInput, kind) {
    cancelFileReader(kind);
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      setPreviewDataUrl(kind, null);
      if (livePreviewOpen) sendLivePreviewUpdate();
      return;
    }

    if (!ALLOWED_PREVIEW_IMAGE_TYPES.includes(file.type)) {
      setPreviewDataUrl(kind, null);
      fileInput.value = '';
      toast('Only JPEG, PNG, and WebP images are supported.', 'error');
      if (livePreviewOpen) sendLivePreviewUpdate();
      return;
    }

    const reader = new FileReader();
    if (kind === 'hero') {
      heroFileReader = reader;
    } else {
      backgroundFileReader = reader;
    }

    const finalizeReader = () => {
      reader.onload = null;
      reader.onerror = null;
      reader.onabort = null;
      if (kind === 'hero' && heroFileReader === reader) {
        heroFileReader = null;
      } else if (kind === 'background' && backgroundFileReader === reader) {
        backgroundFileReader = null;
      }
    };

    reader.onload = () => {
      const isCurrent = kind === 'hero' ? heroFileReader === reader : backgroundFileReader === reader;
      finalizeReader();
      if (modalClosed || !isCurrent) return;

      const result = reader.result;
      if (!isValidPreviewImageDataUrl(result)) {
        setPreviewDataUrl(kind, null);
        fileInput.value = '';
        toast('Selected image could not be validated for live preview. Use a valid JPEG, PNG, or WebP file.', 'error');
        if (livePreviewOpen) sendLivePreviewUpdate();
        return;
      }

      setPreviewDataUrl(kind, result);
      if (livePreviewOpen) sendLivePreviewUpdate();
    };

    reader.onerror = () => {
      const isCurrent = kind === 'hero' ? heroFileReader === reader : backgroundFileReader === reader;
      finalizeReader();
      if (modalClosed || !isCurrent) return;
      setPreviewDataUrl(kind, null);
      toast('Could not read the selected image for live preview.', 'error');
      if (livePreviewOpen) sendLivePreviewUpdate();
    };

    reader.onabort = () => {
      finalizeReader();
    };

    reader.readAsDataURL(file);
  }

  if (isEdit) {
    const logoFileInput = form.querySelector('#tf-logo-file');
    const logoUploadBtn = form.querySelector('#tf-logo-upload-btn');
    addTrackedListener(logoUploadBtn, 'click', async (e) => {
      const file = logoFileInput.files && logoFileInput.files[0];
      if (!file) { toast('Choose a logo image first.', 'error'); return; }
      const button = e.currentTarget;
      await withButtonLock(button, async () => {
        const formData = new FormData();
        formData.append('image', file);
        try {
          await Api.uploadThemeLogoImage(theme._id, formData);
          toast('Theme logo updated.', 'success');
          close();
          loadThemes(container);
        } catch (err) { showApiError(err); }
      });
    });
    const logoClearBtn = form.querySelector('#tf-logo-clear-btn');
    addTrackedListener(logoClearBtn, 'click', async (e) => {
      const button = e.currentTarget;
      const ok = await confirmAction('Remove this theme logo? The café default logo will be restored when this theme is active.');
      if (!ok) return;
      await withButtonLock(button, async () => {
        try {
          await Api.clearThemeLogoImage(theme._id);
          toast('Theme logo removed.', 'success');
          close();
          loadThemes(container);
        } catch (err) { showApiError(err); }
      });
    });

    const heroFileInput = form.querySelector('#tf-hero-file');
    const backgroundFileInput = form.querySelector('#tf-background-file');
    const heroUploadBtn = form.querySelector('#tf-hero-upload-btn');
    const backgroundUploadBtn = form.querySelector('#tf-background-upload-btn');

    addTrackedListener(heroFileInput, 'change', () => {
      handlePreviewFileSelection(heroFileInput, 'hero');
    });

    addTrackedListener(backgroundFileInput, 'change', () => {
      handlePreviewFileSelection(backgroundFileInput, 'background');
    });

    addTrackedListener(heroUploadBtn, 'click', async (e) => {
      const file = heroFileInput.files && heroFileInput.files[0];
      if (!file) {
        toast('Choose an image file first.', 'error');
        return;
      }
      await withButtonLock(e.currentTarget, async () => {
        const formData = new FormData();
        formData.append('image', file);
        try {
          await Api.uploadThemeHeroImage(theme._id, formData);
          toast('Hero image updated.', 'success');
          close();
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    addTrackedListener(backgroundUploadBtn, 'click', async (e) => {
      const file = backgroundFileInput.files && backgroundFileInput.files[0];
      if (!file) {
        toast('Choose an image file first.', 'error');
        return;
      }
      await withButtonLock(e.currentTarget, async () => {
        const formData = new FormData();
        formData.append('image', file);
        try {
          await Api.uploadThemeBackgroundImage(theme._id, formData);
          toast('Background image updated.', 'success');
          close();
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    const heroClearBtn = form.querySelector('#tf-hero-clear-btn');
    const backgroundClearBtn = form.querySelector('#tf-background-clear-btn');

    addTrackedListener(heroClearBtn, 'click', async (e) => {
      // currentTarget is only guaranteed during the synchronous event
      // dispatch. Capture it before awaiting the confirmation dialog;
      // otherwise it becomes null and withButtonLock(null, ...) throws.
      const button = e.currentTarget;
      const ok = await confirmAction('Remove the Hero Image from this theme? This cannot be undone.');
      if (!ok) return;
      await withButtonLock(button, async () => {
        try {
          await Api.clearThemeHeroImage(theme._id);
          toast('Hero image removed.', 'success');
          close();
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });

    addTrackedListener(backgroundClearBtn, 'click', async (e) => {
      // See the Hero handler above: preserve the button before the await.
      const button = e.currentTarget;
      const ok = await confirmAction('Remove the Background Image from this theme? This cannot be undone.');
      if (!ok) return;
      await withButtonLock(button, async () => {
        try {
          await Api.clearThemeBackgroundImage(theme._id);
          toast('Background image removed.', 'success');
          close();
          loadThemes(container);
        } catch (err) {
          showApiError(err);
        }
      });
    });
  }

  addTrackedListener(form, 'submit', async (e) => {
    e.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    await withButtonLock(submitBtn, async () => {
      applyFieldErrors(form, null);

      const tokensObj = {};
      let hasInvalidChecked = false;
      form.querySelectorAll('.token-toggle').forEach((toggle) => {
        if (!toggle.checked) return;
        const key = toggle.dataset.token;
        const hexInput = form.querySelector(`.token-hex[data-token="${CSS.escape(key)}"]`);
        const val = hexInput.value.trim();
        if (!val) {
          hasInvalidChecked = true;
          return;
        }
        tokensObj[key] = val;
      });
      if (hasInvalidChecked) {
        applyFieldErrors(form, { 'config.tokens': 'Every checked token needs a color value, or uncheck it to leave it at the site default.' });
        return;
      }

      const payload = {
        name: form.name.value.trim(),
        config: {
          tokens: tokensObj,
          effect: form.effect.value,
          cardStyle: form.cardStyle.value,
          buttonStyle: form.buttonStyle.value,
          wheelTheme: form.wheelTheme.value,
          heroHeadline: form.heroHeadline.value.trim(),
          heroSubtext: form.heroSubtext.value.trim(),
          heroImageOpacity: Number(form.heroImageOpacity.value),
          pageFrame: form.pageFrame.value,
        },
      };

      try {
        if (isEdit) {
          await Api.updateTheme(theme._id, payload);
        } else {
          const created = await Api.createTheme(payload);
          const logoFile = form.querySelector('#tf-logo-file')?.files?.[0];
          if (logoFile) {
            const formData = new FormData();
            formData.append('image', logoFile);
            try {
              await Api.uploadThemeLogoImage(created.theme._id, formData);
            } catch (uploadErr) {
              toast('Theme was created, but its logo upload failed. Open Edit to upload the logo again.', 'error');
              close();
              loadThemes(container);
              return;
            }
          }
        }
        toast(isEdit ? 'Theme updated.' : 'Theme created.', 'success');
        close();
        loadThemes(container);
      } catch (err) {
        if (err.status === 400 && err.details) {
          applyFieldErrors(form, err.details);
        } else {
          showApiError(err);
        }
      }
    });
  });
}

// ---------- Scheduling modal ----------

function cairoDatetimeLocalValue(utcValue) {
  if (!utcValue) return '';
  try {
    const dt = new Date(utcValue);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = {};
    fmt.formatToParts(dt).forEach((p) => {
      parts[p.type] = p.value;
    });
    const hour = parts.hour === '24' ? '00' : parts.hour;
    return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
  } catch {
    return '';
  }
}

function parseDateTimeLocalToCairoParts(value) {
  const [datePart, timePart] = value.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = (timePart || '00:00').split(':').map(Number);
  return { year, month, day, hour, minute };
}

function openScheduleModal(container, theme) {
  disposeActiveThemeModal();

  const root = document.getElementById('modal-root');
  const hasEnd = Boolean(theme.schedule && theme.schedule.endAt);

  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal" style="max-width:480px;">
        <h3>Schedule "${escapeHtml(theme.name)}"</h3>
        <p class="alert alert-info">All times below are Africa/Cairo local time — the business timezone for every seasonal theme — regardless of your own device's timezone.</p>
        <form id="schedule-form" novalidate>
          <p class="field-error" data-field=""></p>
          <div class="field full">
            <label for="sf-start">Start date &amp; time (Africa/Cairo)</label>
            <input type="datetime-local" id="sf-start" name="startAt" value="${cairoDatetimeLocalValue(theme.schedule && theme.schedule.startAt)}" required />
            <p class="field-error" data-field="startAt"></p>
          </div>
          <div class="field full">
            <label class="checkbox-field"><input type="checkbox" id="sf-open-ended" ${!hasEnd ? 'checked' : ''} /> Open-ended (no end date)</label>
          </div>
          <div class="field full" id="sf-end-wrap" style="${!hasEnd ? 'display:none;' : ''}">
            <label for="sf-end">End date &amp; time (Africa/Cairo)</label>
            <input type="datetime-local" id="sf-end" name="endAt" value="${cairoDatetimeLocalValue(theme.schedule && theme.schedule.endAt)}" />
            <p class="field-error" data-field="endAt"></p>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" data-action="cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Schedule</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const overlayEl = root.querySelector('.modal-overlay');
  const cancelBtn = root.querySelector('[data-action="cancel"]');
  const form = root.querySelector('#schedule-form');
  const endWrap = form.querySelector('#sf-end-wrap');
  const openEndedCheckbox = form.querySelector('#sf-open-ended');

  const onOverlayClick = (e) => {
    if (e.target.classList.contains('modal-overlay')) close();
  };
  const onOpenEndedChange = (e) => {
    endWrap.style.display = e.target.checked ? 'none' : '';
  };
  const onSubmit = async (e) => {
    e.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    await withButtonLock(submitBtn, async () => {
      applyFieldErrors(form, null);

      const startVal = form.startAt.value;
      if (!startVal) {
        applyFieldErrors(form, { startAt: 'Start date & time is required.' });
        return;
      }
      const openEnded = openEndedCheckbox.checked;
      let endAt = null;
      if (!openEnded) {
        const endVal = form.endAt.value;
        if (!endVal) {
          applyFieldErrors(form, { endAt: 'Provide an end date & time, or check Open-ended.' });
          return;
        }
        endAt = parseDateTimeLocalToCairoParts(endVal);
      }
      const startAt = parseDateTimeLocalToCairoParts(startVal);

      try {
        await Api.scheduleTheme(theme._id, { startAt, endAt });
        toast('Schedule saved.', 'success');
        close();
        loadThemes(container);
      } catch (err) {
        if (err.status === 400 && err.details) {
          applyFieldErrors(form, err.details);
        } else {
          showApiError(err);
        }
      }
    });
  };

  let closed = false;
  function cleanupScheduleModal() {
    if (closed) return;
    closed = true;
    cancelBtn.removeEventListener('click', close);
    overlayEl.removeEventListener('click', onOverlayClick);
    openEndedCheckbox.removeEventListener('change', onOpenEndedChange);
    form.removeEventListener('submit', onSubmit);
    root.innerHTML = '';
  }

  function close() {
    if (activeThemeModalCleanup === cleanupScheduleModal) {
      activeThemeModalCleanup = null;
    }
    cleanupScheduleModal();
  }

  activeThemeModalCleanup = cleanupScheduleModal;

  cancelBtn.addEventListener('click', close);
  overlayEl.addEventListener('click', onOverlayClick);
  openEndedCheckbox.addEventListener('change', onOpenEndedChange);
  form.addEventListener('submit', onSubmit);
}