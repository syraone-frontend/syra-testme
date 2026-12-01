// AdminAttemptAnalysisSb — shell-wrapper. The timeline + chart body
// stays on legacy until Stage 6 restyles its recharts surfaces.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminAttemptAnalysis';

export default function AdminAttemptAnalysisSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
