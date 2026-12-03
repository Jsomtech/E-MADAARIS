/**
 * Smart router for `/m/timetable-entries` so teachers, principals, vice principals
 * and parents get the visual Weekly Timetable rather than a generic CRUD table.
 */
import { useAuth } from '../../context/AuthContext.jsx';
import MyTimetablePage from '../school/MyTimetablePage.jsx';
import TimetablePage from '../school/TimetablePage.jsx';

export default function TimetableModulePage() {
  const { profile, can } = useAuth();
  const roles = profile?.roles || [];
  const portalOnly = roles.length > 0 && roles.every((r) => r === 'student' || r === 'parent');

  if (portalOnly) {
    return <MyTimetablePage />;
  }

  const isPureTeacher = profile?.primaryRole === 'teacher'
    && !can('school.edit') && !can('timetable.manage');

  if (isPureTeacher) {
    return <TimetablePage initialPerspective="teacher" initialTeacherId={profile?.userId || ''} />;
  }

  return <TimetablePage />;
}
