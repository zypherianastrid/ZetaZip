import { useEffect, useRef, useState } from 'react';
import {
  ArchiveFormatIcon,
  Badge,
  Banner,
  Box,
  Button,
  CompressDoneBadge,
  Icon,
  IconButton,
  ProgressBar,
  ScrollArea,
  Stack,
  Text,
  useToastStore,
} from '@/ui';
import {
  cancelJob,
  createArchiveJobAndWait,
  type ArchiveFormatKind,
} from '@/ipc/archive';
import { copyTextToClipboard } from '@/ipc/dialog';
import { revealInExplorer } from '@/ipc/system';
import { closeAppWindow } from '@/ipc/window';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import {
  formatBytes,
  formatEta,
  formatExtension,
  formatSpeed,
  proposeOutputArchivePath,
  splitPathDirAndName,
} from '@/utils/format';

export interface QuickCompressViewProps {
  paths: string[];
  format: ArchiveFormatKind;
  onExpandToFull: () => void;
}

interface BatchItemState {
  sourcePath: string;
  targetArchive: string;
  jobId: string | null;
  donePath: string | null;
  error: ReturnType<typeof localizeError> | null;
}

function getFormatDisplayLabel(format: ArchiveFormatKind): string {
  switch (format) {
    case 'sevenZ':
      return '7-Zip (.7z)';
    case 'rar':
      return 'RAR5 (.rar)';
    case 'iso':
      return 'ISO 9660 (.iso)';
    case 'tarZst':
      return 'TAR.ZST';
    case 'tarGz':
      return 'TAR.GZ';
    case 'tarBz2':
      return 'TAR.BZ2';
    case 'tarXz':
      return 'TAR.XZ';
    default:
      return format.toUpperCase();
  }
}

export function QuickCompressView({
  paths,
  format,
  onExpandToFull,
}: QuickCompressViewProps) {
  const locale = useAppStore((s) => s.locale);
  const defaultPreset = useAppStore((s) => s.defaultPreset);
  const defaultThreads = useAppStore((s) => s.defaultThreads);
  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);
  const upsertEvent = useJobStore((s) => s.upsertEvent);
  const jobsMap = useJobStore((s) => s.jobs);

  const [itemsMap, setItemsMap] = useState<Record<string, BatchItemState>>({});
  const startedKeysRef = useRef<Set<string>>(new Set());
  const pendingQueueRef = useRef<
    Array<{
      key: string;
      sourcePath: string;
      targetArchive: string;
      level: number;
      method: 'store' | 'auto';
    }>
  >([]);
  const drainingRef = useRef(false);
  const configRef = useRef({ defaultThreads, format, locale, upsertEvent, pushToast });
  configRef.current = { defaultThreads, format, locale, upsertEvent, pushToast };

  useEffect(() => {
    if (paths.length === 0) return;

    const level =
      format === 'rar'
        ? 0
        : defaultPreset === 'fast'
          ? 2
          : defaultPreset === 'maximum'
            ? 9
            : 5;
    const method = format === 'rar' ? 'store' : 'auto';

    paths.forEach((sourcePath, idx) => {
      const key = `${format}:${sourcePath}`;
      if (startedKeysRef.current.has(key)) return;
      startedKeysRef.current.add(key);

      const targetArchive = proposeOutputArchivePath(sourcePath, format);
      setItemsMap((prev) => ({
        ...prev,
        [key]: {
          sourcePath,
          targetArchive,
          jobId: null,
          donePath: null,
          error: null,
        },
      }));

      if (!isTauriRuntime()) {
        const simId = `quick-compress-${Date.now()}-${idx}`;
        setItemsMap((prev) => ({
          ...prev,
          [key]: {
            sourcePath,
            targetArchive,
            jobId: simId,
            donePath: targetArchive,
            error: null,
          },
        }));
        upsertEvent({
          jobId: simId,
          kind: 'create',
          title: splitPathDirAndName(targetArchive).name,
          status: 'completed',
          percent: 100,
          processedBytes: 4096,
          totalBytes: 4096,
          speedBytesPerSec: 120 * 1024 * 1024,
          etaSeconds: 0,
          currentFile: null,
          outputPath: targetArchive,
          error: null,
        });
        return;
      }

      pendingQueueRef.current.push({
        key,
        sourcePath,
        targetArchive,
        level,
        method,
      });
    });

    if (!isTauriRuntime() || drainingRef.current || pendingQueueRef.current.length === 0) {
      return;
    }

    drainingRef.current = true;
    const drainQueue = async () => {
      try {
        while (pendingQueueRef.current.length > 0) {
          const item = pendingQueueRef.current.shift()!;
          const cfg = configRef.current;
          try {
            await createArchiveJobAndWait(
              {
                sources: [item.sourcePath],
                outputPath: item.targetArchive,
                format: cfg.format,
                level: item.level,
                method: item.method,
                threads: cfg.defaultThreads,
                includePatterns: [],
                excludePatterns: [],
                ignoreHidden: false,
                deleteSourceAfter: false,
                password: null,
                encryptFilenames: false,
                solidArchive: cfg.format === 'sevenZ',
                dictionarySizeMb: cfg.format === 'sevenZ' ? 16 : 0,
                splitVolumeBytes: 0,
              },
              (ev) => {
                configRef.current.upsertEvent(ev);
                if (ev.status === 'completed') {
                  const finalPath = ev.outputPath ?? item.targetArchive;
                  setItemsMap((prev) => ({
                    ...prev,
                    [item.key]: {
                      ...(prev[item.key] ?? {
                        sourcePath: item.sourcePath,
                        targetArchive: item.targetArchive,
                        jobId: ev.jobId,
                        error: null,
                      }),
                      donePath: finalPath,
                    },
                  }));
                } else if (ev.status === 'failed' && ev.error) {
                  const loc = localizeError(ev.error, configRef.current.locale);
                  setItemsMap((prev) => ({
                    ...prev,
                    [item.key]: {
                      ...(prev[item.key] ?? {
                        sourcePath: item.sourcePath,
                        targetArchive: item.targetArchive,
                        jobId: ev.jobId,
                        donePath: null,
                      }),
                      error: loc,
                    },
                  }));
                }
              },
              (jobId) => {
                setItemsMap((prev) => ({
                  ...prev,
                  [item.key]: {
                    ...(prev[item.key] ?? {
                      sourcePath: item.sourcePath,
                      targetArchive: item.targetArchive,
                      donePath: null,
                      error: null,
                    }),
                    jobId,
                  },
                }));
              }
            );
          } catch (err) {
            const loc = localizeError(err, cfg.locale);
            setItemsMap((prev) => ({
              ...prev,
              [item.key]: {
                ...(prev[item.key] ?? {
                  sourcePath: item.sourcePath,
                  targetArchive: item.targetArchive,
                  jobId: null,
                  donePath: null,
                }),
                error: loc,
              },
            }));
            cfg.pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        }
      } finally {
        drainingRef.current = false;
      }
    };

    void drainQueue();
  }, [paths, format, defaultPreset, defaultThreads, locale, upsertEvent, pushToast]);

  const ext = formatExtension(format);
  const formatLabel = getFormatDisplayLabel(format);
  const isBatch = paths.length > 1;
  const rows = paths.map((p) => {
    const key = `${format}:${p}`;
    return (
      itemsMap[key] ?? {
        sourcePath: p,
        targetArchive: proposeOutputArchivePath(p, format),
        jobId: null,
        donePath: null,
        error: null,
      }
    );
  });

  const doneCount = rows.filter((r) => Boolean(r.donePath)).length;
  const errorCount = rows.filter((r) => Boolean(r.error)).length;
  const firstDone = rows.find((r) => Boolean(r.donePath))?.donePath ?? null;
  const firstParent = firstDone ? splitPathDirAndName(firstDone).dir || firstDone : '';
  const singleRow = rows[0];
  const singleJob = singleRow?.jobId ? jobsMap[singleRow.jobId] : undefined;
  const singleRunning =
    singleJob?.status === 'running' ||
    singleJob?.status === 'queued' ||
    singleJob?.status === 'paused';
  const allDone = rows.length > 0 && doneCount === rows.length;
  const hasAnyError = errorCount > 0;
  const badgeState: 'running' | 'done' | 'error' = allDone
    ? 'done'
    : hasAnyError && !singleRunning && doneCount + errorCount === rows.length
      ? 'error'
      : 'running';

  const batchPercent = Math.round(
    rows.reduce(
      (sum, r) =>
        sum + (r.donePath ? 100 : r.jobId ? (jobsMap[r.jobId]?.percent ?? 0) : 0),
      0
    ) / Math.max(1, rows.length)
  );

  const presetLabel =
    format === 'rar'
      ? 'Store'
      : defaultPreset === 'fast'
        ? locale === 'en'
          ? 'Fast'
          : 'Cepat'
        : defaultPreset === 'maximum'
          ? locale === 'en'
            ? 'Maximum'
            : 'Maksimal'
          : locale === 'en'
            ? 'Balanced'
            : 'Seimbang';

  const handleClose = () => {
    if (isTauriRuntime()) {
      void closeAppWindow();
    } else {
      onExpandToFull();
    }
  };

  const singleArchiveName = singleRow
    ? splitPathDirAndName(singleRow.donePath ?? singleRow.targetArchive).name
    : '';
  const singleSourceName = singleRow ? splitPathDirAndName(singleRow.sourcePath).name : '';

  return (
    <Stack
      gap="14px"
      flex={1}
      style={{
        minHeight: 0,
        padding: '18px 22px 16px',
        backgroundColor: 'var(--zz-canvas)',
      }}
      data-testid="quick-compress-window"
    >
      {/* Header matching BatchExtractView & MiniArchiveView */}
      <Stack direction="row" align="center" justify="space-between" gap="12px" style={{ flex: 'none' }}>
        <Stack direction="row" align="center" gap="12px" style={{ minWidth: 0, flex: 1 }}>
          <CompressDoneBadge size={44} state={badgeState} />
          <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
            <Text
              as="h1"
              truncate
              style={{
                fontSize: '18px',
                fontWeight: 600,
                color: 'var(--zz-t1)',
                lineHeight: '24px',
              }}
            >
              {isBatch
                ? locale === 'en'
                  ? `Batch Compress (${paths.length} items) → .${ext}`
                  : `Batch Kompres (${paths.length} item) → .${ext}`
                : allDone
                  ? locale === 'en'
                    ? `Compressed to .${ext}`
                    : `Arsip .${ext} selesai`
                  : hasAnyError
                    ? locale === 'en'
                      ? 'Compression failed'
                      : 'Kompresi gagal'
                    : locale === 'en'
                      ? `Compressing to .${ext}`
                      : `Mengompres ke .${ext}`}
            </Text>
            <Text variant="caption" tone="muted" truncate style={{ fontSize: '13px' }}>
              {isBatch
                ? allDone
                  ? locale === 'en'
                    ? `All archives created · ${doneCount}/${paths.length} completed`
                    : `Semua arsip berhasil dibuat · ${doneCount}/${paths.length} selesai`
                  : locale === 'en'
                    ? `${doneCount}/${paths.length} separate archives ready`
                    : `${doneCount}/${paths.length} arsip terpisah selesai`
                : singleArchiveName || singleSourceName}
            </Text>
          </Stack>
        </Stack>
        <Button size="md" variant="secondary" icon="expand" onClick={onExpandToFull}>
          {locale === 'en' ? 'Full Window' : 'Tampilan Penuh'}
        </Button>
      </Stack>

      {/* Overall batch progress card (only for multi-item batch) */}
      {isBatch ? (
        <Box className="ap-card" style={{ padding: '12px 16px', flex: 'none' }}>
          <Stack gap="8px">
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
                ) : hasAnyError ? (
                  <Badge tone="danger">
                    {errorCount} {locale === 'en' ? 'failed' : 'gagal'}
                  </Badge>
                ) : null}
              </Stack>
              <Text
                variant="mono"
                tone={allDone ? 'success' : 'accent'}
                weight="semibold"
                style={{ fontSize: '14px', fontVariantNumeric: 'tabular-nums' }}
              >
                {batchPercent}%
              </Text>
            </Stack>
            <ProgressBar value={batchPercent} tone={allDone ? 'success' : 'accent'} />
            <Text variant="caption" tone="muted" truncate style={{ fontSize: '12px' }}>
              {locale === 'en'
                ? `${doneCount} archives created · Destination: ${firstParent || '—'}`
                : `${doneCount} arsip dibuat · Tujuan: ${firstParent || '—'}`}
            </Text>
          </Stack>
        </Box>
      ) : null}

      {/* Main Grouped Card */}
      {!isBatch && singleRow ? (
        <Box
          className="ap-card"
          style={{
            padding: 0,
            overflow: 'hidden',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Stack
            direction="row"
            align="center"
            justify="space-between"
            gap="8px"
            style={{
              padding: '10px 16px',
              borderBottom: '1px solid var(--zz-hair)',
              backgroundColor: 'var(--zz-side)',
              flex: 'none',
            }}
          >
            <Text weight="semibold" style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
              {locale === 'en' ? 'Output archive' : 'Arsip tujuan'}
            </Text>
            <Badge
              tone={singleRow.donePath ? 'success' : singleRow.error ? 'danger' : 'running'}
            >
              {singleRow.donePath ? <Icon name="check" size={12} /> : null}
              {singleRow.donePath
                ? locale === 'en'
                  ? 'Done'
                  : 'Selesai'
                : singleRow.error
                  ? locale === 'en'
                    ? 'Failed'
                    : 'Gagal'
                  : locale === 'en'
                    ? 'Compressing…'
                    : 'Mengompres…'}
            </Badge>
          </Stack>

          <Stack
            gap="14px"
            justify="space-between"
            flex={1}
            style={{ padding: '16px', minHeight: 0 }}
          >
            <Stack gap="12px">
              <Stack direction="row" align="center" gap="12px">
                <ArchiveFormatIcon format={format} size={40} />
                <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
                  <Text
                    weight="semibold"
                    truncate
                    style={{ fontSize: '14px', color: 'var(--zz-t1)' }}
                  >
                    {singleArchiveName}
                  </Text>
                  <Text
                    variant="mono"
                    tone="muted"
                    truncate
                    style={{ fontSize: '12px' }}
                  >
                    {singleRow.donePath ?? singleRow.targetArchive}
                  </Text>
                </Stack>
                <IconButton
                  icon="copy"
                  size="sm"
                  label={locale === 'en' ? 'Copy archive path' : 'Salin path arsip'}
                  onClick={() => {
                    const pathToCopy = singleRow.donePath ?? singleRow.targetArchive;
                    void copyTextToClipboard(pathToCopy);
                    pushToast({
                      tone: 'info',
                      title: locale === 'en' ? 'Path copied' : 'Path disalin',
                      description: pathToCopy,
                    });
                  }}
                  style={{
                    width: '32px',
                    height: '32px',
                    border: '1px solid var(--zz-btn-sec-border)',
                    backgroundColor: 'var(--zz-btn-sec-bg)',
                  }}
                />
              </Stack>

              {singleRunning && singleJob ? (
                <Stack gap="6px">
                  <Stack direction="row" justify="space-between" align="center" gap="8px">
                    <Text variant="caption" tone="muted" truncate style={{ flex: 1 }}>
                      {singleJob.currentFile ?? singleJob.title}
                    </Text>
                    <Text
                      variant="mono"
                      tone="muted"
                      style={{ fontSize: '12px', fontVariantNumeric: 'tabular-nums', flex: 'none' }}
                    >
                      {Math.round(singleJob.percent)}% · {formatSpeed(singleJob.speedBytesPerSec, locale)} · ETA{' '}
                      {formatEta(singleJob.etaSeconds)}
                    </Text>
                  </Stack>
                  <Stack direction="row" align="center" gap="8px">
                    <Box style={{ flex: 1 }}>
                      <ProgressBar value={singleJob.percent} />
                    </Box>
                    <IconButton
                      icon="close"
                      variant="danger"
                      size="sm"
                      label={t.create.cancel}
                      onClick={() => void cancelJob(singleJob.jobId)}
                      style={{
                        width: '28px',
                        height: '28px',
                        border: '1px solid var(--zz-btn-sec-border)',
                        backgroundColor: 'var(--zz-btn-sec-bg)',
                      }}
                    />
                  </Stack>
                </Stack>
              ) : null}

              {singleRow.error ? (
                <Banner
                  tone="danger"
                  title={singleRow.error.title}
                  description={`${singleRow.error.description} ${singleRow.error.suggestion}`}
                />
              ) : null}
            </Stack>

            {/* Clean Metadata Summary Strip */}
            <Box
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: '12px',
                paddingTop: '12px',
                borderTop: '1px solid var(--zz-row-divider)',
              }}
            >
              <Stack gap="2px" style={{ minWidth: 0 }}>
                <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
                  {locale === 'en' ? 'Format' : 'Format'}
                </Text>
                <Text weight="medium" truncate style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
                  {formatLabel}
                </Text>
              </Stack>
              <Stack gap="2px" style={{ minWidth: 0 }}>
                <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
                  {locale === 'en' ? 'Preset' : 'Preset'}
                </Text>
                <Text weight="medium" truncate style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
                  {presetLabel}
                </Text>
              </Stack>
              <Stack gap="2px" style={{ minWidth: 0 }}>
                <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
                  {singleJob && singleJob.totalBytes > 0
                    ? locale === 'en'
                      ? 'Input size'
                      : 'Ukuran sumber'
                    : locale === 'en'
                      ? 'Source'
                      : 'Sumber'}
                </Text>
                <Text
                  variant={singleJob && singleJob.totalBytes > 0 ? 'mono' : 'body'}
                  weight="medium"
                  truncate
                  style={{ fontSize: '13px', color: 'var(--zz-t1)' }}
                >
                  {singleJob && singleJob.totalBytes > 0
                    ? formatBytes(singleJob.totalBytes, locale)
                    : singleSourceName}
                </Text>
              </Stack>
            </Box>
          </Stack>
        </Box>
      ) : (
        <Box
          className="ap-card"
          style={{
            padding: 0,
            overflow: 'hidden',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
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
              {locale === 'en' ? 'Compressed Items' : 'Item Dikompres'}
            </Text>
            <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
              {`${paths.length} ${locale === 'en' ? 'items' : 'item'}`}
            </Text>
          </Stack>

          <ScrollArea style={{ flex: 1, minHeight: 0 }}>
            <Stack gap="0">
              {rows.map((row, idx) => {
                const job = row.jobId ? jobsMap[row.jobId] : undefined;
                const running =
                  job?.status === 'running' ||
                  job?.status === 'queued' ||
                  job?.status === 'paused';
                const targetPath = row.donePath ?? row.targetArchive;
                return (
                  <Box
                    key={row.sourcePath}
                    data-testid={`quick-compress-row-${idx}`}
                    style={{
                      padding: '10px 16px',
                      borderTop: idx > 0 ? '1px solid var(--zz-row-divider)' : undefined,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <Stack direction="row" align="center" gap="12px">
                      <ArchiveFormatIcon format={format} size={32} />
                      <Stack flex={1} gap="2px" style={{ minWidth: 0 }}>
                        <Text
                          weight="semibold"
                          truncate
                          style={{ fontSize: '13px', color: 'var(--zz-t1)', lineHeight: '18px' }}
                        >
                          {splitPathDirAndName(targetPath).name}
                        </Text>
                        <Text
                          variant="mono"
                          tone="muted"
                          truncate
                          style={{ fontSize: '12px', lineHeight: '16px' }}
                        >
                          → {targetPath}
                        </Text>
                      </Stack>
                      <Badge tone={row.donePath ? 'success' : row.error ? 'danger' : 'running'}>
                        {row.donePath ? <Icon name="check" size={12} /> : null}
                        {row.donePath
                          ? locale === 'en'
                            ? 'Done'
                            : 'Selesai'
                          : row.error
                            ? locale === 'en'
                              ? 'Failed'
                              : 'Gagal'
                            : `${Math.round(job?.percent ?? 0)}%`}
                      </Badge>
                      {row.donePath ? (
                        <IconButton
                          icon="folder"
                          label={t.create.openFolder}
                          size="sm"
                          onClick={() => void revealInExplorer(row.donePath!)}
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
      )}

      {/* Docked Footer matching BatchExtractView */}
      <Stack
        direction="row"
        align="center"
        justify="space-between"
        gap="12px"
        style={{ paddingTop: '2px', flex: 'none' }}
      >
        <Stack gap="2px" style={{ minWidth: 0 }}>
          <Text variant="caption" style={{ color: 'var(--zz-t1)', fontWeight: 500 }}>
            {locale === 'en'
              ? `${doneCount}/${paths.length} ${paths.length === 1 ? 'archive' : 'archives'} created`
              : `${doneCount}/${paths.length} arsip selesai`}
          </Text>
          {allDone ? (
            <Stack
              direction="row"
              align="center"
              gap="6px"
              style={{ color: 'var(--status-success-fg)' }}
            >
              <Icon name="check" size={14} />
              <Text variant="caption" style={{ color: 'inherit', fontWeight: 500 }}>
                {locale === 'en' ? 'Compression complete' : 'Kompresi selesai'}
              </Text>
            </Stack>
          ) : hasAnyError && !singleRunning ? (
            <Stack
              direction="row"
              align="center"
              gap="6px"
              style={{ color: 'var(--status-danger-fg)' }}
            >
              <Icon name="error" size={14} />
              <Text variant="caption" style={{ color: 'inherit', fontWeight: 500 }}>
                {locale === 'en' ? 'Finished with errors' : 'Selesai dengan kendala'}
              </Text>
            </Stack>
          ) : (
            <Text variant="caption" tone="muted">
              {locale === 'en' ? 'Processing archive…' : 'Memproses arsip…'}
            </Text>
          )}
        </Stack>

        <Stack direction="row" gap="8px" style={{ flex: 'none' }}>
          <Button size="lg" variant="secondary" onClick={handleClose}>
            {locale === 'en' ? 'Close' : 'Tutup'}
          </Button>
          {firstDone ? (
            <Button
              size="lg"
              variant="primary"
              icon="folder"
              onClick={() => void revealInExplorer(firstDone)}
              data-testid="quick-compress-open-btn"
            >
              {t.create.openFolder}
            </Button>
          ) : null}
        </Stack>
      </Stack>
    </Stack>
  );
}
