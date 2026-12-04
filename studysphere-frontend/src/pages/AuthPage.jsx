import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpenCheck, Eye, EyeOff, MessagesSquare, ShieldCheck, Users } from 'lucide-react';
import Logo from '../components/ui/Logo';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

const FEATURES = [
  { icon: BookOpenCheck, title: 'Answers from your notes', text: 'Every answer cites the exact file and page it came from.' },
  { icon: MessagesSquare, title: 'Quiz, revise, plan', text: 'Generate quizzes, revision sheets and study plans in one click.' },
  { icon: Users, title: 'Study together', text: 'Share a workspace and see the AI answer in real time.' },
  { icon: ShieldCheck, title: 'Fact-checked', text: 'A verifier checks answers against your material.' },
];

export default function AuthPage({ mode }) {
  const isLogin = mode === 'login';
  const { isAuthenticated, signIn, sessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const next = params.get('next') || '/';

  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (isAuthenticated) return <Navigate to={next} replace />;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = isLogin
        ? await api.auth.login(form.username.trim(), form.password)
        : await api.auth.register(form.username.trim(), form.email.trim(), form.password);
      signIn(res);
      navigate(next, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const switchHref = `${isLogin ? '/register' : '/login'}${location.search}`;

  return (
    <div className="auth">
      <section className="auth__brand" aria-hidden>
        <Logo size={36} />
        <h1 className="auth__headline">
          Your notes,
          <br />
          <span className="gradient-text">turned into a tutor.</span>
        </h1>
        <ul className="auth__features">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <f.icon size={20} />
              <div>
                <strong>{f.title}</strong>
                <span>{f.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="auth__panel">
        <div className="auth__card">
          <div className="auth__mobile-logo">
            <Logo size={32} />
          </div>
          <h2 className="auth__title">{isLogin ? 'Welcome back' : 'Create your account'}</h2>
          <p className="auth__sub">
            {isLogin ? 'Sign in to continue studying.' : 'Free, and it takes about 20 seconds.'}
          </p>

          {sessionExpired && isLogin && !error && (
            <p className="form-info" role="status">
              Your session expired. Please sign in again.
            </p>
          )}

          <form className="form" onSubmit={submit} noValidate>
            <div className="field">
              <label className="field__label" htmlFor="auth-username">
                {isLogin ? 'Username or email' : 'Username'}
              </label>
              <input
                id="auth-username"
                aria-describedby={isLogin ? undefined : 'auth-username-hint'}
                className="input"
                autoFocus
                autoComplete="username"
                value={form.username}
                onChange={set('username')}
                required
                minLength={isLogin ? 1 : 3}
                maxLength={isLogin ? 254 : 32}
              />
              {!isLogin && (
                <span id="auth-username-hint" className="field__hint">
                  3–32 letters, numbers, dots, dashes or underscores
                </span>
              )}
            </div>

            {!isLogin && (
              <label className="field">
                <span className="field__label">Email</span>
                <input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} required />
              </label>
            )}

            <div className="field">
              <label className="field__label" htmlFor="auth-password">
                Password
              </label>
              <div className="input-wrap">
                <input
                  id="auth-password"
                  aria-describedby={isLogin ? undefined : 'auth-password-hint'}
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  value={form.password}
                  onChange={set('password')}
                  required
                  minLength={isLogin ? 1 : 8}
                />
                <button
                  type="button"
                  className="input-wrap__btn"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {!isLogin && (
                <span id="auth-password-hint" className="field__hint">
                  At least 8 characters, with letters and numbers or symbols
                </span>
              )}
            </div>

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
              {busy ? (isLogin ? 'Signing in…' : 'Creating account…') : isLogin ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="auth__switch">
            {isLogin ? 'New to StudySphere?' : 'Already have an account?'}{' '}
            <Link to={switchHref}>{isLogin ? 'Create an account' : 'Sign in'}</Link>
          </p>
        </div>
      </section>
    </div>
  );
}
