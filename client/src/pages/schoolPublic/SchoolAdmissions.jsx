import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, ClipboardList, FileCheck, Loader2, Send } from 'lucide-react';
import { toast } from 'react-toastify';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet, apiPost } from '../../api/client.js';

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
    <div className="py-5">
      <div className="container">
        <div className="row g-4">
          <div className="col-lg-5">
            <div className="small text-uppercase fw-bold school-accent-text mb-2">Admissions</div>
            <h1 className="fw-bold mb-3">{info.headline || `Admissions at ${school?.school_name}`}</h1>
            {info.openingDates ? (
              <div className="d-inline-flex align-items-center gap-2 badge text-bg-light border px-3 py-2 mb-3 text-dark">
                <Calendar size={14} className="school-accent-text" /> {info.openingDates}
              </div>
            ) : null}
            <p className="text-muted mb-4">{info.intro}</p>

            {Array.isArray(info.requirements) && info.requirements.length ? (
              <div className="card border rounded-4 p-4 mb-4">
                <div className="d-flex align-items-center gap-2 mb-3">
                  <ClipboardList size={18} className="school-accent-text" />
                  <h5 className="fw-bold mb-0">Admission Requirements</h5>
                </div>
                <ul className="list-unstyled d-grid gap-2 small mb-0">
                  {info.requirements.map((req, idx) => (
                    <li key={idx} className="d-flex gap-2 align-items-start">
                      <CheckCircle2 size={15} className="school-accent-text mt-1 flex-shrink-0" />
                      <span>{req}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {info.instructions ? (
              <div className="card border rounded-4 p-4 bg-light bg-opacity-50">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <FileCheck size={18} className="school-accent-text" />
                  <h6 className="fw-bold mb-0">Application Process</h6>
                </div>
                <p className="small text-muted mb-0">{info.instructions}</p>
              </div>
            ) : null}
          </div>

          <div className="col-lg-7">
            <div className="card border rounded-4 p-4 p-lg-5 shadow-sm bg-white">
              {!capabilities?.onlineAdmissions ? (
                <div className="text-center py-4">
                  <h5 className="fw-bold mb-2">Online Applications Closed</h5>
                  <p className="small text-muted mb-0">
                    Online admissions are currently disabled for this school. Contact the admissions office directly by phone or email.
                  </p>
                </div>
              ) : submitted ? (
                <div className="text-center py-4">
                  <div className="school-icon-badge mx-auto mb-3"><CheckCircle2 size={26} /></div>
                  <h4 className="fw-bold mb-2">Application Submitted!</h4>
                  <p className="text-muted mb-3">
                    Thank you. Your application for <strong>{submitted.first_name}{submitted.last_name ? ` ${submitted.last_name}` : ''}</strong> has been received.
                  </p>
                  <div className="d-inline-block px-4 py-2 rounded-3 bg-light border mb-4">
                    <div className="small text-muted">Application Reference</div>
                    <div className="fw-bold fs-5 font-monospace">{submitted.application_number}</div>
                  </div>
                  <div className="small text-muted mb-4">
                    Applications are reviewed by the school admissions office before student enrollment is finalized.
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-sm"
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
                  <div className="col-12">
                    <h4 className="fw-bold mb-1">Online Admission Application</h4>
                    <div className="small text-muted">
                      Submitted applications are queued for verification by {school?.school_name} admissions staff.
                    </div>
                  </div>

                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">First Name *</label>
                    <input
                      className="form-control" required minLength={2}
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
                      type="date" className="form-control"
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
                        className="form-control" placeholder="e.g. Grade 7"
                        value={form.desired_level}
                        onChange={(e) => setForm({ ...form, desired_level: e.target.value })}
                      />
                    )}
                  </div>

                  <div className="col-12">
                    <label className="form-label small fw-semibold">Previous School</label>
                    <input
                      className="form-control"
                      value={form.previous_school}
                      onChange={(e) => setForm({ ...form, previous_school: e.target.value })}
                    />
                  </div>

                  <div className="col-12 mt-2"><hr className="my-1" /></div>

                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Parent / Guardian Full Name *</label>
                    <input
                      className="form-control" required minLength={2}
                      value={form.guardian_name}
                      onChange={(e) => setForm({ ...form, guardian_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Guardian Phone *</label>
                    <input
                      className="form-control" required minLength={5}
                      value={form.guardian_phone}
                      onChange={(e) => setForm({ ...form, guardian_phone: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Guardian Email</label>
                    <input
                      type="email" className="form-control"
                      value={form.guardian_email}
                      onChange={(e) => setForm({ ...form, guardian_email: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Residential Address</label>
                    <input
                      className="form-control"
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold">Additional Notes</label>
                    <textarea
                      rows={3} className="form-control"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <button type="submit" disabled={busy} className="btn school-btn-primary px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2">
                      {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                      Submit Application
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
