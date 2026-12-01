// AdminAttemptVideosSb — shell-wrapper. The video review surface has
// heavy custom player + evidence integration; rewrite is Stage-4c.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminAttemptVideos';

export default function AdminAttemptVideosSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
