/**
 * Shared HTML popup for Leaflet markers (home map and travel map).
 * Styles: `.travel-leaflet-popup` / `.travel-popup` in styles.scss.
 */
import type { PopupOptions } from 'leaflet';

export const MAP_POPUP_OPTIONS: PopupOptions = {
  className: 'travel-leaflet-popup',
  minWidth: 280,
  maxWidth: 280,
};

export interface MapPopupContent {
  title: string;
  href: string;
  cta: string;
  cover?: string | null;
  badge?: { icon: string; text: string };
  dates?: string;
  description?: string | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/** 'YYYY-MM-DD' is read as a local date (not UTC); datetimes as-is. */
export function formatPopupDate(value: string | null | undefined): string {
  if (!value) return '';
  let date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    date = new Date(y, m - 1, d);
  }
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function buildMapPopup(c: MapPopupContent): string {
  const cover = c.cover
    ? `<div class="tp-cover" style="background-image: url('${escapeHtml(c.cover)}')">`
    : `<div class="tp-cover tp-cover--empty">`;
  const badge = c.badge
    ? `<span class="tp-badge"><span class="material-icons">${escapeHtml(c.badge.icon)}</span>${escapeHtml(c.badge.text)}</span>`
    : '';
  const dates = c.dates
    ? `<div class="tp-dates"><span class="material-icons">calendar_month</span>${escapeHtml(c.dates)}</div>`
    : '';
  const description = c.description ? `<p class="tp-desc">${escapeHtml(c.description)}</p>` : '';

  return `
    <div class="travel-popup">
      ${cover}
        ${badge}
        <h3 class="tp-title">${escapeHtml(c.title)}</h3>
      </div>
      <div class="tp-body">
        ${dates}
        ${description}
        <a class="tp-cta" href="${escapeHtml(c.href)}">
          ${escapeHtml(c.cta)} <span class="material-icons">arrow_forward</span>
        </a>
      </div>
    </div>`;
}
