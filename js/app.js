/* Arayüz: durum, çizim ve olay yönetimi. Kullanıcı girdisi her zaman esc() ile kaçırılır. */
(function () {
  'use strict';
  // Başka bir sitenin çerçevesi (iframe) içinde açılmayı reddet (clickjacking). GitHub Pages frame-ancestors başlığına izin vermez.
  if (window.top !== window.self) {
    document.body.textContent = 'Bu uygulama başka bir sayfanın içinde açılamaz. Lütfen doğrudan adresinden açın.';
    return;
  }
  const D = window.Dates, P = window.Protocols, E = window.Eau, S = window.Store, I = window.Ics, R = window.Roles;
  const SETTINGS_KEY = S.KEY_PREFIX + 'urobcg_takip_settings';
  const SESSION_KEY = S.KEY_PREFIX + 'urobcg_takip_session';
  const LOCK_KEY = S.KEY_PREFIX + 'urobcg_takip_giris_kilidi';
  const ACTIVITY_KEY = S.KEY_PREFIX + 'urobcg_takip_son_islem';

  // ---------- Yardımcılar ----------
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (iso) => esc(D.formatTR(iso)); // tarih her zaman kaçırılarak yazılır
  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const isControl = (k) => k === 'cys' || k === 'imaging' || k === 'returb';

  const RISK_CLS = { low: 'badge-low', intermediate: 'badge-int', high: 'badge-high', very_high: 'badge-vhigh' };
  const RESULT = {
    negative: ['Temiz / negatif', 'badge-low'], done: ['Yapıldı', 'badge-low'], suspect: ['Şüpheli', 'badge-high'],
    positive: ['Pozitif / nüks', 'badge-vhigh'], pos_cytology: ['Pozitif sitoloji', 'badge-vhigh']
  };
  const STATUS = { planned: 'Planlandı', completed: 'Tamamlandı', delayed: 'Ertelendi', cancelled: 'İptal' };
  const MILD = ['İdrarda yanma', 'Sık idrara çıkma', 'Hafif pembe idrar', 'Halsizlik / grip benzeri yakınma (<48 saat)'];
  const URGENT = ['Ateş ≥38,5 °C', 'Ateş veya yakınmalar 48 saatten uzun', 'Pıhtılı / yoğun kanama', 'İdrar yapamama', 'Titreme', 'Döküntü, eklem ağrısı veya göz kızarıklığı'];

  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'ok');
    el.setAttribute('role', 'status');
    el.textContent = msg;
    $('toast-wrap').appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3500);
  }
  function openModal(id) { $(id).classList.add('open'); const f = $(id).querySelector('input,select,textarea,button'); if (f) f.focus(); }
  function closeModal(id) { $(id).classList.remove('open'); }
  function confirmBox(title, msg, okLabel, onOk) {
    $('cf-title').textContent = title; $('cf-msg').textContent = msg; $('cf-ok').textContent = okLabel || 'Onayla';
    $('cf-ok').onclick = () => { closeModal('modal-confirm'); onOk(); };
    openModal('modal-confirm');
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Durum ----------
  const state = {
    tab: 'doctor', selectedId: null, search: '', riskFilter: 'all', schedFilter: 'all',
    patientTab: 'home', eauTab: 'fig71', eauTarget: '',
    fig71: E.defaults(E.FIG71_FIELDS), fig72: E.defaults(E.FIG72_FIELDS),
    patients: [], doctors: [], admins: [], audit: [], adminTab: 'doctors', session: null, lastBackupAt: null, dirtySinceBackup: false,
    settings: { clinicName: '', clinicPhone: '', guideText: '' }
  };
  const today = () => D.todayISO();
  const isDoctor = () => !!state.session && state.session.role === 'doctor';
  const isPatient = () => !!state.session && state.session.role === 'patient';
  const isAdmin = () => !!state.session && state.session.role === 'admin';
  function actorName() {
    if (!state.session) return 'Sistem';
    const s = state.session;
    if (s.role === 'admin') { const a = state.admins.find((x) => x.id === s.id); return 'Admin: ' + (a ? a.name : '?'); }
    if (s.role === 'doctor') { const d = state.doctors.find((x) => x.id === s.id); return 'Doktor: ' + (d ? d.name : '?'); }
    const p = state.patients.find((x) => x.id === s.id); return 'Hasta: ' + (p ? p.accessCode : '?');
  }
  /** İşlem kaydı: kimin ne yaptığı. Tıbbi içerik yazılmaz. */
  function log(action, detail) { R.audit(state.audit, actorName(), action, detail); }
  /** Şu anki etkin rol: işlem izinleri buna göre verilir (G-12). Pasif doktor rol alamaz (G-26). */
  function roleNow() {
    const s = state.session;
    if (!s) return state.readOnly ? 'recovery' : 'guest';
    if (s.role === 'admin') return state.admins.some((a) => a.id === s.id) ? 'admin' : 'none';
    if (s.role === 'doctor') { const d = state.doctors.find((x) => x.id === s.id); return !d || !d.active ? 'none' : d.mustChangePin ? 'setpin' : 'doctor'; }
    if (s.role === 'patient') { const p = state.patients.find((x) => x.id === s.id); return !p ? 'none' : p.mustChangePin ? 'setpin' : 'patient'; }
    return 'none';
  }
  const me = () => isDoctor() ? state.doctors.find((d) => d.id === state.session.id) || null : null;
  const mine = () => isDoctor() ? R.patientsForDoctor(state.patients, state.session.id) : [];
  const currentPatient = () => isPatient() ? state.patients.find((p) => p.id === state.session.id) || null : null;
  /** Doktor yalnız kendi hastasını seçebilir; hasta yalnız kendisini görür. */
  const selected = () => isPatient() ? currentPatient() : (mine().find((p) => p.id === state.selectedId) || null);
  function setSession(sess) {
    state.session = sess;
    if (sess) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(sess)); touch(); }
    else { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVITY_KEY); state.pendingBackup = null; clearScreen(); }
    state.tab = 'doctor'; state.patientTab = 'home'; state.search = ''; state.idleWarned = false;
    const list = mine(); state.selectedId = list[0] ? list[0].id : null;
  }
  /** Çıkışta ekranda bilgi kalmasın: tüm pencereleri kapat, formları ve doldurulan içerikleri temizle (G-06). */
  function clearScreen() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.remove('open'));
    document.querySelectorAll('.modal-backdrop form').forEach((f) => { f.reset(); f.dataset.ack = ''; });
    ['info-body', 'np-warnings', 'rh-out'].forEach((id) => { if ($(id)) $(id).innerHTML = ''; });
    ['rq-title', 'ee-title', 'ee-result-hint', 'cf-msg'].forEach((id) => { if ($(id)) $(id).textContent = ''; });
    ['ee-id', 'ee-note', 'ee-date'].forEach((id) => { if ($(id)) $(id).value = ''; });
    document.body.classList.remove('printing-card');
  }
  // ---------- Hareketsizlikte otomatik çıkış (G-06) ----------
  function touch() { state.lastActivity = Date.now(); try { sessionStorage.setItem(ACTIVITY_KEY, String(state.lastActivity)); } catch (e) { /* yok say */ } }
  function checkIdle() {
    if (!state.session) return;
    const left = R.idleRemaining(state.session.role, state.lastActivity, Date.now());
    if (left <= 0) {
      log('Otomatik çıkış (hareketsizlik)', ''); persist(); setSession(null); render();
      toast('Uzun süre işlem yapılmadığı için güvenlik amacıyla çıkış yapıldı.', 'info');
    } else if (left <= 60 && !state.idleWarned) {
      state.idleWarned = true; toast('İşlem yapmazsanız 1 dakika içinde otomatik çıkış yapılacak.', 'warn');
    }
  }

  // ---------- Yanlış PIN denemesi sınırı (G-03) ----------
  function lockRead() { try { const o = JSON.parse(localStorage.getItem(LOCK_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } }
  function lockWrite(o) { try { localStorage.setItem(LOCK_KEY, JSON.stringify(o)); } catch (e) { /* yer yoksa yok say */ } }
  const waitText = (sec) => sec >= 60 ? Math.ceil(sec / 60) + ' dakika' : sec + ' saniye';
  /** PIN'i deneme sınırıyla doğrular. Yanlış denemeler işlem kaydına yazılır (tıbbi bilgi yok). */
  async function tryPin(key, label, pin, user) {
    const all = lockRead();
    const before = R.lockState(all[key], Date.now());
    if (before.locked) { toast('Çok fazla yanlış deneme. ' + waitText(before.waitSec) + ' sonra tekrar deneyin.', 'err'); return false; }
    const v = user ? await R.verifyPin(pin, user.id, user.pinHash) : { ok: false };
    if (v.ok) {
      delete all[key]; lockWrite(all);
      if (v.upgrade) user.pinHash = await R.makePinHash(pin); // eski SHA-256 özetini PBKDF2'ye yükselt (G-04)
      return true;
    }
    all[key] = R.registerFailure(all[key], Date.now()); lockWrite(all);
    log('Başarısız giriş', label); persist();
    const after = R.lockState(all[key], Date.now());
    toast(after.locked ? 'PIN hatalı. Çok fazla yanlış deneme; ' + waitText(after.waitSec) + ' bekleyin.' : (key.startsWith('patient:') ? 'Kod veya PIN hatalı.' : 'PIN hatalı.'), 'err');
    return false;
  }
  const weakPinMsg = 'Bu PIN kolay tahmin edilir (1234, 1111, 1212 gibi). Başka bir PIN seçin.';

  function persist() {
    try { S.save(localStorage, state); state.dirtySinceBackup = true; }
    catch (e) { toast('Kayıt yapılamadı: ' + e.message, 'err'); }
  }
  function boot() {
    try { state.settings = S.sanitizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) { /* yok say */ }
    const res = S.safeLoad(localStorage, new Date().toISOString());
    if (res.error) {
      // Bozuk veri: hiçbir şey kaydetme, kurulum ekranını gösterme (G-02)
      state.readOnly = true; state.loadError = res.error; state.quarantineKey = res.quarantineKey;
      toast('Kayıtlı veri okunamadı: ' + res.error + '. Yedekten geri yükleyin.', 'err');
    } else if (res.data) {
      const data = res.data;
      state.patients = data.patients; state.doctors = data.doctors || []; state.admins = data.admins || []; state.audit = data.audit || []; state.lastBackupAt = data.lastBackupAt;
      if (data.migrated) { S.save(localStorage, state); toast('Önceki sürümün verileri yeni biçime aktarıldı.', 'info'); }
    }
    try {
      const sess = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      const last = Number(sessionStorage.getItem(ACTIVITY_KEY));
      if (sess && R.idleRemaining(sess.role, last, Date.now()) <= 0) throw new Error('Oturum süresi doldu');
      if (sess && ((sess.role === 'admin' && state.admins.some((a) => a.id === sess.id)) || (sess.role === 'doctor' && state.doctors.some((d) => d.id === sess.id && d.active)) || (sess.role === 'patient' && state.patients.some((p) => p.id === sess.id)))) setSession(sess);
    } catch (e) { sessionStorage.removeItem(SESSION_KEY); }
    render();
  }

  // ---------- Örnek veriler ----------
  async function samplePatients(doctorId) {
    const t = today();
    const start1 = D.addDays(t, -175), turb1 = D.addDays(start1, -42);
    const s1 = P.generateSchedule({ turbDate: turb1, startDate: start1, riskGroup: 'high', stageGrade: 'T1 HG/G3', needsReTurb: true }).events;
    s1.forEach((e) => {
      if (e.kind === 'returb') Object.assign(e, { status: 'completed', result: 'negative', note: 'Re-TURB temiz, kas dokusu mevcut.' });
      else if (e.kind === 'bcg_ind' || (e.month === 3 && e.kind === 'bcg_mnt')) Object.assign(e, { status: 'completed', result: 'done' });
      else if (e.month === 3 && e.kind === 'cys') Object.assign(e, { status: 'completed', result: 'negative', note: 'Sistoskopi ve sitoloji temiz.' });
    });
    const start2 = D.addDays(t, -30), turb2 = D.addDays(start2, -21);
    const s2 = P.generateSchedule({ turbDate: turb2, startDate: start2, riskGroup: 'intermediate', stageGrade: 'Rekürren Ta LG', needsReTurb: false }).events;
    s2.forEach((e) => { if (e.kind === 'bcg_ind' && e.date < t) Object.assign(e, { status: 'completed', result: 'done' }); });
    const base = [
      { id: 'sample_1_' + doctorId, isSample: true, name: 'A.Y.', age: 64, accessCode: 'AY-0001', stageGrade: 'T1 HG/G3', riskGroup: 'high', turbDate: turb1, startDate: start1, needsReTurb: true, prevChemo: false, schedule: s1,
        notes: [{ id: 'n1', date: D.addDays(t, -80), text: '3. ay sistoskopi ve sitoloji temiz. 3. ay idame tamamlandı.' }],
        symptoms: [{ id: 's1', date: D.addDays(t, -70), items: ['İdrarda yanma'], note: 'İdame sonrası 1 gün sürdü.', isUrgent: false, seenByDoctor: true, source: 'Telefon' }] },
      { id: 'sample_2_' + doctorId, isSample: true, name: 'M.K.', age: 58, accessCode: 'MK-0002', stageGrade: 'Rekürren Ta LG', riskGroup: 'intermediate', turbDate: turb2, startDate: start2, needsReTurb: false, prevChemo: true, schedule: s2,
        notes: [{ id: 'n2', date: start2, text: 'Orta risk, 1 yıl BCG protokolü başlandı.' }],
        symptoms: [{ id: 's2', date: D.addDays(t, -1), items: ['Ateş ≥38,5 °C', 'Titreme'], note: 'Dün akşam 38,8 °C.', isUrgent: true, seenByDoctor: false, source: 'Hasta (uygulama)' }],
        messages: [{ id: 'm1', from: 'patient', at: new Date().toISOString(), text: 'Hocam ateşim düşmedi, bugün gelmem gerekir mi?', read: false }] }
    ];
    const list = [];
    for (const p of base) {
      // Kod çakışırsa (başka doktor da örnek yüklediyse) kodu değiştir
      let code = p.accessCode, n = 1;
      while (state.patients.some((x) => x.accessCode === code)) code = p.accessCode.split('-')[0] + '-' + String(++n).padStart(4, '0');
      p.accessCode = code; p.doctorId = doctorId; p.pinHash = await R.makePinHash('1234'); p.requests = [];
      p.messages = p.messages || [];
      list.push(p);
    }
    const ev = list[1].schedule.find(P.isPending);
    if (ev) list[1].requests.push({ id: 'r1', eventId: ev.id, proposedDate: D.addDays(ev.date, 7), reason: 'O hafta şehir dışındayım.', at: new Date().toISOString(), status: 'pending', answer: '' });
    return list;
  }

  // ---------- Klinik uyarı bandı ----------
  function clinicalBanner(p, st) {
    const sched = p.schedule;
    if (st.unreadUrgent) return ['danger', 'ACİL', 'Okunmamış acil yan etki kaydı', 'Kırmızı bayrak belirtisi (ateş, yoğun kanama, idrar yapamama vb.) kaydedildi. BCG ertelenmeli, enfeksiyon / BCG sepsisi açısından değerlendirilmelidir.'];
    if (sched.some((e) => e.result === 'pos_cytology')) return ['danger', 'Güçlü', 'Görünür tümör olmadan pozitif sitoloji', 'Üst üriner sistemi değerlendirin, random mesane biyopsisi, erkeklerde prostatik üretra biyopsisi, mümkünse PDD.'];
    if (sched.some((e) => e.result === 'positive' || e.result === 'suspect')) return ['danger', 'Güçlü', 'Pozitif / şüpheli sistoskopi bulgusu', 'İdame BCG ertelenmeli. TURB + anormal mukoza biyopsisi, ardından Şekil 7.2 BCG sonrası nüks algoritması.'];
    if (p.riskGroup === 'very_high') return ['warn', 'Güçlü', 'Çok yüksek risk: radikal sistektomiyi değerlendirin', 'Riskleri açıklayın. Mesane koruyucu yolda 1–3 yıl BCG + sıkı sistoskopi/sitoloji + yıllık BT ürografi.'];
    if (st.overdue.length) return ['warn', 'Gecikme', st.overdue.length + ' işlem gecikti', 'En eski: ' + fmt(st.overdue[0].date) + ' — ' + st.overdue[0].title + '. Tarihi güncelleyin veya sonucunu girin.'];
    if (st.next && st.next.kind === 'cys' && p.schedule.some((e) => e.kind === 'bcg_mnt' && e.month === st.next.month))
      return ['info', 'Akış', 'Sıradaki: idame öncesi kontrol', fmt(st.next.date) + ' — ' + st.next.title + '. Sonuç "temiz" girildiğinde ' + st.next.month + '. ay idame dozları onaylanır.'];
    return ['ok', 'Plan', P.RISK_GROUPS[p.riskGroup] + ' planı', 'Bekleyen işlem: ' + st.pending.length + '.'];
  }

  // ---------- Çizim ----------
  function render() {
    if (state.session && roleNow() === 'none') { setSession(null); toast('Oturumunuz artık geçerli değil. Yeniden giriş yapın.', 'warn'); }
    const doc = isDoctor();
    document.body.dataset.role = state.session ? state.session.role : 'guest';
    ['doctor', 'eau', 'patient'].forEach((t) => {
      const b = $('tab-' + t); b.classList.toggle('active', t === state.tab); b.setAttribute('aria-selected', t === state.tab);
    });
    const who = $('who');
    if (isAdmin()) who.textContent = actorName();
    else if (doc) who.textContent = me() ? me().name : '';
    else if (isPatient()) who.textContent = 'Hasta: ' + (currentPatient() ? currentPatient().name : '');
    else who.textContent = '';
    renderBackupBadge();
    const root = $('app-root');
    if (!state.session) root.innerHTML = renderLogin();
    else if (isAdmin()) root.innerHTML = renderAdmin();
    else if (doc && me() && me().mustChangePin) root.innerHTML = renderSetPin();
    else if (isPatient()) root.innerHTML = !currentPatient() ? '' : currentPatient().mustChangePin ? renderSetPin() : renderPatientApp(currentPatient(), false);
    else root.innerHTML = state.tab === 'doctor' ? renderDoctor() : state.tab === 'eau' ? renderEau() : renderPreview();
  }

  function renderLogin() {
    const proto = '<div class="banner banner-warn"><div class="text-xs"><strong>Prototip:</strong> Bu sürümde tüm veriler bu tarayıcıda saklanır. PIN yalnız ekranları ayırır, gerçek bir güvenlik önlemi değildir. Gerçek hasta verisi girmeyin.</div></div>';
    if (state.readOnly) {
      return '<div class="login-wrap" style="max-width:520px"><div class="card"><h2 class="card-title" style="color:var(--danger)">Kayıtlı veri okunamadı</h2>' +
        '<p class="text-sm mb-2">Bu tarayıcıdaki veriler okunamadı (' + esc(state.loadError) + '). Veriyi korumak için uygulama hiçbir değişikliği kaydetmiyor.</p>' +
        '<p class="text-sm mb-2">Okunamayan verinin bir kopyası ayrıca saklandı (<code>' + esc(state.quarantineKey) + '</code>). Silmeyin; teknik destek için gerekebilir.</p>' +
        '<p class="text-sm mb-3">Yönetici en son yedek dosyasını yükleyerek devam edebilir.</p>' +
        '<button class="btn btn-primary w-full" data-action="restore">Yedekten geri yükle</button></div></div>';
    }
    if (!state.admins.length) {
      return '<div class="login-wrap" style="max-width:460px">' + proto + '<div class="card"><h2 class="card-title">İlk kurulum: yönetici hesabı</h2>' +
        '<p class="text-sm text-muted mb-3">Yönetici doktor hesaplarını açar, klinik ayarlarını ve yedekleri yönetir. Hasta tıbbi kayıtlarını göremez.</p>' +
        '<form id="form-new-admin"><label class="form-label" for="na-name">Ad soyad</label><input id="na-name" name="name" class="form-control mb-2" maxlength="60" required>' +
        '<div class="form-row"><div><label class="form-label" for="na-pin">PIN (4–6 rakam)</label><input id="na-pin" name="pin" type="password" inputmode="numeric" autocomplete="new-password" class="form-control" required></div>' +
        '<div><label class="form-label" for="na-pin2">PIN tekrar</label><input id="na-pin2" name="pin2" type="password" inputmode="numeric" autocomplete="new-password" class="form-control" required></div></div>' +
        '<button class="btn btn-primary w-full mt-3">Yönetici hesabını oluştur</button></form>' +
        (state.doctors.length ? '<p class="text-xs text-muted mt-2">Mevcut ' + state.doctors.length + ' doktor profili ve hastaları korunur.</p>' : '') + '</div></div>';
    }
    const docs = state.doctors.filter((d) => d.active);
    const doctorBox = docs.length
      ? '<form id="form-login-doctor"><label class="form-label" for="ld-doc">Doktor</label><select id="ld-doc" name="doctor" class="form-control mb-2">' +
          docs.map((d) => '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>').join('') + '</select>' +
          '<label class="form-label" for="ld-pin">PIN</label><input id="ld-pin" name="pin" type="password" inputmode="numeric" autocomplete="off" class="form-control mb-3" required>' +
          '<button class="btn btn-primary w-full">Giriş yap</button></form>'
      : '<p class="text-sm text-muted">Henüz doktor hesabı yok. Doktor hesaplarını yönetici açar.</p>';
    return '<div class="login-wrap">' + proto +
      '<div class="grid grid-2"><div class="card"><h2 class="card-title">Doktor girişi</h2>' + doctorBox + '</div>' +
      '<div class="card"><h2 class="card-title">Hasta girişi</h2><form id="form-login-patient">' +
        '<label class="form-label" for="lp-code">Hasta kodu</label><input id="lp-code" name="code" class="form-control mb-2" style="text-transform:uppercase" autocomplete="username" required>' +
        '<label class="form-label" for="lp-pin">PIN</label><input id="lp-pin" name="pin" type="password" inputmode="numeric" autocomplete="off" class="form-control mb-3" required>' +
        '<button class="btn btn-accent w-full">Giriş yap</button></form>' +
        '<p class="text-xs text-muted mt-2">Kodunuzu ve ilk PIN\'inizi doktorunuz verir.</p></div></div>' +
      '<details class="card mt-3"><summary class="text-sm font-bold">Yönetici girişi</summary><form id="form-login-admin" class="mt-2">' +
        '<label class="form-label" for="la-admin">Yönetici</label><select id="la-admin" name="admin" class="form-control mb-2">' + state.admins.map((a) => '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>').join('') + '</select>' +
        '<label class="form-label" for="la-pin">PIN</label><input id="la-pin" name="pin" type="password" inputmode="numeric" autocomplete="off" class="form-control mb-3" required>' +
        '<button class="btn btn-outline w-full">Yönetici olarak gir</button></form></details></div>';
  }

  function renderAdmin() {
    const tabs = [['doctors', 'Doktorlar'], ['transfer', 'Hasta devri'], ['settings', 'Klinik ayarları'], ['backup', 'Yedek'], ['audit', 'İşlem kaydı']];
    const count = (id) => state.patients.filter((p) => p.doctorId === id).length;
    const orphan = state.patients.filter((p) => !state.doctors.some((d) => d.id === p.doctorId)).length;
    let body = '';
    if (state.adminTab === 'doctors') {
      body = '<div class="grid grid-2"><div class="card"><h3 class="card-title">Doktorlar (' + state.doctors.length + ')</h3>' +
        (state.doctors.map((d) => '<div class="admin-row"><div><strong>' + esc(d.name) + '</strong> ' + (d.active ? '<span class="badge badge-low">Aktif</span>' : '<span class="badge badge-weak">Pasif</span>') +
          (d.mustChangePin ? ' <span class="badge badge-high">İlk giriş bekleniyor</span>' : '') + '<div class="text-xs text-muted">' + count(d.id) + ' hasta</div></div>' +
          '<div class="flex-center"><button class="btn btn-outline btn-xs" data-action="doc-reset-pin" data-id="' + esc(d.id) + '">PIN sıfırla</button>' +
          '<button class="btn btn-' + (d.active ? 'danger' : 'ok') + ' btn-xs" data-action="doc-toggle" data-id="' + esc(d.id) + '">' + (d.active ? 'Pasif yap' : 'Aktif yap') + '</button></div></div>').join('') || '<p class="text-xs text-muted">Henüz doktor yok.</p>') +
        (orphan ? '<div class="banner banner-warn mt-2 text-xs"><div>' + orphan + ' hasta hiçbir doktora bağlı değil. "Hasta devri"nden atayın.</div></div>' : '') + '</div>' +
        '<div class="card"><h3 class="card-title">Doktor ekle</h3><form id="form-add-doctor"><label class="form-label" for="ad-name">Ad soyad</label><input id="ad-name" name="name" class="form-control mb-2" maxlength="60" required placeholder="Dr. ...">' +
        '<p class="text-xs text-muted mb-3">Sistem geçici bir PIN üretir; doktor ilk girişte kendi PIN\'ini belirler.</p><button class="btn btn-primary w-full">Doktoru ekle</button></form></div></div>';
    } else if (state.adminTab === 'transfer') {
      const opts = (sel) => '<option value="">Seçin</option>' + (orphan ? '<option value="__none">(Doktoru olmayan hastalar)</option>' : '') + state.doctors.map((d) => '<option value="' + esc(d.id) + '">' + esc(d.name) + ' — ' + count(d.id) + ' hasta' + (d.active ? '' : ' (pasif)') + '</option>').join('');
      body = '<div class="card" style="max-width:560px"><h3 class="card-title">Hasta devri</h3><p class="text-sm text-muted mb-3">Bir doktorun tüm hastalarını başka bir doktora aktarır (izin, ayrılma vb.). Hastaların kayıtları değişmez, yalnız sorumlu doktor değişir.</p>' +
        '<form id="form-transfer"><label class="form-label" for="tr-from">Kimden</label><select id="tr-from" name="from" class="form-control mb-2" required>' + opts() + '</select>' +
        '<label class="form-label" for="tr-to">Kime</label><select id="tr-to" name="to" class="form-control mb-3" required><option value="">Seçin</option>' + state.doctors.filter((d) => d.active).map((d) => '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>').join('') + '</select>' +
        '<button class="btn btn-primary">Aktar</button></form></div>';
    } else if (state.adminTab === 'settings') {
      body = '<div class="card" style="max-width:720px"><h3 class="card-title">Klinik ayarları</h3><form id="form-admin-settings">' +
        '<div class="form-row"><div class="form-group"><label class="form-label" for="as-name">Klinik adı</label><input id="as-name" name="clinicName" class="form-control" maxlength="80" value="' + esc(state.settings.clinicName) + '"></div>' +
        '<div class="form-group"><label class="form-label" for="as-phone">Acil / klinik telefonu</label><input id="as-phone" name="clinicPhone" type="tel" class="form-control" maxlength="30" value="' + esc(state.settings.clinicPhone) + '"></div></div>' +
        '<div class="form-group"><label class="form-label" for="as-guide">Hasta rehberi metni (hastanenin onaylı metni)</label><textarea id="as-guide" name="guideText" rows="12" class="form-control" maxlength="8000" placeholder="Boş bırakılırsa uygulamanın genel rehberi gösterilir. Başlıkları # ile, maddeleri - ile yazabilirsiniz.">' + esc(state.settings.guideText) + '</textarea>' +
        '<p class="text-xs text-muted mt-2">Örnek: "# Uygulama öncesi" satırı başlık, "- 2 saat sıvı almayın" satırı madde olur.</p></div>' +
        '<button class="btn btn-primary">Kaydet</button></form></div>';
    } else if (state.adminTab === 'backup') {
      body = '<div class="card" style="max-width:560px"><h3 class="card-title">Yedek</h3><p class="text-sm text-muted mb-3">Yedek dosyası tüm doktor, hasta ve işlem kaydı verisini içerir ve belirlediğiniz parolayla şifrelenir. Parolayı unutursanız yedek açılamaz; parolayı dosyadan ayrı saklayın.</p>' +
        '<p class="text-sm mb-3">' + esc($('backup-status').textContent) + '</p><div class="flex-center"><button class="btn btn-primary" data-action="backup">Yedek indir</button><button class="btn btn-outline" data-action="restore">Yedekten geri yükle</button></div></div>';
    } else {
      body = '<div class="card"><h3 class="card-title">İşlem kaydı (son ' + Math.min(state.audit.length, 300) + ')</h3><div class="table-wrap"><table class="audit"><thead><tr><th>Zaman</th><th>Kim</th><th>İşlem</th><th>Ayrıntı</th></tr></thead><tbody>' +
        state.audit.slice(0, 300).map((e) => '<tr><td>' + esc(new Date(e.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })) + '</td><td>' + esc(e.actor) + '</td><td>' + esc(e.action) + '</td><td>' + esc(e.detail) + '</td></tr>').join('') +
        '</tbody></table></div>' + (state.audit.length ? '' : '<p class="text-xs text-muted">Kayıt yok.</p>') + '</div>';
    }
    return '<div class="card mb-3 hero"><h2>Yönetim</h2><p class="text-xs mt-2">Toplam ' + state.doctors.length + ' doktor, ' + state.patients.length + ' hasta. Yönetici hastaların tıbbi kayıtlarını görmez.</p>' +
      '<div class="flex-center mt-3">' + tabs.map(([k, l]) => '<button class="btn ' + (state.adminTab === k ? 'btn-accent' : 'btn-top') + '" data-action="admin-tab" data-id="' + k + '">' + l + '</button>').join('') + '</div></div>' + body;
  }

  function renderSetPin() {
    return '<div class="login-wrap" style="max-width:420px"><div class="card"><h2 class="card-title">Kendi PIN\'inizi belirleyin</h2>' +
      '<p class="text-sm text-muted mb-3">Size verilen geçici PIN yalnız ilk giriş içindir. Yalnız sizin bileceğiniz 4–6 haneli yeni bir PIN seçin.</p>' +
      '<form id="form-set-pin"><label class="form-label" for="sp-pin">Yeni PIN</label><input id="sp-pin" name="pin" type="password" inputmode="numeric" autocomplete="new-password" class="form-control mb-2" required>' +
      '<label class="form-label" for="sp-pin2">Yeni PIN (tekrar)</label><input id="sp-pin2" name="pin2" type="password" inputmode="numeric" autocomplete="new-password" class="form-control mb-3" required>' +
      '<button class="btn btn-accent w-full">Kaydet ve devam et</button></form></div></div>';
  }
  function newDoctorForm() {
    return '<form id="form-new-doctor" class="mt-2"><label class="form-label" for="nd-name">Ad soyad</label><input id="nd-name" name="name" class="form-control mb-2" maxlength="60" required placeholder="Dr. ...">' +
      '<div class="form-row"><div><label class="form-label" for="nd-pin">PIN (4–6 rakam)</label><input id="nd-pin" name="pin" type="password" inputmode="numeric" autocomplete="new-password" class="form-control" required></div>' +
      '<div><label class="form-label" for="nd-pin2">PIN tekrar</label><input id="nd-pin2" name="pin2" type="password" inputmode="numeric" autocomplete="new-password" class="form-control" required></div></div>' +
      '<button class="btn btn-outline w-full mt-2">Profili oluştur</button></form>';
  }

  function renderBackupBadge() {
    const el = $('backup-status');
    if (!state.patients.length) { el.textContent = 'Veriler bu tarayıcıda saklanır'; el.className = 'offline-badge admin-only'; return; }
    const days = state.lastBackupAt ? D.diffDays(state.lastBackupAt.slice(0, 10), today()) : null;
    const stale = days === null || days > 7;
    el.textContent = days === null ? 'Hiç yedek alınmadı' : 'Son yedek: ' + (days === 0 ? 'bugün' : days + ' gün önce');
    el.className = 'offline-badge admin-only' + (stale ? ' stale' : '');
  }

  function renderDoctor() {
    const t = today();
    const all = mine().map((p) => ({ p, st: P.patientStats(p, t) }));
    const kpi = {
      total: all.length,
      up: all.filter((x) => x.st.upcoming14.length).length,
      over: all.filter((x) => x.st.overdue.length).length,
      urg: all.filter((x) => x.st.unreadUrgent).length,
      inbox: all.reduce((n, x) => { const c = R.inboxCounts(x.p); return n + c.unreadMessages + c.pendingRequests; }, 0)
    };
    const q = state.search.toLocaleLowerCase('tr');
    const list = all.filter(({ p }) =>
      (!q || [p.name, p.accessCode, p.stageGrade].some((v) => String(v).toLocaleLowerCase('tr').includes(q))) &&
      (state.riskFilter === 'all' || p.riskGroup === state.riskFilter));
    const sel = selected();

    const card = (label, val, color) => '<div class="kpi-card"><div><div class="kpi-label">' + label + '</div><div class="kpi-val" style="color:' + color + '">' + val + '</div></div></div>';
    const empty = !all.length
      ? '<div class="card empty-state"><h2>Henüz hasta yok</h2><p class="text-sm text-muted mt-2">Yeni hasta ekleyin, bir yedek dosyası yükleyin veya uygulamayı denemek için örnek hastaları yükleyin.</p>' +
        '<div class="flex-center mt-3" style="justify-content:center"><button class="btn btn-primary" data-action="new-patient">+ Yeni hasta</button><button class="btn btn-outline" data-action="load-samples">Örnek hastaları yükle</button></div></div>'
      : '';
    if (empty) return empty;

    return '<div class="grid grid-4 mb-3 no-print">' +
      card('Toplam hasta', kpi.total, 'var(--primary-dark)') + card('14 gün içinde işlemi olan', kpi.up, 'var(--accent-dark)') +
      card('Geciken işlemi olan', kpi.over, 'var(--warn)') + card('Acil kayıt / yeni mesaj-istek', kpi.urg + ' / ' + kpi.inbox, 'var(--danger)') + '</div>' +
      '<div class="doctor-split"><div class="card no-print">' +
        '<div class="flex-between mb-2"><h2 class="card-title" style="margin:0">Hastalar (' + list.length + ')</h2><button class="btn btn-primary btn-xs" data-action="new-patient">+ Yeni hasta</button></div>' +
        '<label class="sr-only" for="f-search">Ara</label><input id="f-search" type="search" class="form-control mb-2" data-bind="search" value="' + esc(state.search) + '" placeholder="Ad, kod veya patoloji ara">' +
        '<label class="sr-only" for="f-risk">Risk grubu</label><select id="f-risk" class="form-control mb-3" data-bind="riskFilter">' +
          '<option value="all">Tüm risk grupları</option>' + Object.entries(P.RISK_GROUPS).map(([k, v]) => '<option value="' + k + '"' + (state.riskFilter === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>' +
        (list.map(({ p, st }) => '<button type="button" class="p-list-item' + (sel && sel.id === p.id ? ' selected' : '') + '" data-action="select" data-id="' + esc(p.id) + '">' +
          '<div class="flex-between"><div class="flex-center"><div class="avatar">' + esc(p.name.slice(0, 3).toLocaleUpperCase('tr')) + '</div><div style="text-align:left">' +
          '<div class="flex-center" style="gap:5px"><strong>' + esc(p.name) + '</strong><span class="badge badge-mono">' + esc(p.accessCode) + '</span>' + (p.isSample ? '<span class="badge badge-weak">ÖRNEK</span>' : '') + '</div>' +
          '<div class="text-xs text-muted">' + (p.age ? esc(p.age) + ' yaş • ' : '') + esc(p.stageGrade) + '</div></div></div>' +
          '<span class="badge ' + RISK_CLS[p.riskGroup] + '">' + P.RISK_GROUPS[p.riskGroup] + '</span></div>' +
          '<div class="text-xs text-muted mt-2" style="text-align:left">Sıradaki: <strong>' + (st.next ? fmt(st.next.date) + ' — ' + esc(st.next.title) : 'bekleyen işlem yok') + '</strong></div>' +
          (st.overdue.length ? '<div class="badge badge-high mt-2">' + st.overdue.length + ' geciken işlem</div> ' : '') +
          (st.unreadUrgent ? '<div class="badge badge-vhigh mt-2">' + st.unreadUrgent + ' acil kayıt</div> ' : '') +
          ((c) => (c.unreadMessages ? '<div class="badge badge-int mt-2">' + c.unreadMessages + ' yeni mesaj</div> ' : '') + (c.pendingRequests ? '<div class="badge badge-high mt-2">' + c.pendingRequests + ' erteleme isteği</div>' : ''))(R.inboxCounts(p)) +
          '</button>').join('') || '<p class="text-xs text-muted" style="text-align:center;padding:20px">Hasta bulunamadı.</p>') +
      '</div><div>' + (sel ? renderDetail(sel) : '<div class="card empty-state"><p class="text-muted">Soldan bir hasta seçin.</p></div>') + '</div></div>';
  }

  function renderDetail(p) {
    const st = P.patientStats(p, today());
    const pct = st.totalCount ? Math.round(st.doneCount / st.totalCount * 100) : 0;
    const [lvl, badge, title, text] = clinicalBanner(p, st);
    const sched = p.schedule.filter((e) =>
      state.schedFilter === 'cys' ? isControl(e.kind) : state.schedFilter === 'bcg' ? e.kind.startsWith('bcg') : state.schedFilter === 'pending' ? P.isPending(e) : true);
    let lastGroup = '';
    const timeline = sched.map((e) => {
      let hdr = '';
      if (e.group && e.group !== lastGroup) { lastGroup = e.group; hdr = '<div class="phase-header">' + esc(e.group) + '</div>'; }
      const over = P.isPending(e) && D.diffDays(today(), e.date) < 0;
      const res = RESULT[e.result];
      const pre = P.maintenancePrereq(p.schedule, e);
      const stCls = over ? 'badge-vhigh' : e.status === 'completed' ? 'badge-low' : e.status === 'delayed' ? 'badge-high' : e.status === 'cancelled' ? 'badge-weak' : 'badge-int';
      return hdr + '<div class="sched-item ' + (isControl(e.kind) ? 'is-cys' : 'is-bcg') + (over ? ' overdue' : e.status === 'completed' ? ' done' : e.status === 'cancelled' ? ' cancelled' : '') + '">' +
        '<div style="flex:1;min-width:220px"><strong class="sched-title">' + esc(e.title) + '</strong>' +
        '<div class="text-xs text-muted mt-2">' + fmt(e.date) + (res ? ' • <span class="badge ' + res[1] + '">' + res[0] + '</span>' : '') + '</div>' +
        (e.note ? '<div class="text-xs text-muted mt-2"><em>' + esc(e.note) + '</em></div>' : '') +
        (pre ? '<div class="prereq-bar prereq-' + pre.level + '">' + esc(pre.text) + '</div>' : '') + '</div>' +
        '<div class="flex-center"><span class="badge ' + stCls + '">' + (over ? 'Gecikti' : STATUS[e.status]) + '</span>' +
        (P.isPending(e) ? '<button class="btn btn-ok btn-xs no-print" data-action="complete" data-id="' + esc(e.id) + '">' + (isControl(e.kind) ? 'Sonuç gir' : '✓ Yapıldı') + '</button>' : '') +
        '<button class="btn btn-outline btn-xs no-print" data-action="edit-event" data-id="' + esc(e.id) + '">Düzenle</button></div></div>';
    }).join('');

    return '<div class="print-only print-head"><h2>BCG tedavi ve takip şeması</h2><p>' + esc(state.settings.clinicName) + ' • Çıktı: ' + fmt(today()) + '</p></div>' +
      '<div class="card mb-3"><div class="flex-between"><div class="flex-center"><div class="avatar avatar-lg">' + esc(p.name.slice(0, 3).toLocaleUpperCase('tr')) + '</div><div>' +
        '<div class="flex-center"><h2 class="patient-name">' + esc(p.name) + '</h2><span class="badge badge-mono">Kod: ' + esc(p.accessCode) + '</span><span class="badge ' + RISK_CLS[p.riskGroup] + '">' + P.RISK_GROUPS[p.riskGroup] + '</span>' + (p.isSample ? '<span class="badge badge-weak">ÖRNEK</span>' : '') + '</div>' +
        '<div class="text-xs text-muted mt-2">' + (p.age ? esc(p.age) + ' yaş • ' : '') + 'Patoloji: <strong>' + esc(p.stageGrade) + '</strong> • TURB: <strong>' + fmt(p.turbDate) + '</strong> • Başlangıç: <strong>' + fmt(p.startDate) + '</strong>' + (p.prevChemo ? ' • Önceki intravezikal kemoterapi' : '') + '</div></div></div>' +
        '<div class="flex-center no-print"><button class="btn btn-accent btn-sm" data-action="ics" data-id="' + esc(p.id) + '">Takvim dosyası (.ics)</button>' +
        '<button class="btn btn-outline btn-sm" data-action="open-patient-view" data-id="' + esc(p.id) + '">Hasta ekranını önizle</button>' +
        '<button class="btn btn-outline btn-sm" data-action="reset-pin" data-id="' + esc(p.id) + '">Yeni PIN ver</button>' +
        '<button class="btn btn-outline btn-sm" data-action="print">Yazdır</button>' +
        '<button class="btn btn-danger btn-sm" data-action="delete-patient" data-id="' + esc(p.id) + '">Sil</button></div></div>' +
        '<div class="mt-3"><div class="flex-between text-xs font-bold mb-2"><span>Protokol ilerlemesi</span><span>' + st.doneCount + ' / ' + st.totalCount + ' işlem (%' + pct + ')</span></div>' +
        '<div class="progress-wrap" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><div class="progress-fill" style="width:' + pct + '%"></div></div></div></div>' +
      '<div class="banner banner-' + lvl + '"><div style="flex:1"><div class="flex-between mb-2"><strong>' + esc(title) + '</strong><span class="badge badge-strong">' + esc(badge) + '</span></div><div class="text-xs">' + esc(text) + '</div></div></div>' +
      renderInbox(p) +
      '<div class="card mb-3"><div class="flex-between mb-2"><h3 class="card-title" style="margin:0;color:var(--danger)">Yan etki kayıtları (' + p.symptoms.length + ')</h3><button class="btn btn-outline btn-xs no-print" data-action="add-symptom">+ Yan etki kaydet</button></div>' +
        (p.symptoms.map((s) => '<div class="banner banner-' + (s.isUrgent ? 'danger' : 'info') + '" style="margin-bottom:8px"><div style="flex:1"><div class="flex-between"><strong class="text-xs">' + (s.isUrgent ? 'KIRMIZI BAYRAK' : 'Hafif') + ' — ' + fmt(s.date) + ' • ' + esc(s.source) + '</strong>' +
          (s.seenByDoctor ? '<span class="badge badge-low">Görüldü</span>' : '<button class="btn btn-primary btn-xs no-print" data-action="seen" data-id="' + esc(s.id) + '">Görüldü işaretle</button>') + '</div>' +
          '<div class="text-xs font-bold mt-2">' + esc(s.items.join(', ')) + '</div>' + (s.note ? '<div class="text-xs mt-2">' + esc(s.note) + '</div>' : '') + '</div></div>').join('') || '<p class="text-xs text-muted">Kayıt yok.</p>') + '</div>' +
      '<div class="card mb-3"><div class="flex-between mb-2"><h3 class="card-title" style="margin:0">Tedavi ve takip şeması</h3><button class="btn btn-primary btn-sm no-print" data-action="add-event">+ Ek işlem</button></div>' +
        '<div class="pills no-print">' + [['all', 'Tümü (' + p.schedule.length + ')'], ['cys', 'Kontroller'], ['bcg', 'BCG dozları'], ['pending', 'Bekleyenler']].map(([k, l]) => '<button class="pill' + (state.schedFilter === k ? ' active' : '') + '" data-action="sched-filter" data-id="' + k + '">' + l + '</button>').join('') + '</div>' +
        (timeline || '<p class="text-xs text-muted">Bu filtrede işlem yok.</p>') + '</div>' +
      '<div class="card"><h3 class="card-title">Klinik notlar</h3><form class="flex-center mb-3 no-print" data-form="note"><label class="sr-only" for="note-in">Not</label><input id="note-in" name="text" class="form-control" style="flex:1" placeholder="Yeni klinik not" required><button class="btn btn-primary btn-sm">Not ekle</button></form>' +
        p.notes.map((n) => '<div class="note-item"><div class="text-xs font-bold text-muted">' + fmt(n.date) + '</div><div class="text-sm mt-2">' + esc(n.text) + '</div></div>').join('') + '</div>';
  }

  /** Doktor tarafı: hastanın erteleme istekleri ve mesajları. */
  function renderInbox(p) {
    const pending = (p.requests || []).filter((r) => r.status === 'pending');
    const past = (p.requests || []).filter((r) => r.status !== 'pending').slice(0, 3);
    const evTitle = (id) => { const e = p.schedule.find((x) => x.id === id); return e ? e.title + ' (' + fmt(e.date) + ')' : 'Silinmiş işlem'; };
    const c = R.inboxCounts(p);
    return '<div class="card mb-3 no-print"><h3 class="card-title">Hastadan gelenler' + (c.unreadMessages + c.pendingRequests ? ' <span class="badge badge-vhigh">' + (c.unreadMessages + c.pendingRequests) + ' yeni</span>' : '') + '</h3>' +
      (pending.map((r) => '<div class="banner banner-warn"><div style="flex:1"><strong>Erteleme isteği</strong><div class="text-xs mt-2">' + esc(evTitle(r.eventId)) + ' → <strong>' + fmt(r.proposedDate) + '</strong>' + (r.reason ? '<br>Gerekçe: ' + esc(r.reason) : '') + '</div>' +
        '<div class="flex-center mt-2"><button class="btn btn-ok btn-xs" data-action="req-approve" data-id="' + esc(r.id) + '">Onayla</button><button class="btn btn-outline btn-xs" data-action="req-reject" data-id="' + esc(r.id) + '">Reddet</button></div></div></div>').join('')) +
      (past.length ? '<div class="text-xs text-muted mb-2">' + past.map((r) => (r.status === 'approved' ? 'Onaylandı: ' : 'Reddedildi: ') + esc(evTitle(r.eventId)) + (r.answer ? ' — ' + esc(r.answer) : '')).join('<br>') + '</div>' : '') +
      renderThread(p, 'doctor') + '</div>';
  }
  function renderThread(p, viewer) {
    const msgs = (p.messages || []).slice(-30);
    return '<div class="msg-list">' + (msgs.map((m) => '<div class="msg ' + (m.from === viewer ? 'mine' : 'theirs') + '"><div>' + esc(m.text) + '</div><div class="msg-meta">' +
        (m.from === 'doctor' ? 'Doktor' : 'Hasta') + ' • ' + esc(new Date(m.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })) + (m.from !== viewer && !m.read ? ' • yeni' : '') + '</div></div>').join('') || '<p class="text-xs text-muted">Henüz mesaj yok.</p>') + '</div>' +
      '<form class="flex-center mt-2" data-form="message"><label class="sr-only" for="msg-in">Mesaj</label><input id="msg-in" name="text" class="form-control" style="flex:1" maxlength="2000" placeholder="' + (viewer === 'doctor' ? 'Hastaya yanıt yazın' : 'Doktorunuza mesaj yazın') + '" required><button class="btn btn-primary btn-sm">Gönder</button></form>';
  }

  function renderFields(fields, values, figKey) {
    return fields.filter((f) => !(f.hideIf && f.hideIf(values))).map((f) =>
      '<div class="form-group"><label class="form-label" for="w-' + f.key + '">' + esc(f.label) + '</label><select id="w-' + f.key + '" class="form-control" data-wizard="' + figKey + '" data-key="' + f.key + '">' +
      f.options.map(([v, l]) => '<option value="' + v + '"' + (values[f.key] === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></div>').join('');
  }

  function renderEau() {
    const is71 = state.eauTab === 'fig71';
    const recs = is71 ? E.fig71(state.fig71) : E.fig72(state.fig72);
    return '<div class="card mb-3 hero"><h2>EAU NMIBC karar destek sihirbazı</h2>' +
      '<p class="text-xs mt-2">Şekil 7.1 (primer tedavi) ve Şekil 7.2 (BCG sonrası nüks) akışlarına göre öneriler. Kılavuzun güncel metniyle karşılaştırılmadan kullanılmamalıdır.</p>' +
      '<div class="flex-center mt-3"><button class="btn ' + (is71 ? 'btn-accent' : 'btn-top') + '" data-action="eau-tab" data-id="fig71">Şekil 7.1 — Primer tedavi</button><button class="btn ' + (!is71 ? 'btn-accent' : 'btn-top') + '" data-action="eau-tab" data-id="fig72">Şekil 7.2 — BCG sonrası nüks</button></div></div>' +
      '<div class="grid grid-2"><div class="card"><h3 class="card-title">Parametreler</h3>' + (is71 ? renderFields(E.FIG71_FIELDS, state.fig71, 'fig71') : renderFields(E.FIG72_FIELDS, state.fig72, 'fig72')) + '</div>' +
      '<div class="card"><h3 class="card-title">Öneriler</h3>' + recs.map((r) => '<div class="banner banner-' + r.level + '"><div style="flex:1"><div class="flex-between mb-2"><strong>' + esc(r.step) + '</strong><span class="badge ' + (r.strength.includes('Güçlü') ? 'badge-strong' : 'badge-weak') + '">' + esc(r.strength) + '</span></div><div class="text-xs">' + esc(r.text) + '</div></div></div>').join('') +
      (mine().length ? '<div class="flex-center mt-3 no-print"><label class="sr-only" for="eau-target">Hasta</label><select id="eau-target" class="form-control" style="flex:1" data-bind="eauTarget">' + mine().map((p) => '<option value="' + esc(p.id) + '"' + ((state.eauTarget || state.selectedId) === p.id ? ' selected' : '') + '>' + esc(p.name + ' (' + p.accessCode + ')') + '</option>').join('') + '</select><button class="btn btn-primary btn-sm" data-action="eau-save">Hastanın notuna kaydet</button></div>' : '') +
      '</div></div>';
  }

  /** Basit biçim: "# başlık", "- madde", diğer satırlar paragraf. Her şey kaçırılır. */
  function renderGuideText(text) {
    let html = '', inList = false;
    text.split(/\r?\n/).forEach((line) => {
      const t = line.trim();
      const isItem = /^[-•*]\s+/.test(t);
      if (inList && !isItem) { html += '</ul>'; inList = false; }
      if (!t) return;
      if (/^#\s*/.test(t)) html += '<h4>' + esc(t.replace(/^#+\s*/, '')) + '</h4>';
      else if (isItem) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + esc(t.replace(/^[-•*]\s+/, '')) + '</li>'; }
      else html += '<p>' + esc(t) + '</p>';
    });
    return html + (inList ? '</ul>' : '');
  }

  function renderPreview() {
    const p = selected();
    if (!p) return '<div class="card empty-state"><p class="text-muted">Önce doktor panelinden bir hasta seçin.</p></div>';
    return renderPatientApp(p, true);
  }

  /** Hasta uygulaması. preview=true ise doktorun gördüğü salt okunur önizlemedir. */
  function renderPatientApp(p, preview) {
    const st = P.patientStats(p, today());
    const next = st.next;
    const diff = next ? D.diffDays(today(), next.date) : null;
    const count = !next ? 'Bekleyen işlem yok' : diff < 0 ? Math.abs(diff) + ' gün gecikti' : diff === 0 ? 'Bugün' : diff + ' gün kaldı';
    const phone = state.settings.clinicPhone;
    const call = phone ? '<a class="btn btn-danger w-full mt-2" href="tel:' + esc(phone.replace(/[^\d+]/g, '')) + '">Kliniği ara: ' + esc(phone) + '</a>' : '<p class="text-xs mt-2">Klinik telefonunu öğrenmek için doktorunuza sorun.</p>';
    const c = R.inboxCounts(p);
    const tabs = [['home', 'Özet'], ['timeline', 'Takvimim'], ['report', 'Belirti bildir'], ['messages', 'Mesajlar' + (!preview && c.unreadForPatient ? ' (' + c.unreadForPatient + ')' : '')], ['guide', 'Rehber']];
    const off = preview ? ' disabled title="Önizlemede kapalı"' : '';
    let body = '';
    if (state.patientTab === 'home') {
      const urgentNow = (p.symptoms || []).some((s) => s.isUrgent && !s.seenByDoctor);
      body = (urgentNow ? '<div class="banner banner-danger"><div class="text-sm"><strong>Acil belirti bildirdiniz.</strong> Doktorunuzun görmesini beklemeyin; yakınmanız sürüyorsa hemen arayın veya acil servise gidin.' + call + '</div></div>' : '') +
        '<div class="next-box' + (diff !== null && diff < 0 ? ' late' : '') + '"><div class="text-xs">SIRADAKİ İŞLEMİNİZ</div><div class="next-count">' + count + '</div>' +
        (next ? '<div class="next-detail"><strong>' + esc(next.title) + '</strong><div class="text-xs">' + fmt(next.date) + '</div></div>' : '') + '</div>' +
        '<button class="btn btn-accent w-full mb-3" data-action="ics" data-id="' + esc(p.id) + '">Telefon takvimine ekle (.ics)</button>' +
        (c.unreadForPatient && !preview ? '<button class="btn btn-outline w-full mb-3" data-action="patient-tab" data-id="messages">Doktorunuzdan ' + c.unreadForPatient + ' yeni mesaj</button>' : '') +
        '<div class="card"><div class="text-xs font-bold text-muted mb-2">TEDAVİ İLERLEMENİZ</div><div class="progress-wrap mb-2"><div class="progress-fill" style="width:' + (st.totalCount ? Math.round(st.doneCount / st.totalCount * 100) : 0) + '%"></div></div><div class="text-xs text-muted">' + st.doneCount + ' / ' + st.totalCount + ' işlem tamamlandı</div></div>';
    } else if (state.patientTab === 'timeline') {
      const reqFor = (id) => (p.requests || []).find((r) => r.eventId === id && r.status === 'pending');
      body = (p.requests || []).filter((r) => r.status !== 'pending').slice(0, 3).map((r) => '<div class="banner banner-' + (r.status === 'approved' ? 'ok' : 'warn') + ' text-xs"><div>Erteleme isteğiniz ' + (r.status === 'approved' ? 'onaylandı' : 'kabul edilmedi') + (r.answer ? ': ' + esc(r.answer) : '.') + '</div></div>').join('') +
        p.schedule.filter((e) => e.status !== 'cancelled').map((e) => {
          const done = e.status === 'completed', isNext = next && next.id === e.id, rq = reqFor(e.id);
          return '<div class="pt-item' + (done ? ' done' : isNext ? ' next' : '') + '"><div class="flex-between"><strong>' + (done ? '✓ ' : isNext ? '▶ ' : '') + esc(e.title) + '</strong><span class="text-xs">' + fmt(e.date) + '</span></div>' +
            (rq ? '<div class="text-xs mt-2"><span class="badge badge-high">Erteleme isteği bekliyor: ' + fmt(rq.proposedDate) + '</span></div>'
              : P.isPending(e) ? '<div class="mt-2"><button class="btn btn-outline btn-xs" data-action="ask-postpone" data-id="' + esc(e.id) + '"' + off + '>Ertelenmesini iste</button></div>' : '') + '</div>';
        }).join('');
    } else if (state.patientTab === 'guide' && state.settings.guideText) {
      body = '<div class="card guide-custom">' + renderGuideText(state.settings.guideText) + '</div>';
    } else if (state.patientTab === 'guide') {
      body = '<div class="banner banner-warn text-xs">Bu bilgiler genel rehberdir. Doktorunuzun ve hemşirenizin size verdiği talimat her zaman önceliklidir.</div>' +
        '<div class="card mb-2"><strong>1. Uygulama öncesi</strong><ul><li>Uygulamadan birkaç saat önce sıvı alımını azaltın (süreyi kliniğinize sorun).</li><li>İdrar söktürücü kullanıyorsanız o sabah doktorunuza danışın.</li><li>İdrar yolu enfeksiyonu belirtiniz veya idrarda kan varsa uygulama öncesinde söyleyin.</li></ul></div>' +
        '<div class="card mb-2"><strong>2. Uygulamadan sonra</strong><ul><li>İlacı mesanenizde size söylenen süre (genellikle 2 saat) tutmaya çalışın.</li><li>Ardından gün boyu bol su için.</li></ul></div>' +
        '<div class="card"><strong>3. Hijyen (ilk 6 saat)</strong><ul><li>Oturarak idrar yapın, sıçratmayın.</li><li>Tuvaleti kliniğinizin önerdiği şekilde dezenfekte edin (ör. çamaşır suyu ekleyip bekledikten sonra sifonu çekin).</li><li>Ellerinizi ve genital bölgeyi sabunla yıkayın.</li><li>Cinsel ilişkide prezervatif kullanın (süreyi kliniğinize sorun).</li></ul></div>';
    } else if (state.patientTab === 'messages') {
      body = '<div class="banner banner-info text-xs"><div>Mesajlar acil durumlar için değildir. Acil bir yakınmanız varsa kliniği arayın veya acil servise gidin.</div></div>' +
        (preview ? renderThread(p, 'patient').replace(/<form[\s\S]*<\/form>/, '') : renderThread(p, 'patient'));
    } else {
      body = '<div class="banner banner-danger"><div><strong>Bu belirtilerden biri varsa beklemeyin: hemen kliniğinizi arayın veya en yakın acil servise başvurun.</strong><ul>' + URGENT.map((u) => '<li>' + esc(u) + '</li>').join('') + '</ul>' + call + '</div></div>' +
        '<form id="form-patient-symptom" class="card"><strong>Doktorunuza belirti bildirin</strong><p class="text-xs text-muted mt-2 mb-2">Bildiriminiz doktorunuzun ekranına düşer. Doktorunuz uygulamayı açtığında görür; anında görmeyebilir.</p>' +
        '<div class="text-xs font-bold text-muted mb-2">HAFİF</div>' + MILD.map((u) => '<label class="sym-label"><input type="checkbox" name="psym" value="' + esc(u) + '"' + off + '> ' + esc(u) + '</label>').join('') +
        '<div class="text-xs font-bold mt-3 mb-2" style="color:var(--danger)">ACİL</div>' + URGENT.map((u) => '<label class="sym-label urgent"><input type="checkbox" name="psym" value="' + esc(u) + '"' + off + '> ' + esc(u) + '</label>').join('') +
        '<label class="form-label mt-2" for="ps-note">Açıklama</label><textarea id="ps-note" name="note" rows="2" class="form-control mb-2"' + off + '></textarea>' +
        '<button class="btn btn-primary w-full"' + off + '>Bildir</button></form>';
    }
    return '<div class="phone-stage">' + (preview ? '<div class="banner banner-info no-print" style="max-width:540px"><div>Hastanın gördüğü ekranın önizlemesi. Düğmeler burada kapalıdır.</div></div>' : '') +
      '<div class="phone-frame' + (preview ? '' : ' fullscreen') + '"><div class="phone-header"><div class="text-xs">' + esc(state.settings.clinicName || 'BCG takip') + '</div><div class="phone-hello">Merhaba, ' + esc(p.name) + '</div><div class="text-xs">Kod: ' + esc(p.accessCode) + '</div></div>' +
      '<div class="phone-body">' + body + '</div><div class="phone-nav phone-nav-5 no-print" role="tablist">' + tabs.map(([k, l]) => '<button role="tab" class="phone-nav-btn' + (state.patientTab === k ? ' active' : '') + '" data-action="patient-tab" data-id="' + k + '">' + esc(l) + '</button>').join('') + '</div></div>' +
      '<button class="btn btn-outline no-print" data-action="print">Bu sayfayı yazdır</button></div>';
  }

  // ---------- İşlemler ----------
  function newPatientModal() {
    const f = $('form-new-patient'); f.reset();
    $('np-warnings').innerHTML = '';
    f.turbDate.value = today();
    $('risk-helper').open = false; renderRiskHelper();
    syncStartDate();
    openModal('modal-new-patient');
  }
  /** Re-TURB gerekiyorsa BCG başlangıcını re-TURB + 14 güne, değilse TURB + 14 güne öner. */
  function syncStartDate() {
    const f = $('form-new-patient');
    if (!D.isValidISO(f.turbDate.value)) return;
    const low = f.riskGroup.value === 'low';
    const base = f.needsReTurb.checked ? D.addDays(f.turbDate.value, (Number(f.reTurbWeeks.value) || 4) * 7) : f.turbDate.value;
    f.startDate.value = low ? f.turbDate.value : D.addDays(base, P.BCG.minDaysAfterResection);
    $('np-start-label').textContent = low ? 'Takip başlangıç tarihi (genellikle TURB tarihi) *' : 'BCG indüksiyon başlangıç tarihi *';
  }
  function readRiskHelper() {
    return { stage: $('rh-stage').value, grade: $('rh-grade').value, cis: $('rh-cis').checked, ageOver70: $('rh-age').checked,
      multiple: $('rh-multi').checked, large: $('rh-large').checked, aggressive: $('rh-aggr').checked, recurrent: $('rh-rec').checked };
  }
  function renderRiskHelper() {
    const r = P.suggestRisk(readRiskHelper());
    $('rh-out').innerHTML = '<div class="banner banner-info" style="margin:0"><div style="flex:1"><div class="flex-between"><strong>Öneri: ' + P.RISK_GROUPS[r.group] + '</strong>' +
      '<button type="button" class="btn btn-outline btn-xs" data-action="use-risk" data-id="' + r.group + '">Bu öneriyi seç</button></div>' +
      '<div class="text-xs mt-2">' + r.reasons.map(esc).join(' • ') + '</div>' +
      (r.caveats.length ? '<div class="text-xs mt-2"><strong>Dikkat:</strong> ' + r.caveats.map(esc).join(' ') + '</div>' : '') +
      '<div class="text-xs mt-2 text-muted">Tablo EAU risk sınıflamasından uyarlanmıştır; güncel kılavuz ve EAU risk hesaplayıcısı ile doğrulayın.</div></div></div>';
    return r;
  }
  function createPatient(f) {
    const name = f.name.value.trim();
    // Kod yalnız ASCII harf/rakam içerir (telefonda kolay yazılsın): Ş→S, İ→I …
    const ascii = (v) => v.replace(/[çÇ]/g, 'C').replace(/[ğĞ]/g, 'G').replace(/[ıİ]/g, 'I').replace(/[öÖ]/g, 'O').replace(/[şŞ]/g, 'S').replace(/[üÜ]/g, 'U').toUpperCase();
    const code = ascii(f.accessCode.value.trim() || (ascii(name).replace(/[^A-Z]/g, '').slice(0, 2) || 'PT') + '-' + Math.floor(1000 + Math.random() * 9000)).replace(/[^A-Z0-9-]/g, '');
    if (state.patients.some((p) => p.accessCode === code)) { toast('Bu kod başka bir hastada kullanılıyor.', 'err'); return; }
    if (!f.riskGroup.value) { toast('Risk grubunu seçin.', 'warn'); f.riskGroup.focus(); return; }
    if (!f.name.value.trim() || !D.isValidISO(f.turbDate.value) || !D.isValidISO(f.startDate.value)) { toast('Zorunlu alanları doldurun.', 'warn'); return; }
    const input = { turbDate: f.turbDate.value, startDate: f.startDate.value, riskGroup: f.riskGroup.value, stageGrade: f.stageGrade.value, needsReTurb: f.needsReTurb.checked, reTurbWeeks: f.reTurbWeeks.value };
    let gen;
    try { gen = P.generateSchedule(input); } catch (e) { toast(e.message, 'err'); return; }
    if (gen.warnings.length && f.dataset.ack !== '1') {
      $('np-warnings').innerHTML = '<div class="banner banner-warn"><div>' + gen.warnings.map(esc).join('<br>') + '<br><strong>Yine de kaydetmek için tekrar "Kaydet"e basın.</strong></div></div>';
      f.dataset.ack = '1'; return;
    }
    f.dataset.ack = '';
    const pin = R.randomPin();
    const p = {
      id: uid('pat'), doctorId: state.session.id, messages: [], requests: [], name, age: Number(f.age.value) || null, accessCode: code, stageGrade: input.stageGrade, riskGroup: input.riskGroup,
      turbDate: input.turbDate, startDate: input.startDate, needsReTurb: input.needsReTurb, prevChemo: f.prevChemo.checked, isSample: false,
      schedule: gen.events,
      notes: [{ id: uid('n'), date: today(), text: (f.querySelector('#risk-helper').open ? 'Sistem önerisi: ' + P.RISK_GROUPS[P.suggestRisk(readRiskHelper()).group] + '; doktor seçimi: ' + P.RISK_GROUPS[input.riskGroup] + '. ' : '') + P.RISK_GROUPS[input.riskGroup] + ' şeması oluşturuldu (takip profili: ' + P.FOLLOWUP[gen.profile].label + ').' + (gen.warnings.length ? ' Uyarılar: ' + gen.warnings.join(' ') : '') }],
      symptoms: []
    };
    R.makePinHash(pin).then((h) => {
      p.pinHash = h; p.mustChangePin = true;
      log('Hasta eklendi', p.accessCode);
      state.patients.unshift(p); state.selectedId = p.id; state.tab = 'doctor';
      persist(); closeModal('modal-new-patient'); render();
      showCredentials(p, pin);
    });
  }
  function showDoctorCredentials(d, pin) {
    $('info-title').textContent = 'Doktor giriş bilgileri';
    $('info-body').innerHTML = '<p class="text-sm mb-3 no-print">Bu bilgileri doktora iletin. Geçici PIN bir daha gösterilmez; doktor ilk girişte kendi PIN\'ini belirleyecek.</p>' +
      '<div class="login-card"><div class="lc-head">' + esc(state.settings.clinicName || 'BCG Takip') + ' — Doktor giriş bilgileri</div><div class="cred" style="grid-template-columns:2fr 1fr"><div><span class="text-xs text-muted">Doktor</span><strong>' + esc(d.name) + '</strong></div><div><span class="text-xs text-muted">Geçici PIN</span><strong>' + esc(pin) + '</strong></div></div></div>';
    openModal('modal-info');
  }
  /** Hasta kodunu ve PIN'i bir kez gösterir; PIN düz metin olarak saklanmaz. */
  function showCredentials(p, pin) {
    $('info-title').textContent = 'Hasta giriş kartı';
    $('info-body').innerHTML = '<p class="text-sm mb-3 no-print">Kartı yazdırıp hastaya verin. Geçici PIN bir daha gösterilmez; hasta ilk girişte kendi PIN\'ini belirleyecek. Unutulursa "Yeni PIN ver" ile yeni geçici PIN oluşturun.</p>' +
      '<div class="login-card"><div class="lc-head">' + esc(state.settings.clinicName || 'BCG Takip') + ' — Hasta giriş kartı</div>' +
      '<div class="cred"><div><span class="text-xs text-muted">Hasta</span><strong>' + esc(p.name) + '</strong></div><div><span class="text-xs text-muted">Hasta kodu</span><strong>' + esc(p.accessCode) + '</strong></div><div><span class="text-xs text-muted">Geçici PIN</span><strong>' + esc(pin) + '</strong></div></div>' +
      '<ol class="text-xs mt-2"><li>Uygulamayı açın ve <strong>Hasta girişi</strong>ni seçin.</li><li>Hasta kodunu ve geçici PIN\'i yazın.</li><li>Size sorulduğunda yalnız sizin bileceğiniz 4–6 haneli yeni bir PIN belirleyin.</li></ol>' +
      (state.settings.clinicPhone ? '<p class="text-xs mt-2"><strong>Acil durumda:</strong> ' + esc(state.settings.clinicPhone) + '</p>' : '') +
      '<p class="text-xs text-muted mt-2">Bu kartı kimseyle paylaşmayın.</p></div>';
    openModal('modal-info');
  }
  function editEventModal(id, completing) {
    const e = selected().schedule.find((x) => x.id === id); if (!e) return;
    $('ee-id').value = e.id; $('ee-title').textContent = e.title; $('ee-date').value = e.date; $('ee-shift').checked = false;
    $('ee-status').value = completing ? 'completed' : e.status; $('ee-result').value = e.result || ''; $('ee-note').value = e.note || '';
    $('ee-result-hint').textContent = isControl(e.kind) ? 'Kontrol işlemlerinde tamamlarken sonuç girilmesi zorunludur.' : '';
    openModal('modal-edit-event');
  }
  function saveEvent() {
    const p = selected(); const e = p.schedule.find((x) => x.id === $('ee-id').value); if (!e) return;
    const status = $('ee-status').value, result = $('ee-result').value, newDate = $('ee-date').value;
    if (!D.isValidISO(newDate)) { toast('Geçerli bir tarih girin.', 'err'); return; }
    if (status === 'completed' && isControl(e.kind) && (!result || result === 'done')) { toast('Kontrol sonucunu seçin (temiz, şüpheli, pozitif…).', 'warn'); return; }
    const diff = D.diffDays(e.date, newDate), oldDate = e.date;
    Object.assign(e, { date: newDate, status, result: status === 'completed' && !result ? 'done' : result, note: $('ee-note').value.trim() });
    let shifted = 0;
    if ($('ee-shift').checked && diff) {
      p.schedule.forEach((o) => { if (o !== e && P.isPending(o) && o.date >= oldDate) { o.date = D.addDays(o.date, diff); shifted++; } });
    }
    P.sortSchedule(p.schedule); persist(); closeModal('modal-edit-event'); render();
    toast(shifted ? 'Kaydedildi; ' + shifted + ' bekleyen işlem ' + diff + ' gün kaydırıldı.' : 'Kaydedildi.');
    if (P.ABNORMAL.includes(e.result)) toast('Anormal sonuç: bağlı idame dozlarını erteleyin ve nüks algoritmasını değerlendirin.', 'err');
  }

  /** Yedek parolası penceresi. mode: 'export' (yeni parola, iki kez) veya 'import' (yedeği açma). */
  function askBackupPassword(mode) {
    const f = $('form-backup-pass'); f.reset(); f.mode.value = mode;
    $('bp-pass2-wrap').hidden = mode !== 'export';
    $('bp-info').textContent = mode === 'export'
      ? 'Yedek bu parolayla şifrelenir. Parolayı unutursanız yedek hiçbir şekilde açılamaz. Parolayı yedek dosyasıyla aynı yerde saklamayın, e-postayla veya mesajla göndermeyin.'
      : 'Bu yedek şifreli. Yedeği alırken belirlenen parolayı girin.';
    openModal('modal-backup-pass');
  }
  function backupNow() {
    if (!isAdmin()) return;
    askBackupPassword('export');
  }
  /** Şifreli yedeği üretip indirir (G-08). */
  async function exportEncrypted(password) {
    if (!isAdmin()) return;
    let text;
    try { text = await S.encryptBackup(S.makeBackup(state.patients, state.doctors, state.admins, state.audit), password); }
    catch (e) { return toast(e.message, 'err'); }
    closeModal('modal-backup-pass'); $('form-backup-pass').reset();
    log('Yedek indirildi', 'şifreli');
    download('UroBCG_Yedek_' + today() + '.json', text, 'application/json');
    state.lastBackupAt = new Date().toISOString(); state.dirtySinceBackup = false;
    S.save(localStorage, state); renderBackupBadge(); toast('Şifreli yedek indirildi. Parolayı dosyadan ayrı, güvenli bir yerde saklayın.');
  }
  function importBackup(file) {
    if (file.size > S.LIMITS.bytes) return toast('Yedek dosyası çok büyük (en fazla 20 MB).', 'err');
    const r = new FileReader();
    r.onload = () => {
      const text = String(r.result);
      if (S.isEncryptedBackup(text)) { state.pendingBackup = text; askBackupPassword('import'); }
      else restoreFromText(text, true);
    };
    r.readAsText(file);
  }
  /** Yedeği doğrular, ne değişeceğini açıkça sorar, sonra uygular (G-07, G-09). */
  function restoreFromText(text, unencrypted) {
    let data;
    try { data = S.parseBackupFull(text); } catch (e) { toast('Yedek okunamadı: ' + e.message, 'err'); return; }
    const legacy = !data.doctors.length;
    const target = state.doctors.find((d) => d.active);
    if (legacy && !target) return toast('Bu eski bir yedek. Önce bir doktor ekleyin; hastalar ona atanacak.', 'warn');
    const plan = S.planAdmins(state.admins, data.admins);
    const adminNote = plan.takenFromBackup
      ? ' Yönetici hesapları yedekten alınacak: ' + plan.admins.map((a) => a.name).join(', ') + '. Bu adları tanımıyorsanız yüklemeyin.'
      : (data.admins.length ? ' Bu tarayıcıdaki yönetici hesapları korunacak; yedekteki yönetici hesapları alınmayacak.' : '');
    confirmBox('Yedeği geri yükle', (data.exportedAt ? 'Yedek tarihi: ' + data.exportedAt.slice(0, 10) + '. ' : '') +
      data.patients.length + ' hasta' + (legacy ? '' : ' ve ' + data.doctors.length + ' doktor') + ' yüklenecek ve bu tarayıcıdaki hasta ve doktor verisinin yerini alacak.' +
      (legacy ? ' Bu eski bir yedek; hastalar ' + target.name + ' adlı doktora atanacak.' : '') + adminNote +
      ' İşlem kaydı silinmez, yedektekiyle birleştirilir.' + (unencrypted ? ' Bu yedek şifresiz; yükledikten sonra dosyayı silip yeni, şifreli bir yedek alın.' : '') + ' Devam edilsin mi?', 'Geri yükle', () => {
      if (legacy) { data.patients.forEach((p) => { p.doctorId = target.id; }); data.doctors = state.doctors; }
      const before = { patients: state.patients, doctors: state.doctors, admins: state.admins, audit: state.audit, readOnly: state.readOnly };
      state.readOnly = false;
      state.patients = data.patients; state.doctors = data.doctors; state.admins = plan.admins;
      state.audit = S.mergeAudit(state.audit, data.audit);
      log('Yedek geri yüklendi', data.patients.length + ' hasta' + (data.exportedAt ? ', yedek tarihi ' + data.exportedAt.slice(0, 10) : '') + (plan.takenFromBackup ? ', yöneticiler yedekten' : ''));
      try { S.save(localStorage, state); state.dirtySinceBackup = true; state.loadError = ''; }
      catch (e) {
        Object.assign(state, before); // kaydedilemediyse bellekteki veriyi de eski haline getir
        return toast('Yedek kaydedilemedi (' + e.message + '). Mevcut veri değişmedi.', 'err');
      }
      if (!state.session || !state.admins.some((a) => a.id === state.session.id)) setSession(null);
      render(); toast('Yedek geri yüklendi.' + (state.session ? '' : ' Yeniden giriş yapın.'), 'info');
    });
  }


  function markDoctorRead() {
    const p = selected(); if (!p || !isDoctor()) return;
    if (R.inboxCounts(p).unreadMessages) { R.markRead(p, 'doctor'); persist(); }
  }
  function answerReq(id, approve) {
    const p = selected(); if (!p) return;
    const ask = approve ? 'Onay notu (isteğe bağlı)' : 'Ret gerekçesi (hasta görür)';
    $('ans-label').textContent = ask; const f = $('form-answer'); f.reset(); f.reqId.value = id; f.approve.value = approve ? '1' : '0';
    $('ans-title').textContent = approve ? 'Erteleme isteğini onayla' : 'Erteleme isteğini reddet';
    openModal('modal-answer');
  }

  const actions = {
    'new-patient': newPatientModal,
    'load-samples': async () => {
      const list = await samplePatients(state.session.id);
      state.patients = list.concat(state.patients.filter((p) => !list.some((x) => x.id === p.id)));
      state.selectedId = list[0].id; persist(); render();
      toast('Örnek hastalar yüklendi. Hasta girişi için kodlar ' + list.map((p) => p.accessCode).join(', ') + ', PIN 1234.', 'info');
    },
    logout: () => { log('Çıkış', ''); persist(); setSession(null); render(); },
    'reset-pin': (id) => {
      const p = mine().find((x) => x.id === id); if (!p) return;
      confirmBox('Yeni PIN', p.name + ' için yeni bir PIN oluşturulacak; eski PIN çalışmayacak.', 'Oluştur', async () => {
        const pin = R.randomPin(); p.pinHash = await R.makePinHash(pin); p.mustChangePin = true; log('Hasta PIN sıfırlandı', p.accessCode); persist(); showCredentials(p, pin);
      });
    },
    'req-approve': (id) => answerReq(id, true),
    'req-reject': (id) => answerReq(id, false),
    'ask-postpone': (id) => {
      const p = currentPatient(); const e = p && p.schedule.find((x) => x.id === id); if (!e) return;
      const f = $('form-request'); f.reset(); f.eventId.value = id; $('rq-title').textContent = e.title + ' — şu anki tarih: ' + fmt(e.date);
      f.date.min = today(); f.date.value = D.addDays(e.date, 7); openModal('modal-request');
    },
    select: (id) => { state.selectedId = id; markDoctorRead(); render(); },
    'sched-filter': (id) => { state.schedFilter = id; render(); },
    complete: (id) => {
      const e = selected().schedule.find((x) => x.id === id);
      if (isControl(e.kind)) return editEventModal(id, true);
      Object.assign(e, { status: 'completed', result: e.result || 'done' }); persist(); render(); toast(e.title + ' tamamlandı.');
    },
    'edit-event': (id) => editEventModal(id, false),
    'delete-event': () => {
      const p = selected(), id = $('ee-id').value;
      confirmBox('İşlemi sil', 'Bu işlem şemadan silinecek. İptal durumunu seçmek genellikle daha iyidir.', 'Sil', () => {
        p.schedule = p.schedule.filter((x) => x.id !== id); persist(); closeModal('modal-edit-event'); render(); toast('İşlem silindi.', 'info');
      });
    },
    'add-event': () => { const f = $('form-add-event'); f.reset(); f.date.value = today(); openModal('modal-add-event'); },
    'add-symptom': () => { $('form-symptom').reset(); $('form-symptom').date.value = today(); openModal('modal-symptom'); },
    seen: (id) => { const s = selected().symptoms.find((x) => x.id === id); s.seenByDoctor = true; persist(); render(); },
    ics: (id) => {
      const p = selected(); if (!p || p.id !== id) return; const evs = p.schedule.filter(P.isPending);
      if (!evs.length) return toast('Bekleyen randevu yok.', 'warn');
      download('Takvim_' + p.accessCode + '.ics', I.buildICS(p, evs), 'text/calendar;charset=utf-8');
      toast(evs.length + ' randevu takvim dosyasına yazıldı.');
    },
    'open-patient-view': (id) => { state.selectedId = id; state.tab = 'patient'; state.patientTab = 'home'; render(); },
    'patient-tab': (id) => {
      state.patientTab = id;
      if (id === 'messages' && isPatient()) { R.markRead(currentPatient(), 'patient'); persist(); }
      render();
    },
    'delete-patient': (id) => {
      const p = mine().find((x) => x.id === id); if (!p) return;
      confirmBox('Hastayı sil', p.name + ' (' + p.accessCode + ') ve tüm kayıtları silinecek. Bu geri alınamaz (yedeğiniz yoksa).', 'Sil', () => {
        log('Hasta silindi', p.accessCode); state.patients = state.patients.filter((x) => x.id !== id); const l = mine(); state.selectedId = l[0] ? l[0].id : null; persist(); render(); toast('Hasta silindi.', 'info');
      });
    },
    'use-risk': (g) => { const f = $('form-new-patient'); f.riskGroup.value = g; f.needsReTurb.checked = g !== 'low'; f.dataset.ack = ''; syncStartDate(); toast(P.RISK_GROUPS[g] + ' seçildi. Kaydetmeden önce kontrol edin.', 'info'); },
    print: () => window.print(),
    'print-card': () => { document.body.classList.add('printing-card'); window.print(); setTimeout(() => document.body.classList.remove('printing-card'), 500); },
    backup: backupNow,
    restore: () => $('restore-input').click(),
    'admin-tab': (id) => { state.adminTab = id; render(); },
    'doc-toggle': (id) => {
      const d = state.doctors.find((x) => x.id === id); if (!d) return;
      if (d.active) {
        const n = state.patients.filter((p) => p.doctorId === id).length;
        confirmBox('Doktoru pasif yap', d.name + ' giriş yapamayacak. ' + (n ? n + ' hastası kalır; "Hasta devri" ile başka doktora aktarabilirsiniz.' : ''), 'Pasif yap', () => { d.active = false; log('Doktor pasif yapıldı', d.name); persist(); render(); });
      } else { d.active = true; log('Doktor aktif yapıldı', d.name); persist(); render(); }
    },
    'doc-reset-pin': (id) => {
      const d = state.doctors.find((x) => x.id === id); if (!d) return;
      confirmBox('PIN sıfırla', d.name + ' için geçici PIN oluşturulacak; doktor ilk girişte yenisini belirleyecek.', 'Sıfırla', async () => {
        const pin = R.randomPin(); d.pinHash = await R.makePinHash(pin); d.mustChangePin = true; log('Doktor PIN sıfırlandı', d.name); persist(); render(); showDoctorCredentials(d, pin);
      });
    },
    help: () => openModal('modal-help'),
    'eau-tab': (id) => { state.eauTab = id; render(); },
    'eau-save': () => {
      const pid = state.eauTarget || state.selectedId; const p = mine().find((x) => x.id === pid); if (!p) return;
      const recs = state.eauTab === 'fig71' ? E.fig71(state.fig71) : E.fig72(state.fig72);
      p.notes.unshift({ id: uid('n'), date: today(), text: '[' + (state.eauTab === 'fig71' ? 'Şekil 7.1' : 'Şekil 7.2') + '] ' + recs.map((r) => r.step + ' (' + r.strength + '): ' + r.text).join(' | ') });
      persist(); toast(p.name + ' notlarına kaydedildi.');
    },
    tab: (id) => { state.tab = id; render(); }
  };

  /** İzinsiz işlem: oturum geçersizse (ör. doktor pasif yapıldı) çıkış yap, değilse yok say. */
  function forbidden() {
    if (state.session && roleNow() === 'none') { setSession(null); render(); toast('Oturumunuz artık geçerli değil. Yeniden giriş yapın.', 'warn'); }
    else toast('Bu işlem için yetkiniz yok.', 'err');
  }

  // ---------- Olay bağlama ----------
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (btn && Object.prototype.hasOwnProperty.call(actions, btn.dataset.action)) {
      ev.preventDefault();
      if (!R.allowed(roleNow(), btn.dataset.action)) return forbidden();
      actions[btn.dataset.action](btn.dataset.id); return;
    }
    const close = ev.target.closest('[data-close]');
    if (close) closeModal(close.dataset.close);
    else if (ev.target.classList.contains('modal-backdrop')) ev.target.classList.remove('open');
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
  });
  document.addEventListener('input', (ev) => {
    const b = ev.target.dataset.bind;
    if (b === 'search') { state.search = ev.target.value; const pos = ev.target.selectionStart; render(); const s = $('f-search'); s.focus(); s.setSelectionRange(pos, pos); }
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.hasAttribute('data-rh')) { renderRiskHelper(); return; }
    if (t.dataset.bind === 'riskFilter') { state.riskFilter = t.value; render(); }
    else if (t.dataset.bind === 'eauTarget') state.eauTarget = t.value;
    else if (t.dataset.wizard) { state[t.dataset.wizard][t.dataset.key] = t.value; render(); }
    else if (t.id === 'restore-input' && t.files[0]) { importBackup(t.files[0]); t.value = ''; }
    else if (t.form && t.form.id === 'form-new-patient' && ['turbDate', 'riskGroup', 'needsReTurb', 'reTurbWeeks'].includes(t.name)) {
      if (t.name === 'riskGroup') t.form.needsReTurb.checked = t.value !== 'low'; // monofokal TaLG/G1'de re-TURB gerekmez
      t.form.dataset.ack = ''; $('np-warnings').innerHTML = ''; syncStartDate();
    }
    else if (t.form && t.form.id === 'form-new-patient') { t.form.dataset.ack = ''; $('np-warnings').innerHTML = ''; }
  });
  document.addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    const formName = f.dataset.form || f.id;
    if (!R.allowed(roleNow(), formName)) return forbidden();
    if (f.id === 'form-login-doctor') {
      const d = state.doctors.find((x) => x.id === f.doctor.value && x.active); if (!d) return;
      tryPin('doctor:' + d.id, 'Doktor: ' + d.name, f.pin.value, d).then((ok) => { f.pin.value = ''; if (!ok) return; setSession({ role: 'doctor', id: d.id }); log('Giriş', ''); persist(); markDoctorRead(); render(); });
    } else if (f.id === 'form-new-admin') {
      if (state.admins.length) return;
      const name = f.name.value.trim();
      if (!name) return toast('Ad girin.', 'warn');
      if (!R.validPin(f.pin.value)) return toast('PIN 4–6 rakamdan oluşmalı.', 'warn');
      if (R.isWeakPin(f.pin.value)) return toast(weakPinMsg, 'warn');
      if (f.pin.value !== f.pin2.value) return toast('PIN\'ler aynı değil.', 'warn');
      const a = { id: uid('adm'), name };
      R.makePinHash(f.pin.value).then((h) => {
        a.pinHash = h; state.admins.push(a); setSession({ role: 'admin', id: a.id }); log('Yönetici hesabı oluşturuldu', name); persist(); render(); toast('Yönetici hesabı oluşturuldu.');
      });
    } else if (f.id === 'form-login-admin') {
      const a = state.admins.find((x) => x.id === f.admin.value); if (!a) return;
      tryPin('admin:' + a.id, 'Yönetici: ' + a.name, f.pin.value, a).then((ok) => { f.pin.value = ''; if (!ok) return; setSession({ role: 'admin', id: a.id }); state.adminTab = 'doctors'; log('Giriş', ''); persist(); render(); });
    } else if (f.id === 'form-add-doctor') {
      const name = f.name.value.trim(); if (!name) return;
      const d = { id: uid('doc'), name, active: true, mustChangePin: true }; const pin = R.randomPin();
      R.makePinHash(pin).then((h) => {
        d.pinHash = h; state.doctors.push(d);
        // İlk doktor: önceki sürümden kalan sahipsiz hastaları üstlenir
        if (state.doctors.length === 1) state.patients.forEach((p) => { if (!p.doctorId) p.doctorId = d.id; });
        log('Doktor eklendi', name); persist(); render(); showDoctorCredentials(d, pin);
      });
    } else if (f.id === 'form-transfer') {
      const from = f.from.value, to = f.to.value;
      if (from === '__none') {
        const n = state.patients.filter((p) => !state.doctors.some((d) => d.id === p.doctorId)).length;
        state.patients.forEach((p) => { if (!state.doctors.some((d) => d.id === p.doctorId)) p.doctorId = to; });
        log('Hasta devri', n + ' sahipsiz hasta → ' + state.doctors.find((d) => d.id === to).name); persist(); render(); return toast(n + ' hasta atandı.');
      }
      const fromD = state.doctors.find((d) => d.id === from), toD = state.doctors.find((d) => d.id === to);
      confirmBox('Hasta devri', fromD.name + ' adlı doktorun tüm hastaları ' + toD.name + ' adlı doktora aktarılacak.', 'Aktar', () => {
        let n; try { n = R.transferPatients(state.patients, from, to); } catch (e) { return toast(e.message, 'err'); }
        log('Hasta devri', n + ' hasta: ' + fromD.name + ' → ' + toD.name); persist(); render(); toast(n + ' hasta aktarıldı.');
      });
    } else if (f.id === 'form-backup-pass') {
      const pass = f.pass.value;
      if (f.mode.value === 'export') {
        if (pass.length < S.MIN_BACKUP_PASSWORD) return toast('Parola en az ' + S.MIN_BACKUP_PASSWORD + ' karakter olmalı.', 'warn');
        if (pass !== f.pass2.value) return toast('Parolalar aynı değil.', 'warn');
        exportEncrypted(pass);
      } else {
        const text = state.pendingBackup; if (!text) return closeModal('modal-backup-pass');
        S.decryptBackup(text, pass).then((plain) => {
          state.pendingBackup = null; f.reset(); closeModal('modal-backup-pass'); restoreFromText(plain, false);
        }, (e) => toast(e.message, 'err'));
      }
    } else if (f.id === 'form-admin-settings') {
      state.settings = { clinicName: f.clinicName.value.trim(), clinicPhone: f.clinicPhone.value.trim(), guideText: f.guideText.value.trim() };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); log('Klinik ayarları değişti', ''); persist(); render(); toast('Ayarlar kaydedildi.');
    } else if (f.id === 'form-login-patient') {
      const code = String(f.code.value || '').trim().toUpperCase().slice(0, 20);
      const p = R.findPatientByCode(state.patients, code);
      // Kod yoksa da aynı yol izlenir: hangi kodların var olduğu dışarıdan anlaşılmasın, denemeler sayılsın
      tryPin('patient:' + code, 'Hasta kodu: ' + code, f.pin.value, p).then((ok) => { f.pin.value = ''; if (!ok || !p) return; setSession({ role: 'patient', id: p.id }); log('Giriş', ''); persist(); render(); if (p.mustChangePin) toast('Hoş geldiniz. Lütfen kendi PIN\'inizi belirleyin.', 'info'); });
    } else if (f.id === 'form-set-pin') {
      const p = isDoctor() ? me() : currentPatient(); if (!p) return;
      if (!R.validPin(f.pin.value)) return toast('PIN 4–6 rakamdan oluşmalı.', 'warn');
      if (R.isWeakPin(f.pin.value)) return toast(weakPinMsg, 'warn');
      if (f.pin.value !== f.pin2.value) return toast('PIN\'ler aynı değil.', 'warn');
      R.checkPin(f.pin.value, p.id, p.pinHash).then(async (same) => {
        if (same) return toast('Geçici PIN\'den farklı bir PIN seçin.', 'warn');
        p.pinHash = await R.makePinHash(f.pin.value); p.mustChangePin = false; log('PIN belirlendi', ''); persist(); render(); toast('PIN\'iniz kaydedildi.');
      });
    } else if (f.id === 'form-request') {
      const p = currentPatient();
      try { R.createRequest(p, f.eventId.value, f.date.value, f.reason.value, today(), uid('req')); }
      catch (e) { return toast(e.message, 'err'); }
      persist(); closeModal('modal-request'); render(); toast('İsteğiniz doktorunuza iletildi. Onaylanana kadar mevcut tarih geçerlidir.');
    } else if (f.id === 'form-answer') {
      const p = selected();
      try { R.answerRequest(p, f.reqId.value, f.approve.value === '1', f.answer.value); } catch (e) { return toast(e.message, 'err'); }
      P.sortSchedule(p.schedule); persist(); closeModal('modal-answer'); render(); toast(f.approve.value === '1' ? 'Onaylandı; randevu tarihi güncellendi.' : 'İstek reddedildi.');
    } else if (f.dataset.form === 'message') {
      const p = selected(); if (!p) return;
      try { R.addMessage(p, isDoctor() ? 'doctor' : 'patient', f.text.value, uid('msg')); } catch (e) { return toast(e.message, 'warn'); }
      persist(); render(); toast('Mesaj gönderildi.');
    } else if (f.id === 'form-patient-symptom') {
      const p = currentPatient(); if (!p) return;
      const items = Array.from(f.querySelectorAll('input[name="psym"]:checked')).map((c) => c.value);
      if (!items.length && !f.note.value.trim()) return toast('Bir belirti seçin veya açıklama yazın.', 'warn');
      const isUrgent = items.some((i) => URGENT.includes(i));
      p.symptoms.unshift({ id: uid('sym'), date: today(), items, note: f.note.value.trim(), isUrgent, seenByDoctor: false, source: 'Hasta (uygulama)' });
      persist(); state.patientTab = 'home'; render();
      toast(isUrgent ? 'Bildiriminiz kaydedildi. ACİL belirtide beklemeyin: hemen arayın veya acil servise gidin.' : 'Bildiriminiz doktorunuza iletildi.', isUrgent ? 'err' : 'ok');
    } else if (f.id === 'form-new-patient') createPatient(f);
    else if (f.id === 'form-edit-event') saveEvent();
    else if (f.id === 'form-add-event') {
      const p = selected(); const kind = f.kind.value;
      if (!D.isValidISO(f.date.value)) return toast('Geçerli bir tarih girin.', 'err');
      p.schedule.push({ id: uid('man'), kind, title: f.title.value.trim(), group: 'Ek işlem', month: 0, order: isControl(kind) ? 1 : 2, date: f.date.value, status: 'planned', result: '', note: f.note.value.trim() });
      P.sortSchedule(p.schedule); persist(); closeModal('modal-add-event'); render(); toast('İşlem eklendi.');
    } else if (f.id === 'form-symptom') {
      const items = Array.from(f.querySelectorAll('input[name="sym"]:checked')).map((c) => c.value);
      if (!items.length && !f.note.value.trim()) return toast('Bir belirti seçin veya not yazın.', 'warn');
      if (f.date.value && !D.isValidISO(f.date.value)) return toast('Geçerli bir tarih girin.', 'err');
      const isUrgent = items.some((i) => URGENT.includes(i));
      selected().symptoms.unshift({ id: uid('sym'), date: f.date.value || today(), items, note: f.note.value.trim(), isUrgent, seenByDoctor: false, source: f.source.value });
      persist(); closeModal('modal-symptom'); render(); toast(isUrgent ? 'Kırmızı bayrak kaydedildi: BCG ertelenmeli.' : 'Yan etki kaydedildi.', isUrgent ? 'err' : 'ok');
    } else if (f.dataset.form === 'note') {
      const p = selected(); p.notes.unshift({ id: uid('n'), date: today(), text: f.text.value.trim() }); persist(); render(); toast('Not eklendi.');
    }
  });
  window.addEventListener('beforeunload', (ev) => { if (isAdmin() && state.dirtySinceBackup && state.patients.some((p) => !p.isSample)) { ev.preventDefault(); ev.returnValue = ''; } });

  // Semptom formunu doldur
  $('sym-list').innerHTML = '<div class="text-xs font-bold text-muted mb-2">HAFİF</div>' + MILD.map((s) => '<label class="sym-label"><input type="checkbox" name="sym" value="' + esc(s) + '"> ' + esc(s) + '</label>').join('') +
    '<div class="text-xs font-bold mt-3 mb-2" style="color:var(--danger)">KIRMIZI BAYRAK</div>' + URGENT.map((s) => '<label class="sym-label urgent"><input type="checkbox" name="sym" value="' + esc(s) + '"> ' + esc(s) + '</label>').join('');
  $('np-stage').innerHTML = P.STAGES.map((s) => '<option' + (s === 'T1 HG/G3' ? ' selected' : '') + '>' + esc(s) + '</option>').join('');

  let lastTouch = 0;
  ['click', 'keydown', 'input', 'touchstart', 'scroll'].forEach((t) => document.addEventListener(t, () => {
    if (!state.session) return;
    const now = Date.now(); if (now - lastTouch < 5000) return; lastTouch = now; state.idleWarned = false; touch();
  }, { capture: true, passive: true }));
  setInterval(checkIdle, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  boot();
})();
