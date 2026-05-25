import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setSession } from '../api.js';

export default function Login() {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState('');
  const nav = useNavigate();

  async function submit(e) {
    e.preventDefault();
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setSession(r.token, r.user);
      nav('/dashboard');
    } catch (e2) {
      setErr(e2.message || 'Invalid credentials. Try admin / 12345678');
    }
  }

  return (
    <div className="auth-body">
      <div className="auth-shell">
        <aside className="auth-hero">
          <div className="brand">
            <div className="brand-mark">MLFF</div>
            <div className="brand-name">Tolling System</div>
          </div>
          <h1>Multi-Lane Free Flow Tolling</h1>
          <p>Real-time vehicle detection, ANPR, FASTag reconciliation and revenue analytics — all in one operator console.</p>
          <ul className="hero-points">
            <li><span>●</span> Live lane monitoring</li>
            <li><span>●</span> Automatic toll calculation</li>
            <li><span>●</span> Violation &amp; exception handling</li>
            <li><span>●</span> Daily revenue insights</li>
          </ul>
          <div className="hero-footer">© 2026 MLFF Tolling</div>
        </aside>

        <main className="auth-card">
          <header>
            <h2>Welcome back</h2>
            <p>Sign in to access the operator dashboard.</p>
          </header>
          <form onSubmit={submit}>
            <label><span>Username</span>
              <input value={username} onChange={e=>setU(e.target.value)} placeholder="admin" required />
            </label>
            <label><span>Password</span>
              <input type="password" value={password} onChange={e=>setP(e.target.value)} placeholder="••••••••" required />
            </label>
            <div className="row-between">
              <label className="checkbox"><input type="checkbox" /> <span>Remember me</span></label>
              <a href="#" className="link">Forgot password?</a>
            </div>
            <button type="submit" className="btn-primary">Sign in</button>
            <p className="hint">Demo credentials: <b>admin</b> / <b>12345678</b></p>
            {err && <p className="error">{err}</p>}
          </form>
          <footer className="auth-foot">
            Don't have an account? <a href="#" className="link">Request access</a>
          </footer>
        </main>
      </div>
    </div>
  );
}
