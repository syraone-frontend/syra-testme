// AdminSurveysSb — shell-wrapper. The survey editor body stays on
// legacy until a Stage-4c follow-up rewrites it with Modal + Table.
import LegacyShell from '../../../design/shell/LegacyShell';
import Legacy from './AdminSurveys';

export default function AdminSurveysSb() {
  return <LegacyShell variant="admin"><Legacy /></LegacyShell>;
}
