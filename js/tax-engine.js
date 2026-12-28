/**
 * 专家费还原计税引擎（财政部 税务总局公告 2026 年第 28 号口径）
 * 严格对应《计税原则.xlsx》计税表 Y3:Z21 参数与 Y24:AB33 七档反推系数表
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ExpertTaxEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_PARAMS = {
    vatRate: 0.01,                    // Z3 增值税征收率 1.00%
    cityTaxRate: 0.07,                // Z4 城建税税率（市区7%，县城/镇5%）
    eduSurchargeRate: 0.03,           // Z5 教育费附加征收率 3.00%
    localEduSurchargeRate: 0.02,      // Z6 地方教育附加征收率 2.00%
    halfDiscount: 0.50,               // Z7 六税两费减半系数 50.00%
    surchargeExemptThreshold: 100000, // Z8 教育附加免征门槛（不含税月销售额）
    fixedDeduction: 800,              // Z9 劳务报酬减除费用（元）
    ratioDeduction: 0.20,             // Z10 超4000元费用扣除比例 20.00%
    bracket1Max: 20000,               // Z11 预扣率档一上限（应纳税所得额）
    rate1: 0.20,                      // Z12 档一预扣率 20.00%
    bracket2Max: 50000,               // Z13 档二上限
    rate2: 0.30,                      // Z14 档二预扣率 30.00%
    rate3: 0.40,                      // Z15 档三预扣率 40.00%
    quickDed1: 0,                     // Z16 档一速算扣除数
    quickDed2: 2000,                  // Z17 档二速算扣除数
    quickDed3: 7000,                  // Z18 档三速算扣除数
    deductionSplit: 4000,             // Z19 减除费用分界（每次收入，元）
    surchargeDeductible: 1,           // Z20 附加税费可否税前扣除（1可/0不可）
    vatThreshold: 1000                // Z21 增值税按次起征点（每次不含税销售额）
  };

  function round2(num) {
    if (!Number.isFinite(num)) return 0;
    const rounded = Math.round((num + (num >= 0 ? 1e-12 : -1e-12)) * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  function mergeParams(custom) {
    return Object.assign({}, DEFAULT_PARAMS, custom || {});
  }

  /**
   * 动态生成七档反推系数表（对应 Y24:AB33）
   */
  function buildTierTable(customParams) {
    const p = mergeParams(customParams);
    const Z3 = p.vatRate;
    const Z4 = p.cityTaxRate;
    const Z5 = p.eduSurchargeRate;
    const Z6 = p.localEduSurchargeRate;
    const Z7 = p.halfDiscount;
    const Z8 = p.surchargeExemptThreshold;
    const Z9 = p.fixedDeduction;
    const Z10 = p.ratioDeduction;
    const Z11 = p.bracket1Max;
    const Z12 = p.rate1;
    const Z13 = p.bracket2Max;
    const Z14 = p.rate2;
    const Z15 = p.rate3;
    const Z17 = p.quickDed2;
    const Z18 = p.quickDed3;
    const Z19 = p.deductionSplit;
    const Z20 = p.surchargeDeductible;
    const Z21 = p.vatThreshold;

    const vatFactor = Z3 / (1 + Z3);
    const cityEff = Z4 * Z7;
    const allSurchargeEff = Z4 * Z7 + (Z5 + Z6) * Z7;

    // ① 免税档·无个税
    const c1 = 1;
    const b1 = 0;
    const min1 = 0;

    // ② 免税档·定额 800 元
    const c2 = 1 - Z12;
    const b2 = Z12 * Z9;
    const min2 = Z9;

    // ③ 征收档·定额 800 元（附加免征）
    const c3 = 1 - vatFactor * (1 + cityEff) - Z12 * (1 / (1 + Z3) - vatFactor * cityEff * Z20);
    const b3 = Z12 * Z9;
    const min3 = (1 - Z12) * Z21 + Z12 * Z9;

    // 20% 扣除·附加免征 应纳税所得额折算系数
    const taxableFactorExempt = (1 - Z10) / (1 + Z3) - vatFactor * cityEff * Z20;

    // ④ 征收档·20% 扣除·档一（附加免征）
    const c4 = 1 - vatFactor * (1 + cityEff) - Z12 * taxableFactorExempt;
    const b4 = 0;
    const min4 = c3 * Z19 * (1 + Z3) + b3;

    // ⑤ 征收档·20% 扣除·档二（附加免征）
    const c5 = 1 - vatFactor * (1 + cityEff) - Z14 * taxableFactorExempt;
    const b5 = Z17;
    const min5 = c5 * (Z11 / taxableFactorExempt) + Z17;

    // ⑥ 征收档·20% 扣除·档三（附加免征）
    const c6 = 1 - vatFactor * (1 + cityEff) - Z15 * taxableFactorExempt;
    const b6 = Z18;
    const min6 = c6 * (Z13 / taxableFactorExempt) + Z18;

    // ⑦ 征收档·20% 扣除·档三（附加未免征）
    const taxableFactorFull = (1 - Z10) / (1 + Z3) - vatFactor * allSurchargeEff * Z20;
    const c7 = 1 - vatFactor * (1 + allSurchargeEff) - Z15 * taxableFactorFull;
    const b7 = Z18;
    const min7 = c6 * Z8 * (1 + Z3) + Z18;

    return [
      { id: 1, name: '① 免税档·无个税（不含税未达起征点且收入不超 800 元）', shortName: '① 免税·无个税', c: c1, b: b1, minNet: min1 },
      { id: 2, name: '② 免税档·定额 800 元（不含税未达起征点）', shortName: '② 免税·定额800', c: c2, b: b2, minNet: min2 },
      { id: 3, name: '③ 征收档·定额 800 元（附加免征）', shortName: '③ 征收·定额800', c: c3, b: b3, minNet: min3 },
      { id: 4, name: '④ 征收档·20% 扣除·档一（附加免征）', shortName: '④ 征收·20%档一', c: c4, b: b4, minNet: min4 },
      { id: 5, name: '⑤ 征收档·20% 扣除·档二（附加免征）', shortName: '⑤ 征收·20%档二', c: c5, b: b5, minNet: min5 },
      { id: 6, name: '⑥ 征收档·20% 扣除·档三（附加免征）', shortName: '⑥ 征收·20%档三(免附加)', c: c6, b: b6, minNet: min6 },
      { id: 7, name: '⑦ 征收档·20% 扣除·档三（附加未免征）', shortName: '⑦ 征收·20%档三(征附加)', c: c7, b: b7, minNet: min7 }
    ];
  }

  /**
   * 对应 Excel LOOKUP(G, AB26:AB32, ...)
   */
  function lookupTier(netAmount, tiers) {
    let matched = tiers[0];
    for (let i = 0; i < tiers.length; i++) {
      if (netAmount + 1e-9 >= tiers[i].minNet) {
        matched = tiers[i];
      } else {
        break;
      }
    }
    return matched;
  }

  /**
   * 正算：已知含税开票金额 H，计算各项税费与税后到手金额
   */
  function calculateFromGross(grossInput, customParams, targetNetOptional) {
    const p = mergeParams(customParams);
    const H = grossInput > 0 ? round2(Number(grossInput)) : 0;

    if (H <= 0) {
      return {
        mode: targetNetOptional != null ? 'reverse' : 'forward',
        targetNet: targetNetOptional != null ? round2(Number(targetNetOptional)) : 0,
        grossInvoice: 0,       // H 还原含税开票金额
        exclVatIncome: 0,      // I 不含税收入
        vat: 0,                // J 扣缴增值税
        cityTax: 0,            // K 扣缴城建税
        eduSurcharge: 0,       // L 扣缴教育费附加
        localEduSurcharge: 0,  // M 扣缴地方教育附加
        surchargeTotal: 0,     // K+L+M 附加税费合计
        deductibleTax: 0,      // N 可扣除税费
        expenseDeduction: 0,   // 减除费用（800或20%）
        iitIncome: 0,          // O 个税收入额（减除费用后）
        taxableIncome: 0,      // P 应纳税所得额（O-N）
        taxRate: 0,            // Q 预扣率
        quickDeduction: 0,     // R 速算扣除数
        iit: 0,                // S 应扣个人所得税
        totalTaxWithheld: 0,   // J+K+L+M+S 代扣税费合计
        companyPaid: 0,        // T 公司实付金额
        netReceived: 0,        // U 个人净得金额
        netCheckDiff: 0,
        netCheckStatus: '',
        netCheckPass: true,
        invoiceCheckDiff: 0,
        invoiceCheckStatus: '',
        invoiceCheckPass: true,
        tier: null,
        vatExempt: true,
        surchargeExempt: true
      };
    }

    const vatExempt = H <= p.vatThreshold;
    const I = vatExempt ? round2(H) : round2(H / (1 + p.vatRate));
    const J = vatExempt ? 0 : round2((H / (1 + p.vatRate)) * p.vatRate);
    const K = J === 0 ? 0 : round2(J * p.cityTaxRate * p.halfDiscount);
    const surchargeExempt = J === 0 || I <= p.surchargeExemptThreshold;
    const L = surchargeExempt ? 0 : round2(J * p.eduSurchargeRate * p.halfDiscount);
    const M = surchargeExempt ? 0 : round2(J * p.localEduSurchargeRate * p.halfDiscount);
    const surchargeTotal = round2(K + L + M);
    const N = round2(surchargeTotal * p.surchargeDeductible);

    // O 列：不四舍五入参与后续 P、S 计算（与原 Excel 公式一致）
    const isFixedDeduction = I <= p.deductionSplit;
    const O_raw = isFixedDeduction ? Math.max(I - p.fixedDeduction, 0) : I * (1 - p.ratioDeduction);
    const expenseDeduction = isFixedDeduction ? round2(Math.min(I, p.fixedDeduction)) : round2(I * p.ratioDeduction);
    const P_raw = Math.max(O_raw - N, 0);

    let Q, R;
    if (P_raw <= p.bracket1Max) {
      Q = p.rate1;
      R = p.quickDed1;
    } else if (P_raw <= p.bracket2Max) {
      Q = p.rate2;
      R = p.quickDed2;
    } else {
      Q = p.rate3;
      R = p.quickDed3;
    }

    const S = P_raw === 0 ? 0 : round2(Math.max(P_raw * Q - R, 0));
    const T = round2(H - J - K - L - M - S);
    const U = T;
    const totalTaxWithheld = round2(J + K + L + M + S);

    const invoiceDiff = round2(I + J - H);
    const invoiceCheckPass = Math.abs(I + J - H) < 0.005;
    const invoiceCheckStatus = invoiceCheckPass ? '通过' : ('差异' + invoiceDiff.toFixed(2));

    let netCheckDiff = 0;
    let netCheckPass = true;
    let netCheckStatus = '通过';
    if (targetNetOptional != null && targetNetOptional > 0) {
      const targetNet = round2(Number(targetNetOptional));
      netCheckDiff = round2(U - targetNet);
      netCheckPass = Math.abs(U - targetNet) < 0.02;
      netCheckStatus = netCheckPass ? '通过' : ('差异' + netCheckDiff.toFixed(2));
    }

    // 匹配展示档位
    const tiers = buildTierTable(p);
    let tier;
    if (vatExempt) {
      tier = I <= p.fixedDeduction ? tiers[0] : tiers[1];
    } else if (isFixedDeduction) {
      tier = tiers[2];
    } else if (P_raw <= p.bracket1Max) {
      tier = tiers[3];
    } else if (P_raw <= p.bracket2Max) {
      tier = tiers[4];
    } else if (surchargeExempt) {
      tier = tiers[5];
    } else {
      tier = tiers[6];
    }

    return {
      mode: targetNetOptional != null ? 'reverse' : 'forward',
      targetNet: targetNetOptional != null ? round2(Number(targetNetOptional)) : U,
      grossInvoice: H,
      exclVatIncome: I,
      vat: J,
      cityTax: K,
      eduSurcharge: L,
      localEduSurcharge: M,
      surchargeTotal: surchargeTotal,
      deductibleTax: N,
      expenseDeduction: expenseDeduction,
      iitIncome: round2(O_raw),
      iitIncomeRaw: O_raw,
      taxableIncome: round2(P_raw),
      taxableIncomeRaw: P_raw,
      taxRate: Q,
      quickDeduction: R,
      iit: S,
      totalTaxWithheld: totalTaxWithheld,
      companyPaid: T,
      netReceived: U,
      netCheckDiff: netCheckDiff,
      netCheckStatus: netCheckStatus,
      netCheckPass: netCheckPass,
      invoiceCheckDiff: invoiceDiff,
      invoiceCheckStatus: invoiceCheckStatus,
      invoiceCheckPass: invoiceCheckPass,
      tier: tier,
      vatExempt: vatExempt,
      surchargeExempt: surchargeExempt,
      isFixedDeduction: isFixedDeduction
    };
  }

  /**
   * 反算（主口径）：已知约定税后到手金额 G，反推含税开票金额 H 及全套税费明细
   */
  function calculateFromNet(netInput, customParams) {
    const p = mergeParams(customParams);
    const G = netInput > 0 ? round2(Number(netInput)) : 0;
    if (G <= 0) {
      return calculateFromGross(0, p, 0);
    }
    const tiers = buildTierTable(p);
    const tier = lookupTier(G, tiers);
    const H = round2((G - tier.b) / tier.c);
    const result = calculateFromGross(H, p, G);
    result.tier = tier;
    return result;
  }

  /**
   * 批量台账按「身份证号码 + 姓名」去重合并汇总并计税
   * records: Array<{ name, idCard, phone, netAmount, account?, payType?, payStatus?, payDate?, remark? }>
   */
  function calculateBatch(records, customParams, options) {
    const p = mergeParams(customParams);
    const opts = Object.assign({ mergeByPerson: true, amountMode: 'net' }, options || {});

    const groupedMap = new Map();
    const rows = [];

    records.forEach((rec, idx) => {
      const name = String(rec.name || '').trim();
      const idCard = String(rec.idCard || '').trim();
      const phone = String(rec.phone || '').trim();
      const amount = Number(rec.amount != null ? rec.amount : rec.netAmount) || 0;
      if (!name && !idCard && amount <= 0) return;

      const key = opts.mergeByPerson ? (idCard + name) : ('__row_' + idx);
      if (groupedMap.has(key)) {
        const existing = groupedMap.get(key);
        existing.amount = round2(existing.amount + amount);
        existing.mergedCount += 1;
        if (!existing.phone && phone) existing.phone = phone;
        if (rec.remark) {
          existing.remark = existing.remark ? (existing.remark + '；' + rec.remark) : String(rec.remark);
        }
      } else {
        const item = {
          matchKey: idCard + name,
          name: name || '未命名专家',
          idCard: idCard,
          phone: phone,
          account: String(rec.account || '').trim(),
          payType: String(rec.payType || '').trim(),
          payStatus: String(rec.payStatus || '').trim(),
          payDate: String(rec.payDate || '').trim(),
          remark: String(rec.remark || '').trim(),
          amount: round2(amount),
          mergedCount: 1
        };
        groupedMap.set(key, item);
        rows.push(item);
      }
    });

    const calculatedRows = rows.map((item, idx) => {
      const calc = opts.amountMode === 'gross'
        ? calculateFromGross(item.amount, p)
        : calculateFromNet(item.amount, p);
      return Object.assign({ seq: idx + 1 }, item, { calc: calc });
    });

    const summary = {
      personCount: calculatedRows.length,
      rawRecordCount: records.filter(r => (r.name || r.idCard || Number(r.amount || r.netAmount) > 0)).length,
      targetNet: 0,
      grossInvoice: 0,
      exclVatIncome: 0,
      vat: 0,
      cityTax: 0,
      eduSurcharge: 0,
      localEduSurcharge: 0,
      surchargeTotal: 0,
      deductibleTax: 0,
      iitIncome: 0,
      taxableIncome: 0,
      iit: 0,
      totalTaxWithheld: 0,
      companyPaid: 0,
      netReceived: 0,
      allNetPass: true,
      allInvoicePass: true
    };

    calculatedRows.forEach(r => {
      const c = r.calc;
      summary.targetNet = round2(summary.targetNet + c.targetNet);
      summary.grossInvoice = round2(summary.grossInvoice + c.grossInvoice);
      summary.exclVatIncome = round2(summary.exclVatIncome + c.exclVatIncome);
      summary.vat = round2(summary.vat + c.vat);
      summary.cityTax = round2(summary.cityTax + c.cityTax);
      summary.eduSurcharge = round2(summary.eduSurcharge + c.eduSurcharge);
      summary.localEduSurcharge = round2(summary.localEduSurcharge + c.localEduSurcharge);
      summary.surchargeTotal = round2(summary.surchargeTotal + c.surchargeTotal);
      summary.deductibleTax = round2(summary.deductibleTax + c.deductibleTax);
      summary.iitIncome = round2(summary.iitIncome + c.iitIncome);
      summary.taxableIncome = round2(summary.taxableIncome + c.taxableIncome);
      summary.iit = round2(summary.iit + c.iit);
      summary.totalTaxWithheld = round2(summary.totalTaxWithheld + c.totalTaxWithheld);
      summary.companyPaid = round2(summary.companyPaid + c.companyPaid);
      summary.netReceived = round2(summary.netReceived + c.netReceived);
      if (!c.netCheckPass) summary.allNetPass = false;
      if (!c.invoiceCheckPass) summary.allInvoicePass = false;
    });

    const sumNetDiff = round2(summary.netReceived - summary.targetNet);
    summary.netCheckPass = summary.allNetPass && Math.abs(sumNetDiff) < 0.02;
    summary.netCheckStatus = summary.personCount === 0 ? '' : (summary.netCheckPass ? '通过' : ('差异' + sumNetDiff.toFixed(2)));

    const sumInvDiff = round2(summary.exclVatIncome + summary.vat - summary.grossInvoice);
    summary.invoiceCheckPass = summary.allInvoicePass && Math.abs(sumInvDiff) < 0.005;
    summary.invoiceCheckStatus = summary.personCount === 0 ? '' : (summary.invoiceCheckPass ? '通过' : ('差异' + sumInvDiff.toFixed(2)));

    return {
      rows: calculatedRows,
      summary: summary,
      tiers: buildTierTable(p),
      params: p
    };
  }

  return {
    DEFAULT_PARAMS,
    round2,
    mergeParams,
    buildTierTable,
    lookupTier,
    calculateFromNet,
    calculateFromGross,
    calculateBatch
  };
});
