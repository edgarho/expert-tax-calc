(function () {
  'use strict';

  const Engine = window.ExpertTaxEngine;

  // 应用状态
  const state = {
    params: Engine.mergeParams(),
    singleResult: null,
    singleMode: 'reverse', // 'reverse' (税后反推) | 'forward' (含税正算)
    rawRecords: [],
    batchResult: null,
    fileName: ''
  };

  // 参数元数据（对应 Y3:Z21）
  const PARAM_META = [
    { key: 'vatRate', label: '增值税征收率 (Z3)', unit: '%', scale: 100, step: 0.01 },
    { key: 'cityTaxRate', label: '城建税税率 (Z4)', unit: '%', scale: 100, step: 0.5 },
    { key: 'eduSurchargeRate', label: '教育费附加征收率 (Z5)', unit: '%', scale: 100, step: 0.5 },
    { key: 'localEduSurchargeRate', label: '地方教育附加 (Z6)', unit: '%', scale: 100, step: 0.5 },
    { key: 'halfDiscount', label: '六税两费减半系数 (Z7)', unit: '%', scale: 100, step: 5 },
    { key: 'surchargeExemptThreshold', label: '附加免征门槛 (Z8)', unit: '元', scale: 1, step: 1000 },
    { key: 'vatThreshold', label: '增值税按次起征点 (Z21)', unit: '元', scale: 1, step: 100 },
    { key: 'fixedDeduction', label: '定额减除费用 (Z9)', unit: '元', scale: 1, step: 100 },
    { key: 'deductionSplit', label: '减除费用分界 (Z19)', unit: '元', scale: 1, step: 500 },
    { key: 'ratioDeduction', label: '超4000元扣除比例 (Z10)', unit: '%', scale: 100, step: 1 },
    { key: 'surchargeDeductible', label: '附加税前扣除开关 (Z20)', unit: '1/0', scale: 1, step: 1, isSwitch: true },
    { key: 'bracket1Max', label: '预扣率档一上限 (Z11)', unit: '元', scale: 1, step: 1000 },
    { key: 'rate1', label: '档一预扣率 (Z12)', unit: '%', scale: 100, step: 1 },
    { key: 'bracket2Max', label: '预扣率档二上限 (Z13)', unit: '元', scale: 1, step: 1000 },
    { key: 'rate2', label: '档二预扣率 (Z14)', unit: '%', scale: 100, step: 1 },
    { key: 'rate3', label: '档三预扣率 (Z15)', unit: '%', scale: 100, step: 1 },
    { key: 'quickDed1', label: '档一速算扣除数 (Z16)', unit: '元', scale: 1, step: 100 },
    { key: 'quickDed2', label: '档二速算扣除数 (Z17)', unit: '元', scale: 1, step: 100 },
    { key: 'quickDed3', label: '档三速算扣除数 (Z18)', unit: '元', scale: 1, step: 100 }
  ];

  // 工具函数
  const $ = (id) => document.getElementById(id);

  function fmtMoney(val) {
    if (val == null || !Number.isFinite(val)) return '';
    return Number(val).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPlain(val) {
    if (val == null || !Number.isFinite(val)) return '';
    return Number(val).toFixed(2);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ======================== 渲染单笔测算 ========================
  function buildProcessHtml(r, personInfo) {
    if (!r || r.grossInvoice <= 0) {
      return '<p class="docs-hint">请输入金额并点击“计算”查看完整推导步骤与账务分录。</p>';
    }
    const p = state.params;
    const steps = [];

    if (r.mode === 'reverse' && r.tier) {
      steps.push({
        label: `1. 取档反推含税开票金额（${r.tier.shortName}）`,
        formula: `H = (${fmtPlain(r.targetNet)} − ${fmtPlain(r.tier.b)}) ÷ ${r.tier.c.toFixed(6)}`,
        val: `${fmtMoney(r.grossInvoice)} 元`
      });
    } else {
      steps.push({
        label: '1. 已知含税开票金额（正向计税）',
        formula: `H = ${fmtPlain(r.grossInvoice)} 元`,
        val: `${fmtMoney(r.grossInvoice)} 元`
      });
    }

    if (r.vatExempt) {
      steps.push({
        label: `2. 价税分离（未达按次起征点 ${p.vatThreshold} 元，免代扣增值税）`,
        formula: `不含税收入 I = H，增值税 J = 0.00`,
        val: `I = ${fmtMoney(r.exclVatIncome)} 元`
      });
    } else {
      steps.push({
        label: `2. 价税分离（增值税征收率 ${(p.vatRate * 100).toFixed(2)}%）`,
        formula: `I = ${fmtPlain(r.grossInvoice)} ÷ (1 + ${(p.vatRate * 100).toFixed(2)}%)；J = I × ${(p.vatRate * 100).toFixed(2)}%`,
        val: `I = ${fmtMoney(r.exclVatIncome)}，J = ${fmtMoney(r.vat)}`
      });
    }

    steps.push({
      label: '3. 代扣附加税费（城建税 + 教育费附加 + 地方教育附加）',
      formula: r.vat === 0
        ? '增值税为 0，附加税费同步为 0'
        : `城建 ${fmtPlain(r.cityTax)}（${(p.cityTaxRate * 100).toFixed(0)}%×减半），教育 ${fmtPlain(r.eduSurcharge)}，地方 ${fmtPlain(r.localEduSurcharge)}`,
      val: `${fmtMoney(r.surchargeTotal)} 元`
    });

    steps.push({
      label: '4. 计算个税收入额与应纳税所得额',
      formula: r.isFixedDeduction
        ? `收入额 O = max(${fmtPlain(r.exclVatIncome)} − ${p.fixedDeduction}, 0) = ${fmtPlain(r.iitIncome)}；所得额 P = O − ${fmtPlain(r.deductibleTax)}`
        : `收入额 O = ${fmtPlain(r.exclVatIncome)} × (1 − ${(p.ratioDeduction * 100).toFixed(0)}%) = ${fmtPlain(r.iitIncome)}；所得额 P = O − ${fmtPlain(r.deductibleTax)}`,
      val: `P = ${fmtMoney(r.taxableIncome)} 元`
    });

    steps.push({
      label: '5. 计算代扣个人所得税',
      formula: `S = ${fmtPlain(r.taxableIncome)} × ${(r.taxRate * 100).toFixed(0)}% − ${fmtPlain(r.quickDeduction)}`,
      val: `${fmtMoney(r.iit)} 元`
    });

    steps.push({
      label: '6. 公司实付 / 个人净得金额',
      formula: `T = ${fmtPlain(r.grossInvoice)} − ${fmtPlain(r.vat)} − ${fmtPlain(r.surchargeTotal)} − ${fmtPlain(r.iit)}`,
      val: `${fmtMoney(r.companyPaid)} 元`
    });

    const headerHtml = personInfo
      ? `<div style="margin-bottom:10px;font-size:13px;color:#595959;">
           <strong>${escapeHtml(personInfo.name)}</strong>
           ${personInfo.idCard ? ` · 身份证：${escapeHtml(personInfo.idCard)}` : ''}
           ${personInfo.phone ? ` · 电话：${escapeHtml(personInfo.phone)}` : ''}
           ${personInfo.mergedCount > 1 ? ` <span class="merge-badge">合并 ${personInfo.mergedCount} 笔</span>` : ''}
         </div>`
      : '';

    const stepsHtml = steps.map(s => `
      <li>
        <div>
          <div><strong>${escapeHtml(s.label)}</strong></div>
          <div class="step-formula">${escapeHtml(s.formula)}</div>
        </div>
        <div class="step-val">${escapeHtml(s.val)}</div>
      </li>
    `).join('');

    const voucherHtml = `
      <div class="voucher-box">
        <div><strong>参考账务分录（实务 5.4）：</strong></div>
        <div>借：业务费（专家费） <strong>${fmtMoney(r.grossInvoice)}</strong></div>
        <div>贷：银行存款 <strong>${fmtMoney(r.companyPaid)}</strong>
          ${r.vat > 0 ? ` ｜ 应交税费—代扣增值税 <strong>${fmtMoney(r.vat)}</strong>` : ''}
          ${r.surchargeTotal > 0 ? ` ｜ —代扣城建税及附加 <strong>${fmtMoney(r.surchargeTotal)}</strong>` : ''}
          ${r.iit > 0 ? ` ｜ —代扣个人所得税 <strong>${fmtMoney(r.iit)}</strong>` : ''}
        </div>
        <div style="margin-top:4px;color:#8c8c8c;">
          个税申报填报：收入栏填 <strong>${fmtMoney(r.exclVatIncome)}</strong>，允许扣除的税费栏填 <strong>${fmtMoney(r.deductibleTax)}</strong>；发票备注栏须载明“个人所得税由支付人依法扣缴”。
        </div>
      </div>
    `;

    return headerHtml + `<ul class="process-step-list">${stepsHtml}</ul>` + voucherHtml;
  }

  function renderSingleResult(r) {
    state.singleResult = r;

    if (!r || r.grossInvoice <= 0) {
      $('inputGross').value = '';
      $('outExclVat').value = '';
      $('outVat').value = '';
      $('outSurcharge').value = '';
      $('outDeduction').value = '';
      $('outTaxable').value = '';
      $('outRate').value = '';
      $('outQuickDed').value = '';
      $('outIit').value = '';
      $('outTotalTax').value = '';
      $('noteVat').textContent = '';
      $('noteSurcharge').textContent = '';
      $('noteDeduction').textContent = '';
      $('activeTierPill').hidden = true;
      $('singleVerifyBar').hidden = true;
      $('processContent').innerHTML = buildProcessHtml(null);
      renderTierTable();
      return;
    }

    $('inputGross').value = fmtPlain(r.grossInvoice);
    $('outExclVat').value = fmtMoney(r.exclVatIncome);
    $('outVat').value = fmtMoney(r.vat);
    $('outSurcharge').value = fmtMoney(r.surchargeTotal);
    $('outDeduction').value = fmtMoney(r.expenseDeduction);
    $('outTaxable').value = fmtMoney(r.taxableIncome);
    $('outRate').value = (r.taxRate * 100).toFixed(0);
    $('outQuickDed').value = fmtMoney(r.quickDeduction);
    $('outIit').value = fmtMoney(r.iit);
    $('outTotalTax').value = fmtMoney(r.totalTaxWithheld);

    $('noteVat').textContent = r.vatExempt
      ? `未达 ${state.params.vatThreshold} 元起征点（免代扣，仍须零申报）`
      : `征收率 ${(state.params.vatRate * 100).toFixed(2)}%`;

    $('noteSurcharge').textContent = r.vat === 0
      ? '随增值税免征'
      : `城建 ${fmtPlain(r.cityTax)} · 教育 ${fmtPlain(r.eduSurcharge)} · 地方 ${fmtPlain(r.localEduSurcharge)}`;

    $('noteDeduction').textContent = r.isFixedDeduction
      ? `定额减除 ${state.params.fixedDeduction} 元`
      : `按 ${(state.params.ratioDeduction * 100).toFixed(0)}% 比例减除`;

    if (r.tier) {
      $('activeTierPill').textContent = `适用档位：${r.tier.shortName}`;
      $('activeTierPill').hidden = false;
    }

    // 校验状态条
    const verifyBar = $('singleVerifyBar');
    verifyBar.hidden = false;
    const netBadge = $('verifyNetBadge');
    const invBadge = $('verifyInvBadge');
    if (r.mode === 'reverse') {
      netBadge.hidden = false;
      netBadge.className = 'verify-item ' + (r.netCheckPass ? 'pass' : 'fail');
      netBadge.textContent = `实际到账 ${fmtMoney(r.netReceived)} 元 · 还原校验：${r.netCheckStatus}`;
    } else {
      netBadge.hidden = true;
    }
    invBadge.className = 'verify-item ' + (r.invoiceCheckPass ? 'pass' : 'fail');
    invBadge.textContent = `开票勾稽：${r.invoiceCheckStatus}`;
    $('verifyNotice').textContent = r.mode === 'reverse'
      ? '当前模式：税后到手 → 反推含税开票'
      : '当前模式：含税开票 → 正算税后到手';

    $('processContent').innerHTML = buildProcessHtml(r);
    renderTierTable();
  }

  function runSingleFromNet() {
    const val = parseFloat($('inputNet').value);
    if (!Number.isFinite(val) || val <= 0) {
      renderSingleResult(null);
      return;
    }
    state.singleMode = 'reverse';
    const res = Engine.calculateFromNet(val, state.params);
    renderSingleResult(res);
  }

  function runSingleFromGross() {
    const val = parseFloat($('inputGross').value);
    if (!Number.isFinite(val) || val <= 0) {
      renderSingleResult(null);
      return;
    }
    state.singleMode = 'forward';
    const res = Engine.calculateFromGross(val, state.params);
    $('inputNet').value = fmtPlain(res.netReceived);
    renderSingleResult(res);
  }

  // ======================== 渲染七档系数表与参数区 ========================
  function renderTierTable() {
    const tiers = Engine.buildTierTable(state.params);
    const activeId = state.singleResult && state.singleResult.tier ? state.singleResult.tier.id : null;
    $('tierTableBody').innerHTML = tiers.map(t => `
      <tr class="${t.id === activeId ? 'active-tier-row' : ''}">
        <td>${escapeHtml(t.name)}</td>
        <td class="num">${t.c.toFixed(6)}</td>
        <td class="num">${fmtMoney(t.b)}</td>
        <td class="num">${fmtMoney(t.minNet)}</td>
      </tr>
    `).join('');
  }

  function renderParamsGrid() {
    const p = state.params;
    $('paramsGrid').innerHTML = PARAM_META.map(meta => {
      const displayVal = Number((p[meta.key] * meta.scale).toFixed(4));
      if (meta.isSwitch) {
        return `
          <div class="param-item">
            <label for="param_${meta.key}">${escapeHtml(meta.label)}</label>
            <div class="param-input-wrap">
              <select id="param_${meta.key}" data-key="${meta.key}" class="param-input">
                <option value="1" ${p[meta.key] === 1 ? 'selected' : ''}>1（可扣）</option>
                <option value="0" ${p[meta.key] === 0 ? 'selected' : ''}>0（不扣）</option>
              </select>
            </div>
          </div>
        `;
      }
      return `
        <div class="param-item">
          <label for="param_${meta.key}">${escapeHtml(meta.label)}</label>
          <div class="param-input-wrap">
            <input
              type="number"
              id="param_${meta.key}"
              data-key="${meta.key}"
              data-scale="${meta.scale}"
              class="param-input"
              value="${displayVal}"
              step="${meta.step}"
            />
            <span class="unit" style="min-width:14px;font-size:12px;">${meta.unit}</span>
          </div>
        </div>
      `;
    }).join('');

    // 绑定参数变更事件
    $('paramsGrid').querySelectorAll('[data-key]').forEach(el => {
      el.addEventListener('change', () => {
        const key = el.dataset.key;
        const scale = Number(el.dataset.scale || 1);
        const val = parseFloat(el.value);
        if (!Number.isFinite(val)) return;
        state.params[key] = val / scale;
        syncCityRateToggleUI();
        recalculateAll();
      });
    });
  }

  function syncCityRateToggleUI() {
    const rate = Number(state.params.cityTaxRate.toFixed(4));
    $('cityRateToggle').querySelectorAll('.seg-btn').forEach(btn => {
      const btnRate = parseFloat(btn.dataset.rate);
      btn.classList.toggle('active', Math.abs(btnRate - rate) < 1e-6);
    });
  }

  function recalculateAll() {
    renderTierTable();
    if (state.singleResult && state.singleResult.grossInvoice > 0) {
      if (state.singleMode === 'forward') {
        runSingleFromGross();
      } else {
        runSingleFromNet();
      }
    }
    if (state.rawRecords.length > 0) {
      recalcBatch();
    }
  }

  // ======================== 批量上传、解析与查询 ========================
  function parseWorkbookToRecords(workbook) {
    // 优先读取“台账贴入”工作表，其次读取包含数据的第一个工作表
    let targetSheetName = workbook.SheetNames.find(n => n.includes('台账贴入') || n.includes('台账'));
    if (!targetSheetName) {
      targetSheetName = workbook.SheetNames.find(n => !n.includes('说明')) || workbook.SheetNames[0];
    }
    const sheet = workbook.Sheets[targetSheetName];
    const matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    // 自动定位表头行（查找包含“姓名”和“金额/到手/开票”的行）
    let headerRowIdx = -1;
    let colMap = {};

    for (let r = 0; r < Math.min(matrix.length, 15); r++) {
      const row = matrix[r].map(c => String(c || '').replace(/\s+/g, ''));
      const nameIdx = row.findIndex(c => c.includes('专家姓名') || c === '姓名');
      const amountIdx = row.findIndex(c =>
        c.includes('税后到手') || c.includes('到手金额') || c.includes('约定税后') ||
        c.includes('含税开票') || c.includes('金额')
      );
      if (nameIdx !== -1 && amountIdx !== -1) {
        headerRowIdx = r;
        colMap = {
          name: nameIdx,
          idCard: row.findIndex(c => c.includes('身份证')),
          phone: row.findIndex(c => c.includes('电话') || c.includes('手机')),
          account: row.findIndex(c => c.includes('账户') || c.includes('卡号')),
          payType: row.findIndex(c => c.includes('支付类型')),
          payStatus: row.findIndex(c => c.includes('支付状态')),
          payDate: row.findIndex(c => c.includes('支付时间') || c.includes('日期')),
          amount: amountIdx,
          remark: row.findIndex(c => c.includes('情况说明') || c.includes('备注'))
        };
        break;
      }
    }

    if (headerRowIdx === -1) {
      throw new Error(`在工作表「${targetSheetName}」中未识别到“姓名”与“金额”表头列，请下载标准模板或检查列名。`);
    }

    const records = [];
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row || row.length === 0) continue;

      const name = String(row[colMap.name] || '').trim();
      // 跳过“合计”行
      const firstNonEmpty = row.map(c => String(c || '').trim()).find(Boolean) || '';
      if (name === '合计' || firstNonEmpty === '合计' || firstNonEmpty.startsWith('合计')) continue;

      const rawAmount = row[colMap.amount];
      const amount = typeof rawAmount === 'number'
        ? rawAmount
        : parseFloat(String(rawAmount || '').replace(/[,，￥¥\s]/g, ''));

      const idCard = colMap.idCard >= 0 ? String(row[colMap.idCard] || '').trim() : '';
      const phone = colMap.phone >= 0 ? String(row[colMap.phone] || '').trim() : '';
      const remark = colMap.remark >= 0 ? String(row[colMap.remark] || '').trim() : '';

      if (!name && !idCard && (!Number.isFinite(amount) || amount <= 0)) continue;
      if (!Number.isFinite(amount) || amount <= 0) continue;

      records.push({
        name: name,
        idCard: idCard,
        phone: phone,
        account: colMap.account >= 0 ? String(row[colMap.account] || '').trim() : '',
        payType: colMap.payType >= 0 ? String(row[colMap.payType] || '').trim() : '',
        payStatus: colMap.payStatus >= 0 ? String(row[colMap.payStatus] || '').trim() : '',
        payDate: colMap.payDate >= 0 ? String(row[colMap.payDate] || '').trim() : '',
        amount: amount,
        remark: remark
      });
    }

    return { sheetName: targetSheetName, records };
  }

  function handleFileUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = window.XLSX.read(data, { type: 'array' });
        const parsed = parseWorkbookToRecords(workbook);
        if (parsed.records.length === 0) {
          alert(`工作表「${parsed.sheetName}」中未找到有效的金额记录，请检查文件内容。`);
          return;
        }
        state.rawRecords = parsed.records;
        state.fileName = `${file.name}（工作表：${parsed.sheetName}）`;
        $('uploadFileStatus').textContent = `已导入：${state.fileName}，共 ${parsed.records.length} 笔明细`;
        recalcBatch();
      } catch (err) {
        alert('文件解析失败：' + (err.message || err));
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function recalcBatch() {
    const mergeByPerson = $('optMergeByPerson').checked;
    const amountMode = $('batchAmountMode').value;
    state.batchResult = Engine.calculateBatch(state.rawRecords, state.params, {
      mergeByPerson,
      amountMode
    });

    const badge = $('batchCountBadge');
    const count = state.batchResult.rows.length;
    badge.textContent = String(count);
    badge.hidden = count === 0;

    $('batchResultArea').hidden = count === 0;
    renderBatchKpi();
    renderBatchTable();
  }

  function renderBatchKpi() {
    if (!state.batchResult) return;
    const s = state.batchResult.summary;
    const cards = [
      { label: '汇总人数 / 原始笔数', value: `${s.personCount} 人`, sub: `共 ${s.rawRecordCount} 笔台账明细` },
      { label: '约定税后到手合计', value: fmtMoney(s.targetNet), sub: '元（个人净得口径）' },
      { label: '还原含税开票合计', value: fmtMoney(s.grossInvoice), sub: '元（通知专家开票总额）', primary: true },
      { label: '代扣增值税及附加', value: fmtMoney(Engine.round2(s.vat + s.surchargeTotal)), sub: `增值税 ${fmtMoney(s.vat)} + 附加 ${fmtMoney(s.surchargeTotal)}` },
      { label: '代扣个人所得税合计', value: fmtMoney(s.iit), sub: '元（次月15日内扣缴申报）' },
      { label: '总表校验状态', value: (s.netCheckPass && s.invoiceCheckPass) ? '全部通过' : '存在差异', sub: `还原：${s.netCheckStatus || '-'} ｜ 勾稽：${s.invoiceCheckStatus || '-'}` }
    ];

    $('batchKpiGrid').innerHTML = cards.map(c => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(c.label)}</div>
        <div class="kpi-value ${c.primary ? 'primary' : ''}">${escapeHtml(c.value)}</div>
        <div class="kpi-sub">${escapeHtml(c.sub)}</div>
      </div>
    `).join('');
  }

  function getFilteredBatchRows() {
    if (!state.batchResult) return [];
    const kw = ($('queryKeyword').value || '').trim().toLowerCase();
    const tierFilter = $('queryTier').value;
    const verifyFilter = $('queryVerify').value;

    return state.batchResult.rows.filter(r => {
      if (kw) {
        const hay = `${r.name} ${r.idCard} ${r.phone} ${r.remark}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      if (tierFilter && (!r.calc.tier || String(r.calc.tier.id) !== tierFilter)) {
        return false;
      }
      if (verifyFilter === 'pass' && !(r.calc.netCheckPass && r.calc.invoiceCheckPass)) {
        return false;
      }
      if (verifyFilter === 'fail' && (r.calc.netCheckPass && r.calc.invoiceCheckPass)) {
        return false;
      }
      return true;
    });
  }

  function renderBatchTable() {
    if (!state.batchResult) return;
    const filtered = getFilteredBatchRows();
    const s = state.batchResult.summary;

    $('queryMeta').textContent = `当前显示 ${filtered.length} / ${state.batchResult.rows.length} 位专家（点击行末“查看”可核对个人计算过程与账务分录）`;

    const summaryRowHtml = `
      <tr class="summary-row">
        <td class="sticky-col col-seq">合计</td>
        <td class="sticky-col col-name">${s.personCount} 人</td>
        <td>-</td>
        <td>-</td>
        <td class="num">${fmtMoney(s.targetNet)}</td>
        <td class="num" style="color:#1677ff;">${fmtMoney(s.grossInvoice)}</td>
        <td class="num">${fmtMoney(s.exclVatIncome)}</td>
        <td class="num">${fmtMoney(s.vat)}</td>
        <td class="num">${fmtMoney(s.cityTax)}</td>
        <td class="num">${fmtMoney(s.eduSurcharge)}</td>
        <td class="num">${fmtMoney(s.localEduSurcharge)}</td>
        <td class="num">${fmtMoney(s.deductibleTax)}</td>
        <td class="num">${fmtMoney(s.iitIncome)}</td>
        <td class="num">${fmtMoney(s.taxableIncome)}</td>
        <td class="num">-</td>
        <td class="num">-</td>
        <td class="num">${fmtMoney(s.iit)}</td>
        <td class="num">${fmtMoney(s.companyPaid)}</td>
        <td class="num">${fmtMoney(s.netReceived)}</td>
        <td><span class="status-tag ${s.netCheckPass ? 'pass' : 'fail'}">${escapeHtml(s.netCheckStatus)}</span></td>
        <td><span class="status-tag ${s.invoiceCheckPass ? 'pass' : 'fail'}">${escapeHtml(s.invoiceCheckStatus)}</span></td>
        <td>-</td>
        <td>-</td>
      </tr>
    `;

    const rowsHtml = filtered.map(r => {
      const c = r.calc;
      return `
        <tr>
          <td class="sticky-col col-seq">${r.seq}</td>
          <td class="sticky-col col-name">
            ${escapeHtml(r.name)}
            ${r.mergedCount > 1 ? `<span class="merge-badge">${r.mergedCount}笔</span>` : ''}
          </td>
          <td>${escapeHtml(r.idCard || '-')}</td>
          <td>${escapeHtml(r.phone || '-')}</td>
          <td class="num">${fmtMoney(c.targetNet)}</td>
          <td class="num" style="font-weight:600;color:#0958d9;">${fmtMoney(c.grossInvoice)}</td>
          <td class="num">${fmtMoney(c.exclVatIncome)}</td>
          <td class="num">${fmtMoney(c.vat)}</td>
          <td class="num">${fmtMoney(c.cityTax)}</td>
          <td class="num">${fmtMoney(c.eduSurcharge)}</td>
          <td class="num">${fmtMoney(c.localEduSurcharge)}</td>
          <td class="num">${fmtMoney(c.deductibleTax)}</td>
          <td class="num">${fmtMoney(c.iitIncome)}</td>
          <td class="num">${fmtMoney(c.taxableIncome)}</td>
          <td class="num">${(c.taxRate * 100).toFixed(0)}%</td>
          <td class="num">${fmtMoney(c.quickDeduction)}</td>
          <td class="num">${fmtMoney(c.iit)}</td>
          <td class="num">${fmtMoney(c.companyPaid)}</td>
          <td class="num">${fmtMoney(c.netReceived)}</td>
          <td><span class="status-tag ${c.netCheckPass ? 'pass' : 'fail'}">${escapeHtml(c.netCheckStatus)}</span></td>
          <td><span class="status-tag ${c.invoiceCheckPass ? 'pass' : 'fail'}">${escapeHtml(c.invoiceCheckStatus)}</span></td>
          <td>${escapeHtml(c.tier ? c.tier.shortName : '-')}</td>
          <td><button type="button" class="link-btn" data-seq="${r.seq}">查看</button></td>
        </tr>
      `;
    }).join('');

    $('batchTableBody').innerHTML = summaryRowHtml + (rowsHtml || `
      <tr><td colspan="23" style="text-align:center;color:#8c8c8c;padding:24px;">未查询到符合条件的记录</td></tr>
    `);

    $('batchTableBody').querySelectorAll('[data-seq]').forEach(btn => {
      btn.addEventListener('click', () => {
        const seq = Number(btn.dataset.seq);
        const row = state.batchResult.rows.find(x => x.seq === seq);
        if (!row) return;
        $('modalTitle').textContent = `${row.name} · 专家费计税明细与账务分录`;
        $('modalBody').innerHTML = buildProcessHtml(row.calc, row);
        $('detailModal').hidden = false;
      });
    });
  }

  // 下载标准台账模板
  function downloadTemplate() {
    const wb = window.XLSX.utils.book_new();
    const aoa = [
      ['专家费台账（税后到手金额口径）', '', '', '', '', '', '', '', '', ''],
      ['序号', '专家姓名', '专家身份证号码', '联系电话', '收款账户', '支付类型', '支付状态', '支付时间', '税后到手金额（约定）', '情况说明'],
      [1, '张明', '110101198001011234', '13800138001', '', '专家评审费', '待支付', '2026-12-28', 6000.00, '评审费（测试示例）'],
      [2, '李华', '310101198505052345', '13900139002', '', '专家授课费', '待支付', '2026-12-28', 1000.00, '授课费（跨起征点示例）'],
      [3, '王芳', '440101199008083456', '13700137003', '', '专家咨询费', '待支付', '2026-12-28', 800.00, '小额评审费（免增值税个税）']
    ];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 8 }, { wch: 12 }, { wch: 22 }, { wch: 15 }, { wch: 20 },
      { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 20 }, { wch: 26 }
    ];
    window.XLSX.utils.book_append_sheet(wb, ws, '台账贴入');
    window.XLSX.writeFile(wb, '专家费台账标准模板.xlsx');
  }

  // 导出计税结果
  function buildExportRows() {
    const rows = getFilteredBatchRows();
    const s = state.batchResult.summary;
    const header = [
      '序号', '专家姓名', '身份证号码', '联系电话', '约定税后到手金额（元）',
      '还原含税开票金额', '不含税收入', '扣缴增值税', '扣缴城建税',
      '扣缴教育费附加', '扣缴地方教育附加', '可扣除税费', '个税收入额',
      '应纳税所得额', '预扣率', '速算扣除数', '应扣个人所得税',
      '公司实付金额', '个人净得金额', '还原校验', '开票金额勾稽', '适用档位'
    ];
    const data = [
      header,
      [
        '合计', `${s.personCount}人`, '', '', s.targetNet,
        s.grossInvoice, s.exclVatIncome, s.vat, s.cityTax,
        s.eduSurcharge, s.localEduSurcharge, s.deductibleTax, s.iitIncome,
        s.taxableIncome, '', '', s.iit,
        s.companyPaid, s.netReceived, s.netCheckStatus, s.invoiceCheckStatus, ''
      ]
    ];
    rows.forEach(r => {
      const c = r.calc;
      data.push([
        r.seq, r.name, r.idCard, r.phone, c.targetNet,
        c.grossInvoice, c.exclVatIncome, c.vat, c.cityTax,
        c.eduSurcharge, c.localEduSurcharge, c.deductibleTax, c.iitIncome,
        c.taxableIncome, `${(c.taxRate * 100).toFixed(0)}%`, c.quickDeduction, c.iit,
        c.companyPaid, c.netReceived, c.netCheckStatus, c.invoiceCheckStatus,
        c.tier ? c.tier.shortName : ''
      ]);
    });
    return data;
  }

  function exportXlsx() {
    if (!state.batchResult || state.batchResult.rows.length === 0) return;
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet(buildExportRows());
    window.XLSX.utils.book_append_sheet(wb, ws, '计税表');
    window.XLSX.writeFile(wb, '专家费还原计税结果表.xlsx');
  }

  function exportCsv() {
    if (!state.batchResult || state.batchResult.rows.length === 0) return;
    const rows = buildExportRows();
    const csv = '\uFEFF' + rows.map(r => r.map(cell => {
      const s = String(cell == null ? '' : cell);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '专家费还原计税结果表.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function loadSampleBatch() {
    state.rawRecords = [
      { name: '阿文', idCard: '110101198001011111', phone: '13800138001', amount: 1000, remark: '原表默认示例' },
      { name: '张教授', idCard: '110101197506152222', phone: '13800138002', amount: 4000, remark: '课程评审费（第一笔）' },
      { name: '张教授', idCard: '110101197506152222', phone: '13800138002', amount: 2000, remark: '课程评审费（第二笔，自动合并为6000）' },
      { name: '李研究员', idCard: '310101198203203333', phone: '13900139003', amount: 800, remark: '小额论证费（未达起征点）' },
      { name: '王主任', idCard: '440101197811094444', phone: '13700137004', amount: 900, remark: '档位②免增值税示例' },
      { name: '赵专家', idCard: '330101197209125555', phone: '13600136005', amount: 25000, remark: '档位⑤ 30% 预扣率示例' },
      { name: '陈院士', idCard: '110108196504186666', phone: '13500135006', amount: 80000, remark: '档位⑦ 附加未免征示例' }
    ];
    state.fileName = '内置 7 档全覆盖示例台账';
    $('uploadFileStatus').textContent = `已加载：${state.fileName}（7 笔明细，含同人合并）`;
    recalcBatch();
  }

  // ======================== 事件绑定与初始化 ========================
  function bindEvents() {
    // 主标签切换
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(b => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', String(b === btn));
        });
        $('panelSingle').hidden = target !== 'single';
        $('panelBatch').hidden = target !== 'batch';
        $('pageWrapper').classList.toggle('wide-mode', target === 'batch');
      });
    });

    // 城建税快切
    $('cityRateToggle').querySelectorAll('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.params.cityTaxRate = parseFloat(btn.dataset.rate);
        syncCityRateToggleUI();
        const inputEl = $('param_cityTaxRate');
        if (inputEl) inputEl.value = (state.params.cityTaxRate * 100).toFixed(0);
        recalculateAll();
      });
    });

    // 单笔测算按钮
    $('btnCalcNet').addEventListener('click', runSingleFromNet);
    $('btnCalcGross').addEventListener('click', runSingleFromGross);

    $('inputNet').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSingleFromNet();
    });
    $('inputGross').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSingleFromGross();
    });

    $('btnReset').addEventListener('click', () => {
      $('inputNet').value = '';
      renderSingleResult(null);
      $('inputNet').focus();
    });

    document.querySelectorAll('.preset-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        $('inputNet').value = chip.dataset.net;
        runSingleFromNet();
      });
    });

    // 详细计算过程折叠
    $('btnToggleProcess').addEventListener('click', () => {
      const drawer = $('processDrawer');
      drawer.hidden = !drawer.hidden;
      $('btnToggleProcess').textContent = drawer.hidden ? '查看详细计算过程 >' : '收起详细计算过程 ∨';
    });

    // 底部说明折叠
    $('btnToggleDocs').addEventListener('click', () => {
      const card = $('docsCard');
      card.hidden = !card.hidden;
      $('docsCaret').textContent = card.hidden ? '▾' : '▴';
    });

    // 底部说明子 Tab
    document.querySelectorAll('.docs-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.doc;
        document.querySelectorAll('.docs-tab').forEach(b => b.classList.toggle('active', b === btn));
        $('docTiers').hidden = key !== 'tiers';
        $('docParams').hidden = key !== 'params';
        $('docPolicy').hidden = key !== 'policy';
      });
    });

    $('btnResetParams').addEventListener('click', () => {
      state.params = Engine.mergeParams();
      syncCityRateToggleUI();
      renderParamsGrid();
      recalculateAll();
    });

    // 批量上传
    const uploadZone = $('uploadZone');
    const fileInput = $('fileInput');
    $('btnPickFile').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        handleFileUpload(e.target.files[0]);
        fileInput.value = '';
      }
    });

    uploadZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      uploadZone.classList.add('dragover');
    });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
    uploadZone.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadZone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleFileUpload(e.dataTransfer.files[0]);
      }
    });

    $('btnDownloadTemplate').addEventListener('click', downloadTemplate);
    $('btnLoadSample').addEventListener('click', loadSampleBatch);
    $('btnClearBatch').addEventListener('click', () => {
      state.rawRecords = [];
      state.batchResult = null;
      state.fileName = '';
      $('uploadFileStatus').textContent = '';
      $('batchResultArea').hidden = true;
      $('batchCountBadge').hidden = true;
    });

    $('optMergeByPerson').addEventListener('change', () => {
      if (state.rawRecords.length > 0) recalcBatch();
    });
    $('batchAmountMode').addEventListener('change', () => {
      if (state.rawRecords.length > 0) recalcBatch();
    });

    $('queryKeyword').addEventListener('input', renderBatchTable);
    $('queryTier').addEventListener('change', renderBatchTable);
    $('queryVerify').addEventListener('change', renderBatchTable);

    $('btnExportXlsx').addEventListener('click', exportXlsx);
    $('btnExportCsv').addEventListener('click', exportCsv);

    // 弹窗关闭
    $('btnCloseModal').addEventListener('click', () => { $('detailModal').hidden = true; });
    $('detailModal').addEventListener('click', (e) => {
      if (e.target === $('detailModal')) $('detailModal').hidden = true;
    });
  }

  // 初始化
  renderParamsGrid();
  renderTierTable();
  bindEvents();
})();
