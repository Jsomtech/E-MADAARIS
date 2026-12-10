import { useTranslation } from 'react-i18next';
import EntityPage from '../../components/EntityPage.jsx';
import { RESOURCES, humanize } from '../../config/resources.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherAssignmentsPage from '../school/TeacherAssignmentsPage.jsx';

export default function AssignmentsModulePage() {
  const { profile, can } = useAuth();
  const { t } = useTranslation();

  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherAssignmentsPage />;
  }

  const def = RESOURCES.assignments;
  return (
    <EntityPage
      config={{ ...def, key: 'assignments' }}
      title={t('modules.assignments', { defaultValue: humanize('assignments') })}
    />
  );
}
