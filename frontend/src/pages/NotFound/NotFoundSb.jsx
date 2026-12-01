// SyraOne 404 (DESIGN.md Stage 5c). Bare mesh + outsize "404" above a
// glass card with a home CTA.
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import useLanguage from '../../hooks/useLanguage';
import AppShell from '../../design/shell/AppShell';
import Card from '../../design/components/Card';
import Button from '../../design/components/Button';
import { landCards } from '../../design/motion';
import './NotFoundSb.css';

export default function NotFoundSb() {
  const { t } = useLanguage();
  return (
    <AppShell bare>
      <motion.div
        className="sb-notfound"
        initial="hidden"
        animate="visible"
        variants={landCards}
      >
        <div className="sb-notfound__code" aria-hidden="true">404</div>
        <Card className="sb-notfound__card">
          <p className="sb-notfound__copy">
            {t?.('not_found_message') ||
              "We couldn't find that page."}
          </p>
          <Button as={Link} to="/">
            {t?.('not_found_go_home') || 'Go home'}
          </Button>
        </Card>
      </motion.div>
    </AppShell>
  );
}
