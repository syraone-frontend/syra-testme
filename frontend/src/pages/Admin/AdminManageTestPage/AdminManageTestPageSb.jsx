// AdminManageTestPageSb — shell-wrapper. The test-manager body is
// 4500+ lines and stays on legacy until a dedicated rewrite stage.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminManageTestPage';

export default function AdminManageTestPageSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
