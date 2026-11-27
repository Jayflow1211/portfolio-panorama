/* ACE local-only snapshot renderer. Unknown is em dash. No demo fallback. */
(function () {
  const ps = window.PP_PRIVATE_SNAPSHOT;
  if (!ps) {
    document.getElementById('banner').textContent = '缺少 privateSnapshot.js';
    return;
  }

  const state = {
    view: ps.emptyView('disconnected'),
    holdPage: 1,
    txPage: 1
  };

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function isLocalHost() {
    const h = location.hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
  }

  function fmtMoney(m) {
    if (!m || m.status !== 'ok' || m.value == null || !ps.isFiniteNumber(Number(m.value))) {
      return { text: '—', na: true, reason: (m && m.reason) || '' };
    }
    const n = Number(m.value);
    const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { text: (n < 0 ? '-$' : '$') + abs, na: false, reason: m.reason || '' };
  }

  function fmtNum(n) {
    if (!ps.isFiniteNumber(n)) return '—';
    return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
  }

  function fmtPctMetric(m) {
    if (!m || m.status !== 'ok' || m.value == null || !ps.isFiniteNumber(Number(m.value))) {
      return { text: '—', na: true, reason: (m && m.reason) || '' };
    }
    const n = Number(m.value) * 100;
    return { text: n.toFixed(1) + '%', na: false, reason: m.reason || '' };
  }

  function setText(id, text, na) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('na', !!na);
  }

  function setReason(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text || '';
  }

  function metricLine(m, prefix) {
    const f = fmtMoney(m);
    return { text: (prefix || '') + f.text, na: f.na, reason: f.reason };
  }

  function renderBanner(view) {
    const el = document.getElementById('banner');
    const st = document.getElementById('load-status');
    if (!view.connected) {
      el.className = 'banner off';
      const errs = (view.validation && view.validation.errors) || [];
      const extra = errs.length ? ' 校验失败：' + errs.map((e) => e.code).join(', ') : '';
      el.innerHTML = '公开页面不会加载私有持仓。当前<strong>未连接</strong>。在仓库根目录用本地静态服务打开本页，或选择已去凭据的 JSON。' + esc(extra);
      if (st) st.textContent = '未连接';
      return;
    }
    el.className = 'banner on';
    const kind = view.synthetic ? 'SYNTHETIC 夹具' : '本地私有快照';
    el.innerHTML = esc(kind) + ' · 不上传 · 持仓 ' + view.counts.holdings + ' · 交易 ' + view.counts.transactions + ' · 证券 ' + view.counts.securities + (view.verified ? '' : ' · verified=false');
    if (st) st.textContent = view.synthetic ? '已加载 SYNTHETIC' : '已加载本地快照';
  }

  function renderRecon(view) {
    const el = document.getElementById('recon');
    if (!view.connected) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const r = view.recon;
    const f = fmtMoney(view.metrics.recon_holdings_minus_balance);
    el.textContent = '对账 ' + (r.status || 'unknown') + ' · 残差（持仓合计 − 来源余额）' + (r.residual_present ? ' 已提供，不凑入净值' : ' 缺失') + (f.na ? '' : '') + (r.note ? ' · ' + r.note : '');
  }

  function renderHoldings(view) {
    const body = document.getElementById('hold-body');
    const counts = document.getElementById('hold-counts');
    const pager = document.getElementById('hold-pager');
    if (counts) {
      const t = view.counts.holding_types || {};
      counts.textContent = view.counts.holdings + ' 行 · 股 ' + (t.equity || 0) + ' · ETF ' + (t.etf || 0) + ' · 现金 ' + (t.cash || 0) + ' · 衍生 ' + (t.derivative || 0);
    }
    if (!view.connected || !view.holdings.length) {
      body.innerHTML = '<tr><td colspan="9" class="na">' + (view.connected ? '无持仓行。' : '未连接，无持仓可显示。') + '</td></tr>';
      pager.hidden = true;
      return;
    }
    const slice = ps.pageSlice(view.holdings, state.holdPage, view.page.holdings_page_size);
    state.holdPage = slice.page;
    body.innerHTML = slice.rows.map((h) => {
      const unitNote = h.units_confirmed ? '' : '<div class="unit-note">单位未证实</div>';
      const zero = h.zero_mv ? '<div class="unit-note">市值 0 · 状态未知，不视为到期</div>' : '';
      const srcCost = h.source_cost_basis && h.source_cost_basis.status === 'ok'
        ? (esc(fmtNum(h.source_cost_basis.value)) + '<div class="unit-note">' + (h.source_cost_basis.semantics_confirmed ? '已声明总成本' : '语义未确认') + '</div>')
        : '—';
      const eqShare = fmtPctMetric(h.equity_subset_share);
      const navShare = fmtPctMetric(h.nav_share_provisional);
      const conc = '<div>' + (eqShare.na ? '—' : esc(eqShare.text) + ' 普通股子集') + '</div>' +
        '<div class="unit-note">' + (navShare.na ? '来源余额 —' : esc(navShare.text) + '* 来源余额暂定') + '</div>';
      const certUsd = h.certified_unrealized_usd || h.unrealized;
      const certPct = h.certified_unrealized_pct;
      const usdLine = fmtMoney(certUsd);
      const pctLine = fmtPctMetric(certPct);
      return '<tr>' +
        '<td class="' + (h.security_type === 'derivative' ? 'opt' : 'sym') + '">' + esc(h.label) + unitNote + zero + '</td>' +
        '<td>' + esc(fmtNum(h.quantity)) + '</td>' +
        '<td>' + srcCost + '</td>' +
        '<td>' + esc(fmtNum(h.price)) + '</td>' +
        '<td>' + esc(fmtNum(h.value)) + '</td>' +
        '<td>' + conc + '</td>' +
        '<td class="' + (usdLine.na ? 'na' : '') + '">' + esc(usdLine.text) + '<span class="reason">' + esc(usdLine.reason) + '</span></td>' +
        '<td class="' + (pctLine.na ? 'na' : '') + '">' + esc(pctLine.text) + '<span class="reason">' + esc(pctLine.reason) + '</span></td>' +
        '<td class="na">—<span class="reason">' + esc(h.day_pl.reason) + '</span></td>' +
        '</tr>';
    }).join('');
    pager.hidden = slice.pages <= 1;
    document.getElementById('hold-page-label').textContent = slice.page + ' / ' + slice.pages;
    document.getElementById('hold-prev').disabled = slice.page <= 1;
    document.getElementById('hold-next').disabled = slice.page >= slice.pages;
  }

  function renderTx(view) {
    const body = document.getElementById('tx-body');
    const win = document.getElementById('tx-window');
    const pager = document.getElementById('tx-pager');
    const c = view.coverage;
    if (win) {
      win.textContent = (c.actual_from && c.actual_to)
        ? ('实际 ' + c.actual_from + ' → ' + c.actual_to + (c.is_full_history ? '' : ' · 非全历史') + ' · 请求 ' + (c.request_from || '—') + ' → ' + (c.request_to || '—'))
        : '无日期';
    }
    if (!view.connected || !view.transactions.length) {
      body.innerHTML = '<tr><td colspan="6" class="na">' + (view.connected ? '窗口内无交易。' : '未连接。') + '</td></tr>';
      pager.hidden = true;
      return;
    }
    const slice = ps.pageSlice(view.transactions, state.txPage, view.page.transactions_page_size);
    state.txPage = slice.page;
    body.innerHTML = slice.rows.map((t) => {
      const fee = t.fees_included_in_amount == null ? '未知是否已含' : String(t.fees_included_in_amount);
      return '<tr><td>' + esc(t.date || '—') + '</td><td>' + esc(t.type || '—') + '</td><td>' + esc(t.ticker || '—') +
        '</td><td>' + esc(fmtNum(t.quantity)) + '</td><td class="na">' + esc(fee) + '</td><td class="na">—<span class="reason">' +
        esc(t.realized_pnl.reason) + '</span></td></tr>';
    }).join('');
    pager.hidden = slice.pages <= 1;
    document.getElementById('tx-page-label').textContent = slice.page + ' / ' + slice.pages;
    document.getElementById('tx-prev').disabled = slice.page <= 1;
    document.getElementById('tx-next').disabled = slice.page >= slice.pages;
  }

  function renderTypes(view) {
    const el = document.getElementById('type-rows');
    const t = view.counts.holding_types || {};
    if (!view.connected) {
      el.className = 'empty-block';
      el.textContent = '未连接。';
      return;
    }
    el.className = '';
    const keys = Object.keys(t);
    el.innerHTML = keys.map((k) => {
      return '<div class="sk"><div><div class="n">' + esc(k) + '</div></div><div></div><div class="tot">' + t[k] + '</div></div>';
    }).join('') || '<div class="empty-block">无类型计数</div>';
  }

  function renderExposure(view) {
    const el = document.getElementById('exposure-panel');
    if (!el) return;
    if (!view.connected || !view.exposure) {
      el.innerHTML = '<div class="empty-block">未连接。</div>';
      return;
    }
    const e = view.exposure;
    const row = (label, m, extra) => {
      const money = m && m.unit === 'ratio' ? fmtPctMetric(m) : fmtMoney(m);
      return '<div class="sk"><div><div class="n">' + esc(label) + '</div><div class="meta">' + esc((m && m.reason) || '') + '</div></div><div></div><div class="tot ' + (money.na ? 'na' : '') + '">' + esc(money.text) + (extra || '') + '</div></div>';
    };
    el.innerHTML =
      row('标记市值净额 ΣV（含现金）', e.marked_signed_all) +
      row('标记市值绝对值 Σ|V|（含现金）', e.marked_abs_all) +
      row('非现金标记净额', e.marked_signed_non_cash) +
      row('非现金标记绝对值', e.marked_abs_non_cash) +
      row('普通股子集市值（' + e.equity_subset_n + ' 只，分母=该子集）', e.equity_subset_marked_value) +
      row('普通股子集 Top1', e.equity_subset_top1_share) +
      row('普通股子集 Top2', e.equity_subset_top2_share) +
      row('期权名义 / 行权现金', e.notional) +
      row('账户最大风险', e.theoretical_max_loss) +
      row('压力情景损失', e.stress_loss) +
      '<p class="sub">以上是来源 institution_value 重算，不是最大损失、名义本金或保证金。空头股 ' + e.short_equity_n + ' · 符号解析空头 call ' + e.parsed_short_call_n + '（未观察到不等于风险有限）。不额外 ×100。</p>';
  }

  function renderStyle(view) {
    const el = document.getElementById('style-facts');
    const banned = document.getElementById('style-null');
    if (!el) return;
    if (!view.connected || !view.style) {
      el.textContent = '未连接。';
      if (banned) banned.textContent = '无行业/估值/希腊字母，不生成成长价值或激进保守标签。';
      return;
    }
    const s = view.style;
    const t = s.holding_types || {};
    const tx = s.transaction_types || {};
    el.innerHTML =
      '<li>资产类型 股 ' + (t.equity || 0) + ' · ETF ' + (t.etf || 0) + ' · 现金 ' + (t.cash || 0) + ' · 衍生 ' + (t.derivative || 0) + '</li>' +
      '<li>方向 普通股多 ' + s.equity_positive_quantity + ' / 空 ' + s.equity_negative_quantity + ' · 衍生多 ' + s.derivative_positive_quantity + ' / 空 ' + s.derivative_negative_quantity + '</li>' +
      '<li>符号解析权利 ' + esc(JSON.stringify(s.parsed_option_rights || {})) + '（' + esc(s.parsed_option_rights_source) + '）</li>' +
      '<li>窗口交易 buy ' + (tx.buy || 0) + ' / sell ' + (tx.sell || 0) + ' · 活跃日期 ' + s.active_dates_in_returned_window + ' · 非全历史</li>';
    if (banned) {
      banned.textContent = '成长/价值、行业、激进/保守：' + (s.growth_value && s.growth_value.reason) + '。不从股票名推断。';
    }
  }

  function renderRequired(view) {
    const el = document.getElementById('required-fields');
    if (!el) return;
    const rows = view.required_fields || [];
    if (!view.connected) {
      el.innerHTML = '<li>未连接。</li>';
      return;
    }
    el.innerHTML = rows.map((r) => {
      return '<li><b>' + esc(r.metric) + '</b> ← ' + esc((r.fields || []).join(', ')) + (r.note ? ' · ' + esc(r.note) : '') + '</li>';
    }).join('');
  }

  function renderPortrait(view) {
    const lead = document.getElementById('portrait-lead');
    const gaps = document.getElementById('gap-list');
    const nulls = document.getElementById('null-list');
    const oks = document.getElementById('ok-list');
    if (!view.connected) {
      lead.textContent = '无完整历史、日净值与现金流时，不生成交易者结论。未连接。';
      oks.innerHTML = '<li>来源持仓行与交易计数</li>';
      nulls.innerHTML = '<li>TWR / XIRR / 回撤 / 基准 / 日盈亏</li>';
      gaps.innerHTML = '<li>等待本地快照</li>';
      return;
    }
    lead.textContent = 'verified=' + view.verified + ' · 全历史=' + view.coverage.is_full_history + ' · 审计交叉 ' + ((view.quality.audit_cross_check && view.quality.audit_cross_check.compared) || 0) + ' 项 mismatch=' + ((view.quality.audit_cross_check && view.quality.audit_cross_check.mismatches) || 0) + ' · 异常行 ' + view.quality.anomaly_count + '（乘数未证实）。';
    oks.innerHTML = '<li>持仓 ' + view.counts.holdings + '</li><li>交易 ' + view.counts.transactions + '</li><li>证券 ' + view.counts.securities + '</li><li>标记市值 gross/net 与普通股子集集中度（独立重算）</li>';
    nulls.innerHTML = '<li>已认证未实现 / 累计总回报</li><li>TWR / XIRR / 回撤 / 基准</li><li>账户最大风险 / 名义本金 / 日盈亏</li>';
    const items = (view.quality.unavailable || []).map((u) => '<li>' + esc(u) + '</li>');
    gaps.innerHTML = items.join('') || '<li>无质量列表</li>';
  }

  function applyMetric(id, m, prefix) {
    const line = metricLine(m, prefix);
    setText(id, line.text, line.na);
    return line;
  }

  function render(view) {
    state.view = view;
    renderBanner(view);
    renderRecon(view);
    const asof = view.as_of.observed_at || '时点未知';
    setText('updated-label', view.connected ? asof : '未连接', !view.connected);
    setText('kicker', view.synthetic ? 'SYNTHETIC · 非实盘' : (view.connected ? '本地私有 · IB-US' : '本地私有 · 未连接'), false);
    document.getElementById('today-sub').textContent = view.connected
      ? ('观察 ' + asof + ' · 余额/持仓 as-of 未知 · 连接更新时间不是估值时间 · 省略 date_from 与滚动窗口返回同一区间则不能称全历史')
      : '持仓来自本地私有快照；无快照时不显示数字。';
    const conn = document.getElementById('conn-asof');
    if (conn) {
      conn.textContent = view.connected
        ? ('连接记录更新 ' + (view.as_of.source_metadata_updated_at || '未知') + ' · ' + (view.as_of.source_metadata_updated_at_meaning || '不是估值时间'))
        : '';
    }
    const qel = document.getElementById('query-probes');
    if (qel) {
      const qs = (view.coverage && view.coverage.queries) || [];
      qel.textContent = qs.length
        ? (qs.map((p) => (p.label || 'query') + ' ' + (p.date_from || 'date_from省略') + '→' + (p.date_to || '—') + ' 返回 ' + (p.actual_from || '—') + '–' + (p.actual_to || '—') + ' 页=' + p.pages + ' cursor_null=' + p.final_cursor_is_null).join(' · ') + (view.coverage.expanded_query_same_window ? ' · 两次返回窗口相同，非全历史' : ''))
        : (view.connected ? ('实际 ' + (view.coverage.actual_from || '—') + ' → ' + (view.coverage.actual_to || '—')) : '');
    }

    const nav = applyMetric('nav-value', view.metrics.source_balance);
    setText('nav-asof', view.as_of.balance_as_of || '未知', true);
    setReason('nav-reason', nav.reason);
    applyMetric('twr-inception', view.metrics.twr_inception);
    setText('twr-annualized', '年化 —', true);
    setReason('twr-reason', view.metrics.twr_inception.reason);
    applyMetric('twr-ytd', view.metrics.twr_ytd);
    setText('dd-ytd', '回撤 —', true);
    setReason('twr-ytd-reason', view.metrics.twr_ytd.reason);
    applyMetric('day-pl', view.metrics.day_pl);
    setText('unreal', '浮动 —', true);
    setReason('day-pl-reason', view.metrics.day_pl.reason);

    applyMetric('cash-value', view.metrics.cash_holding_value);
    setReason('cash-reason', view.metrics.cash_holding_value.reason || '');
    applyMetric('assign-cash', view.metrics.assignment_cash_short_puts);
    setReason('assign-reason', view.metrics.assignment_cash_short_puts.reason);
    applyMetric('recon-value', view.metrics.recon_holdings_minus_balance);

    applyMetric('kpi-realized', view.metrics.realized_account);
    setReason('kpi-realized-r', view.metrics.realized_account.reason);
    setText('kpi-tx', view.connected ? String(view.counts.transactions) : '—', !view.connected);
    const c = view.coverage;
    setReason('kpi-tx-r', c.actual_from ? (c.actual_from + ' → ' + c.actual_to) : '无窗口');
    applyMetric('kpi-xirr', view.metrics.xirr_inception);
    setReason('kpi-xirr-r', view.metrics.xirr_inception.reason);
    applyMetric('kpi-bench', view.metrics.benchmark_qqq);
    setReason('kpi-bench-r', view.metrics.benchmark_qqq.reason);

    document.getElementById('yr-line').innerHTML = view.connected
      ? '<span class="na">无年度 TWR（nav_history_incomplete）</span>'
      : '<span class="na">无年度 TWR</span>';
    const lev = document.getElementById('lev-summary');
    if (lev) lev.textContent = '标记市值可算；账户最大风险不可用（' + (view.metrics.theoretical_max_loss && view.metrics.theoretical_max_loss.reason) + '）。杠杆/融资仍缺乘数与核实净值。';
    const pnlEmpty = document.getElementById('pnl-empty');
    if (pnlEmpty) {
      const nEq = (view.counts.holding_types && view.counts.holding_types.equity) || 0;
      pnlEmpty.textContent = view.connected
        ? ('普通股 ' + nEq + ' 只：已认证未实现 / 累计总回报均为空（cost_basis_semantics_unconfirmed / equity_return_history_incomplete）。不按条件候选排序，不把期权市值变动算作正股收益。')
        : '无已实现盈亏序列，不生成排行。';
    }
    applyMetric('kpi-stock-unreal', view.metrics.stock_unrealized_account);
    setReason('kpi-stock-unreal-r', view.metrics.stock_unrealized_account && view.metrics.stock_unrealized_account.reason);
    applyMetric('kpi-total-ret', view.metrics.cumulative_total_return);
    setReason('kpi-total-ret-r', view.metrics.cumulative_total_return && view.metrics.cumulative_total_return.reason);

    renderHoldings(view);
    renderTx(view);
    renderTypes(view);
    renderExposure(view);
    renderStyle(view);
    renderRequired(view);
    renderPortrait(view);
  }

  function applyDoc(doc) {
    state.holdPage = 1;
    state.txPage = 1;
    render(ps.load(doc));
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    return res.json();
  }

  async function boot() {
    render(state.view);
    const params = new URLSearchParams(location.search);
    const source = params.get('source') || (isLocalHost() ? 'local' : 'none');
    if (source === 'none') return;
    if (source === 'synthetic') {
      if (!isLocalHost()) return;
      try {
        applyDoc(await fetchJson('../tests/fixtures/synthetic-ib-snapshot.json'));
      } catch (err) {
        render(ps.emptyView('synthetic_fetch_failed'));
      }
      return;
    }
    if (source === 'local' && isLocalHost()) {
      const urls = ['../private/ib/ace-test-input-current.json', '../private/ib/latest.view.json'];
      let loaded = false;
      for (let i = 0; i < urls.length; i++) {
        try {
          applyDoc(await fetchJson(urls[i]));
          loaded = true;
          break;
        } catch (err) { /* next candidate */ }
      }
      if (!loaded) render(ps.emptyView('local_snapshot_missing'));
    }
  }

  document.getElementById('file-input').addEventListener('change', function (e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        applyDoc(JSON.parse(String(reader.result)));
      } catch (err) {
        render(ps.emptyView('json_parse_failed'));
      }
    };
    reader.readAsText(file);
  });

  document.getElementById('hold-prev').addEventListener('click', function () {
    state.holdPage -= 1;
    renderHoldings(state.view);
  });
  document.getElementById('hold-next').addEventListener('click', function () {
    state.holdPage += 1;
    renderHoldings(state.view);
  });
  document.getElementById('tx-prev').addEventListener('click', function () {
    state.txPage -= 1;
    renderTx(state.view);
  });
  document.getElementById('tx-next').addEventListener('click', function () {
    state.txPage += 1;
    renderTx(state.view);
  });

  document.addEventListener('click', function (e) {
    const fm = e.target.closest('.fm');
    document.querySelectorAll('.fm[data-open="1"]').forEach(function (el) {
      if (el !== fm) el.removeAttribute('data-open');
    });
    if (fm) {
      if (fm.getAttribute('data-open') === '1') fm.removeAttribute('data-open');
      else fm.setAttribute('data-open', '1');
    }
  });

  const retTabs = document.getElementById('ret-tabs');
  if (retTabs) {
    retTabs.addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      retTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
      ['open', 'ytd', 'daily', 'weekly'].forEach((k) => {
        const pane = document.getElementById('ret-' + k);
        if (pane) pane.style.display = (k === btn.getAttribute('data-tab')) ? '' : 'none';
      });
    });
  }

  boot().catch(function () {
    render(ps.emptyView('boot_failed'));
  });
})();
