/* Tarih yardımcıları — saat dilimi kayması olmadan, yerel 'YYYY-MM-DD' metinleriyle çalışır. */
(function (root) {
  'use strict';

  function parseLocalDate(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function toISO(dt) {
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  function isValidISO(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    return toISO(parseLocalDate(iso)) === iso;
  }
  function todayISO() { return toISO(new Date()); }
  function addDays(iso, days) {
    const d = parseLocalDate(iso);
    d.setDate(d.getDate() + days);
    return toISO(d);
  }
  /** Ay ekler; ayın son gününü aşarsa o ayın son gününe sabitlenir (31 Ocak + 1 ay = 28/29 Şubat). */
  function addMonths(iso, months) {
    const d = parseLocalDate(iso);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return toISO(d);
  }
  function diffDays(fromISO, toISOStr) {
    return Math.round((parseLocalDate(toISOStr) - parseLocalDate(fromISO)) / 86400000);
  }
  function formatTR(iso) {
    if (!isValidISO(iso)) return '-'; // tarih değilse metni asla olduğu gibi döndürme (XSS)
    const p = iso.split('-');
    return p[2] + '.' + p[1] + '.' + p[0];
  }

  const api = { parseLocalDate, toISO, isValidISO, todayISO, addDays, addMonths, diffDays, formatTR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Dates = api;
})(typeof self !== 'undefined' ? self : this);
