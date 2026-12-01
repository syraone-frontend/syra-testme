// AttemptResultSb — shell-wrapper. The attempt result view has deep
// per-question breakdown + certificate preview; rewrite is a follow-up.
import LegacyShell from '../../design/shell/LegacyShell';
import Legacy from './AttemptResult';

export default function AttemptResultSb() {
  return <LegacyShell variant="learner"><Legacy /></LegacyShell>;
}
