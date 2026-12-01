// AdminTestingSessionsSb — shell-wrapper (complex assignment workflow,
// rewrite is a Stage-4c follow-up).
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminTestingSessions';

export default function AdminTestingSessionsSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
