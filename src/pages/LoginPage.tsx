import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import loginTheme from '../assets/images/login-page-theme.jpeg';
import './login.css';

// Coordinates of the logo in the supplied theme reference.
const logoCrop = { left: 691, top: 202, width: 328, height: 284, sourceWidth: 1456 };

export function LoginPage() {
  const { loginWithCredentials } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const redirectForRole = (role: 'ADMIN' | 'EMPLOYEE' | 'COMPANY') => {
    if (role === 'ADMIN') navigate('/admin');
    else if (role === 'EMPLOYEE') navigate('/employee');
    else navigate('/agent');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const user = await loginWithCredentials(email, password);
      redirectForRole(user.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-screen grid min-h-dvh place-items-center bg-[#032733] px-4 py-6 md:px-6">
      <div className="login-card grid w-full gap-4 rounded-lg bg-white p-3 shadow-[0_12px_36px_#00192166] md:grid-cols-[minmax(0,1fr)_minmax(0,1.035fr)]">
        <section className="login-brand flex min-w-0 flex-col items-center justify-center rounded-sm border border-[#e1e8e9] bg-[#e8f0f2] px-3 py-5 text-center md:col-start-2 md:row-start-1" aria-labelledby="login-title">
          <div
            className="login-logo relative w-full max-w-36 overflow-hidden bg-white"
            style={{ aspectRatio: logoCrop.width / logoCrop.height }}
          >
            <img
              src={loginTheme}
              alt="Mother Overseas Systems Ltd."
              className="absolute h-auto max-w-none"
              style={{
                width: `${100 * logoCrop.sourceWidth / logoCrop.width}%`,
                left: `${-100 * logoCrop.left / logoCrop.width}%`,
                top: `${-100 * logoCrop.top / logoCrop.height}%`,
              }}
            />
          </div>
          <h1 id="login-title" className="login-title mt-3 font-display text-base font-bold text-[#23262d]">Welcome Back!</h1>
          <p className="login-subtitle mt-1.5 text-sm text-slate-600">Sign in to your account to continue.</p>
        </section>

        <section className="login-form-panel flex min-w-0 flex-col justify-center px-3 pb-4 md:col-start-1 md:row-start-1">
          <p className="login-notice rounded-sm bg-[#f4f6fa] px-4 py-3.5 text-center text-sm leading-5 text-[#272a33]">
            Access to this application is restricted to authorized personnel only.
          </p>

          <form onSubmit={handleSubmit} aria-label="Portal sign in" className="login-form mt-5 flex flex-col gap-5 px-1">
            {error && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {error}
              </p>
            )}

            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-[#23262d]">
                Email <span className="text-red-600" aria-hidden="true">*</span>
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={event => setEmail(event.target.value)}
                placeholder="name@agency.com"
                className="login-field mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-teal-700 focus:outline-2 focus:outline-offset-1 focus:outline-teal-700"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-[#23262d]">
                Password <span className="text-red-600" aria-hidden="true">*</span>
              </label>
              <div className="login-field relative mt-1.5">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-13 pl-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-teal-700 focus:outline-2 focus:outline-offset-1 focus:outline-teal-700"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(value => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="login-password-toggle absolute inset-y-px right-px grid w-10 place-items-center rounded-r-[5px] border-l border-slate-200 bg-[#eff0fa] text-slate-800 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-teal-700 max-md:inset-y-0 max-md:min-h-0 max-md:w-11"
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>

              <details className="login-help mt-2 text-right text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-sm font-semibold text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 md:min-h-0">
                  Forgot password?
                </summary>
                <p className="mt-2 text-xs leading-5 text-slate-600">Contact your portal administrator to reset your password.</p>
              </details>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="login-submit flex w-full items-center justify-center gap-2 rounded-md bg-[#191919] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#303030] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-55"
            >
              <LogIn size={16} aria-hidden="true" />
              {submitting ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
