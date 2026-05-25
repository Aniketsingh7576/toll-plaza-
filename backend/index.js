// MLFF Tolling System — Express API + static file server
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DB_PATH = path.join(__dirname, 'data.json');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// ANPR module: routes + SQLite + SSE. Mounted BEFORE static fallback.
const anpr = require('./anpr');
app.use(anpr.router);
app.use('/storage', express.static(path.join(__dirname, 'storage')));
app.use('/videos', express.static(path.join(ROOT, 'videos')));

/* ---------- persistence ---------- */
function loadDB() {
  if (!fs.existsSync(DB_PATH)) {
    const seed = require('./seed.js')();
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2));
    return seed;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}
function saveDB() {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}
let db = loadDB();

/* ---------- demo video camera (auto-seed if videos/ has files) ---------- */
(function seedDemoCameras() {
  const dir = path.join(ROOT, 'videos');
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).filter(f => /\.(mp4|webm|mov)$/i.test(f));
  for (const f of files) {
    const url = '/videos/' + encodeURIComponent(f);
    if (db.cameras.some(c => c.url === url)) continue;
    db.cameras.unshift({
      id: (db.cameras.reduce((m, c) => Math.max(m, c.id), 0) || 0) + 1,
      name: 'ANPR Demo Feed',
      lane: 'Lane 1',
      res: '1080P',
      status: 'live',
      fps: 25,
      plate: '—',
      url,
      type: 'ANPR',
    });
  }
  saveDB();
})();

/* ---------- ANPR & surveillance camera settings (auto-seed defaults) ---------- */
(function seedAnprCameras() {
  db.anprCameras = db.anprCameras || [];
  const nextId = () => (db.anprCameras.reduce((m, c) => Math.max(m, c.id), 0) || 0) + 1;
  let changed = false;

  // ANPR rows (one per lane × {Front, Rear})
  for (let lane = 1; lane <= 4; lane++) {
    const hiRes = lane <= 2;
    for (const role of ['Front', 'Rear']) {
      const exists = db.anprCameras.some(c => c.kind !== 'Surveillance' && c.lane === `Lane ${lane}` && c.role === role);
      if (exists) continue;
      db.anprCameras.push({
        id: nextId(),
        kind: 'ANPR',
        lane: `Lane ${lane}`,
        role,
        ip: `192.168.${lane}.${role === 'Front' ? 11 : 12}`,
        resolution: hiRes ? '4K UHD' : '1080P',
        framerate: hiRes ? 30 : 25,
        active: lane !== 4,
      });
      changed = true;
    }
  }

  // Surveillance rows
  const surv = [
    { label: 'Surveillance 1', zone: 'Plaza Overview', ip: '192.168.10.1', resolution: '4K UHD', framerate: 25 },
    { label: 'Surveillance 2', zone: 'Entry Zone',     ip: '192.168.10.2', resolution: '1080P',  framerate: 25 },
  ];
  for (const s of surv) {
    if (db.anprCameras.some(c => c.kind === 'Surveillance' && c.label === s.label)) continue;
    db.anprCameras.push({ id: nextId(), kind: 'Surveillance', ...s, active: true });
    changed = true;
  }

  // Back-fill `kind` on legacy rows that pre-date this field
  for (const c of db.anprCameras) {
    if (!c.kind) { c.kind = 'ANPR'; changed = true; }
  }

  if (changed) saveDB();
})();

/* ---------- Lanes (auto-seed defaults, single source of truth) ---------- */
(function seedLanes() {
  if (Array.isArray(db.lanes) && db.lanes.length) return;
  db.lanes = [
    { id: 1, name:'Lane 1', direction:'Entry', speed:60, headway:10, toll:185, active:true  },
    { id: 2, name:'Lane 2', direction:'Entry', speed:60, headway:10, toll:185, active:true  },
    { id: 3, name:'Lane 3', direction:'Exit',  speed:60, headway:10, toll:185, active:true  },
    { id: 4, name:'Lane 4', direction:'Exit',  speed:60, headway:10, toll:185, active:false },
  ];
  saveDB();
})();

/* ---------- RFID & Toll Rates (auto-seed defaults) ---------- */
(function seedRfidRates() {
  let changed = false;
  if (!db.rfidConfig) {
    db.rfidConfig = {
      npciHost: 'https://npci.org.in/fastag/api/v2',
      timeoutMs: 3000,
      readRatePct: 95,
      retryAttempts: 3,
      autoBlacklist: true,
      dedupFilter: true,
    };
    changed = true;
  }
  if (!Array.isArray(db.tollRates) || !db.tollRates.length) {
    db.tollRates = [
      { id: 1, key: 'car',      label: 'Car / Jeep',     sub: '2-axle',       icon: '🚗', amount: 185  },
      { id: 2, key: 'lcv',      label: 'LCV / Mini Bus', sub: '2-axle light', icon: '🚐', amount: 285  },
      { id: 3, key: 'bus',      label: 'Bus / Truck',    sub: '2-axle heavy', icon: '🚌', amount: 445  },
      { id: 4, key: 'axle3',    label: '3-Axle',         sub: '3-axle',       icon: '🚛', amount: 685  },
      { id: 5, key: 'axle46',   label: '4-6 Axle',       sub: '4-6 axle',     icon: '🚚', amount: 985  },
      { id: 6, key: 'oversize', label: 'Oversized (7+)', sub: '7+ axle',      icon: '🚜', amount: 1485 },
    ];
    changed = true;
  }
  if (changed) saveDB();
})();

/* ---------- System Settings / System Users / Thresholds (auto-seed defaults) ---------- */
(function seedMisc() {
  let changed = false;
  if (!db.systemSettings) {
    db.systemSettings = {
      general: {
        plazaName: 'NH-48 Gurugram Toll Plaza',
        plazaCode: 'NHAI-NH48-GGN-01',
        timeZone: 'Asia/Kolkata (IST +05:30)',
        retentionDays: 365,
        reportEmail: 'toll.nhai.nh48@gov.in',
      },
      features: {
        autoViolation: true,
        bankSync: true,
        cctvRecording: true,
        nightMode: true,
        smsAlerts: false,
        maintenance: false,
        debugLogging: false,
      },
    };
    changed = true;
  }
  if (!Array.isArray(db.systemUsers) || !db.systemUsers.length) {
    db.systemUsers = [
      { id: 1, name: 'System Administrator', username: 'admin',        role: 'Super Admin',    email: 'admin@mlff.gov.in',   last: '2025-03-30 21:08', status: 'Active'   },
      { id: 2, name: 'Rakesh Kumar',         username: 'rakesh.kumar', role: 'Operator',       email: 'rakesh.k@nhai.gov.in', last: '2025-03-30 08:15', status: 'Active'   },
      { id: 3, name: 'Priya Sharma',         username: 'priya.sharma', role: 'Supervisor',     email: 'priya.s@nhai.gov.in',  last: '2025-03-29 22:40', status: 'Active'   },
      { id: 4, name: 'Amit Verma',           username: 'amit.verma',   role: 'Operator',       email: 'amit.v@nhai.gov.in',   last: '2025-03-28 14:22', status: 'Inactive' },
      { id: 5, name: 'Neha Singh',           username: 'neha.singh',   role: 'Report Manager', email: 'neha.s@nhai.gov.in',   last: '2025-03-30 19:55', status: 'Active'   },
    ];
    changed = true;
  }
  if (!db.thresholds) {
    db.thresholds = {
      speedKmh: 60, violationPct: 5, failedTxn: 10,
      cameraDowntimeMin: 5, rfidReadRatePct: 95, pingTimeoutMs: 100,
    };
    changed = true;
  }
  if (!db.commSettings) {
    db.commSettings = {
      alertEmails: 'toll.ops@nhai.gov.in',
      smsNumbers: '+91-98765XXXXX',
      webhookUrl: 'https://hooks.nhai.gov.in/mlff/alerts',
      emailAlertsEnabled: true,
    };
    changed = true;
  }
  if (changed) saveDB();
})();

/* ---------- auth ---------- */
const tokens = new Map();   // token -> username
function makeToken() { return crypto.randomBytes(24).toString('hex'); }

function authRequired(req, res, next) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!t || !tokens.has(t)) return res.status(401).json({ error: 'Unauthorized' });
  req.user = tokens.get(t);
  next();
}

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === 'admin' && password === '12345678') {
    const token = makeToken();
    tokens.set(token, username);
    return res.json({ token, user: { name: 'Flow Admin', username, role: 'admin' } });
  }
  res.status(401).json({ error: 'Invalid credentials' });
});

app.post('/api/auth/logout', authRequired, (req, res) => {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  tokens.delete(t);
  res.json({ ok: true });
});

/* ---------- users ---------- */
app.get('/api/users', authRequired, (req, res) => {
  res.json(db.users);
});
app.post('/api/users', authRequired, (req, res) => {
  const u = { id: crypto.randomUUID(), last: 'Never', status: 'Active', ...req.body };
  db.users.unshift(u);
  saveDB();
  res.json(u);
});
app.patch('/api/users/:id', authRequired, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found' });
  Object.assign(u, req.body);
  saveDB();
  res.json(u);
});
app.delete('/api/users/:id', authRequired, (req, res) => {
  const i = db.users.findIndex(x => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Not found' });
  db.users.splice(i, 1);
  saveDB();
  res.json({ ok: true });
});

/* ---------- transactions ---------- */
app.get('/api/transactions', authRequired, (req, res) => {
  const { from, to, lane, cls, status, reg, txn } = req.query;
  let list = db.transactions;
  if (from) list = list.filter(r => r.date >= from);
  if (to)   list = list.filter(r => r.date <= to);
  if (lane && lane !== 'All Lanes')     list = list.filter(r => r.lane === lane);
  if (cls && cls !== 'All Classes')     list = list.filter(r => r.cls === cls);
  if (status && status !== 'All Status') list = list.filter(r => r.status === status);
  if (reg) list = list.filter(r => r.reg.toUpperCase().includes(reg.toUpperCase()));
  if (txn) list = list.filter(r => r.id.includes(txn.toUpperCase()));
  res.json({ total: list.length, items: list });
});

/* ---------- audit ---------- */
app.get('/api/audit', authRequired, (req, res) => {
  const { status, bank, date, q } = req.query;
  let list = db.audit;
  if (status && status !== 'All Status') list = list.filter(r => r.status === status);
  if (bank && bank !== 'All Banks')      list = list.filter(r => r.bank === bank);
  if (date) list = list.filter(r => r.sent.startsWith(date));
  if (q) {
    const Q = q.toUpperCase();
    list = list.filter(r => r.txn.includes(Q) || r.vrn.toUpperCase().includes(Q) || (r.ref || '').toUpperCase().includes(Q));
  }
  res.json({ total: list.length, items: list });
});
app.post('/api/audit/:id/retry', authRequired, (req, res) => {
  const r = db.audit.find(x => x.aid === req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  r.status = 'Success';
  r.ref = 'NPCI' + String(8000000000 + Math.floor(Math.random()*9999)).padStart(10,'0');
  r.settled = r.sent;
  r.tagBal = '₹' + (1000 + Math.floor(Math.random()*500));
  saveDB();
  res.json(r);
});
app.post('/api/audit/resync-failed', authRequired, (req, res) => {
  const failed = db.audit.filter(r => r.status === 'Failed');
  failed.forEach(r => {
    r.status = 'Success';
    r.ref = 'NPCI' + String(8000000000 + Math.floor(Math.random()*9999)).padStart(10,'0');
    r.settled = r.sent;
    r.tagBal = '₹' + (1000 + Math.floor(Math.random()*500));
  });
  saveDB();
  res.json({ count: failed.length });
});

/* ---------- violations / e-ticket ---------- */
app.get('/api/violations', authRequired, (req, res) => {
  const { type, q } = req.query;
  let list = db.violations;
  if (type && type !== 'All Types') list = list.filter(v => v.type === type);
  if (q) list = list.filter(v => v.vrn.toUpperCase().includes(q.toUpperCase()));
  res.json({ total: list.length, items: list });
});
app.patch('/api/violations/:id', authRequired, (req, res) => {
  const v = db.violations.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Not found' });
  if (req.body.status) v.status = req.body.status;
  saveDB();
  res.json(v);
});

/* ---------- REPORT ---------- */
app.get('/api/report', authRequired, (req, res) => {
  const { type, from, to, lane, cls, shift } = req.query;
  if (!type) return res.status(400).json({ error: 'type required' });
  function rnd(seed) { return ((seed * 9301 + 49297) % 233280) / 233280; }
  const SHIFTS = ['Day','Eve','Night'];
  const LANES = ['Lane 1','Lane 2','Lane 3','Lane 4','Lane 5'];

  let kpis = [], headers = [], rows = [], chart = { type: 'bar', labels: [], series: [] }, title = type, summary = '';

  if (type === 'Daily Revenue') {
    title = 'Daily Revenue Report';
    summary = `${from || '—'} to ${to || '—'} · ${lane || 'All Lanes'} · ${shift || 'All'} shift`;
    const days = 7;
    chart.labels = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    chart.series = chart.labels.map((_, i) => 300000 + Math.floor(rnd(i+1)*200000));
    const total = chart.series.reduce((a,b)=>a+b,0);
    kpis = [
      { label:'Total Revenue', value:'₹' + (total/100000).toFixed(1) + 'L', color:'b' },
      { label:'Avg / Day', value:'₹' + Math.round(total/days/1000) + 'K', color:'g' },
      { label:'Peak Day', value:'Sun', color:'p' },
      { label:'Transactions', value:'12,840', color:'t' }
    ];
    headers = ['Date','Lane','Transactions','Cash','FASTag','Total'];
    rows = chart.labels.map((d, i) => [
      `2025-03-${24+i}`, lane || 'All', 1500 + Math.floor(rnd(i*3)*900),
      '₹' + (5000 + Math.floor(rnd(i*5)*5000)),
      '₹' + (chart.series[i] - 5000 - Math.floor(rnd(i*5)*5000)).toLocaleString('en-IN'),
      '₹' + chart.series[i].toLocaleString('en-IN')
    ]);
  } else if (type === 'Weekly Traffic') {
    title = 'Weekly Traffic Report';
    summary = `Last 7 days · ${lane || 'All Lanes'}`;
    chart.labels = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    chart.series = chart.labels.map((_, i) => 11000 + Math.floor(rnd(i+1)*4000));
    const total = chart.series.reduce((a,b)=>a+b,0);
    kpis = [
      { label:'Total Vehicles', value:total.toLocaleString('en-IN'), color:'g' },
      { label:'Daily Avg', value:Math.round(total/7).toLocaleString('en-IN'), color:'b' },
      { label:'Peak Hour', value:'08:00', color:'p' },
      { label:'Off-peak', value:'03:00', color:'o' }
    ];
    headers = ['Day','Cars','LCV','Bus','3-Axle','Oversized','Total'];
    rows = chart.labels.map((d, i) => {
      const total = chart.series[i];
      return [d, Math.round(total*.55), Math.round(total*.20), Math.round(total*.13), Math.round(total*.07), Math.round(total*.05), total];
    });
  } else if (type === 'Violations Log') {
    title = 'Violations Log Report';
    summary = `${from || '—'} to ${to || '—'}`;
    chart.labels = ['No FASTag','Speeding','Wrong Lane','Axle Violation'];
    chart.series = [287, 134, 89, 46];
    const total = chart.series.reduce((a,b)=>a+b,0);
    kpis = [
      { label:'Total Violations', value:total, color:'r' },
      { label:'No FASTag', value:287, color:'o' },
      { label:'Speeding', value:134, color:'p' },
      { label:'Resolved', value:'82%', color:'g' }
    ];
    headers = ['Type','Count','Fines Collected','Avg Fine','% of Total'];
    rows = chart.labels.map((t, i) => [
      t, chart.series[i], '₹' + (chart.series[i]*500).toLocaleString('en-IN'), '₹500',
      ((chart.series[i]/total)*100).toFixed(1) + '%'
    ]);
  } else if (type === 'Vehicle Class Split') {
    title = 'Vehicle Class Split';
    summary = `${from || '—'} to ${to || '—'} · ${lane || 'All Lanes'}`;
    chart.labels = ['Car / Jeep','LCV','Bus','3-Axle','Oversized'];
    chart.series = [4880, 2950, 2050, 1410, 1550];
    const total = chart.series.reduce((a,b)=>a+b,0);
    kpis = [
      { label:'Total Vehicles', value:total.toLocaleString('en-IN'), color:'b' },
      { label:'Top Class', value:'Car / Jeep', color:'g' },
      { label:'Highest Revenue', value:'3-Axle', color:'p' },
      { label:'Avg Toll', value:'₹192', color:'o' }
    ];
    headers = ['Class','Count','% Share','Avg Toll','Total Revenue'];
    rows = chart.labels.map((c, i) => {
      const tolls = [85, 285, 445, 685, 985];
      return [c, chart.series[i], ((chart.series[i]/total)*100).toFixed(1)+'%', '₹'+tolls[i], '₹'+(chart.series[i]*tolls[i]).toLocaleString('en-IN')];
    });
  } else if (type === 'FASTag Reconciliation') {
    title = 'FASTag Reconciliation';
    summary = `${from || '—'} to ${to || '—'}`;
    chart.labels = ['HDFC','SBI','ICICI','AXIS','PNB'];
    chart.series = [3200, 2800, 2400, 1900, 1600];
    const total = chart.series.reduce((a,b)=>a+b,0);
    kpis = [
      { label:'Total Reconciled', value:total.toLocaleString('en-IN'), color:'g' },
      { label:'Success Rate', value:'96.8%', color:'g' },
      { label:'Pending', value:356, color:'o' },
      { label:'Failed', value:38, color:'r' }
    ];
    headers = ['Acquirer Bank','Transactions','Amount','Pending','Failed','Success %'];
    rows = chart.labels.map((b, i) => {
      const pend = 50 + Math.floor(rnd(i*3)*100);
      const fail = 5 + Math.floor(rnd(i*7)*15);
      return [
        'NPCI/' + b, chart.series[i],
        '₹' + (chart.series[i]*250).toLocaleString('en-IN'),
        pend, fail, ((chart.series[i]-fail)/chart.series[i]*100).toFixed(2)+'%'
      ];
    });
  } else {
    // Equipment & Lane Report
    title = 'Equipment & Lane Report';
    summary = `${from || '2025-03-24'} to ${to || '2025-03-30'} · ${lane || 'All Lanes'} · ${shift || 'All'} shift`;
    const days = ['2025-03-24','2025-03-25','2025-03-26','2025-03-27','2025-03-28','2025-03-29','2025-03-30'];
    const txn  = [3210, 3560, 2980, 3840, 4120, 3690, 2840];
    const rev  = [581810, 644680, 539780, 695520, 746160, 668290, 514520];
    const veh  = [3380, 3720, 3140, 4020, 4310, 3880, 2980];
    const vio  = [42, 58, 35, 67, 72, 55, 48];
    const fas  = [96, 97, 95, 96, 98, 97, 96];
    const spd  = [54, 52, 56, 53, 51, 55, 54];
    const fail = [4, 6, 3, 8, 5, 4, 7];

    chart.labels = days.map(d => d.slice(5));
    chart.series = rev;

    const tTxn = txn.reduce((a,b)=>a+b,0);
    const tRev = rev.reduce((a,b)=>a+b,0);
    const tVeh = veh.reduce((a,b)=>a+b,0);
    const tVio = vio.reduce((a,b)=>a+b,0);
    const tFail= fail.reduce((a,b)=>a+b,0);
    const avgFas = Math.round(fas.reduce((a,b)=>a+b,0)/fas.length);
    const avgSpd = Math.round(spd.reduce((a,b)=>a+b,0)/spd.length);

    kpis = [
      { label:'Total Transactions', value:'3,420', delta:'8.4%', dir:'up', color:'k' },
      { label:'Total Revenue',      value:'₹6.24L', delta:'12.8%', dir:'up', color:'b' },
      { label:'Violations',         value:'148',    delta:'3.2%',  dir:'up', color:'r' },
      { label:'Compliance Rate',    value:'95.7%',  delta:'1.2%',  dir:'up', color:'g' }
    ];

    headers = ['DATE','LANE','TRANSACTIONS','REVENUE (₹)','VEHICLES','VIOLATIONS','FASTAG %','AVG SPEED','FAILED'];
    rows = days.map((d, i) => ([
      d,
      { type:'lane',     value: lane || 'All Lanes' },
      { type:'bold',     value: txn[i].toLocaleString('en-IN') },
      { type:'bold',     value: '₹' + rev[i].toLocaleString('en-IN') },
      { type:'bold',     value: veh[i].toLocaleString('en-IN') },
      { type:'violation',value: vio[i] },
      { type:'progress', value: fas[i] },
      spd[i] + ' km/h',
      { type:'fail',     value: fail[i] }
    ]));

    // total row
    rows.push({
      total: true,
      cells: [
        { type:'totlabel', value:'TOTAL' },
        { type:'totmuted', value: lane || 'All Lanes' },
        { type:'totbold',  value: tTxn.toLocaleString('en-IN') },
        { type:'totblue',  value: '₹' + tRev.toLocaleString('en-IN') },
        { type:'totbold',  value: tVeh.toLocaleString('en-IN') },
        { type:'totred',   value: tVio },
        { type:'totmuted', value: '—' },
        { type:'totmuted', value: '—' },
        { type:'totred',   value: tFail }
      ]
    });
  }
  res.json({ title, summary, kpis, chart, headers, rows, generatedAt: Date.now() });
});

/* ---------- NMS ---------- */
app.get('/api/nms', authRequired, (req, res) => {
  const DEVS = ['ANPR Camera Front','ANPR Camera Rear','RFID Reader','Lidar Sensor','Radar Sensor','LPC Camera','Solar Controller','LPU Controller'];
  const LANES = [
    { id:'LN-001', name:'Lane 1', dir:'Entry (Gurugram → Delhi)', offline:[], degraded:[] },
    { id:'LN-002', name:'Lane 2', dir:'Entry (Gurugram → Delhi)', offline:[], degraded:[2] },
    { id:'LN-003', name:'Lane 3', dir:'Exit (Delhi → Gurugram)',  offline:[], degraded:[1] },
    { id:'LN-004', name:'Lane 4', dir:'Exit (Delhi → Gurugram)',  offline:[0,1,2,5,7], degraded:[] }
  ];
  function pad(n,w=2){ return String(n).padStart(w,'0'); }
  const d = new Date();
  const okTs   = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const warnTs = `${pad(d.getHours())}:${pad((d.getMinutes()+58)%60)}:${pad((d.getSeconds()+30)%60)}`;
  const errTs  = `${pad(d.getHours()>0?d.getHours()-1:23)}:${pad((d.getMinutes()+38)%60)}:14`;

  const lanes = LANES.map((L, lidx) => {
    const devices = DEVS.map((name, idx) => {
      const ip = `192.168.${lidx+1}.${11+idx}`;
      let status = 'ok', latency = 3 + Math.floor(Math.random()*20), ts = okTs;
      if (L.offline.includes(idx))      { status = 'err';  latency = null; ts = errTs; }
      else if (L.degraded.includes(idx)){ status = 'warn'; latency = 4 + Math.floor(Math.random()*15); ts = warnTs; }
      return { name, ip, latency, ts, status };
    });
    const online = devices.filter(d => d.status === 'ok').length;
    let state = 'ok';
    if (devices.some(d => d.status === 'err')) state = devices.filter(d=>d.status==='err').length>=3 ? 'err' : 'warn';
    else if (devices.some(d => d.status === 'warn')) state = 'warn';
    return { ...L, devices, online, total: devices.length, state };
  });

  const allDevs = lanes.flatMap(l => l.devices);
  const totals = {
    online:   allDevs.filter(d => d.status === 'ok').length,
    degraded: allDevs.filter(d => d.status === 'warn').length,
    offline:  allDevs.filter(d => d.status === 'err').length,
    total:    allDevs.length
  };
  const health = Math.round((totals.online / totals.total) * 100);
  res.json({ lanes, totals, health, lastScan: okTs });
});

/* ---------- equipment history ---------- */
app.get('/api/equipment-history', authRequired, (req, res) => {
  const { from, to, equipment, lane, cls, reg } = req.query;
  if (!from || !to || !equipment || equipment === '— Select Equipment —') {
    return res.status(400).json({ error: 'Date From, Date To and Equipment are required' });
  }
  const PREFIX = ['HR26','DL01','MH04','UP32','PB10','GJ01','RJ14','KA09'];
  const CLASSES = ['Car / Jeep','LCV','Bus','3-Axle','Oversized'];
  const LANES = ['Lane 1','Lane 2','Lane 3','Lane 4','Lane 5'];
  const STATES = ['OK','OK','OK','OK','OK','Low Conf','OK','OK','Error','OK'];
  function pad(n,w=2){ return String(n).padStart(w,'0'); }
  function plate(seed){
    const p = PREFIX[seed % PREFIX.length];
    const ll = String.fromCharCode(65+(seed*3)%26) + String.fromCharCode(65+(seed*7)%26);
    return `${p} ${ll} ${1000+(seed*131)%9000}`;
  }
  // generate 50 reads for the chosen equipment
  let list = Array.from({length:50},(_,i)=>{
    const date = i % 2 === 0 ? from : to;
    const h = pad((i*3) % 24), m = pad((i*7) % 60), s = pad((i*11) % 60);
    const conf = 70 + (i*17) % 30;
    const value =
      equipment === 'ANPR'    ? plate(i) :
      equipment === 'RFID'    ? 'TAG' + pad(400000000 + i*17, 9) :
      equipment === 'Lidar'   ? `${4.5 + (i%30)/10} m` :
      equipment === '4D Radar'? `${45 + (i*3)%50} km/h` : '—';
    return {
      id: 'EQR' + pad(900000 + i, 7),
      timestamp: `${date} ${h}:${m}:${s}`,
      equipment,
      lane: LANES[i % LANES.length],
      reg: plate(i),
      cls: CLASSES[i % CLASSES.length],
      value, conf,
      status: STATES[i % STATES.length]
    };
  });
  if (lane && lane !== 'All Lanes')    list = list.filter(r => r.lane === lane);
  if (cls && cls !== 'All Classes')    list = list.filter(r => r.cls === cls);
  if (reg) list = list.filter(r => r.reg.toUpperCase().includes(reg.toUpperCase()));
  res.json({ total: list.length, items: list });
});

/* ---------- cameras ---------- */
/* in-memory uptime tracker: per camera, rolling 24h status timeline */
const UPTIME_WINDOW_MS = 24 * 60 * 60 * 1000;
const camHistory = new Map(); // id -> [{ status, at }]
function recordCamStatus(id, status) {
  const now = Date.now();
  const arr = camHistory.get(id) || [];
  if (!arr.length || arr[arr.length - 1].status !== status) arr.push({ status, at: now });
  while (arr.length > 1 && arr[1].at < now - UPTIME_WINDOW_MS) arr.shift();
  camHistory.set(id, arr);
}
function computeUptime(id, currentStatus) {
  const now = Date.now();
  const arr = camHistory.get(id) || [];
  if (!arr.length) return { pct: currentStatus === 'live' ? 100 : 0, segments: [{ status: currentStatus, ms: UPTIME_WINDOW_MS }] };
  const start = now - UPTIME_WINDOW_MS;
  const points = arr.filter(p => p.at >= start);
  if (!points.length || points[0].at > start) points.unshift({ status: arr[0]?.status || currentStatus, at: start });
  const segments = [];
  let upMs = 0;
  for (let i = 0; i < points.length; i++) {
    const end = i + 1 < points.length ? points[i + 1].at : now;
    const ms = Math.max(0, end - points[i].at);
    segments.push({ status: points[i].status, ms });
    if (points[i].status === 'live') upMs += ms;
  }
  return { pct: Math.round((upMs / UPTIME_WINDOW_MS) * 1000) / 10, segments };
}
/* seed initial state + periodic snapshot */
setInterval(() => { for (const c of db.cameras) recordCamStatus(c.id, c.status); }, 30 * 1000);
setImmediate(() => { for (const c of db.cameras) recordCamStatus(c.id, c.status); });

app.get('/api/cameras', authRequired, (req, res) => {
  res.json(db.cameras.map(c => ({ ...c, uptime: computeUptime(c.id, c.status) })));
});

app.get('/api/cameras/:id/uptime', authRequired, (req, res) => {
  const id = +req.params.id;
  const cam = db.cameras.find(c => c.id === id);
  if (!cam) return res.status(404).json({ error: 'not found' });
  res.json(computeUptime(id, cam.status));
});

const MTX_API = process.env.MTX_API || 'http://localhost:9997';
const MTX_HLS = process.env.MTX_HLS || 'http://localhost:8888';

async function registerRtspWithMediaMTX(rtspUrl) {
  const pathName = 'cam-' + crypto.createHash('md5').update(rtspUrl).digest('hex').slice(0, 10);
  // Transcode to H.264 baseline + yuv420p so every browser can decode the HLS output.
  const ff = `ffmpeg -rtsp_transport tcp -i ${rtspUrl} -c:v libx264 -preset veryfast -tune zerolatency -profile:v baseline -pix_fmt yuv420p -g 50 -an -f rtsp rtsp://localhost:8554/${pathName}`;
  const body = {
    runOnDemand: ff,
    runOnDemandRestart: true,
    runOnDemandStartTimeout: '15s',
    runOnDemandCloseAfter: '30s',
  };
  try {
    // 'replace' creates or fully overwrites the path config — works whether it exists or not.
    const r = await fetch(`${MTX_API}/v3/config/paths/replace/${pathName}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      // Older MediaMTX may not have /replace — fall back to add
      const r2 = await fetch(`${MTX_API}/v3/config/paths/add/${pathName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r2.ok && r2.status !== 400) throw new Error('mediamtx add failed: ' + r2.status);
    }
    return { hls: `${MTX_HLS}/${pathName}/index.m3u8`, path: pathName };
  } catch (e) {
    return { error: e.message };
  }
}

app.post('/api/cameras', authRequired, async (req, res) => {
  const { name, lane, res: r, status, fps, url, type } = req.body || {};
  if (!name || !lane) return res.status(400).json({ error: 'name and lane required' });
  let finalUrl = url || '';
  let mtxPath  = null;
  if (finalUrl && /^rtsp:\/\//i.test(finalUrl)) {
    const reg = await registerRtspWithMediaMTX(finalUrl);
    if (reg.error) return res.status(502).json({ error: 'MediaMTX unavailable: ' + reg.error });
    mtxPath = reg.path;
    finalUrl = reg.hls;
  }
  const cam = {
    id: (db.cameras.reduce((m, c) => Math.max(m, c.id), 0) || 0) + 1,
    name: String(name),
    lane: String(lane),
    res: r || '1080P',
    status: status || 'live',
    fps: Number.isFinite(+fps) ? +fps : 25,
    plate: '—',
    url: finalUrl,
    rtspUrl: /^rtsp:\/\//i.test(url || '') ? url : null,
    mtxPath,
    type: type || 'ANPR',
  };
  db.cameras.push(cam);
  res.json(cam);
});

app.delete('/api/cameras/:id', authRequired, async (req, res) => {
  const id = +req.params.id;
  const i = db.cameras.findIndex(c => c.id === id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  const cam = db.cameras[i];
  if (cam.mtxPath) {
    fetch(`${MTX_API}/v3/config/paths/delete/${cam.mtxPath}`, { method: 'POST' }).catch(()=>{});
  }
  db.cameras.splice(i, 1);
  res.json({ ok: true });
});

/* ---------- ANPR camera settings CRUD ---------- */
const RESOLUTIONS = ['4K UHD', '1440P', '1080P', '720P', '480P'];

function sanitizeAnpr(body, base = {}) {
  const out = { ...base };
  if (body.kind != null)       out.kind = (String(body.kind) === 'Surveillance') ? 'Surveillance' : 'ANPR';
  if (body.lane != null)       out.lane = String(body.lane);
  if (body.role != null)       out.role = (String(body.role) === 'Rear') ? 'Rear' : 'Front';
  if (body.label != null)      out.label = String(body.label);
  if (body.zone != null)       out.zone = String(body.zone);
  if (body.ip != null)         out.ip = String(body.ip);
  if (body.resolution != null) out.resolution = RESOLUTIONS.includes(body.resolution) ? body.resolution : String(body.resolution);
  if (body.framerate != null)  out.framerate = Math.max(1, Math.min(120, +body.framerate || 0));
  if (body.active != null)     out.active = !!body.active;
  return out;
}

app.get('/api/anpr-cameras', authRequired, (req, res) => {
  res.json({ items: db.anprCameras || [], resolutions: RESOLUTIONS });
});

app.post('/api/anpr-cameras', authRequired, (req, res) => {
  const cam = sanitizeAnpr(req.body || {}, {
    id: ((db.anprCameras || []).reduce((m, c) => Math.max(m, c.id), 0) || 0) + 1,
    lane: 'Lane 1', role: 'Front', ip: '', resolution: '1080P', framerate: 25, active: true,
  });
  (db.anprCameras = db.anprCameras || []).push(cam);
  saveDB();
  res.json(cam);
});

app.put('/api/anpr-cameras/:id', authRequired, (req, res) => {
  const id = +req.params.id;
  const i = (db.anprCameras || []).findIndex(c => c.id === id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  db.anprCameras[i] = sanitizeAnpr(req.body || {}, db.anprCameras[i]);
  saveDB();
  res.json(db.anprCameras[i]);
});

app.delete('/api/anpr-cameras/:id', authRequired, (req, res) => {
  const id = +req.params.id;
  const i = (db.anprCameras || []).findIndex(c => c.id === id);
  if (i === -1) return res.status(404).json({ error: 'not found' });
  db.anprCameras.splice(i, 1);
  saveDB();
  res.json({ ok: true });
});

/* ---------- RFID config + toll rates ---------- */
app.get('/api/rfid-config', authRequired, (req, res) => {
  res.json({ rfid: db.rfidConfig, rates: db.tollRates });
});

app.put('/api/rfid-config', authRequired, (req, res) => {
  const b = req.body || {};
  const r = db.rfidConfig;
  if (b.npciHost      != null) r.npciHost      = String(b.npciHost);
  if (b.timeoutMs     != null) r.timeoutMs     = Math.max(100, Math.min(60000, +b.timeoutMs || 0));
  if (b.readRatePct   != null) r.readRatePct   = Math.max(0,   Math.min(100,   +b.readRatePct || 0));
  if (b.retryAttempts != null) r.retryAttempts = Math.max(0,   Math.min(10,    +b.retryAttempts || 0));
  if (b.autoBlacklist != null) r.autoBlacklist = !!b.autoBlacklist;
  if (b.dedupFilter   != null) r.dedupFilter   = !!b.dedupFilter;
  saveDB();
  res.json(r);
});

app.put('/api/toll-rates/:id', authRequired, (req, res) => {
  const id = +req.params.id;
  const rate = (db.tollRates || []).find(x => x.id === id);
  if (!rate) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  if (b.amount != null) rate.amount = Math.max(0, Math.min(100000, +b.amount || 0));
  if (b.label  != null) rate.label  = String(b.label);
  if (b.sub    != null) rate.sub    = String(b.sub);
  saveDB();
  res.json(rate);
});

/* ---------- Lanes (SSOT) ---------- */
app.get('/api/lanes', authRequired, (req, res) => res.json(db.lanes || []));
app.put('/api/lanes/:id', authRequired, (req, res) => {
  const id = +req.params.id;
  const l = (db.lanes || []).find(x => x.id === id);
  if (!l) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  if (b.name      != null) l.name      = String(b.name);
  if (b.direction != null) l.direction = (String(b.direction) === 'Exit') ? 'Exit' : 'Entry';
  if (b.speed     != null) l.speed     = Math.max(0, Math.min(200, +b.speed || 0));
  if (b.headway   != null) l.headway   = Math.max(0, Math.min(500, +b.headway || 0));
  if (b.toll      != null) l.toll      = Math.max(0, Math.min(100000, +b.toll || 0));
  if (b.active    != null) l.active    = !!b.active;
  saveDB();
  res.json(l);
});

/* ---------- System settings ---------- */
app.get('/api/system-settings', authRequired, (req, res) => res.json(db.systemSettings));
app.put('/api/system-settings', authRequired, (req, res) => {
  const b = req.body || {};
  if (b.general && typeof b.general === 'object') {
    const g = db.systemSettings.general;
    if (b.general.plazaName     != null) g.plazaName     = String(b.general.plazaName);
    if (b.general.plazaCode     != null) g.plazaCode     = String(b.general.plazaCode);
    if (b.general.timeZone      != null) g.timeZone      = String(b.general.timeZone);
    if (b.general.retentionDays != null) g.retentionDays = Math.max(1, Math.min(3650, +b.general.retentionDays || 0));
    if (b.general.reportEmail   != null) g.reportEmail   = String(b.general.reportEmail);
  }
  if (b.features && typeof b.features === 'object') {
    for (const k of ['autoViolation','bankSync','cctvRecording','nightMode','smsAlerts','maintenance','debugLogging']) {
      if (b.features[k] != null) db.systemSettings.features[k] = !!b.features[k];
    }
  }
  saveDB();
  res.json(db.systemSettings);
});

/* ---------- System users (UNIFIED with /api/users / db.users) ----------
 * Configuration → Users and the Admin page now read/write the same list.
 * We project db.users into the {username, last, status} shape the Configuration
 * UI expects, deriving `username` from the email local-part when absent.
 */
function deriveUsername(u) {
  if (u.username) return u.username;
  if (u.email)    return String(u.email).split('@')[0];
  return (u.name || 'user').toLowerCase().replace(/\s+/g, '.');
}
function projectUser(u) {
  return {
    id: u.id,
    name: u.name || '',
    username: deriveUsername(u),
    role: u.role || 'Operator',
    email: u.email || '',
    last: u.last || '—',
    status: u.status || 'Active',
  };
}
function applyUserPatch(target, body) {
  if (body.name     != null) target.name     = String(body.name);
  if (body.username != null) target.username = String(body.username);
  if (body.role     != null) target.role     = String(body.role);
  if (body.email    != null) target.email    = String(body.email);
  if (body.status   != null) target.status   = (String(body.status) === 'Inactive') ? 'Inactive' : 'Active';
  if (body.last     != null) target.last     = String(body.last);
  return target;
}

app.get('/api/system-users', authRequired, (req, res) => {
  res.json((db.users || []).map(projectUser));
});
app.post('/api/system-users', authRequired, (req, res) => {
  const u = applyUserPatch({
    id: crypto.randomUUID(),
    name: '', username: '', role: 'Operator', email: '', last: '—', status: 'Active',
    plaza: 'NH-48 Gurugram', color: '#2563eb',
  }, req.body || {});
  (db.users = db.users || []).unshift(u);
  saveDB();
  res.json(projectUser(u));
});
app.put('/api/system-users/:id', authRequired, (req, res) => {
  const u = (db.users || []).find(x => String(x.id) === String(req.params.id));
  if (!u) return res.status(404).json({ error: 'not found' });
  applyUserPatch(u, req.body || {});
  saveDB();
  res.json(projectUser(u));
});
app.delete('/api/system-users/:id', authRequired, (req, res) => {
  const i = (db.users || []).findIndex(x => String(x.id) === String(req.params.id));
  if (i === -1) return res.status(404).json({ error: 'not found' });
  db.users.splice(i, 1);
  saveDB();
  res.json({ ok: true });
});

/* ---------- Thresholds + communication ---------- */
app.get('/api/thresholds', authRequired, (req, res) => {
  res.json({ thresholds: db.thresholds, comm: db.commSettings });
});
app.put('/api/thresholds', authRequired, (req, res) => {
  const b = req.body || {};
  if (b.thresholds && typeof b.thresholds === 'object') {
    const t = db.thresholds;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, +v || 0));
    if (b.thresholds.speedKmh          != null) t.speedKmh          = clamp(b.thresholds.speedKmh, 40, 100);
    if (b.thresholds.violationPct      != null) t.violationPct      = clamp(b.thresholds.violationPct, 1, 20);
    if (b.thresholds.failedTxn         != null) t.failedTxn         = clamp(b.thresholds.failedTxn, 1, 50);
    if (b.thresholds.cameraDowntimeMin != null) t.cameraDowntimeMin = clamp(b.thresholds.cameraDowntimeMin, 1, 30);
    if (b.thresholds.rfidReadRatePct   != null) t.rfidReadRatePct   = clamp(b.thresholds.rfidReadRatePct, 80, 100);
    if (b.thresholds.pingTimeoutMs     != null) t.pingTimeoutMs     = clamp(b.thresholds.pingTimeoutMs, 50, 500);
  }
  if (b.comm && typeof b.comm === 'object') {
    const c = db.commSettings;
    if (b.comm.alertEmails        != null) c.alertEmails        = String(b.comm.alertEmails);
    if (b.comm.smsNumbers         != null) c.smsNumbers         = String(b.comm.smsNumbers);
    if (b.comm.webhookUrl         != null) c.webhookUrl         = String(b.comm.webhookUrl);
    if (b.comm.emailAlertsEnabled != null) c.emailAlertsEnabled = !!b.comm.emailAlertsEnabled;
  }
  saveDB();
  res.json({ thresholds: db.thresholds, comm: db.commSettings });
});

/* ---------- dashboard ---------- */
app.get('/api/dashboard', authRequired, (req, res) => res.json(db.dashboard));

app.get('/api/dashboard/panels', authRequired, (req, res) => {
  const s = anprStats();
  // Hourly buckets from real detections (last 24h, 3h groups to match 9 bars)
  const hourly24 = anpr.db.prepare(`
    SELECT strftime('%H', ts) AS h, COUNT(*) AS n
    FROM toll_transactions
    WHERE ts >= datetime('now','-24 hours')
    GROUP BY h
  `).all();
  const buckets = new Array(8).fill(0);   // 00,03,06,09,12,15,18,21
  for (const r of hourly24) {
    const idx = Math.min(7, Math.floor(parseInt(r.h, 10) / 3));
    buckets[idx] += r.n;
  }
  // Fallback: if nothing in the last 24h, show all-time distribution so the chart isn't blank.
  if (buckets.every(v => v === 0)) {
    const hourlyAll = anpr.db.prepare(`
      SELECT strftime('%H', ts) AS h, COUNT(*) AS n FROM toll_transactions GROUP BY h
    `).all();
    for (const r of hourlyAll) {
      const idx = Math.min(7, Math.floor(parseInt(r.h, 10) / 3));
      buckets[idx] += r.n;
    }
  }
  const peakIdx = buckets.indexOf(Math.max(...buckets));
  const peakLbl = ['00','03','06','09','12','15','18','21'][peakIdx] + ':00';
  // ANPR confidence per "lane" (we only have one source, so report a single bar)
  const conf = anpr.db.prepare(`SELECT lane, ROUND(AVG(confidence)*100, 1) AS avg FROM toll_transactions GROUP BY lane`).all();
  const accLabels = conf.length ? conf.map(c => c.lane) : ['Lane 1'];
  const anprAcc   = conf.length ? conf.map(c => c.avg)  : [0];
  const rfidAcc   = anprAcc.map(v => Math.min(100, v + 6));   // pretend RFID is a bit better
  const avgAnpr   = anprAcc.reduce((a,b)=>a+b,0) / (anprAcc.length || 1);

  res.json({
    volume: {
      Hourly: { data: buckets, labels: ['00','03','06','09','12','15','18','21'], peak: peakLbl, delta: 0, total: s.total },
      Daily:  { data: buckets, labels: ['00','03','06','09','12','15','18','21'], peak: peakLbl, delta: 0, total: s.total },
      'Last 7 Days': { data: buckets, labels: ['00','03','06','09','12','15','18','21'], peak: peakLbl, delta: 0, total: s.total },
      Weekly:  { data: buckets, labels: ['00','03','06','09','12','15','18','21'], peak: peakLbl, delta: 0, total: s.total },
      Monthly: { data: buckets, labels: ['00','03','06','09','12','15','18','21'], peak: peakLbl, delta: 0, total: s.total }
    },
    accuracy: {
      rfid:   rfidAcc,
      anpr:   anprAcc,
      labels: accLabels,
      avgRfid: +Math.min(100, avgAnpr + 6).toFixed(1),
      avgAnpr: +avgAnpr.toFixed(1)
    },
    eticket: (() => {
      const total = s.total || 1;
      const pct = n => ((n / total) * 100).toFixed(1) + '%';
      return [
        { type:'ok',   ic:'✓', title:'Accepted', sub:'Paid via FASTag / valid tags',  num: s.paid.toLocaleString('en-IN'),       pct: pct(s.paid),       color:'var(--green)' },
        { type:'err',  ic:'✕', title:'Rejected', sub:'Violation — no tag / blacklisted', num: s.violations.toLocaleString('en-IN'), pct: pct(s.violations), color:'var(--red)' },
        { type:'warn', ic:'!', title:'Exempted', sub:'Govt / emergency vehicles',     num: s.exempted.toLocaleString('en-IN'),   pct: pct(s.exempted),   color:'var(--amber)' }
      ];
    })(),
    alerts: anpr.db.prepare(`
      SELECT camera_id, event, detail, ts FROM camera_logs ORDER BY id DESC LIMIT 5
    `).all().map(r => ({
      type: r.event === 'error' || r.event === 'disconnect' ? 'err'
          : r.event === 'reconnect' ? 'warn' : 'ok',
      ic:   r.event === 'error' || r.event === 'disconnect' ? '📷'
          : r.event === 'reconnect' ? '⚠' : '✓',
      title: r.event === 'disconnect' ? 'Camera Offline'
           : r.event === 'reconnect'  ? 'Camera Reconnecting'
           : r.event === 'connect'    ? 'Camera Connected'
           : r.event,
      sub: `Cam ${r.camera_id} — ${r.detail || ''}`.trim(),
      time: r.ts
    })),
    revenue: { total: s.revenue >= 100000 ? '₹' + (s.revenue/100000).toFixed(1) + 'L' : '₹' + s.revenue.toLocaleString('en-IN'),
               labels: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'] }
  });
});

/* ---------- live kpis (drifts each call) ---------- */
let liveState = {
  revenue:   2480000,   // ₹ paise-free
  vehicles:  12840,
  txn:       12284,
  violations:556,
  failed:    38,
  lanesUp:   4,
  lanesTot:  4,
  revDelta:  12.4,
  vehDelta:  8.2,
  txnDelta:  6.1,
  vioDelta:  -3.2,
  failDelta: -18.4,
};
function drift(v, lo, hi) {
  const d = Math.round((Math.random() - 0.3) * hi);
  return Math.max(lo, v + d);
}
function anprStats() {
  const t = anpr.db.prepare(`SELECT
    COUNT(*) AS total,
    COALESCE(SUM(amount), 0) AS revenue,
    SUM(CASE WHEN status='Paid'      THEN 1 ELSE 0 END) AS paid,
    SUM(CASE WHEN status='Violation' THEN 1 ELSE 0 END) AS violations,
    SUM(CASE WHEN status='Failed'    THEN 1 ELSE 0 END) AS failed,
    SUM(CASE WHEN status='Exempted'  THEN 1 ELSE 0 END) AS exempted
  FROM toll_transactions`).get();
  return {
    total:      t.total      || 0,
    revenue:    t.revenue    || 0,
    paid:       t.paid       || 0,
    violations: t.violations || 0,
    failed:     t.failed     || 0,
    exempted:   t.exempted   || 0,
  };
}

app.get('/api/dashboard/live', authRequired, (req, res) => {
  const s = anprStats();
  const fmtRev = v => v >= 100000 ? '₹' + (v / 100000).toFixed(1) + 'L' : '₹' + v.toLocaleString('en-IN');
  res.json({
    ts: Date.now(),
    kpis: {
      revenue:    { value: fmtRev(s.revenue),                          delta: 0 },
      vehicles:   { value: s.total.toLocaleString('en-IN'),            delta: 0 },
      txn:        { value: s.paid.toLocaleString('en-IN'),             delta: 0 },
      violations: { value: String(s.violations),                       delta: 0 },
      lanes:      { value: `${liveState.lanesUp} / ${liveState.lanesTot}`, delta: 100 },
      failed:     { value: String(s.failed),                           delta: 0 },
    }
  });
});

/* ---------- notifications ---------- */
const NOTIF_TEMPLATES = [
  { kind:'error', title:'HARDWARE DOWN: Boom Barrier', body:'Motor fault detected in Boom Barrier at Lane 3. Gate is stuck open.' },
  { kind:'error', title:'Traffic Light Malfunction',   body:'Overhead Lane Signal at Lane 1 is unresponsive. Stuck on RED.' },
  { kind:'warn',  title:'High CPU Utilization',        body:'Plaza Server CPU running at 98% utilization. Frames processing delayed.' },
  { kind:'warn',  title:'Camera Feed Degraded',        body:'ANPR Camera at Lane 4 dropping frames. Check network link.' },
  { kind:'error', title:'RFID Reader Offline',         body:'RFID reader at Lane 2 not responding. Last seen 4 minutes ago.' },
  { kind:'info',  title:'Daily Sync Completed',        body:'Transaction reconciliation with NPCI completed. 12,284 records.' },
  { kind:'warn',  title:'Disk Space Low',              body:'Edge node /var partition at 87%. Archive older recordings.' },
  { kind:'error', title:'LiDAR Sensor Drift',          body:'Lane 3 LiDAR reporting outside calibration tolerance.' },
];
function buildNotifs() {
  const now = Date.now();
  return NOTIF_TEMPLATES.map((n, i) => ({
    id: i + 1,
    ...n,
    time: new Date(now - (i + 1) * 60 * 1000).toISOString(),
    read: false,
  }));
}
let _notifs = buildNotifs();
let _nextNotifId = _notifs.length + 1;
function pushNotif(n) {
  _notifs.unshift({
    id: _nextNotifId++,
    kind: n.kind || 'info',
    title: n.title || 'Notification',
    body: n.body || '',
    time: new Date().toISOString(),
    read: false,
  });
  if (_notifs.length > 200) _notifs.length = 200;
}
// Allow the ANPR module (threshold-driven alerts) to surface notifications.
try { anpr.setNotifier && anpr.setNotifier(pushNotif); } catch {}

app.get('/api/notifications', authRequired, (req, res) => {
  res.json({ unread: _notifs.filter(n => !n.read).length, items: _notifs });
});
app.post('/api/notifications/read-all', authRequired, (req, res) => {
  _notifs = _notifs.map(n => ({ ...n, read:true }));
  res.json({ ok:true });
});
app.post('/api/notifications/clear', authRequired, (req, res) => {
  _notifs = [];
  res.json({ ok:true });
});

/* ---------- static files (React build) ---------- */
const CLIENT_DIST = path.join(ROOT, 'frontend', 'dist');
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  // SPA fallback — any non-API GET returns index.html
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
} else {
  app.get('/', (req, res) => res.send('React app not built yet. Run `npm run build` or `npm run dev`.'));
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`MLFF API + UI running on http://localhost:${PORT}`));
