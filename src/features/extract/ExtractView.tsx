import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Banner,
  Box,
  Button,
  DropZone,
  ExtractDropArtwork,
  Icon,
  IconButton,
  Modal,
  NumberField,
  PasswordField,
  PathField,
  ProgressBar,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  useToastStore,
} from '@/ui';
import {
  cancelJob,
  extractArchiveJob,
  extractArchiveJobAndWait,
  listArchive,
  pauseJob,
  resumeJob,
  type ArchiveEntryInfo,
  type ConflictPolicy,
} from '@/ipc/archive';
import { copyTextToClipboard, pickFilesDialog } from '@/ipc/dialog';
import { revealInExplorer } from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import {
  ARCHIVE_PICKER_EXTENSIONS,
  formatBytes,
  formatEta,
  formatSpeed,
  proposeExtractFolder,
  splitPathDirAndName,
} from '@/utils/format';

type ExtractMode = 'smart' | 'archiveFolder' | 'here' | 'custom';

export interface ExtractViewProps {
  active?: boolean;
  externalArchivePath?: string | null;
  externalArchivePaths?: string[];
  externalExtractMode?: 'smart' | 'here' | 'archiveFolder';
  onConsumeExternalArchive?: () => void;
  onOpenInBrowse?: (archivePath: string) => void;
}

export function ExtractView({
  active = true,
  externalArchivePath,
  externalArchivePaths,
  externalExtractMode,
  onConsumeExternalArchive,
  onOpenInBrowse,
}: ExtractViewProps) {
  const locale = useAppStore((s) => s.locale);
  const defaultExtractDir = useAppStore((s) => s.defaultExtractDir);
  const defaultConflictPolicy = useAppStore((s) => s.defaultConflictPolicy);
  const eliminateDupRootDefault = useAppStore((s) => s.eliminateDupRoot);
  const preserveZoneIdDefault = useAppStore((s) => s.preserveZoneId);
  const progressiveDeleteDefault = useAppStore((s) => s.progressiveDeleteArchive);
  const openFolderAfterExtractDefault = useAppStore((s) => s.openFolderAfterExtract);
  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);
  const upsertEvent = useJobStore((s) => s.upsertEvent);
  const jobsMap = useJobStore((s) => s.jobs);

  const [batchArchives, setBatchArchives] = useState<string[]>([]);
  const [batchStatus, setBatchStatus] = useState<Record<string, 'queued' | 'running' | 'done' | 'failed'>>({});
  const [archivePath, setArchivePath] = useState('');
  const [archiveSize, setArchiveSize] = useState(0);
  const [entriesPreview, setEntriesPreview] = useState<ArchiveEntryInfo[]>([]);
  const [mode, setMode] = useState<ExtractMode>(
    defaultExtractDir ? 'custom' : 'archiveFolder'
  );
  const [customDir, setCustomDir] = useState(defaultExtractDir);
  const [destDir, setDestDir] = useState('');

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>(defaultConflictPolicy);
  const [preserveTimestamps, setPreserveTimestamps] = useState(true);
  const [eliminateDupRoot, setEliminateDupRoot] = useState(eliminateDupRootDefault);
  const [preserveZoneId, setPreserveZoneId] = useState(preserveZoneIdDefault);
  const [openFolderAfter, setOpenFolderAfter] = useState(openFolderAfterExtractDefault);
  const [progressiveDeleteArchive, setProgressiveDeleteArchive] = useState(progressiveDeleteDefault);
  const [maxRatio, setMaxRatio] = useState(100);

  useEffect(() => {
    setProgressiveDeleteArchive(progressiveDeleteDefault);
  }, [progressiveDeleteDefault]);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [doneDir, setDoneDir] = useState<string | null>(null);
  const [jobError, setJobError] = useState<ReturnType<typeof localizeError> | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);

  const activeJob = activeJobId ? jobsMap[activeJobId] : undefined;
  const isRunning =
    activeJob?.status === 'running' ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'paused';

  const loadArchive = useCallback(
    async (path: string, sizeHint = 0) => {
      setArchivePath(path);
      setArchiveSize(sizeHint);
      setDoneDir(null);
      setJobError(null);
      setDestDir(proposeExtractFolder(path, mode === 'smart' ? 'here' : mode, customDir));

      if (!isTauriRuntime()) {
        if (path.toLowerCase().includes('installer')) {
          setEntriesPreview([
            {
              path: 'setup-assistant.exe',
              name: 'setup-assistant.exe',
              isDir: false,
              size: 4096,
              compressedSize: 2048,
              ratioPercent: 50,
              modifiedTimestamp: null,
              crc32: null,
              encrypted: false,
              method: 'Deflated',
            },
          ]);
        } else {
          setEntriesPreview([]);
        }
        return;
      }

      try {
        const list = await listArchive(path);
        setEntriesPreview(list);
      } catch (err) {
        if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'WRONG_PASSWORD') {
          setPasswordError(undefined);
          setPasswordModalOpen(true);
          return;
        }
        const loc = localizeError(err, locale);
        setJobError(loc);
      }
    },
    [mode, customDir, locale]
  );

  const loadBatchArchives = useCallback(
    async (paths: string[], sizes?: number[]) => {
      const unique = Array.from(new Set(paths.filter(Boolean)));
      if (unique.length === 0) return;
      if (unique.length === 1) {
        setBatchArchives([]);
        setBatchStatus({});
        await loadArchive(unique[0]!, sizes?.[0] ?? 0);
        return;
      }
      setBatchArchives(unique);
      setBatchStatus(Object.fromEntries(unique.map((p) => [p, 'queued'] as const)));
      setArchivePath(unique[0]!);
      setArchiveSize(sizes?.reduce((a, b) => a + b, 0) ?? 0);
      setEntriesPreview([]);
      setDoneDir(null);
      setJobError(null);
      setDestDir(
        mode === 'custom' && customDir
          ? customDir
          : proposeExtractFolder(unique[0]!, 'here', customDir)
      );
    },
    [loadArchive, mode, customDir]
  );

  useEffect(() => {
    if (externalArchivePaths && externalArchivePaths.length > 1) {
      if (externalExtractMode) {
        setMode(externalExtractMode);
      }
      void loadBatchArchives(externalArchivePaths);
      onConsumeExternalArchive?.();
    } else if (externalArchivePath) {
      if (externalExtractMode) {
        setMode(externalExtractMode);
      }
      setBatchArchives([]);
      setBatchStatus({});
      void loadArchive(externalArchivePath);
      onConsumeExternalArchive?.();
    }
  }, [
    externalArchivePath,
    externalArchivePaths,
    externalExtractMode,
    loadArchive,
    loadBatchArchives,
    onConsumeExternalArchive,
  ]);

  useEffect(() => {
    if (archivePath) {
      setDestDir(proposeExtractFolder(archivePath, mode === 'smart' ? 'here' : mode, customDir));
    }
  }, [archivePath, mode, customDir]);

  const handlePickArchive = async () => {
    const picked = await pickFilesDialog({
      multiple: true,
      directory: false,
      title: t.extract.pickArchive,
      filters: [
        {
          name: 'Archives',
          extensions: ARCHIVE_PICKER_EXTENSIONS,
        },
      ],
    });
    if (picked.length > 0) {
      await loadBatchArchives(picked);
    }
  };

  const handlePickDestFolder = async () => {
    const picked = await pickFilesDialog({
      multiple: false,
      directory: true,
      title: t.extract.destinationLabel,
    });
    if (picked[0]) {
      setMode('custom');
      setCustomDir(picked[0]);
      setDestDir(picked[0]);
    }
  };

  const handleStartExtract = async (overridePassword?: string) => {
    if (!archivePath) return;
    setJobError(null);
    setDoneDir(null);

    if (batchArchives.length > 1) {
      let lastDir = destDir.trim() || proposeExtractFolder(batchArchives[0]!, 'here', customDir);
      let completedCount = 0;

      for (const itemPath of batchArchives) {
        const perTargetDir =
          mode === 'custom' && (destDir.trim() || customDir.trim())
            ? `${(destDir.trim() || customDir.trim()).replace(/[\\/]+$/, '')}\\${splitPathDirAndName(itemPath).name.replace(/\.[^.]+$/, '')}`
            : proposeExtractFolder(itemPath, mode === 'smart' ? 'here' : mode, customDir);
        lastDir = perTargetDir;
        setBatchStatus((prev) => ({ ...prev, [itemPath]: 'running' }));

        if (!isTauriRuntime()) {
          const simId = `sim-batch-extract-${Date.now()}-${completedCount}`;
          upsertEvent({
            jobId: simId,
            kind: 'extract',
            title: splitPathDirAndName(itemPath).name,
            status: 'completed',
            percent: 100,
            processedBytes: 2048,
            totalBytes: 2048,
            speedBytesPerSec: 128 * 1024 * 1024,
            etaSeconds: 0,
            currentFile: null,
            outputPath: perTargetDir,
            error: null,
          });
          setBatchStatus((prev) => ({ ...prev, [itemPath]: 'done' }));
          completedCount += 1;
          continue;
        }

        try {
          const { terminalEvent } = await extractArchiveJobAndWait(
            {
              archivePath: itemPath,
              outputDir: perTargetDir,
              selectedEntries: null,
              conflictPolicy,
              preserveTimestamps,
              limits: {
                maxEntries: 100_000,
                maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
                maxCompressionRatio: maxRatio,
              },
              password: (overridePassword ?? passwordInput) || null,
              smartExtract: mode === 'smart',
              eliminateDupRoot,
              preserveZoneId,
              progressiveDeleteArchive,
            },
            (ev) => {
              upsertEvent(ev);
              if (ev.status === 'completed') {
                setBatchStatus((prev) => ({ ...prev, [itemPath]: 'done' }));
                if (ev.outputPath) {
                  lastDir = ev.outputPath;
                }
              } else if (ev.status === 'failed' || ev.status === 'cancelled') {
                setBatchStatus((prev) => ({ ...prev, [itemPath]: 'failed' }));
              }
            },
            (jobId) => {
              setActiveJobId(jobId);
            }
          );
          if (terminalEvent.status === 'completed') {
            completedCount += 1;
          } else if (terminalEvent.status === 'failed' && terminalEvent.error) {
            const loc = localizeError(terminalEvent.error, locale);
            setJobError(loc);
          } else if (terminalEvent.status === 'cancelled') {
            break;
          }
        } catch (err) {
          setBatchStatus((prev) => ({ ...prev, [itemPath]: 'failed' }));
          const loc = localizeError(err, locale);
          setJobError(loc);
        }
      }

      setActiveJobId(null);
      if (completedCount > 0) {
        setDoneDir(lastDir);
        if (openFolderAfter) {
          void revealInExplorer(lastDir);
        }
        pushToast({
          tone: 'success',
          title: t.extract.doneTitle,
          description: `${completedCount}/${batchArchives.length} arsip`,
        });
      }
      return;
    }

    const targetDir =
      destDir.trim() ||
      proposeExtractFolder(archivePath, mode === 'smart' ? 'here' : mode, customDir);
    const activePw = overridePassword ?? passwordInput;

    if (!isTauriRuntime()) {
      if (archivePath.toLowerCase().includes('encrypted') && !activePw) {
        setPasswordError(undefined);
        setPasswordModalOpen(true);
        return;
      }
      setPasswordInput('');
      const simId = `sim-extract-${Date.now()}`;
      setActiveJobId(simId);
      upsertEvent({
        jobId: simId,
        kind: 'extract',
        title: splitPathDirAndName(archivePath).name,
        status: 'running',
        percent: 45,
        processedBytes: Math.max(archiveSize, 1024),
        totalBytes: Math.max(archiveSize * 2, 2048),
        speedBytesPerSec: 112 * 1024 * 1024,
        etaSeconds: 1,
        currentFile: 'assets/logo-primer.svg',
        outputPath: null,
        error: null,
      });
      window.setTimeout(() => {
        upsertEvent({
          jobId: simId,
          kind: 'extract',
          title: splitPathDirAndName(archivePath).name,
          status: 'completed',
          percent: 100,
          processedBytes: Math.max(archiveSize * 2, 2048),
          totalBytes: Math.max(archiveSize * 2, 2048),
          speedBytesPerSec: 120 * 1024 * 1024,
          etaSeconds: 0,
          currentFile: null,
          outputPath: targetDir,
          error: null,
        });
        setDoneDir(targetDir);
        pushToast({
          tone: 'success',
          title: t.extract.doneTitle,
          description: targetDir,
        });
      }, 200);
      return;
    }

    try {
      const id = await extractArchiveJob(
        {
          archivePath,
          outputDir: targetDir,
          selectedEntries: null,
          conflictPolicy,
          preserveTimestamps,
          limits: {
            maxEntries: 100_000,
            maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
            maxCompressionRatio: maxRatio,
          },
          password: activePw || null,
          smartExtract: mode === 'smart',
          eliminateDupRoot,
          preserveZoneId,
          progressiveDeleteArchive,
        },
        (ev) => {
          upsertEvent(ev);
          if (ev.status === 'completed') {
            setPasswordInput('');
            const finalDir = ev.outputPath ?? targetDir;
            setDoneDir(finalDir);
            if (activePw && entriesPreview.length === 0) {
              void listArchive(archivePath, undefined, activePw)
                .then(setEntriesPreview)
                .catch(() => {});
            }
            if (openFolderAfter) {
              void revealInExplorer(finalDir);
            }
            pushToast({
              tone: 'success',
              title: t.extract.doneTitle,
              description: finalDir,
            });
          } else if (ev.status === 'failed' && ev.error) {
            if (ev.error.code === 'WRONG_PASSWORD') {
              const loc = localizeError(ev.error, locale);
              setPasswordError(activePw ? loc.description : undefined);
              setPasswordModalOpen(true);
              return;
            }
            const loc = localizeError(ev.error, locale);
            setJobError(loc);
            pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        }
      );
      setActiveJobId(id);
    } catch (err) {
      const loc = localizeError(err, locale);
      setJobError(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  useEffect(() => {
    if (!active || !archivePath || isRunning || doneDir) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (passwordModalOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleStartExtract();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <Stack gap="0" flex={1} style={{ minHeight: 0 }} data-testid="extract-view">
      <Stack gap="4px" className="zz-page-header">
        <Text as="h1" variant="h1">
          {t.extract.title}
        </Text>
        <Text tone="muted">{t.extract.subtitle}</Text>
      </Stack>

      {jobError ? (
        <Box style={{ padding: '12px 24px 0' }}>
          <Banner
            tone="danger"
            title={jobError.title}
            description={`${jobError.description} ${jobError.suggestion}`}
            onDismiss={() => setJobError(null)}
          />
        </Box>
      ) : null}

      <Box className="ap-create-split">
        {/* Left Card: Huge lavender dashed dropzone or selected archive list */}
        <Box
          className="ap-card"
          style={{
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          {!archivePath ? (
            <>
              <Box
                role="button"
                tabIndex={0}
                data-testid="extract-dropzone"
                onClick={() => void handlePickArchive()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handlePickArchive();
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const files = Array.from(e.dataTransfer.files);
                  if (files.length > 1) {
                    void loadBatchArchives(
                      files.map((f) => f.name),
                      files.map((f) => f.size)
                    );
                  } else if (files[0]) {
                    setBatchArchives([]);
                    setBatchStatus({});
                    void loadArchive(files[0].name, files[0].size);
                  }
                }}
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '12px',
                  padding: '28px 24px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--zz-dropzone-bg)',
                  border: '1.5px dashed var(--zz-dropzone-border)',
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
              >
                <ExtractDropArtwork size={116} />
                <Stack gap="4px" align="center" data-testid="extract-empty-state">
                  <Text
                    as="h2"
                    style={{ fontSize: '18px', fontWeight: 600, color: 'var(--zz-t1)', lineHeight: '24px' }}
                  >
                    {locale === 'en' ? 'Drag & drop an archive file here' : t.extract.dropLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {locale === 'en' ? 'or browse files on your computer' : 'atau pilih file dari komputer Anda'}
                  </Text>
                </Stack>
                <Button
                  size="md"
                  variant="primary"
                  icon="plus"
                  onClick={() => void handlePickArchive()}
                  data-testid="extract-pick-btn"
                  style={{ height: '36px', padding: '0 18px', marginTop: '4px' }}
                >
                  {locale === 'en' ? 'Choose archive' : t.extract.pickArchive}
                </Button>
              </Box>

              <Stack
                direction="row"
                align="center"
                justify="space-between"
                gap="12px"
                wrap="wrap"
                style={{ padding: '4px 2px 0', flex: 'none' }}
              >
                <Stack direction="row" align="center" gap="6px" style={{ color: 'var(--zz-t3)' }}>
                  <Icon name="file-text" size={14} />
                  <Text variant="caption" style={{ color: 'inherit', fontSize: '12px' }}>
                    {locale === 'en' ? 'No archive selected' : 'Belum ada arsip dipilih'}
                  </Text>
                </Stack>
                <Box className="ap-format-chips" style={{ marginTop: 0 }} aria-hidden="true">
                  {['ZIP', '7Z', 'RAR', 'TAR', 'GZ', 'ZST', 'LZ4', 'ISO'].map((fmt) => (
                    <Box
                      as="span"
                      key={fmt}
                      className="ap-format-chip"
                      style={{ padding: '2px 7px', fontSize: '11px' }}
                    >
                      {fmt}
                    </Box>
                  ))}
                </Box>
              </Stack>
            </>
          ) : (
            <>
              <DropZone
                label={t.extract.dropLabel}
                actionLabel={t.extract.pickArchive}
                data-testid="extract-dropzone"
                onActivate={() => void handlePickArchive()}
                onFilesDropped={(files) => {
                  if (files.length > 1) {
                    void loadBatchArchives(
                      files.map((f) => f.name),
                      files.map((f) => f.size)
                    );
                  } else if (files[0]) {
                    setBatchArchives([]);
                    setBatchStatus({});
                    void loadArchive(files[0].name, files[0].size);
                  }
                }}
              />

              <ScrollArea style={{ flex: 1, minHeight: 0 }}>
                <Stack gap="14px" style={{ paddingRight: '6px' }}>
                  {batchArchives.length > 1 ? (
                    <Stack gap="6px" data-testid="extract-batch-list">
                      <Text variant="caption" tone="muted">
                        {locale === 'en'
                          ? `Batch extraction (${batchArchives.length} archives selected)`
                          : `Batch ekstrak (${batchArchives.length} arsip dipilih)`}
                      </Text>
                      {batchArchives.map((bp, bIdx) => {
                        const st = batchStatus[bp] ?? 'queued';
                        return (
                          <Box key={bp} className="ap-file-row" data-testid={`extract-batch-row-${bIdx}`}>
                            <Box className="ap-file-icon" aria-hidden="true">
                              <Icon name="archive" size={18} />
                            </Box>
                            <Stack flex={1} gap="2px" style={{ minWidth: 0 }}>
                              <Text weight="semibold" truncate>
                                {splitPathDirAndName(bp).name}
                              </Text>
                              <Text variant="caption" tone="muted" truncate>
                                {bp}
                              </Text>
                            </Stack>
                            <Badge
                              tone={
                                st === 'done'
                                  ? 'success'
                                  : st === 'failed'
                                    ? 'danger'
                                    : st === 'running'
                                      ? 'running'
                                      : 'waiting'
                              }
                            >
                              {st === 'done'
                                ? 'Selesai'
                                : st === 'failed'
                                  ? 'Gagal'
                                  : st === 'running'
                                    ? 'Berjalan'
                                    : 'Siap'}
                            </Badge>
                            <IconButton
                              icon="close"
                              label="Hapus dari batch"
                              size="sm"
                              onClick={() => {
                                const remaining = batchArchives.filter((x) => x !== bp);
                                void loadBatchArchives(remaining);
                              }}
                            />
                          </Box>
                        );
                      })}
                    </Stack>
                  ) : (
                    <Box className="ap-file-row" data-testid="extract-selected-card">
                      <Box className="ap-file-icon" aria-hidden="true">
                        <Icon name="archive" size={18} />
                      </Box>
                      <Stack flex={1} gap="2px" style={{ minWidth: 0 }}>
                        <Text weight="semibold" truncate>
                          {splitPathDirAndName(archivePath).name}
                        </Text>
                        <Text variant="caption" tone="muted" truncate>
                          {entriesPreview.length > 0
                            ? `${entriesPreview.length} ${t.extract.entriesCount}`
                            : archivePath}
                        </Text>
                      </Stack>
                      <Stack direction="row" align="center" gap="8px">
                        {archiveSize > 0 ? (
                          <Text variant="mono" tone="muted">
                            {formatBytes(archiveSize, locale)}
                          </Text>
                        ) : null}
                        {onOpenInBrowse ? (
                          <Button
                            size="sm"
                            icon="eye"
                            onClick={() => onOpenInBrowse(archivePath)}
                            data-testid="extract-browse-btn"
                          >
                            {locale === 'en' ? 'Inspect' : 'Jelajahi isi'}
                          </Button>
                        ) : null}
                        <IconButton
                          icon="close"
                          label="Ganti arsip"
                          size="sm"
                          onClick={() => {
                            setArchivePath('');
                            setBatchArchives([]);
                            setEntriesPreview([]);
                            setDoneDir(null);
                          }}
                        />
                      </Stack>
                    </Box>
                  )}

                  <Stack gap="8px">
                    <Text variant="caption" tone="muted" weight="medium">
                      {t.extract.modeLabel}
                    </Text>
                    <SegmentedControl
                      value={mode}
                      onChange={setMode}
                      data-testid="extract-mode"
                      options={[
                        { value: 'smart', label: t.extract.modeSmart, icon: 'sparkles' },
                        { value: 'archiveFolder', label: t.extract.modeArchiveFolder, icon: 'archive' },
                        { value: 'here', label: t.extract.modeHere, icon: 'place' },
                        { value: 'custom', label: t.extract.modeCustom, icon: 'folder-plus' },
                      ]}
                    />
                  </Stack>
                </Stack>
              </ScrollArea>
            </>
          )}
        </Box>

        {/* Right Card: Always-visible Extraction Settings sub-cards */}
        <Box
          className="ap-card"
          style={{
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <ScrollArea style={{ flex: 1, marginRight: '-10px' }}>
            <Stack gap="12px" style={{ paddingRight: '14px' }}>
              <Stack direction="row" align="center" gap="8px">
                <Icon name="gear" size={16} style={{ color: 'var(--zz-t2)' }} />
                <Text variant="title" weight="semibold" style={{ color: 'var(--zz-t1)' }}>
                  {locale === 'en' ? 'Extraction Settings' : 'Pengaturan Ekstrak'}
                </Text>
              </Stack>

              {/* Sub-card: Destination */}
              <Box className="zz-subcard">
                <Stack gap="10px">
                  <Text variant="caption" weight="semibold" style={{ color: 'var(--zz-t1)' }}>
                    {locale === 'en' ? 'Destination' : 'Tujuan'}
                  </Text>
                  <PathField
                    label={locale === 'en' ? 'Extract to:' : 'Ekstrak ke:'}
                    value={destDir}
                    placeholder="D:\Downloads\"
                    leadingIcon="folder"
                    separateBrowseButton
                    browseLabel="Browse..."
                    onChange={(next) => {
                      setMode('custom');
                      setCustomDir(next);
                      setDestDir(next);
                    }}
                    onBrowse={() => void handlePickDestFolder()}
                    data-testid="extract-dest-path"
                  />
                  <Switch
                    checked={mode === 'archiveFolder'}
                    onChange={(checked) => setMode(checked ? 'archiveFolder' : 'here')}
                    label={locale === 'en' ? 'Create folder named after archive' : 'Buat folder sesuai nama arsip'}
                  />
                </Stack>
              </Box>

              {/* Sub-card: Options */}
              <Box className="zz-subcard">
                <Stack gap="10px">
                  <Text variant="caption" weight="semibold" style={{ color: 'var(--zz-t1)' }}>
                    {locale === 'en' ? 'Options' : 'Opsi'}
                  </Text>
                  <Switch
                    checked={openFolderAfter}
                    onChange={setOpenFolderAfter}
                    label={locale === 'en' ? 'Open folder when finished' : 'Buka folder setelah selesai'}
                  />
                  <Switch
                    checked={progressiveDeleteArchive}
                    onChange={setProgressiveDeleteArchive}
                    label={
                      locale === 'en'
                        ? 'Delete archive progressively while extracting'
                        : 'Hapus arsip bertahap saat ekstraksi'
                    }
                    data-testid="extract-progressive-delete"
                  />
                  <Select
                    label={locale === 'en' ? 'Overwrite existing files' : 'Jika file sudah ada'}
                    value={conflictPolicy}
                    onChange={setConflictPolicy}
                    options={[
                      { value: 'ask', label: locale === 'en' ? 'Ask before overwriting' : t.extract.conflictAsk },
                      { value: 'rename', label: t.extract.conflictRename },
                      { value: 'overwrite', label: t.extract.conflictOverwrite },
                      { value: 'skip', label: t.extract.conflictSkip },
                    ]}
                  />
                </Stack>
              </Box>

              {/* Sub-card: Security */}
              <Box className="zz-subcard">
                <Stack gap="8px">
                  <Text variant="caption" weight="semibold" style={{ color: 'var(--zz-t1)' }}>
                    {locale === 'en' ? 'Security' : 'Keamanan'}
                  </Text>
                  <Stack direction="row" justify="space-between" align="center">
                    <Text variant="caption" tone="muted">
                      {locale === 'en' ? 'Password (if encrypted)' : 'Password (jika terenkripsi)'}
                    </Text>
                    <Text variant="caption" tone="muted" style={{ fontSize: '11px' }}>
                      {locale === 'en' ? '(Optional)' : '(Opsional)'}
                    </Text>
                  </Stack>
                  <PasswordField
                    value={passwordInput}
                    onChange={setPasswordInput}
                    showStrengthMeter={false}
                    data-testid="extract-inline-password"
                  />
                </Stack>
              </Box>

              {/* Sub-card: Advanced */}
              <Box className="zz-subcard" style={{ padding: '10px 14px' }}>
                <Stack gap="8px">
                  <Text variant="caption" weight="semibold" style={{ color: 'var(--zz-t1)' }}>
                    {t.extract.advancedToggle}
                  </Text>
                  <Box
                    role="button"
                    tabIndex={0}
                    aria-expanded={advancedOpen}
                    data-testid="extract-advanced-toggle"
                    onClick={() => setAdvancedOpen((v) => !v)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setAdvancedOpen((v) => !v);
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      padding: '2px 0',
                    }}
                  >
                    <Text variant="caption" tone="muted">
                      {locale === 'en'
                        ? 'Advanced options (Threads, file filters)'
                        : 'Opsi lanjutan (Thread, filter file)'}
                    </Text>
                    <Icon
                      name="chevron-down"
                      size={15}
                      className="ap-advanced-chevron"
                      data-open={advancedOpen ? 'true' : 'false'}
                    />
                  </Box>

                  {advancedOpen ? (
                    <Stack gap="10px" style={{ paddingTop: '8px', borderTop: '1px solid var(--zz-row-divider)' }} data-testid="extract-advanced-panel">
                      <Switch
                        checked={preserveTimestamps}
                        onChange={setPreserveTimestamps}
                        label={t.extract.preserveTimestamps}
                      />
                      <Switch
                        checked={eliminateDupRoot}
                        onChange={setEliminateDupRoot}
                        label={t.extract.eliminateDupRoot}
                      />
                      <Switch
                        checked={preserveZoneId}
                        onChange={setPreserveZoneId}
                        label={t.extract.preserveZoneId}
                      />
                      <NumberField
                        label="Batas rasio Zip Bomb"
                        value={maxRatio}
                        min={10}
                        max={1000}
                        suffix="x"
                        onChange={setMaxRatio}
                      />
                    </Stack>
                  ) : null}
                </Stack>
              </Box>
            </Stack>
          </ScrollArea>
        </Box>
      </Box>

      {/* Bottom Action Bar (matches Ekstrak.dc.html .ft) */}
      <Box className="ap-footer-card">
        {isRunning && activeJob ? (
          <>
            <Stack gap="8px" flex={1}>
              <Stack direction="row" align="center" justify="space-between">
                <Badge tone={activeJob.status === 'paused' ? 'paused' : 'running'}>
                  {activeJob.status === 'paused' ? 'Dijeda' : 'Mengekstrak'}
                </Badge>
                <Text variant="caption" tone="muted" className="ap-num">
                  {Math.round(activeJob.percent)}% · {formatSpeed(activeJob.speedBytesPerSec, locale)} · ETA{' '}
                  {formatEta(activeJob.etaSeconds)}
                </Text>
              </Stack>
              <ProgressBar value={activeJob.percent} />
            </Stack>
            <Stack direction="row" gap="6px">
              <IconButton
                icon={activeJob.status === 'paused' ? 'play' : 'pause'}
                label={activeJob.status === 'paused' ? 'Lanjutkan' : 'Jeda'}
                onClick={() =>
                  void (activeJob.status === 'paused'
                    ? resumeJob(activeJob.jobId)
                    : pauseJob(activeJob.jobId))
                }
              />
              <IconButton
                icon="close"
                variant="danger"
                label="Batalkan"
                onClick={() => void cancelJob(activeJob.jobId)}
              />
            </Stack>
          </>
        ) : doneDir ? (
          <Stack
            direction="row"
            align="center"
            justify="space-between"
            flex={1}
            gap="12px"
            data-testid="extract-done-actions"
          >
            <Stack direction="row" align="center" gap="10px" style={{ minWidth: 0 }}>
              <Badge tone="success">Selesai</Badge>
              <Text truncate>{doneDir}</Text>
            </Stack>
            <Stack direction="row" gap="8px">
              <Button
                size="sm"
                icon="folder"
                onClick={() => {
                  if (isTauriRuntime()) {
                    void revealInExplorer(doneDir);
                  }
                  pushToast({ tone: 'info', title: t.extract.openFolder, description: doneDir });
                }}
              >
                {t.extract.openFolder}
              </Button>
              <Button
                size="sm"
                icon="copy"
                onClick={() => {
                  void copyTextToClipboard(doneDir);
                  pushToast({ tone: 'success', title: t.extract.copyPath, description: doneDir });
                }}
              >
                {t.extract.copyPath}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setDoneDir(null);
                  setArchivePath('');
                  setEntriesPreview([]);
                }}
              >
                {t.extract.extractAnother}
              </Button>
            </Stack>
          </Stack>
        ) : (
          <>
            <Stack direction="row" align="center" gap="8px" flex={1} style={{ minWidth: 0 }}>
              {archivePath ? (
                <Text variant="mono" tone="muted" truncate>
                  {`${t.extract.destinationLabel}: ${destDir}`}
                </Text>
              ) : (
                <Stack direction="row" align="center" gap="6px" style={{ color: 'var(--zz-warning-ink)' }}>
                  <Icon name="warning" size={15} />
                  <Text variant="caption" style={{ color: 'inherit', fontWeight: 500 }}>
                    {locale === 'en' ? 'Please select an archive file to extract.' : t.extract.emptyTitle}
                  </Text>
                </Stack>
              )}
            </Stack>
            <Button
              size="lg"
              variant="primary"
              icon="extract"
              shortcut="Ctrl+Enter"
              disabled={!archivePath}
              onClick={() => void handleStartExtract()}
              data-testid="extract-start-btn"
            >
              {t.extract.startButton}
            </Button>
          </>
        )}
      </Box>

      <Modal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="Arsip terenkripsi"
        description="Masukkan password untuk membuka dan mengekstrak arsip ini."
        data-testid="extract-password-modal"
        footer={
          <>
            <Button onClick={() => setPasswordModalOpen(false)}>Batal</Button>
            <Button
              variant="primary"
              data-testid="extract-password-submit"
              onClick={() => {
                setPasswordModalOpen(false);
                void handleStartExtract(passwordInput);
              }}
            >
              Ekstrak sekarang
            </Button>
          </>
        }
      >
        <PasswordField
          label="Password"
          value={passwordInput}
          onChange={setPasswordInput}
          error={passwordError}
          showStrengthMeter={false}
          data-testid="extract-password-input"
        />
      </Modal>
    </Stack>
  );
}
