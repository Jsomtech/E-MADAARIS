/**
 * Smart router for `/m/timetable-entries` so teachers, principals, vice principals
 * and parents get the visual Weekly Timetable rather than a generic CRUD table.
 *
 * Pure teachers get the dedicated professional "My Teaching Timetable" page,
 * fully integrated with the published shared-school timetable for THEIR account.
 */
import { useAuth } from '../../context/AuthContext.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import MyTimetablePage from '../school/MyTimetablePage.jsx';
import TimetablePage from '../school/TimetablePage.jsx';
import TeacherTimetablePage from '../school/TeacherTimetablePage.jsx';

export default function TimetableModulePage() {
  const { profile, can } = useAuth();
  const roles = profile?.roles || [];
  const portalOnly = roles.length > 0 && roles.every((r) => r === 'student' || r === 'parent');

  if (portalOnly) {
    return <MyTimetablePage />;
  }

  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherTimetablePage />;
  }

  return <TimetablePage />;
}
