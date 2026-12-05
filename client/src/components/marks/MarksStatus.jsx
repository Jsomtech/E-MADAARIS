import {
  AlertTriangle, Archive, CheckCircle2, Eye, FileClock, Megaphone, PenLine, RotateCcw, Send,
} from 'lucide-react';
import { Badge } from '../ui/Basics.jsx';

export const SHEET_STATUS = {
  not_started: { label: 'Not Started', tone: 'neutral', icon: FileClock },
  draft: { label: 'Draft', tone: 'neutral', icon: PenLine },
  archived_draft: { label: 'Archived Draft', tone: 'neutral', icon: Archive },
  submitted: { label: 'Submitted', tone: 'info', icon: Send },
  under_review: { label: 'Under Review', tone: 'info', icon: Eye },
  correction_requested: { label: 'Correction Requested', tone: 'warn', icon: AlertTriangle },
  reopened: { label: 'Reopened', tone: 'warn', icon: RotateCcw },
  resubmitted: { label: 'Resubmitted', tone: 'info', icon: Send },
  approved: { label: 'Approved', tone: 'ok', icon: CheckCircle2 },
  published: { label: 'Published', tone: 'ok', icon: Megaphone },
};

export function SheetStatus({ status }) {
  const meta = SHEET_STATUS[status] || { label: status || 'Unknown', tone: 'neutral' };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function CompletionBar({ value = 0 }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="marks-progress" aria-label={`${pct}% complete`}>
      <span style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--ok)' : pct >= 50 ? 'var(--brand)' : 'var(--warn)' }} />
    </div>
  );
}
