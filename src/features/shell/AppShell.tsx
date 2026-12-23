import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box } from '@/ui/primitives/Box';
import { Text } from '@/ui/primitives/Text';
import { Icon, type IconName } from '@/ui/primitives/Icon';
import { Kbd } from '@/ui/primitives/Kbd';
import { EditableSurface } from '@/ui/inputs/TextField';
import { ToastViewport, useToastStore } from '@/ui/feedback/Toast';
import { TitleBar } from '@/ui/shell/TitleBar';
import { CreateView } from '@/features/create/CreateView';
import { QuickCompressView } from '@/features/create/QuickCompressView';
import { BatchExtractView } from '@/features/extract/BatchExtractView';
import { ExtractView } from '@/features/extract/ExtractView';
import { BrowseView } from '@/features/browse/BrowseView';
import { MiniArchiveView } from '@/features/browse/MiniArchiveView';
import { QueueView } from '@/features/queue/QueueView';
import { HistoryView } from '@/features/history/HistoryView';
import { SettingsView } from '@/features/settings/SettingsView';
import { ToolsView, type ToolsTab } from '@/features/tools/ToolsView';
import { useT } from '@/i18n/strings';
import { useAppStore, type NavSection, type QuickAccessKind } from '@/stores/useAppStore';
import { useBrowseStore, type SidebarFolderNode } from '@/stores/useBrowseStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import { subscribeNativeDragDrop } from '@/ipc/dialog';
import { runBackupProfile } from '@/ipc/archive';
import {
  checkAppUpdate,
  getWindowsAccentColor,
  listSystemDisks,
  subscribeSecondInstanceAction,
  takeStartupAction,
  type StartupAction,
  type SystemDiskInfo,
} from '@/ipc/system';
import {
  closeAppWindow,
  enterMiniWindowMode,
  exitMiniWindowMode,
  fetchAppMeta,
  getIsWindowMaximized,
  minimizeAppWindow,
  showMainWindow,
  subscribeWindowResize,
  toggleMaximizeAppWindow,
} from '@/ipc/window';
import {
  isArchiveFileName,
  splitPathDirAndName,
} from '@/utils/format';
import './AppShell.css';

interface WorkspaceNavConfig {
  id: Exclude<NavSection, 'settings'>;
  icon: IconName;
  labelKey: 'browse' | 'create' | 'extract' | 'queue' | 'history' | 'tools';
}

const WORKSPACE_NAV_ITEMS: WorkspaceNavConfig[] = [
  { id: 'browse', icon: 'archive-box', labelKey: 'browse' },
  { id: 'create', icon: 'plus', labelKey: 'create' },
  { id: 'extract', icon: 'extract', labelKey: 'extract' },
  { id: 'queue', icon: 'queue', labelKey: 'queue' },
  { id: 'history', icon: 'history', labelKey: 'history' },
  { id: 'tools', icon: 'shield', labelKey: 'tools' },
];

const DYNAMIC_ACCENT_PROPS = [
  '--accent',
  '--accent-hover',
  '--accent-active',
  '--accent-contrast',
  '--accent-subtle',
  '--accent-nav-bg',
  '--accent-nav-fg',
  '--zz-acc',
  '--zz-acc-hover',
  '--zz-acc-ink',
  '--zz-acc-bg',
  '--zz-nav-on-bg',
  '--zz-nav-on-fg',
  '--zz-nav-solid-bg',
  '--zz-nav-solid-fg',
  '--zz-selected-bg',
  '--zz-selected-hover',
  '--zz-selected-active',
  '--zz-selected-fg',
  '--zz-chip-on-bg',
  '--zz-chip-on-fg',
  '--zz-row-sel-bg',
  '--zz-row-key-bg',
  '--zz-dropzone-bg',
  '--zz-dropzone-border',
  '--status-running-fg',
  '--status-running-bg',
] as const;

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('')}`;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function channelLum(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: [number, number, number]): number {
  return 0.2126 * channelLum(rgb[0]) + 0.7152 * channelLum(rgb[1]) + 0.0722 * channelLum(rgb[2]);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureAccessibleFg(
  base: [number, number, number],
  bg: [number, number, number],
  isDark: boolean,
  minRatio = 5.0
): [number, number, number] {
  const target: [number, number, number] = isDark ? [255, 255, 255] : [0, 0, 0];
  for (let step = 0; step <= 20; step += 1) {
    const candidate = mixRgb(base, target, step / 20);
    if (contrastRatio(candidate, bg) >= minRatio) {
      return candidate;
    }
  }
  return target;
}

function applyDynamicWindowsAccent(hex: string, themeMode: 'dark' | 'light' | 'system'): void {
  const root = document.documentElement;
  const rgb = parseHexRgb(hex);
  if (!rgb) return;
  const resolvedScheme = getComputedStyle(root).colorScheme;
  const isDark =
    themeMode === 'dark' ||
    (themeMode === 'system' &&
      (resolvedScheme === 'dark' ||
        (resolvedScheme !== 'light' &&
          Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches))));

  const [r, g, b] = rgb;
  const surfaceRgb: [number, number, number] = isDark ? [24, 25, 29] : [255, 255, 255];

  // Ensure solid primary button background keeps >= 4.5:1 contrast with white or dark ink
  let primary = isDark ? mixRgb(rgb, [255, 255, 255], 0.2) : rgb;
  const whiteContrast = contrastRatio(primary, [255, 255, 255]);
  const darkContrast = contrastRatio(primary, [11, 13, 20]);
  if (!isDark && whiteContrast < 4.5 && darkContrast < 4.5) {
    primary = ensureAccessibleFg(primary, [255, 255, 255], false, 4.7);
  }
  const contrastRgb: [number, number, number] =
    contrastRatio(primary, [255, 255, 255]) >= contrastRatio(primary, [11, 13, 20])
      ? [255, 255, 255]
      : [11, 13, 20];
  const hover = isDark ? mixRgb(primary, [255, 255, 255], 0.14) : mixRgb(primary, [0, 0, 0], 0.12);
  const active = isDark ? mixRgb(primary, [0, 0, 0], 0.14) : mixRgb(primary, [0, 0, 0], 0.2);

  // Subtle active tint background: opaque pastel in light mode, translucent in dark mode
  const navBgComposite = isDark ? mixRgb(surfaceRgb, rgb, 0.2) : mixRgb([255, 255, 255], rgb, 0.12);
  const navBg = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.20)`
    : rgbToHex(navBgComposite[0], navBgComposite[1], navBgComposite[2]);
  const subtle = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.18)`
    : rgbToHex(mixRgb([255, 255, 255], rgb, 0.11)[0], mixRgb([255, 255, 255], rgb, 0.11)[1], mixRgb([255, 255, 255], rgb, 0.11)[2]);
  const navHoverBg = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.28)`
    : rgbToHex(...mixRgb([255, 255, 255], rgb, 0.18));
  const navActiveBg = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.34)`
    : rgbToHex(...mixRgb([255, 255, 255], rgb, 0.24));

  // Enforce >= 5.6:1 contrast for active text & icons against the tint background
  const navFgBase = isDark ? mixRgb(rgb, [255, 255, 255], 0.55) : mixRgb(rgb, [0, 0, 0], 0.34);
  const navFgRgb = ensureAccessibleFg(navFgBase, navBgComposite, isDark, 5.6);

  const primaryHex = rgbToHex(primary[0], primary[1], primary[2]);
  const hoverHex = rgbToHex(hover[0], hover[1], hover[2]);
  const contrastHex = rgbToHex(contrastRgb[0], contrastRgb[1], contrastRgb[2]);
  const navFgHex = rgbToHex(navFgRgb[0], navFgRgb[1], navFgRgb[2]);
  const dropBg = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.08)`
    : rgbToHex(...mixRgb([255, 255, 255], rgb, 0.06));
  const dropBorder = isDark
    ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, 0.42)`
    : rgbToHex(...mixRgb([255, 255, 255], rgb, 0.38));

  root.style.setProperty('--accent', primaryHex);
  root.style.setProperty('--accent-hover', hoverHex);
  root.style.setProperty('--accent-active', rgbToHex(active[0], active[1], active[2]));
  root.style.setProperty('--accent-contrast', contrastHex);
  root.style.setProperty('--accent-subtle', subtle);
  root.style.setProperty('--accent-nav-bg', navBg);
  root.style.setProperty('--accent-nav-fg', navFgHex);
  root.style.setProperty('--zz-acc', primaryHex);
  root.style.setProperty('--zz-acc-hover', hoverHex);
  root.style.setProperty('--zz-acc-ink', navFgHex);
  root.style.setProperty('--zz-acc-bg', subtle);
  root.style.setProperty('--zz-nav-on-bg', navBg);
  root.style.setProperty('--zz-nav-on-fg', navFgHex);
  root.style.setProperty('--zz-nav-solid-bg', primaryHex);
  root.style.setProperty('--zz-nav-solid-fg', contrastHex);
  root.style.setProperty('--zz-selected-bg', navBg);
  root.style.setProperty('--zz-selected-hover', navHoverBg);
  root.style.setProperty('--zz-selected-active', navActiveBg);
  root.style.setProperty('--zz-selected-fg', navFgHex);
  root.style.setProperty('--zz-chip-on-bg', navBg);
  root.style.setProperty('--zz-chip-on-fg', navFgHex);
  root.style.setProperty('--zz-row-sel-bg', navBg);
  root.style.setProperty('--zz-row-key-bg', navHoverBg);
  root.style.setProperty('--zz-dropzone-bg', dropBg);
  root.style.setProperty('--zz-dropzone-border', dropBorder);
  root.style.setProperty('--status-running-fg', navFgHex);
  root.style.setProperty('--status-running-bg', navBg);
}

function clearDynamicWindowsAccent(): void {
  const root = document.documentElement;
  for (const prop of DYNAMIC_ACCENT_PROPS) {
    root.style.removeProperty(prop);
  }
}

function handleActionKeyDown(event: React.KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key === 'Enter') {
    event.preventDefault();
    onActivate();
  } else if (event.key === ' ') {
    event.preventDefault();
  }
}

function handleActionKeyUp(event: React.KeyboardEvent<HTMLElement>, onActivate: () => void) {
  if (event.key === ' ') {
    event.preventDefault();
    onActivate();
  }
}

export function AppShell() {
  const activeNav = useAppStore((s) => s.activeNav);
  const activeQuickAccess = useAppStore((s) => s.activeQuickAccess);
  const activeDiskPath = useAppStore((s) => s.activeDiskPath);
  const autoCheckUpdates = useAppStore((s) => s.autoCheckUpdates);
  const pushToast = useToastStore((s) => s.push);
  const theme = useAppStore((s) => s.theme);
  const accent = useAppStore((s) => s.accent);
  const density = useAppStore((s) => s.density);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const locale = useAppStore((s) => s.locale);
  const isMaximized = useAppStore((s) => s.isMaximized);
  const runtimeMeta = useAppStore((s) => s.runtimeMeta);
  const archiveTabs = useAppStore((s) => s.archiveTabs);
  const activeArchiveTabId = useAppStore((s) => s.activeArchiveTabId);

  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const setActiveQuickAccess = useAppStore((s) => s.setActiveQuickAccess);
  const openArchiveTab = useAppStore((s) => s.openArchiveTab);
  const setIsMaximized = useAppStore((s) => s.setIsMaximized);
  const setRuntimeMeta = useAppStore((s) => s.setRuntimeMeta);

  const browseArchiveName = useBrowseStore((s) => s.archiveName);
  const browseArchivePath = useBrowseStore((s) => s.archivePath);
  const browseCurrentFolder = useBrowseStore((s) => s.currentFolder);
  const browseHistoryStack = useBrowseStore((s) => s.historyStack);
  const browseHistoryIndex = useBrowseStore((s) => s.historyIndex);
  const browseFolderTree = useBrowseStore((s) => s.folderTree);
  const browseTotalEntriesCount = useBrowseStore((s) => s.totalEntriesCount);
  const browseExpandedFolders = useBrowseStore((s) => s.expandedFolders);
  const browseSearch = useBrowseStore((s) => s.search);
  const browseCategoryFilter = useBrowseStore((s) => s.categoryFilter);
  const browseViewMode = useBrowseStore((s) => s.viewMode);
  const browseCanEdit = useBrowseStore((s) => s.canEditArchive);
  const browseHasSelection = useBrowseStore((s) => s.hasSelection);
  const browseHandlers = useBrowseStore((s) => s.handlers);
  const searchFocusTick = useBrowseStore((s) => s.searchInputFocusTick);

  const navigateFolder = useBrowseStore((s) => s.navigateFolder);
  const goBack = useBrowseStore((s) => s.goBack);
  const goForward = useBrowseStore((s) => s.goForward);
  const goUp = useBrowseStore((s) => s.goUp);
  const toggleFolderExpanded = useBrowseStore((s) => s.toggleFolderExpanded);
  const setBrowseSearch = useBrowseStore((s) => s.setSearch);
  const setCategoryFilter = useBrowseStore((s) => s.setCategoryFilter);
  const setViewMode = useBrowseStore((s) => s.setViewMode);
  const requestSearchFocus = useBrowseStore((s) => s.requestSearchFocus);

  const jobs = useJobStore((s) => s.jobs);

  const [droppedCreatePaths, setDroppedCreatePaths] = useState<string[]>([]);
  const [droppedExtractArchive, setDroppedExtractArchive] = useState<string | null>(null);
  const [droppedExtractBatch, setDroppedExtractBatch] = useState<string[]>([]);
  const [droppedExtractMode, setDroppedExtractMode] = useState<'smart' | 'here' | 'archiveFolder' | undefined>(undefined);
  const [droppedBrowseArchive, setDroppedBrowseArchive] = useState<string | null>(null);
  const [systemDisks, setSystemDisks] = useState<SystemDiskInfo[]>([]);
  const [miniArchivePath, setMiniArchivePath] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (params.get('mini') === '1' && params.get('archive')) {
      return params.get('archive');
    }
    return null;
  });
  const [quickCompressTask, setQuickCompressTask] = useState<{
    paths: string[];
    format: 'zip' | 'sevenZ' | 'rar' | 'tarZst';
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const qFmt = params.get('quick');
    const qPaths = params.get('paths')?.split('|').filter(Boolean) ?? [];
    const qPath = params.get('path');
    const allPaths = qPaths.length > 0 ? qPaths : qPath ? [qPath] : [];
    if (
      allPaths.length > 0 &&
      (qFmt === 'zip' || qFmt === 'sevenZ' || qFmt === 'rar' || qFmt === 'tarZst')
    ) {
      return { paths: allPaths, format: qFmt };
    }
    return null;
  });
  const [batchExtractTask, setBatchExtractTask] = useState<{
    paths: string[];
    mode: 'smart' | 'here';
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const bMode = params.get('batchExtract');
    const bPaths = params.get('paths')?.split('|').filter(Boolean) ?? [];
    if (bPaths.length > 0 && (bMode === 'smart' || bMode === 'here')) {
      return { paths: bPaths, mode: bMode };
    }
    return null;
  });
  const [hashTargetPath, setHashTargetPath] = useState<string | null>(null);
  const [toolsTab, setToolsTab] = useState<ToolsTab>('checksum');

  const t = useT(locale);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dataset.theme = theme;
    root.dataset.accent = accent;
    root.dataset.density = density;
    root.dataset.reducedMotion = reducedMotion ? 'true' : 'false';

    if (accent !== 'windows') {
      clearDynamicWindowsAccent();
      return;
    }

    let cancelled = false;
    const syncWindowsAccent = () => {
      void getWindowsAccentColor().then((hex) => {
        if (!cancelled) {
          applyDynamicWindowsAccent(hex, theme);
        }
      });
    };
    syncWindowsAccent();
    window.addEventListener('focus', syncWindowsAccent);
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', syncWindowsAccent);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncWindowsAccent);
      mq?.removeEventListener?.('change', syncWindowsAccent);
    };
  }, [locale, theme, accent, density, reducedMotion]);

  // Disable native WebView right-click context menu globally
  useEffect(() => {
    const suppressNativeMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    window.addEventListener('contextmenu', suppressNativeMenu);
    return () => window.removeEventListener('contextmenu', suppressNativeMenu);
  }, []);

  // Load mounted OS disks for Quick Access sidebar & in-app File Explorer
  useEffect(() => {
    let active = true;
    void listSystemDisks()
      .then((disks) => {
        if (active) setSystemDisks(disks);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Automatic silent startup update check (Tauri desktop only)
  useEffect(() => {
    if (!isTauriRuntime() || !autoCheckUpdates) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void checkAppUpdate(runtimeMeta.version)
        .then((res) => {
          if (active && res.updateAvailable) {
            pushToast({
              tone: 'info',
              title: locale === 'en' ? `Update available: v${res.latestVersion}` : `Pembaruan tersedia: v${res.latestVersion}`,
              description: locale === 'en' ? 'Open Settings to download & install.' : 'Buka Pengaturan untuk mengunduh & memasang.',
            });
          }
        })
        .catch(() => {});
    }, 3500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [autoCheckUpdates, locale, pushToast, runtimeMeta.version]);

  // Global ZetaZip shortcuts: Ctrl+F focuses Search, Ctrl+, opens Settings
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (activeNav !== 'browse') {
          setActiveNav('browse');
        }
        requestSearchFocus();
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setActiveNav('settings');
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [activeNav, requestSearchFocus, setActiveNav]);

  useEffect(() => {
    if (searchFocusTick > 0) {
      const editable = searchBoxRef.current?.querySelector('[data-testid="browse-search"]') as HTMLElement | null;
      editable?.focus();
    }
  }, [searchFocusTick]);

  const applyStartupAction = useCallback(
    (action: StartupAction | null) => {
      if (!action || action.paths.length === 0) return;
      if (action.mode === 'openBrowse') {
        setQuickCompressTask(null);
        setBatchExtractTask(null);
        setMiniArchivePath(action.paths[0]!);
        void enterMiniWindowMode();
      } else if (
        action.mode === 'quickCompressZip' ||
        action.mode === 'quickCompress7z' ||
        action.mode === 'quickCompressRar' ||
        action.mode === 'quickCompressTarZst'
      ) {
        const formatMap = {
          quickCompressZip: 'zip',
          quickCompress7z: 'sevenZ',
          quickCompressRar: 'rar',
          quickCompressTarZst: 'tarZst',
        } as const;
        const targetFmt = formatMap[action.mode];
        setMiniArchivePath(null);
        setBatchExtractTask(null);
        setQuickCompressTask((prev) => {
          if (prev && prev.format === targetFmt) {
            const merged = [...prev.paths];
            for (const p of action.paths) {
              if (!merged.includes(p)) merged.push(p);
            }
            return { format: targetFmt, paths: merged };
          }
          return { format: targetFmt, paths: action.paths };
        });
        void enterMiniWindowMode(action.paths.length > 1 ? 'batch' : 'task');
      } else if (action.mode === 'extractSmart' || action.mode === 'extractHere') {
        const bMode = action.mode === 'extractSmart' ? 'smart' : 'here';
        setMiniArchivePath(null);
        setQuickCompressTask(null);
        setBatchExtractTask((prev) => {
          if (prev && prev.mode === bMode) {
            const merged = [...prev.paths];
            for (const p of action.paths) {
              if (!merged.includes(p)) merged.push(p);
            }
            return { mode: bMode, paths: merged };
          }
          return { mode: bMode, paths: action.paths };
        });
        void enterMiniWindowMode(action.paths.length > 1 ? 'batch' : 'task');
      } else if (action.mode === 'extractTo') {
        setDroppedExtractMode('archiveFolder');
        setDroppedExtractBatch(action.paths);
        setDroppedExtractArchive(action.paths[0]!);
        setActiveNav('extract');
      } else if (action.mode === 'hashFile') {
        setHashTargetPath(action.paths[0]!);
        setToolsTab('checksum');
        setActiveNav('tools');
      } else {
        setDroppedCreatePaths((prev) => {
          const merged = [...prev];
          for (const p of action.paths) {
            if (!merged.includes(p)) merged.push(p);
          }
          return merged;
        });
        setActiveNav('create');
      }
    },
    [setActiveNav]
  );

  useEffect(() => {
    let active = true;
    let cleanupResize: (() => void) | undefined;
    let cleanupDrop: (() => void) | undefined;
    let cleanupSingleInstance: (() => void) | undefined;

    void fetchAppMeta().then((meta) => {
      if (active) setRuntimeMeta(meta);
    });

    void takeStartupAction()
      .then((action) => {
        if (active) applyStartupAction(action);
      })
      .finally(() => {
        if (!active) return;
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            if (active) void showMainWindow();
          });
        });
      });

    void subscribeSecondInstanceAction((action) => {
      if (active) applyStartupAction(action);
    }).then((unlisten) => {
      if (active) cleanupSingleInstance = unlisten;
      else unlisten();
    });

    void getIsWindowMaximized().then((maximized) => {
      if (active) setIsMaximized(maximized);
    });

    void subscribeWindowResize((maximized) => {
      if (active) setIsMaximized(maximized);
    }).then((unlisten) => {
      if (active) cleanupResize = unlisten;
      else unlisten();
    });

    void subscribeNativeDragDrop((paths) => {
      if (!active || paths.length === 0) return;
      const currentNav = useAppStore.getState().activeNav;
      if (paths.length === 1 && isArchiveFileName(paths[0]!) && currentNav === 'extract') {
        setDroppedExtractArchive(paths[0]!);
      } else if (paths.length === 1 && isArchiveFileName(paths[0]!) && currentNav === 'browse') {
        const p = paths[0]!;
        openArchiveTab({ path: p, name: splitPathDirAndName(p).name || p, encrypted: false });
        setDroppedBrowseArchive(p);
      } else {
        setActiveNav('create');
        setDroppedCreatePaths(paths);
      }
    }).then((unlisten) => {
      if (active) cleanupDrop = unlisten;
      else unlisten();
    });

    return () => {
      active = false;
      cleanupResize?.();
      cleanupDrop?.();
      cleanupSingleInstance?.();
    };
  }, [applyStartupAction, openArchiveTab, setActiveNav, setIsMaximized, setRuntimeMeta]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const state = useAppStore.getState();
        const now = Date.now();
        for (const prof of state.backupProfiles) {
          const intervalMs = Math.max(1, prof.intervalMinutes) * 60_000;
          if (prof.lastRunAt !== null && now - prof.lastRunAt < intervalMs) {
            continue;
          }
          try {
            await runBackupProfile({
              name: prof.name,
              sources: [prof.sourcePath],
              outputDir: prof.outputDir,
              format: 'sevenZ',
              retentionCount: prof.retentionCount,
            });
            state.markBackupRun(prof.id);
          } catch {
            // Skip failed backup cycle
          }
        }
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(() => {
      void tick();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    if (isTauriRuntime()) {
      const next = await toggleMaximizeAppWindow();
      setIsMaximized(next);
    } else {
      setIsMaximized(!isMaximized);
    }
  }, [isMaximized, setIsMaximized]);

  const handleOpenAnotherArchive = useCallback(() => {
    // Open ZetaZip's built-in File Explorer view (This PC: Quick Access + All Disks)
    setActiveQuickAccess('this-pc', null);
  }, [setActiveQuickAccess]);

  const runningJobs = useMemo(
    () => Object.values(jobs).filter((j) => j.status === 'running' || j.status === 'queued'),
    [jobs]
  );
  const isCompactMode = Boolean(miniArchivePath || quickCompressTask || batchExtractTask);

  const activeTabRecord = useMemo(
    () => archiveTabs.find((tab) => tab.id === activeArchiveTabId) ?? null,
    [archiveTabs, activeArchiveTabId]
  );

  const canGoBack = browseHistoryIndex > 0;
  const canGoForward = browseHistoryIndex < browseHistoryStack.length - 1;
  const canGoUp = Boolean(browseCurrentFolder);

  const breadcrumbParts = useMemo(() => {
    if (!browseCurrentFolder) return [];
    return browseCurrentFolder.split('/').filter(Boolean);
  }, [browseCurrentFolder]);

  const renderFolderTreeNodes = (nodes: SidebarFolderNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      const hasKids = node.children.length > 0;
      const isExpanded = Boolean(browseExpandedFolders[node.path]);
      const isActive = activeNav === 'browse' && !activeQuickAccess && browseCurrentFolder === node.path;
      const paddingLeft = depth === 1 ? 24 : depth === 2 ? 40 : 40 + (depth - 2) * 14;
      return (
        <React.Fragment key={node.path}>
          <Box
            role="button"
            tabIndex={0}
            data-testid={`sidebar-folder-${node.path.replace(/\//g, '-')}`}
            data-tree="true"
            className={`zz-nav ${isActive ? 'on' : ''}`}
            style={{ paddingLeft: `${paddingLeft}px` }}
            onClick={() => {
              if (activeNav !== 'browse') setActiveNav('browse');
              if (activeQuickAccess) setActiveQuickAccess(null);
              navigateFolder(node.path);
              if (hasKids && !isExpanded) {
                toggleFolderExpanded(node.path);
              }
            }}
            onKeyDown={(e) =>
              handleActionKeyDown(e, () => {
                if (activeNav !== 'browse') setActiveNav('browse');
                if (activeQuickAccess) setActiveQuickAccess(null);
                navigateFolder(node.path);
              })
            }
            onKeyUp={(e) =>
              handleActionKeyUp(e, () => {
                if (activeNav !== 'browse') setActiveNav('browse');
                if (activeQuickAccess) setActiveQuickAccess(null);
                navigateFolder(node.path);
              })
            }
          >
            {hasKids ? (
              <Box
                as="span"
                style={{ display: 'inline-flex', alignItems: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFolderExpanded(node.path);
                }}
              >
                <Icon name={isExpanded ? 'chevron-down' : 'chevron-right'} size={16} className="zz-nav-ico" />
              </Box>
            ) : (
              <Box as="span" style={{ width: '16px', flex: 'none' }} />
            )}
            <Icon name="folder" size={16} className="zz-nav-ico" />
            <Text truncate className="zz-nav-text">
              {node.name}
            </Text>
            <Text className="zz-nav-count">{node.count}</Text>
          </Box>
          {hasKids && isExpanded ? renderFolderTreeNodes(node.children, depth + 1) : null}
        </React.Fragment>
      );
    });

  const paneStyle = (nav: NavSection): React.CSSProperties => ({
    display: activeNav === nav ? 'flex' : 'none',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
  });

  const renderMainContent = () => (
    <>
      <Box style={paneStyle('browse')}>
        <BrowseView
          active={activeNav === 'browse'}
          externalArchivePath={droppedBrowseArchive}
          onConsumeExternalArchive={() => setDroppedBrowseArchive(null)}
          onOpenInCreate={(paths) => {
            setDroppedCreatePaths(paths);
            setActiveNav('create');
          }}
          onOpenInExtract={(path) => {
            setDroppedExtractArchive(path);
            setActiveNav('extract');
          }}
          onOpenChecksum={(path) => {
            setHashTargetPath(path);
            setToolsTab('checksum');
            setActiveNav('tools');
          }}
        />
      </Box>
      <Box style={paneStyle('create')}>
        <CreateView
          active={activeNav === 'create'}
          externalDroppedPaths={droppedCreatePaths}
          onConsumeExternalPaths={() => setDroppedCreatePaths([])}
        />
      </Box>
      <Box style={paneStyle('extract')}>
        <ExtractView
          active={activeNav === 'extract'}
          externalArchivePath={droppedExtractArchive}
          externalArchivePaths={droppedExtractBatch}
          externalExtractMode={droppedExtractMode}
          onConsumeExternalArchive={() => {
            setDroppedExtractArchive(null);
            setDroppedExtractBatch([]);
            setDroppedExtractMode(undefined);
          }}
          onOpenInBrowse={(path) => {
            openArchiveTab({
              path,
              name: splitPathDirAndName(path).name || path,
              encrypted: false,
            });
            setDroppedBrowseArchive(path);
            setActiveNav('browse');
          }}
        />
      </Box>
      <Box style={paneStyle('queue')}>
        <QueueView />
      </Box>
      <Box style={paneStyle('history')}>
        <HistoryView
          onOpenInBrowse={(path) => {
            openArchiveTab({
              path,
              name: splitPathDirAndName(path).name || path,
              encrypted: false,
            });
            setDroppedBrowseArchive(path);
            setActiveNav('browse');
          }}
        />
      </Box>
      <Box style={paneStyle('tools')}>
        <ToolsView
          initialTab={toolsTab}
          externalHashTarget={hashTargetPath}
          onConsumeHashTarget={() => setHashTargetPath(null)}
        />
      </Box>
      <Box style={paneStyle('settings')}>
        <SettingsView />
      </Box>
    </>
  );

  const showBrowseBars = activeNav === 'browse' && !isCompactMode;

  return (
    <Box
      className="zz-window"
      data-maximized={isMaximized ? 'true' : 'false'}
      data-mini={isCompactMode ? 'true' : 'false'}
    >
      <TitleBar
        onMinimize={() => void minimizeAppWindow()}
        onToggleMaximize={() => void handleToggleMaximize()}
        onClose={() => void closeAppWindow()}
        onOpenAnotherArchive={() => void handleOpenAnotherArchive()}
        compactMode={isCompactMode}
      />

      {showBrowseBars ? (
        <>
          {/* Row 2: 48px Action Toolbar matching Design-Baru Browse */}
          <Box className="zz-toolbar" data-testid="browse-toolbar">
            <Box
              role="button"
              tabIndex={0}
              className="zz-tbtn pri"
              data-testid="browse-extract-all-btn"
              onClick={() => {
                if (browseArchivePath && !activeQuickAccess) {
                  browseHandlers?.onExtractTo();
                } else {
                  setActiveNav('extract');
                }
              }}
              onKeyDown={(e) =>
                handleActionKeyDown(e, () => {
                  if (browseArchivePath && !activeQuickAccess) {
                    browseHandlers?.onExtractTo();
                  } else {
                    setActiveNav('extract');
                  }
                })
              }
              onKeyUp={(e) =>
                handleActionKeyUp(e, () => {
                  if (browseArchivePath && !activeQuickAccess) {
                    browseHandlers?.onExtractTo();
                  } else {
                    setActiveNav('extract');
                  }
                })
              }
            >
              <Icon name="extract" size={16} />
              <Text style={{ color: '#ffffff', fontWeight: 500, fontSize: '13px' }}>{t.browse.extractToBtn}</Text>
            </Box>

            <Box
              role="button"
              tabIndex={browseArchivePath && browseCanEdit && !activeQuickAccess ? 0 : -1}
              aria-disabled={!browseArchivePath || !browseCanEdit || Boolean(activeQuickAccess) ? 'true' : undefined}
              className="zz-tbtn"
              data-testid="browse-add-btn"
              onClick={() => {
                if (browseArchivePath && browseCanEdit && !activeQuickAccess) {
                  browseHandlers?.onAddFiles();
                }
              }}
              onKeyDown={(e) => {
                if (browseArchivePath && browseCanEdit && !activeQuickAccess) {
                  handleActionKeyDown(e, () => browseHandlers?.onAddFiles());
                }
              }}
              onKeyUp={(e) => {
                if (browseArchivePath && browseCanEdit && !activeQuickAccess) {
                  handleActionKeyUp(e, () => browseHandlers?.onAddFiles());
                }
              }}
            >
              <Icon name="plus" size={16} />
              <Text style={{ fontSize: '13px' }}>{locale === 'en' ? 'Add' : 'Tambah'}</Text>
            </Box>

            <Box
              role="button"
              tabIndex={0}
              className="zz-tbtn"
              data-testid="toolbar-new-archive"
              onClick={() => setActiveNav('create')}
              onKeyDown={(e) => handleActionKeyDown(e, () => setActiveNav('create'))}
              onKeyUp={(e) => handleActionKeyUp(e, () => setActiveNav('create'))}
            >
              <Icon name="folder-plus" size={16} />
              <Text style={{ fontSize: '13px' }}>{t.browse.newArchiveBtn}</Text>
            </Box>

            <Box className="zz-tdiv" aria-hidden="true" />

            <Box
              role="button"
              tabIndex={browseArchivePath && !activeQuickAccess ? 0 : -1}
              aria-disabled={!browseArchivePath || Boolean(activeQuickAccess) ? 'true' : undefined}
              className="zz-tbtn"
              data-testid="browse-test-btn"
              onClick={() => {
                if (browseArchivePath && !activeQuickAccess) browseHandlers?.onTest();
              }}
              onKeyDown={(e) => {
                if (browseArchivePath && !activeQuickAccess) {
                  handleActionKeyDown(e, () => browseHandlers?.onTest());
                }
              }}
              onKeyUp={(e) => {
                if (browseArchivePath && !activeQuickAccess) {
                  handleActionKeyUp(e, () => browseHandlers?.onTest());
                }
              }}
            >
              <Icon name="shield" size={16} />
              <Text style={{ fontSize: '13px' }}>{locale === 'en' ? 'Test archive' : t.browse.testBtn}</Text>
            </Box>

            <Box
              role="button"
              tabIndex={browseArchivePath && browseCanEdit && browseHasSelection && !activeQuickAccess ? 0 : -1}
              aria-disabled={
                !browseArchivePath || !browseCanEdit || !browseHasSelection || Boolean(activeQuickAccess)
                  ? 'true'
                  : undefined
              }
              className="zz-tbtn"
              data-testid="browse-delete-btn"
              onClick={() => {
                if (browseArchivePath && browseCanEdit && browseHasSelection && !activeQuickAccess) {
                  browseHandlers?.onDelete();
                }
              }}
              onKeyDown={(e) => {
                if (browseArchivePath && browseCanEdit && browseHasSelection && !activeQuickAccess) {
                  handleActionKeyDown(e, () => browseHandlers?.onDelete());
                }
              }}
              onKeyUp={(e) => {
                if (browseArchivePath && browseCanEdit && browseHasSelection && !activeQuickAccess) {
                  handleActionKeyUp(e, () => browseHandlers?.onDelete());
                }
              }}
            >
              <Icon name="trash" size={16} />
              <Text style={{ fontSize: '13px' }}>{t.browse.deleteBtn}</Text>
            </Box>

            <Box className="zz-toolbar-right">
              <Box ref={searchBoxRef} className="zz-search-box">
                <Icon name="search" size={16} style={{ color: 'var(--zz-t3)' }} />
                <EditableSurface
                  value={browseSearch}
                  onChange={setBrowseSearch}
                  placeholder={t.browse.searchPlaceholder}
                  role="searchbox"
                  ariaLabel={t.browse.searchPlaceholder}
                  testId="browse-search"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setBrowseSearch('');
                    }
                  }}
                />
                {browseSearch ? (
                  <Box
                    role="button"
                    tabIndex={0}
                    aria-label="Clear search"
                    className="zz-tab-close"
                    onClick={() => setBrowseSearch('')}
                    onKeyDown={(e) => handleActionKeyDown(e, () => setBrowseSearch(''))}
                    onKeyUp={(e) => handleActionKeyUp(e, () => setBrowseSearch(''))}
                  >
                    <Icon name="close" size={12} />
                  </Box>
                ) : (
                  <Kbd>Ctrl+F</Kbd>
                )}
              </Box>

              <Box className="zz-view-switch" role="group" aria-label="View mode">
                <Box
                  role="button"
                  tabIndex={0}
                  aria-label={t.browse.viewDetails}
                  aria-pressed={browseViewMode === 'details'}
                  data-testid="browse-view-mode-table"
                  data-active={browseViewMode === 'details' ? 'true' : 'false'}
                  className="zz-view-btn"
                  onClick={() => setViewMode('details')}
                  onKeyDown={(e) => handleActionKeyDown(e, () => setViewMode('details'))}
                  onKeyUp={(e) => handleActionKeyUp(e, () => setViewMode('details'))}
                >
                  <Icon name="table" size={16} />
                </Box>
                <Box
                  role="button"
                  tabIndex={0}
                  aria-label={t.browse.viewTiles}
                  aria-pressed={browseViewMode === 'tiles'}
                  data-testid="browse-view-mode-tiles"
                  data-active={browseViewMode === 'tiles' ? 'true' : 'false'}
                  className="zz-view-btn"
                  onClick={() => setViewMode('tiles')}
                  onKeyDown={(e) => handleActionKeyDown(e, () => setViewMode('tiles'))}
                  onKeyUp={(e) => handleActionKeyUp(e, () => setViewMode('tiles'))}
                >
                  <Icon name="tiles" size={16} />
                </Box>
              </Box>
            </Box>
          </Box>

          {/* Row 3: 48px Address & Filter Bar (exact match to ZetaZip/Main.dc.html & Light.dc.html) */}
          <Box className="zz-navbar" data-testid="browse-navbar">
            <Box
              role="button"
              tabIndex={canGoBack ? 0 : -1}
              aria-label="Back"
              aria-disabled={!canGoBack ? 'true' : undefined}
              data-testid="browse-nav-back"
              className="zz-nav-ibtn"
              onClick={goBack}
              onKeyDown={(e) => canGoBack && handleActionKeyDown(e, goBack)}
              onKeyUp={(e) => canGoBack && handleActionKeyUp(e, goBack)}
            >
              <Icon name="arrow-left" size={16} />
            </Box>

            <Box
              role="button"
              tabIndex={canGoForward ? 0 : -1}
              aria-label="Forward"
              aria-disabled={!canGoForward ? 'true' : undefined}
              data-testid="browse-nav-forward"
              className="zz-nav-ibtn"
              onClick={goForward}
              onKeyDown={(e) => canGoForward && handleActionKeyDown(e, goForward)}
              onKeyUp={(e) => canGoForward && handleActionKeyUp(e, goForward)}
            >
              <Icon name="arrow-right" size={16} />
            </Box>

            <Box
              role="button"
              tabIndex={canGoUp ? 0 : -1}
              aria-label="Up one level"
              aria-disabled={!canGoUp ? 'true' : undefined}
              data-testid="browse-nav-up"
              className="zz-nav-ibtn"
              onClick={goUp}
              onKeyDown={(e) => canGoUp && handleActionKeyDown(e, goUp)}
              onKeyUp={(e) => canGoUp && handleActionKeyUp(e, goUp)}
            >
              <Icon name="arrow-up" size={16} />
            </Box>

            <Box className="zz-address-bar" data-testid="browse-address-bar">
              <Icon
                name={
                  activeQuickAccess === 'disk'
                    ? 'hard-drive'
                    : activeQuickAccess === 'this-pc'
                      ? 'desktop'
                      : activeQuickAccess
                        ? 'folder'
                        : 'archive-box'
                }
                size={16}
                style={{ color: 'var(--zz-t3)' }}
              />
              {activeQuickAccess ? (
                <Text style={{ color: 'var(--zz-t1)', fontSize: '13px' }}>
                  {activeQuickAccess === 'desktop'
                    ? t.nav.desktop
                    : activeQuickAccess === 'downloads'
                      ? t.nav.downloads
                      : activeQuickAccess === 'documents'
                        ? t.nav.documents
                        : activeQuickAccess === 'this-pc'
                          ? locale === 'en' ? 'This PC — File Explorer' : 'PC Ini — Penjelajah Berkas'
                          : activeDiskPath ?? (locale === 'en' ? 'Local Disk' : 'Disk Lokal')}
                </Text>
              ) : browseArchiveName ? (
                <>
                  <Box
                    role="button"
                    tabIndex={0}
                    className="zz-crumb"
                    data-current={breadcrumbParts.length === 0 ? 'true' : 'false'}
                    onClick={() => navigateFolder('')}
                    onKeyDown={(e) => handleActionKeyDown(e, () => navigateFolder(''))}
                    onKeyUp={(e) => handleActionKeyUp(e, () => navigateFolder(''))}
                  >
                    {browseArchiveName}
                  </Box>
                  {breadcrumbParts.map((part, idx) => {
                    const target = breadcrumbParts.slice(0, idx + 1).join('/');
                    const isLast = idx === breadcrumbParts.length - 1;
                    return (
                      <React.Fragment key={target}>
                        <Icon name="chevron-right" size={14} style={{ color: 'var(--zz-t3)' }} />
                        <Box
                          role="button"
                          tabIndex={0}
                          className="zz-crumb"
                          data-current={isLast ? 'true' : 'false'}
                          onClick={() => navigateFolder(target)}
                          onKeyDown={(e) => handleActionKeyDown(e, () => navigateFolder(target))}
                          onKeyUp={(e) => handleActionKeyUp(e, () => navigateFolder(target))}
                        >
                          {part}
                        </Box>
                      </React.Fragment>
                    );
                  })}
                </>
              ) : (
                <Text style={{ color: 'var(--zz-t3)', fontSize: '14px' }}>
                  {t.browse.emptyTitle}
                </Text>
              )}
              <Icon name="chevron-down" size={14} style={{ marginLeft: 'auto', color: 'var(--zz-t3)' }} />
            </Box>

            <Box className="zz-filter-chips" role="group" aria-label="Category filter">
              {(
                [
                  { id: 'all', label: t.browse.filterAll },
                  { id: 'images', label: t.browse.filterImages },
                  { id: 'vectors', label: t.browse.filterVectors },
                  { id: 'documents', label: t.browse.filterDocuments },
                ] as const
              ).map((chip) => {
                const isOn = browseCategoryFilter === chip.id;
                return (
                  <Box
                    key={chip.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isOn}
                    data-testid={`browse-chip-${chip.id}`}
                    className={`zz-chip ${isOn ? 'on' : ''}`}
                    onClick={() => setCategoryFilter(chip.id)}
                    onKeyDown={(e) => handleActionKeyDown(e, () => setCategoryFilter(chip.id))}
                    onKeyUp={(e) => handleActionKeyUp(e, () => setCategoryFilter(chip.id))}
                  >
                    <Text style={{ fontSize: '13px', color: 'inherit' }}>{chip.label}</Text>
                  </Box>
                );
              })}
            </Box>
          </Box>
        </>
      ) : null}

      <Box className="zz-main-shell">
        {!isCompactMode ? (
          <Box as="nav" aria-label={t.nav.landmarkLabel} className="zz-sidebar">
            <Box className="zz-sidebar-scroll">
              {activeNav === 'browse' && browseArchiveName ? (
                <>
                  <Text className="zz-lbl" style={{ marginBottom: '8px' }}>
                    {t.nav.archiveSection}
                  </Text>
                  <Box className="zz-nav-group">
                    <Box
                      role="button"
                      tabIndex={0}
                      className={`zz-nav ${
                        activeNav === 'browse' && !activeQuickAccess && browseCurrentFolder === '' ? 'on' : ''
                      }`}
                      style={{ color: 'var(--zz-t1)' }}
                      onClick={() => {
                        setActiveQuickAccess(null);
                        setActiveNav('browse');
                        navigateFolder('');
                      }}
                      onKeyDown={(e) =>
                        handleActionKeyDown(e, () => {
                          setActiveQuickAccess(null);
                          setActiveNav('browse');
                          navigateFolder('');
                        })
                      }
                      onKeyUp={(e) =>
                        handleActionKeyUp(e, () => {
                          setActiveQuickAccess(null);
                          setActiveNav('browse');
                          navigateFolder('');
                        })
                      }
                    >
                      <Box
                        as="span"
                        style={{ display: 'inline-flex', alignItems: 'center' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFolderExpanded('');
                        }}
                      >
                        <Icon
                          name={browseExpandedFolders[''] !== false ? 'chevron-down' : 'chevron-right'}
                          size={16}
                          className="zz-nav-ico"
                        />
                      </Box>
                      <Icon name={activeTabRecord?.encrypted ? 'lock' : 'archive-box'} size={16} className="zz-nav-ico" />
                      <Text truncate className="zz-nav-text">
                        {browseArchiveName}
                      </Text>
                      <Text className="zz-nav-count">{browseTotalEntriesCount}</Text>
                    </Box>
                    {browseExpandedFolders[''] !== false ? renderFolderTreeNodes(browseFolderTree, 1) : null}
                  </Box>
                </>
              ) : null}

              {activeNav !== 'browse' ? (
                <>
                  <Text className="zz-lbl" style={{ margin: '0 0 8px' }}>
                    {t.nav.workspaceSection}
                  </Text>
                  <Box className="zz-nav-group" role="tablist" aria-orientation="vertical" style={{ marginBottom: '24px' }}>
                    {WORKSPACE_NAV_ITEMS.map((item) => {
                      const isActive = item.id === activeNav && !activeQuickAccess;
                      const isSolidActive = isActive && item.id === 'queue';
                      return (
                        <Box
                          key={item.id}
                          role="tab"
                          tabIndex={0}
                          aria-selected={isActive}
                          data-testid={`sidebar-nav-${item.id}`}
                          data-active={isActive ? 'true' : 'false'}
                          data-solid={isSolidActive ? 'true' : undefined}
                          className={`zz-nav ${isActive ? 'on' : ''}`}
                          onClick={() => {
                            if (item.id === 'browse') setActiveQuickAccess(null);
                            setActiveNav(item.id);
                          }}
                          onKeyDown={(e) =>
                            handleActionKeyDown(e, () => {
                              if (item.id === 'browse') setActiveQuickAccess(null);
                              setActiveNav(item.id);
                            })
                          }
                          onKeyUp={(e) =>
                            handleActionKeyUp(e, () => {
                              if (item.id === 'browse') setActiveQuickAccess(null);
                              setActiveNav(item.id);
                            })
                          }
                        >
                          <Icon name={item.icon} size={16} className="zz-nav-ico" />
                          <Text truncate className="zz-nav-text">
                            {t.nav[item.labelKey]}
                          </Text>
                          {item.id === 'queue' ? (
                            <Text className="zz-nav-badge">{runningJobs.length}</Text>
                          ) : null}
                        </Box>
                      );
                    })}
                  </Box>
                </>
              ) : null}

              <Text
                className="zz-lbl"
                style={{
                  margin:
                    activeNav === 'browse' && browseArchiveName
                      ? '24px 0 8px'
                      : '0 0 8px',
                }}
              >
                {t.nav.quickAccessSection}
              </Text>
              <Box className="zz-nav-group">
                {(
                  [
                    { id: 'this-pc', icon: 'desktop', label: locale === 'en' ? 'This PC' : 'PC Ini', color: 'var(--accent)' },
                    { id: 'desktop', icon: 'desktop', label: t.nav.desktop, color: '#0284c7' },
                    { id: 'downloads', icon: 'download', label: t.nav.downloads, color: '#0d9488' },
                    { id: 'documents', icon: 'file-text', label: t.nav.documents, color: '#64748b' },
                  ] as Array<{ id: QuickAccessKind; icon: IconName; label: string; color: string }>
                ).map((qa) => {
                  const isOn = activeNav === 'browse' && activeQuickAccess === qa.id;
                  return (
                    <Box
                      key={qa.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`sidebar-qa-${qa.id}`}
                      className={`zz-nav ${isOn ? 'on' : ''}`}
                      onClick={() => setActiveQuickAccess(qa.id, null)}
                      onKeyDown={(e) => handleActionKeyDown(e, () => setActiveQuickAccess(qa.id, null))}
                      onKeyUp={(e) => handleActionKeyUp(e, () => setActiveQuickAccess(qa.id, null))}
                    >
                      <Icon
                        name={qa.icon}
                        size={16}
                        className="zz-nav-ico"
                        style={!isOn && activeNav === 'browse' && theme === 'light' ? { color: qa.color } : undefined}
                      />
                      <Text truncate className="zz-nav-text">
                        {qa.label}
                      </Text>
                    </Box>
                  );
                })}
                {systemDisks.map((disk) => {
                  const isDiskOn =
                    activeNav === 'browse' &&
                    activeQuickAccess === 'disk' &&
                    activeDiskPath === disk.rootPath;
                  return (
                    <Box
                      key={disk.rootPath}
                      role="button"
                      tabIndex={0}
                      data-testid={`sidebar-disk-${disk.letter.replace(':', '')}`}
                      className={`zz-nav ${isDiskOn ? 'on' : ''}`}
                      onClick={() => setActiveQuickAccess('disk', disk.rootPath)}
                      onKeyDown={(e) =>
                        handleActionKeyDown(e, () => setActiveQuickAccess('disk', disk.rootPath))
                      }
                      onKeyUp={(e) =>
                        handleActionKeyUp(e, () => setActiveQuickAccess('disk', disk.rootPath))
                      }
                    >
                      <Icon
                        name="hard-drive"
                        size={16}
                        className="zz-nav-ico"
                      />
                      <Text truncate className="zz-nav-text">
                        {`${disk.label} (${disk.letter})`}
                      </Text>
                    </Box>
                  );
                })}
              </Box>
            </Box>

            <Box className="zz-sidebar-footer">
              <Box
                role="tab"
                tabIndex={0}
                aria-selected={activeNav === 'settings'}
                data-testid="sidebar-nav-settings"
                data-active={activeNav === 'settings' ? 'true' : 'false'}
                data-solid={activeNav === 'settings' ? 'true' : undefined}
                className={`zz-nav ${activeNav === 'settings' ? 'on' : ''}`}
                onClick={() => setActiveNav('settings')}
                onKeyDown={(e) => handleActionKeyDown(e, () => setActiveNav('settings'))}
                onKeyUp={(e) => handleActionKeyUp(e, () => setActiveNav('settings'))}
              >
                <Icon name="settings" size={16} className="zz-nav-ico" />
                <Text truncate className="zz-nav-text">
                  {t.nav.settings}
                </Text>
                <Kbd style={{ marginLeft: 'auto' }}>Ctrl ,</Kbd>
              </Box>
            </Box>
          </Box>
        ) : null}

        <Box
          as="main"
          className="zz-workspace"
          data-browse={activeNav === 'browse' && !isCompactMode ? 'true' : 'false'}
        >
          <Box className="zz-view-panel">
            {miniArchivePath ? (
              <MiniArchiveView archivePath={miniArchivePath} />
            ) : quickCompressTask ? (
              <QuickCompressView
                paths={quickCompressTask.paths}
                format={quickCompressTask.format}
                onExpandToFull={() => {
                  const pathsToKeep = quickCompressTask.paths;
                  setQuickCompressTask(null);
                  setDroppedCreatePaths(pathsToKeep);
                  setActiveNav('create');
                  void exitMiniWindowMode();
                }}
              />
            ) : batchExtractTask ? (
              <BatchExtractView
                paths={batchExtractTask.paths}
                mode={batchExtractTask.mode}
                onExpandToFull={() => {
                  const batchToKeep = batchExtractTask.paths;
                  const modeToKeep = batchExtractTask.mode;
                  setBatchExtractTask(null);
                  setDroppedExtractMode(modeToKeep);
                  setDroppedExtractBatch(batchToKeep);
                  setDroppedExtractArchive(batchToKeep[0] ?? null);
                  setActiveNav('extract');
                  void exitMiniWindowMode();
                }}
              />
            ) : (
              renderMainContent()
            )}
          </Box>
        </Box>
      </Box>

      <ToastViewport />
    </Box>
  );
}
