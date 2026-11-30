// SyraOne ForgotPassword (DESIGN.md Stage 2). Bare centred glass card.
// Reuses forgotPassword + useCooldown + rate-limit utils so behaviour is
// identical to legacy.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { forgotPassword } from '../../services/auth.service';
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

export default function ForgotPasswordSb() {
  const { t } = useLanguage();
  const [email, setEmail] = useState('');
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { secondsLeft, start: startCooldown } = useCooldown();

  async function submit(event) {
    event.preventDefault();
    if (secondsLeft > 0) return;
    setLoading(true);
    setSuccess('');
    setError('');
    try {
      await forgotPassword(email);
      setSuccess(t?.('forgot_success') || 'If that email is registered, a reset link is on its way.');
    } catch (err) {
      const retryAfter = err?.retryAfterSeconds ?? readRetryAfterSeconds(err);
      if (retryAfter) startCooldown(retryAfter);
      else setError(err?.response?.data?.detail || t?.('forgot_error') || 'Could not send reset link.');
    } finally {
      setLoading(false);
    }
  }

  const submitLabel = secondsLeft > 0
    ? `Wait ${secondsLeft}s`
    : loading
      ? t?.('forgot_sending') || 'Sending…'
      : t?.('forgot_send_link') || 'Send reset link';

  return (
    <AppShell bare>
      <motion.div className="sb-auth" initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-auth__card">
          <div className="sb-auth__brand">
            <Brand productName={PRODUCT_NAME?.toLowerCase?.() || 'varexam'} />
          </div>
          <div className="sb-auth__head">
            <h1 className="sb-auth__title">{t?.('forgot_title') || 'Reset your password'}</h1>
            <p className="sb-auth__subtitle">
              {t?.('forgot_subtitle') || 'Enter your email and we will send you a link to reset it.'}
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
              label={t?.('email') || 'Email'}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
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
