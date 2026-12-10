import { useTranslation } from 'react-i18next';
import EntityPage from '../../components/EntityPage.jsx';
import { RESOURCES, humanize } from '../../config/resources.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherAssignmentsPage from '../school/TeacherAssignmentsPage.jsx';
import StudentAssignmentsView from '../../components/student/StudentAssignmentsView.jsx';

export default function AssignmentsModulePage() {
  const { profile, can, canAny, hasRole } = useAuth();
  const { t } = useTranslation();

  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherAssignmentsPage />;
  }

  if (hasRole('student') && !canAny(['learning.create', 'learning.edit', 'learning.manage'])) {
    return <StudentAssignmentsView />;
  }

  const def = RESOURCES.assignments;
  return (
    <EntityPage
      config={{ ...def, key: 'assignments' }}
      title={t('modules.assignments', { defaultValue: humanize('assignments') })}
    />
  );
}
