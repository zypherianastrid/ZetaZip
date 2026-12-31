import { useEffect, useRef, useState } from 'react';
import {
  Badge,
  BatchDoneBadge,
  Box,
  Button,
  Icon,
  IconButton,
  ProgressBar,
  ScrollArea,
  Stack,
  Text,
  useToastStore,
} from '@/ui';
import { extractArchiveJobAndWait } from '@/ipc/archive';
import { revealInExplorer } from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import { proposeExtractFolder, splitPathDirAndName } from '@/utils/format';

export interface BatchExtractViewProps {
  paths: string[];
  mode: 'smart' | 'here';
  onExpandToFull: () => void;
}

interface BatchExtractItem {
  archivePath: string;
  outputDir: string;
  jobId: string | null;
  doneDir: string | null;
  error: ReturnType<typeof localizeError> | null;
}

export function BatchExtractView({
  paths,
  mode,
  onExpandToFull,
}: BatchExtractViewProps) {
  const locale = useAppStore((s) => s.locale);
  const defaultConflictPolicy = useAppStore((s) => s.defaultConflictPolicy);
  const eliminateDupRootDefault = useAppStore((s) => s.eliminateDupRoot);
  const preserveZoneIdDefault = useAppStore((s) => s.preserveZoneId);
  const progressiveDeleteDefault = useAppStore((s) => s.progressiveDeleteArchive);
  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);
  const upsertEvent = useJobStore((s) => s.upsertEvent);
  const jobsMap = useJobStore((s) => s.jobs);

  const [itemsMap, setItemsMap] = useState<Record<string, BatchExtractItem>>({});
  const enqueuedKeysRef = useRef<Set<string>>(new Set());
  const pendingQueueRef = useRef<Array<{ key: string; archivePath: string; outputDir: string }>>([]);
  const drainingRef = useRef(false);
  const mountedRef = useRef(true);
  const latestOptsRef = useRef({
    defaultConflictPolicy,
    eliminateDupRootDefault,
    preserveZoneIdDefault,
    progressiveDeleteDefault,
    locale,
    upsertEvent,
    pushToast,
  });
  latestOptsRef.current = {
    defaultConflictPolicy,
    eliminateDupRootDefault,
    preserveZoneIdDefault,
    progressiveDeleteDefault,
    locale,
    upsertEvent,
    pushToast,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (paths.length === 0) return;

    const drainQueue = async () => {
      if (drainingRef.current) return;
      drainingRef.current = true;
      try {
        while (mountedRef.current && pendingQueueRef.current.length > 0) {
          const next = pendingQueueRef.current.shift()!;
          const opts = latestOptsRef.current;
          try {
            const { terminalEvent } = await extractArchiveJobAndWait(
              {
                archivePath: next.archivePath,
                outputDir: next.outputDir,
                selectedEntries: null,
                conflictPolicy: opts.defaultConflictPolicy,
                preserveTimestamps: true,
                limits: {
                  maxEntries: 100_000,
                  maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
                  maxCompressionRatio: 100,
                },
                password: null,
                smartExtract: mode === 'smart',
                eliminateDupRoot: opts.eliminateDupRootDefault,
                preserveZoneId: opts.preserveZoneIdDefault,
                progressiveDeleteArchive: opts.progressiveDeleteDefault,
              },
              (ev) => {
                if (!mountedRef.current) return;
                opts.upsertEvent(ev);
                if (ev.status === 'completed') {
                  const finalDir = ev.outputPath ?? next.outputDir;
                  setItemsMap((prev) => ({
                    ...prev,
                    [next.key]: {
                      ...(prev[next.key] ?? {
                        archivePath: next.archivePath,
                        outputDir: next.outputDir,
                        jobId: ev.jobId,
                        error: null,
                      }),
                      doneDir: finalDir,
                    },
                  }));
                } else if ((ev.status === 'failed' || ev.status === 'cancelled') && ev.error) {
                  const loc = localizeError(ev.error, opts.locale);
                  setItemsMap((prev) => ({
                    ...prev,
                    [next.key]: {
                      ...(prev[next.key] ?? {
                        archivePath: next.archivePath,
                        outputDir: next.outputDir,
                        jobId: ev.jobId,
                        doneDir: null,
                      }),
                      error: loc,
                    },
                  }));
                }
              },
              (jobId) => {
                if (!mountedRef.current) return;
                setItemsMap((prev) => ({
                  ...prev,
                  [next.key]: {
                    ...(prev[next.key] ?? {
                      archivePath: next.archivePath,
                      outputDir: next.outputDir,
                      doneDir: null,
                      error: null,
                    }),
                    jobId,
                  },
                }));
              }
            );
            if (terminalEvent.status === 'failed' && terminalEvent.error) {
              const loc = localizeError(terminalEvent.error, opts.locale);
              opts.pushToast({ tone: 'danger', title: loc.title, description: loc.description });
            }
          } catch (err) {
            if (!mountedRef.current) break;
            const loc = localizeError(err, opts.locale);
            setItemsMap((prev) => ({
              ...prev,
              [next.key]: {
                ...(prev[next.key] ?? {
                  archivePath: next.archivePath,
                  outputDir: next.outputDir,
                  jobId: null,
                  doneDir: null,
                }),
                error: loc,
              },
            }));
            opts.pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        }
      } finally {
        drainingRef.current = false;
      }
    };

    paths.forEach((archivePath, idx) => {
      const key = `${mode}:${archivePath}`;
      if (enqueuedKeysRef.current.has(key)) return;
      enqueuedKeysRef.current.add(key);

      const outputDir = proposeExtractFolder(archivePath, 'here', '');

      setItemsMap((prev) => ({
        ...prev,
        [key]: {
          archivePath,
          outputDir,
          jobId: null,
          doneDir: null,
          error: null,
        },
      }));

      if (!isTauriRuntime()) {
        const simId = `batch-extract-${Date.now()}-${idx}`;
        const finalDir =
          mode === 'smart'
            ? proposeExtractFolder(archivePath, 'archiveFolder', '')
            : outputDir;
        setItemsMap((prev) => ({
          ...prev,
          [key]: {
            archivePath,
            outputDir: finalDir,
            jobId: simId,
            doneDir: finalDir,
            error: null,
          },
        }));
        upsertEvent({
          jobId: simId,
          kind: 'extract',
          title: splitPathDirAndName(archivePath).name,
          status: 'completed',
          percent: 100,
          processedBytes: 8192,
          totalBytes: 8192,
          speedBytesPerSec: 150 * 1024 * 1024,
          etaSeconds: 0,
          currentFile: null,
          outputPath: finalDir,
          error: null,
        });
        return;
      }

      pendingQueueRef.current.push({ key, archivePath, outputDir });
    });

    if (pendingQueueRef.current.length > 0 && !drainingRef.current) {
      void drainQueue();
    }
  }, [paths, mode, upsertEvent]);

  const rows = paths.map((p) => {
    const key = `${mode}:${p}`;
    return (
      itemsMap[key] ?? {
        archivePath: p,
        outputDir: proposeExtractFolder(p, 'here', ''),
        jobId: null,
        doneDir: null,
        error: null,
      }
    );
  });
  const doneCount = rows.filter((r) => Boolean(r.doneDir)).length;
  const firstDone = rows.find((r) => Boolean(r.doneDir))?.doneDir ?? null;
  const overallPercent = Math.round(
    rows.reduce(
      (sum, r) =>
        sum + (r.doneDir ? 100 : r.jobId ? (jobsMap[r.jobId]?.percent ?? 0) : 0),
      0
    ) / Math.max(1, rows.length)
  );

  const allDone = doneCount === paths.length && paths.length > 0;
  const firstParent = firstDone ? splitPathDirAndName(firstDone).dir || firstDone : '';

  return (
    <Stack gap="14px" flex={1} style={{ minHeight: 0, padding: '18px 22px 16px' }} data-testid="batch-extract-window">
      {/* Header matching Design-Baru Batch Extract */}
      <Stack direction="row" align="center" justify="space-between" gap="12px">
        <Stack direction="row" align="center" gap="12px" style={{ minWidth: 0, flex: 1 }}>
          <BatchDoneBadge size={44} done={allDone} />
          <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
            <Text as="h1" truncate style={{ fontSize: '19px', fontWeight: 600, color: 'var(--zz-t1)', lineHeight: '24px' }}>
              {paths.length === 1
                ? mode === 'smart'
                  ? locale === 'en'
                    ? 'Extract Here (Smart)'
                    : 'Ekstrak di Sini (Smart)'
                  : locale === 'en'
                    ? 'Extract Here'
                    : 'Ekstrak di Sini'
                : locale === 'en'
                  ? `Batch Extract (${paths.length} archives)`
                  : `Batch Ekstrak (${paths.length} arsip)`}
            </Text>
            <Text variant="caption" tone="muted" truncate style={{ fontSize: '13px' }}>
              {allDone
                ? locale === 'en'
                  ? `All archives extracted successfully · ${doneCount}/${paths.length} completed`
                  : `Semua arsip berhasil diekstrak · ${doneCount}/${paths.length} selesai`
                : locale === 'en'
                  ? `${doneCount}/${paths.length} extracted`
                  : `${doneCount}/${paths.length} arsip diekstrak`}
            </Text>
          </Stack>
        </Stack>
        <Button size="md" variant="secondary" icon="expand" onClick={onExpandToFull}>
          {locale === 'en' ? 'Full Window' : 'Tampilan Penuh'}
        </Button>
      </Stack>

      {paths.length > 1 ? (
        <Box className="ap-card" style={{ padding: '14px 16px' }}>
          <Stack gap="10px">
            <Stack direction="row" justify="space-between" align="center">
              <Stack direction="row" align="center" gap="8px">
                <Text weight="semibold" style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
                  {locale === 'en' ? 'Overall batch progress' : 'Total progres batch'}
                </Text>
                {allDone ? (
                  <Badge tone="success">
                    <Icon name="check" size={12} />
                    {locale === 'en' ? 'Completed' : 'Selesai'}
                  </Badge>
                ) : null}
              </Stack>
              <Text variant="mono" tone={allDone ? 'success' : 'accent'} weight="semibold" style={{ fontSize: '14px' }}>
                {overallPercent}%
              </Text>
            </Stack>
            <ProgressBar
              value={overallPercent}
              tone={allDone ? 'success' : 'accent'}
            />
            <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
              {locale === 'en'
                ? `${doneCount} archives extracted · Destination: ${firstParent || '—'}`
                : `${doneCount} arsip diekstrak · Tujuan: ${firstParent || '—'}`}
            </Text>
          </Stack>
        </Box>
      ) : null}

      {/* Grouped Extracted Items Card */}
      <Box className="ap-card" style={{ padding: 0, overflow: 'hidden', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <Stack
          direction="row"
          align="center"
          gap="8px"
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid var(--zz-hair)',
            backgroundColor: 'var(--zz-side)',
            flex: 'none',
          }}
        >
          <Text weight="semibold" style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
            {locale === 'en' ? 'Extracted Items' : 'Item Diekstrak'}
          </Text>
          <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
            {`${paths.length} ${locale === 'en' ? 'items' : 'item'}`}
          </Text>
        </Stack>

        <ScrollArea style={{ flex: 1 }}>
          <Stack gap="0">
            {rows.map((row, idx) => {
              const job = row.jobId ? jobsMap[row.jobId] : undefined;
              const running =
                job?.status === 'running' || job?.status === 'queued' || job?.status === 'paused';
              const targetFolder = row.doneDir ?? row.outputDir;
              const archName = splitPathDirAndName(row.archivePath).name;
              const fmtLabel = archName.toLowerCase().endsWith('.7z') ? '7z format' : 'ZIP format';
              return (
                <Box
                  key={row.archivePath}
                  data-testid={`batch-extract-row-${idx}`}
                  style={{
                    padding: '14px 16px',
                    borderTop: idx > 0 ? '1px solid var(--zz-row-divider)' : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <Stack direction="row" align="center" gap="12px">
                    <Box
                      aria-hidden="true"
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--zz-side)',
                        border: '1px solid var(--zz-card-border)',
                        color: 'var(--zz-t2)',
                        display: 'grid',
                        placeItems: 'center',
                        flex: 'none',
                      }}
                    >
                      <Icon name="archive" size={18} />
                    </Box>
                    <Stack flex={1} gap="2px" style={{ minWidth: 0 }}>
                      <Text weight="semibold" truncate style={{ fontSize: '14px', color: 'var(--zz-t1)' }}>
                        {archName}
                      </Text>
                      <Stack direction="row" align="center" gap="6px">
                        <Text variant="mono" tone="muted" truncate style={{ fontSize: '12px' }}>
                          → {targetFolder}
                        </Text>
                        <Icon name="folder" size={13} style={{ color: 'var(--zz-t3)' }} />
                      </Stack>
                      <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
                        {fmtLabel}
                      </Text>
                    </Stack>
                    <Badge tone={row.doneDir ? 'success' : row.error ? 'danger' : 'running'}>
                      {row.doneDir ? <Icon name="check" size={12} /> : null}
                      {row.doneDir
                        ? locale === 'en'
                          ? 'Done'
                          : 'Selesai'
                        : row.error
                          ? locale === 'en'
                            ? 'Failed'
                            : 'Gagal'
                          : `${Math.round(job?.percent ?? 0)}%`}
                    </Badge>
                    {row.doneDir ? (
                      <IconButton
                        icon="folder"
                        label="Open folder"
                        size="sm"
                        onClick={() => void revealInExplorer(row.doneDir!)}
                        style={{
                          width: '32px',
                          height: '32px',
                          border: '1px solid var(--zz-btn-sec-border)',
                          backgroundColor: 'var(--zz-btn-sec-bg)',
                        }}
                      />
                    ) : null}
                  </Stack>
                  {running && job ? <ProgressBar value={job.percent} /> : null}
                  {row.error ? (
                    <Text variant="caption" tone="danger">
                      {row.error.title}: {row.error.description}
                    </Text>
                  ) : null}
                </Box>
              );
            })}
          </Stack>
        </ScrollArea>
      </Box>

      {/* Footer matching Design-Baru Batch Extract */}
      {firstDone ? (
        <Stack direction="row" align="center" justify="space-between" gap="12px" style={{ paddingTop: '4px' }}>
          <Stack gap="2px">
            <Text variant="caption" style={{ color: 'var(--zz-t1)', fontWeight: 500 }}>
              {locale === 'en'
                ? `${doneCount}/${paths.length} archives extracted`
                : `${doneCount}/${paths.length} arsip diekstrak`}
            </Text>
            <Stack direction="row" align="center" gap="6px" style={{ color: 'var(--status-success-fg)' }}>
              <Icon name="check" size={14} />
              <Text variant="caption" style={{ color: 'inherit', fontWeight: 500 }}>
                {locale === 'en' ? 'Extraction complete' : 'Ekstraksi selesai'}
              </Text>
            </Stack>
          </Stack>
          <Stack direction="row" gap="8px">
            <Button size="lg" variant="secondary" onClick={onExpandToFull}>
              {locale === 'en' ? 'Close' : 'Tutup'}
            </Button>
            <Button
              size="lg"
              variant="primary"
              icon="folder"
              onClick={() => void revealInExplorer(firstDone)}
              data-testid="batch-extract-open-btn"
            >
              {t.extract.openFolder}
            </Button>
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
}
