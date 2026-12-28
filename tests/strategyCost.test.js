'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sc = require('../lib/strategyCost');

const root = path.join(__dirname, '..');

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
}

function eq(overrides) {
  return Object.assign({ ticker: 'TEST', qty: 100, cost: 10000, mv: 12000, price: 120 }, overrides);
}

function inputsFor(ticker, row, extra) {
  return Object.assign({ schema_version: 1, tickers: { [ticker]: row } }, extra);
}

describe('economic strategy cost formula', () => {
  it('computes broker and strategy per share from complete inputs (two decimals)', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'AAA', qty: 100, cost: 10000 }),
      inputsFor('AAA', {
        historicalRealizedStockNetProfit: 1000,
        historicalRealizedStockNetProfitAlreadyEmbedded: false,
        historicalRealizedOptionNetProfit: 500,
        historicalRealizedOptionNetProfitAlreadyEmbedded: false,
        status: 'verified'
      })
    );
    assert.equal(costs.brokerCostPerShare, 100);
    assert.equal(costs.strategyCostPerShare, 85);
    assert.equal(costs.status, 'verified');
    assert.equal(costs.coverage.historicalRealizedStockNetProfit, 'present');
    assert.equal(costs.coverage.historicalRealizedOptionNetProfit, 'present');
  });

  it('treats unknown realized P&L as null, not 0 (missing vs zero)', () => {
    const missing = sc.computeEquityCosts(
      eq({ ticker: 'BBB', qty: 50, cost: 5000 }),
      inputsFor('BBB', {
        historicalRealizedStockNetProfit: null,
        historicalRealizedOptionNetProfit: null
      })
    );
    assert.equal(missing.brokerCostPerShare, 100);
    assert.equal(missing.strategyCostPerShare, null);
    assert.equal(missing.status, 'partial');
    assert.equal(missing.components.historicalRealizedStockNetProfitNotAlreadyEmbedded, null);

    const zeroProfit = sc.computeEquityCosts(
      eq({ ticker: 'BBB', qty: 50, cost: 5000 }),
      inputsFor('BBB', {
        historicalRealizedStockNetProfit: 0,
        historicalRealizedOptionNetProfit: 0,
        status: 'verified'
      })
    );
    assert.equal(zeroProfit.strategyCostPerShare, 100);
    assert.equal(zeroProfit.status, 'verified');
  });

  it('marks partial when only one realized leg is present', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'CCC' }),
      inputsFor('CCC', {
        historicalRealizedStockNetProfit: 200,
        historicalRealizedStockNetProfitAlreadyEmbedded: false,
        historicalRealizedOptionNetProfit: null,
        historicalRealizedOptionNetProfitAlreadyEmbedded: false
      })
    );
    assert.equal(costs.brokerCostPerShare, 100);
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(costs.status, 'partial');
    assert.equal(costs.coverage.historicalRealizedStockNetProfit, 'present');
    assert.equal(costs.coverage.historicalRealizedOptionNetProfit, 'missing');
  });

  it('does not double-count realized P&L already embedded in broker book', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'DDD', qty: 10, cost: 1000 }),
      inputsFor('DDD', {
        historicalRealizedStockNetProfit: 400,
        historicalRealizedStockNetProfitAlreadyEmbedded: true,
        historicalRealizedOptionNetProfit: 250,
        historicalRealizedOptionNetProfitAlreadyEmbedded: true,
        status: 'verified'
      })
    );
    assert.equal(costs.strategyCostPerShare, 100);
    assert.equal(costs.coverage.historicalRealizedStockNetProfit, 'embedded');
    assert.equal(costs.coverage.historicalRealizedOptionNetProfit, 'embedded');
    assert.equal(costs.components.historicalRealizedStockNetProfitNotAlreadyEmbedded, 0);
    assert.equal(costs.components.historicalRealizedOptionNetProfitNotAlreadyEmbedded, 0);
  });

  it('treats embedded+null as known zero-not-embedded, so strategy can compute', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'EEE', qty: 10, cost: 1000 }),
      inputsFor('EEE', {
        historicalRealizedStockNetProfit: null,
        historicalRealizedStockNetProfitAlreadyEmbedded: true,
        historicalRealizedOptionNetProfit: 200,
        historicalRealizedOptionNetProfitAlreadyEmbedded: false,
        status: 'verified'
      })
    );
    assert.equal(costs.strategyCostPerShare, 80);
    assert.equal(costs.coverage.historicalRealizedStockNetProfit, 'embedded');
  });

  it('keeps the negative P&L sign (losses raise economic cost)', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'FFF', qty: 10, cost: 1000 }),
      inputsFor('FFF', {
        historicalRealizedStockNetProfit: -200,
        historicalRealizedOptionNetProfit: -50,
        status: 'verified'
      })
    );
    assert.equal(costs.strategyCostPerShare, 125);
  });

  it('allows negative strategy cost when realized profit exceeds book', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'GGG', qty: 10, cost: 1000 }),
      inputsFor('GGG', {
        historicalRealizedStockNetProfit: 2000,
        historicalRealizedOptionNetProfit: 0,
        status: 'verified'
      })
    );
    assert.equal(costs.brokerCostPerShare, 100);
    assert.equal(costs.strategyCostPerShare, -100);
    assert.equal(sc.formatCostPair(costs), '(100.00, -100.00)');
  });

  it('is qty0-safe: no division, both per-share fields null', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'HHH', qty: 0, cost: 500 }),
      inputsFor('HHH', {
        historicalRealizedStockNetProfit: 10,
        historicalRealizedOptionNetProfit: 5,
        status: 'verified'
      })
    );
    assert.equal(costs.brokerCostPerShare, null);
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(costs.status, 'qty0');
    assert.equal(costs.coverage.currentShares, 'zero');
    assert.equal(sc.formatCostPair(costs), '(\u2014, \u2014)');
  });

  it('does not invent 0 when book or shares are missing', () => {
    const noBook = sc.computeEquityCosts(
      { ticker: 'III', qty: 10, cost: null },
      inputsFor('III', {
        historicalRealizedStockNetProfit: 1,
        historicalRealizedOptionNetProfit: 1
      })
    );
    assert.equal(noBook.brokerCostPerShare, null);
    assert.equal(noBook.strategyCostPerShare, null);
    assert.equal(noBook.status, 'missing');

    const noQty = sc.computeEquityCosts(
      { ticker: 'III', qty: null, cost: 1000 },
      inputsFor('III', {
        historicalRealizedStockNetProfit: 1,
        historicalRealizedOptionNetProfit: 1
      })
    );
    assert.equal(noQty.brokerCostPerShare, null);
    assert.equal(noQty.strategyCostPerShare, null);
    assert.equal(noQty.status, 'missing');
  });

  it('does not use options premium_total as realized profit', () => {
    const costs = sc.computeEquityCosts(eq({ ticker: 'KKK', qty: 100, cost: 10000 }), {
      schema_version: 1,
      tickers: {
        KKK: {
          historicalRealizedStockNetProfit: null,
          historicalRealizedOptionNetProfit: null,
          premium_total: 9999
        }
      }
    });
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(costs.status, 'partial');
  });
});

describe('qty and as-of join guards', () => {
  it('does not apply a 71-share book basis to a 100-share display position', () => {
    const costs = sc.computeEquityCosts(
      {
        ticker: 'HIMS',
        qty: 100,
        cost: 3671.4017,
        mv: 2600,
        price: 26,
        pending_plaid: true,
        plaid_qty: 71
      },
      {
        records: [{
          ticker: 'HIMS',
          shares: '71.0000000000',
          book_cost_total: '3004.4017',
          book_cost_per_share: '42.3155169014',
          unembedded_realized_stock_pnl: null,
          unembedded_realized_option_pnl: null,
          strategy_cost_per_share: null,
          status: 'partial',
          asof: '2026-11-10T14:11:47+08:00',
          display: { validate_shares_before_join: true, strategy_display_mode: 'pending' },
          known_components: {
            realized_option_pnl_subtotal_excluding_detected_assignment_candidates: '-7003.88',
            is_complete_unembedded_total: false
          }
        }]
      },
      { holdingsAsOf: '2026-11-10 05:45 CST' }
    );
    assert.equal(costs.status, 'qty_mismatch');
    assert.equal(costs.brokerCostPerShare, null);
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(costs.strategyApproximatePerShare, null);
    assert.notEqual(costs.brokerCostPerShare, sc.round2(3004.4017 / 71));
    assert.notEqual(costs.brokerCostPerShare, sc.round2(3671.4017 / 100));
    assert.equal(sc.formatCostPair(costs), '(\u2014, \u2014)');
  });

  it('uses the HIMS 100-share bridge only when qty, as-of, and snapshot_kind match', () => {
    const costs = sc.computeEquityCosts(
      {
        ticker: 'HIMS',
        qty: 100,
        cost: 3671.4017,
        mv: 2600,
        price: 26,
        pending_plaid: true,
        plaid_qty: 71
      },
      {
        asof: '2026-11-10T14:27:43+08:00',
        records: [{
          ticker: 'HIMS',
          shares: '71',
          book_cost_total: '3004.4017',
          unembedded_realized_stock_pnl: null,
          unembedded_realized_option_pnl: null,
          strategy_cost_per_share: null,
          status: 'partial',
          asof: '2026-11-10T14:27:43+08:00',
          display: { validate_shares_before_join: true, strategy_display_mode: 'pending' },
          known_components: {
            realized_option_net_excluding_embedded_puts_in_covered_period: '-6879.67275',
            strategy_cost_per_share_if_no_earlier_unembedded_pnl: '139.2123161972'
          },
          alternative_snapshots: [{
            snapshot_kind: 'confirmed_post_plaid_fill_bridge',
            shares: '100',
            book_cost_total: '3672.401787',
            book_cost_per_share: '36.72401787',
            unembedded_realized_stock_pnl: null,
            unembedded_realized_option_pnl: null,
            strategy_cost_per_share: null,
            status: 'partial',
            asof: '2026-11-10T14:27:43+08:00',
            display: { validate_shares_before_join: true, strategy_display_mode: 'pending' },
            known_components: {
              realized_option_net_in_covered_period: '-6879.67275',
              strategy_cost_per_share_if_no_earlier_unembedded_pnl: '105.52074537'
            }
          }]
        }]
      },
      { holdingsAsOf: '2026-11-10 05:45 CST' }
    );
    assert.equal(costs.status, 'partial');
    assert.equal(costs.brokerCostPerShare, 36.72);
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(costs.strategyApproximatePerShare, null);
    assert.equal(costs.join.snapshotKind, 'confirmed_post_plaid_fill_bridge');
    assert.equal(costs.join.plaidShares, 71);
    assert.equal(costs.join.plaidBook, 3004.4017);
    assert.equal(sc.parseDecimal(costs.knownComponents.realized_option_net_in_covered_period), -6879.67275);
    assert.equal(costs.observedPeriod && costs.observedPeriod.strategyCostPerShare, 105.52);
    assert.equal(sc.formatCostPair(costs), '(36.72, \u2014)');
    assert.notEqual(sc.displayedStrategyPerShare(costs), 105.52);
    assert.equal(costs.displayBookTotal, 3672.401787);
    assert.equal(costs.bookSource, 'confirmed_post_plaid_fill_bridge');
    assert.equal(costs.displayUnrealized, -1072.4);
    assert.equal(costs.rawOverlayBook, 3671.4017);
    assert.equal(costs.plaidOfficial.shares, 71);
    assert.equal(costs.plaidOfficial.bookCostTotal, 3004.4017);
    assert.equal(costs.brokerCostPerShare, sc.round2(costs.displayBookTotal / 100));
    assert.notEqual(costs.bookSource, 'plaid_holdings');
  });

  it('applies the same 71-share book when display qty matches 71', () => {
    const costs = sc.computeEquityCosts(
      { ticker: 'HIMS', qty: 71, cost: 3004.4017, mv: 1846, price: 26 },
      {
        records: [{
          ticker: 'HIMS',
          shares: '71',
          book_cost_total: '3004.4017',
          unembedded_realized_stock_pnl: null,
          unembedded_realized_option_pnl: null,
          strategy_cost_per_share: null,
          status: 'partial',
          display: { validate_shares_before_join: true, strategy_display_mode: 'pending' }
        }]
      }
    );
    assert.equal(costs.status, 'partial');
    assert.equal(costs.brokerCostPerShare, 42.32);
    assert.equal(costs.strategyCostPerShare, null);
  });

  it('carries last audited historical cost when as-of moved but qty and remaining book match', () => {
    const costs = sc.computeEquityCosts(
      { ticker: 'SPCX', qty: 440, cost: 59150.1687, mv: 59078.8, price: 134.27 },
      {
        asof: '2026-11-01T00:00:00+08:00',
        records: [{
          ticker: 'SPCX',
          shares: '440',
          book_cost_total: '59150.1687',
          unembedded_realized_stock_pnl: '527.25',
          unembedded_realized_option_pnl: '5275.06',
          strategy_cost_per_share: null,
          status: 'approximate',
          asof: '2026-11-01T00:00:00+08:00',
          coverage: {
            queried_history_from: '2025-01-01',
            queried_history_to: '2026-11-09',
            since_inception_verified: false,
            full_history_complete: false
          },
          display: {
            validate_shares_before_join: true,
            strategy_display_mode: 'approximate_audited_history',
            strategy_approximate_per_share: '121.2451170438'
          }
        }]
      },
      { holdingsAsOf: '2026-11-11 05:45 CST' }
    );
    assert.equal(costs.brokerCostPerShare, 134.43);
    assert.equal(costs.strategyApproximatePerShare, 121.25);
    assert.equal(costs.status, 'approximate');
    assert.equal(costs.coverage.asofJoin, 'carried');
    assert.equal(costs.coverage.queriedHistoryTo, '2026-11-09');
    assert.equal(costs.coverage.sinceInceptionVerified, false);
    assert.equal(costs.join.carryForward, true);
  });

  it('withholds strategy when remaining book changed; restamping as-of to today does not bypass', () => {
    const costs = sc.computeEquityCosts(
      { ticker: 'RKLB', qty: 600, cost: 50000, mv: 31842, price: 53.07 },
      {
        asof: '2026-11-11T20:00:00+08:00',
        records: [{
          ticker: 'RKLB',
          shares: '600',
          book_cost_total: '47736.8781',
          unembedded_realized_stock_pnl: null,
          unembedded_realized_option_pnl: null,
          status: 'approximate',
          asof: '2026-11-11T20:00:00+08:00',
          coverage: {
            queried_history_from: '2025-01-01',
            queried_history_to: '2026-11-09',
            since_inception_verified: false
          },
          known_components: {
            realized_stock_net_in_covered_period: '15068.98268',
            realized_option_net_excluding_embedded_puts_in_covered_period: '11306.7092296',
            strategy_cost_per_share_if_no_earlier_unembedded_pnl: '35.601976984'
          },
          display: {
            validate_shares_before_join: true,
            strategy_display_mode: 'approximate_audited_history',
            strategy_approximate_per_share: '35.601976984'
          }
        }]
      },
      { holdingsAsOf: '2026-11-11 05:45 CST' }
    );
    assert.equal(costs.brokerCostPerShare, sc.round2(50000 / 600));
    assert.equal(costs.strategyApproximatePerShare, null);
    assert.equal(costs.strategyCostPerShare, null);
    assert.equal(sc.displayedStrategyPerShare(costs), null);
    assert.equal(costs.coverage.queriedHistoryTo, '2026-11-09');
    assert.notEqual(costs.coverage.queriedHistoryTo, '2026-11-11');
  });

  it('qty change withholds historical even if old cost-inputs as-of is rewritten to today', () => {
    const costs = sc.computeEquityCosts(
      { ticker: 'RKLB', qty: 750, cost: 47736.8781, mv: 39000, price: 52 },
      {
        asof: '2026-11-11T20:00:00+08:00',
        records: [{
          ticker: 'RKLB',
          shares: '600',
          book_cost_total: '47736.8781',
          status: 'approximate',
          asof: '2026-11-11T20:00:00+08:00',
          coverage: { queried_history_to: '2026-11-09', since_inception_verified: false },
          display: {
            validate_shares_before_join: true,
            strategy_display_mode: 'approximate_audited_history',
            strategy_approximate_per_share: '35.601976984'
          }
        }]
      },
      { holdingsAsOf: '2026-11-11 05:45 CST' }
    );
    assert.equal(costs.status, 'qty_mismatch');
    assert.equal(costs.strategyApproximatePerShare, null);
    assert.equal(sc.displayedStrategyPerShare(costs), null);
  });
});

describe('future full-history path (fixture, not live data)', () => {
  it('computes verified strategy when both unembedded legs are later supplied', () => {
    const costs = sc.computeEquityCosts(
      eq({ ticker: 'RKLB', qty: 600, cost: 47736.8781 }),
      {
        records: [{
          ticker: 'RKLB',
          shares: '600',
          book_cost_total: '47736.8781',
          unembedded_realized_stock_pnl: '198.90',
          unembedded_realized_option_pnl: '5925.502724',
          strategy_cost_per_share: null,
          status: 'verified',
          display: { validate_shares_before_join: true, strategy_display_mode: 'exact' },
          coverage: { full_history_complete: true }
        }]
      }
    );
    const expected = sc.round2((47736.8781 - 198.90 - 5925.502724) / 600);
    assert.equal(costs.status, 'verified');
    assert.equal(costs.strategyCostPerShare, expected);
    assert.equal(costs.coverage.fullHistoryComplete, true);
  });
});

describe('applyCostsToSnapshot persistence / compatibility', () => {
  it('attaches costs to every equity and leaves unrelated fields intact', () => {
    const snap = {
      asof: '2026-11-10 05:45 CST',
      nav: 122127.55,
      stock: 109448.1,
      equities: [
        { ticker: 'SPCX', qty: 440, cost: 59150.1687, mv: 59078.8, price: 134.27, color: '#c084fc' },
        { ticker: 'NEW', qty: 3, cost: 30, mv: 33, price: 11, color: '#fff' }
      ],
      options: { short_puts: [{ ticker: 'SPCX', premium_total: 2100 }] }
    };
    const before = JSON.stringify(snap.options);
    sc.applyCostsToSnapshot(snap, {
      schema_version: 1,
      asof: '2026-11-10T14:11:47+08:00',
      tickers: { SPCX: { historicalRealizedStockNetProfit: null, historicalRealizedOptionNetProfit: null } }
    });
    assert.equal(snap.asof, '2026-11-10 05:45 CST');
    assert.equal(snap.nav, 122127.55);
    assert.equal(snap.equities[0].mv, 59078.8);
    assert.equal(snap.equities[0].price, 134.27);
    assert.equal(JSON.stringify(snap.options), before);
    assert.ok(snap.equities[0].costs);
    assert.ok(snap.equities[1].costs);
    assert.equal(snap.equities[1].costs.status, 'partial');
    assert.equal(snap.equities[1].costs.brokerCostPerShare, 10);
    assert.equal(snap.equities[1].costs.strategyCostPerShare, null);
    assert.equal(snap.equity_costs.methodology, sc.METHODOLOGY_ID);
    assert.equal(snap.equity_costs.coverage.held, 2);
  });

  it('is idempotent', () => {
    const snap = { asof: '2026-11-10 05:45 CST', equities: [eq({ ticker: 'ZZZ' })] };
    sc.applyCostsToSnapshot(snap, { tickers: {} });
    const first = JSON.stringify(snap.equities[0].costs);
    sc.applyCostsToSnapshot(snap, { tickers: {} });
    assert.equal(JSON.stringify(snap.equities[0].costs), first);
  });
});

describe('live snapshot + cost-inputs (honest audited window, no fabricated profits)', () => {
  it('exposes two cost fields and a status on every held equity', () => {
    const data = loadJson('data.json');
    const inputs = loadJson('cost-inputs.json');
    const qtyBefore = data.equities.map((e) => [e.ticker, e.qty, e.mv, e.cost, e.price]);
    sc.applyCostsToSnapshot(data, inputs);

    assert.equal(data.equities.length, 9);
    qtyBefore.forEach(([ticker, qty, mv, cost, price], i) => {
      assert.equal(data.equities[i].ticker, ticker);
      assert.equal(data.equities[i].qty, qty);
      assert.equal(data.equities[i].mv, mv);
      assert.equal(data.equities[i].cost, cost);
      assert.equal(data.equities[i].price, price);
    });

    const byTicker = Object.fromEntries(data.equities.map((e) => [e.ticker, e]));

    const expected = {
      SPCX: { qty: 370, book: 49152.7975, cur: 132.85, hist: 103.84, stk: 1633.7488423, opt: 9099.8068414, assign: 161.6220216, covTo: '2026-12-24' },
      RKLB: { qty: 670, book: 51129.6783, cur: 76.31, hist: 36.04, stk: 15068.98268, opt: 11914.9286296, assign: 1846.12243 },
      NVDA: { qty: 70, book: 10358.1002, cur: 147.97, hist: 27.43, stk: 388.31737, opt: 8049.37630, assign: 0, covTo: '2026-12-23' },
      ECHO: { qty: 80, book: 9393.0002, cur: 117.41, hist: 136.42, stk: 0, opt: -1520.4379132, assign: 0 },
      APLD: { qty: 300, book: 10412.8888, cur: 34.71, hist: 23.65, stk: 0, opt: 3318.372476, assign: 687.111166 },
      ASTS: { qty: 100, book: 4305.1013, cur: 43.05, hist: 42.56, stk: 0, opt: 49.4936494, assign: 194.8986624 },
      HIMS: { qty: 100, book: 3672.4018, cur: 36.72, hist: 105.52, stk: 0, opt: -6879.67275, assign: 0 },
      SOXL: { qty: 10, book: 801.0, cur: 80.10, hist: 80.10, stk: 0, opt: 0, assign: 0 },
      VSAT: { qty: 10, book: 600.0, cur: 60.00, hist: -156.03, stk: 0, opt: 2160.2844116, assign: 0, covTo: '2026-12-28' },
    };

    Object.entries(expected).forEach(([ticker, exp]) => {
      const e = byTicker[ticker];
      assert.ok(e, ticker);
      const c = e.costs;
      assert.equal(e.qty, exp.qty, ticker + ' qty');
      assert.equal(c.brokerCostPerShare, exp.cur, ticker + ' current cost');
      if (ticker !== 'SPCX') assert.equal(c.strategyCostPerShare, null, ticker + ' lifetime strategy stays null');
      assert.equal(c.strategyApproximatePerShare, exp.hist, ticker + ' audited-window historical cost');
      assert.equal(sc.displayedStrategyPerShare(c), exp.hist, ticker + ' displayed strategy');
      assert.equal(c.status, 'approximate', ticker + ' status');
      assert.equal(
        sc.formatCostPair(c),
        '(' + exp.cur.toFixed(2) + ', ' + exp.hist.toFixed(2) + ')',
        ticker + ' red pair'
      );
      assert.doesNotMatch(sc.formatCostPair(c), /≈/);
      assert.equal(c.coverage.sinceInceptionVerified, false, ticker + ' sinceInceptionVerified');
      assert.equal(c.coverage.fullHistoryComplete, false, ticker + ' fullHistoryComplete');
      assert.equal(c.coverage.queriedHistoryFrom, '2025-01-01', ticker + ' cov from');
      assert.equal(c.coverage.queriedHistoryTo, exp.covTo || '2026-12-18', ticker + ' cov to');
      assert.equal(c.assignmentExcluded, exp.assign, ticker + ' assignmentExcluded');
      assert.equal(
        sc.round2((exp.book - exp.stk - exp.opt) / exp.qty),
        exp.hist,
        ticker + ' formula check'
      );
    });
  });

  it('handles numeric zero in known_components without falsy fallback', () => {
    const eq = { ticker: 'SOXL', qty: 10, cost: 801, mv: 452.7, price: 45.27 };
    const inputs = {
      schema_version: '2.1',
      asof: '2026-12-19T05:52:00+08:00',
      records: [{
        ticker: 'SOXL',
        shares: 10,
        book_cost_total: 801,
        status: 'approximate',
        asof: '2026-12-19T05:52:00+08:00',
        known_components: {
          realized_stock_net_in_covered_period: 0,
          realized_option_net_excluding_embedded_puts_in_covered_period: 0,
          realized_option_net_in_covered_period: 999
        },
        coverage: { queried_history_from: '2025-01-01', queried_history_to: '2026-12-18', since_inception_verified: false },
        display: { strategy_display_mode: 'approximate_audited_history', validate_shares_before_join: true }
      }]
    };
    const c = sc.computeEquityCosts(eq, inputs, { snapshotAsOf: '2026-12-19' });
    assert.equal(c.strategyApproximatePerShare, 80.10);
  });

  it('HIMS official Plaid 100-share equity book 3672.4018 excludes open long put', () => {
    const data = loadJson('data.json');
    const inputs = loadJson('cost-inputs.json');
    sc.applyCostsToSnapshot(data, inputs);
    const hims = data.equities.find((e) => e.ticker === 'HIMS');
    assert.equal(hims.qty, 100);
    assert.equal(sc.rowBookTotal(hims), 3672.4018);
    assert.equal(hims.costs.brokerCostPerShare, 36.72);
    assert.equal(hims.costs.strategyApproximatePerShare, 105.52);
    assert.equal(sc.formatCostPair(hims.costs), '(36.72, 105.52)');
  });

  it('held-ticker completion matrix: all 9 equities show audited-history pairs with zero mismatches', () => {
    const data = loadJson('data.json');
    const inputs = loadJson('cost-inputs.json');
    sc.applyCostsToSnapshot(data, inputs);
    assert.equal(data.equity_costs.coverage.held, 9);
    assert.equal(data.equity_costs.coverage.approximate, 9);
    assert.equal(data.equity_costs.coverage.partial, 0);
    assert.equal(data.equity_costs.coverage.missing, 0);
    assert.equal(data.equity_costs.coverage.qty_mismatch, 0);
    assert.equal(data.equity_costs.coverage.asof_mismatch, 0);
  });

  it('daily refresh of a main-style snapshot reattaches costs without restamping coverage', () => {
    const data = loadJson('data.json');
    const inputs = loadJson('cost-inputs.json');
    const stripped = JSON.parse(JSON.stringify(data));
    stripped.asof = '2026-12-22 05:37 CST';
    delete stripped.equity_costs;
    stripped.equities.forEach((e) => { delete e.costs; });
    sc.applyCostsToSnapshot(stripped, inputs);
    const byT = Object.fromEntries(stripped.equities.map((e) => [e.ticker, e]));
    assert.equal(sc.formatCostPair(byT.SPCX.costs), '(132.85, 103.84)');
    assert.equal(sc.formatCostPair(byT.RKLB.costs), '(76.31, 36.04)');
    assert.equal(sc.formatCostPair(byT.NVDA.costs), '(147.97, 27.43)');
    assert.equal(byT.SPCX.costs.coverage.queriedHistoryTo, '2026-12-24');
    assert.equal(byT.RKLB.costs.coverage.queriedHistoryTo, '2026-12-18');
    assert.equal(stripped.equity_costs.coverage.qty_mismatch, 0);
    assert.equal(stripped.equity_costs.coverage.asof_mismatch, 0);
  });

  it('apply-strategy-costs.js does not hardcode realized profit totals', () => {
    const src = fs.readFileSync(path.join(root, 'scripts/apply-strategy-costs.js'), 'utf8');
    assert.doesNotMatch(src, /15068.98268/);
    assert.doesNotMatch(src, /11306.7092296/);
    assert.doesNotMatch(src, /5275.0625634/);
    assert.doesNotMatch(src, /35.60/);
    assert.match(src, /cost-inputs.json/);
  });
});

describe('runtime apply does not demote RKLB', () => {
  it('keeps 36.04 when snapshot already has it and inputs would pending-wipe', () => {
    const data = loadJson('data.json');
    const pending = {
      schema_version: '2.1',
      asof: '2026-12-01T00:00:00+08:00',
      records: [{
        ticker: 'RKLB',
        shares: '670',
        book_cost_total: '51129.6783',
        unembedded_realized_stock_pnl: null,
        unembedded_realized_option_pnl: null,
        status: 'partial',
        asof: '2026-12-01T00:00:00+08:00',
        coverage: {
          queried_history_from: '2025-01-01',
          queried_history_to: '2026-12-18',
          since_inception_verified: false
        },
        display: { validate_shares_before_join: true, strategy_display_mode: 'pending' }
      }]
    };
    const before = data.equities.find((e) => e.ticker === 'RKLB').costs.strategyApproximatePerShare;
    assert.equal(before, 36.04);
    sc.applyCostsToSnapshot(data, pending);
    const after = data.equities.find((e) => e.ticker === 'RKLB').costs;
    assert.equal(sc.formatCostPair(after), '(76.31, 36.04)');
  });
});

describe('cost-inputs hygiene', () => {
  it('cost-inputs.json has no account PII / raw trades / credentials', () => {
    const raw = fs.readFileSync(path.join(root, 'cost-inputs.json'), 'utf8');
    assert.match(raw, /unembedded_realized_stock_pnl/);
    assert.doesNotMatch(raw, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    assert.doesNotMatch(raw, /U\*\*\*\*/);
    assert.doesNotMatch(raw, /password|secret|token|credential/i);
    assert.doesNotMatch(raw, /"trades"/);
    assert.doesNotMatch(raw, /122\.44/);
    assert.doesNotMatch(raw, /待补平仓费/);
    assert.doesNotMatch(raw, /gmail/i);
  });
});

