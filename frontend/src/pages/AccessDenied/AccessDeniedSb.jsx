// SyraOne AccessDenied (DESIGN.md Stage 5c). Bare centred glass card on
// the mesh with a role-aware home link.
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import useAuth from '../../hooks/useAuth';
import useLanguage from '../../hooks/useLanguage';
import AppShell from '../../design/shell/AppShell';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import { landCards } from '../../design/motion';
import './AccessDeniedSb.css';

export default function AccessDeniedSb() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const homePath = user?.role === 'ADMIN' ? '/admin/dashboard' : '/';

  return (
    <AppShell bare>
      <motion.div initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-denied">
          <span className="sb-denied__badge" aria-hidden="true">⊘</span>
          <h1 className="sb-denied__title">
            {t?.('access_denied_title') || 'Access denied'}
          </h1>
          <p className="sb-denied__body">
            {t?.('access_denied_body') ||
              'You do not have permission to open this page.'}
          </p>
          <div className="sb-denied__actions">
            <Button as={Link} to={homePath}>
              {t?.('access_denied_go_dashboard') || 'Go to dashboard'}
            </Button>
            <Button as={Link} to="/profile" variant="ghost">
              {t?.('access_denied_view_profile') || 'View profile'}
            </Button>
          </div>
        </Card>
      </motion.div>
    </AppShell>
  );
}
