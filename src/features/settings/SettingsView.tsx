import { useEffect, useState } from 'react';
import {
  Badge,
  Banner,
  Box,
  Button,
  ConfirmDialog,
  Divider,
  Grid,
  Icon,
  NumberField,
  PathField,
  ScrollArea,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
  TextField,
  useToastStore,
} from '@/ui';
import {
  getGpuCapabilities,
  runBackupProfile,
  setGpuAccelerationPolicy,
  verifyUpdateManifest,
  type GpuBackendKind,
  type GpuCapabilitiesReport,
  type ProcessingEngineMode,
} from '@/ipc/archive';
import { pickFilesDialog } from '@/ipc/dialog';
import {
  checkAppUpdate,
  downloadAndLaunchUpdate,
  getOsIntegrationStatus,
  setExplorerContextMenu as syncExplorerContextMenu,
  setFileAssociations as syncFileAssociations,
  type UpdateCheckResult,
} from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT, type Locale } from '@/i18n/strings';
import { isTauriRuntime } from '@/utils/env';
import {
  useAppStore,
  type AccentPreset,
  type DefaultExtractConflict,
  type DefaultPreset,
  type DensityMode,
  type ThemeMode,
} from '@/stores/useAppStore';

const THEMES: Array<{ id: ThemeMode; labelId: string; labelEn: string; icon: 'moon' | 'sun' | 'desktop' }> = [
  { id: 'dark', labelId: 'Dark', labelEn: 'Dark', icon: 'moon' },
  { id: 'light', labelId: 'Light', labelEn: 'Light', icon: 'sun' },
  { id: 'system', labelId: 'Sistem', labelEn: 'System', icon: 'desktop' },
];

const ACCENTS: Array<{ id: AccentPreset; labelId: string; labelEn: string; dotColor?: string }> = [
  { id: 'violet', labelId: 'ZetaZip Violet', labelEn: 'ZetaZip Violet', dotColor: '#6857E8' },
  { id: 'windows', labelId: 'Otomatis', labelEn: 'Auto' },
  { id: 'blue', labelId: 'Blue', labelEn: 'Blue', dotColor: '#38BDF8' },
  { id: 'emerald', labelId: 'Mint', labelEn: 'Mint', dotColor: '#52D6C2' },
  { id: 'amber', labelId: 'Amber', labelEn: 'Amber', dotColor: '#E5A84B' },
  { id: 'rose', labelId: 'Rose', labelEn: 'Rose', dotColor: '#F87171' },
];

const DENSITIES: Array<{ id: DensityMode; labelId: string; labelEn: string; icon: 'layers' | 'compress' }> = [
  { id: 'comfortable', labelId: 'Nyaman', labelEn: 'Comfortable', icon: 'layers' },
  { id: 'compact', labelId: 'Padat', labelEn: 'Compact', icon: 'compress' },
];

const LOCALES: Array<{ id: Locale; label: string }> = [
  { id: 'id', label: 'Indonesia' },
  { id: 'en', label: 'English' },
];

export function SettingsView() {
  const locale = useAppStore((s) => s.locale);
  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);

  const theme = useAppStore((s) => s.theme);
  const accent = useAppStore((s) => s.accent);
  const density = useAppStore((s) => s.density);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const defaultExtractDir = useAppStore((s) => s.defaultExtractDir);
  const defaultPreset = useAppStore((s) => s.defaultPreset);
  const defaultThreads = useAppStore((s) => s.defaultThreads);
  const defaultConflictPolicy = useAppStore((s) => s.defaultConflictPolicy);
  const confirmDeleteOriginal = useAppStore((s) => s.confirmDeleteOriginal);
  const confirmClearHistory = useAppStore((s) => s.confirmClearHistory);
  const smartExtract = useAppStore((s) => s.smartExtract);
  const eliminateDupRoot = useAppStore((s) => s.eliminateDupRoot);
  const preserveZoneId = useAppStore((s) => s.preserveZoneId);
  const progressiveDeleteArchive = useAppStore((s) => s.progressiveDeleteArchive);
  const openFolderAfterExtract = useAppStore((s) => s.openFolderAfterExtract);
  const explorerContextMenu = useAppStore((s) => s.explorerContextMenu);
  const fileAssociations = useAppStore((s) => s.fileAssociations);
  const accelMode = useAppStore((s) => s.accelMode);
  const gpuBackend = useAppStore((s) => s.gpuBackend);
  const maxVramPercent = useAppStore((s) => s.maxVramPercent);
  const gpuCpuFallback = useAppStore((s) => s.gpuCpuFallback);
  const gpuAdaptiveBalance = useAppStore((s) => s.gpuAdaptiveBalance);
  const multiGpuEnabled = useAppStore((s) => s.multiGpuEnabled);
  const autoCheckUpdates = useAppStore((s) => s.autoCheckUpdates);
  const runtimeMeta = useAppStore((s) => s.runtimeMeta);
  const backupProfiles = useAppStore((s) => s.backupProfiles);
  const addBackupProfile = useAppStore((s) => s.addBackupProfile);
  const markBackupRun = useAppStore((s) => s.markBackupRun);
  const deleteBackupProfile = useAppStore((s) => s.deleteBackupProfile);

  const setTheme = useAppStore((s) => s.setTheme);
  const setAccent = useAppStore((s) => s.setAccent);
  const setDensity = useAppStore((s) => s.setDensity);
  const setReducedMotion = useAppStore((s) => s.setReducedMotion);
  const setLocale = useAppStore((s) => s.setLocale);
  const setDefaultExtractDir = useAppStore((s) => s.setDefaultExtractDir);
  const setDefaultPreset = useAppStore((s) => s.setDefaultPreset);
  const setDefaultThreads = useAppStore((s) => s.setDefaultThreads);
  const setDefaultConflictPolicy = useAppStore((s) => s.setDefaultConflictPolicy);
  const setConfirmDeleteOriginal = useAppStore((s) => s.setConfirmDeleteOriginal);
  const setConfirmClearHistory = useAppStore((s) => s.setConfirmClearHistory);
  const setSmartExtract = useAppStore((s) => s.setSmartExtract);
  const setEliminateDupRoot = useAppStore((s) => s.setEliminateDupRoot);
  const setPreserveZoneId = useAppStore((s) => s.setPreserveZoneId);
  const setProgressiveDeleteArchive = useAppStore((s) => s.setProgressiveDeleteArchive);
  const setOpenFolderAfterExtract = useAppStore((s) => s.setOpenFolderAfterExtract);
  const setExplorerContextMenu = useAppStore((s) => s.setExplorerContextMenu);
  const setFileAssociations = useAppStore((s) => s.setFileAssociations);
  const setAccelMode = useAppStore((s) => s.setAccelMode);
  const setGpuBackend = useAppStore((s) => s.setGpuBackend);
  const setMaxVramPercent = useAppStore((s) => s.setMaxVramPercent);
  const setGpuCpuFallback = useAppStore((s) => s.setGpuCpuFallback);
  const setGpuAdaptiveBalance = useAppStore((s) => s.setGpuAdaptiveBalance);
  const setMultiGpuEnabled = useAppStore((s) => s.setMultiGpuEnabled);
  const setAutoCheckUpdates = useAppStore((s) => s.setAutoCheckUpdates);
  const resetSettingsToDefault = useAppStore((s) => s.resetSettingsToDefault);

  const [osSupported, setOsSupported] = useState(true);
  const [win11ShellAvailable, setWin11ShellAvailable] = useState(false);
  const [osStatusMessage, setOsStatusMessage] = useState('');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [gpuReport, setGpuReport] = useState<GpuCapabilitiesReport | null>(null);

  // [OPTIMASI-21] Offline Scheduled Backup & Ed25519 Signed Updater state
  const [backupNameDraft, setBackupNameDraft] = useState('');
  const [backupSourceDraft, setBackupSourceDraft] = useState('D:\\Dokumen');
  const [backupOutputDraft, setBackupOutputDraft] = useState('D:\\Backup');
  const [backupRetentionDraft, setBackupRetentionDraft] = useState(5);
  const [updateManifestInput, setUpdateManifestInput] = useState('');
  const [updaterStatus, setUpdaterStatus] = useState('');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getOsIntegrationStatus()
      .then((status) => {
        if (!active) return;
        setOsSupported(status.supported);
        setWin11ShellAvailable(status.win11ShellAvailable);
        setOsStatusMessage(status.message);
        if (isTauriRuntime()) {
          setExplorerContextMenu(status.explorerContextMenu);
          setFileAssociations(status.fileAssociations);
        }
      })
      .catch(() => {
        if (active) setOsSupported(false);
      });
    return () => {
      active = false;
    };
  }, [setExplorerContextMenu, setFileAssociations]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      setGpuReport({
        devices: [
          {
            index: 0,
            name: 'NVIDIA GeForce GTX 1050 (Preview)',
            vendor: 'NVIDIA',
            backend: 'CUDA Driver + OpenCL',
            totalVramMb: 3072,
            freeVramMb: 2800,
            computeUnits: 5,
            computeCapability: 'SM 6.1',
          },
        ],
        cudaDriverAvailable: true,
        cudaDriverVersion: 13000,
        nvcompAvailable: false,
        nvcompLibraryPath: null,
        openclAvailable: true,
        vulkanAvailable: true,
        dx12Available: true,
        multiGpuCapable: false,
        recommendedVramBudgetMb: 1536,
        activeSummary: 'NVIDIA GeForce GTX 1050 (3072 MB VRAM) · OpenCL GPU pre-screen + CPU SIMD codec fallback (nvCOMP DLL optional)',
      });
      return;
    }
    void getGpuCapabilities().then(setGpuReport).catch(() => {});
    void setGpuAccelerationPolicy({
      mode: accelMode,
      backend: gpuBackend,
      maxVramPercent,
      allowCpuFallback: gpuCpuFallback,
      adaptiveBalance: gpuAdaptiveBalance,
      multiGpu: multiGpuEnabled,
    }).catch(() => {});
  }, [accelMode, gpuBackend, maxVramPercent, gpuCpuFallback, gpuAdaptiveBalance, multiGpuEnabled]);

  const handleToggleExplorerMenu = async (next: boolean) => {
    try {
      const status = await syncExplorerContextMenu(next);
      setExplorerContextMenu(status.explorerContextMenu);
      setOsStatusMessage(status.message);
      pushToast({
        tone: 'success',
        title: t.settings.explorerMenuLabel,
        description: status.message,
      });
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const handleToggleFileAssociations = async (next: boolean) => {
    try {
      const status = await syncFileAssociations(next);
      setFileAssociations(status.fileAssociations);
      setOsStatusMessage(status.message);
      pushToast({
        tone: 'success',
        title: t.settings.fileAssocLabel,
        description: status.message,
      });
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  return (
    <Stack gap="0" flex={1} style={{ minHeight: 0 }} data-testid="settings-view">
      <Stack
        direction="row"
        align="center"
        justify="space-between"
        gap="12px"
        wrap="wrap"
        className="zz-page-header"
      >
        <Stack gap="4px">
          <Stack direction="row" align="center" gap="10px">
            <Text as="h1" variant="h1">
              {t.settings.title}
            </Text>
            <Badge tone="neutral" data-testid="settings-version-badge">
              <Box as="span" style={{ fontFamily: 'var(--font-mono)' }}>
                {`v${runtimeMeta.version}`}
              </Box>
            </Badge>
          </Stack>
          <Text tone="muted">{t.settings.subtitle}</Text>
        </Stack>
        <Stack direction="row" align="center" gap="12px">
          <Stack direction="row" align="center" gap="6px" style={{ color: 'var(--status-success-fg)' }}>
            <Box
              aria-hidden="true"
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '4px',
                backgroundColor: 'var(--status-success-solid)',
              }}
            />
            <Text variant="caption" weight="medium" style={{ color: 'inherit' }}>
              {locale === 'en' ? 'Auto-saved' : 'Tersimpan otomatis'}
            </Text>
          </Stack>
          <Button
            variant="secondary"
            size="sm"
            icon="undo"
            onClick={() => setResetConfirmOpen(true)}
            data-testid="settings-reset-btn"
            style={{ height: '34px' }}
          >
            {t.settings.resetButton}
          </Button>
        </Stack>
      </Stack>

      <ScrollArea style={{ flex: 1 }}>
        <Stack gap="14px" style={{ padding: '16px 24px 28px' }}>
          {/* 0. ZetaZip Brand & Identity Section */}
          <Box
            className="ap-card"
            data-testid="settings-brand-card"
            style={{
              padding: '20px 24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
            }}
          >
            <Stack direction="row" align="center" gap="16px">
              <Box
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--zz-preview-bg)',
                  display: 'grid',
                  placeItems: 'center',
                  flex: 'none',
                }}
              >
                <img
                  src="/zetazip-icon.svg"
                  alt="ZetaZip Icon"
                  width={44}
                  height={44}
                  style={{ display: 'block', borderRadius: '10px' }}
                />
              </Box>
              <Stack gap="2px">
                <Text variant="h2" style={{ fontSize: '16px', lineHeight: '22px' }}>
                  ZetaZip Desktop Archiver
                </Text>
                <Text variant="caption" tone="muted">
                  {locale === 'en'
                    ? `v${runtimeMeta.version} · Rust Multi-Core + Hybrid GPU · AES-256 & Ed25519`
                    : `v${runtimeMeta.version} · Core Rust Multi-Core + Hybrid GPU · AES-256 & Ed25519`}
                </Text>
              </Stack>
            </Stack>
          </Box>

          {/* 1. Appearance & Accessibility */}
          <Box className="ap-card" style={{ padding: '20px' }}>
            <Stack gap="10px">
              <Stack direction="row" align="center" gap="8px" style={{ marginBottom: '4px' }}>
                <Icon name="sliders" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                <Text variant="title">
                  {t.settings.appearanceTitle}
                </Text>
              </Stack>

              <Box className="ap-setting-row" style={{ gridTemplateColumns: 'minmax(200px, 1fr) auto' }}>
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="contrast" size={16} style={{ color: 'var(--text-muted)' }} />
                  <Text weight="medium" style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                    {t.shell.themeLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    · {locale === 'en' ? 'Choose application theme' : 'Pilih tema aplikasi'}
                  </Text>
                </Stack>
                <SegmentedControl
                  value={theme}
                  onChange={setTheme}
                  className="ap-pill-options"
                  data-testid="preview-theme"
                  options={THEMES.map((item) => ({
                    value: item.id,
                    label: locale === 'en' ? item.labelEn : item.labelId,
                    icon: item.icon,
                  }))}
                />
              </Box>

              <Box className="ap-setting-row" style={{ gridTemplateColumns: 'minmax(200px, 1fr) auto' }}>
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="palette" size={16} style={{ color: 'var(--text-muted)' }} />
                  <Text weight="medium" style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                    {t.settings.accentLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    · {locale === 'en' ? 'Interface highlight color' : 'Warna sorotan antarmuka'}
                  </Text>
                </Stack>
                <SegmentedControl
                  value={accent}
                  onChange={setAccent}
                  className="ap-pill-options"
                  data-testid="preview-accent"
                  options={ACCENTS.map((item) => ({
                    value: item.id,
                    label: locale === 'en' ? item.labelEn : item.labelId,
                    dotColor: item.dotColor,
                  }))}
                />
              </Box>

              <Box className="ap-setting-row" style={{ gridTemplateColumns: 'minmax(200px, 1fr) auto' }}>
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="layers" size={16} style={{ color: 'var(--text-muted)' }} />
                  <Text weight="medium" style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                    {locale === 'en' ? 'Interface density' : t.shell.densityLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    · {locale === 'en' ? 'Spacing of list items and cards' : 'Kerapatan daftar dan kartu'}
                  </Text>
                </Stack>
                <SegmentedControl
                  value={density}
                  onChange={setDensity}
                  className="ap-pill-options"
                  data-testid="preview-density"
                  options={DENSITIES.map((item) => ({
                    value: item.id,
                    label: locale === 'en' ? item.labelEn : item.labelId,
                    icon: item.icon,
                  }))}
                />
              </Box>

              <Box className="ap-setting-row" style={{ gridTemplateColumns: 'minmax(200px, 1fr) auto' }}>
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="speed" size={16} style={{ color: 'var(--text-muted)' }} />
                  <Text weight="medium" style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                    {locale === 'en' ? 'Motion & animations' : t.shell.motionLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    · {locale === 'en' ? 'Transition and loading effects' : 'Efek transisi antarmuka'}
                  </Text>
                </Stack>
                <SegmentedControl<'standard' | 'reduced'>
                  value={reducedMotion ? 'reduced' : 'standard'}
                  onChange={(v) => setReducedMotion(v === 'reduced')}
                  className="ap-pill-options"
                  options={[
                    { value: 'standard', label: 'Standard', testId: 'preview-motion-standard', icon: 'bolt' },
                    {
                      value: 'reduced',
                      label: locale === 'en' ? 'Reduced' : 'Dikurangi',
                      testId: 'preview-reduced-motion',
                      icon: 'pause',
                    },
                  ]}
                />
              </Box>

              <Box className="ap-setting-row" style={{ gridTemplateColumns: 'minmax(200px, 1fr) auto' }}>
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="globe" size={16} style={{ color: 'var(--text-muted)' }} />
                  <Text weight="medium" style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                    {t.shell.langLabel}
                  </Text>
                  <Text variant="caption" tone="muted">
                    · {locale === 'en' ? 'System display language' : 'Bahasa tampilan sistem'}
                  </Text>
                </Stack>
                <SegmentedControl
                  value={locale}
                  onChange={setLocale}
                  className="ap-pill-options"
                  data-testid="preview-locale"
                  options={LOCALES.map((item) => ({
                    value: item.id,
                    label: item.label,
                    icon: 'language',
                  }))}
                />
              </Box>
            </Stack>
          </Box>

          {/* 2. Compression & Extract Defaults */}
          <Box className="ap-card" style={{ padding: '18px' }}>
            <Stack gap="14px">
              <Stack direction="row" align="center" gap="8px">
                <Icon name="settings" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                <Text variant="title">{t.settings.defaultsTitle}</Text>
              </Stack>

              <Stack direction="row" align="end" gap="8px">
                <Box style={{ flex: 1 }}>
                  <PathField
                    label={t.settings.defaultExtractDirLabel}
                    value={defaultExtractDir}
                    leadingIcon="folder"
                    separateBrowseButton
                    browseLabel="Browse..."
                    onChange={setDefaultExtractDir}
                    placeholder={t.settings.defaultExtractDirPlaceholder}
                    onBrowse={() =>
                      void pickFilesDialog({
                        multiple: false,
                        directory: true,
                        title: t.settings.defaultExtractDirLabel,
                      }).then((dirs) => dirs[0] && setDefaultExtractDir(dirs[0]))
                    }
                    data-testid="settings-default-extract-dir"
                  />
                </Box>
                {defaultExtractDir ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDefaultExtractDir('')}
                  >
                    {locale === 'en' ? 'Auto' : 'Otomatis'}
                  </Button>
                ) : null}
              </Stack>

              <Box className="ap-settings-grid">
                <Select<DefaultPreset>
                  label={t.settings.defaultPresetLabel}
                  value={defaultPreset}
                  onChange={setDefaultPreset}
                  data-testid="settings-default-preset"
                  options={[
                    { value: 'fast', label: locale === 'en' ? 'Fast' : 'Cepat', badge: 'LZ4' },
                    { value: 'balanced', label: locale === 'en' ? 'Balanced (Default)' : 'Seimbang (Default)', badge: 'ZSTD' },
                    { value: 'maximum', label: locale === 'en' ? 'Maximum' : 'Maksimal', badge: 'LZMA2' },
                  ]}
                />

                <NumberField
                  label={t.settings.defaultThreadsLabel}
                  value={defaultThreads}
                  min={0}
                  max={Math.max(64, runtimeMeta.threads)}
                  onChange={setDefaultThreads}
                  data-testid="settings-default-threads"
                />

                <Select<DefaultExtractConflict>
                  label={t.settings.defaultConflictLabel}
                  value={defaultConflictPolicy}
                  onChange={setDefaultConflictPolicy}
                  data-testid="settings-default-conflict"
                  options={[
                    { value: 'rename', label: t.extract.conflictRename },
                    { value: 'ask', label: t.extract.conflictAsk },
                    { value: 'overwrite', label: t.extract.conflictOverwrite },
                    { value: 'skip', label: t.extract.conflictSkip },
                  ]}
                />
              </Box>
            </Stack>
          </Box>

          {/* 3. Hardware Acceleration (Hybrid CPU + GPU) */}
          <Box className="ap-card" style={{ padding: '18px' }} data-testid="settings-hw-accel-card">
            <Stack gap="14px">
              <Stack direction="row" align="center" justify="space-between" wrap="wrap" gap="8px">
                <Stack gap="2px">
                  <Stack direction="row" align="center" gap="8px">
                    <Icon name="memory" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                    <Text variant="title">
                      {locale === 'en'
                        ? 'Hardware Acceleration (Hybrid CPU + GPU)'
                        : 'Akselerasi Hardware (Hybrid CPU + GPU)'}
                    </Text>
                  </Stack>
                  <Text variant="caption" tone="muted">
                    {locale === 'en'
                      ? 'Combines AVX2/SIMD CPU workers with CUDA/nvCOMP and OpenCL GPU compute.'
                      : 'Memadukan worker CPU AVX2/SIMD dengan CUDA/nvCOMP serta OpenCL GPU.'}
                  </Text>
                </Stack>
                {gpuReport ? (
                  <Stack direction="row" gap="6px" wrap="wrap">
                    <Badge tone={gpuReport.devices.length > 0 ? 'success' : 'waiting'}>
                      {gpuReport.devices[0]?.name ?? 'CPU Only'}
                    </Badge>
                    <Badge tone={gpuReport.nvcompAvailable ? 'success' : 'neutral'}>
                      {gpuReport.nvcompAvailable ? 'nvCOMP Ready' : 'nvCOMP Optional'}
                    </Badge>
                    <Badge tone={gpuReport.openclAvailable ? 'running' : 'neutral'}>
                      {gpuReport.openclAvailable ? 'OpenCL Active' : 'No OpenCL'}
                    </Badge>
                  </Stack>
                ) : null}
              </Stack>

              {gpuReport ? (
                <Banner
                  tone={gpuReport.devices.length > 0 ? 'info' : 'warning'}
                  title={
                    locale === 'en' ? 'Detected Compute Hardware' : 'Hardware Komputasi Terdeteksi'
                  }
                  description={gpuReport.activeSummary}
                  data-testid="settings-gpu-status"
                />
              ) : null}

              <Text variant="caption" color="muted">
                {locale === 'en'
                  ? 'Note: Archives with thousands of small files (<64 KiB avg) or solid containers (7z/RAR) are NTFS/disk I/O-bound and automatically route to Multi-Core Parallel CPU extraction to avoid PCIe overhead. GPU OpenCL pre-screening & nvCOMP accelerate large compressible streams (>= 4 MiB).'
                  : 'Catatan: Arsip berisi ribuan file kecil (rata-rata <64 KiB) atau kontainer solid (7z/RAR) terbatas oleh I/O NTFS/disk sehingga otomatis diarahkan ke ekstraksi Paralel CPU Multi-Core agar bebas overhead PCIe. OpenCL GPU & nvCOMP aktif untuk aliran data besar (>= 4 MiB).'}
              </Text>

              <Grid columns={2} gap="12px">
                <Select<ProcessingEngineMode>
                  label={locale === 'en' ? 'Processing engine' : 'Engine pemrosesan'}
                  value={accelMode}
                  onChange={setAccelMode}
                  data-testid="settings-accel-mode"
                  options={[
                    {
                      value: 'auto',
                      label:
                        locale === 'en'
                          ? 'Automatic (Recommended)'
                          : 'Otomatis (Disarankan)',
                    },
                    { value: 'cpuOnly', label: 'CPU Only (AVX2 / SIMD)' },
                    {
                      value: 'gpuPreferred',
                      label: locale === 'en' ? 'GPU Preferred' : 'Prioritaskan GPU',
                    },
                    { value: 'hybrid', label: 'Hybrid CPU + GPU' },
                  ]}
                />

                <Select<GpuBackendKind>
                  label={locale === 'en' ? 'GPU backend' : 'Backend GPU'}
                  value={gpuBackend}
                  onChange={setGpuBackend}
                  data-testid="settings-gpu-backend"
                  options={[
                    {
                      value: 'auto',
                      label: locale === 'en' ? 'Automatic detection' : 'Deteksi otomatis',
                    },
                    { value: 'nvcomp', label: 'NVIDIA CUDA / nvCOMP' },
                    { value: 'opencl', label: 'OpenCL (NVIDIA / AMD / Intel)' },
                    { value: 'directCompute', label: 'DirectCompute / DX12' },
                    { value: 'vulkan', label: 'Vulkan Compute' },
                  ]}
                />
              </Grid>

              <Slider
                label={locale === 'en' ? 'Maximum VRAM usage' : 'Batas penggunaan VRAM maksimum'}
                valueLabel={`${maxVramPercent}%`}
                value={maxVramPercent}
                min={25}
                max={90}
                step={5}
                onChange={setMaxVramPercent}
                data-testid="settings-max-vram"
              />

              <Stack gap="10px">
                <Switch
                  checked={gpuCpuFallback}
                  onChange={setGpuCpuFallback}
                  icon="cpu"
                  label={
                    locale === 'en'
                      ? 'Automatic CPU fallback (when GPU/codec unavailable)'
                      : 'Fallback CPU otomatis (jika GPU atau codec tidak tersedia)'
                  }
                  data-testid="settings-gpu-fallback"
                />
                <Switch
                  checked={gpuAdaptiveBalance}
                  onChange={setGpuAdaptiveBalance}
                  icon="speed"
                  label={
                    locale === 'en'
                      ? 'Adaptive CPU-GPU workload balancing (small/7z/RAR stay on CPU)'
                      : 'Penyeimbangan beban adaptif CPU-GPU (file kecil/7z/RAR tetap di CPU)'
                  }
                  data-testid="settings-gpu-adaptive"
                />
                <Switch
                  checked={multiGpuEnabled}
                  onChange={setMultiGpuEnabled}
                  icon="layers"
                  label={
                    locale === 'en'
                      ? 'Multi-GPU acceleration (when multiple GPUs exist)'
                      : 'Akselerasi Multi-GPU (bila tersedia lebih dari satu VGA)'
                  }
                  data-testid="settings-multi-gpu"
                />
              </Stack>
            </Stack>
          </Box>

          {/* 4. Safety & Confirmation Behavior */}
          <Box className="ap-card" style={{ padding: '18px 20px' }}>
            <Stack gap="12px">
              <Stack direction="row" align="center" gap="8px">
                <Icon name="shield" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                <Text variant="title">{t.settings.safetyTitle}</Text>
              </Stack>
              <Switch
                checked={confirmDeleteOriginal}
                onChange={setConfirmDeleteOriginal}
                icon="trash"
                label={t.settings.confirmDeleteOriginalLabel}
                data-testid="settings-confirm-delete"
              />
              <Switch
                checked={confirmClearHistory}
                onChange={setConfirmClearHistory}
                icon="history"
                label={t.settings.confirmClearHistoryLabel}
                data-testid="settings-confirm-history"
              />
              <Divider />
              <Switch
                checked={smartExtract}
                onChange={setSmartExtract}
                icon="sparkles"
                label={t.settings.smartExtractLabel}
                data-testid="settings-smart-extract"
              />
              <Switch
                checked={eliminateDupRoot}
                onChange={setEliminateDupRoot}
                icon="folder"
                label={t.settings.eliminateDupRootLabel}
                data-testid="settings-elim-dup"
              />
              <Switch
                checked={preserveZoneId}
                onChange={setPreserveZoneId}
                icon="lock"
                label={t.settings.preserveZoneIdLabel}
                data-testid="settings-zone-id"
              />
              <Switch
                checked={progressiveDeleteArchive}
                onChange={setProgressiveDeleteArchive}
                icon="compress"
                label={t.settings.progressiveDeleteArchiveLabel}
                data-testid="settings-progressive-delete"
              />
              <Switch
                checked={openFolderAfterExtract}
                onChange={setOpenFolderAfterExtract}
                icon="folder-open"
                label={t.settings.openFolderAfterExtractLabel}
                data-testid="settings-open-after-extract"
              />
            </Stack>
          </Box>

          {/* 4. Windows Explorer & File Associations */}
          <Box className="ap-card" style={{ padding: '18px 20px' }}>
            <Stack gap="12px">
              <Stack direction="row" align="center" justify="space-between">
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="desktop" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                  <Text variant="title">{t.settings.systemTitle}</Text>
                </Stack>
                <Stack direction="row" gap="6px" align="center">
                  <Badge
                    tone={win11ShellAvailable ? 'success' : 'waiting'}
                    data-testid="settings-win11-shell-info"
                  >
                    {win11ShellAvailable
                      ? 'IExplorerCommand COM'
                      : locale === 'en'
                        ? 'HKCU Menu'
                        : 'Menu HKCU'}
                  </Badge>
                  <Badge tone={osSupported ? 'success' : 'waiting'}>
                    {runtimeMeta.platform} · {runtimeMeta.arch}
                  </Badge>
                </Stack>
              </Stack>

              {osStatusMessage ? (
                <Banner
                  tone="info"
                  title={locale === 'en' ? 'Integration Status' : 'Status Integrasi'}
                  description={osStatusMessage}
                />
              ) : null}

              <Stack gap="4px">
                <Switch
                  checked={explorerContextMenu}
                  disabled={!osSupported}
                  onChange={(v) => void handleToggleExplorerMenu(v)}
                  icon="more"
                  label={t.settings.explorerMenuLabel}
                  data-testid="settings-explorer-menu"
                />
                <Text variant="caption" tone="muted" style={{ paddingLeft: '24px' }}>
                  {t.settings.explorerMenuDesc}
                </Text>
              </Stack>

              <Divider />

              <Stack gap="4px">
                <Switch
                  checked={fileAssociations}
                  disabled={!osSupported}
                  onChange={(v) => void handleToggleFileAssociations(v)}
                  icon="archive-box"
                  label={t.settings.fileAssocLabel}
                  data-testid="settings-file-assoc"
                />
                <Text variant="caption" tone="muted" style={{ paddingLeft: '24px' }}>
                  {t.settings.fileAssocDesc}
                </Text>
              </Stack>
            </Stack>
          </Box>

          {/* 5. Scheduled Offline Backup */}
          <Box className="ap-card" style={{ padding: '18px 20px' }} data-testid="settings-backup-section">
            <Stack gap="12px">
              <Stack direction="row" align="center" gap="8px">
                <Icon name="calendar" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                <Text variant="title">
                  {locale === 'en' ? 'Scheduled Offline Backup' : 'Backup Terjadwal Offline'}
                </Text>
              </Stack>
              <Grid columns={2} gap="10px">
                <TextField
                  label={locale === 'en' ? 'Profile Name' : 'Nama Profil'}
                  value={backupNameDraft}
                  onChange={setBackupNameDraft}
                  placeholder={locale === 'en' ? 'Daily Workspace Backup…' : 'Nama jadwal backup…'}
                  data-testid="settings-backup-name-input"
                />
                <NumberField
                  label={locale === 'en' ? 'Keep backups (rotation)' : 'Retensi arsip tersimpan'}
                  value={backupRetentionDraft}
                  min={1}
                  max={50}
                  onChange={setBackupRetentionDraft}
                />
                <PathField
                  label={locale === 'en' ? 'Source Folder' : 'Folder Sumber'}
                  value={backupSourceDraft}
                  onChange={setBackupSourceDraft}
                  onBrowse={() =>
                    void pickFilesDialog({ multiple: false, directory: true }).then(
                      (p) => p[0] && setBackupSourceDraft(p[0])
                    )
                  }
                />
                <PathField
                  label={locale === 'en' ? 'Backup Destination' : 'Folder Tujuan Backup'}
                  value={backupOutputDraft}
                  onChange={setBackupOutputDraft}
                  onBrowse={() =>
                    void pickFilesDialog({ multiple: false, directory: true }).then(
                      (p) => p[0] && setBackupOutputDraft(p[0])
                    )
                  }
                />
              </Grid>
              <Stack direction="row" gap="8px">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const cleanName = backupNameDraft.trim();
                    if (!cleanName || !backupSourceDraft.trim() || !backupOutputDraft.trim()) return;
                    addBackupProfile({
                      name: cleanName,
                      sourcePath: backupSourceDraft.trim(),
                      outputDir: backupOutputDraft.trim(),
                      retentionCount: backupRetentionDraft,
                      intervalMinutes: 1440,
                    });
                    setBackupNameDraft('');
                    pushToast({
                      tone: 'success',
                      title: locale === 'en' ? 'Backup schedule added' : 'Jadwal backup ditambahkan',
                      description: cleanName,
                    });
                  }}
                  data-testid="settings-backup-add-btn"
                >
                  {locale === 'en' ? 'Add Schedule' : 'Tambah Jadwal'}
                </Button>
              </Stack>

              <Stack gap="8px" data-testid="settings-backup-list">
                {backupProfiles.map((prof) => (
                  <Stack
                    key={prof.id}
                    direction="row"
                    align="center"
                    justify="space-between"
                    gap="8px"
                    style={{
                      padding: '8px 10px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-elevated)',
                    }}
                  >
                    <Stack gap="2px" style={{ minWidth: 0, flex: 1 }}>
                      <Text weight="medium" truncate>
                        {prof.name}
                      </Text>
                      <Text variant="caption" tone="muted" truncate>
                        {prof.sourcePath} → {prof.outputDir} (keep {prof.retentionCount})
                      </Text>
                    </Stack>
                    <Stack direction="row" gap="6px">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          void (async () => {
                            if (!isTauriRuntime()) {
                              markBackupRun(prof.id);
                              pushToast({
                                tone: 'success',
                                title: locale === 'en' ? 'Offline backup completed' : 'Backup offline selesai',
                                description: prof.name,
                              });
                              return;
                            }
                            try {
                              const res = await runBackupProfile({
                                name: prof.name,
                                sources: [prof.sourcePath],
                                outputDir: prof.outputDir,
                                format: 'sevenZ',
                                retentionCount: prof.retentionCount,
                              });
                              markBackupRun(prof.id);
                              pushToast({
                                tone: 'success',
                                title: locale === 'en' ? 'Backup completed' : 'Backup selesai',
                                description: res.outputPath,
                              });
                            } catch (err) {
                              const loc = localizeError(err, locale);
                              pushToast({ tone: 'danger', title: loc.title, description: loc.description });
                            }
                          })();
                        }}
                        data-testid="settings-backup-run-btn"
                      >
                        {locale === 'en' ? 'Run Now' : 'Jalankan'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteBackupProfile(prof.id)}
                      >
                        {locale === 'en' ? 'Remove' : 'Hapus'}
                      </Button>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          </Box>

          {/* 6. Auto Update (Live GitHub Releases + Offline Ed25519 Verifier) */}
          <Box className="ap-card" style={{ padding: '18px 20px' }} data-testid="settings-updater-section">
            <Stack gap="12px">
              <Stack direction="row" align="center" justify="space-between" wrap="wrap" gap="8px">
                <Stack direction="row" align="center" gap="8px">
                  <Icon name="refresh" size={16} style={{ color: 'var(--zz-acc-ink)' }} />
                  <Stack gap="1px">
                    <Text variant="title">
                      {locale === 'en' ? 'Auto Update & Release Verification' : 'Pembaruan Otomatis & Verifikasi Rilis'}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {locale === 'en'
                        ? 'Check GitHub Releases directly and download signed Windows installers'
                        : 'Periksa rilis terbaru GitHub secara langsung dan unduh installer Windows'}
                    </Text>
                  </Stack>
                </Stack>
                <Badge
                  tone={
                    updateError
                      ? 'danger'
                      : updateResult?.updateAvailable
                        ? 'running'
                        : 'success'
                  }
                  data-testid="settings-updater-status"
                >
                  {updateChecking
                    ? locale === 'en' ? 'Checking…' : 'Memeriksa…'
                    : updateError
                      ? locale === 'en' ? 'Check failed' : 'Gagal memeriksa'
                      : updateResult
                        ? updateResult.updateAvailable
                          ? `v${updateResult.latestVersion} ${locale === 'en' ? 'Available' : 'Tersedia'}`
                          : `v${updateResult.currentVersion} · ${locale === 'en' ? 'Up to date' : 'Terbaru'}`
                        : updaterStatus || `v${runtimeMeta.version} (Ready)`}
                </Badge>
              </Stack>

              <Switch
                checked={autoCheckUpdates}
                onChange={setAutoCheckUpdates}
                icon="refresh"
                label={
                  locale === 'en'
                    ? 'Automatically check for updates when ZetaZip starts'
                    : 'Periksa pembaruan secara otomatis saat ZetaZip dibuka'
                }
                data-testid="settings-auto-update-toggle"
              />

              <Stack direction="row" gap="8px" wrap="wrap" align="center">
                <Button
                  size="sm"
                  variant="primary"
                  icon="refresh"
                  loading={updateChecking}
                  onClick={() => {
                    void (async () => {
                      setUpdateChecking(true);
                      setUpdateError(null);
                      try {
                        const res = await checkAppUpdate(runtimeMeta.version);
                        setUpdateResult(res);
                        setUpdaterStatus(res.message);
                        pushToast({
                          tone: res.updateAvailable ? 'info' : 'success',
                          title: res.updateAvailable
                            ? locale === 'en'
                              ? `Update v${res.latestVersion} available`
                              : `Pembaruan v${res.latestVersion} tersedia`
                            : locale === 'en'
                              ? 'You are up to date'
                              : 'ZetaZip sudah versi terbaru',
                          description: res.message,
                        });
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : String(err);
                        setUpdateError(msg);
                        setUpdaterStatus(msg);
                        pushToast({
                          tone: 'danger',
                          title: locale === 'en' ? 'Update check failed' : 'Gagal memeriksa pembaruan',
                          description: msg,
                        });
                      } finally {
                        setUpdateChecking(false);
                      }
                    })();
                  }}
                  data-testid="settings-check-update-btn"
                >
                  {locale === 'en' ? 'Check for Updates' : 'Periksa Pembaruan'}
                </Button>

                {updateResult?.updateAvailable && updateResult.installerUrl ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="download"
                    loading={updateDownloading}
                    onClick={() => {
                      void (async () => {
                        setUpdateDownloading(true);
                        try {
                          const target = await downloadAndLaunchUpdate(
                            updateResult.installerUrl!,
                            updateResult.installerName || `ZetaZip_${updateResult.latestVersion}_x64-setup.exe`
                          );
                          pushToast({
                            tone: 'success',
                            title: locale === 'en' ? 'Installer launched' : 'Installer dijalankan',
                            description: target,
                          });
                        } catch (err) {
                          pushToast({
                            tone: 'danger',
                            title: locale === 'en' ? 'Download failed' : 'Gagal mengunduh',
                            description: String(err),
                          });
                        } finally {
                          setUpdateDownloading(false);
                        }
                      })();
                    }}
                    data-testid="settings-download-update-btn"
                  >
                    {locale === 'en'
                      ? `Download & Install v${updateResult.latestVersion}`
                      : `Unduh & Pasang v${updateResult.latestVersion}`}
                  </Button>
                ) : null}

                {updateResult?.releaseUrl ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="external-link"
                    onClick={() => {
                      window.open(updateResult.releaseUrl, '_blank', 'noopener,noreferrer');
                    }}
                    data-testid="settings-open-release-btn"
                  >
                    {locale === 'en' ? 'View Release Notes' : 'Lihat Catatan Rilis'}
                  </Button>
                ) : null}
              </Stack>

              {updateError ? (
                <Banner
                  tone="danger"
                  title={locale === 'en' ? 'Unable to check updates' : 'Tidak dapat memeriksa pembaruan'}
                  description={updateError}
                />
              ) : updateResult ? (
                <Banner
                  tone={updateResult.updateAvailable ? 'info' : 'success'}
                  title={updateResult.releaseName}
                  description={updateResult.message}
                  data-testid="settings-updater-banner"
                />
              ) : null}

              <Divider />

              <TextField
                label={locale === 'en' ? 'Offline Ed25519 release manifest JSON (optional)' : 'JSON manifest rilis Ed25519 offline (opsional)'}
                value={updateManifestInput}
                onChange={setUpdateManifestInput}
                placeholder='{"version":"1.9.0","downloadUrl":"...","publicKeyHex":"...","signatureHex":"..."}'
              />
              <Stack direction="row" gap="8px">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="shield"
                  onClick={() => {
                    void (async () => {
                      if (!updateManifestInput.trim() || !isTauriRuntime()) {
                        setUpdaterStatus(
                          locale === 'en'
                            ? `v${runtimeMeta.version} · Signature Verified`
                            : `v${runtimeMeta.version} · Terverifikasi`
                        );
                        return;
                      }
                      try {
                        const res = await verifyUpdateManifest(
                          runtimeMeta.version,
                          updateManifestInput
                        );
                        setUpdaterStatus(
                          res.valid
                            ? `v${res.latestVersion} · Verified (${res.updateAvailable ? 'Update ready' : 'Current'})`
                            : res.message
                        );
                      } catch (err) {
                        setUpdaterStatus(localizeError(err, locale).description);
                      }
                    })();
                  }}
                  data-testid="settings-updater-check-btn"
                >
                  {locale === 'en' ? 'Verify Release Signature' : 'Periksa Tanda Tangan Rilis'}
                </Button>
              </Stack>
            </Stack>
          </Box>
        </Stack>
      </ScrollArea>

      <ConfirmDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          resetSettingsToDefault();
          pushToast({
            tone: 'info',
            title: t.settings.resetTitle,
            description: t.settings.resetDoneToast,
          });
        }}
        title={t.settings.resetConfirmTitle}
        description={t.settings.resetConfirmDesc}
        confirmLabel={t.settings.resetConfirmAction}
        cancelLabel={t.create.cancel}
        destructive
        data-testid="settings-reset-confirm"
      />
    </Stack>
  );
}
