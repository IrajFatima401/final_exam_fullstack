# POSTMARK | The Letter Nobody Wrote — Office of Tomorrow

**CS-301L · Full Stack Web Development Lab Final Examination · Roll No: `241900`**  
**Repository:** https://github.com/IrajFatima401/final_exam_fullstack.git

See [`Postmark_Explanation_Report_241900.pdf`](./Postmark_Explanation_Report_241900.pdf) for the executive exam explanation PDF, [`docs/REQUIREMENTS_AUDIT.md`](./docs/REQUIREMENTS_AUDIT.md) for the full rubric audit & ambiguity resolutions, [`docs/ENGINEERING_RECORD.md`](./docs/ENGINEERING_RECORD.md) for the Agile board, 3 ADRs, processing diagrams, and failure timelines, and [`MANIFEST.json`](./MANIFEST.json) for all evidence file locations.

---

## 1. Local Launch Path (Zero External Cloud/Daemon Credentials Required)

Requires **Node.js 22.12+** (or Node.js 24/26) with `npm`.

```bash
npm ci
npm run check
npm run build
npm test
npm start
```

Open `http://127.0.0.1:3000/` across three separate browser profiles (`clerk`, `inspector`, `judge`) using the same hearing identifier (`1–40` lowercase letters, digits, or hyphens):

| Desk | Local Passphrase | Authorised Transitions |
|---|---|---|
| `clerk` | `clerk-local` | `open` (`Closed -> Active` at `v1`), `deliver` (`Active -> Active`) |
| `inspector` | `inspector-local` | `seal` (`Active -> Sealed` on terminal or trace cycle repeat), Margin OR-Set notes |
| `judge` | `judge-local` | `publish` (`Sealed -> Published`, optional adverse finding), Split Docket & Rulings |

### Reproduce Compulsory Hearings, Ferry Partition, Checker & Appeal Locally

With `npm start` running in Terminal 1, run in Terminal 2:

```bash
# 1. Compulsory Hearing 1 (Paper Quay + morning.json) & Historical Replay
node scripts/field.cjs data/morning.json harbour
node scripts/replay.cjs exports/harbour.json 2
node scripts/replay.cjs exports/harbour.json
node scripts/reconcile.cjs harbour

# 2. Disconnected Ferry OR-Set Reconnection in Both Orders
node scripts/ferry.cjs dock-east east
node scripts/ferry.cjs dock-west west

# 3. Charter CLI Interpreter, Captain's Test, Printer's Petition & Independent Checker
node scripts/ruling.cjs data/quay.json summary
node scripts/ruling.cjs data/quay.json captain
node scripts/ruling.cjs data/quay.json pouch
node scripts/ruling.cjs data/quay.json claim 10000010 > exports/claim-quay.json
node scripts/independent-checker.cjs --charter data/quay.json --claim exports/claim-quay.json

# 4. Backup & Empty-Database Restore + Independent Journal Replay (Exhibit C1)
node scripts/backup-restore.cjs postmark.sqlite exports/restored.sqlite

# 5. Examiner Appeal Prediction & Sanitized Appeal Bundle (Part D)
node scripts/appeal-bundle.cjs appeal-demo

# 6. Seeded 1,300-Request Benchmark (24 Clients, Healthy vs Blackout) & 10,200-Row Query Plan
node scripts/benchmark.cjs
```

### Compulsory Hearing 2 (`data/mirror.json` + `data/evening.json` in Separate Database)

In PowerShell:
```powershell
$env:CHARTER_FILE="data/mirror.json"
$env:DB_FILE="mirror.sqlite"
npm start
```
In a second PowerShell terminal:
```powershell
$env:CHARTER_FILE="data/mirror.json"
node scripts/field.cjs data/evening.json dusk
node scripts/replay.cjs exports/dusk.json
```

---

## 2. Network Deployment Path (NGINX + 2 Stateless Replicas + PostgreSQL 17 + Redis 7 + 2 Press Workers + Prometheus + Grafana)

Requires Docker with Compose v2:

```bash
node scripts/setup.cjs
docker build -t postmark:local .
docker compose up --no-build -d --wait
docker compose ps
```

- **Public Tribunal Console (NGINX Load Balancer):** `http://127.0.0.1:8080/`
- **Grafana Provisioned Dashboard (`admin` / `GRAFANA_PASSWORD` from `.env`):** `http://127.0.0.1:3100/`
- **Prometheus & Alert Rules (`ops/alerts.yml`):** `http://127.0.0.1:9090/`
- **PostgreSQL 17 (`db`) & Redis 7 (`cache`):** Private internal Docker network ports only.

Run network verification clients against NGINX (`http://127.0.0.1:8080`):
```bash
BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/rehearsal.cjs
BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/load.cjs
```
