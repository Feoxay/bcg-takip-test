/*
 * EAU NMIBC karar destek sihirbazı — Şekil 7.1 (primer tedavi) ve Şekil 7.2 (BCG sonrası nüks).
 * Metinler taslaktan alınmıştır; güç dereceleri (Güçlü/Zayıf) güncel kılavuz metniyle doğrulanmalıdır.
 * 2026 sürümünde BCG-yanıtsız hastalık tabloları (7.3–7.5) güncellenmiş ve seçilmiş yüksek/çok yüksek
 * riskli BCG-naif hastalarda BCG + idameye sasanlimab veya durvalumab eklenmesi önerisi gelmiştir.
 */
(function (root) {
  'use strict';

  const r = (step, strength, level, text) => ({ step, strength, level, text });

  const FIG71_FIELDS = [
    { key: 'postop', label: '1) Ameliyat sonrası görünüm ve komplikasyon', options: [
      ['low_ok', 'Düşük/orta risk görünümlü, yılda ≤1 nüks; perforasyon veya pıhtılı kanama yok'],
      ['high_comp', 'Yüksek risk / kasa invaziv görünüm, yılda >1 nüks veya perforasyon / pıhtılı kanama']] },
    { key: 'resection', label: '2) Rezeksiyon tamlığı ve patoloji', options: [
      ['complete', 'Tam rezeksiyon, kas dokusu var (Ta) / monofokal TaLG-G1 / primer CIS'],
      ['incomplete_t1', 'İnkomplet rezeksiyon / kas yok (monofokal TaLG-G1 hariç) / T1'],
      ['mibc', 'Kasa invaziv tümör (T2+)']] },
    { key: 'risk', label: '3) Risk grubu', hideIf: (s) => s.resection === 'mibc', options: [
      ['low', 'Düşük risk'], ['int_nochemo', 'Orta risk (önceki kemoterapi yok)'], ['int_prevchemo', 'Orta risk (önceki kemoterapi var)'],
      ['high', 'Yüksek risk'], ['vhigh', 'Çok yüksek risk']] },
    { key: 'finding', label: '4) Takipte özel bulgu', hideIf: (s) => s.resection === 'mibc', options: [
      ['none', 'Yok (rutin takip)'], ['low_tiny', 'Düşük risk: küçük papiller nüks'],
      ['pos_cys', 'Pozitif / şüpheli sistoskopi'], ['pos_cyt', 'Görünür tümör olmadan pozitif sitoloji']] }
  ];

  const FIG72_FIELDS = [
    { key: 'category', label: '1) BCG sonrası nüks kategorisi', options: [
      ['bcg_unresponsive', 'BCG-yanıtsız tümör'], ['late_relapse', 'Geç BCG relapsı (>6 ay T1/TaHG veya >12 ay CIS)'],
      ['lg_g12', 'LG / G1-2 nüks'], ['mibc', 'Kasa invaziv tümör (MIBC)']] },
    { key: 'cystectomyEligible', label: 'Radikal sistektomiye uygun mu?', hideIf: (s) => s.category === 'mibc', options: [['yes', 'Evet'], ['no', 'Hayır']] },
    { key: 'resection', label: '2) Rezeksiyon ve kas durumu', hideIf: (s) => s.category === 'mibc' || s.category === 'bcg_unresponsive', options: [
      ['complete', 'Tam rezeksiyon, kas dokusu var (Ta)'], ['incomplete_t1', 'İnkomplet / kas yok / T1']] },
    { key: 'reTurbResult', label: 'Re-TURB sonucu', hideIf: (s) => s.category === 'mibc' || s.category === 'bcg_unresponsive' || s.resection !== 'incomplete_t1', options: [
      ['no_or_lg', 'Tümör yok veya LG/G1-2'], ['hg_g3', 'HG / G3'], ['mibc', 'Kasa invaziv']] },
    { key: 'followup', label: '3) Takipte özel durum', hideIf: (s) => s.category === 'mibc' || s.category === 'bcg_unresponsive', options: [
      ['none', 'Yok'], ['recurrence', 'Takipte tekrar nüks'], ['pos_cytology', 'Görünür tümörsüz pozitif sitoloji']] }
  ];

  const defaults = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.options[0][0]]));

  function fig71(s) {
    const out = [];
    out.push(s.postop === 'low_ok'
      ? r('Erken post-op', 'Güçlü', 'ok', 'Tek doz erken intravezikal kemoterapi (SI) uygulanabilir (perforasyon, yoğun rezeksiyon ve pıhtılı kanama yoksa).')
      : r('Erken post-op', 'Uyarı', 'warn', 'Kasa invaziv / yüksek risk görünüm, yılda >1 nüks, perforasyon veya pıhtılı kanama varsa tek doz kemoterapi yapılmaz.'));
    if (s.resection === 'mibc') { out.push(r('Patoloji: MIBC', 'MIBC', 'danger', 'Kasa invaziv mesane tümörü → EAU MIBC kılavuzuna bakınız.')); return out; }
    out.push(s.resection === 'incomplete_t1'
      ? r('Rezeksiyon ve patoloji', 'Güçlü / Zayıf', 'warn', 'İnkomplet rezeksiyon, kas yokluğu (monofokal TaLG/G1 hariç) veya T1: re-TURB (Güçlü), 2–6 hafta içinde (Zayıf).')
      : r('Rezeksiyon ve patoloji', 'Güçlü', 'info', 'Risk gruplarına ayırınız.'));
    const risk = {
      low: r('Düşük risk', 'Güçlü / Zayıf', 'ok', '3. ay sistoskopi (Güçlü). Negatifse 12. ay ve 5 yıla kadar yıllık sistoskopi (Zayıf).'),
      int_nochemo: r('Orta risk (kemoterapi öyküsü yok)', 'Güçlü / Zayıf', 'info', '1 yıl BCG (6 hafta indüksiyon + 3., 6., 12. aylarda 3 haftalık idame) veya 12 aya kadar intravezikal kemoterapi (Güçlü). 3. ay sistoskopi; negatifse 2 yıl 6 ayda bir, 10 yıla kadar yıllık (Zayıf).'),
      int_prevchemo: r('Orta risk (kemoterapi öyküsü var)', 'Güçlü / Zayıf', 'info', '1 yıl BCG (Güçlü). Küçük TaLG/G1 geç nüksünde tekrar kemoterapi düşünülebilir. Takip: 3. ay, sonra 2 yıl 6 ayda bir, 10 yıla kadar yıllık (Zayıf).'),
      high: r('Yüksek risk', 'Güçlü / Zayıf', 'warn', '1–3 yıl BCG (Güçlü). Seçilmiş BCG-naif hastalarda BCG + idameye sasanlimab veya durvalumab eklenmesi (2026, doğrulayın). Sistoskopi + sitoloji: 3. ay, 2 yıl 3 ayda bir, 5 yıla kadar 6 ayda bir, sonra yıllık; yıllık BT ürografi (Zayıf).'),
      vhigh: r('Çok yüksek risk', 'Güçlü', 'danger', 'Riskleri açıklayın ve radikal sistektomiyi değerlendirin (Güçlü). Mesane koruyucu yolda 1–3 yıl BCG + yüksek risk takip şeması.')
    };
    out.push(risk[s.risk]);
    if (s.finding === 'low_tiny') out.push(r('Küçük papiller nüks', 'Güçlü / Zayıf', 'info', 'Ofiste fulgurasyon veya aktif izlem; bireysel sistoskopi takibi.'));
    else if (s.finding === 'pos_cys') out.push(r('Pozitif / şüpheli sistoskopi', 'Güçlü', 'danger', 'TURB + anormal mukoza biyopsisi; endikeyse random mesane ve prostatik üretra biyopsisi. Ardından Şekil 7.2.'));
    else if (s.finding === 'pos_cyt') out.push(r('Tümörsüz pozitif sitoloji', 'Güçlü', 'danger', 'Üst üriner sistemi değerlendirin, random mesane biyopsisi, erkeklerde prostatik üretra biyopsisi, mümkünse PDD.'));
    return out;
  }

  function fig72(s) {
    if (s.category === 'mibc') return [r('Kasa invaziv nüks', 'MIBC', 'danger', 'EAU MIBC kılavuzuna bakınız.')];
    if (s.category === 'bcg_unresponsive') {
      return [s.cystectomyEligible === 'yes'
        ? r('BCG-yanıtsız, sistektomiye uygun', 'Güçlü', 'danger', 'Radikal sistektomi önerilir.')
        : r('BCG-yanıtsız, sistektomiye uygun değil', 'Zayıf', 'warn', 'Klinik çalışma veya mesane koruyucu stratejiler. 2026 sürümündeki Tablo 7.3–7.5 seçeneklerini kontrol edin.')];
    }
    const out = [];
    if (s.resection === 'incomplete_t1') {
      out.push(r('İnkomplet / kas yok / T1', 'Güçlü / Zayıf', 'warn', '2–6 hafta içinde re-TURB.'));
      if (s.reTurbResult === 'mibc') { out.push(r('Re-TURB: MIBC', 'MIBC', 'danger', 'EAU MIBC kılavuzuna bakınız.')); return out; }
      if (s.reTurbResult === 'hg_g3') {
        out.push(s.cystectomyEligible === 'yes'
          ? r('Re-TURB: HG/G3', 'Güçlü', 'danger', 'Radikal sistektomi.')
          : r('Re-TURB: HG/G3', 'Zayıf', 'danger', 'Klinik çalışma veya mesane koruyucu stratejiler.'));
        return out;
      }
      out.push(r('Re-TURB: tümörsüz / LG', 'Güçlü / Zayıf', 'info', '1–3 yıl tekrar BCG (Güçlü). 3. ay sistoskopi + sitoloji, sonra 3–6 ayda bir; yıllık BT ürografi (Zayıf).'));
    } else {
      out.push(s.category === 'lg_g12'
        ? r('LG/G1-2 nüks (tam rezeksiyon)', 'Güçlü / Zayıf', 'info', '1–3 yıl tekrar BCG (Güçlü) veya seçilmiş küçük soliter TaLG/G1 için intravezikal kemoterapi (Zayıf). 3. ay sistoskopi + sitoloji, sonra 3–6 ayda bir.')
        : r('Geç BCG relapsı (tam rezeksiyon)', 'Güçlü / Zayıf', 'info', '1–3 yıl tekrar BCG (Güçlü). 3. ay sistoskopi + sitoloji, sonra 3–6 ayda bir; yıllık BT ürografi (Zayıf).'));
    }
    if (s.followup === 'recurrence') out.push(r('Takipte tekrar nüks', 'Güçlü / Zayıf', 'danger', s.cystectomyEligible === 'yes' ? 'Radikal sistektomi (Güçlü).' : 'Klinik çalışma veya mesane koruyucu strateji (Zayıf).'));
    else if (s.followup === 'pos_cytology') out.push(r('Tümörsüz pozitif sitoloji', 'Güçlü', 'danger', 'Üst üriner sistem, random biyopsi, erkeklerde prostatik üretra biyopsisi, PDD.'));
    return out;
  }

  const api = { FIG71_FIELDS, FIG72_FIELDS, fig71, fig72, defaults };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Eau = api;
})(typeof self !== 'undefined' ? self : this);
