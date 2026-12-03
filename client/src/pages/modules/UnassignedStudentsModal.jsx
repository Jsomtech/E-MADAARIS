/**
 * Unassigned students overview modal: lists every active student without a class
 * and lets staff search and assign selected students to any existing class.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { CheckCircle2, Loader2, Search, UserPlus, Users, X } from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { initialsOf, shortDate, studentNameOf } from './classUtils.js';

export default function UnassignedStudentsModal({ open, onClose, classes = [], mayAssign = false, onAssigned }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState([]);
  const [targetClassId, setTargetClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [assigning, setAssigning] = useState(false);

  const pool = useApi('/school/classes/unassigned', undefined, open);
  const students = useMemo(() => pool.data || [], [pool.data]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected([]);
    setTargetClassId((prev) => prev || classes[0]?.id || '');
    setSectionId('');
  }, [open, classes]);

  const targetClass = useMemo(
    () => classes.find((c) => c.id === targetClassId) || null,
    [classes, targetClassId],
  );
  const sections = targetClass?.sections || [];

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return students;
    return students.filter((s) => `${s.full_name || ''} ${s.admission_number || ''} ${s.academic_years?.name || ''}`.toLowerCase().includes(term));
  }, [students, query]);

  const allSelected = visible.length > 0 && visible.every((s) => selected.includes(s.id));
  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const assignSelected = async () => {
    if (!targetClassId || !selected.length) return;
    setAssigning(true);
    try {
      const { data } = await apiPost(`/school/classes/${targetClassId}/students`, {
        student_ids: selected,
        section_id: sectionId || null,
      });
      toast.success(t('sections.studentsAssigned', {
        defaultValue: '{{count}} student(s) assigned to {{name}}.',
        count: data.assigned,
        name: targetClass?.name || '',
      }));
      setSelected([]);
      pool.reload();
      onAssigned?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setAssigning(false);
    }
  };

  return (
    <Modal
      open={open}
      size="lg"
      icon={Users}
      title={t('sections.unassignedStudentsTitle', { defaultValue: 'Unassigned Students' })}
      subtitle={t('sections.unassignedStudentsSubtitle', {
        defaultValue: 'Active students who are not currently assigned to any class.',
      })}
      onClose={assigning ? undefined : onClose}
      footer={(
        <div className="d-flex align-items-center justify-content-between w-100 flex-wrap gap-2">
          <span className="small text-muted">
            {t('sections.selectedCountLabel', { defaultValue: '{{count}} students selected', count: selected.length })}
          </span>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={assigning}>
              {t('common.close')}
            </button>
            {mayAssign && classes.length > 0 && students.length > 0 && (
              <button
                type="button"
                className="btn btn-cls-assign"
                disabled={!selected.length || !targetClassId || assigning}
                onClick={assignSelected}
              >
                {assigning ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />}
                {t('sections.assignSelected', { defaultValue: 'Assign Selected' })}
              </button>
            )}
          </div>
        </div>
      )}
    >
      {pool.loading && !pool.data && <div className="py-4"><Spinner label={t('common.loading')} /></div>}
      {pool.error && <ErrorState error={pool.error} onRetry={pool.reload} />}

      {!pool.loading && !pool.error && students.length === 0 && (
        <div className="cls-assign-empty py-4">
          <CheckCircle2 size={32} className="text-success" />
          <div>{t('sections.allAssignedMessage', { defaultValue: 'All students are already assigned to a class.' })}</div>
        </div>
      )}

      {!pool.error && students.length > 0 && (
        <div className="d-flex flex-column gap-3">
          <div className="row g-2 align-items-center">
            <div className="col-12 col-md-6">
              <div className="input-group input-group-sm">
                <span className="input-group-text bg-white"><Search size={14} /></span>
                <input
                  className="form-control"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('sections.searchUnassignedHint', { defaultValue: 'Search unassigned students by name or ID...' })}
                />
                {query && (
                  <button type="button" className="btn btn-outline-secondary" onClick={() => setQuery('')} aria-label={t('common.clear')}>
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
            {mayAssign && (
              <>
                <div className="col-12 col-md-4">
                  <select
                    className="form-select form-select-sm"
                    value={targetClassId}
                    onChange={(e) => { setTargetClassId(e.target.value); setSectionId(''); }}
                    aria-label={t('sections.targetClass', { defaultValue: 'Assign to class' })}
                  >
                    <option value="">{t('sections.pickGrade', { defaultValue: '— Select class —' })}</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                {sections.length > 0 && (
                  <div className="col-12 col-md-2">
                    <select className="form-select form-select-sm" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                      <option value="">{t('sections.noSectionShort', { defaultValue: 'Whole class' })}</option>
                      {sections.map((sec) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="d-flex align-items-center justify-content-between small px-1">
            {mayAssign ? (
              <button
                type="button"
                className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold"
                onClick={() => setSelected(allSelected ? [] : visible.map((s) => s.id))}
              >
                {allSelected ? t('sections.clearSelection', { defaultValue: 'Clear selection' }) : t('sections.selectAll', { defaultValue: 'Select all' })}
              </button>
            ) : <span />}
            <span className="text-muted">
              {t('sections.availableCount', { defaultValue: '{{count}} available', count: visible.length })}
            </span>
          </div>

          {visible.length === 0 ? (
            <EmptyState title={t('sections.noPoolMatches', { defaultValue: 'No unassigned students match your search.' })} />
          ) : (
            <div className="cls-assign-list">
              {visible.map((student) => {
                const name = studentNameOf(student);
                return (
                  <label className="cls-assign-item" key={student.id}>
                    {mayAssign && (
                      <input
                        type="checkbox"
                        className="form-check-input mt-0"
                        checked={selected.includes(student.id)}
                        onChange={() => toggle(student.id)}
                      />
                    )}
                    <span className="cls-student-circle">
                      {student.photo_url ? <img src={student.photo_url} alt="" /> : initialsOf(name)}
                    </span>
                    <span className="min-width-0 flex-grow-1">
                      <span className="d-block small fw-semibold text-truncate text-dark">{name}</span>
                      <span className="d-block small text-muted">
                        {student.admission_number || '—'}
                        {student.academic_years?.name ? ` · ${student.academic_years.name}` : ''}
                      </span>
                    </span>
                    <span className="small text-muted text-nowrap">
                      {shortDate(student.admission_date)}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
