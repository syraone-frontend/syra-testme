// SyraOne ChangePassword (DESIGN.md Stage 2). The authed in-app flow;
// renders inside the design shell so it keeps the Dock + TopBar when
// the user lands here from Profile. Uses a simple centred Card.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { changePassword } from '../../services/auth.service';
import useLanguage from '../../hooks/useLanguage';
import useAuth from '../../hooks/useAuth';
import AppShell from '../../design/shell/AppShell';
import Dock from '../../design/shell/Dock';
import TopBar from '../../design/shell/TopBar';
import PageHead from '../../design/shell/PageHead';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import PillInput from '../../design/components/PillInput';
import IconButton from '../../design/components/IconButton';
import {
  LEARNER_DOCK_ITEMS,
  LEARNER_TOPBAR_TABS,
} from '../../design/shell/learnerNav';
import { landCards } from '../../design/motion';
import './authShared.css';

export default function ChangePasswordSb() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmNext, setConfirmNext] = useState('');
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (next.length < 8) {
      setError(t?.('validation_password_min_length') || 'Password must be 8+ characters.');
      setSuccess('');
      return;
    }
    if (next !== confirmNext) {
      setError(t?.('validation_passwords_mismatch') || 'Passwords do not match.');
      setSuccess('');
      return;
    }
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      await changePassword(current, next);
      setSuccess(t?.('change_pwd_success') || 'Password updated.');
      setCurrent('');
      setNext('');
      setConfirmNext('');
    } catch (err) {
      setError(err?.response?.data?.detail || t?.('change_pwd_failed') || 'Could not update password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell>
      <Dock items={LEARNER_DOCK_ITEMS} />
      <TopBar
        tabs={LEARNER_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        back
        backTo="/profile"
        eyebrow={t?.('change_pwd_title') || 'Change password'}
        title={t?.('change_pwd_title') || 'Change password'}
      />

      <motion.div
        className="sb-auth"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <Card className="sb-auth__card">
          <form onSubmit={submit} noValidate className="sb-auth__form">
            {success ? <p className="sb-auth__info" role="status">{success}</p> : null}
            {error ? <p className="sb-auth__error" role="alert">{error}</p> : null}

            <PillInput
              label={t?.('change_pwd_current') || 'Current password'}
              type="password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              disabled={loading}
            />
            <PillInput
              label={t?.('change_pwd_new') || 'New password'}
              type="password"
              required
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              disabled={loading}
            />
            <PillInput
              label={t?.('change_pwd_confirm_new') || 'Confirm new password'}
              type="password"
              required
              value={confirmNext}
              onChange={(e) => setConfirmNext(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              disabled={loading}
            />

            <Button type="submit" className="sb-auth__submit" disabled={loading}>
              {loading
                ? t?.('change_pwd_updating') || 'Updating…'
                : t?.('change_pwd_button') || 'Update password'}
            </Button>

            <p className="sb-auth__links">
              {t?.('change_pwd_back_to') || 'Back to'}{' '}
              <Link className="sb-auth__link" to="/profile">
                {t?.('profile') || 'Profile'}
              </Link>
            </p>
          </form>
        </Card>
      </motion.div>
    </AppShell>
  );
}
