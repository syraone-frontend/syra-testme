// SyraOne Profile (DESIGN.md Stage 5b). A single wide Card with the
// avatar + identity read-out and an edit form, a sibling Card for the
// password change form. Reuses the existing updateProfile + changePassword
// endpoints and the useUnsavedChanges guard.
import { useEffect, useMemo, useState } from 'react';
import useAuth from '../../hooks/useAuth';
import useUnsavedChanges from '../../hooks/useUnsavedChanges';
import useLanguage from '../../hooks/useLanguage';
import { changePassword, updateProfile } from '../../services/auth.service';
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
import './ProfileSb.css';

function initials(user) {
  const src = user?.name || user?.user_id || '?';
  return src.slice(0, 2).toUpperCase();
}

export default function ProfileSb() {
  const { user, setUser, logout } = useAuth();
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [profileForm, setProfileForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState({ ok: '', bad: '' });

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState({ ok: '', bad: '' });

  useEffect(() => {
    setProfileForm({ name: user?.name || '', email: user?.email || '' });
  }, [user?.name, user?.email]);

  const normalized = useMemo(
    () => ({
      name: profileForm.name.trim(),
      email: profileForm.email.trim().toLowerCase(),
    }),
    [profileForm.name, profileForm.email],
  );

  const dirty =
    editing &&
    (normalized.name !== (user?.name || '').trim() ||
      normalized.email !== String(user?.email || '').trim().toLowerCase());

  useUnsavedChanges(dirty && !profileSaving);

  const toggleEdit = () => {
    if (profileSaving) return;
    setProfileForm({ name: user?.name || '', email: user?.email || '' });
    setProfileMsg({ ok: '', bad: '' });
    setEditing((e) => !e);
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    setProfileMsg({ ok: '', bad: '' });
    if (!normalized.name) {
      setProfileMsg({ ok: '', bad: t?.('profile_name_required') || 'Name is required.' });
      return;
    }
    if (!normalized.email) {
      setProfileMsg({ ok: '', bad: t?.('profile_email_required') || 'Email is required.' });
      return;
    }
    if (!dirty) {
      setProfileMsg({ ok: t?.('profile_no_changes') || 'No changes to save.', bad: '' });
      setEditing(false);
      return;
    }
    setProfileSaving(true);
    try {
      const { data } = await updateProfile(normalized);
      setUser?.((prev) => ({ ...prev, name: data.name, email: data.email }));
      setProfileMsg({ ok: t?.('profile_updated') || 'Profile updated.', bad: '' });
      setEditing(false);
    } catch (err) {
      setProfileMsg({
        ok: '',
        bad: err?.response?.data?.detail || t?.('profile_update_failed') || 'Could not update profile.',
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const changePw = async (e) => {
    e.preventDefault();
    setPwMsg({ ok: '', bad: '' });
    if (!currentPw.trim()) {
      setPwMsg({ ok: '', bad: t?.('profile_current_pw_required') || 'Current password required.' });
      return;
    }
    if (newPw !== confirmPw) {
      setPwMsg({ ok: '', bad: t?.('validation_passwords_mismatch') || 'Passwords do not match.' });
      return;
    }
    if (newPw.length < 8) {
      setPwMsg({ ok: '', bad: t?.('validation_password_min_length') || 'Password must be 8+ characters.' });
      return;
    }
    setPwSaving(true);
    try {
      await changePassword(currentPw, newPw);
      setPwMsg({ ok: t?.('profile_password_changed') || 'Password changed.', bad: '' });
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
    } catch (err) {
      setPwMsg({
        ok: '',
        bad:
          err?.response?.data?.detail ||
          t?.('profile_password_change_failed') ||
          'Could not change password.',
      });
    } finally {
      setPwSaving(false);
    }
  };

  if (!user) {
    return (
      <AppShell>
        <Dock items={LEARNER_DOCK_ITEMS} />
        <TopBar tabs={LEARNER_TOPBAR_TABS} />
        <Card className="sb-profile__fallback">
          <p>{t?.('profile_load_error') || 'Could not load your profile.'}</p>
        </Card>
      </AppShell>
    );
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
        eyebrow={t?.('profile_title') || 'Profile'}
        title={user.name || user.user_id || 'Your profile'}
        stats={[{ label: 'Role', value: user.role || '—' }]}
      />

      <section className="sb-profile__grid">
        <Card className="sb-profile__identity">
          <div className="sb-profile__identity-head">
            <div className="sb-profile__avatar" aria-hidden="true">{initials(user)}</div>
            <div>
              <h3 className="sb-profile__name">{user.name || user.user_id || '—'}</h3>
              <p className="sb-profile__email">{user.email || '—'}</p>
            </div>
            {!editing ? (
              <Button variant="ghost" size="sm" onClick={toggleEdit}>
                {t?.('profile_edit') || 'Edit'}
              </Button>
            ) : null}
          </div>

          {!editing ? (
            <dl className="sb-profile__facts">
              <div>
                <dt>{t?.('profile_user_id') || 'User ID'}</dt>
                <dd>{user.user_id || '—'}</dd>
              </div>
              <div>
                <dt>{t?.('profile_role') || 'Role'}</dt>
                <dd>{user.role || '—'}</dd>
              </div>
            </dl>
          ) : (
            <form onSubmit={saveProfile} noValidate className="sb-profile__form">
              <PillInput
                label={t?.('name') || 'Name'}
                value={profileForm.name}
                onChange={(e) => setProfileForm((f) => ({ ...f, name: e.target.value }))}
                required
                disabled={profileSaving}
              />
              <PillInput
                label={t?.('email') || 'Email'}
                type="email"
                value={profileForm.email}
                onChange={(e) => setProfileForm((f) => ({ ...f, email: e.target.value }))}
                required
                disabled={profileSaving}
                autoComplete="email"
              />
              <div className="sb-profile__actions">
                <Button type="submit" disabled={profileSaving}>
                  {profileSaving ? t?.('saving') || 'Saving…' : t?.('profile_save_changes') || 'Save changes'}
                </Button>
                <Button
                  variant="ghost"
                  disabled={profileSaving}
                  onClick={toggleEdit}
                >
                  {t?.('cancel') || 'Cancel'}
                </Button>
              </div>
            </form>
          )}

          {profileMsg.ok ? <p className="sb-profile__ok">{profileMsg.ok}</p> : null}
          {profileMsg.bad ? <p className="sb-profile__bad" role="alert">{profileMsg.bad}</p> : null}
        </Card>

        <Card className="sb-profile__password">
          <Card.Head title={t?.('profile_change_password') || 'Change password'} />
          <form onSubmit={changePw} noValidate className="sb-profile__form">
            <PillInput
              label={t?.('profile_current_password') || 'Current password'}
              type="password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              required
              disabled={pwSaving}
              autoComplete="current-password"
            />
            <PillInput
              label={t?.('profile_new_password') || 'New password'}
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              required
              disabled={pwSaving}
              autoComplete="new-password"
            />
            <PillInput
              label={t?.('profile_confirm_new_password') || 'Confirm new password'}
              type="password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              required
              disabled={pwSaving}
              autoComplete="new-password"
            />
            <div className="sb-profile__actions">
              <Button type="submit" disabled={pwSaving}>
                {pwSaving ? t?.('saving') || 'Saving…' : t?.('profile_update_password') || 'Update password'}
              </Button>
            </div>
          </form>
          {pwMsg.ok ? <p className="sb-profile__ok">{pwMsg.ok}</p> : null}
          {pwMsg.bad ? <p className="sb-profile__bad" role="alert">{pwMsg.bad}</p> : null}
        </Card>
      </section>
    </AppShell>
  );
}
