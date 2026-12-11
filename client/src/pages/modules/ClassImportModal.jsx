/**
 * Bulk class import modal: downloads the CSV template or imports a completed CSV/Excel file
 * into POST /school/classes/import.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, UploadCloud, X } from 'lucide-react';
import { apiUpload, downloadFile } from '../../api/client.js';
import { Modal } from '../../components/ui/Modal.jsx';

const MAX_BYTES = 2 * 1024 * 1024;

export default function ClassImportModal({ open, onClose, onImported }) {
  const { t } = useTranslation();
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [result, setResult] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setResult(null);
    setDragging(false);
    if (inputRef.current) inputRef.current.value = '';
  }, [open]);

  const chooseFile = useCallback((next) => {
    if (!next) return;
    if (!/\.(csv|xlsx|xlsm)$/i.test(next.name)) {
      toast.error(t('sections.importTypeError', { defaultValue: 'Choose an .xlsx, .xlsm or .csv file.' }));
      return;
    }
    if (next.size > MAX_BYTES) {
      toast.error(t('sections.importMaxClass', { defaultValue: 'File must be 2 MB or smaller.' }));
      return;
    }
    setFile(next);
    setResult(null);
  }, [t]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadFile('/school/classes/import-template', 'class-import-template.csv');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDownloading(false);
    }
  };

  const handleImport = async () => {
    if (!file) {
      toast.info(t('sections.chooseImportFile', { defaultValue: 'Choose a CSV or Excel file first.' }));
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const { data } = await apiUpload('/school/classes/import', body);
      setResult(data);
      if (data.created) {
        toast.success(t('sections.classesImported', {
          defaultValue: '{{count}} class(es) imported.',
          count: data.created,
        }));
        setFile(null);
        if (inputRef.current) inputRef.current.value = '';
        onImported?.(data);
      } else {
        toast.warn(t('sections.importNone', { defaultValue: 'No rows could be imported — check the row list.' }));
      }
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="md"
      icon={UploadCloud}
      title={t('sections.importClasses', { defaultValue: 'Import Classes CSV' })}
      subtitle={t('sections.importClassesHint', {
        defaultValue: 'Download the CSV template, add class names, shifts (Morning Shift / Afternoon Shift), rooms, teachers and capacities, then upload it here.',
      })}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={busy}>
            {t('common.close')}
          </button>
          <button
            type="button"
            className="btn btn-primary d-inline-flex align-items-center gap-2"
            onClick={handleImport}
            disabled={!file || busy}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
            {busy ? t('common.loading') : t('sections.importCsv', { defaultValue: 'Import CSV' })}
          </button>
        </>
      )}
    >
      <div className="d-flex flex-column gap-3">
        <div className="d-flex align-items-center justify-content-between gap-2 p-3 border rounded-3 bg-light">
          <div className="small text-muted">
            {t('sections.classTemplateDesc', { defaultValue: 'Columns: Name, Grade Level, Shift (Morning Shift / Afternoon Shift), Room, Assigned Teacher, Capacity' })}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-sr-template d-inline-flex align-items-center gap-1 flex-shrink-0"
            onClick={handleDownload}
            disabled={downloading}
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {t('sections.downloadTemplate', { defaultValue: 'Download Template' })}
          </button>
        </div>

        <div
          className={`import-drop${dragging ? ' is-drag' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            chooseFile(e.dataTransfer.files?.[0]);
          }}
        >
          <span className="import-drop-icon"><UploadCloud size={22} /></span>
          <div className="fw-semibold small mt-2">
            {t('sections.importDropTitle', { defaultValue: 'Drop the file here or click to browse' })}
          </div>
          <div className="small text-muted">.csv · .xlsx — {t('sections.importMax', { defaultValue: 'up to 2 MB' })}</div>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.xlsm"
            hidden
            onChange={(e) => chooseFile(e.target.files?.[0])}
          />
        </div>

        {file && (
          <div className="import-file">
            <FileSpreadsheet size={18} className="text-primary" />
            <div className="flex-grow-1 min-w-0">
              <div className="import-file-name">{file.name}</div>
              <div className="small text-muted">{Math.max(1, Math.round(file.size / 1024))} KB</div>
            </div>
            <button
              type="button"
              className="btn-icon sm"
              aria-label={t('common.remove')}
              onClick={(e) => {
                e.stopPropagation();
                setFile(null);
                setResult(null);
                if (inputRef.current) inputRef.current.value = '';
              }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {result && (
          <div className={`alert ${result.created ? 'alert-success' : 'alert-warning'} small py-2 mb-0`}>
            <div className="fw-semibold d-flex align-items-center gap-1">
              {result.created ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              {t('sections.importSummary', {
                defaultValue: '{{created}} imported · {{failed}} skipped',
                created: result.created,
                failed: result.failed,
              })}
            </div>
            {result.errors?.length > 0 && (
              <ul className="mb-0 ps-3 mt-1">
                {result.errors.slice(0, 30).map((err, i) => (
                  <li key={i}>{t('sections.rowNumber', { defaultValue: 'Row' })} {err.row}: {err.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
