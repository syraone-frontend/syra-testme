// AdminNewTestWizardSb — shell-wrapper. The multi-step wizard is 2900+
// lines and stays on legacy until a dedicated rewrite stage.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminNewTestWizard';

export default function AdminNewTestWizardSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
