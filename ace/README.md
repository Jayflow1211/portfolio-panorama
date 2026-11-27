# ACE local recap

UI shell for one IB-US account. **GitHub Pages stays disconnected** (no private JSON, no demo balances).

## Local

From the repository root (not `ace/`):

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

- http://127.0.0.1:8000/ace/?source=none — unconnected empty state
- http://127.0.0.1:8000/ace/?source=synthetic — tracked SYNTHETIC fixture
- http://127.0.0.1:8000/ace/ — localhost tries `../private/ib/ace-test-input-current.json` then `latest.view.json` (gitignored)

Patch baseline: apply **v2 incremental** on top of v1 (`ace-local-private-json.patch` on `c2c5e39`). If the tree is still stock `c2c5e39`, use the v2 **full** patch instead. Do not re-apply v1 after v2.

Or use the file picker. Do not commit real snapshots. Root panorama (`/` + `data.json`) is unchanged.
