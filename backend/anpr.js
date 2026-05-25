// ANPR ingest + SQLite persistence + SSE realtime push.
// Mounted from server/index.js as: app.use(require('./anpr').router)

const express = require('express');
const fs      = require('fs');
const path    = require('path');
const crypto  = require('crypto');
const multer  = require('multer');
const Database = require('better-sqlite3');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

/* ---------- UTHO S3-compatible storage ---------- */
const UTHO_ENDPOINT   = process.env.UTHO_ENDPOINT   || '';
const UTHO_REGION     = process.env.UTHO_REGION     || 'us-east-1';
const UTHO_BUCKET     = process.env.UTHO_BUCKET     || '';
const UTHO_ACCESS_KEY = process.env.UTHO_ACCESS_KEY || '';
const UTHO_SECRET_KEY = process.env.UTHO_SECRET_KEY || '';
const UTHO_PUBLIC_BASE = process.env.UTHO_PUBLIC_BASE || (UTHO_ENDPOINT && UTHO_BUCKET ? `${UTHO_ENDPOINT.replace(/\/$/, '')}/${UTHO_BUCKET}` : '');

const s3 = (UTHO_ENDPOINT && UTHO_ACCESS_KEY && UTHO_SECRET_KEY) ? new S3Client({
  endpoint: UTHO_ENDPOINT,
  region:   UTHO_REGION,
  credentials: { accessKeyId: UTHO_ACCESS_KEY, secretAccessKey: UTHO_SECRET_KEY },
  forcePathStyle: true,
}) : null;

async function uploadPlateImage(buffer, plate, contentType) {
  if (!s3 || !UTHO_BUCKET) throw new Error('UTHO S3 not configured');
  const key = `plates/${plate}.jpg`;
  await s3.send(new PutObjectCommand({
    Bucket: UTHO_BUCKET, Key: key, Body: buffer,
    ContentType: contentType || 'image/jpeg', ACL: 'public-read',
  }));
  return UTHO_PUBLIC_BASE ? `${UTHO_PUBLIC_BASE}/${key}` : key;
}

const DB_DIR   = path.join(__dirname, 'db');
const DB_FILE  = path.join(DB_DIR, 'anpr.sqlite');
const SCHEMA   = path.join(DB_DIR, 'schema.sql');
fs.mkdirSync(DB_DIR, { recursive: true });

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.exec(fs.readFileSync(SCHEMA, 'utf8'));

// Seed a few FASTag accounts on first run so flow works end-to-end.
const seedFastag = db.prepare(`INSERT OR IGNORE INTO fastag_accounts(tag_id,plate,bank,balance,status) VALUES (?,?,?,?,?)`);
[
  ['TAG400000000','HR26 AA 1000','HDFC',1500,'Active'],
  ['TAG400000017','DL01 DH 1131','SBI', 2300,'Active'],
  ['TAG400000034','MH04 GO 1262','ICICI',800,'LowBalance'],
  ['TAG400000051','UP32 JV 1393','AXIS',  50,'LowBalance'],
  ['TAG400000068','PB10 MC 1524','PNB', 3200,'Active'],
].forEach(r => seedFastag.run(...r));

/* ---------- SSE broadcaster ---------- */
const sseClients = new Set();
function broadcast(event, payload) {
  const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const c of sseClients) { try { c.write(line); } catch {} }
}

/* ---------- toll logic ---------- */
// Default fallback table — used only if data.json is unreadable or missing rates.
const TOLL_BY_CLASS_FALLBACK = {
  'Car / Jeep': 185, 'LCV': 285, 'Bus': 445, '3-Axle': 685, 'Oversized': 985,
};

// Map vehicle-class strings sent by the ANPR worker → toll-rate keys in data.json.
const CLASS_TO_RATE_KEY = {
  'Car / Jeep': 'car',
  'LCV':        'lcv',
  'Bus':        'bus',
  'Truck':      'bus',
  '3-Axle':     'axle3',
  '4-6 Axle':   'axle46',
  'Oversized':  'oversize',
};

// Cache + mtime-based hot-reload for data.json (toll rates, thresholds).
const DATA_JSON = path.join(__dirname, 'data.json');
let _dataCache = { mtime: 0, data: null };
function readData() {
  try {
    const st = fs.statSync(DATA_JSON);
    if (st.mtimeMs !== _dataCache.mtime) {
      _dataCache = { mtime: st.mtimeMs, data: JSON.parse(fs.readFileSync(DATA_JSON, 'utf8')) };
    }
    return _dataCache.data || {};
  } catch { return _dataCache.data || {}; }
}
function tollAmountFor(cls) {
  const data = readData();
  const rates = data.tollRates;
  if (Array.isArray(rates)) {
    const key = CLASS_TO_RATE_KEY[cls];
    const hit = key && rates.find(r => r.key === key);
    if (hit && Number.isFinite(+hit.amount)) return +hit.amount;
    // fallback: match by label substring (handles UI-edited labels)
    const byLabel = rates.find(r => String(r.label || '').toLowerCase().includes(String(cls || '').toLowerCase()));
    if (byLabel) return +byLabel.amount;
  }
  return TOLL_BY_CLASS_FALLBACK[cls] || TOLL_BY_CLASS_FALLBACK['Car / Jeep'];
}

// Pluggable notifier — index.js sets this so threshold alerts surface in the bell.
let _notifier = null;
function setNotifier(fn) { _notifier = fn; }
function pushNotif(n) { try { _notifier && _notifier(n); } catch {} }

function nextTxnId() {
  const row = db.prepare(`SELECT id FROM toll_transactions ORDER BY id DESC LIMIT 1`).get();
  const n = row ? (parseInt(row.id.replace(/\D/g,''),10) + 1) : 10200001;
  return 'TXN' + String(n).padStart(8,'0');
}

function findFastag(plate) {
  return db.prepare(`SELECT * FROM fastag_accounts WHERE plate = ? LIMIT 1`).get(plate);
}

function deductToll({ plate, cls, lane, speed, plate_image, confidence }) {
  const amount = tollAmountFor(cls);
  const acct = findFastag(plate);

  let mode = 'Violation', status = 'Violation', tag = null, finalAmt = amount;

  if (!acct) {
    status = 'Violation'; mode = 'Violation';      // no FASTag → e-ticket / violation
  } else if (acct.status === 'Blacklisted') {
    status = 'Failed'; mode = 'FASTag'; tag = acct.tag_id;
  } else if (acct.balance < amount) {
    status = 'Failed'; mode = 'FASTag'; tag = acct.tag_id;  // low balance
  } else {
    db.prepare(`UPDATE fastag_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE id = ?`).run(amount, acct.id);
    status = 'Paid'; mode = 'FASTag'; tag = acct.tag_id;
  }

  const now  = new Date();
  const date = now.toISOString().slice(0,10);
  const time = now.toTimeString().slice(0,8);
  const id   = nextTxnId();

  db.prepare(`INSERT INTO toll_transactions
    (id,date,time,lane,reg,cls,tag,speed,amount,mode,status,plate_image,confidence)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id,date,time,lane,plate,cls,tag,speed||0,finalAmt,mode,status,plate_image||null,confidence||null);

  // upsert vehicle
  db.prepare(`INSERT INTO vehicles(plate,cls,last_seen) VALUES (?,?,datetime('now'))
              ON CONFLICT(plate) DO UPDATE SET cls=excluded.cls, last_seen=excluded.last_seen`).run(plate, cls);

  return { id, date, time, lane, reg: plate, cls, tag, speed: speed||0, amount: finalAmt, mode, status, plate_image, confidence,
           balance: acct ? Math.max(0, acct.balance - (status==='Paid'?amount:0)) : null };
}

/* ---------- routes ---------- */
const router = express.Router();

// Worker auth — shared key, not user-token (separate trust boundary).
const INGEST_KEY = process.env.ANPR_INGEST_KEY || 'dev-anpr-key';
function workerAuth(req, res, next) {
  if ((req.headers['x-ingest-key'] || '') !== INGEST_KEY) return res.status(401).json({ error: 'bad ingest key' });
  next();
}

// Multipart kept in memory — uploaded to S3, never written to disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// 1) Detection event from worker — vehicle seen, frame attached optional.
router.post('/api/anpr/detect', workerAuth, upload.single('plate_image'), async (req, res) => {
  const { plate, cls='Car / Jeep', lane='Lane 1', camera_id, speed, confidence } = req.body || {};
  if (!plate) return res.status(400).json({ error: 'plate required' });

  // Dedup: if this plate already has a stored image, reuse the existing URL — don't re-upload.
  let plate_image = null;
  const existing = db.prepare(
    `SELECT plate_image FROM toll_transactions WHERE reg = ? AND plate_image IS NOT NULL ORDER BY ts DESC LIMIT 1`
  ).get(plate);
  if (existing) {
    plate_image = existing.plate_image;
  } else if (req.file) {
    try {
      plate_image = await uploadPlateImage(req.file.buffer, plate, req.file.mimetype);
    } catch (e) {
      console.warn('S3 upload failed:', e.message);
    }
  }

  // Log detection
  db.prepare(`INSERT INTO camera_logs(camera_id,event,detail) VALUES (?,?,?)`)
    .run(camera_id ? +camera_id : null, 'detect', JSON.stringify({ plate, confidence }));

  // Push "vehicle detected" before deducting (UI may show flash)
  broadcast('detect', { plate, lane, camera_id: camera_id?+camera_id:null, ts: Date.now(), confidence: +confidence||null });

  // Deduct toll
  const txn = deductToll({ plate, cls, lane, speed: +speed||0, plate_image, confidence: +confidence||null });

  // Push "transaction" event
  broadcast('transaction', txn);

  // Threshold-driven alerts (speed). Reads thresholds live from data.json.
  try {
    const t = (readData().thresholds) || {};
    const spd = +speed || 0;
    if (t.speedKmh && spd > +t.speedKmh) {
      pushNotif({
        kind: 'warn',
        title: 'Speed Threshold Exceeded',
        body: `Vehicle ${plate} on ${lane} clocked ${spd} km/h (limit ${t.speedKmh}).`,
      });
    }
  } catch {}

  res.json({ ok: true, txn });
});

// 2) Camera lifecycle log (worker reports connect/disconnect/reconnect)
router.post('/api/anpr/camera-event', workerAuth, (req, res) => {
  const { camera_id, event, detail } = req.body || {};
  db.prepare(`INSERT INTO camera_logs(camera_id,event,detail) VALUES (?,?,?)`)
    .run(camera_id ? +camera_id : null, String(event||'info'), detail ? String(detail) : null);
  broadcast('camera', { camera_id: camera_id?+camera_id:null, event, detail, ts: Date.now() });
  res.json({ ok: true });
});

// 3) FASTag mock lookup (used by worker AND callable from frontend if needed)
router.get('/api/fastag/:plate', (req, res) => {
  const f = findFastag(req.params.plate.toUpperCase());
  if (!f) return res.status(404).json({ error: 'no fastag' });
  res.json({ tag: f.tag_id, plate: f.plate, bank: f.bank, balance: f.balance, status: f.status });
});

// 4) List recent ANPR transactions (for dashboards / debugging)
router.get('/api/anpr/transactions', (req, res) => {
  const limit = Math.min(+req.query.limit || 50, 500);
  const items = db.prepare(`SELECT * FROM toll_transactions ORDER BY ts DESC LIMIT ?`).all(limit);
  res.json({ total: items.length, items });
});

router.get('/api/anpr/camera-logs', (req, res) => {
  const items = db.prepare(`SELECT * FROM camera_logs ORDER BY id DESC LIMIT 200`).all();
  res.json({ total: items.length, items });
});

// 5) SSE — frontend subscribes for realtime updates
router.get('/api/anpr/stream', (req, res) => {
  res.set({
    'Content-Type':  'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection':    'keep-alive',
    'X-Accel-Buffering':'no',
  });
  res.flushHeaders?.();
  res.write(`retry: 3000\n\n`);
  sseClients.add(res);
  const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch {} }, 15000);
  req.on('close', () => { clearInterval(ka); sseClients.delete(res); });
});

module.exports = { router, db, broadcast, setNotifier };
