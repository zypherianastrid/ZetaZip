import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { LocalDirEntry } from '@/ipc/bindings/LocalDirEntry';
import type { LocalDirListing } from '@/ipc/bindings/LocalDirListing';
import type { OsIntegrationStatus } from '@/ipc/bindings/OsIntegrationStatus';
import type { PathMetaInfo } from '@/ipc/bindings/PathMetaInfo';
import type { StartupAction } from '@/ipc/bindings/StartupAction';
import { isTauriRuntime } from '@/utils/env';

export type { LocalDirEntry, LocalDirListing, OsIntegrationStatus, PathMetaInfo, StartupAction };

export async function takeStartupAction(): Promise<StartupAction | null> {
  if (!isTauriRuntime()) return null;
  return invoke<StartupAction | null>('take_startup_action');
}

export interface QuickAccessDirs {
  desktop: string | null;
  downloads: string | null;
  documents: string | null;
}

export interface SystemDiskInfo {
  letter: string;
  label: string;
  rootPath: string;
  totalBytes: number;
  freeBytes: number;
  driveType: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string | null;
  installerName: string | null;
  installerUrl: string | null;
  installerSizeBytes: number | null;
  message: string;
}

export async function subscribeSecondInstanceAction(
  onAction: (action: StartupAction) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<StartupAction>('zetazip://startup-action', (event) => {
    onAction(event.payload);
  });
}

export async function getOsIntegrationStatus(): Promise<OsIntegrationStatus> {
  if (!isTauriRuntime()) {
    return {
      supported: true,
      explorerContextMenu: false,
      fileAssociations: false,
      win11ShellAvailable: true,
      platform: 'windows',
      message: 'HKCU Windows Registry simulation active in browser preview.',
    };
  }
  return invoke<OsIntegrationStatus>('get_os_integration_status');
}

export async function setExplorerContextMenu(enabled: boolean): Promise<OsIntegrationStatus> {
  if (!isTauriRuntime()) {
    return {
      supported: true,
      explorerContextMenu: enabled,
      fileAssociations: false,
      win11ShellAvailable: true,
      platform: 'windows',
      message: enabled
        ? 'Explorer context menu enabled.'
        : 'Explorer context menu disabled.',
    };
  }
  return invoke<OsIntegrationStatus>('set_explorer_context_menu', { enabled });
}

export async function setFileAssociations(enabled: boolean): Promise<OsIntegrationStatus> {
  if (!isTauriRuntime()) {
    return {
      supported: true,
      explorerContextMenu: false,
      fileAssociations: enabled,
      win11ShellAvailable: true,
      platform: 'windows',
      message: enabled ? 'Archive file associations enabled.' : 'Archive file associations removed.',
    };
  }
  return invoke<OsIntegrationStatus>('set_file_associations', { enabled });
}

/// [OPTIMASI-NANAZIP] Opens OS Explorer selecting the file or opening the folder.
export async function revealInExplorer(path: string): Promise<void> {
  if (!isTauriRuntime() || !path.trim()) return;
  return invoke<void>('reveal_in_explorer', { path });
}

/// [OPTIMASI-NANAZIP] Queries real byte sizes & folder metadata for picked/dropped files.
export async function inspectPathsMetadata(paths: string[]): Promise<PathMetaInfo[]> {
  if (!isTauriRuntime() || paths.length === 0) return [];
  return invoke<PathMetaInfo[]>('inspect_paths_metadata', { paths });
}

export async function getWindowsAccentColor(): Promise<string> {
  if (!isTauriRuntime()) return '#0EA5E9';
  try {
    return await invoke<string>('get_windows_accent_color');
  } catch {
    return '#0EA5E9';
  }
}

export async function getQuickAccessDirs(): Promise<QuickAccessDirs> {
  if (!isTauriRuntime()) {
    return {
      desktop: 'C:\\Users\\Demo\\Desktop',
      downloads: 'C:\\Users\\Demo\\Downloads',
      documents: 'C:\\Users\\Demo\\Documents',
    };
  }
  return invoke<QuickAccessDirs>('get_quick_access_dirs');
}

export async function listSystemDisks(): Promise<SystemDiskInfo[]> {
  if (!isTauriRuntime()) {
    return [
      {
        letter: 'C:',
        label: 'Local Disk',
        rootPath: 'C:\\',
        totalBytes: 512 * 1024 * 1024 * 1024,
        freeBytes: 184 * 1024 * 1024 * 1024,
        driveType: 'fixed',
      },
      {
        letter: 'D:',
        label: 'Data',
        rootPath: 'D:\\',
        totalBytes: 1024 * 1024 * 1024 * 1024,
        freeBytes: 642 * 1024 * 1024 * 1024,
        driveType: 'fixed',
      },
    ];
  }
  return invoke<SystemDiskInfo[]>('list_system_disks');
}

function isNewerSemver(current: string, latest: string): boolean {
  const parse = (raw: string) =>
    raw
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]!
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  for (let i = 0; i < 3; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (bv !== av) return bv > av;
  }
  return false;
}

export async function checkAppUpdate(
  currentVersion: string,
  repoOverride?: string
): Promise<UpdateCheckResult> {
  if (isTauriRuntime()) {
    return invoke<UpdateCheckResult>('check_app_update', {
      currentVersion,
      repoOverride: repoOverride ?? null,
    });
  }
  // Browser preview uses live fetch directly to GitHub Releases API
  const repo = repoOverride?.trim() || 'zypherianastrid/ZetaZip';
  const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!resp.ok) {
    throw new Error(`GitHub Releases API returned HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    published_at?: string;
    assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
  };
  const latest = (data.tag_name ?? '').replace(/^v/i, '');
  const current = currentVersion.replace(/^v/i, '');
  const avail = isNewerSemver(current, latest);
  const asset = data.assets?.find((a) => a.name?.toLowerCase().endsWith('.exe'));
  return {
    currentVersion: current,
    latestVersion: latest,
    updateAvailable: avail,
    releaseName: data.name ?? data.tag_name ?? latest,
    releaseNotes: (data.body ?? '').slice(0, 1500),
    releaseUrl: data.html_url ?? 'https://github.com/zypherianastrid/ZetaZip/releases/latest',
    publishedAt: data.published_at ?? null,
    installerName: asset?.name ?? null,
    installerUrl: asset?.browser_download_url ?? null,
    installerSizeBytes: asset?.size ?? null,
    message: avail
      ? `Update v${latest} is available (installed v${current}).`
      : `ZetaZip v${current} is up to date.`,
  };
}

export async function downloadAndLaunchUpdate(
  downloadUrl: string,
  fileName: string
): Promise<string> {
  if (!isTauriRuntime()) {
    window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    return downloadUrl;
  }
  return invoke<string>('download_and_launch_update', { downloadUrl, fileName });
}

export async function listLocalDirectory(dirPath?: string): Promise<LocalDirListing> {
  if (!isTauriRuntime()) {
    const cur = dirPath?.trim() || 'D:\\Workspace';
    return {
      currentDir: cur,
      parentDir: cur === 'D:\\' ? null : 'D:\\',
      entries: [
        { name: 'Dokumen', path: `${cur}\\Dokumen`, isDir: true, sizeBytes: 0 },
        { name: 'catatan-penting.txt', path: `${cur}\\catatan-penting.txt`, isDir: false, sizeBytes: 2480 },
        { name: 'spesifikasi-v2.json', path: `${cur}\\spesifikasi-v2.json`, isDir: false, sizeBytes: 8192 },
      ],
    };
  }
  return invoke<LocalDirListing>('list_local_directory', { dirPath: dirPath ?? null });
}
