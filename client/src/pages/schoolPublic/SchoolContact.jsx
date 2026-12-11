import { useState } from 'react';
import { CheckCircle2, Clock, Globe, Loader2, Mail, MapPin, MessageSquare, Phone, Send } from 'lucide-react';
import { toast } from 'react-toastify';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiPost } from '../../api/client.js';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';

export default function SchoolContact() {
  const { school, website } = useTenant();
  const contact = website?.contact_info || {};
  const [form, setForm] = useState({
    sender_name: '', sender_email: '', sender_phone: '', subject: '', message: '',
  });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!form.sender_name.trim() || !form.sender_email.trim() || form.message.trim().length < 5) {
      toast.error('Please enter your name, email address, and message.');
      return;
    }
    setBusy(true);
    try {
      await apiPost('/public/site/contact', form);
      setSent(true);
      toast.success('Message delivered to the school office.');
    } catch (err) {
      toast.error(err.message || 'Unable to send message.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-5">
      <SchoolPageHero
        eyebrow="Contact Us"
        icon={MessageSquare}
        title={`Get in Touch with ${school?.short_name || school?.school_name || 'Us'}`}
        subtitle="Reach our administration office for inquiries about enrollment, student records, or campus visits."
        breadcrumb="Contact"
        chips={[
          ...(contact.phone ? [{ icon: Phone, label: contact.phone }] : []),
          ...(contact.officeHours ? [{ icon: Clock, label: contact.officeHours }] : []),
        ]}
      />

      <div className="container py-5">
        <div className="row g-4 align-items-start">
          <div className="col-lg-5">
            <div className="school-elevated-card p-4 d-grid gap-3">
              <div className="pb-2 border-bottom">
                <h2 className="h5 fw-bold mb-1" style={{ color: '#0f172a' }}>School Office Directory</h2>
                <div className="small" style={{ color: '#475569' }}>Direct communication channels</div>
              </div>

              {contact.phone ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Phone size={18} /></div>
                  <div>
                    <div className="small fw-semibold" style={{ color: '#64748b' }}>Phone</div>
                    <div className="fw-bold" style={{ color: '#0f172a' }}>{contact.phone}</div>
                  </div>
                </div>
              ) : null}
              {contact.email ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Mail size={18} /></div>
                  <div>
                    <div className="small fw-semibold" style={{ color: '#64748b' }}>Email</div>
                    <div className="fw-bold" style={{ color: '#0f172a' }}>{contact.email}</div>
                  </div>
                </div>
              ) : null}
              {contact.address ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><MapPin size={18} /></div>
                  <div>
                    <div className="small fw-semibold" style={{ color: '#64748b' }}>Address</div>
                    <div className="fw-bold" style={{ color: '#0f172a' }}>{contact.address}</div>
                  </div>
                </div>
              ) : null}
              {contact.officeHours ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Clock size={18} /></div>
                  <div>
                    <div className="small fw-semibold" style={{ color: '#64748b' }}>Office Hours</div>
                    <div className="fw-bold" style={{ color: '#0f172a' }}>{contact.officeHours}</div>
                  </div>
                </div>
              ) : null}

              {contact.social && Object.values(contact.social).some(Boolean) ? (
                <div className="pt-3 border-top d-flex flex-wrap gap-2">
                  {Object.entries(contact.social).filter(([, url]) => url).map(([key, url]) => (
                    <a key={key} href={url} target="_blank" rel="noreferrer" className="btn btn-light btn-sm border text-capitalize fw-semibold">
                      <Globe size={13} className="me-1 school-accent-text" /> {key}
                    </a>
                  ))}
                </div>
              ) : null}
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
              {sent ? (
                <div className="text-center py-4">
                  <div className="school-icon-badge mx-auto mb-3" style={{ width: 56, height: 56 }}>
                    <CheckCircle2 size={28} />
                  </div>
                  <h3 className="h4 fw-bold mb-2" style={{ color: '#0f172a' }}>Message Received</h3>
                  <p className="mb-4" style={{ color: '#475569' }}>
                    Your inquiry has been routed exclusively to {school?.school_name || 'our school'}&apos;s administrative inbox.
                  </p>
                  <button
                    type="button"
                    className="btn btn-light border rounded-pill px-4 btn-sm fw-semibold"
                    onClick={() => {
                      setSent(false);
                      setForm({ sender_name: '', sender_email: '', sender_phone: '', subject: '', message: '' });
                    }}
                  >
                    Send Another Inquiry
                  </button>
                </div>
              ) : (
                <form onSubmit={submit} className="row g-3">
                  <div className="col-12 pb-2 border-bottom">
                    <h2 className="h4 fw-bold mb-1" style={{ color: '#0f172a' }}>Send a Message</h2>
                    <div className="small" style={{ color: '#475569' }}>We usually respond during school office hours.</div>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Full Name *</label>
                    <input
                      className="form-control"
                      required
                      value={form.sender_name}
                      onChange={(e) => setForm({ ...form, sender_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Email Address *</label>
                    <input
                      type="email"
                      className="form-control"
                      required
                      value={form.sender_email}
                      onChange={(e) => setForm({ ...form, sender_email: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Phone Number</label>
                    <input
                      className="form-control"
                      value={form.sender_phone}
                      onChange={(e) => setForm({ ...form, sender_phone: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Subject</label>
                    <input
                      className="form-control"
                      value={form.subject}
                      onChange={(e) => setForm({ ...form, subject: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold">Message *</label>
                    <textarea
                      rows={4}
                      className="form-control"
                      required
                      minLength={5}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                    />
                  </div>
                  <div className="col-12 pt-1">
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn school-btn-primary px-4 py-2 rounded-pill fw-semibold d-inline-flex align-items-center gap-2 shadow-sm"
                    >
                      {busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                      Send Message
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
