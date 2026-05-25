// Initial seed for the JSON DB
const crypto = require('crypto');

function pad(n, w = 2) { return String(n).padStart(w, '0'); }

function plate(seed) {
  const P = ['HR26','DL01','MH04','UP32','PB10','GJ01','RJ14','KA09','TN22','WB04','KL07','BR05'];
  const p = P[seed % P.length];
  const ll = String.fromCharCode(65 + (seed*3)%26) + String.fromCharCode(65 + (seed*7)%26);
  return `${p} ${ll} ${1000 + (seed*131)%9000}`;
}

function dateOf(i) {
  const months = [['01',31],['02',28],['03',31]];
  const m = months[i % 3];
  return `2025-${m[0]}-${pad(1 + (i*7) % m[1])}`;
}

function buildTxns() {
  const CLASSES = [
    { name:'Car / Jeep', amt:185 },
    { name:'LCV',        amt:285 },
    { name:'Bus',        amt:445 },
    { name:'3-Axle',     amt:685 },
    { name:'Oversized',  amt:985 },
    { name:'Car / Jeep', amt:255 }
  ];
  const STATES = ['Paid','Paid','Paid','Paid','Paid','Paid','Failed','Pending','Exempted'];
  const LANES = ['Lane 1','Lane 2','Lane 3','Lane 4','Lane 5'];
  return Array.from({ length: 120 }, (_, i) => {
    const cls = CLASSES[i % CLASSES.length];
    const state = STATES[i % STATES.length];
    return {
      id: 'TXN' + pad(100000 + i, 8),
      date: dateOf(i),
      time: `${pad((i*13)%24)}:${pad((i*29)%60)}:${pad((i*17)%60)}`,
      lane: LANES[i % LANES.length],
      reg: plate(i),
      cls: cls.name,
      tag: 'TAG' + pad(400000000 + i*17, 9),
      speed: 45 + (i*7) % 50,
      amount: state === 'Exempted' ? 0 : cls.amt,
      mode: state === 'Exempted' ? 'Exempted' : (i % 17 === 0 ? 'Cash' : 'FASTag'),
      status: state
    };
  });
}

function buildAudit() {
  const BANKS = ['NPCI/HDFC','NPCI/SBI','NPCI/ICICI','NPCI/AXIS','NPCI/PNB'];
  const AMOUNTS = [185, 285, 445, 685, 985, 255];
  const STATUSES = ['Success','Success','Success','Success','Success','Success','Success','Pending','Failed','Success'];
  function ts(base, off) {
    const h = (6 + Math.floor((base + off)/12)) % 24;
    const m = (base*3 + off*2) % 60;
    return `2025-03-30  ${pad(h)}:${pad(m)}`;
  }
  return Array.from({ length: 120 }, (_, i) => {
    const st = STATUSES[i % STATUSES.length];
    const bank = BANKS[i % BANKS.length];
    return {
      aid: 'AUD' + pad(200000 + i, 6),
      txn: 'TXN' + pad(100000 + i, 8),
      vrn: plate(i),
      amount: AMOUNTS[i % AMOUNTS.length],
      bank,
      ref: st === 'Failed' ? '—' : 'NPCI' + pad(8000000000 + i*7, 10),
      sent: ts(6, i),
      settled: st === 'Success' ? ts(7, i+2) : '—',
      tagBal: st === 'Failed' ? '—' : `₹${1000 + i*23}`,
      status: st
    };
  });
}

function buildUsers() {
  const seed = [
    ['Anubhav',     'anu@gmail.com',           'Authority (IHMCL/NHAI)',  '15 May 2026, 08:55', '#be185d'],
    ['MR',          'asaayt@gmail.com',        'Acquirer Bank Users',     '12 May 2026, 11:43', '#db2777'],
    ['Anubhav',     'anubhav@gmail.com',       'System Integrator (SI)',  'Never',              '#2a4cdb'],
    ['Jitendra das','jitendra@gmail.com',      'System Integrator (SI)',  '09 May 2026, 19:04', '#2563eb'],
    ['abc',         'ayt@gmail.com',           'Field / Maintenance Staff','09 May 2026, 17:42','#d97706'],
    ['vishal',      'vishalvermayt@gmail.com', 'TMCC Users',              '18 May 2026, 11:15', '#7c3aed'],
    ['Deepak Singh','deepak.s@maintenance.in', 'Field / Maintenance Staff','05 Apr 2026, 14:20','#0ea5e9'],
    ['Flow Admin',  'admin@mlff.io',           'Authority (IHMCL/NHAI)',  '20 May 2026, 16:00', '#2a4cdb'],
    ['Ravi Kumar',  'ravi.k@mlff.io',          'TMCC Users',              '02 May 2026, 09:11', '#7c3aed'],
    ['Priya Sharma','priya@nhai.in',           'Authority (IHMCL/NHAI)',  '29 Apr 2026, 12:30', '#be185d'],
    ['Amit Patel',  'amit@acquirer.in',        'Acquirer Bank Users',     '18 Apr 2026, 08:20', '#16a34a'],
    ['Neha Singh',  'neha.s@si.in',            'System Integrator (SI)',  '10 Apr 2026, 15:40', '#ea580c']
  ];
  return seed.map(([name, email, role, last, color], i) => ({
    id: crypto.randomUUID(),
    name, email, role,
    plaza: 'NH-48 Gurugram',
    last,
    status: name === 'Flow Admin' ? 'Active' : 'Inactive',
    color
  }));
}

function buildCameras() {
  return [
    { id:1,  name:'ANPR Camera Front', lane:'Lane 1', res:'4K UHD',  status:'live',    fps:30, plate:'HR26 DX 4421' },
    { id:2,  name:'ANPR Camera Rear',  lane:'Lane 1', res:'4K UHD',  status:'live',    fps:30, plate:'HR26 DX 4421' },
    { id:3,  name:'ANPR Camera Front', lane:'Lane 2', res:'4K UHD',  status:'nosig',   fps:30, plate:'DL01 CA 2291' },
    { id:4,  name:'ANPR Camera Rear',  lane:'Lane 2', res:'4K UHD',  status:'nosig',   fps:30, plate:'DL01 CA 2291' },
    { id:5,  name:'ANPR Camera Front', lane:'Lane 3', res:'1080P',   status:'nosig',   fps:30, plate:'MH04 BK 9934' },
    { id:6,  name:'ANPR Camera Rear',  lane:'Lane 3', res:'1080P',   status:'live',    fps:25, plate:'MH04 BK 9934' },
    { id:7,  name:'ANPR Camera Front', lane:'Lane 4', res:'1080P',   status:'offline', fps:0,  plate:'—' },
    { id:8,  name:'ANPR Camera Rear',  lane:'Lane 4', res:'1080P',   status:'offline', fps:0,  plate:'—' },
    { id:9,  name:'Surveillance Cam 1',lane:'Plaza Overview', res:'4K UHD', status:'live',     fps:25, plate:'Motion detected' },
    { id:10, name:'Surveillance Cam 2',lane:'Plaza Overview', res:'1080P',  status:'live',     fps:25, plate:'Motion detected' },
    { id:11, name:'Surveillance Cam 3',lane:'Toll Booth',     res:'1080P',  status:'live',     fps:25, plate:'—' },
    { id:12, name:'Overhead Cam',      lane:'Gantry 1',       res:'4K UHD', status:'degraded', fps:15, plate:'Frame drop' },
    { id:13, name:'Overhead Cam',      lane:'Gantry 2',       res:'4K UHD', status:'live',     fps:30, plate:'KA03 MR 7821' },
    { id:14, name:'Side Cam',          lane:'Lane 5',         res:'1080P',  status:'live',     fps:25, plate:'UP14 BJ 1129' },
    { id:15, name:'Side Cam',          lane:'Lane 6',         res:'1080P',  status:'live',     fps:25, plate:'GJ05 AT 4423' },
    { id:16, name:'Surveillance Cam 4',lane:'Exit Ramp',      res:'1080P',  status:'live',     fps:25, plate:'—' }
  ];
}

function buildDashboard() {
  return {
    kpis: {
      revenue: '₹24.8L', revenueDelta: '+12.4%',
      vehicles: '12,840', vehiclesDelta: '+8.2%',
      transactions: '12,284', transactionsDelta: '+6.1%',
      violations: 556, violationsDelta: '-3.2%',
      activeLanes: '4 / 4',
      failed: 38, failedDelta: '-18.4%'
    },
    hourly: [620, 780, 540, 690, 880, 1020, 1240, 1380, 940],
    revenueTrend: [3.1, 3.4, 3.6, 3.2, 3.7, 3.9, 4.1],
    classes: [
      { name:'Car / Jeep',     value:38, color:'#2a4cdb' },
      { name:'LCV / Mini Bus', value:23, color:'#5fa8e8' },
      { name:'Bus / Truck',    value:16, color:'#5cc26a' },
      { name:'3-Axle Vehicle', value:11, color:'#e8a52f' },
      { name:'Over Sized',     value:12, color:'#e0464b' }
    ],
    equipment: [
      { name:'Camera',          ic:'📷', total:9, active:8, inactive:1 },
      { name:'RFID',            ic:'📡', total:5, active:4, inactive:1 },
      { name:'RADAR',           ic:'▣',  total:4, active:4, inactive:0 },
      { name:'LiDAR',           ic:'⚡', total:4, active:3, inactive:1 },
      { name:'ANPR',            ic:'☷',  total:9, active:7, inactive:2 },
      { name:'Lane Controllers',ic:'🚦', total:4, active:4, inactive:0 }
    ],
    lanes: [
      { name:'Lane 1 — Entry', vh:342, rev:'₹84.2K', status:'Active',  state:'ok' },
      { name:'Lane 2 — Entry', vh:298, rev:'₹71.6K', status:'Active',  state:'ok' },
      { name:'Lane 3 — Exit',  vh:226, rev:'₹54.4K', status:'Active',  state:'ok' },
      { name:'Lane 4 — Exit',  vh:0,   rev:'₹0',     status:'Offline', state:'err' }
    ],
    laneEquip: [
      { dir:'LHS', lane:'Lane 1', anpr:1,rfid:1,radar:1,lidar:1,lc:1, status:['healthy','Healthy'] },
      { dir:'LHS', lane:'Lane 2', anpr:1,rfid:1,radar:1,lidar:0,lc:1, status:['degraded','Degraded'] },
      { dir:'RHS', lane:'Lane 3', anpr:1,rfid:0,radar:1,lidar:1,lc:1, status:['degraded','Degraded'] },
      { dir:'RHS', lane:'Lane 4', anpr:0,rfid:1,radar:0,lidar:0,lc:1, status:['critical','Critical'] },
      { dir:'MID', lane:'Mid-1',  anpr:1,rfid:1,radar:1,lidar:1,lc:1, status:['healthy','Healthy'] }
    ]
  };
}

function buildViolations() {
  const TYPES = [
    { k:'No FASTag',       fine:500 },
    { k:'Speeding',        fine:1000 },
    { k:'No FASTag',       fine:500 },
    { k:'Wrong Lane',      fine:250 },
    { k:'Axle Violation',  fine:2000 },
    { k:'Speeding',        fine:1500 },
    { k:'No FASTag',       fine:500 },
    { k:'Wrong Lane',      fine:250 },
    { k:'Axle Violation',  fine:2000 },
    { k:'Speeding',        fine:1200 },
    { k:'No FASTag',       fine:500 },
    { k:'Wrong Lane',      fine:250 },
    { k:'Axle Violation',  fine:2000 },
    { k:'Speeding',        fine:1100 }
  ];
  const STATES = ['Pending','Pending','Accepted','Rejected','Pending','Accepted','Pending','Exempted','Pending','Accepted','Pending','Rejected','Exempted','Pending'];
  const LANES = ['Lane 1','Lane 2','Lane 3','Lane 4','Lane 5'];
  return TYPES.map((t, i) => ({
    id: 'VIO-' + pad(i+1, 3),
    vrn: plate(i),
    date: '2025-03-30',
    time: `${pad(20-Math.floor(i/3))}:${pad((45 - i*3 + 60) % 60)}:${pad((12 + i*7) % 60)}`,
    lane: LANES[i % LANES.length],
    type: t.k,
    speed: t.k === 'Speeding' ? 90 + (i*3)%30 : null,
    fine: t.fine,
    status: STATES[i % STATES.length]
  }));
}

module.exports = function seed() {
  return {
    users: buildUsers(),
    transactions: buildTxns(),
    audit: buildAudit(),
    cameras: buildCameras(),
    dashboard: buildDashboard(),
    violations: buildViolations()
  };
};
