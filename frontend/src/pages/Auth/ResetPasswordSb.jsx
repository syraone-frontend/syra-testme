// SyraOne ResetPassword (DESIGN.md Stage 2). Token + new password form.
// Bare centred card on the mesh. Reuses resetPassword + useCooldown.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { resetPassword } from '../../services/auth.service';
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

export default function ResetPasswordSb() {
  const { t } = useLanguage();
  const [params] = useSearchParams();
  const tokenParam = params.get('token') || '';
  const [token, setToken] = useState(tokenParam);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { secondsLeft, start: startCooldown } = useCooldown();

  async function submit(event) {
    event.preventDefault();
    if (secondsLeft > 0) return;
    if (!token.trim()) {
      setError(t?.('reset_pwd_token_required') || 'Reset token is required.');
      setSuccess('');
      return;
    }
    if (password.length < 8) {
      setError(t?.('validation_password_min_length') || 'Password must be 8+ characters.');
      setSuccess('');
      return;
    }
    if (password !== confirmPassword) {
      setError(t?.('validation_passwords_mismatch') || 'Passwords do not match.');
      setSuccess('');
      return;
    }
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      await resetPassword(token, password);
      setSuccess(t?.('reset_pwd_success') || 'Password reset. You can sign in now.');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      const retryAfter = err?.retryAfterSeconds ?? readRetryAfterSeconds(err);
      if (retryAfter) startCooldown(retryAfter);
      else setError(err?.response?.data?.detail || t?.('reset_pwd_failed') || 'Reset failed.');
    } finally {
      setLoading(false);
    }
  }

  const submitLabel = secondsLeft > 0
    ? `Wait ${secondsLeft}s`
    : loading
      ? t?.('reset_pwd_resetting') || 'Resetting…'
      : t?.('reset_pwd_button') || 'Reset password';

  return (
    <AppShell bare>
      <motion.div className="sb-auth" initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-auth__card">
          <div className="sb-auth__brand">
            <Brand productName={PRODUCT_NAME?.toLowerCase?.() || 'varexam'} />
          </div>
          <div className="sb-auth__head">
            <h1 className="sb-auth__title">{t?.('reset_pwd_title') || 'Reset password'}</h1>
            <p className="sb-auth__subtitle">
              {t?.('reset_pwd_subtitle') || 'Paste the token from the email and pick a new password.'}
            </p>
          </div>

          <form onSubmit={submit} noValidate className="sb-auth__form">
            {success ? <p className="sb-auth__info" role="status">{success}</p> : null}
            {(secondsLeft > 0 || error) ? (
              <p className="sb-auth__error" role="alert">
                {secondsLeft > 0
                  ? (t?.('auth_rate_limited', { seconds: secondsLeft }) || `Too many attempts. Try again in ${secondsLeft}s.`)
                  : error}
              </p>
            ) : null}

            <PillInput
              label={t?.('reset_pwd_token_placeholder') || 'Reset token'}
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="paste token here"
              disabled={loading}
            />
            <PillInput
              label={t?.('change_pwd_new') || 'New password'}
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              disabled={loading}
            />
            <PillInput
              label={t?.('change_pwd_confirm_new') || 'Confirm new password'}
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              disabled={loading}
            />

            <Button type="submit" className="sb-auth__submit" disabled={loading || secondsLeft > 0}>
              {submitLabel}
            </Button>

            <p className="sb-auth__links">
              {t?.('forgot_back_to') || 'Back to'}{' '}
              <Link className="sb-auth__link" to="/login">
                {t?.('login') || 'Sign in'}
              </Link>
            </p>
          </form>
        </Card>
      </motion.div>
    </AppShell>
  );
}
