# Real local acceptance (counts / pass-fail / missing reasons only)

Date: 2026-11-21. Input: parked private attachment (gitignored view copy). Schema `ace-test-input/1`. Account alias `ib-primary` only.

**No asset amounts, tickers, or residual magnitude in this record.**

## Adapter / unit

| Check | Result |
| --- | --- |
| `node --test tests/privateSnapshot.test.js` | **pass** 22/22 |
| Top-level keys (`schema_version,purpose,privacy,provenance,as_of,coverage,raw,normalized,securities,quality`) | **pass** |
| `raw` / `normalized` each have `balances,holdings,transactions` | **pass** |
| Holdings / transactions / securities counts | **19 / 42 / 27** **pass** |
| Holding types equity / etf / cash / derivative | **7 / 1 / 1 / 10** **pass** |
| Account alias only `ib-primary` | **pass** |
| Forbidden credential keys | **pass** (none) |
| Currency USD-only | **pass** |
| `as_of` balance / holdings / tx refresh | **unknown** (`null`) **pass** |
| `observed_at` present | **pass** |
| `quantity_unit` / `contract_multiplier` | all null → units unconfirmed **pass** |
| `fees_included_in_amount` | all null **pass** |
| `realized_pnl` on transactions | all null **pass** |
| Full history / inception evidence | false / missing → `verified=false` **pass** |
| Reconciliation | present, status `unreconciled`, residual present, **do not plug** **pass** |
| Residual shape (known fixture property) | **pass** (value not restated) |
| Quantity-price anomalies (implied multiplier not confirmation) | count **10** **pass** |
| TWR / XIRR / drawdown / benchmark / day P&amp;L / assignment cash | status `null` **pass** |

## HTTP (127.0.0.1:8000, repo root)

| Path | HTTP |
| --- | --- |
| `/ace/?source=none` | 200 |
| `/tests/fixtures/synthetic-ib-snapshot.json` | 200 |
| `/private/ib/latest.view.json` | 200 (localhost only; gitignored) |
| `/lib/privateSnapshot.js` | 200 |

## Page (same `ace-app.js`; Chrome `--dump-dom` timed out, so Node DOM + static HTML)

| Surface | Result |
| --- | --- |
| `?source=none` | **pass** 未连接; 0 holdings; TWR —; demo 242.4 / 1,844,580 absent |
| Chrome dump `?source=none` | **pass** 未连接; demo numbers absent (process then hit timeout) |
| `?source=synthetic` | **pass** 持仓 5 · 交易 2 · 证券 5; SYNTHETIC; `verified=false`; pager 1/1 |
| localhost default (private JSON) | **pass** 持仓 19 · 交易 42 · 证券 27; `verified=false`; types 7/1/1/10 |
| Holdings pager | **pass** page 1 = 10 rows, page 2 = 9 rows (10+9=19) |
| Transactions pager | **pass** 5 pages; last page = 2 rows (4×10+2=42) |
| Visible rows 单位未证实 | **pass** 10 + 9 = 19 |
| Demo video numbers | **pass** absent |

## Missing reasons (unchanged; not amounts)

From `quality.unavailable` (8):

- Historical daily NAV and starting NAV
- Verified refresh or valuation as-of
- Explicit option multiplier and quantity units
- Open/close and assignment/expiry/corporate action flags
- Tax lots and complete opening cost history
- Fee gross/net semantics
- External deposit/withdrawal reconciliation
- Market benchmark series

Bound metric reasons: `nav_history_incomplete`, `cashflows_incomplete`, `return_series_incomplete`, `benchmark_requires_return_series`, `plaid_holdings_no_daily_pl`, `lots_or_cashflows_incomplete`, `valuation_unreconciled`, `option_unit_unconfirmed`, `delta_unavailable`, `qty_book_change_or_no_audit`, `fees_embedded_unknown`.

## Not claimed

- Windows ACE path
- GitHub Pages connected load (must stay 未连接)
- Headless Chrome full JS click-through (dump-dom hung; substituted in-process page runtime)
