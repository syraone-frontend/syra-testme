// SyraOne-branded Login (DESIGN.md Stage 1).
//
// A bare centred card on the mesh. Keeps all the shared auth logic (useAuth +
// loginApi + post-login redirect + cooldown) — only the markup and styling
// change. Admin-setup and forgot-password flows stay on the legacy Login
// screen for now; they get their own design-system passes in later stages.
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { jwtDecode } from 'jwt-decode';
import { login as loginApi } from '../../services/auth.service';
import useAuth from '../../hooks/useAuth';
import useLanguage from '../../hooks/useLanguage';
import useCooldown from '../../hooks/useCooldown';
import { readRetryAfterSeconds } from '../../utils/rateLimit';
import { resolvePostLoginPath } from '../../utils/postLoginRedirect';
import { PRODUCT_NAME } from '../../config/brand';
import AppShell from '../../design/shell/AppShell';
import Brand from '../../design/shell/Brand';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import { landCards } from '../../design/motion';
import './LoginSb.css';

function pickErrorMessage(err, fallback) {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length) return detail.map((d) => d?.msg || fallback).join(' ');
  if (typeof err?.userMessage === 'string' && err.userMessage.trim()) return err.userMessage;
  if (typeof err?.message === 'string' && err.message !== 'Network Error') return err.message;
  return fallback;
}

export default function LoginSb() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { secondsLeft, start: startCooldown } = useCooldown();
  const { login } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const returnTo =
    typeof location.state?.from === 'string' && location.state.from.startsWith('/')
      ? location.state.from
      : '';

  const disabled = loading || secondsLeft > 0 || !email || !password;

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await loginApi(email.trim(), password);
      login(data);
      const role = data?.access_token ? jwtDecode(data.access_token)?.role : null;
      navigate(resolvePostLoginPath(role, returnTo), { replace: true });
    } catch (err) {
      const status = err?.response?.status;
      if (status === 429) {
        const seconds = readRetryAfterSeconds(err?.response?.headers) ?? 60;
        startCooldown(seconds);
        setError(t?.('auth.rate_limited', { seconds }) || `Too many attempts. Try again in ${seconds}s.`);
      } else if (status === 401) {
        setError(t?.('auth.invalid_credentials') || 'Wrong email or password.');
      } else {
        setError(pickErrorMessage(err, t?.('auth.generic_error') || 'Login failed. Try again.'));
      }
    } finally {
      setLoading(false);
    }
  }

  const submitLabel = secondsLeft > 0
    ? `Wait ${secondsLeft}s`
    : loading
    ? (t?.('auth.signing_in') || 'Signing in…')
    : (t?.('auth.sign_in') || 'Sign in');

  return (
    <AppShell bare>
      <motion.div
        className="sb-login"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <Card className="sb-login__card">
          <div className="sb-login__brand">
            <Brand productName={PRODUCT_NAME?.toLowerCase?.() || 'varexam'} />
          </div>

          <div className="sb-login__head">
            <h1 className="sb-login__title">Welcome back</h1>
            <p className="sb-login__subtitle">
              Sign in to continue to {PRODUCT_NAME || 'varexam'}.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="sb-login__form" noValidate>
            <PillInput
              label={t?.('auth.email') || 'Email'}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />

            <div className="sb-login__password">
              <PillInput
                label={t?.('auth.password') || 'Password'}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              <button
                type="button"
                className="sb-login__toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            {error ? (
              <p className="sb-login__error" role="alert">
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={disabled} className="sb-login__submit">
              {submitLabel}
            </Button>

            <div className="sb-login__links">
              <Link to="/forgot-password" className="sb-login__link">
                {t?.('auth.forgot_password') || 'Forgot password?'}
              </Link>
            </div>
          </form>
        </Card>
      </motion.div>
    </AppShell>
  );
}
