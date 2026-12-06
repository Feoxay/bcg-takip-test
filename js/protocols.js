/*
 * Tedavi ve takip protokolleri + otomatik şema üretici.
 *
 * ÖNEMLİ: Aşağıdaki aylar ve aralıklar EAU NMIBC kılavuzunun takip bölümünden (uroweb.org, bölüm 8)
 * alınmıştır. 2026 sürümünde takip önerileri "kaldırıldı veya uyarlandı" olarak işaretlenmiştir;
 * kullanmadan önce güncel kılavuz metniyle karşılaştırılmalıdır. Tüm değerler bu tek tabloda durur,
 * böylece klinik ekip kodu değil yalnızca bu tabloyu güncelleyebilir.
 */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.Dates;

  const range = (from, to, step) => { const a = []; for (let m = from; m <= to; m += step) a.push(m); return a; };

  // Kılavuz takip aralıkları (ay). "verify" alanı arayüzde "doğrulanmalı" etiketi olarak görünür.
  const FOLLOWUP = {
    low: {
      label: 'Düşük risk',
      cystoMonths: [3, 12, 24, 36, 48, 60],
      cytology: false,
      imagingMonths: [],
      endNote: '5. yıldan sonra sistoskopiyi bırakmayı veya daha az invaziv yöntemi değerlendirin.',
      strength: '3. ay: Güçlü · sonrası: Zayıf'
    },
    intermediate: {
      label: 'Orta risk (düşük dereceli)',
      // 3. ay, sonra 2 yıl boyunca 6 ayda bir, sonra 10 yıla kadar yıllık
      cystoMonths: [3, 6, 12, 18, 24].concat(range(36, 120, 12)),
      cytology: false,
      imagingMonths: [],
      endNote: '10 yıl takip.',
      strength: 'Zayıf'
    },
    high: {
      label: 'Yüksek / çok yüksek risk',
      // 3. ay, 2 yıl 3 ayda bir, 5 yıla kadar 6 ayda bir, sonra yıllık (ömür boyu; şema 10 yılda durur)
      cystoMonths: range(3, 24, 3).concat(range(30, 60, 6), range(72, 120, 12)),
      cytology: true,
      // BT ürografi: 5 yıl yıllık, sonra 10 yıla kadar 2 yılda bir
      imagingMonths: [12, 24, 36, 48, 60, 84, 108],
      endNote: 'Takip ömür boyu sürer; şema 10. yılda biter, sonrası yıllık sistoskopi ile devam etmelidir.',
      strength: 'Zayıf'
    }
  };

  const BCG = {
    inductionWeeks: 6,
    // SWOG şeması: her idame döneminde haftada bir 3 doz
    maintenanceMonths: { intermediate: [3, 6, 12], high: [3, 6, 12, 18, 24, 30, 36], very_high: [3, 6, 12, 18, 24, 30, 36] },
    dosesPerMaintenance: 3,
    // Babamın tasarımı: idame dönemi sistoskopisinden kaç gün sonra 1. idame dozu
    cystoToFirstDoseDays: 7,
    // BCG, TURB / re-TURB'den en az bu kadar gün sonra başlamalı (yaygın uygulama; doğrulanmalı)
    minDaysAfterResection: 14
  };

  const RETURB_DEFAULT_WEEKS = 4; // kılavuz: 2–6 hafta

  const RISK_GROUPS = {
    low: 'Düşük risk',
    intermediate: 'Orta risk',
    high: 'Yüksek risk',
    very_high: 'Çok yüksek risk'
  };

  const STAGES = ['Ta LG/G1 (monofokal)', 'Ta LG/G1-2', 'Rekürren Ta LG', 'Ta HG/G3', 'T1 LG', 'T1 HG/G3', 'T1 HG + CIS', 'Primer CIS'];

  /**
   * EAU (2021, WHO 2004/2022 derecelendirme) primer NMIBC risk grubu ÖNERİSİ.
   * Yalnız öneri döndürür; risk grubunu her zaman doktor seçer. Tablo hafızadan uyarlanmıştır,
   * güncel kılavuzdaki risk tablosu ve EAU risk hesaplayıcısıyla doğrulanmalıdır.
   * Klinik risk faktörleri: yaş >70, çoklu papiller tümör, tümör çapı ≥3 cm.
   * @param {{stage:'Ta'|'T1'|'CIS', grade:'LG'|'HG', cis:boolean, ageOver70:boolean, multiple:boolean, large:boolean, aggressive:boolean, recurrent:boolean}} x
   */
  function suggestRisk(x) {
    const rf = [x.ageOver70, x.multiple, x.large].filter(Boolean).length;
    const why = [];
    const out = (group, reason) => ({ group, riskFactors: rf, reasons: why.concat(reason),
      caveats: (x.recurrent ? ['Kılavuzun risk tablosu primer tümörler içindir; nüks tümörde öneri yol gösterici değildir.'] : [])
        .concat(x.grade === 'LG' ? ['WHO 2004 "düşük derece" G1 ve G2\'yi kapsar; WHO 1973 derecesi biliniyorsa sonuç değişebilir.'] : []) });
    why.push('Klinik risk faktörü sayısı: ' + rf + '/3');
    if (x.aggressive) return out('very_high', 'Varyant histoloji, lenfovasküler invazyon veya prostatik üretrada CIS');
    const cis = x.stage === 'CIS' || x.cis;
    if (x.stage === 'CIS') return out('high', 'Primer CIS');
    if (x.stage === 'T1' && x.grade === 'HG') {
      if (cis && rf >= 1) return out('very_high', 'T1 HG + CIS ve ≥1 risk faktörü');
      if (!cis && rf === 3) return out('very_high', 'T1 HG ve 3 risk faktörü');
      return out('high', cis ? 'T1 HG + CIS' : 'T1 HG');
    }
    if (x.stage === 'Ta' && x.grade === 'HG') {
      if (cis && rf === 3) return out('very_high', 'Ta HG + CIS ve 3 risk faktörü');
      if (cis) return out('high', 'Ta HG + CIS');
      return rf >= 2 ? out('high', 'Ta HG ve ≥2 risk faktörü') : out('intermediate', 'Ta HG, <2 risk faktörü');
    }
    if (cis) return out('high', 'Düşük dereceli tümör + CIS');
    if (x.stage === 'T1') { // T1 LG
      if (rf >= 2) return out('high', 'T1 LG ve ≥2 risk faktörü');
      return rf === 0 ? out('low', 'T1 LG, risk faktörü yok') : out('intermediate', 'T1 LG ve 1 risk faktörü');
    }
    // Ta LG
    if (rf <= 1) return out('low', 'Ta LG, en fazla 1 risk faktörü');
    return rf === 3 ? out('high', 'Ta LG ve 3 risk faktörü') : out('intermediate', 'Ta LG ve 2 risk faktörü');
  }

  /** Takip profili: orta riskte yüksek dereceli tümör yüksek risk takibini izler. */
  function followupProfile(riskGroup, stageGrade) {
    if (riskGroup === 'low') return 'low';
    if (riskGroup === 'intermediate') return /HG|G3/i.test(stageGrade || '') ? 'high' : 'intermediate';
    return 'high';
  }

  /**
   * Hasta için şema üretir.
   * @returns {{events: object[], warnings: string[]}}
   */
  function generateSchedule(input) {
    const { turbDate, startDate, riskGroup, stageGrade, needsReTurb } = input;
    const reTurbWeeks = Number(input.reTurbWeeks) || RETURB_DEFAULT_WEEKS;
    const events = [];
    const warnings = [];
    let seq = 0;
    const stamp = Date.now().toString(36);
    const ev = (o) => events.push(Object.assign({
      id: o.kind + '_' + stamp + '_' + (seq++), status: 'planned', result: '', note: '', month: 0, order: 5
    }, o));

    if (!D.isValidISO(startDate)) throw new Error('Geçersiz başlangıç tarihi');
    if (turbDate && !D.isValidISO(turbDate)) throw new Error('Geçersiz TURB tarihi');
    if (turbDate && D.diffDays(turbDate, startDate) < 0) warnings.push('Başlangıç tarihi TURB tarihinden önce.');

    let reTurbDate = null;
    if (needsReTurb && turbDate) {
      reTurbDate = D.addDays(turbDate, reTurbWeeks * 7);
      ev({ kind: 'returb', title: 'Re-TURB (ikinci rezeksiyon)', group: 'Re-TURB', date: reTurbDate, order: 1,
        note: 'Kılavuz: inkomplet rezeksiyon / kas dokusu yok / T1 → re-TURB (Güçlü), 2–6 hafta içinde (Zayıf).' });
    }

    const usesBcg = riskGroup !== 'low';
    if (usesBcg) {
      const resection = reTurbDate || turbDate;
      if (resection && D.diffDays(resection, startDate) < BCG.minDaysAfterResection) {
        warnings.push('BCG başlangıcı ' + (reTurbDate ? 're-TURB' : 'TURB') + ' tarihinden (' + D.formatTR(resection) +
          ') en az ' + BCG.minDaysAfterResection + ' gün sonra olmalı. Başlangıç tarihini kontrol edin.');
      }
      for (let w = 0; w < BCG.inductionWeeks; w++) {
        ev({ kind: 'bcg_ind', title: 'BCG indüksiyon — doz ' + (w + 1) + '/' + BCG.inductionWeeks,
          group: 'BCG indüksiyon (' + BCG.inductionWeeks + ' hafta)', dose: w + 1, date: D.addDays(startDate, w * 7), order: 2 });
      }
    }

    const profileKey = followupProfile(riskGroup, stageGrade);
    const fu = FOLLOWUP[profileKey];
    const maint = usesBcg ? (BCG.maintenanceMonths[riskGroup] || []) : [];
    const months = Array.from(new Set(fu.cystoMonths.concat(maint))).sort((a, b) => a - b);
    const cystoName = fu.cytology ? 'Sistoskopi + idrar sitolojisi' : 'Sistoskopi';

    months.forEach((m) => {
      const date = D.addMonths(startDate, m);
      const isMaint = maint.includes(m);
      const group = isMaint ? m + '. ay kontrol + BCG idame' : m + '. ay kontrol';
      ev({ kind: 'cys', title: m + '. ay ' + cystoName, group, month: m, date, order: 1,
        note: isMaint ? 'İdame öncesi kontrol: sonuç temizse idame dozlarına geçilir.' : '' });
      if (fu.imagingMonths.includes(m)) {
        ev({ kind: 'imaging', title: Math.round(m / 12) + '. yıl üst üriner sistem BT ürografi', group, month: m, date, order: 1 });
      }
      if (isMaint) {
        for (let d = 1; d <= BCG.dosesPerMaintenance; d++) {
          ev({ kind: 'bcg_mnt', title: m + '. ay BCG idame — doz ' + d + '/' + BCG.dosesPerMaintenance, group, month: m, dose: d,
            date: D.addDays(date, BCG.cystoToFirstDoseDays + (d - 1) * 7), order: 2 });
        }
      }
    });
    // Görüntüleme sistoskopi olmayan bir aya düşerse (ör. 84. ay) ayrıca ekle
    fu.imagingMonths.filter((m) => !months.includes(m)).forEach((m) => {
      ev({ kind: 'imaging', title: Math.round(m / 12) + '. yıl üst üriner sistem BT ürografi', group: m + '. ay kontrol', month: m, date: D.addMonths(startDate, m), order: 1 });
    });

    return { events: sortSchedule(events), warnings, profile: profileKey };
  }

  function sortSchedule(list) {
    return list.sort((a, b) => a.date.localeCompare(b.date) || (a.order || 5) - (b.order || 5) || (a.dose || 0) - (b.dose || 0));
  }

  const isPending = (e) => e.status === 'planned' || e.status === 'delayed';
  const ABNORMAL = ['positive', 'suspect', 'pos_cytology'];

  /** İdame dozları için ön koşul: aynı dönemin sistoskopisi temiz mi? */
  function maintenancePrereq(schedule, ev) {
    if (ev.kind !== 'bcg_mnt') return null;
    const cys = schedule.find((x) => x.kind === 'cys' && x.month === ev.month);
    if (!cys) return null;
    if (ABNORMAL.includes(cys.result)) return { level: 'danger', text: 'Dönem sistoskopisi/sitolojisi anormal — idame BCG ertelenmeli, nüks algoritması (Şekil 7.2) değerlendirilmeli.' };
    if (cys.status === 'completed' && cys.result === 'negative') return { level: 'ok', text: 'Dönem sistoskopisi temiz — idame için uygun.' };
    if (ev.dose !== 1) return null;
    return { level: 'wait', text: 'Dönem sistoskopisinin sonucu bekleniyor (temizse idameye geçilir).' };
  }

  function patientStats(p, today) {
    const sched = p.schedule || [];
    const active = sched.filter((e) => e.status !== 'cancelled');
    const pending = sched.filter(isPending);
    const overdue = pending.filter((e) => D.diffDays(today, e.date) < 0);
    const upcoming14 = pending.filter((e) => { const d = D.diffDays(today, e.date); return d >= 0 && d <= 14; });
    const done = active.filter((e) => e.status === 'completed').length;
    const unreadUrgent = (p.symptoms || []).filter((s) => s.isUrgent && !s.seenByDoctor).length;
    return { next: pending[0] || null, pending, overdue, upcoming14, unreadUrgent, doneCount: done, totalCount: active.length };
  }

  const api = { FOLLOWUP, BCG, RISK_GROUPS, STAGES, RETURB_DEFAULT_WEEKS, ABNORMAL, suggestRisk, followupProfile, generateSchedule, sortSchedule, isPending, maintenancePrereq, patientStats };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Protocols = api;
})(typeof self !== 'undefined' ? self : this);
