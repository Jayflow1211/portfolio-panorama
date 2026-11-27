/**
 * Local private IB snapshot validation and ACE view-model.
 * Unknown is null, never 0. Confirmed option units only when the file
 * states them; implied value/(qty*price) is a warning, not a multiplier.
 * SYNTHETIC fixtures must declare contains_real_financial_data=false.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PP_PRIVATE_SNAPSHOT = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ATTACHMENT_SCHEMA = 1;
  const SYNTHETIC_SCHEMA = 'ib-private-snapshot/1';
  const ACCOUNT = 'ib-primary';
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const FORBIDDEN = [
    'access_token', 'refresh_token', 'client_id', 'secret', 'private_key',
    'password', 'authorization', 'plaid-client-id', 'PLAID_SECRET',
    'account_id', 'item_id', 'accessToken', 'secret_key'
  ];
  const METRIC_KEYS = [
    'source_balance', 'cash_holding_value', 'day_pl', 'unrealized',
    'realized_account', 'twr_inception', 'twr_ytd', 'twr_annualized',
    'xirr_inception', 'drawdown_inception', 'drawdown_ytd', 'distance_from_peak',
    'benchmark_qqq', 'benchmark_spy', 'assignment_cash_short_puts',
    'cash_cover_short_puts', 'leverage_over_nav', 'financing_ratio',
    'dollar_per_one_pct', 'recon_holdings_minus_balance', 'strategy_hist_cost',
    'stock_unrealized_account', 'cumulative_total_return',
    'mv_gross', 'mv_net', 'mv_gross_ex_cash', 'mv_net_ex_cash', 'notional_gross',
    'theoretical_max_loss', 'stress_loss', 'max_concentration_share'
  ];
  const REQUIRED_FIELDS = [
    {
      metric: 'stock_unrealized_return',
      fields: ['quality.cost_basis_semantics', 'normalized.holdings[].cost_basis_semantics'],
      allowed: ['total', 'per_unit'],
      note: 'Declare Plaid Holdings.cost_basis mapping. Plaid documents cost_basis as total cost in the reporting currency; the snapshot must say so. Do not type a return figure.'
    },
    {
      metric: 'option_assignment_cash_and_short_put_max_loss',
      fields: ['normalized.holdings[].quantity_unit', 'normalized.holdings[].contract_multiplier', 'normalized.holdings[].option_symbol_parse.strike', 'normalized.holdings[].option_symbol_parse.right'],
      allowed: ['quantity_unit and contract_multiplier from provider contract metadata'],
      note: 'Do not confirm units from institution_value/(quantity*institution_price).'
    },
    {
      metric: 'cumulative_total_return_twr_xirr',
      fields: [
        'coverage.actual_transaction_dates.is_full_history',
        'coverage.actual_transaction_dates.earliest_available_in_source',
        'normalized.transactions[].position_effect',
        'normalized.transactions[].fees_included_in_amount',
        'tax lots / complete cashflows',
        'daily NAV series'
      ],
      allowed: [],
      note: 'Window trades are not lifetime total return. Incomplete history must not be FIFO-matched.'
    },
    {
      metric: 'stress_scenario_loss',
      fields: ['delta/gamma or an explicit scenario spec', 'confirmed option multiplier for notionals'],
      allowed: [],
      note: 'Plaid holdings do not include greeks. Do not invent a shock P&L.'
    },
    {
      metric: 'style_growth_value_sector_aggressiveness',
      fields: ['industry', 'sector', 'fundamentals', 'greeks'],
      allowed: [],
      note: 'Not present on Plaid holdings/securities in this schema. Do not score growth/value or aggressive/conservative.'
    }
  ];

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function parseDecimal(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string') {
      const t = v.trim();
      if (!t) return null;
      const n = Number(t);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function metric(value, opts) {
    opts = opts || {};
    if (opts.unbounded) {
      return {
        value: null,
        unit: null,
        status: 'unbounded',
        reason: opts.reason || 'theoretically_unbounded',
        window: opts.window || null
      };
    }
    const ok = value != null && value !== '' && (typeof value !== 'number' || Number.isFinite(value));
    return {
      value: ok ? value : null,
      unit: opts.unit || null,
      status: ok ? 'ok' : 'null',
      reason: ok ? (opts.reason || null) : (opts.missing || opts.reason || 'unavailable'),
      window: opts.window || null
    };
  }

  function isoDate(s) {
    return typeof s === 'string' && DATE_RE.test(s);
  }

  function scanForbidden(obj, path, errors) {
    if (obj == null) return;
    if (Array.isArray(obj)) {
      obj.forEach((v, i) => scanForbidden(v, path + '[' + i + ']', errors));
      return;
    }
    if (typeof obj !== 'object') return;
    Object.keys(obj).forEach((k) => {
      const lk = k.toLowerCase();
      if (FORBIDDEN.some((f) => f.toLowerCase() === lk)) {
        errors.push({ code: 'forbidden_key', path: path + '.' + k });
      }
      scanForbidden(obj[k], path + '.' + k, errors);
    });
  }

  function collectAliases(doc) {
    const out = new Set();
    const n = (doc && doc.normalized) || {};
    (n.balances || []).forEach((r) => { if (r && r.account_alias) out.add(r.account_alias); });
    (n.holdings || []).forEach((r) => { if (r && r.account_alias) out.add(r.account_alias); });
    (n.transactions || []).forEach((r) => { if (r && r.account_alias) out.add(r.account_alias); });
    const req = doc.coverage && doc.coverage.request && doc.coverage.request.account_aliases;
    (req || []).forEach((a) => out.add(a));
    ((doc.coverage && doc.coverage.requests) || []).forEach((r) => {
      ((r && r.account_aliases) || []).forEach((a) => out.add(a));
    });
    if (doc.privacy && doc.privacy.account_alias) out.add(doc.privacy.account_alias);
    return [...out];
  }

  function checkCurrency(rows, field, errors, path) {
    (rows || []).forEach((r, i) => {
      const c = r && r.currency;
      if (c == null || c === '') {
        errors.push({ code: 'currency_missing', path: path + '[' + i + '].' + field });
      } else if (c !== 'USD') {
        errors.push({ code: 'currency_unsupported', path: path + '[' + i + '].currency', detail: String(c) });
      }
    });
  }

  function checkDecimals(rows, fields, errors, path) {
    (rows || []).forEach((r, i) => {
      fields.forEach((f) => {
        if (!r || !Object.prototype.hasOwnProperty.call(r, f)) return;
        const v = r[f];
        if (v == null || v === '') return;
        if (typeof v === 'number' && !Number.isFinite(v)) {
          errors.push({ code: 'numeric_invalid', path: path + '[' + i + '].' + f });
          return;
        }
        if (typeof v === 'string' && v.trim() && !Number.isFinite(Number(v))) {
          errors.push({ code: 'numeric_invalid', path: path + '[' + i + '].' + f });
        }
      });
    });
  }

  function isSynthetic(doc) {
    const purpose = String((doc && doc.purpose) || '');
    const privacy = (doc && doc.privacy) || {};
    if (privacy.contains_real_financial_data === true) return false;
    if (privacy.classification === 'synthetic') return true;
    if (/SYNTHETIC/i.test(purpose)) return true;
    if (doc && doc.synthetic === true) return true;
    return false;
  }

  function validateAttachment(doc) {
    const errors = [];
    const warnings = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return { ok: false, format: 'invalid', errors: [{ code: 'not_object' }], warnings: [] };
    }
    scanForbidden(doc, '$', errors);
    const required = ['schema_version', 'purpose', 'privacy', 'provenance', 'as_of', 'coverage', 'raw', 'normalized', 'securities', 'quality'];
    required.forEach((k) => {
      if (doc[k] == null) errors.push({ code: 'missing_key', path: k });
    });
    if (doc.schema_version !== ATTACHMENT_SCHEMA) {
      errors.push({ code: 'schema_version', path: 'schema_version' });
    }
    const aliases = collectAliases(doc);
    aliases.forEach((a) => {
      if (a !== ACCOUNT) errors.push({ code: 'unexpected_account_alias', detail: a });
    });
    if (!aliases.length) errors.push({ code: 'missing_account_alias' });

    const n = doc.normalized || {};
    const r = doc.raw || {};
    ['balances', 'holdings', 'transactions'].forEach((k) => {
      if (!Array.isArray(n[k])) errors.push({ code: 'not_array', path: 'normalized.' + k });
      if (!Array.isArray(r[k])) errors.push({ code: 'not_array', path: 'raw.' + k });
    });
    if (!Array.isArray(doc.securities)) errors.push({ code: 'not_array', path: 'securities' });

    const cov = doc.coverage || {};
    const counts = cov.counts || {};
    if (Array.isArray(n.holdings) && counts.holdings != null && n.holdings.length !== counts.holdings) {
      errors.push({ code: 'count_mismatch', path: 'normalized.holdings' });
    }
    if (Array.isArray(n.transactions) && counts.transactions != null && n.transactions.length !== counts.transactions) {
      errors.push({ code: 'count_mismatch', path: 'normalized.transactions' });
    }
    if (Array.isArray(n.holdings) && Array.isArray(r.holdings) && n.holdings.length !== r.holdings.length) {
      warnings.push({ code: 'raw_normalized_length_diff', path: 'holdings' });
    }
    if (Array.isArray(n.transactions) && Array.isArray(r.transactions) && n.transactions.length !== r.transactions.length) {
      warnings.push({ code: 'raw_normalized_length_diff', path: 'transactions' });
    }

    const req = cov.request || {};
    if (req.date_from && !isoDate(req.date_from)) errors.push({ code: 'date_invalid', path: 'coverage.request.date_from' });
    if (req.date_to && !isoDate(req.date_to)) errors.push({ code: 'date_invalid', path: 'coverage.request.date_to' });
    if (isoDate(req.date_from) && isoDate(req.date_to) && req.date_from > req.date_to) {
      errors.push({ code: 'date_range_inverted', path: 'coverage.request' });
    }
    const actual = cov.actual_transaction_dates || {};
    if (actual.earliest_returned && !isoDate(actual.earliest_returned)) {
      errors.push({ code: 'date_invalid', path: 'coverage.actual_transaction_dates.earliest_returned' });
    }
    if (actual.latest_returned && !isoDate(actual.latest_returned)) {
      errors.push({ code: 'date_invalid', path: 'coverage.actual_transaction_dates.latest_returned' });
    }
    if (isoDate(req.date_from) && isoDate(actual.earliest_returned) && actual.earliest_returned < req.date_from) {
      warnings.push({ code: 'returned_before_request', path: 'coverage.actual_transaction_dates' });
    }
    if (isoDate(req.date_to) && isoDate(actual.latest_returned) && actual.latest_returned > req.date_to) {
      warnings.push({ code: 'returned_after_request', path: 'coverage.actual_transaction_dates' });
    }
    (n.transactions || []).forEach((t, i) => {
      if (t && t.date && !isoDate(t.date)) errors.push({ code: 'date_invalid', path: 'normalized.transactions[' + i + '].date' });
    });

    const pag = cov.pagination || {};
    if (pag.has_remaining_transaction_page === true) {
      warnings.push({ code: 'transactions_paginated_incomplete', path: 'coverage.pagination' });
    }
    if (pag.has_remaining_holdings_page === true) {
      warnings.push({ code: 'holdings_paginated_incomplete', path: 'coverage.pagination' });
    }
    if (pag.holdings_limit != null && Array.isArray(n.holdings) && n.holdings.length >= pag.holdings_limit) {
      errors.push({ code: 'holdings_truncation_guard', path: 'normalized.holdings' });
    }
    const pages = pag.transaction_pages;
    if (Array.isArray(pages)) {
      pages.forEach((p, i) => {
        if (p && p.has_next_page === true) {
          warnings.push({ code: 'transaction_page_has_next', path: 'coverage.pagination.transaction_pages[' + i + ']' });
        }
      });
    }

    checkCurrency(n.balances, 'currency', errors, 'normalized.balances');
    checkCurrency(n.holdings, 'currency', errors, 'normalized.holdings');
    checkCurrency(n.transactions, 'currency', errors, 'normalized.transactions');
    checkDecimals(n.holdings, ['quantity', 'cost_basis', 'institution_price', 'institution_value'], errors, 'normalized.holdings');
    checkDecimals(n.transactions, ['amount', 'price', 'quantity', 'fees'], errors, 'normalized.transactions');
    checkDecimals(n.balances, ['current_balance', 'available_balance'], errors, 'normalized.balances');

    const asof = doc.as_of || {};
    ['balance_as_of', 'holdings_as_of', 'transactions_refreshed_at'].forEach((k) => {
      if (asof[k] == null) warnings.push({ code: 'asof_unknown', path: 'as_of.' + k });
    });

    if (actual.is_full_history === true && actual.earliest_available_in_source == null) {
      errors.push({ code: 'verified_without_inception_evidence', path: 'coverage.actual_transaction_dates' });
    }
    ((cov.requests) || []).forEach((r, i) => {
      const a = (r && r.actual_transaction_dates) || {};
      if (a.is_full_history === true && a.earliest_available_in_source == null) {
        errors.push({ code: 'verified_without_inception_evidence', path: 'coverage.requests[' + i + ']' });
      }
      if (r && r.final_cursor_is_null === false) {
        warnings.push({ code: 'request_cursor_not_null', path: 'coverage.requests[' + i + ']' });
      }
    });

    return {
      ok: errors.length === 0,
      format: 'ace-test-input/1',
      synthetic: isSynthetic(doc),
      errors,
      warnings
    };
  }

  function validateSyntheticV1(doc) {
    const errors = [];
    const warnings = [];
    scanForbidden(doc, '$', errors);
    if (doc.schema_version !== SYNTHETIC_SCHEMA) {
      errors.push({ code: 'schema_version', path: 'schema_version' });
    }
    if (doc.synthetic !== true && !isSynthetic(doc)) {
      errors.push({ code: 'synthetic_flag_required', path: 'synthetic' });
    }
    if (!Array.isArray(doc.holdings)) errors.push({ code: 'not_array', path: 'holdings' });
    if (!Array.isArray(doc.transactions)) errors.push({ code: 'not_array', path: 'transactions' });
    return { ok: errors.length === 0, format: SYNTHETIC_SCHEMA, synthetic: true, errors, warnings };
  }

  function validate(doc) {
    if (!doc || typeof doc !== 'object') {
      return { ok: false, format: 'invalid', synthetic: false, errors: [{ code: 'not_object' }], warnings: [] };
    }
    if (doc.normalized && doc.raw && doc.coverage && doc.quality) {
      return validateAttachment(doc);
    }
    if (doc.schema_version === SYNTHETIC_SCHEMA) return validateSyntheticV1(doc);
    return {
      ok: false,
      format: 'unknown',
      synthetic: isSynthetic(doc),
      errors: [{ code: 'unrecognized_schema' }],
      warnings: []
    };
  }

  function unitsConfirmed(row) {
    if (!row) return false;
    const unit = row.quantity_unit;
    const mult = row.contract_multiplier;
    if (unit == null || unit === '' || unit === 'unknown') return false;
    if (row.security_type === 'derivative') {
      if (mult == null || mult === '') return false;
      const n = parseDecimal(mult);
      return isFiniteNumber(n) && n > 0;
    }
    return unit === 'shares' || unit === 'cash';
  }

  function holdingLabel(h) {
    const parse = h.option_symbol_parse;
    const ticker = h.ticker_symbol || '—';
    if (h.security_type === 'derivative' && parse && parse.right) {
      return ticker + ' ' + (parse.expiry || '') + ' ' + (parse.strike || '') + ' ' + (parse.right === 'P' ? 'PUT' : parse.right === 'C' ? 'CALL' : parse.right);
    }
    return ticker;
  }

  function nearNumber(a, b) {
    if (!isFiniteNumber(a) || !isFiniteNumber(b)) return false;
    return Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b));
  }

  function optionRight(parse) {
    const r = parse && parse.right;
    if (r === 'P' || r === 'put' || r === 'PUT') return 'P';
    if (r === 'C' || r === 'call' || r === 'CALL') return 'C';
    return null;
  }

  function positionSide(qty) {
    if (!isFiniteNumber(qty)) return null;
    if (qty < 0) return 'short';
    if (qty > 0) return 'long';
    return 'flat';
  }

  function costBasisTotalConfirmed(row, quality) {
    if (!row) return false;
    const rowFlag = row.cost_basis_is_total_confirmed;
    const rowSem = row.cost_basis_semantics;
    const qSem = quality && quality.cost_basis_semantics;
    const confirmedFlag = rowFlag === true || (quality && quality.cost_basis_is_total_confirmed === true);
    const semTotal = rowSem === 'total' || qSem === 'total';
    return confirmedFlag === true && semTotal === true;
  }

  function certifiedUnrealized(row, val, book, semanticsTotal) {
    const stockLike = row.security_type === 'equity' || row.security_type === 'etf';
    if (!stockLike) {
      return {
        usd: metric(null, { missing: 'not_stock_holding' }),
        pct: metric(null, { missing: 'not_stock_holding' })
      };
    }
    if (!semanticsTotal) {
      return {
        usd: metric(null, { missing: 'cost_basis_semantics_unconfirmed' }),
        pct: metric(null, { missing: 'cost_basis_semantics_unconfirmed' })
      };
    }
    if (val == null) {
      return {
        usd: metric(null, { missing: 'institution_value_missing' }),
        pct: metric(null, { missing: 'institution_value_missing' })
      };
    }
    if (book == null) {
      return {
        usd: metric(null, { missing: 'cost_basis_missing' }),
        pct: metric(null, { missing: 'cost_basis_missing' })
      };
    }
    const usd = val - book;
    const pct = (book === 0)
      ? metric(null, { missing: 'cost_basis_zero_denominator' })
      : metric(usd / book, { unit: 'ratio', reason: 'certified_value_minus_total_cost_over_cost' });
    return {
      usd: metric(usd, { unit: 'usd', reason: 'certified_institution_value_minus_total_cost_basis' }),
      pct: pct
    };
  }

  function recomputeMarked(holdings) {
    const out = {
      signed_all: 0,
      abs_all: 0,
      signed_non_cash: 0,
      abs_non_cash: 0,
      equity_subset: 0,
      complete: holdings.length > 0
    };
    holdings.forEach((h) => {
      if (!isFiniteNumber(h.value)) {
        out.complete = false;
        return;
      }
      out.signed_all += h.value;
      out.abs_all += Math.abs(h.value);
      if (h.security_type !== 'cash') {
        out.signed_non_cash += h.value;
        out.abs_non_cash += Math.abs(h.value);
      }
      if (h.security_type === 'equity') out.equity_subset += h.value;
    });
    if (!out.complete) {
      out.signed_all = out.abs_all = out.signed_non_cash = out.abs_non_cash = out.equity_subset = null;
    }
    return out;
  }

  function equitySubsetShares(holdings, equitySubsetValue) {
    if (!isFiniteNumber(equitySubsetValue) || equitySubsetValue === 0) return [];
    return holdings.filter((h) => h.security_type === 'equity' && isFiniteNumber(h.value)).map((h) => ({
      index: h.index,
      share: h.value / equitySubsetValue
    }));
  }

  function crossCheckAudit(audit, marked, shares) {
    const warnings = [];
    const compared = [];
    if (!audit || typeof audit !== 'object') {
      return { compared: 0, mismatches: 0, codes: [], warnings };
    }
    const c = audit.concentration_and_marked_values || {};
    const pairs = [
      ['signed_all_holdings_value', marked.signed_all],
      ['absolute_all_holdings_value_including_cash', marked.abs_all],
      ['signed_non_cash_marked_value', marked.signed_non_cash],
      ['absolute_non_cash_marked_value', marked.abs_non_cash],
      ['ordinary_equity_subset_value', marked.equity_subset]
    ];
    pairs.forEach((pair) => {
      const raw = parseDecimal(c[pair[0]]);
      if (raw == null || pair[1] == null) return;
      compared.push(pair[0]);
      if (!nearNumber(pair[1], raw)) {
        warnings.push({ code: 'audit_mismatch', path: 'quality.metric_source_audit.concentration_and_marked_values.' + pair[0] });
      }
    });
    const sorted = shares.slice().sort((a, b) => b.share - a.share);
    const top1 = sorted[0] ? 100 * sorted[0].share : null;
    const top2 = sorted[1] ? 100 * (sorted[0].share + sorted[1].share) : top1;
    const a1 = parseDecimal(c.ordinary_equity_subset_top1_pct);
    const a2 = parseDecimal(c.ordinary_equity_subset_top2_pct);
    if (a1 != null && top1 != null) {
      compared.push('ordinary_equity_subset_top1_pct');
      if (!nearNumber(top1, a1)) warnings.push({ code: 'audit_mismatch', path: 'ordinary_equity_subset_top1_pct' });
    }
    if (a2 != null && top2 != null) {
      compared.push('ordinary_equity_subset_top2_pct');
      if (!nearNumber(top2, a2)) warnings.push({ code: 'audit_mismatch', path: 'ordinary_equity_subset_top2_pct' });
    }
    (audit.stock_returns || []).forEach((row, i) => {
      const certUsd = row && row.certified_unrealized_pnl_usd;
      const certPct = row && row.certified_unrealized_return_pct;
      const tot = row && row.total_return_pct;
      const confirmed = row && row.cost_basis_is_total_confirmed === true && row.cost_basis_semantics === 'total';
      if (!confirmed && (certUsd != null || certPct != null || tot != null)) {
        warnings.push({ code: 'audit_certified_without_semantics', path: 'quality.metric_source_audit.stock_returns[' + i + ']' });
      }
    });
    return { compared: compared.length, mismatches: warnings.length, codes: warnings.map((w) => w.code), warnings };
  }

  function queryProbes(cov) {
    const reqs = (cov && cov.requests) || [];
    return reqs.map((r) => {
      const a = (r && r.actual_transaction_dates) || {};
      return {
        label: (r && r.label) || null,
        date_from: (r && r.date_from) || null,
        date_to: (r && r.date_to) || null,
        actual_from: a.earliest_returned || null,
        actual_to: a.latest_returned || null,
        is_full_history: a.is_full_history === true,
        inception_evidence: a.earliest_available_in_source || null,
        pages: r && r.pages != null ? r.pages : null,
        row_count: r && r.row_count != null ? r.row_count : null,
        final_cursor_is_null: r && r.final_cursor_is_null === true,
        start_date_filter: (r && r.start_date_filter) || null
      };
    });
  }

  function nullMetrics(reason, window) {
    const out = {};
    METRIC_KEYS.forEach((k) => {
      out[k] = metric(null, { missing: reason, window: window || null });
    });
    return out;
  }

  function adaptAttachment(doc, validation) {
    const n = doc.normalized || {};
    const cov = doc.coverage || {};
    const actual = cov.actual_transaction_dates || {};
    const window = (actual.earliest_returned && actual.latest_returned)
      ? (actual.earliest_returned + '/' + actual.latest_returned)
      : null;
    const quality = doc.quality || {};
    const recon = (quality.reconciliation && quality.reconciliation[0]) || {};
    const policy = quality.metric_policy || {};
    const unavailable = quality.unavailable || [];
    const anomalies = quality.holding_quantity_price_anomalies || [];

    const holdings = (n.holdings || []).map((h, i) => {
      const confirmed = unitsConfirmed(h);
      const qty = parseDecimal(h.quantity);
      const px = parseDecimal(h.institution_price);
      const val = parseDecimal(h.institution_value);
      const book = parseDecimal(h.cost_basis);
      const implied = (qty != null && px != null && val != null && qty !== 0 && px !== 0)
        ? val / (qty * px)
        : null;
      const semanticsTotal = costBasisTotalConfirmed(h, quality);
      const cert = certifiedUnrealized(h, val, book, semanticsTotal);
      let costPer = null;
      if (semanticsTotal && confirmed && (h.security_type === 'equity' || h.security_type === 'etf') && qty && book != null) {
        costPer = book / qty;
      }
      const zeroMv = val === 0;
      const side = positionSide(qty);
      const right = optionRight(h.option_symbol_parse);
      return {
        index: i,
        ticker: h.ticker_symbol || null,
        name: h.security_name || null,
        security_type: h.security_type || null,
        label: holdingLabel(h),
        quantity: qty,
        quantity_unit: h.quantity_unit == null ? null : h.quantity_unit,
        contract_multiplier: parseDecimal(h.contract_multiplier),
        units_confirmed: confirmed,
        side: side,
        price: px,
        value: val,
        cost_basis: book,
        source_cost_basis: {
          value: book,
          status: book != null ? 'ok' : 'null',
          semantics_confirmed: semanticsTotal,
          reason: semanticsTotal ? 'declared_total_cost_basis' : 'cost_basis_semantics_unconfirmed'
        },
        cost_per_unit: costPer,
        currency: h.currency || null,
        option: h.option_symbol_parse || null,
        option_right: right,
        valuation_as_of: h.valuation_as_of == null ? null : h.valuation_as_of,
        implied_multiplier: implied,
        implied_multiplier_is_not_confirmation: true,
        zero_mv: zeroMv,
        open_status: zeroMv ? 'unknown_not_assumed_expired' : 'listed',
        certified_unrealized_usd: cert.usd,
        certified_unrealized_pct: cert.pct,
        total_return: metric(null, { missing: 'equity_return_history_incomplete' }),
        unrealized: cert.usd,
        day_pl: metric(null, { missing: 'plaid_holdings_no_daily_pl' }),
        hist_cost: metric(null, { missing: 'qty_book_change_or_no_audit' })
      };
    });

    const tx = (n.transactions || []).map((t, i) => {
      const feesEmbedded = t.fees_included_in_amount;
      const realized = (feesEmbedded == null)
        ? metric(null, { missing: 'fees_embedded_unknown', window: t.date })
        : metric(parseDecimal(t.realized_pnl), { missing: 'realized_pnl_unavailable', window: t.date });
      return {
        index: i,
        date: t.date || null,
        type: t.type || null,
        ticker: t.ticker_symbol || null,
        amount: parseDecimal(t.amount),
        quantity: parseDecimal(t.quantity),
        price: parseDecimal(t.price),
        fees: parseDecimal(t.fees),
        fees_included_in_amount: feesEmbedded == null ? null : feesEmbedded,
        currency: t.currency || null,
        realized_pnl: realized,
        units_confirmed: unitsConfirmed(t),
        contract_multiplier: parseDecimal(t.contract_multiplier)
      };
    });

    const types = {};
    holdings.forEach((h) => {
      const k = h.security_type || 'other';
      types[k] = (types[k] || 0) + 1;
    });

    const anyConfirmedDeriv = holdings.some((h) => h.security_type === 'derivative' && h.units_confirmed);
    const fullHist = actual.is_full_history === true && actual.earliest_available_in_source != null;
    const verified = fullHist === true; // still requires evidence; never true on this window

    const metrics = nullMetrics('unavailable', window);
    const bal = (n.balances && n.balances[0]) || {};
    metrics.source_balance = metric(parseDecimal(bal.current_balance), {
      unit: 'usd',
      reason: 'source_reported_balance_not_verified_nav',
      window: bal.balance_as_of || 'asof_unknown'
    });
    const cashRow = holdings.find((h) => h.security_type === 'cash');
    metrics.cash_holding_value = metric(cashRow ? cashRow.value : null, {
      unit: 'usd',
      missing: cashRow ? null : 'no_cash_holding',
      reason: cashRow ? 'source_institution_value' : 'no_cash_holding'
    });
    metrics.day_pl = metric(null, { missing: 'plaid_holdings_no_daily_pl' });
    const stockRows = holdings.filter((h) => h.security_type === 'equity' || h.security_type === 'etf');
    const allStockCert = stockRows.length > 0 && stockRows.every((h) => h.certified_unrealized_usd.status === 'ok');
    metrics.unrealized = allStockCert
      ? metric(stockRows.reduce((s, h) => s + h.certified_unrealized_usd.value, 0), {
        unit: 'usd',
        reason: 'sum_certified_stock_unrealized'
      })
      : metric(null, { missing: 'cost_basis_semantics_unconfirmed' });
    metrics.stock_unrealized_account = metrics.unrealized;
    metrics.cumulative_total_return = metric(null, { missing: 'equity_return_history_incomplete' });
    metrics.realized_account = metric(null, { missing: 'lots_or_cashflows_incomplete' });
    metrics.twr_inception = metric(null, { missing: 'nav_history_incomplete' });
    metrics.twr_ytd = metric(null, { missing: 'nav_history_incomplete' });
    metrics.twr_annualized = metric(null, { missing: 'nav_history_incomplete' });
    metrics.xirr_inception = metric(null, { missing: 'cashflows_incomplete' });
    metrics.drawdown_inception = metric(null, { missing: 'return_series_incomplete' });
    metrics.drawdown_ytd = metric(null, { missing: 'return_series_incomplete' });
    metrics.distance_from_peak = metric(null, { missing: 'return_series_incomplete' });
    metrics.benchmark_qqq = metric(null, { missing: 'benchmark_requires_return_series' });
    metrics.benchmark_spy = metric(null, { missing: 'benchmark_requires_return_series' });
    metrics.assignment_cash_short_puts = metric(null, {
      missing: anyConfirmedDeriv ? 'assignment_inputs_incomplete' : 'option_unit_unconfirmed'
    });
    metrics.cash_cover_short_puts = metric(null, { missing: 'option_unit_unconfirmed' });
    metrics.leverage_over_nav = metric(null, { missing: 'exposure_definition_incomplete' });
    metrics.financing_ratio = metric(null, { missing: 'short_option_closeout_unconfirmed' });
    metrics.dollar_per_one_pct = metric(null, { missing: 'delta_unavailable' });
    const residual = parseDecimal(recon.holdings_minus_balance);
    metrics.recon_holdings_minus_balance = metric(residual, {
      unit: 'usd',
      reason: recon.status || 'unreconciled',
      missing: residual == null ? 'reconciliation_missing' : null,
      window: 'asof_unknown'
    });
    metrics.strategy_hist_cost = metric(null, { missing: 'qty_book_change_or_no_audit' });

    const marked = recomputeMarked(holdings);
    metrics.mv_net = metric(marked.signed_all, {
      unit: 'usd',
      reason: 'sum_signed_institution_value_not_notional',
      missing: marked.signed_all == null ? 'institution_value_incomplete' : null
    });
    metrics.mv_gross = metric(marked.abs_all, {
      unit: 'usd',
      reason: 'sum_abs_institution_value_including_cash_not_notional',
      missing: marked.abs_all == null ? 'institution_value_incomplete' : null
    });
    metrics.mv_gross_ex_cash = metric(marked.abs_non_cash, {
      unit: 'usd',
      reason: 'sum_abs_non_cash_institution_value_not_notional',
      missing: marked.abs_non_cash == null ? 'institution_value_incomplete' : null
    });
    metrics.mv_net_ex_cash = metric(marked.signed_non_cash, {
      unit: 'usd',
      reason: 'sum_signed_non_cash_institution_value_not_notional',
      missing: marked.signed_non_cash == null ? 'institution_value_incomplete' : null
    });
    metrics.notional_gross = metric(null, { missing: 'option_unit_unconfirmed' });
    metrics.theoretical_max_loss = metric(null, { missing: 'marked_value_is_not_maximum_loss' });
    metrics.stress_loss = metric(null, { missing: 'greeks_unavailable' });

    const eqShares = equitySubsetShares(holdings, marked.equity_subset);
    const eqSorted = eqShares.slice().sort((a, b) => b.share - a.share);
    const top1 = eqSorted[0] ? eqSorted[0].share : null;
    const top2 = eqSorted.length >= 2 ? (eqSorted[0].share + eqSorted[1].share) : top1;
    metrics.max_concentration_share = metric(top1, {
      unit: 'ratio',
      reason: 'ordinary_equity_subset_value_denominator',
      missing: top1 == null ? 'equity_subset_empty_or_zero' : null
    });
    const shareByIndex = {};
    eqShares.forEach((s) => { shareByIndex[s.index] = s.share; });
    const nav = parseDecimal(bal.current_balance);
    holdings.forEach((h) => {
      h.equity_subset_share = (h.security_type === 'equity' && shareByIndex[h.index] != null)
        ? metric(shareByIndex[h.index], { unit: 'ratio', reason: 'ordinary_equity_subset_value_denominator' })
        : metric(null, { missing: h.security_type === 'equity' ? 'equity_subset_empty_or_zero' : 'not_ordinary_equity' });
      if (isFiniteNumber(h.value) && isFiniteNumber(nav) && nav !== 0) {
        h.nav_share_provisional = metric(h.value / nav, {
          unit: 'ratio',
          reason: 'unreconciled_source_balance_denominator'
        });
      } else {
        h.nav_share_provisional = metric(null, {
          missing: !isFiniteNumber(nav) ? 'source_balance_missing' : (nav === 0 ? 'source_balance_zero_denominator' : 'institution_value_missing')
        });
      }
    });

    const audit = quality.metric_source_audit || null;
    const auditCheck = crossCheckAudit(audit, marked, eqShares);
    if (validation && Array.isArray(validation.warnings)) {
      auditCheck.warnings.forEach((w) => validation.warnings.push(w));
    }

    const txTypes = {};
    tx.forEach((t) => {
      const k = t.type || 'other';
      txTypes[k] = (txTypes[k] || 0) + 1;
    });
    const activeDates = new Set(tx.map((t) => t.date).filter(isoDate));
    const deriv = holdings.filter((h) => h.security_type === 'derivative');
    const rights = {};
    deriv.forEach((h) => {
      const r = h.option_right || 'unknown';
      rights[r] = (rights[r] || 0) + 1;
    });
    const style = {
      holding_types: Object.assign({}, types),
      equity_positive_quantity: holdings.filter((h) => h.security_type === 'equity' && h.side === 'long').length,
      equity_negative_quantity: holdings.filter((h) => h.security_type === 'equity' && h.side === 'short').length,
      derivative_positive_quantity: deriv.filter((h) => h.side === 'long').length,
      derivative_negative_quantity: deriv.filter((h) => h.side === 'short').length,
      parsed_option_rights: rights,
      parsed_option_rights_source: 'option_symbol_parse_not_provider_contract_metadata',
      transaction_types: txTypes,
      active_dates_in_returned_window: activeDates.size,
      growth_value: metric(null, { missing: 'industry_valuation_unavailable' }),
      sector: metric(null, { missing: 'industry_valuation_unavailable' }),
      aggressive_conservative: metric(null, { missing: 'personality_score_not_in_source' })
    };

    const exposure = {
      marked_signed_all: metrics.mv_net,
      marked_abs_all: metrics.mv_gross,
      marked_signed_non_cash: metric(marked.signed_non_cash, {
        unit: 'usd',
        reason: 'sum_signed_non_cash_institution_value_not_notional',
        missing: marked.signed_non_cash == null ? 'institution_value_incomplete' : null
      }),
      marked_abs_non_cash: metrics.mv_gross_ex_cash,
      equity_subset_marked_value: metric(marked.equity_subset, {
        unit: 'usd',
        reason: 'sum_ordinary_equity_institution_value',
        missing: marked.equity_subset == null ? 'institution_value_incomplete' : null
      }),
      equity_subset_top1_share: metrics.max_concentration_share,
      equity_subset_top2_share: metric(top2, {
        unit: 'ratio',
        reason: 'ordinary_equity_subset_value_denominator',
        missing: top2 == null ? 'equity_subset_empty_or_zero' : null
      }),
      equity_subset_n: holdings.filter((h) => h.security_type === 'equity').length,
      notional: metrics.notional_gross,
      assignment_cash: metrics.assignment_cash_short_puts,
      theoretical_max_loss: metrics.theoretical_max_loss,
      stress_loss: metrics.stress_loss,
      short_equity_n: style.equity_negative_quantity,
      parsed_short_call_n: deriv.filter((h) => h.side === 'short' && h.option_right === 'C').length,
      note: 'marked_premium_is_not_maximum_loss'
    };

    const probes = queryProbes(cov);
    const sameReturned = probes.length >= 2 && probes.every((p) => p.actual_from === probes[0].actual_from && p.actual_to === probes[0].actual_to);
    const anyFull = probes.some((p) => p.is_full_history) || actual.is_full_history === true;

    return {
      format: 'ace-test-input/1',
      synthetic: isSynthetic(doc),
      connected: true,
      verified: verified,
      account_alias: ACCOUNT,
      as_of: {
        observed_at: (doc.as_of && doc.as_of.observed_at) || null,
        balance_as_of: (doc.as_of && doc.as_of.balance_as_of) || null,
        holdings_as_of: (doc.as_of && doc.as_of.holdings_as_of) || null,
        transactions_refreshed_at: (doc.as_of && doc.as_of.transactions_refreshed_at) || null,
        source_metadata_updated_at: (doc.as_of && doc.as_of.source_metadata_updated_at_shanghai) || null,
        source_metadata_updated_at_meaning: (doc.as_of && doc.as_of.source_metadata_updated_at_meaning) || 'connection_record_update_not_valuation',
        timezone: (doc.provenance && doc.provenance.timezone) || null
      },
      coverage: {
        request_from: (cov.request && cov.request.date_from) || null,
        request_to: (cov.request && cov.request.date_to) || null,
        actual_from: actual.earliest_returned || null,
        actual_to: actual.latest_returned || null,
        is_full_history: anyFull,
        inception_evidence: actual.earliest_available_in_source || null,
        transaction_pages: (cov.pagination && cov.pagination.transaction_pages && cov.pagination.transaction_pages.length) || 0,
        has_remaining_transaction_page: !!(cov.pagination && cov.pagination.has_remaining_transaction_page),
        has_remaining_holdings_page: !!(cov.pagination && cov.pagination.has_remaining_holdings_page),
        queries: probes,
        expanded_query_same_window: sameReturned,
        expanded_query_effect: cov.expanded_query_effect || null,
        not_full_history_reason: 'omitted_date_from_and_rolling_window_same_returned_range_not_broker_inception'
      },
      counts: {
        accounts: 1,
        holdings: holdings.length,
        transactions: tx.length,
        securities: Array.isArray(doc.securities) ? doc.securities.length : 0,
        holding_types: types
      },
      recon: {
        status: recon.status || 'unknown',
        currency: recon.currency || null,
        residual: residual,
        residual_present: residual != null,
        do_not_plug: true,
        note: recon.note || null
      },
      quality: {
        status: quality.status || null,
        unavailable: unavailable.slice(),
        metric_policy: policy,
        anomaly_count: anomalies.length,
        audit_present: !!audit,
        audit_cross_check: { compared: auditCheck.compared, mismatches: auditCheck.mismatches, codes: auditCheck.codes }
      },
      metrics,
      exposure,
      style,
      required_fields: REQUIRED_FIELDS.slice(),
      holdings,
      transactions: tx,
      validation: validation,
      page: { holdings_page_size: 10, transactions_page_size: 10 }
    };
  }

  function emptyView(reason, extra) {
    extra = extra || {};
    return {
      format: extra.format || 'none',
      synthetic: false,
      connected: false,
      verified: false,
      account_alias: null,
      as_of: {
        observed_at: null, balance_as_of: null, holdings_as_of: null, transactions_refreshed_at: null,
        source_metadata_updated_at: null, source_metadata_updated_at_meaning: null, timezone: null
      },
      coverage: {
        request_from: null, request_to: null, actual_from: null, actual_to: null,
        is_full_history: false, inception_evidence: null, transaction_pages: 0,
        has_remaining_transaction_page: false, has_remaining_holdings_page: false,
        queries: [], expanded_query_same_window: false, expanded_query_effect: null,
        not_full_history_reason: null
      },
      counts: { accounts: 0, holdings: 0, transactions: 0, securities: 0, holding_types: {} },
      recon: { status: 'unavailable', currency: null, residual: null, residual_present: false, do_not_plug: true, note: reason },
      quality: { status: null, unavailable: [reason], metric_policy: {}, anomaly_count: 0, audit_present: false, audit_cross_check: { compared: 0, mismatches: 0, codes: [] } },
      metrics: nullMetrics(reason),
      exposure: null,
      style: null,
      required_fields: REQUIRED_FIELDS.slice(),
      holdings: [],
      transactions: [],
      validation: extra.validation || { ok: false, errors: [{ code: reason }], warnings: [] },
      page: { holdings_page_size: 10, transactions_page_size: 10 }
    };
  }

  function load(doc) {
    const validation = validate(doc);
    if (!validation.ok) return emptyView('validation_failed', { validation: validation, format: validation.format });
    if (validation.format === 'ace-test-input/1') return adaptAttachment(doc, validation);
    return emptyView('unrecognized_schema', { validation: validation });
  }

  function pageSlice(rows, page, size) {
    const list = rows || [];
    const s = size > 0 ? size : 10;
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / s) || 1);
    const p = Math.min(Math.max(1, page || 1), pages);
    const start = (p - 1) * s;
    return { page: p, pages: pages, size: s, total: total, rows: list.slice(start, start + s) };
  }

  return {
    ATTACHMENT_SCHEMA,
    SYNTHETIC_SCHEMA,
    ACCOUNT,
    METRIC_KEYS,
    REQUIRED_FIELDS,
    parseDecimal,
    isFiniteNumber,
    isSynthetic,
    validate,
    load,
    emptyView,
    pageSlice,
    unitsConfirmed,
    metric,
    costBasisTotalConfirmed,
    recomputeMarked,
    nearNumber
  };
});
