/* Yerel kayıt, yedekleme ve veri doğrulama. */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.Dates;
  const cryptoObj = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : (typeof require !== 'undefined' ? require('node:crypto').webcrypto : null);

  // Test kopyası (scripts/test-yayinla.js) <meta name="bcg-depo-oneki" content="test_"> ekler; böylece aynı
  // github.io kökenindeki başka bir sürümle veri karışmaz (G-17). Asıl uygulamada önek boştur.
  const KEY_PREFIX = (function () {
    try {
      const m = root.document && root.document.querySelector('meta[name="bcg-depo-oneki"]');
      const v = m ? String(m.getAttribute('content') || '') : '';
      return /^[a-z0-9_]{0,20}$/.test(v) ? v : '';
    } catch (e) { return ''; }
  })();
  const STORAGE_KEY = KEY_PREFIX + 'urobcg_takip_v3';
  const LEGACY_KEY = KEY_PREFIX + 'urobcg_eau2026_v2_offline';
  const SCHEMA_VERSION = 4;

  const KINDS = ['returb', 'bcg_ind', 'bcg_mnt', 'cys', 'imaging', 'other'];
  const STATUSES = ['planned', 'completed', 'delayed', 'cancelled'];
  const RESULTS = ['', 'done', 'negative', 'suspect', 'positive', 'pos_cytology'];
  const RISKS = ['low', 'intermediate', 'high', 'very_high'];

  const str = (v, max) => String(v == null ? '' : v).slice(0, max || 2000);
  const isoOrEmpty = (v) => D.isValidISO(v) ? v : '';

  /** Dışarıdan gelen yedek için üst sınırlar (G-09). Gerçek kullanımın çok üstünde, tarayıcıyı kilitlemeyecek kadar küçük. */
  const LIMITS = { bytes: 20 * 1024 * 1024, patients: 5000, doctors: 200, admins: 20, audit: 1000, events: 500, notes: 2000, messages: 2000, symptoms: 1000, requests: 500 };
  /** Dizi değilse boş dizi. strict (yedek yükleme) ise sınırı aşan dizi reddedilir. */
  function list(v, max, what, strict) {
    const a = Array.isArray(v) ? v : [];
    if (strict && a.length > max) throw new Error(what + ' sayısı çok fazla (' + a.length + ' > ' + max + ')');
    return a;
  }
  function unique(arr, key, what) {
    const seen = new Set();
    arr.forEach((x) => { const k = key(x); if (k && seen.has(k)) throw new Error('Yinelenen ' + what + ': ' + k); seen.add(k); });
  }

  /** Taslağın (v2) olay biçimini v3'e çevirir. */
  function migrateEvent(e) {
    return {
      id: str(e.id, 80), kind: KINDS.includes(e.kind) ? e.kind : 'other', title: str(e.title, 200),
      group: str(e.group || e.groupLabel, 120), month: Number(e.month != null ? e.month : e.periodMonth) || 0,
      dose: Number(e.dose != null ? e.dose : e.doseIndex) || undefined, order: Number(e.order || e.sortPriority) || 5,
      date: str(e.date, 10), status: STATUSES.includes(e.status) ? e.status : 'planned',
      result: RESULTS.includes(e.result) ? e.result : '', note: str(e.note)
    };
  }

  /** Dışarıdan gelen hasta kaydını doğrular; bozuksa hata fırlatır. */
  function sanitizePatient(p, strict) {
    if (!p || typeof p !== 'object') throw new Error('Hasta kaydı nesne değil');
    if (!p.id || !p.name) throw new Error('Hasta kimliği veya adı eksik');
    const L = (v, max, what) => list(v, max, what, strict);
    const schedule = L(p.schedule, LIMITS.events, 'İşlem').map(migrateEvent);
    schedule.forEach((e) => { if (!D.isValidISO(e.date)) throw new Error('Geçersiz tarih: ' + e.date); });
    return {
      id: str(p.id, 80), name: str(p.name, 60), age: Number(p.age) || null, accessCode: str(p.accessCode, 20).toUpperCase(),
      stageGrade: str(p.stageGrade, 60), riskGroup: RISKS.includes(p.riskGroup) ? p.riskGroup : 'intermediate',
      turbDate: D.isValidISO(p.turbDate) ? p.turbDate : '', startDate: D.isValidISO(p.startDate) ? p.startDate : '',
      needsReTurb: !!p.needsReTurb, prevChemo: !!p.prevChemo, isSample: !!p.isSample,
      schedule,
      notes: L(p.notes, LIMITS.notes, 'Not').map((n) => ({ id: str(n.id, 80), date: isoOrEmpty(n.date), text: str(n.text, 5000) })),
      doctorId: str(p.doctorId, 80), pinHash: str(p.pinHash, 128), mustChangePin: !!p.mustChangePin,
      messages: L(p.messages, LIMITS.messages, 'Mesaj').map((m) => ({
        id: str(m.id, 80), from: m.from === 'doctor' ? 'doctor' : 'patient', at: str(m.at, 30), text: str(m.text, 2000), read: !!m.read
      })),
      requests: L(p.requests, LIMITS.requests, 'İstek').map((r) => ({
        id: str(r.id, 80), eventId: str(r.eventId, 80), proposedDate: D.isValidISO(r.proposedDate) ? r.proposedDate : '', reason: str(r.reason, 1000),
        at: str(r.at, 30), status: ['pending', 'approved', 'rejected'].includes(r.status) ? r.status : 'pending', answer: str(r.answer, 500)
      })),
      symptoms: L(p.symptoms, LIMITS.symptoms, 'Yan etki kaydı').map((s) => ({
        id: str(s.id, 80), date: isoOrEmpty(s.date), items: (Array.isArray(s.items) ? s.items : []).map((x) => str(x, 120)),
        note: str(s.note), isUrgent: !!s.isUrgent, seenByDoctor: !!s.seenByDoctor, source: str(s.source || 'Taslak kaydı', 60)
      }))
    };
  }

  function sanitizeDoctor(d) {
    if (!d || !d.id || !d.name) throw new Error('Doktor kaydı eksik');
    return { id: str(d.id, 80), name: str(d.name, 80), pinHash: str(d.pinHash, 128), active: d.active !== false, mustChangePin: !!d.mustChangePin };
  }
  function sanitizeAdmin(a) {
    if (!a || !a.id || !a.name) throw new Error('Admin kaydı eksik');
    return { id: str(a.id, 80), name: str(a.name, 80), pinHash: str(a.pinHash, 128) };
  }
  /** Klinik ayarları: yalnız bilinen üç alan, metin olarak (G-10). */
  function sanitizeSettings(o) {
    const s = o && typeof o === 'object' ? o : {};
    const own = (k) => Object.prototype.hasOwnProperty.call(s, k) && typeof s[k] === 'string' ? s[k] : '';
    return { clinicName: own('clinicName').slice(0, 80), clinicPhone: own('clinicPhone').slice(0, 30), guideText: own('guideText').slice(0, 8000) };
  }
  function sanitizeAudit(list) {
    return (Array.isArray(list) ? list : []).slice(0, 1000).map((e) => ({ at: str(e.at, 30), actor: str(e.actor, 120), action: str(e.action, 60), detail: str(e.detail, 300) }));
  }

  /** Yedekten hastaları ve (varsa) doktor profillerini okur. Eski yedeklerde doktor yoktur. */
  function parseBackupFull(text) {
    if (String(text).length > LIMITS.bytes) throw new Error('Dosya çok büyük (en fazla 20 MB)');
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.patients)) throw new Error('Dosyada "patients" listesi yok');
    const out = {
      patients: list(parsed.patients, LIMITS.patients, 'Hasta', true).map((p) => sanitizePatient(p, true)),
      doctors: list(parsed.doctors, LIMITS.doctors, 'Doktor', true).map(sanitizeDoctor),
      admins: list(parsed.admins, LIMITS.admins, 'Yönetici', true).map(sanitizeAdmin),
      audit: sanitizeAudit(parsed.audit),
      exportedAt: str(parsed.exportedAt, 30)
    };
    unique(out.patients, (p) => p.id, 'hasta kimliği');
    unique(out.patients, (p) => p.accessCode, 'hasta kodu');
    unique(out.doctors, (d) => d.id, 'doktor kimliği');
    unique(out.admins, (a) => a.id, 'yönetici kimliği');
    return out;
  }

  /** Bu tarayıcıda yönetici varsa onlar korunur; yedekteki yöneticiler yalnız boş (yeni) tarayıcıda alınır (G-07). */
  function planAdmins(current, fromBackup) {
    if (current && current.length) return { admins: current, takenFromBackup: false };
    return { admins: fromBackup || [], takenFromBackup: !!(fromBackup && fromBackup.length) };
  }

  /** İşlem kaydı yedekle silinmez: iki kayıt birleşir, aynı satır bir kez yazılır, en yeni başta (G-07). */
  function mergeAudit(current, incoming, max) {
    const seen = new Set(); const out = [];
    (current || []).concat(incoming || []).forEach((e) => {
      const k = [e.at, e.actor, e.action, e.detail].join('|');
      if (!seen.has(k)) { seen.add(k); out.push(e); }
    });
    out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return out.slice(0, max || LIMITS.audit);
  }
  function parseBackup(text) { return parseBackupFull(text).patients; }

  function makeBackup(patients, doctors, admins, audit) {
    return JSON.stringify({ app: 'UroBCG-Takip', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), admins: admins || [], doctors: doctors || [], audit: audit || [], patients }, null, 2);
  }

  // ---------- Şifreli yedek (G-08): PBKDF2-SHA256 ile paroladan anahtar, AES-GCM ile şifreleme ----------
  const BACKUP_FORMAT = 'sifreli-1';
  const BACKUP_ITER = 600000;
  const MIN_BACKUP_PASSWORD = 10;
  function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(str) { const s = atob(str); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
  async function backupKey(password, salt, iter) {
    const base = await cryptoObj.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveKey']);
    return cryptoObj.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  function isEncryptedBackup(text) {
    try { const o = JSON.parse(text); return !!o && o.format === BACKUP_FORMAT; } catch (e) { return false; }
  }
  async function encryptBackup(plainText, password) {
    if (String(password || '').length < MIN_BACKUP_PASSWORD) throw new Error('Yedek parolası en az 10 karakter olmalı');
    const salt = new Uint8Array(16), iv = new Uint8Array(12);
    cryptoObj.getRandomValues(salt); cryptoObj.getRandomValues(iv);
    const key = await backupKey(password, salt, BACKUP_ITER);
    const data = new Uint8Array(await cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plainText)));
    return JSON.stringify({ app: 'UroBCG-Takip', format: BACKUP_FORMAT, kdf: 'PBKDF2-SHA256', iter: BACKUP_ITER, cipher: 'AES-GCM', salt: b64(salt), iv: b64(iv), data: b64(data) });
  }
  /** Parola yanlışsa veya dosya değiştirildiyse hata fırlatır (AES-GCM bütünlüğü de doğrular). */
  async function decryptBackup(text, password) {
    let o;
    try { o = JSON.parse(text); } catch (e) { throw new Error('Dosya okunamadı'); }
    if (!o || o.format !== BACKUP_FORMAT) throw new Error('Şifreli yedek değil');
    const iter = Number(o.iter);
    if (!(iter >= 100000 && iter <= 5000000)) throw new Error('Yedek dosyası bozuk');
    try {
      const key = await backupKey(password, unb64(o.salt), iter);
      const plain = await cryptoObj.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.data));
      return new TextDecoder().decode(plain);
    } catch (e) { throw new Error('Parola yanlış veya dosya bozuk/değiştirilmiş'); }
  }

  /** Tarayıcıdan yükler. İlk açılışsa null döner (örnek veri artık kendiliğinden yüklenmez). */
  function load(storage) {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { patients: parsed.patients.map((p) => sanitizePatient(p)), doctors: (parsed.doctors || []).map(sanitizeDoctor), admins: (parsed.admins || []).map(sanitizeAdmin), audit: sanitizeAudit(parsed.audit), lastBackupAt: parsed.lastBackupAt || null, migrated: false };
    }
    const legacy = storage.getItem(LEGACY_KEY);
    if (legacy) return { patients: parseBackup(legacy), doctors: [], lastBackupAt: null, migrated: true };
    return null;
  }

  /**
   * Yükler; okunamazsa ham veriyi ayrı bir anahtara kopyalar ve hata döner (asıl veriye dokunmaz).
   * Böylece tek bozuk kayıt yüzünden "ilk kurulum" ekranı açılıp tüm veri üzerine yazılamaz.
   */
  function safeLoad(storage, nowISO) {
    try { return { data: load(storage) }; }
    catch (e) {
      const raw = storage.getItem(STORAGE_KEY) || storage.getItem(LEGACY_KEY) || '';
      const quarantineKey = STORAGE_KEY + '_bozuk_' + String(nowISO || '').replace(/[^0-9]/g, '').slice(0, 14);
      try { if (!storage.getItem(quarantineKey)) storage.setItem(quarantineKey, raw); } catch (e2) { /* yer yoksa asıl veri zaten duruyor */ }
      return { data: null, error: e.message || String(e), quarantineKey };
    }
  }

  function save(storage, data) {
    if (data.readOnly) throw new Error('Kayıtlı veri okunamadı; yedekten geri yüklenene kadar değişiklik kaydedilmez');
    storage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, admins: data.admins || [], doctors: data.doctors || [], audit: data.audit || [], patients: data.patients, lastBackupAt: data.lastBackupAt || null }));
  }

  const api = { KEY_PREFIX, sanitizeSettings, MIN_BACKUP_PASSWORD, isEncryptedBackup, encryptBackup, decryptBackup, LIMITS, planAdmins, mergeAudit, STORAGE_KEY, SCHEMA_VERSION, sanitizePatient, sanitizeDoctor, sanitizeAdmin, parseBackup, parseBackupFull, makeBackup, load, safeLoad, save, migrateEvent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Store = api;
})(typeof self !== 'undefined' ? self : this);
