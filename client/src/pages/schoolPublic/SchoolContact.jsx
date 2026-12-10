import { useState } from 'react';
import { CheckCircle2, Clock, Globe, Loader2, Mail, MapPin, Phone, Send } from 'lucide-react';
import { toast } from 'react-toastify';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiPost } from '../../api/client.js';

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
    <div className="py-5">
      <div className="container">
        <div className="row g-4">
          <div className="col-lg-5">
            <div className="small text-uppercase fw-bold school-accent-text mb-2">Contact Us</div>
            <h1 className="fw-bold mb-3">Get in Touch with {school?.short_name || school?.school_name}</h1>
            <p className="text-muted mb-4">
              Reach our administration office for inquiries about enrollment, student records, or campus visits.
            </p>

            <div className="card border rounded-4 p-4 d-grid gap-3 bg-white shadow-xs">
              {contact.phone ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Phone size={18} /></div>
                  <div>
                    <div className="small text-muted">Phone</div>
                    <div className="fw-semibold">{contact.phone}</div>
                  </div>
                </div>
              ) : null}
              {contact.email ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Mail size={18} /></div>
                  <div>
                    <div className="small text-muted">Email</div>
                    <div className="fw-semibold">{contact.email}</div>
                  </div>
                </div>
              ) : null}
              {contact.address ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><MapPin size={18} /></div>
                  <div>
                    <div className="small text-muted">Address</div>
                    <div className="fw-semibold">{contact.address}</div>
                  </div>
                </div>
              ) : null}
              {contact.officeHours ? (
                <div className="d-flex gap-3 align-items-start">
                  <div className="school-icon-badge flex-shrink-0"><Clock size={18} /></div>
                  <div>
                    <div className="small text-muted">Office Hours</div>
                    <div className="fw-semibold">{contact.officeHours}</div>
                  </div>
                </div>
              ) : null}

              {contact.social && Object.values(contact.social).some(Boolean) ? (
                <div className="pt-2 border-top d-flex flex-wrap gap-2">
                  {Object.entries(contact.social).filter(([, url]) => url).map(([key, url]) => (
                    <a key={key} href={url} target="_blank" rel="noreferrer" className="btn btn-light btn-sm border text-capitalize">
                      <Globe size={13} className="me-1" /> {key}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="col-lg-7">
            <div className="card border rounded-4 p-4 p-lg-5 shadow-sm bg-white">
              {sent ? (
                <div className="text-center py-4">
                  <div className="school-icon-badge mx-auto mb-3"><CheckCircle2 size={26} /></div>
                  <h4 className="fw-bold mb-2">Message Received</h4>
                  <p className="text-muted mb-4">
                    Your inquiry has been routed exclusively to {school?.school_name}&apos;s administrative inbox.
                  </p>
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-sm"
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
                  <div className="col-12">
                    <h4 className="fw-bold mb-1">Send a Message</h4>
                    <div className="small text-muted">We usually respond during school office hours.</div>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Full Name *</label>
                    <input
                      className="form-control" required
                      value={form.sender_name}
                      onChange={(e) => setForm({ ...form, sender_name: e.target.value })}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold">Email Address *</label>
                    <input
                      type="email" className="form-control" required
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
                      rows={4} className="form-control" required minLength={5}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                    />
                  </div>
                  <div className="col-12">
                    <button type="submit" disabled={busy} className="btn school-btn-primary px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2">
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
