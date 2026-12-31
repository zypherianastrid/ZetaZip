import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Banner,
  Box,
  Button,
  Checkbox,
  DataTable,
  FileTypeIcon,
  MiniZipBadge,
  Modal,
  PasswordField,
  PathField,
  ProgressBar,
  Skeleton,
  Stack,
  Text,
  useToastStore,
  type DataTableColumn,
} from '@/ui';
import {
  extractArchiveJob,
  listArchive,
  repairArchive,
  testArchiveJob,
  type ArchiveEntryInfo,
  type RepairArchiveResult,
} from '@/ipc/archive';
import { pickFilesDialog } from '@/ipc/dialog';
import { revealInExplorer } from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import {
  formatBytes,
  formatEta,
  formatSpeed,
  proposeExtractFolder,
  splitPathDirAndName,
} from '@/utils/format';

export interface MiniArchiveViewProps {
  archivePath: string;
}

const DEMO_MINI_ENTRIES: ArchiveEntryInfo[] = [
  {
    path: 'README.txt',
    name: 'README.txt',
    isDir: false,
    size: 4096,
    compressedSize: 1840,
    ratioPercent: 55,
    modifiedTimestamp: 1794441600,
    crc32: 0x1a2b3c4d,
    encrypted: false,
    method: 'Deflated',
  },
  {
    path: 'data/config.json',
    name: 'config.json',
    isDir: false,
    size: 16384,
    compressedSize: 4120,
    ratioPercent: 75,
    modifiedTimestamp: 1794441600,
    crc32: 0x9b8c7d6e,
    encrypted: false,
    method: 'Deflated',
  },
  {
    path: 'bin/package.bin',
    name: 'package.bin',
    isDir: false,
    size: 524288,
    compressedSize: 210944,
    ratioPercent: 60,
    modifiedTimestamp: 1794441600,
    crc32: 0x55aa33cc,
    encrypted: false,
    method: 'Deflated',
  },
];

export function MiniArchiveView({ archivePath }: MiniArchiveViewProps) {
  const locale = useAppStore((s) => s.locale);
  const preserveZoneId = useAppStore((s) => s.preserveZoneId);
  const progressiveDeleteArchive = useAppStore((s) => s.progressiveDeleteArchive);
  const openFolderAfterExtract = useAppStore((s) => s.openFolderAfterExtract);
  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);
  const upsertEvent = useJobStore((s) => s.upsertEvent);
  const jobsMap = useJobStore((s) => s.jobs);

  const [entries, setEntries] = useState<ArchiveEntryInfo[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [currentFolder, setCurrentFolder] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [destDir, setDestDir] = useState(() =>
    proposeExtractFolder(archivePath, 'archiveFolder', '')
  );
  const [createSubfolder, setCreateSubfolder] = useState(true);
  const [openAfterExtract, setOpenAfterExtract] = useState(openFolderAfterExtract);
  const [archivePassword, setArchivePassword] = useState('');
  const [pwPromptOpen, setPwPromptOpen] = useState(false);
  const [pwPromptError, setPwPromptError] = useState<string | undefined>(undefined);
  const [errorInfo, setErrorInfo] = useState<ReturnType<typeof localizeError> | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [doneDir, setDoneDir] = useState<string | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [repairResult, setRepairResult] = useState<RepairArchiveResult | null>(null);

  const loadArchive = useCallback(
    async (path: string, overridePw?: string) => {
      setCurrentFolder('');
      setErrorInfo(null);
      setDoneDir(null);
      setRepairResult(null);
      setDestDir(proposeExtractFolder(path, 'archiveFolder', ''));
      const pw = overridePw ?? archivePassword;

      if (!isTauriRuntime()) {
        setEntries(DEMO_MINI_ENTRIES);
        setSelectedPath(null);
        return;
      }

      setLoadingList(true);
      try {
        const list = await listArchive(path, undefined, pw || undefined);
        setEntries(list);
        setSelectedPath(null);
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          (err as { code?: string }).code === 'WRONG_PASSWORD'
        ) {
          setPwPromptError(pw ? localizeError(err, locale).description : undefined);
          setPwPromptOpen(true);
        } else {
          setErrorInfo(localizeError(err, locale));
        }
        setEntries([]);
      } finally {
        setLoadingList(false);
      }
    },
    [archivePassword, locale]
  );

  useEffect(() => {
    void loadArchive(archivePath);
  }, [archivePath, loadArchive]);

  const visibleEntries = useMemo(
    () =>
      entries.filter((e) => {
        if (!currentFolder) return true;
        return e.path.startsWith(`${currentFolder}/`);
      }),
    [entries, currentFolder]
  );

  const totalSize = useMemo(
    () => entries.reduce((sum, e) => sum + e.size, 0),
    [entries]
  );

  const archiveFileName = splitPathDirAndName(archivePath).name || 'archive.zip';
  const archiveStem = archiveFileName.replace(/\.[^.]+$/, '');
  const archiveMethodLabel = entries[0]?.method ?? 'Deflate';
  const archiveTypeLabel = archiveFileName.toLowerCase().endsWith('.7z')
    ? `7z Archive (${archiveMethodLabel})`
    : archiveFileName.toLowerCase().endsWith('.rar')
      ? 'RAR Archive'
      : `ZIP Archive (${archiveMethodLabel})`;

  const activeJob = activeJobId ? jobsMap[activeJobId] : undefined;
  const isRunning =
    activeJob?.status === 'running' ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'paused';

  const handleExtractAll = async () => {
    const targetDir =
      destDir.trim() || proposeExtractFolder(archivePath, 'archiveFolder', '');
    setDoneDir(null);
    setErrorInfo(null);

    if (!isTauriRuntime()) {
      const simId = `mini-ext-${Date.now()}`;
      setActiveJobId(simId);
      upsertEvent({
        jobId: simId,
        kind: 'extract',
        title: splitPathDirAndName(archivePath).name,
        status: 'completed',
        percent: 100,
        processedBytes: Math.max(totalSize, 2048),
        totalBytes: Math.max(totalSize, 2048),
        speedBytesPerSec: 180 * 1024 * 1024,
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
      return;
    }

    try {
      const jobId = await extractArchiveJob(
        {
          archivePath,
          outputDir: targetDir,
          selectedEntries: null,
          conflictPolicy: 'rename',
          preserveTimestamps: true,
          limits: {
            maxEntries: 100_000,
            maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
            maxCompressionRatio: 100,
          },
          password: archivePassword || null,
          smartExtract: false,
          eliminateDupRoot: true,
          preserveZoneId,
          progressiveDeleteArchive,
        },
        (ev) => {
          upsertEvent(ev);
          if (ev.status === 'completed') {
            const out = ev.outputPath ?? targetDir;
            setDoneDir(out);
            if (openAfterExtract) {
              void revealInExplorer(out);
            }
            pushToast({ tone: 'success', title: t.extract.doneTitle, description: out });
          } else if (ev.status === 'failed' && ev.error) {
            if (ev.error.code === 'WRONG_PASSWORD') {
              setPwPromptError(
                archivePassword ? localizeError(ev.error, locale).description : undefined
              );
              setPwPromptOpen(true);
              return;
            }
            const loc = localizeError(ev.error, locale);
            setErrorInfo(loc);
            pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        }
      );
      setActiveJobId(jobId);
    } catch (err) {
      const loc = localizeError(err, locale);
      setErrorInfo(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const handleTest = async () => {
    if (!isTauriRuntime()) {
      pushToast({
        tone: 'success',
        title: locale === 'en' ? 'Integrity verified' : 'Integritas valid',
        description: `${entries.length} entri bebas error.`,
      });
      return;
    }
    try {
      await testArchiveJob(
        archivePath,
        (ev) => {
          upsertEvent(ev);
          if (ev.status === 'completed') {
            pushToast({
              tone: 'success',
              title: locale === 'en' ? 'Integrity verified' : 'Integritas valid',
              description: splitPathDirAndName(archivePath).name,
            });
          } else if (ev.status === 'failed' && ev.error) {
            const loc = localizeError(ev.error, locale);
            pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        },
        undefined,
        archivePassword || undefined
      );
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const handleRepair = async () => {
    setErrorInfo(null);
    setRepairResult(null);
    setIsRepairing(true);

    if (!isTauriRuntime()) {
      const { dir, name } = splitPathDirAndName(archivePath);
      const stem = name.replace(/\.[^.]+$/, '') || 'archive';
      const outPath = `${dir}${dir.endsWith('\\') || dir.endsWith('/') ? '' : '\\'}${stem}.repaired.zip`;
      const simulated: RepairArchiveResult = {
        sourcePath: archivePath,
        outputPath: outPath,
        strategy: 'zip-deep-local-header-scan',
        recoveredEntries: entries.length,
        skippedEntries: 0,
        salvagedPartialEntries: 0,
        recoveredBytes: totalSize,
        notes: [
          locale === 'en'
            ? 'Rebuilt Central Directory and EOCD using raw PK\\x03\\x04 local header scan'
            : 'Direktori Sentral dan EOCD dibangun ulang melalui pemindaian header lokal PK\\x03\\x04',
        ],
      };
      setRepairResult(simulated);
      setIsRepairing(false);
      pushToast({
        tone: 'success',
        title: locale === 'en' ? 'Archive repaired' : 'Arsip berhasil diperbaiki',
        description: `${simulated.recoveredEntries} ${locale === 'en' ? 'entries recovered' : 'entri dipulihkan'}`,
      });
      return;
    }

    try {
      const res = await repairArchive(
        archivePath,
        undefined,
        undefined,
        archivePassword || undefined
      );
      setRepairResult(res);
      pushToast({
        tone: res.skippedEntries > 0 || res.salvagedPartialEntries > 0 ? 'warning' : 'success',
        title: locale === 'en' ? 'Archive repaired' : 'Arsip berhasil diperbaiki',
        description:
          locale === 'en'
            ? `${res.recoveredEntries} recovered · ${res.salvagedPartialEntries} partial · ${res.skippedEntries} skipped`
            : `${res.recoveredEntries} pulih · ${res.salvagedPartialEntries} sebagian · ${res.skippedEntries} dilewati`,
      });
    } catch (err) {
      const loc = localizeError(err, locale);
      setErrorInfo(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    } finally {
      setIsRepairing(false);
    }
  };

  const formatRepairStrategy = (strategy: string): string => {
    switch (strategy) {
      case 'zip-deep-local-header-scan':
        return locale === 'en' ? 'Deep Header Scan' : 'Pemindaian Header';
      case 'zip-central-directory-rebuild':
        return locale === 'en' ? 'Structure Rebuild' : 'Bangun Ulang Struktur';
      case 'tar-stream-salvage':
        return locale === 'en' ? 'Stream Salvage' : 'Pemulihan Stream';
      case 'extract-and-repack':
        return locale === 'en' ? 'Extract & Repack' : 'Ekstrak & Kemas Ulang';
      default:
        return strategy;
    }
  };

  const columns: DataTableColumn<ArchiveEntryInfo>[] = useMemo(
    () => [
      {
        key: 'name',
        header: locale === 'en' ? 'Name' : 'Nama',
        sortable: true,
        sortValue: (r) => r.name,
        render: (r) => (
          <Stack direction="row" align="center" gap="10px">
            <FileTypeIcon name={r.name} isDir={r.isDir} size={18} />
            <Text truncate style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>{r.path}</Text>
          </Stack>
        ),
      },
      {
        key: 'size',
        header: locale === 'en' ? 'Size' : 'Ukuran',
        width: 110,
        sortable: true,
        sortValue: (r) => r.size,
        render: (r) => <Text variant="mono" tone="muted" style={{ fontSize: '13px' }}>{formatBytes(r.size, locale)}</Text>,
      },
      {
        key: 'method',
        header: locale === 'en' ? 'Method' : 'Metode',
        width: 120,
        render: (r) => <Text tone="muted" truncate style={{ fontSize: '13px' }}>{r.method}</Text>,
      },
    ],
    [locale]
  );

  return (
    <Stack gap="0" flex={1} style={{ minHeight: 0, backgroundColor: 'var(--zz-pane)' }} data-testid="mini-archive-window">
      <Stack gap="14px" flex={1} style={{ minHeight: 0, padding: '16px 20px 14px', overflow: 'hidden' }}>
        {/* Hero Header matching Design-Baru Mini Window */}
        <Stack direction="row" align="center" justify="space-between" gap="10px" wrap="nowrap" style={{ flex: 'none' }}>
          <Stack direction="row" align="center" gap="12px" style={{ minWidth: 0, flex: 1 }}>
            <MiniZipBadge size={46} />
            <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
              <Text as="h1" truncate style={{ fontSize: '18px', fontWeight: 600, color: 'var(--zz-t1)', lineHeight: '24px' }}>
                {archiveFileName}
              </Text>
              <Text variant="caption" tone="muted" truncate style={{ fontSize: '12px' }}>
                {`${formatBytes(totalSize, locale)} · ${entries.length} ${locale === 'en' ? 'files' : 'file'} · ${archiveTypeLabel}`}
              </Text>
            </Stack>
          </Stack>
          <Stack direction="row" gap="8px" align="center" style={{ flex: 'none' }}>
            <Button
              variant="primary"
              size="lg"
              icon="extract"
              loading={isRunning}
              onClick={() => void handleExtractAll()}
              data-testid="mini-extract-all-btn"
            >
              {locale === 'en' ? 'Extract All' : 'Ekstrak Semua'}
            </Button>
            <Button
              size="lg"
              variant="secondary"
              icon="shield"
              onClick={() => void handleTest()}
              data-testid="mini-test-btn"
            >
              Test
            </Button>
            <Button
              size="lg"
              variant="secondary"
              icon="wrench"
              loading={isRepairing}
              onClick={() => void handleRepair()}
              data-testid="mini-repair-btn"
            >
              Repair
            </Button>
          </Stack>
        </Stack>

        {/* Extract Destination Card */}
        <Stack gap="6px">
          <Text weight="semibold" style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
            {locale === 'en' ? 'Extract destination' : 'Tujuan ekstrak'}
          </Text>
          <Box className="ap-card" style={{ padding: '14px 16px' }}>
            <Stack gap="12px">
              <PathField
                label={
                  locale === 'en'
                    ? 'Extract destination folder (auto-created if non-existent)'
                    : 'Folder tujuan ekstrak (otomatis dibuat jika belum ada)'
                }
                value={destDir}
                leadingIcon="folder"
                separateBrowseButton
                browseLabel="Browse..."
                onChange={setDestDir}
                data-testid="mini-dest-path"
                onBrowse={() =>
                  void pickFilesDialog({
                    multiple: false,
                    directory: true,
                    title: t.extract.destinationLabel,
                  }).then((p) => p[0] && setDestDir(p[0]))
                }
              />
              <Stack direction="row" align="center" gap="18px" wrap="wrap">
                <Checkbox
                  checked={createSubfolder}
                  onChange={setCreateSubfolder}
                  label={
                    locale === 'en'
                      ? `Create subfolder '${archiveStem}'`
                      : `Buat subfolder '${archiveStem}'`
                  }
                />
                <Checkbox
                  checked={openAfterExtract}
                  onChange={setOpenAfterExtract}
                  label={
                    locale === 'en'
                      ? 'Open folder when extraction completes'
                      : 'Buka folder saat ekstraksi selesai'
                  }
                />
              </Stack>
            </Stack>
          </Box>
        </Stack>

        {errorInfo ? (
          <Banner
            tone="danger"
            title={errorInfo.title}
            description={`${errorInfo.description} ${errorInfo.suggestion}`}
            onDismiss={() => setErrorInfo(null)}
          />
        ) : null}

        {isRunning && activeJob ? (
          <Stack gap="6px">
            <Stack direction="row" justify="space-between" align="center">
              <Badge tone="running">{locale === 'en' ? 'Extracting…' : 'Mengekstrak…'}</Badge>
              <Text variant="caption" tone="muted">
                {Math.round(activeJob.percent)}% · {formatSpeed(activeJob.speedBytesPerSec, locale)} · ETA{' '}
                {formatEta(activeJob.etaSeconds)}
              </Text>
            </Stack>
            <ProgressBar value={activeJob.percent} />
          </Stack>
        ) : null}

        {repairResult ? (
          <Box
            className="ap-card"
            data-testid="mini-repair-banner"
            style={{
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flex: 'none',
            }}
          >
            <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" align="center" gap="8px" wrap="wrap">
                <Badge tone={repairResult.skippedEntries > 0 ? 'paused' : 'success'}>
                  {locale === 'en' ? 'Repaired' : 'Diperbaiki'}
                </Badge>
                <Text weight="medium" style={{ fontSize: '12px', color: 'var(--zz-t1)' }}>
                  {formatRepairStrategy(repairResult.strategy)}
                </Text>
                <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
                  {locale === 'en'
                    ? `${repairResult.recoveredEntries} recovered · ${repairResult.salvagedPartialEntries} partial · ${repairResult.skippedEntries} skipped`
                    : `${repairResult.recoveredEntries} pulih · ${repairResult.salvagedPartialEntries} sebagian · ${repairResult.skippedEntries} dilewati`}
                </Text>
              </Stack>
              <Text variant="mono" tone="muted" truncate style={{ fontSize: '11px' }}>
                {repairResult.outputPath}
              </Text>
            </Stack>
            <Stack direction="row" gap="6px" style={{ flex: 'none' }}>
              <Button
                size="sm"
                icon="folder"
                onClick={() => void revealInExplorer(repairResult.outputPath)}
                data-testid="mini-repair-open-folder-btn"
              >
                {t.extract.openFolder}
              </Button>
            </Stack>
          </Box>
        ) : null}

        {doneDir ? (
          <Box
            className="ap-card"
            data-testid="mini-done-banner"
            style={{
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
            }}
          >
            <Stack direction="row" align="center" gap="8px" style={{ minWidth: 0, flex: 1 }}>
              <Badge tone="success">{locale === 'en' ? 'Done' : 'Selesai'}</Badge>
              <Text truncate>{doneDir}</Text>
            </Stack>
            <Button
              size="sm"
              icon="folder"
              onClick={() => void revealInExplorer(doneDir)}
              data-testid="mini-open-result-btn"
            >
              {t.extract.openFolder}
            </Button>
          </Box>
        ) : null}

        {/* Archive Contents Table (fills remaining height cleanly, zero clipping) */}
        <Stack gap="6px" flex={1} style={{ minHeight: 0, overflow: 'hidden' }}>
          <Stack direction="row" align="center" gap="6px" style={{ flex: 'none' }}>
            <Text weight="semibold" style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
              {locale === 'en' ? 'Archive Contents' : 'Isi Arsip'}
            </Text>
            <Text variant="caption" tone="muted" style={{ fontSize: '12px' }}>
              {`(${entries.length} ${locale === 'en' ? 'files' : 'file'}, ${formatBytes(totalSize, locale)} total)`}
            </Text>
          </Stack>
          <Box style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {loadingList ? (
              <Box className="ap-card" style={{ padding: '14px' }}>
                <Stack gap="10px">
                  <Skeleton height="28px" />
                  <Skeleton height="28px" />
                  <Skeleton height="28px" />
                </Stack>
              </Box>
            ) : (
              <DataTable
                columns={columns}
                rows={visibleEntries}
                getRowKey={(r) => r.path}
                selectedKey={selectedPath}
                onSelectRow={(row) => {
                  if (row.isDir) {
                    setCurrentFolder(row.path);
                    setSelectedPath(null);
                  } else {
                    setSelectedPath(row.path);
                  }
                }}
                onClearSelection={() => setSelectedPath(null)}
                fillHeight
                data-testid="mini-table"
              />
            )}
          </Box>
        </Stack>
      </Stack>

      <Modal
        open={pwPromptOpen}
        onClose={() => setPwPromptOpen(false)}
        title={locale === 'en' ? 'Archive Password Required' : 'Masukkan Password Arsip'}
        description={
          locale === 'en'
            ? 'This archive is encrypted. Enter its password to inspect or extract.'
            : 'Arsip ini terenkripsi. Masukkan password untuk melihat atau mengekstrak isinya.'
        }
        data-testid="mini-password-modal"
        footer={
          <>
            <Button onClick={() => setPwPromptOpen(false)}>Batal</Button>
            <Button
              variant="primary"
              onClick={() => {
                setPwPromptOpen(false);
                void loadArchive(archivePath, archivePassword);
              }}
            >
              OK
            </Button>
          </>
        }
      >
        <PasswordField
          label="Password"
          value={archivePassword}
          onChange={setArchivePassword}
          error={pwPromptError}
          showStrengthMeter={false}
        />
      </Modal>
    </Stack>
  );
}
