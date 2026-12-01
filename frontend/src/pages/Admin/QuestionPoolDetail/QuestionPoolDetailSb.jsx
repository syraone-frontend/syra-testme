// QuestionPoolDetailSb — shell-wrapper (per-pool question editor;
// rewrite is a Stage-4c follow-up).
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './QuestionPoolDetail';

export default function QuestionPoolDetailSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
