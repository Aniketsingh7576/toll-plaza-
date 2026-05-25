import { useState } from 'react';
import PageHead from '../components/PageHead.jsx';

const TABS = [
  { k:'lane',   icon:'🚧', label:'Lane Config' },
  { k:'camera', icon:'📷', label:'Camera Config' },
  { k:'rfid',   icon:'📡', label:'RFID & Rates' },
  { k:'system', icon:'⚙',  label:'System Settings' },
  { k:'users',  icon:'👤', label:'Users' },
  { k:'thr',    icon:'🔔', label:'Thresholds' },
];

const INITIAL_LANES = [
  { name:'Lane 1', direction:'Entry', speed:60, headway:10, toll:185, active:true  },
  { name:'Lane 2', direction:'Entry', speed:60, headway:10, toll:185, active:true  },
  { name:'Lane 3', direction:'Exit',  speed:60, headway:10, toll:185, active:true  },
  { name:'Lane 4', direction:'Exit',  speed:60, headway:10, toll:185, active:false },
];

export default function Configuration() {
  const [tab, setTab] = useState('lane');
  const [lanes, setLanes] = useState(INITIAL_LANES);

  function update(i, patch) {
    setLanes(ls => ls.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  }

  function exportCfg() {
    const blob = new Blob([JSON.stringify({ lanes }, null, 2)], { type:'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'config.json';
    a.click();
  }

  return (
    <>
      <PageHead
        icon="⚙"
        title="Configuration"
        subtitle="System settings & component configuration"
        right={
          <div style={{display:'flex',gap:8}}>
            <button className="btn-ghost" onClick={exportCfg}>⬇ Export Config</button>
            <button className="btn-primary" onClick={()=>alert('Configuration saved.')}>✓ Save Changes</button>
          </div>
        }
      />

      <div className="cfg-tabs">
        {TABS.map(t => (
          <button key={t.k} className={'cfg-tab' + (tab === t.k ? ' active' : '')} onClick={()=>setTab(t.k)}>
            <span className="cfg-tab-ic">{t.icon}</span>{t.label}
          </button>
        ))}
      </div>

      {tab === 'lane' && (
        <div className="lane-grid">
          {lanes.map((l, i) => (
            <div className={'card lane-card' + (l.active ? '' : ' disabled')} key={i}>
              <div className="lane-head">
                <h3>{l.name}</h3>
                <div className="lane-toggle">
                  <span className={'tg-label ' + (l.active ? 'on' : 'off')}>{l.active ? 'Active' : 'Disabled'}</span>
                  <button
                    className={'tgl' + (l.active ? ' on' : '')}
                    onClick={()=>update(i,{active:!l.active})}
                    aria-label="toggle"
                  ><span/></button>
                </div>
              </div>
              <div className="lane-form">
                <Field label="DIRECTION">
                  <select value={l.direction} onChange={e=>update(i,{direction:e.target.value})} disabled={!l.active}>
                    <option>Entry</option><option>Exit</option>
                  </select>
                </Field>
                <Field label="SPEED LIMIT (KM/H)">
                  <input type="number" value={l.speed} onChange={e=>update(i,{speed:+e.target.value})} disabled={!l.active}/>
                </Field>
                <Field label="MIN HEADWAY (M)">
                  <input type="number" value={l.headway} onChange={e=>update(i,{headway:+e.target.value})} disabled={!l.active}/>
                </Field>
                <Field label="TOLL AMOUNT (₹)">
                  <input type="number" value={l.toll} onChange={e=>update(i,{toll:+e.target.value})} disabled={!l.active}/>
                </Field>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab !== 'lane' && (
        <section className="card" style={{padding:'60px 20px',textAlign:'center'}}>
          <div className="muted">This section is coming soon.</div>
        </section>
      )}
    </>
  );
}

function Field({ label, children }) {
  return <label className="lane-field"><span>{label}</span>{children}</label>;
}
