import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, ClipboardList, FileCheck, Loader2, Send, ShieldCheck, UserPlus } from 'lucide-react';
import { toast } from 'react-toastify';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet, apiPost } from '../../api/client.js';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';

export default function SchoolAdmissions() {
  const { school, website, capabilities } = useTenant();
  const info = website?.admissions_info || {};
  const [classes, setClasses] = useState([]);
  const [submitted, setSubmitted] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    first_name: '',
    middle_name: '',
    last_name: '',
    date_of_birth: '',
    gender: '',
    desired_level: '',
    desired_class_id: '',
    guardian_name: '',
    guardian_phone: '',
    guardian_email: '',
    previous_school: '',
    address: '',
    notes: '',
  });

  useEffect(() => {
    apiGet('/public/site/programs').then((r) => setClasses(r.data?.classes || [])).catch(() => {});
  }, [school?.id]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!form.first_name.trim() || !form.gender || !form.guardian_name.trim() || !form.guardian_phone.trim()) {
      toast.error('Please enter student first name, gender, guardian name, and guardian phone number.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        first_name: form.first_name.trim(),
        middle_name: form.middle_name.trim() || undefined,
        last_name: form.last_name.trim() || undefined,
        gender: form.gender,
        date_of_birth: form.date_of_birth || undefined,
        previous_school: form.previous_school.trim() || undefined,
        desired_class_id: form.desired_class_id || undefined,
        desired_level: form.desired_level.trim() || undefined,
        guardian_name: form.guardian_name.trim(),
        guardian_phone: form.guardian_phone.trim(),
        guardian_email: form.guardian_email.trim() || undefined,
        address: form.address.trim() || undefined,
        notes: form.notes.trim() || undefined,
      };
      const { data } = await apiPost('/public/site/admissions', payload);
      setSubmitted(data);
      toast.success('Admission application submitted for review.');
    } catch (err) {
      toast.error(err.message || 'Unable to submit application.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-5">
      <SchoolPageHero
        eyebrow="Admissions"
        icon={UserPlus}
        title={info.headline || `Admissions at ${school?.school_name || 'Our School'}`}
        subtitle={info.intro || `Apply online to enroll at ${school?.school_name || 'our school'}. Our registrar team reviews each application directly.`}
        breadcrumb="Admissions"
        chips={[
          ...(info.openingDates ? [{ icon: Calendar, label: info.openingDates }] : []),
          {
            icon: ShieldCheck,
            label: capabilities?.onlineAdmissions !== false ? 'Online Applications Open' : 'Office Applications Only',
          },
        ]}
      />

      <div className="container py-5">
        <div className="row g-4 align-items-start">
          <div className="col-lg-5 d-grid gap-4">
            {Array.isArray(info.requirements) && info.requirements.length ? (
              <div className="school-elevated-card p-4">
                <div className="d-flex align-items-center gap-2 pb-3 mb-3 border-bottom">
                  <span className="school-icon-badge" style={{ width: 38, height: 38 }}>
                    <ClipboardList size={18} />
                  </span>
                  <h2 className="h5 fw-bold mb-0" style={{ color: '#0f172a' }}>Admission Requirements</h2>
                </div>
                <ul className="list-unstyled d-grid gap-2 small mb-0">
                  {info.requirements.map((req, idx) => (
                    <li key={idx} className="d-flex gap-2 align-items-start" style={{ color: '#334155', lineHeight: 1.55 }}>
                      <CheckCircle2 size={16} className="school-accent-text mt-1 flex-shrink-0" />
                      <span>{req}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="school-elevated-card p-4" style={{ background: '#f8fafc' }}>
              <div className="d-flex align-items-center gap-2 mb-2">
                <span className="school-icon-badge" style={{ width: 36, height: 36 }}>
                  <FileCheck size={17} />
                </span>
                <h3 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>Application Process</h3>
              </div>
              <p className="small mb-0" style={{ color: '#475569', lineHeight: 1.65 }}>
                {info.instructions || 'Complete the online application form with student and parent/guardian contact details. Once verified by our admissions team, you will receive confirmation and next enrollment steps.'}
              </p>
            </div>
          </div>

          <div className="col-lg-7">
            <div className="school-elevated-card p-4 p-lg-5 position-relative overflow-hidden">
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 4,
                  background: 'linear-gradient(90deg, var(--school-primary, #0f4ea3), var(--school-accent, #38bdf8))',
                }}
              />
              {!capabilities?.onlineAdmissions ? (
                <div className="text-center py-4">
                  <h3 className="h5 fw-bold mb-2" style={{ color: '#0f172a' }}>Online Applications Closed</h3>
                  <p className="small mb-0" style={{ color: '#475569' }}>
                    Online admissions are currently disabled for this school. Contact the admissions office directly by phone or email.
                  </p>
                </div>
              ) : submitted ? (
                <div className="text-center py-4">
                  <div className="school-icon-badge mx-auto mb-3" style={{ width: 56, height: 56 }}>
                    <CheckCircle2 size={28} />
                  </div>
                  <h3 className="h4 fw-bold mb-2" style={{ color: '#0f172a' }}>Application Submitted!</h3>
                  <p className="mb-3" style={{ color: '#475569' }}>
                    Thank you. Your application for <strong style={{ color: '#0f172a' }}>{submitted.first_name}{submitted.last_name ? ` ${submitted.last_name}` : ''}</strong> has been received.
                  </p>
                  <div className="d-inline-block px-4 py-3 rounded-4 border mb-4" style={{ background: '#f8fafc' }}>
                    <div className="small fw-semibold" style={{ color: '#64748b' }}>Application Reference</div>
                    <div className="fw-bold fs-5 font-monospace" style={{ color: '#0f172a' }}>{submitted.application_number}</div>
                  </div>
                  <div className="small mb-4" style={{ color: '#475569' }}>
                    Applications are reviewed by the school admissions office before student enrollment is finalized.
                  </div>
                  <button
                    type="button"
                    className="btn btn-light border rounded-pill px-4 btn-sm fw-semibold"
                    onClick={() => {
                      setSubmitted(null);
                      setForm({
                        first_name: '', middle_name: '', last_name: '', date_of_birth: '', gender: '',
                        desired_level: '', desired_class_id: '', guardian_name: '', guardian_phone: '',
                        guardian_email: '', previous_school: '', address: '', notes: '',
                      });
                    }}
                  >
                    Submit Another Application
                  </button>
                </div>
              ) : (
                <form onSubmit={submit} className="row g-3">
                  <div className="col-12 pb-2 border-bottom">
                    <h2 className="h4 fw-bold mb-1" style={{ color: '#0f172a' }}>Online Admission Application</h2>
                    <div className="small" style={{ color: '#475569' }}>
                      Submitted applications are queued for verification by {school?.school_name || 'the school'} admissions staff.
                    </div>
                  </div>

                  <div className="col-12 pt-1">
                    <div className="small fw-bold text-uppercase school-accent-text" style={{ letterSpacing: '0.06em', fontSize: 11 }}>
                      1. Student Details
                    </div>
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">First Name *</label>
                    <input
                      className="form-control"
                      required
                      minLength={2}
                      value={form.first_name}
                      onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Middle Name</label>
                    <input
                      className="form-control"
                      value={form.middle_name}
                      onChange={(e) => setForm({ ...form, middle_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Last Name</label>
                    <input
                      className="form-control"
                      value={form.last_name}
                      onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    />
                  </div>

                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Gender *</label>
                    <select className="form-select" required value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                      <option value="">Select</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                    </select>
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Date of Birth</label>
                    <input
                      type="date"
                      className="form-control"
                      value={form.date_of_birth}
                      onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Applying Class / Level</label>
                    {classes.length ? (
                      <select
                        className="form-select"
                        value={form.desired_class_id}
                        onChange={(e) => {
                          const cls = classes.find((c) => c.id === e.target.value);
                          setForm({ ...form, desired_class_id: e.target.value, desired_level: cls ? cls.name : form.desired_level });
                        }}
                      >
                        <option value="">Choose class</option>
                        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    ) : (
                      <input
                        className="form-control"
                        placeholder="e.g. Grade 7"
                        value={form.desired_level}
                        onChange={(e) => setForm({ ...form, desired_level: e.target.value })}
                      />
                    )}
                  </div>

                  <div className="col-12 pt-2">
                    <div className="small fw-bold text-uppercase school-accent-text" style={{ letterSpacing: '0.06em', fontSize: 11 }}>
                      2. Parent / Guardian Information
                    </div>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Guardian Full Name *</label>
                    <input
                      className="form-control"
                      required
                      minLength={2}
                      value={form.guardian_name}
                      onChange={(e) => setForm({ ...form, guardian_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Guardian Phone *</label>
                    <input
                      className="form-control"
                      required
                      minLength={5}
                      value={form.guardian_phone}
                      onChange={(e) => setForm({ ...form, guardian_phone: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Guardian Email</label>
                    <input
                      type="email"
                      className="form-control"
                      value={form.guardian_email}
                      onChange={(e) => setForm({ ...form, guardian_email: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Previous School</label>
                    <input
                      className="form-control"
                      value={form.previous_school}
                      onChange={(e) => setForm({ ...form, previous_school: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold">Home Address</label>
                    <input
                      className="form-control"
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold">Additional Notes</label>
                    <textarea
                      rows={3}
                      className="form-control"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    />
                  </div>

                  <div className="col-12 pt-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn school-btn-primary px-4 py-2 rounded-pill fw-semibold d-inline-flex align-items-center gap-2 shadow-sm"
                    >
                      {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                      Submit Admission Application
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
