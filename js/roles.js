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

  /** ESKİ biçim: PIN'i kimlikle tuzlayıp tek tur SHA-256. Yalnız eski kayıtları doğrulamak için; yeni PIN'ler makePinHash ile. */
  async function hashPin(pin, salt) {
    const data = new TextEncoder().encode('bcg-takip|' + salt + '|' + pin);
    const buf = await cryptoObj.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // ---------- Yeni biçim: PBKDF2-SHA256 + rastgele tuz (G-04) ----------
  // Biçim: pbkdf2$<tur>$<32 hex tuz>$<64 hex özet>. Giriş ~0,1-0,5 sn sürer; çevrimdışı tahmini binlerce kat yavaşlatır.
  const PBKDF2_ITER = 310000;
  const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
  async function pbkdf2Hex(pin, saltBytes, iter) {
    const key = await cryptoObj.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
    return toHex(await cryptoObj.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iter }, key, 256));
  }
  async function makePinHash(pin) {
    const salt = new Uint8Array(16); cryptoObj.getRandomValues(salt);
    return 'pbkdf2$' + PBKDF2_ITER + '$' + toHex(salt) + '$' + (await pbkdf2Hex(pin, salt, PBKDF2_ITER));
  }
  /** Saklanan özeti doğrular. Eski biçimse ok ile birlikte upgrade:true döner (giriş sonrası yeni biçime geçirilir). */
  async function verifyPin(pin, legacySalt, stored) {
    const s = String(stored || '');
    const m = s.match(/^pbkdf2\$(\d{1,7})\$([0-9a-f]{32})\$([0-9a-f]{64})$/);
    if (m) {
      const iter = Number(m[1]);
      if (iter < 1000 || iter > 5000000) return { ok: false, upgrade: false };
      return { ok: (await pbkdf2Hex(pin, fromHex(m[2]), iter)) === m[3], upgrade: false };
    }
    if (/^[0-9a-f]{64}$/.test(s)) return { ok: (await hashPin(pin, legacySalt)) === s, upgrade: true };
    return { ok: false, upgrade: false };
  }
  async function checkPin(pin, salt, hash) { return (await verifyPin(pin, salt, hash)).ok; }

  /** Kolay tahmin edilen PIN: hep aynı rakam (1111), ardışık (1234, 4321), tekrar eden ikili (1212). */
  function isWeakPin(pin) {
    const s = String(pin || '');
    if (/^(\d)\1+$/.test(s)) return true;
    if (/^(\d\d)\1+$/.test(s)) return true;
    const d = s.split('').map(Number);
    const step = (k) => d.every((x, i) => i === 0 || x === d[i - 1] + k);
    return step(1) || step(-1);
  }

  // ---------- Yanlış PIN denemesi sınırı (G-03) ----------
  // 5 yanlıştan sonra her yeni yanlışta bekleme artar. Kayıt bu tarayıcıda durur; ekrandan denemeyi durdurur.
  const LOCK_FREE = 5;
  const LOCK_WAITS = [30, 60, 300, 900];
  function registerFailure(rec, nowMs) {
    const fails = ((rec && rec.fails) || 0) + 1;
    const over = fails - LOCK_FREE;
    const until = over >= 0 ? nowMs + LOCK_WAITS[Math.min(over, LOCK_WAITS.length - 1)] * 1000 : 0;
    return { fails, until };
  }
  function lockState(rec, nowMs) {
    if (!rec || !rec.until || rec.until <= nowMs) return { locked: false, waitSec: 0 };
    return { locked: true, waitSec: Math.ceil((rec.until - nowMs) / 1000) };
  }

  // ---------- Hareketsizlikte otomatik çıkış (G-06) ----------
  const IDLE_LIMIT_SEC = { admin: 15 * 60, doctor: 15 * 60, patient: 10 * 60 };
  /** Oturumun kapanmasına kalan saniye (0 veya eksi: süre doldu). */
  function idleRemaining(role, lastActivityMs, nowMs) {
    if (!Number.isFinite(lastActivityMs)) return 0;
    return (IDLE_LIMIT_SEC[role] || 10 * 60) - Math.floor((nowMs - lastActivityMs) / 1000);
  }

  // ---------- Her işlem için izinli roller (G-12) ----------
  // guest: giriş yapılmamış; recovery: kayıtlı veri okunamadı (yalnız geri yükleme); setpin: ilk girişte PIN belirlemesi bekleniyor.
  const ROLE_RULES = Object.freeze(Object.assign(Object.create(null), {
    // tıklama eylemleri
    'new-patient': ['doctor'], 'load-samples': ['doctor'], 'reset-pin': ['doctor'], 'req-approve': ['doctor'], 'req-reject': ['doctor'],
    'select': ['doctor'], 'sched-filter': ['doctor'], 'complete': ['doctor'], 'edit-event': ['doctor'], 'delete-event': ['doctor'],
    'add-event': ['doctor'], 'add-symptom': ['doctor'], 'seen': ['doctor'], 'open-patient-view': ['doctor'], 'delete-patient': ['doctor'],
    'use-risk': ['doctor'], 'eau-tab': ['doctor'], 'eau-save': ['doctor'], 'tab': ['doctor'],
    'ask-postpone': ['patient'], 'ics': ['doctor', 'patient'], 'patient-tab': ['doctor', 'patient'],
    'print': ['doctor', 'patient', 'admin'], 'print-card': ['doctor', 'admin'],
    'backup': ['admin'], 'restore': ['admin', 'recovery'], 'admin-tab': ['admin'], 'doc-toggle': ['admin'], 'doc-reset-pin': ['admin'],
    'logout': ['doctor', 'patient', 'admin', 'setpin'], 'help': ['guest', 'recovery', 'setpin', 'doctor', 'patient', 'admin'],
    // formlar
    'form-login-doctor': ['guest'], 'form-login-admin': ['guest'], 'form-login-patient': ['guest'], 'form-new-admin': ['guest'],
    'form-set-pin': ['setpin'], 'form-add-doctor': ['admin'], 'form-transfer': ['admin'], 'form-admin-settings': ['admin'],
    'form-backup-pass': ['admin', 'recovery'], 'form-request': ['patient'], 'form-patient-symptom': ['patient'],
    'message': ['doctor', 'patient'], 'form-answer': ['doctor'], 'form-new-patient': ['doctor'], 'form-edit-event': ['doctor'],
    'form-add-event': ['doctor'], 'form-symptom': ['doctor'], 'note': ['doctor']
  }));
  function allowed(role, name) {
    const r = Object.prototype.hasOwnProperty.call(ROLE_RULES, name) ? ROLE_RULES[name] : null;
    return !!r && r.includes(role);
  }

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

  const api = { ROLE_RULES, allowed, IDLE_LIMIT_SEC, idleRemaining, isWeakPin, registerFailure, lockState, transferPatients, audit, validPin, hashPin, makePinHash, verifyPin, checkPin, randomPin, patientsForDoctor, findPatientByCode, inboxCounts, createRequest, answerRequest, addMessage, markRead };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Roles = api;
})(typeof self !== 'undefined' ? self : this);
