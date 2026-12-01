// SyraOne SignUp (DESIGN.md Stage 2). Wider centred glass card (name +
// email + user id + password + confirm). Reuses signup + signupStatus
// + useCooldown so API surface and cooldown behaviour are identical to
// legacy SignUp.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { signup, signupStatus } from '../../services/auth.service';
import useLanguage from '../../hooks/useLanguage';
import useCooldown from '../../hooks/useCooldown';
import { readRetryAfterSeconds } from '../../utils/rateLimit';
import { PRODUCT_NAME } from '../../config/brand';
import AppShell from '../../design/shell/AppShell';
import Brand from '../../design/shell/Brand';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import { landCards } from '../../design/motion';
import './authShared.css';

export default function SignUpSb() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [form, setForm] = useState({
    email: '',
    name: '',
    user_id: '',
    password: '',
    confirmPassword: '',
  });
  const [msg, setMsg] = useState('');
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const { secondsLeft, start: startCooldown } = useCooldown();

  const loadStatus = async () => {
    setStatusLoading(true);
    try {
      const { data } = await signupStatus();
      setAllowed(Boolean(data?.allowed));
      setStatusError('');
    } catch {
      setAllowed(false);
      setStatusError(t?.('signup_status_error') || 'Could not check sign-up availability.');
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const disabled = loading || !allowed || statusLoading || Boolean(statusError) || secondsLeft > 0;

  async function submit(event) {
    event.preventDefault();
    if (disabled) return;
    const payload = {
      email: form.email.trim().toLowerCase(),
      name: form.name.trim(),
      user_id: form.user_id.trim(),
      password: form.password,
    };
    if (!payload.name || !payload.email || !payload.user_id) {
      setMsg(t?.('validation_all_fields_required') || 'All fields are required.');
      setIsError(true);
      return;
    }
    if (form.password.length < 8) {
      setMsg(t?.('validation_password_min_length') || 'Password must be 8+ characters.');
      setIsError(true);
      return;
    }
    if (form.password !== form.confirmPassword) {
      setMsg(t?.('validation_passwords_mismatch') || 'Passwords do not match.');
      setIsError(true);
      return;
    }
    setLoading(true);
    setMsg('');
    setIsError(false);
    try {
      const { data } = await signup(payload);
      setMsg(data?.detail || t?.('signup_success') || 'Account created. Redirecting…');
      setForm({ email: '', name: '', user_id: '', password: '', confirmPassword: '' });
      setTimeout(() => navigate('/login'), 2500);
    } catch (err) {
      const retryAfter = err?.retryAfterSeconds ?? readRetryAfterSeconds(err);
      if (retryAfter) {
        startCooldown(retryAfter);
        return;
      }
      setMsg(err?.response?.data?.detail || t?.('signup_failed') || 'Sign-up failed.');
      setIsError(true);
    } finally {
      setLoading(false);
    }
  }

  const submitLabel = secondsLeft > 0
    ? `Wait ${secondsLeft}s`
    : loading
      ? t?.('signup_creating') || 'Creating…'
      : t?.('signup_button') || 'Create account';

  return (
    <AppShell bare>
      <motion.div className="sb-auth sb-auth--wide" initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-auth__card">
          <div className="sb-auth__brand">
            <Brand productName={PRODUCT_NAME?.toLowerCase?.() || 'varexam'} />
          </div>
          <div className="sb-auth__head">
            <h1 className="sb-auth__title">{t?.('signup_title') || 'Create your account'}</h1>
            <p className="sb-auth__subtitle">
              {t?.('signup_sub') || 'Join the exam platform in under a minute.'}
            </p>
            <div className="sb-auth__chips">
              <span className="sb-auth__chip">{t?.('signup_chip_fast') || 'Fast setup'}</span>
              <span className="sb-auth__chip">{t?.('signup_chip_secure') || 'Secure'}</span>
              <span className="sb-auth__chip">{t?.('signup_chip_exam') || 'Exam-ready'}</span>
            </div>
          </div>

          <form onSubmit={submit} noValidate className="sb-auth__form">
            {statusLoading ? (
              <p className="sb-auth__info" role="status">
                {t?.('signup_checking_availability') || 'Checking sign-up availability…'}
              </p>
            ) : null}
            {statusError ? <p className="sb-auth__error" role="alert">{statusError}</p> : null}
            {!statusLoading && !statusError && !allowed ? (
              <p className="sb-auth__error" role="alert">
                {t?.('signup_disabled') || 'Sign-up is currently disabled.'}
              </p>
            ) : null}
            {secondsLeft > 0 ? (
              <p className="sb-auth__error" role="alert">
                {t?.('auth_rate_limited', { seconds: secondsLeft }) ||
                  `Too many attempts. Try again in ${secondsLeft}s.`}
              </p>
            ) : null}
            {secondsLeft === 0 && msg ? (
              <p className={isError ? 'sb-auth__error' : 'sb-auth__info'} role="status">
                {msg}
              </p>
            ) : null}

            <PillInput
              label={t?.('signup_full_name') || 'Full name'}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              required
              disabled={disabled}
              autoComplete="name"
            />

            <div className="sb-auth__grid">
              <PillInput
                label={t?.('email') || 'Email'}
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                required
                disabled={disabled}
                autoComplete="email"
              />
              <PillInput
                label={t?.('signup_student_id') || 'Student ID'}
                value={form.user_id}
                onChange={(e) => setForm((f) => ({ ...f, user_id: e.target.value }))}
                required
                disabled={disabled}
                autoComplete="username"
              />
            </div>

            <PillInput
              label={t?.('password') || 'Password'}
              type="password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              required
              disabled={disabled}
              autoComplete="new-password"
              placeholder="8+ characters"
            />
            <PillInput
              label={t?.('signup_confirm_password') || 'Confirm password'}
              type="password"
              value={form.confirmPassword}
              onChange={(e) => setForm((f) => ({ ...f, confirmPassword: e.target.value }))}
              required
              disabled={disabled}
              autoComplete="new-password"
            />

            <div className="sb-auth__helper">
              <div className="sb-auth__helper-title">
                {t?.('signup_before_continue') || 'Before you continue'}
              </div>
              <div className="sb-auth__helper-text">
                {t?.('signup_helper_text') ||
                  'Use a real email — password resets and account recovery go there.'}
              </div>
            </div>

            <Button type="submit" className="sb-auth__submit" disabled={disabled}>
              {submitLabel}
            </Button>

            {(statusError || !allowed) ? (
              <Button
                variant="ghost"
                onClick={() => void loadStatus()}
                disabled={statusLoading || loading}
                className="sb-auth__submit"
              >
                {statusLoading
                  ? t?.('signup_checking') || 'Checking…'
                  : t?.('signup_retry_check') || 'Retry availability check'}
              </Button>
            ) : null}

            <p className="sb-auth__links">
              {t?.('signup_have_account') || 'Already have an account?'}{' '}
              <Link to="/login" className="sb-auth__link">
                {t?.('login') || 'Sign in'}
              </Link>
            </p>
          </form>
        </Card>
      </motion.div>
    </AppShell>
  );
}
