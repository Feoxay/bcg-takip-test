/* .ics takvim dosyası üretici (RFC 5545). Gün boyu etkinlik + 2 hatırlatıcı. Hasta adı yerine yalnızca kod yazılır. */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.Dates;

  const escapeText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

  // 75 oktetten uzun satırları katla (UTF-8 karakterlerini bölmeden)
  function fold(line) {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const parts = []; let cur = ''; let len = 0; let limit = 75;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (len + n > limit) { parts.push(cur); cur = ''; len = 0; limit = 74; }
      cur += ch; len += n;
    }
    parts.push(cur);
    return parts.join('\r\n ');
  }

  function stampNow() {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  function buildICS(patient, events) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UroBCG Takip//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    const dtstamp = stampNow();
    events.forEach((ev) => {
      const day = ev.date.replace(/-/g, '');
      const next = D.addDays(ev.date, 1).replace(/-/g, '');
      const tip = ev.kind === 'cys' || ev.kind === 'imaging' || ev.kind === 'returb'
        ? 'Kontrol randevunuz. Saat ve hazırlık için kliniğinizi arayın.'
        : 'BCG uygulaması. Öncesinde sıvı kısıtlaması için size verilen talimatı uygulayın.';
      lines.push('BEGIN:VEVENT', 'UID:' + String(ev.id).replace(/[^A-Za-z0-9_-]/g, '') + '@urobcg-takip', 'DTSTAMP:' + dtstamp,
        'DTSTART;VALUE=DATE:' + day, 'DTEND;VALUE=DATE:' + next,
        'SUMMARY:' + escapeText(ev.title),
        'DESCRIPTION:' + escapeText('Hasta kodu: ' + patient.accessCode + '. ' + tip),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15H', 'DESCRIPTION:' + escapeText('Yarın: ' + ev.title), 'END:VALARM',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT7H', 'DESCRIPTION:' + escapeText('Bugün: ' + ev.title), 'END:VALARM',
        'END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  const api = { buildICS, escapeText, fold };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ics = api;
})(typeof self !== 'undefined' ? self : this);
