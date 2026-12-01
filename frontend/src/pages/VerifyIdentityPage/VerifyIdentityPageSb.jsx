// VerifyIdentityPageSb — shell-wrapper. ID capture + face match is
// high-risk; body stays on legacy until a dedicated Stage 5d pass.
import LegacyShell from '../../design/shell/LegacyShell';
import Legacy from './VerifyIdentityPage';

export default function VerifyIdentityPageSb() {
  return <LegacyShell variant="learner"><Legacy /></LegacyShell>;
}
