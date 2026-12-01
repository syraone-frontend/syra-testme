// AdminCandidatesSb — shell-wrapper. The candidate drill-down is large;
// proper rewrite is a Stage-4c follow-up.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminCandidates';

export default function AdminCandidatesSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
