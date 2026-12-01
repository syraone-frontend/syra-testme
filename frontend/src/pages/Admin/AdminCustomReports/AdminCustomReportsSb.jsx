// SyraOne Admin Custom Reports (DESIGN.md Stage 4b cont). Pick dataset
// + columns + text filter, preview in a Table, export CSV. Reuses
// adminApi.previewCustomReport + adminApi.exportCustomReport unchanged.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { adminApi } from '../../../services/admin.service';
import { readBlobErrorMessage } from '../../../utils/httpErrors';
import useAuth from '../../../hooks/useAuth';
import useLanguage from '../../../hooks/useLanguage';
import AppShell from '../../../design/shell/AppShell';
import Dock from '../../../design/shell/Dock';
import TopBar from '../../../design/shell/TopBar';
import PageHead from '../../../design/shell/PageHead';
import Card from '../../../design/components/Card';
import Table from '../../../design/components/Table';
import Button from '../../../design/components/Button';
import Segmented from '../../../design/components/Segmented';
import PillInput from '../../../design/components/PillInput';
import IconButton from '../../../design/components/IconButton';
import {
  ADMIN_DOCK_ITEMS,
  ADMIN_TOPBAR_TABS,
} from '../../../design/shell/adminNav';
import { landCards } from '../../../design/motion';
import './AdminCustomReportsSb.css';

const DATASETS = {
  attempts: { label: 'Attempts', columns: ['id', 'test_title', 'user_name', 'status', 'score', 'started_at', 'submitted_at'] },
  tests:    { label: 'Tests',    columns: ['id', 'name', 'code', 'status', 'type', 'time_limit_minutes', 'question_count', 'course_title'] },
  users:    { label: 'Users',    columns: ['id', 'user_id', 'name', 'email', 'role', 'is_active', 'created_at'] },
};

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AdminCustomReportsSb() {
  const { logout } = useAuth();
  const { t } = useLanguage();
  const [datasetKey, setDatasetKey] = useState('attempts');
  const [selectedCols, setSelectedCols] = useState(DATASETS.attempts.columns);
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');

  const dataset = useMemo(() => DATASETS[datasetKey], [datasetKey]);

  useEffect(() => {
    setSelectedCols(DATASETS[datasetKey].columns);
    setSearch('');
    setPreviewError('');
    setActionError('');
  }, [datasetKey]);

  useEffect(() => {
    if (!selectedCols.length) return undefined;
    const timer = setTimeout(async () => {
      setLoading(true);
      setPreviewError('');
      try {
        const { data } = await adminApi.previewCustomReport({
          dataset: datasetKey,
          columns: selectedCols,
          q: search.trim() || undefined,
          limit: 25,
        });
        setPreview(data?.items || []);
        setTotal(data?.total ?? (data?.items?.length || 0));
      } catch (err) {
        setPreview([]);
        setTotal(0);
        setPreviewError(err?.response?.data?.detail || t?.('admin_custom_reports_preview_failed') || 'Preview failed.');
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [datasetKey, selectedCols, search, t]);

  async function exportCsv() {
    setExporting(true);
    setActionError('');
    setNotice('');
    try {
      const { data } = await adminApi.exportCustomReport({
        dataset: datasetKey,
        columns: selectedCols,
        q: search.trim() || undefined,
      });
      const blob = new Blob([data], { type: 'text/csv;charset=utf-8;' });
      downloadBlob(blob, `${datasetKey}-${new Date().toISOString().slice(0, 10)}.csv`);
      setNotice(`Exported ${datasetKey} as CSV.`);
    } catch (err) {
      setActionError(await readBlobErrorMessage(err, t?.('admin_custom_reports_export_failed') || 'Export failed.'));
    } finally {
      setExporting(false);
    }
  }

  const toggleCol = (col) =>
    setSelectedCols((cur) => (cur.includes(col) ? cur.filter((c) => c !== col) : [...cur, col]));

  return (
    <AppShell>
      <Dock items={ADMIN_DOCK_ITEMS} />
      <TopBar
        tabs={ADMIN_TOPBAR_TABS}
        tools={
          <IconButton aria-label="Sign out" onClick={logout}>
            <span aria-hidden="true">⇥</span>
          </IconButton>
        }
      />

      <PageHead
        eyebrow={t?.('admin_custom_reports_title') || 'Custom reports'}
        title={`${dataset.label} · ${total} rows`}
        actions={
          <Button onClick={exportCsv} disabled={exporting || !selectedCols.length}>
            {exporting ? (t?.('admin_custom_reports_exporting') || 'Exporting…') : (t?.('admin_custom_reports_export') || 'Export CSV')}
          </Button>
        }
      />

      {actionError ? <div className="sb-admincustom__alert sb-admincustom__alert--error" role="alert">{actionError}</div> : null}
      {notice ? <div className="sb-admincustom__alert sb-admincustom__alert--ok" role="status">{notice}</div> : null}

      <motion.div initial="hidden" animate="visible" variants={landCards}>
        <Card className="sb-admincustom__filters">
          <div className="sb-admincustom__field">
            <span className="sb-admincustom__field-label">Dataset</span>
            <Segmented
              value={datasetKey}
              onChange={setDatasetKey}
              options={Object.entries(DATASETS).map(([k, v]) => ({ value: k, label: v.label }))}
              ariaLabel="Dataset"
            />
          </div>

          <div className="sb-admincustom__field">
            <span className="sb-admincustom__field-label">Columns</span>
            <div className="sb-admincustom__cols">
              {DATASETS[datasetKey].columns.map((col) => {
                const on = selectedCols.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    className={`sb-admincustom__col ${on ? 'is-on' : ''}`}
                    onClick={() => toggleCol(col)}
                  >
                    {col}
                  </button>
                );
              })}
            </div>
          </div>

          <PillInput
            label={t?.('search') || 'Filter'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t?.('admin_custom_reports_filter_placeholder') || 'Text filter (any column)…'}
            type="search"
          />
        </Card>

        <Card className="sb-admincustom__preview">
          <Card.Head
            title="Preview"
            subtitle={loading ? 'Loading…' : `${preview.length} of ${total} rows (first 25)`}
          />
          {previewError ? (
            <p className="sb-admincustom__preview-error">{previewError}</p>
          ) : !selectedCols.length ? (
            <p className="sb-admincustom__preview-empty">Select at least one column.</p>
          ) : preview.length === 0 && !loading ? (
            <p className="sb-admincustom__preview-empty">No rows match.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  {selectedCols.map((col) => <th key={col}>{col}</th>)}
                </tr>
              </thead>
              <tbody>
                {preview.map((row, i) => (
                  <tr key={row.id || i}>
                    {selectedCols.map((col) => (
                      <td key={col} className="sb-table__muted">
                        {row[col] == null ? '—' : String(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </motion.div>
    </AppShell>
  );
}
