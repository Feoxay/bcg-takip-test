/* Yerel kayıt, yedekleme ve veri doğrulama. */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.Dates;

  const STORAGE_KEY = 'urobcg_takip_v3';
  const LEGACY_KEY = 'urobcg_eau2026_v2_offline';
  const SCHEMA_VERSION = 4;

  const KINDS = ['returb', 'bcg_ind', 'bcg_mnt', 'cys', 'imaging', 'other'];
  const STATUSES = ['planned', 'completed', 'delayed', 'cancelled'];
  const RESULTS = ['', 'done', 'negative', 'suspect', 'positive', 'pos_cytology'];
  const RISKS = ['low', 'intermediate', 'high', 'very_high'];

  const str = (v, max) => String(v == null ? '' : v).slice(0, max || 2000);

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
  function sanitizePatient(p) {
    if (!p || typeof p !== 'object') throw new Error('Hasta kaydı nesne değil');
    if (!p.id || !p.name) throw new Error('Hasta kimliği veya adı eksik');
    const schedule = (Array.isArray(p.schedule) ? p.schedule : []).map(migrateEvent);
    schedule.forEach((e) => { if (!D.isValidISO(e.date)) throw new Error('Geçersiz tarih: ' + e.date); });
    return {
      id: str(p.id, 80), name: str(p.name, 60), age: Number(p.age) || null, accessCode: str(p.accessCode, 20).toUpperCase(),
      stageGrade: str(p.stageGrade, 60), riskGroup: RISKS.includes(p.riskGroup) ? p.riskGroup : 'intermediate',
      turbDate: D.isValidISO(p.turbDate) ? p.turbDate : '', startDate: D.isValidISO(p.startDate) ? p.startDate : '',
      needsReTurb: !!p.needsReTurb, prevChemo: !!p.prevChemo, isSample: !!p.isSample,
      schedule,
      notes: (Array.isArray(p.notes) ? p.notes : []).map((n) => ({ id: str(n.id, 80), date: str(n.date, 10), text: str(n.text, 5000) })),
      doctorId: str(p.doctorId, 80), pinHash: str(p.pinHash, 128), mustChangePin: !!p.mustChangePin,
      messages: (Array.isArray(p.messages) ? p.messages : []).map((m) => ({
        id: str(m.id, 80), from: m.from === 'doctor' ? 'doctor' : 'patient', at: str(m.at, 30), text: str(m.text, 2000), read: !!m.read
      })),
      requests: (Array.isArray(p.requests) ? p.requests : []).map((r) => ({
        id: str(r.id, 80), eventId: str(r.eventId, 80), proposedDate: D.isValidISO(r.proposedDate) ? r.proposedDate : '', reason: str(r.reason, 1000),
        at: str(r.at, 30), status: ['pending', 'approved', 'rejected'].includes(r.status) ? r.status : 'pending', answer: str(r.answer, 500)
      })),
      symptoms: (Array.isArray(p.symptoms) ? p.symptoms : []).map((s) => ({
        id: str(s.id, 80), date: str(s.date, 10), items: (Array.isArray(s.items) ? s.items : []).map((x) => str(x, 120)),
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
  function sanitizeAudit(list) {
    return (Array.isArray(list) ? list : []).slice(0, 1000).map((e) => ({ at: str(e.at, 30), actor: str(e.actor, 120), action: str(e.action, 60), detail: str(e.detail, 300) }));
  }

  /** Yedekten hastaları ve (varsa) doktor profillerini okur. Eski yedeklerde doktor yoktur. */
  function parseBackupFull(text) {
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.patients)) throw new Error('Dosyada "patients" listesi yok');
    return { patients: parsed.patients.map(sanitizePatient), doctors: (Array.isArray(parsed.doctors) ? parsed.doctors : []).map(sanitizeDoctor),
      admins: (Array.isArray(parsed.admins) ? parsed.admins : []).map(sanitizeAdmin), audit: sanitizeAudit(parsed.audit) };
  }
  function parseBackup(text) { return parseBackupFull(text).patients; }

  function makeBackup(patients, doctors, admins, audit) {
    return JSON.stringify({ app: 'UroBCG-Takip', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), admins: admins || [], doctors: doctors || [], audit: audit || [], patients }, null, 2);
  }

  /** Tarayıcıdan yükler. İlk açılışsa null döner (örnek veri artık kendiliğinden yüklenmez). */
  function load(storage) {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { patients: parsed.patients.map(sanitizePatient), doctors: (parsed.doctors || []).map(sanitizeDoctor), admins: (parsed.admins || []).map(sanitizeAdmin), audit: sanitizeAudit(parsed.audit), lastBackupAt: parsed.lastBackupAt || null, migrated: false };
    }
    const legacy = storage.getItem(LEGACY_KEY);
    if (legacy) return { patients: parseBackup(legacy), doctors: [], lastBackupAt: null, migrated: true };
    return null;
  }

  function save(storage, data) {
    storage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, admins: data.admins || [], doctors: data.doctors || [], audit: data.audit || [], patients: data.patients, lastBackupAt: data.lastBackupAt || null }));
  }

  const api = { STORAGE_KEY, SCHEMA_VERSION, sanitizePatient, sanitizeDoctor, sanitizeAdmin, parseBackup, parseBackupFull, makeBackup, load, save, migrateEvent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Store = api;
})(typeof self !== 'undefined' ? self : this);
