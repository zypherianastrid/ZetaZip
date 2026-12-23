import { useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Icon,
  IconButton,
  ProgressBar,
  QueueEmptyArtwork,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  useToastStore,
} from '@/ui';
import { cancelJob, pauseJob, resumeJob, setMaxConcurrency } from '@/ipc/archive';
import { revealInExplorer } from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import { useJobStore, type ActiveJobRecord } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import { formatBytes, formatEta, formatSpeed } from '@/utils/format';

type QueueFilter = 'all' | 'active' | 'done';

function statusBadgeFor(status: ActiveJobRecord['status'], locale: 'id' | 'en'): {
  tone: 'running' | 'paused' | 'waiting' | 'success' | 'danger';
  label: string;
} {
  switch (status) {
    case 'running':
      return { tone: 'running', label: locale === 'en' ? 'Running' : 'Berjalan' };
    case 'paused':
      return { tone: 'paused', label: locale === 'en' ? 'Paused' : 'Dijeda' };
    case 'queued':
      return { tone: 'waiting', label: locale === 'en' ? 'Queued' : 'Menunggu' };
    case 'completed':
      return { tone: 'success', label: locale === 'en' ? 'Completed' : 'Selesai' };
    case 'failed':
      return { tone: 'danger', label: locale === 'en' ? 'Failed' : 'Gagal' };
    case 'cancelled':
      return { tone: 'waiting', label: locale === 'en' ? 'Cancelled' : 'Dibatalkan' };
  }
}

function jobTilePalette(job: ActiveJobRecord): { bg: string; fg: string; icon: 'file-text' | 'extract' | 'swap' | 'clock' | 'shield' | 'archive' } {
  if (job.status === 'completed') {
    return { bg: 'var(--status-success-bg)', fg: 'var(--status-success-fg)', icon: 'shield' };
  }
  if (job.status === 'paused') {
    return { bg: 'var(--status-paused-bg)', fg: 'var(--status-paused-fg)', icon: 'swap' };
  }
  if (job.status === 'queued') {
    return { bg: 'var(--zz-raised)', fg: 'var(--zz-t3)', icon: 'clock' };
  }
  if (job.kind === 'extract') {
    return { bg: 'var(--zz-acc-bg)', fg: 'var(--zz-acc-ink)', icon: 'extract' };
  }
  if (job.kind === 'convert') {
    return { bg: 'var(--status-paused-bg)', fg: 'var(--status-paused-fg)', icon: 'swap' };
  }
  if (job.kind === 'test') {
    return { bg: 'var(--status-success-bg)', fg: 'var(--status-success-fg)', icon: 'shield' };
  }
  return { bg: 'var(--zz-acc-bg)', fg: 'var(--zz-acc-ink)', icon: 'file-text' };
}

export function QueueView() {
  const locale = useAppStore((s) => s.locale);
  const t = useT(locale);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const pushToast = useToastStore((s) => s.push);

  const jobs = useJobStore((s) => s.jobs);
  const jobOrder = useJobStore((s) => s.jobOrder);
  const maxConcurrency = useJobStore((s) => s.maxConcurrency);
  const setJobStatusLocal = useJobStore((s) => s.setJobStatusLocal);
  const togglePriority = useJobStore((s) => s.togglePriority);
  const retryJobLocal = useJobStore((s) => s.retryJobLocal);
  const removeJob = useJobStore((s) => s.removeJob);
  const setConcurrencySetting = useJobStore((s) => s.setConcurrencySetting);
  const clearCompleted = useJobStore((s) => s.clearCompleted);
  const seedDemoQueue = useJobStore((s) => s.seedDemoQueue);

  const [filter, setFilter] = useState<QueueFilter>('all');

  const allJobs = useMemo(
    () => jobOrder.map((id) => jobs[id]).filter((j): j is ActiveJobRecord => Boolean(j)),
    [jobOrder, jobs]
  );

  const activeCount = useMemo(
    () =>
      allJobs.filter(
        (j) => j.status === 'running' || j.status === 'paused' || j.status === 'queued'
      ).length,
    [allJobs]
  );

  const doneCount = useMemo(
    () =>
      allJobs.filter(
        (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled'
      ).length,
    [allJobs]
  );

  const visibleJobs = useMemo(() => {
    if (filter === 'active') {
      return allJobs.filter(
        (j) => j.status === 'running' || j.status === 'paused' || j.status === 'queued'
      );
    }
    if (filter === 'done') {
      return allJobs.filter(
        (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled'
      );
    }
    return allJobs;
  }, [allJobs, filter]);

  const handleConcurrencyChange = async (val: '1' | '2' | '4' | '8') => {
    const n = Number.parseInt(val, 10);
    setConcurrencySetting(n);
    if (isTauriRuntime()) {
      await setMaxConcurrency(n);
    }
  };

  const handlePauseResume = async (job: ActiveJobRecord) => {
    try {
      if (job.status === 'paused') {
        setJobStatusLocal(job.jobId, 'running');
        if (isTauriRuntime()) await resumeJob(job.jobId);
      } else if (job.status === 'running') {
        setJobStatusLocal(job.jobId, 'paused');
        if (isTauriRuntime()) await pauseJob(job.jobId);
      }
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const handleCancelOrRemove = async (job: ActiveJobRecord) => {
    try {
      if (job.status === 'running' || job.status === 'paused' || job.status === 'queued') {
        setJobStatusLocal(job.jobId, 'cancelled');
        if (isTauriRuntime()) await cancelJob(job.jobId);
        pushToast({
          tone: 'warning',
          title: locale === 'en' ? 'Job cancelled' : 'Pekerjaan dibatalkan',
          description: job.title,
        });
      } else {
        removeJob(job.jobId);
      }
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const runningCount = useMemo(
    () => allJobs.filter((j) => j.status === 'running').length,
    [allJobs]
  );

  const pausedCount = useMemo(
    () => allJobs.filter((j) => j.status === 'paused').length,
    [allJobs]
  );

  const handlePauseAll = async () => {
    for (const job of allJobs.filter((j) => j.status === 'running')) {
      await handlePauseResume(job);
    }
  };

  const handleResumeAll = async () => {
    for (const job of allJobs.filter((j) => j.status === 'paused')) {
      await handlePauseResume(job);
    }
  };

  return (
    <Stack gap="0" flex={1} style={{ minHeight: 0 }} data-testid="queue-view">
      {/* Header matching Design-Baru */}
      <Stack gap="12px" className="zz-page-header" style={{ paddingBottom: '16px' }}>
        <Stack gap="2px">
          <Text as="h1" variant="h1">
            {t.queue.title}
          </Text>
          <Text tone="muted">{t.queue.subtitle}</Text>
        </Stack>

        <Stack direction="row" align="center" justify="space-between" gap="12px" wrap="wrap">
          <SegmentedControl
            value={filter}
            onChange={setFilter}
            className="ap-solid-segmented"
            data-testid="queue-filter"
            options={[
              { value: 'all', label: `${locale === 'en' ? 'All' : 'Semua'} (${allJobs.length})` },
              { value: 'active', label: `${locale === 'en' ? 'Active' : 'Aktif'} (${activeCount})` },
              { value: 'done', label: `${locale === 'en' ? 'Completed' : 'Selesai'} (${doneCount})` },
            ]}
          />

          <Stack direction="row" align="center" gap="8px" wrap="wrap">
            <Box style={{ width: '154px' }}>
              <Select
                value={String(maxConcurrency) as '1' | '2' | '4' | '8'}
                onChange={(v) => void handleConcurrencyChange(v)}
                data-testid="queue-concurrency"
                options={[
                  { value: '1', label: 'Parallel: 1 job' },
                  { value: '2', label: 'Parallel: 2 jobs' },
                  { value: '4', label: 'Parallel: 4 jobs' },
                  { value: '8', label: 'Parallel: 8 jobs' },
                ]}
              />
            </Box>
            <Button
              size="sm"
              variant="secondary"
              icon="pause"
              disabled={runningCount === 0}
              onClick={() => void handlePauseAll()}
              data-testid="queue-pause-all-btn"
              style={{ height: '36px' }}
            >
              {locale === 'en' ? 'Pause all' : 'Jeda semua'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon="play"
              disabled={pausedCount === 0}
              onClick={() => void handleResumeAll()}
              data-testid="queue-resume-all-btn"
              style={{ height: '36px' }}
            >
              {locale === 'en' ? 'Resume all' : 'Lanjutkan'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon="cleaning"
              disabled={doneCount === 0}
              onClick={clearCompleted}
              data-testid="queue-clear-done-btn"
              style={{ height: '36px' }}
            >
              {t.queue.clearDoneBtn}
            </Button>
          </Stack>
        </Stack>
      </Stack>

      {visibleJobs.length === 0 ? (
        <Box style={{ padding: '16px 24px 24px', flex: 1, display: 'flex', minHeight: 0 }}>
          <Box
            className="ap-card"
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              minHeight: 0,
              textAlign: 'center',
              padding: '32px 24px',
            }}
            data-testid="queue-empty-state"
          >
            <QueueEmptyArtwork size={112} />
            <Text variant="title" weight="semibold" style={{ fontSize: '16px', color: 'var(--zz-t1)' }}>
              {t.queue.emptyTitle}
            </Text>
            <Text tone="muted" style={{ maxWidth: '380px', fontSize: '13px' }}>
              {t.queue.emptyDesc}
            </Text>
            <Stack direction="row" gap="8px" style={{ marginTop: '4px' }}>
              <Button size="lg" variant="primary" icon="plus" onClick={() => setActiveNav('create')}>
                {t.create.title}
              </Button>
              {!isTauriRuntime() ? (
                <Button size="lg" variant="secondary" onClick={seedDemoQueue} data-testid="queue-seed-demo">
                  {t.queue.seedDemoBtn}
                </Button>
              ) : null}
            </Stack>
          </Box>
        </Box>
      ) : (
        <ScrollArea style={{ flex: 1 }}>
          <Stack gap="12px" style={{ padding: '16px 24px 24px' }}>
            {visibleJobs.map((job) => {
              const badge = statusBadgeFor(job.status, locale);
              const tile = jobTilePalette(job);
              const isActive = job.status === 'running' || job.status === 'paused';
              const isTerminal = job.status === 'failed' || job.status === 'cancelled';

              const leftCaption =
                job.status === 'running'
                  ? `${Math.round(job.percent)}% ${locale === 'en' ? 'completed' : 'selesai'}`
                  : job.status === 'paused'
                    ? `${Math.round(job.percent)}% · ${locale === 'en' ? 'Paused by user' : 'Dijeda oleh pengguna'}`
                    : job.status === 'queued'
                      ? `0% · ${locale === 'en' ? 'Waiting for parallel slot' : 'Menunggu slot paralel'}`
                      : job.status === 'completed'
                        ? `100% · ${locale === 'en' ? 'Successful (No errors)' : 'Berhasil (Tanpa error)'}`
                        : `${Math.round(job.percent)}% · ${job.error?.message ?? 'Stopped'}`;

              const rightCaption =
                job.status === 'running'
                  ? `${formatSpeed(job.speedBytesPerSec, locale)} · ${formatEta(job.etaSeconds)} ${locale === 'en' ? 'remaining' : 'tersisa'}`
                  : job.status === 'paused'
                    ? `${formatBytes(job.totalBytes, locale)} total`
                    : job.status === 'queued'
                      ? locale === 'en' ? 'Queued' : 'Menunggu'
                      : job.status === 'completed'
                        ? locale === 'en' ? 'Completed' : 'Selesai'
                        : '—';

              return (
                <Box
                  key={job.jobId}
                  className="ap-card"
                  data-testid={`queue-job-card-${job.jobId}`}
                  style={{
                    padding: '16px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  <Stack direction="row" align="center" gap="12px">
                    <Box
                      aria-hidden="true"
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '9px',
                        backgroundColor: tile.bg,
                        color: tile.fg,
                        display: 'grid',
                        placeItems: 'center',
                        flex: 'none',
                      }}
                    >
                      <Icon name={tile.icon} size={18} />
                    </Box>
                    <Stack flex={1} gap="1px" style={{ minWidth: 0 }}>
                      <Text weight="semibold" truncate style={{ fontSize: '14px', color: 'var(--zz-t1)' }}>
                        {job.title}
                      </Text>
                      <Text variant="caption" tone="muted" truncate style={{ fontSize: '12px' }}>
                        {job.detailSubtitle ?? `${job.kind.toUpperCase()} · ${job.currentFile ?? 'Ready'}`}
                      </Text>
                    </Stack>
                    {job.priority === 'high' ? (
                      <Badge tone="paused">{locale === 'en' ? 'High Priority' : 'Prioritas'}</Badge>
                    ) : null}
                    <Badge tone={badge.tone}>
                      {job.status === 'running' ? <Icon name="activity" size={12} /> : null}
                      {badge.label}
                    </Badge>
                    {job.status === 'queued' ? (
                      <IconButton
                        icon="arrow-up"
                        label="Move to top"
                        size="sm"
                        onClick={() => togglePriority(job.jobId)}
                        style={{
                          width: '30px',
                          height: '30px',
                          border: '1px solid var(--zz-btn-sec-border)',
                          backgroundColor: 'var(--zz-btn-sec-bg)',
                        }}
                      />
                    ) : null}
                    {isActive ? (
                      <IconButton
                        icon={job.status === 'paused' ? 'play' : 'pause'}
                        label={job.status === 'paused' ? 'Resume' : 'Pause'}
                        size="sm"
                        onClick={() => void handlePauseResume(job)}
                        style={{
                          width: '30px',
                          height: '30px',
                          border: '1px solid var(--zz-btn-sec-border)',
                          backgroundColor: 'var(--zz-btn-sec-bg)',
                        }}
                      />
                    ) : isTerminal ? (
                      <IconButton
                        icon="play"
                        label="Retry"
                        size="sm"
                        onClick={() => retryJobLocal(job.jobId)}
                        style={{
                          width: '30px',
                          height: '30px',
                          border: '1px solid var(--zz-btn-sec-border)',
                          backgroundColor: 'var(--zz-btn-sec-bg)',
                        }}
                      />
                    ) : null}
                    {job.status === 'completed' && job.outputPath ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="folder"
                        onClick={() => {
                          if (isTauriRuntime()) {
                            void revealInExplorer(job.outputPath!);
                          } else {
                            pushToast({
                              tone: 'info',
                              title: locale === 'en' ? 'Output path' : 'Lokasi hasil',
                              description: job.outputPath!,
                            });
                          }
                        }}
                        style={{ height: '30px' }}
                      >
                        {locale === 'en' ? 'Open folder' : 'Buka folder'}
                      </Button>
                    ) : null}
                    <IconButton
                      icon="close"
                      label={isActive ? 'Cancel' : 'Remove'}
                      size="sm"
                      variant={isActive ? 'danger' : 'default'}
                      onClick={() => void handleCancelOrRemove(job)}
                      style={{
                        width: '30px',
                        height: '30px',
                        border: '1px solid var(--zz-btn-sec-border)',
                        backgroundColor: 'var(--zz-btn-sec-bg)',
                      }}
                    />
                  </Stack>

                  <ProgressBar
                    value={job.percent}
                    tone={
                      job.status === 'completed'
                        ? 'success'
                        : job.status === 'paused'
                          ? 'warning'
                          : 'accent'
                    }
                  />

                  <Stack direction="row" justify="space-between" align="center">
                    <Text
                      variant="caption"
                      tone={job.status === 'completed' ? 'success' : 'muted'}
                      weight={job.status === 'completed' ? 'medium' : 'regular'}
                      style={{ fontSize: '12px', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {leftCaption}
                    </Text>
                    <Text
                      variant="mono"
                      tone="muted"
                      style={{ fontSize: '12px' }}
                    >
                      {rightCaption}
                    </Text>
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        </ScrollArea>
      )}
    </Stack>
  );
}
