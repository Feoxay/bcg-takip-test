/*
 * Rol mantığı (prototip): doktor ve hasta profilleri, PIN doğrulama, mesaj ve erteleme istekleri.
 * UYARI: Bu sürümde veriler tek tarayıcıda durur; PIN yalnız ekran ayrımı sağlar, gerçek güvenlik değildir.
 * Gerçek sistemde giriş ve yetki kontrolü sunucuda yapılmalıdır (docs/HASTANE-KULLANIMI.md).
 */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.Dates;
  const cryptoObj = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : (typeof require !== 'undefined' ? require('node:crypto').webcrypto : null);

  const validPin = (pin) => /^\d{4,6}$/.test(String(pin || ''));

  /** PIN'i kimlikle tuzlayıp SHA-256 ile özetler (düz metin saklanmaz). */
  async function hashPin(pin, salt) {
    const data = new TextEncoder().encode('bcg-takip|' + salt + '|' + pin);
    const buf = await cryptoObj.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function checkPin(pin, salt, hash) { return !!hash && (await hashPin(pin, salt)) === hash; }

  function randomPin() {
    const a = new Uint32Array(1); cryptoObj.getRandomValues(a);
    return String(100000 + (a[0] % 900000));
  }

  /** Doktor yalnız kendi hastalarını görür. */
  function patientsForDoctor(patients, doctorId) { return patients.filter((p) => p.doctorId === doctorId); }

  function findPatientByCode(patients, code) {
    const c = String(code || '').trim().toUpperCase();
    return patients.find((p) => p.accessCode === c) || null;
  }

  function inboxCounts(p) {
    return {
      unreadMessages: (p.messages || []).filter((m) => m.from === 'patient' && !m.read).length,
      pendingRequests: (p.requests || []).filter((r) => r.status === 'pending').length,
      unreadForPatient: (p.messages || []).filter((m) => m.from === 'doctor' && !m.read).length
    };
  }

  /** Hasta bir randevunun ertelenmesini ister. Tarih geçmişte olamaz; aynı işlem için bekleyen tek istek olur. */
  function createRequest(p, eventId, proposedDate, reason, today, id) {
    const ev = (p.schedule || []).find((e) => e.id === eventId);
    if (!ev) throw new Error('İşlem bulunamadı');
    if (!D.isValidISO(proposedDate)) throw new Error('Geçerli bir tarih seçin');
    if (D.diffDays(today, proposedDate) < 0) throw new Error('Geçmiş bir tarih seçilemez');
    if ((p.requests || []).some((r) => r.eventId === eventId && r.status === 'pending')) throw new Error('Bu randevu için zaten bekleyen bir isteğiniz var');
    const r = { id, eventId, proposedDate, reason: String(reason || '').slice(0, 1000), at: new Date().toISOString(), status: 'pending', answer: '' };
    p.requests = p.requests || [];
    p.requests.unshift(r);
    return r;
  }

  /** Doktor isteği yanıtlar. Onaylanırsa işlemin tarihi değişir ve not düşülür. */
  function answerRequest(p, requestId, approve, answer) {
    const r = (p.requests || []).find((x) => x.id === requestId);
    if (!r || r.status !== 'pending') throw new Error('İstek bulunamadı veya zaten yanıtlandı');
    r.status = approve ? 'approved' : 'rejected';
    r.answer = String(answer || '').slice(0, 500);
    if (approve) {
      const ev = p.schedule.find((e) => e.id === r.eventId);
      if (ev) {
        const old = ev.date;
        ev.date = r.proposedDate;
        if (ev.status === 'planned') ev.status = 'delayed';
        ev.note = (ev.note ? ev.note + ' ' : '') + '[Hasta isteğiyle ' + D.formatTR(old) + ' → ' + D.formatTR(r.proposedDate) + ']';
      }
    }
    return r;
  }

  function addMessage(p, from, text, id) {
    const t = String(text || '').trim();
    if (!t) throw new Error('Mesaj boş');
    const m = { id, from, at: new Date().toISOString(), text: t.slice(0, 2000), read: false };
    p.messages = p.messages || [];
    p.messages.push(m);
    return m;
  }
  function markRead(p, readerRole) {
    const other = readerRole === 'doctor' ? 'patient' : 'doctor';
    (p.messages || []).forEach((m) => { if (m.from === other) m.read = true; });
  }

  /** Bir doktorun tüm hastalarını başka bir doktora aktarır (izin, ayrılma). */
  function transferPatients(patients, fromId, toId) {
    if (!fromId || !toId || fromId === toId) throw new Error('Farklı iki doktor seçin');
    let n = 0;
    patients.forEach((p) => { if (p.doctorId === fromId) { p.doctorId = toId; n++; } });
    return n;
  }
  /** İşlem kaydına ekler (en yeni başta, en fazla max kayıt). Tıbbi bilgi yazılmaz. */
  function audit(list, actor, action, detail, max) {
    list.unshift({ at: new Date().toISOString(), actor: String(actor || ''), action: String(action || ''), detail: String(detail || '') });
    if (list.length > (max || 1000)) list.length = max || 1000;
    return list;
  }

  const api = { transferPatients, audit, validPin, hashPin, checkPin, randomPin, patientsForDoctor, findPatientByCode, inboxCounts, createRequest, answerRequest, addMessage, markRead };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Roles = api;
})(typeof self !== 'undefined' ? self : this);
