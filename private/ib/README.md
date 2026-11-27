# Private IB snapshots (local only)

Put a token-stripped snapshot here. Preferred current capture: `ace-test-input-current.json`. Older `latest.view.json` may remain. This folder’s `*.json` files are gitignored.

Canonical copies live **outside** the repo (operator `portfolio-recap-private/ib/`). Do not replace older parked files unless you intend to.

Serve the **repo root** (`python -m http.server`) and open `/ace/`. Localhost tries `ace-test-input-current.json` then `latest.view.json`, or use the file picker. GitHub Pages cannot see this folder; the public ACE page stays **未连接**.

Do not commit real holdings or transactions. Tracked fixtures under `tests/fixtures/` must set `privacy.contains_real_financial_data: false` and `purpose` containing `SYNTHETIC`.
