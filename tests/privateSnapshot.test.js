'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ps = require('../lib/privateSnapshot');

const root = path.join(__dirname, '..');
const syntheticPath = path.join(__dirname, 'fixtures', 'synthetic-ib-snapshot.json');

function loadSynthetic() {
  return JSON.parse(fs.readFileSync(syntheticPath, 'utf8'));
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

describe('SYNTHETIC fixture hygiene', () => {
  it('tracked fixture is labeled SYNTHETIC and not real financial data', () => {
    const raw = fs.readFileSync(syntheticPath, 'utf8');
    const doc = JSON.parse(raw);
    assert.match(doc.purpose, /SYNTHETIC/);
    assert.equal(doc.privacy.contains_real_financial_data, false);
    assert.equal(doc.privacy.classification, 'synthetic');
    assert.equal(doc.privacy.account_alias, 'ib-primary');
    assert.doesNotMatch(raw, /access_token/i);
    assert.doesNotMatch(raw, /account_id/);
  });
});

describe('validate + load SYNTHETIC attachment schema', () => {
  it('accepts the SYNTHETIC fixture and returns counts without inventing TWR', () => {
    const doc = loadSynthetic();
    const v = ps.validate(doc);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.synthetic, true);
    const view = ps.load(doc);
    assert.equal(view.connected, true);
    assert.equal(view.synthetic, true);
    assert.equal(view.verified, false);
    assert.equal(view.counts.holdings, 5);
    assert.equal(view.counts.transactions, 2);
    assert.equal(view.counts.securities, 5);
    assert.equal(view.counts.holding_types.equity, 1);
    assert.equal(view.counts.holding_types.etf, 1);
    assert.equal(view.counts.holding_types.cash, 1);
    assert.equal(view.counts.holding_types.derivative, 2);
    assert.equal(view.metrics.twr_inception.status, 'null');
    assert.equal(view.metrics.twr_inception.reason, 'nav_history_incomplete');
    assert.equal(view.metrics.xirr_inception.reason, 'cashflows_incomplete');
    assert.equal(view.metrics.drawdown_inception.reason, 'return_series_incomplete');
    assert.equal(view.metrics.benchmark_qqq.reason, 'benchmark_requires_return_series');
    assert.equal(view.metrics.day_pl.reason, 'plaid_holdings_no_daily_pl');
    assert.equal(view.metrics.realized_account.reason, 'lots_or_cashflows_incomplete');
    assert.equal(view.metrics.unrealized.reason, 'cost_basis_semantics_unconfirmed');
    assert.equal(view.metrics.stock_unrealized_account.reason, 'cost_basis_semantics_unconfirmed');
    assert.equal(view.metrics.cumulative_total_return.reason, 'equity_return_history_incomplete');
    assert.equal(view.metrics.theoretical_max_loss.reason, 'marked_value_is_not_maximum_loss');
    assert.equal(view.metrics.mv_gross.status, 'ok');
    assert.equal(view.metrics.mv_net.status, 'ok');
    assert.equal(view.style.growth_value.status, 'null');
    assert.equal(view.style.aggressive_conservative.status, 'null');
    assert.equal(view.metrics.assignment_cash_short_puts.reason, 'option_unit_unconfirmed');
    assert.equal(view.metrics.cash_cover_short_puts.reason, 'option_unit_unconfirmed');
    assert.equal(view.metrics.dollar_per_one_pct.reason, 'delta_unavailable');
    assert.equal(view.metrics.strategy_hist_cost.reason, 'qty_book_change_or_no_audit');
    assert.equal(view.metrics.leverage_over_nav.status, 'null');
    assert.equal(view.metrics.financing_ratio.status, 'null');
  });

  it('keeps residual explicit and does not plug', () => {
    const view = ps.load(loadSynthetic());
    assert.equal(view.recon.do_not_plug, true);
    assert.equal(view.recon.status, 'unreconciled');
    assert.equal(view.recon.residual_present, true);
    assert.equal(view.metrics.recon_holdings_minus_balance.status, 'ok');
    assert.equal(view.metrics.recon_holdings_minus_balance.reason, 'unreconciled');
  });

  it('lists zero-MV derivative as unknown open status, not expired', () => {
    const view = ps.load(loadSynthetic());
    const zero = view.holdings.filter((h) => h.zero_mv);
    assert.equal(zero.length, 1);
    assert.equal(zero[0].open_status, 'unknown_not_assumed_expired');
    assert.equal(zero[0].security_type, 'derivative');
  });

  it('does not treat implied value/(qty*price) as confirmed multiplier', () => {
    const view = ps.load(loadSynthetic());
    const deriv = view.holdings.filter((h) => h.security_type === 'derivative');
    assert.ok(deriv.length >= 1);
    deriv.forEach((h) => {
      assert.equal(h.units_confirmed, false);
      assert.equal(h.implied_multiplier_is_not_confirmation, true);
      assert.equal(h.quantity_unit, null);
      assert.equal(h.contract_multiplier, null);
    });
    assert.equal(view.metrics.assignment_cash_short_puts.value, null);
  });

  it('fees_included_in_amount null forces fee-dependent realized null', () => {
    const view = ps.load(loadSynthetic());
    view.transactions.forEach((t) => {
      assert.equal(t.fees_included_in_amount, null);
      assert.equal(t.realized_pnl.status, 'null');
      assert.equal(t.realized_pnl.reason, 'fees_embedded_unknown');
    });
  });

  it('does not compute equity per-share cost when quantity_unit is unconfirmed', () => {
    const view = ps.load(loadSynthetic());
    const eq = view.holdings.find((h) => h.security_type === 'equity');
    assert.equal(eq.units_confirmed, false);
    assert.equal(eq.cost_per_unit, null);
    assert.equal(eq.hist_cost.value, null);
  });
});

describe('validation boundaries', () => {
  it('rejects forbidden credential keys', () => {
    const doc = clone(loadSynthetic());
    doc.normalized.balances[0].access_token = 'nope';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'forbidden_key'));
  });

  it('rejects a second account alias', () => {
    const doc = clone(loadSynthetic());
    doc.normalized.holdings[0].account_alias = 'ib-other';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'unexpected_account_alias'));
  });

  it('rejects non-USD currency', () => {
    const doc = clone(loadSynthetic());
    doc.normalized.holdings[0].currency = 'EUR';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'currency_unsupported'));
  });

  it('rejects inverted request dates', () => {
    const doc = clone(loadSynthetic());
    doc.coverage.request.date_from = '2026-11-21';
    doc.coverage.request.date_to = '2026-08-24';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'date_range_inverted'));
  });

  it('rejects malformed transaction dates', () => {
    const doc = clone(loadSynthetic());
    doc.normalized.transactions[0].date = '11/09/2026';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'date_invalid'));
  });

  it('rejects non-numeric institution_value strings', () => {
    const doc = clone(loadSynthetic());
    doc.normalized.holdings[0].institution_value = 'n/a';
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'numeric_invalid'));
  });

  it('treats empty string as missing, not zero', () => {
    assert.equal(ps.parseDecimal(''), null);
    assert.equal(ps.parseDecimal(null), null);
    assert.equal(ps.parseDecimal('0'), 0);
    assert.equal(ps.parseDecimal(0), 0);
    assert.equal(ps.parseDecimal('Infinity'), null);
    assert.equal(ps.parseDecimal(Number.NaN), null);
  });

  it('warns when a transaction page has a next page', () => {
    const doc = clone(loadSynthetic());
    doc.coverage.pagination.has_remaining_transaction_page = true;
    doc.coverage.pagination.transaction_pages[0].has_next_page = true;
    const v = ps.validate(doc);
    assert.equal(v.ok, true);
    assert.ok(v.warnings.some((w) => w.code === 'transactions_paginated_incomplete'));
    assert.ok(v.warnings.some((w) => w.code === 'transaction_page_has_next'));
  });

  it('errors when holdings hit the truncation guard', () => {
    const doc = clone(loadSynthetic());
    doc.coverage.pagination.holdings_limit = 5;
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'holdings_truncation_guard'));
  });

  it('refuses verified-full-history without inception evidence', () => {
    const doc = clone(loadSynthetic());
    doc.coverage.actual_transaction_dates.is_full_history = true;
    doc.coverage.actual_transaction_dates.earliest_available_in_source = null;
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'verified_without_inception_evidence'));
  });

  it('count mismatch is an error', () => {
    const doc = clone(loadSynthetic());
    doc.coverage.counts.holdings = 99;
    const v = ps.validate(doc);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.code === 'count_mismatch'));
  });

  it('emptyView is connected=false and every metric is null (no blank-model crash)', () => {
    const view = ps.emptyView('disconnected');
    assert.equal(view.connected, false);
    assert.equal(view.holdings.length, 0);
    ps.METRIC_KEYS.forEach((k) => {
      assert.equal(view.metrics[k].status, 'null', k);
      assert.equal(view.metrics[k].value, null, k);
    });
  });

  it('invalid document does not throw; load returns disconnected view', () => {
    const view = ps.load(null);
    assert.equal(view.connected, false);
    assert.equal(view.metrics.source_balance.value, null);
  });
});

describe('pagination helper', () => {
  it('pages holdings and clamps out-of-range pages', () => {
    const rows = Array.from({ length: 19 }, (_, i) => ({ i: i }));
    const p1 = ps.pageSlice(rows, 1, 10);
    assert.equal(p1.pages, 2);
    assert.equal(p1.total, 19);
    assert.equal(p1.rows.length, 10);
    const p2 = ps.pageSlice(rows, 2, 10);
    assert.equal(p2.rows.length, 9);
    const p0 = ps.pageSlice(rows, 0, 10);
    assert.equal(p0.page, 1);
    const p9 = ps.pageSlice(rows, 99, 10);
    assert.equal(p9.page, 2);
    const empty = ps.pageSlice([], 1, 10);
    assert.equal(empty.pages, 1);
    assert.equal(empty.rows.length, 0);
  });
});

describe('optional real private snapshot (counts only)', () => {
  const candidates = [
    process.env.ACE_PRIVATE_SNAPSHOT_PATH,
    path.join(root, 'private/ib/latest.view.json')
  ].filter(Boolean);
  const realPath = candidates.find((p) => fs.existsSync(p));
  const currentPath = path.join(root, 'private/ib/ace-test-input-current.json');

  it('if present: 19 holdings, 42 transactions, 27 securities, ib-primary only', () => {
    if (!realPath) {
      assert.ok(true, 'real snapshot not on this machine');
      return;
    }
    const doc = JSON.parse(fs.readFileSync(realPath, 'utf8'));
    const v = ps.validate(doc);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.synthetic, false);
    const view = ps.load(doc);
    assert.equal(view.counts.holdings, 19);
    assert.equal(view.counts.transactions, 42);
    assert.equal(view.counts.securities, 27);
    assert.equal(view.counts.holding_types.equity, 7);
    assert.equal(view.counts.holding_types.etf, 1);
    assert.equal(view.counts.holding_types.cash, 1);
    assert.equal(view.counts.holding_types.derivative, 10);
    assert.equal(view.account_alias, 'ib-primary');
    assert.equal(view.verified, false);
    assert.equal(view.coverage.is_full_history, false);
    assert.equal(view.recon.residual_present, true);
    assert.equal(view.recon.do_not_plug, true);
    assert.equal(view.metrics.assignment_cash_short_puts.status, 'null');
    assert.equal(view.metrics.twr_inception.status, 'null');
    assert.equal(view.metrics.xirr_inception.status, 'null');
    assert.ok(view.holdings.every((h) => h.units_confirmed === false));
    assert.equal(view.quality.anomaly_count > 0, true);
    const p = ps.pageSlice(view.holdings, 1, view.page.holdings_page_size);
    assert.equal(p.pages, 2);
  });

  it('current snapshot: certified returns null; marked values independently match audit; no tickers in this assertion', () => {
    if (!fs.existsSync(currentPath)) {
      assert.ok(true, 'current snapshot not on this machine');
      return;
    }
    const doc = JSON.parse(fs.readFileSync(currentPath, 'utf8'));
    const v = ps.validate(doc);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    const view = ps.load(doc);
    assert.equal(view.counts.holdings, 19);
    assert.equal(view.counts.transactions, 42);
    assert.equal(view.counts.securities, 27);
    assert.equal(view.counts.holding_types.equity, 7);
    const eq = view.holdings.filter((h) => h.security_type === 'equity');
    assert.equal(eq.length, 7);
    eq.forEach((h) => {
      assert.equal(h.source_cost_basis.status, 'ok');
      assert.equal(h.source_cost_basis.semantics_confirmed, false);
      assert.equal(h.certified_unrealized_usd.status, 'null');
      assert.equal(h.certified_unrealized_usd.reason, 'cost_basis_semantics_unconfirmed');
      assert.equal(h.certified_unrealized_pct.status, 'null');
      assert.equal(h.total_return.status, 'null');
      assert.equal(h.equity_subset_share.status, 'ok');
      assert.equal(h.nav_share_provisional.status, 'ok');
      assert.equal(h.nav_share_provisional.reason, 'unreconciled_source_balance_denominator');
    });
    view.holdings.filter((h) => h.security_type === 'derivative').forEach((h) => {
      assert.equal(h.units_confirmed, false);
      assert.equal(h.implied_multiplier_is_not_confirmation, true);
      assert.equal(h.certified_unrealized_usd.reason, 'not_stock_holding');
    });
    assert.equal(view.metrics.theoretical_max_loss.status, 'null');
    assert.equal(view.metrics.notional_gross.status, 'null');
    assert.equal(view.metrics.mv_gross.status, 'ok');
    assert.equal(view.metrics.mv_net.status, 'ok');
    assert.equal(view.exposure.equity_subset_n, 7);
    assert.equal(view.exposure.equity_subset_top1_share.status, 'ok');
    assert.equal(view.exposure.parsed_short_call_n, 0);
    assert.equal(view.exposure.short_equity_n, 0);
    assert.equal(view.coverage.is_full_history, false);
    assert.equal(view.coverage.queries.length, 2);
    assert.equal(view.coverage.expanded_query_same_window, true);
    assert.equal(view.coverage.queries.every((q) => q.final_cursor_is_null && q.pages === 1 && q.row_count === 42), true);
    assert.equal(view.as_of.balance_as_of, null);
    assert.equal(view.as_of.holdings_as_of, null);
    assert.ok(view.as_of.source_metadata_updated_at_meaning);
    assert.equal(view.quality.audit_present, true);
    assert.equal(view.quality.audit_cross_check.mismatches, 0);
    assert.ok(view.quality.audit_cross_check.compared >= 6);
    assert.equal(view.style.growth_value.status, 'null');
    assert.equal(view.style.sector.status, 'null');
    assert.equal(view.style.aggressive_conservative.status, 'null');
    assert.equal(view.style.equity_positive_quantity, 7);
    assert.equal(view.style.derivative_negative_quantity, 9);
    assert.equal(view.style.derivative_positive_quantity, 1);
    assert.equal(view.style.transaction_types.buy, 26);
    assert.equal(view.style.transaction_types.sell, 16);
    assert.equal((view.style.parsed_option_rights && view.style.parsed_option_rights.P) || 0, 10);
  });
});

describe('SYNTHETIC metrics boundary', () => {
  const boundaryPath = path.join(__dirname, 'fixtures', 'synthetic-metrics-boundary.json');

  function loadBoundary() {
    return JSON.parse(fs.readFileSync(boundaryPath, 'utf8'));
  }

  it('does not certify AAA-like rows; does certify declared total cost; zero cost blocks percent', () => {
    const view = ps.load(loadBoundary());
    assert.equal(view.connected, true);
    const aaa = view.holdings.find((h) => h.ticker === 'AAA');
    const bbb = view.holdings.find((h) => h.ticker === 'BBB');
    const zzz = view.holdings.find((h) => h.ticker === 'ZZZ');
    assert.equal(aaa.certified_unrealized_usd.status, 'null');
    assert.equal(aaa.certified_unrealized_usd.reason, 'cost_basis_semantics_unconfirmed');
    assert.equal(aaa.source_cost_basis.status, 'ok');
    assert.equal(aaa.source_cost_basis.semantics_confirmed, false);
    assert.equal(aaa.total_return.status, 'null');
    assert.equal(bbb.certified_unrealized_usd.status, 'ok');
    assert.equal(bbb.certified_unrealized_usd.value, 100);
    assert.equal(bbb.certified_unrealized_pct.value, 0.25);
    assert.equal(zzz.certified_unrealized_usd.status, 'ok');
    assert.equal(zzz.certified_unrealized_usd.value, 20);
    assert.equal(zzz.certified_unrealized_pct.status, 'null');
    assert.equal(zzz.certified_unrealized_pct.reason, 'cost_basis_zero_denominator');
    assert.equal(view.metrics.stock_unrealized_account.status, 'null');
    assert.equal(view.metrics.stock_unrealized_account.reason, 'cost_basis_semantics_unconfirmed');
  });

  it('does not treat option MTM as stock return and does not use implied 100 as units', () => {
    const view = ps.load(loadBoundary());
    const put = view.holdings.find((h) => h.ticker === 'AAA260918P00100000');
    const call = view.holdings.find((h) => h.ticker === 'BBB260918C00050000');
    const putUnits = view.holdings.find((h) => h.ticker === 'FAKE260918P00050000');
    assert.equal(put.certified_unrealized_usd.reason, 'not_stock_holding');
    assert.equal(put.units_confirmed, false);
    assert.equal(put.implied_multiplier, 100);
    assert.equal(put.implied_multiplier_is_not_confirmation, true);
    assert.equal(call.option_right, 'C');
    assert.equal(call.side, 'short');
    assert.equal(call.units_confirmed, false);
    assert.equal(putUnits.units_confirmed, true);
    assert.equal(view.metrics.notional_gross.status, 'null');
    assert.equal(view.exposure.parsed_short_call_n, 1);
    assert.equal(view.metrics.theoretical_max_loss.status, 'null');
    assert.equal(view.metrics.theoretical_max_loss.reason, 'marked_value_is_not_maximum_loss');
  });

  it('independently recomputes marked gross/net and equity-subset concentration', () => {
    const view = ps.load(loadBoundary());
    assert.equal(view.metrics.mv_net.value, 6650);
    assert.equal(view.metrics.mv_gross.value, 7190);
    assert.equal(view.metrics.mv_net_ex_cash.value, 1650);
    assert.equal(view.metrics.mv_gross_ex_cash.value, 2190);
    assert.equal(view.exposure.equity_subset_marked_value.value, 1520);
    assert.ok(Math.abs(view.exposure.equity_subset_top1_share.value - 1000 / 1520) < 1e-12);
    assert.ok(Math.abs(view.exposure.equity_subset_top2_share.value - 1500 / 1520) < 1e-12);
    const etf = view.holdings.find((h) => h.security_type === 'etf');
    assert.equal(etf.equity_subset_share.status, 'null');
    assert.equal(etf.equity_subset_share.reason, 'not_ordinary_equity');
    assert.equal(view.quality.audit_cross_check.mismatches, 0);
    assert.ok(view.quality.audit_cross_check.compared >= 6);
  });

  it('NAV-denominator weights are provisional; zero vs unknown', () => {
    const view = ps.load(loadBoundary());
    const aaa = view.holdings.find((h) => h.ticker === 'AAA');
    assert.equal(aaa.nav_share_provisional.status, 'ok');
    assert.equal(aaa.nav_share_provisional.reason, 'unreconciled_source_balance_denominator');
    const empty = ps.parseDecimal('');
    assert.equal(empty, null);
    assert.equal(ps.parseDecimal(0), 0);
  });

  it('style is counts only; omitted date_from probe is not full history', () => {
    const view = ps.load(loadBoundary());
    assert.equal(view.style.holding_types.equity, 3);
    assert.equal(view.style.transaction_types.buy, 2);
    assert.equal(view.style.transaction_types.sell, 1);
    assert.equal(view.style.active_dates_in_returned_window, 3);
    assert.equal(view.style.growth_value.status, 'null');
    assert.equal(view.style.sector.status, 'null');
    assert.equal(view.coverage.queries.length, 2);
    assert.equal(view.coverage.expanded_query_same_window, true);
    assert.equal(view.coverage.is_full_history, false);
    assert.equal(view.as_of.balance_as_of, null);
  });

  it('does not copy audit certified fields when semantics are unconfirmed', () => {
    const doc = loadBoundary();
    doc.quality.metric_source_audit.stock_returns[0].certified_unrealized_pnl_usd = 999;
    const view = ps.load(doc);
    const aaa = view.holdings.find((h) => h.ticker === 'AAA');
    assert.equal(aaa.certified_unrealized_usd.status, 'null');
    assert.ok(view.quality.audit_cross_check.codes.includes('audit_certified_without_semantics'));
  });

  it('flags audit concentration mismatch without using the precomputed value', () => {
    const doc = loadBoundary();
    doc.quality.metric_source_audit.concentration_and_marked_values.signed_all_holdings_value = '1';
    const view = ps.load(doc);
    assert.equal(view.metrics.mv_net.value, 6650);
    assert.ok(view.quality.audit_cross_check.mismatches >= 1);
  });
});
