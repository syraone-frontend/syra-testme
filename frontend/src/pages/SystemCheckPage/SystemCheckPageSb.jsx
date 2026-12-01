// SystemCheckPageSb — shell-wrapper. The proctoring preflight (webcam
// + mic + screen capture + network tests) is high-risk; the body stays
// on legacy until a dedicated Stage 5d pass.
import LegacyShell from '../../design/shell/LegacyShell';
import Legacy from './SystemCheckPage';

export default function SystemCheckPageSb() {
  return <LegacyShell variant="learner"><Legacy /></LegacyShell>;
}
