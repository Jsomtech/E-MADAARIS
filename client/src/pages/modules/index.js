/**
 * Flow pages that need more than generic CRUD. Anything not listed here falls back
 * to the config-driven EntityPage in ../ModulePage.jsx.
 */
import AttendancePage from './AttendancePage.jsx';
import MarksPage from './MarksPage.jsx';
import ResultsPage from './ResultsPage.jsx';
import ReportCardPage from './ReportCardPage.jsx';
import ExaminationsPage from './ExaminationsPage.jsx';
import FeeManagementPage from './FeeManagementPage.jsx';
import ClearancesPage from './ClearancesPage.jsx';
import LibraryLoansPage from './LibraryLoansPage.jsx';
import ClassManagementPage from './ClassManagementPage.jsx';
import LessonsPage from './LessonsPage.jsx';
import ElectionsPage from './ElectionsPage.jsx';
import TimetableModulePage from './TimetableModulePage.jsx';
import StudentRecordsPage from './StudentRecordsPage.jsx';
import ParentsGuardiansPage from './ParentsGuardiansPage.jsx';
import StaffProfilesPage from './StaffProfilesPage.jsx';
import AcademicYearsPage from './AcademicYearsPage.jsx';
import TeacherAssignmentsPage from './TeacherAssignmentsPage.jsx';
import SubjectsManagementPage from './SubjectsManagementPage.jsx';
import AssignmentsModulePage from './AssignmentsModulePage.jsx';
import AnnouncementsDashboardPage from '../school/AnnouncementsDashboardPage.jsx';

export const SPECIAL_MODULES = {
  students: StudentRecordsPage,
  guardians: ParentsGuardiansPage,
  'staff-profiles': StaffProfilesPage,
  'academic-years': AcademicYearsPage,
  'teacher-assignments': TeacherAssignmentsPage,
  classes: ClassManagementPage,
  subjects: SubjectsManagementPage,
  attendance: AttendancePage,
  marks: MarksPage,
  results: ResultsPage,
  'report-card': ReportCardPage,
  examinations: ExaminationsPage,
  'fee-management': FeeManagementPage,
  'fee-collection': FeeManagementPage,
  'finance-payments': FeeManagementPage,
  'finance-summary': FeeManagementPage,
  'fee-categories': FeeManagementPage,
  'fee-structures': FeeManagementPage,
  expenses: FeeManagementPage,
  clearances: ClearancesPage,
  'library-loans': LibraryLoansPage,
  'learning-materials': LessonsPage,
  assignments: AssignmentsModulePage,
  announcements: AnnouncementsDashboardPage,
  elections: ElectionsPage,
  'timetable-entries': TimetableModulePage,
};
