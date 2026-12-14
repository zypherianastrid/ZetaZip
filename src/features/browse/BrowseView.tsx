import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Banner,
  Box,
  Button,
  ConfirmDialog,
  ContextMenu,
  DataTable,
  DropZone,
  EmptyState,
  Icon,
  IconButton,
  ImageView,
  Modal,
  PasswordField,
  ScrollArea,
  Skeleton,
  Stack,
  Text,
  TextField,
  TreeView,
  ZetaRibbonMark,
  useToastStore,
  type DataTableColumn,
  type IconName,
  type TreeNodeData,
} from '@/ui';
import {
  addArchiveEntries,
  deleteArchiveEntries,
  encryptArchiveWithPassword,
  extractArchiveJob,
  getArchiveComment,
  listArchive,
  previewArchiveEntry,
  renameArchiveEntry,
  setArchiveComment as saveArchiveCommentIpc,
  testArchiveJob,
  type ArchiveEntryInfo,
  type EntryPreview,
} from '@/ipc/archive';
import { copyTextToClipboard, pickFilesDialog } from '@/ipc/dialog';
import {
  getQuickAccessDirs,
  listLocalDirectory,
  type LocalDirEntry,
  type LocalDirListing,
} from '@/ipc/system';
import { localizeError } from '@/i18n/errors';
import { useT } from '@/i18n/strings';
import { useAppStore } from '@/stores/useAppStore';
import {
  useBrowseStore,
  type BrowseCategoryFilter,
  type SidebarFolderNode,
} from '@/stores/useBrowseStore';
import { useJobStore } from '@/stores/useJobStore';
import { isTauriRuntime } from '@/utils/env';
import {
  ARCHIVE_PICKER_EXTENSIONS,
  formatBytes,
  isArchiveFileName,
  isExecutableEntryName,
  proposeExtractFolder,
  splitPathDirAndName,
} from '@/utils/format';
import './BrowseView.css';

// Exact 126-item demo structure matching ZetaZip/Main.dc.html & Light.dc.html
function makeTs(day: number, hour: number, min: number): number {
  return Math.floor(Date.UTC(2026, 11, day, hour, min) / 1000);
}

function generateBulkDemoFiles(
  prefix: string,
  count: number,
  ext: string,
  baseSize: number,
  ratio: number
): ArchiveEntryInfo[] {
  const out: ArchiveEntryInfo[] = [];
  for (let i = 1; i <= count; i += 1) {
    const name = `${prefix}-${String(i).padStart(2, '0')}.${ext}`;
    const comp = Math.max(256, Math.round(baseSize * (1 - ratio / 100)));
    out.push({
      path: `${prefix === 'icon' ? 'design/icons' : prefix === 'social' ? 'design/social' : prefix === 'photo' ? 'photos' : prefix === 'font' ? 'fonts' : 'docs'}/${name}`,
      name,
      isDir: false,
      size: baseSize,
      compressedSize: comp,
      ratioPercent: ratio,
      modifiedTimestamp: makeTs(12, 14, i % 59),
      crc32: (0x3a2b1c00 + i * 17) >>> 0,
      encrypted: false,
      method: 'Deflate',
    });
  }
  return out;
}

const DEMO_BRAND_ASSETS_ENTRIES: ArchiveEntryInfo[] = [
  // design/logos (17 direct items matching Main.dc.html & Light.dc.html)
  { path: 'design/logos/exports', name: 'exports', isDir: true, size: Math.round(18.3 * 1024 * 1024), compressedSize: Math.round(9.8 * 1024 * 1024), ratioPercent: 46, modifiedTimestamp: makeTs(13, 10, 52), crc32: null, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/source', name: 'source', isDir: true, size: Math.round(21.9 * 1024 * 1024), compressedSize: Math.round(6.4 * 1024 * 1024), ratioPercent: 71, modifiedTimestamp: makeTs(12, 13, 40), crc32: null, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/brand-colors.ase', name: 'brand-colors.ase', isDir: false, size: Math.round(1.3 * 1024), compressedSize: Math.round(0.9 * 1024), ratioPercent: 31, modifiedTimestamp: makeTs(13, 9, 15), crc32: 0x4b19a210, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/clearspace-guide.pdf', name: 'clearspace-guide.pdf', isDir: false, size: Math.round(918.5 * 1024), compressedSize: Math.round(860.2 * 1024), ratioPercent: 6, modifiedTimestamp: makeTs(13, 10, 31), crc32: 0x52c81f0a, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/favicon.ico', name: 'favicon.ico', isDir: false, size: Math.round(15.4 * 1024), compressedSize: Math.round(14.2 * 1024), ratioPercent: 8, modifiedTimestamp: makeTs(11, 21, 41), crc32: 0x19e2f0a1, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/logo-usage.pdf', name: 'logo-usage.pdf', isDir: false, size: Math.round(1.5 * 1024 * 1024), compressedSize: Math.round(1.4 * 1024 * 1024), ratioPercent: 7, modifiedTimestamp: makeTs(13, 10, 31), crc32: 0x77b410e2, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/palette.json', name: 'palette.json', isDir: false, size: Math.round(0.9 * 1024), compressedSize: Math.round(0.4 * 1024), ratioPercent: 56, modifiedTimestamp: makeTs(13, 9, 12), crc32: 0x8e910c33, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/README.txt', name: 'README.txt', isDir: false, size: Math.round(1.1 * 1024), compressedSize: Math.round(0.6 * 1024), ratioPercent: 45, modifiedTimestamp: makeTs(13, 10, 44), crc32: 0x41aa89b2, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/usage-do-and-dont.png', name: 'usage-do-and-dont.png', isDir: false, size: Math.round(1.8 * 1024 * 1024), compressedSize: Math.round(1.8 * 1024 * 1024), ratioPercent: 1, modifiedTimestamp: makeTs(13, 10, 20), crc32: 0x18e04491, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-app-icon-1024.png', name: 'zeta-app-icon-1024.png', isDir: false, size: Math.round(224.1 * 1024), compressedSize: Math.round(218.4 * 1024), ratioPercent: 3, modifiedTimestamp: makeTs(11, 21, 40), crc32: 0x9f3ac1d4, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-app-icon-256.png', name: 'zeta-app-icon-256.png', isDir: false, size: Math.round(25.0 * 1024), compressedSize: Math.round(24.1 * 1024), ratioPercent: 4, modifiedTimestamp: makeTs(11, 21, 40), crc32: 0x22c81044, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-app-icon-512.png', name: 'zeta-app-icon-512.png', isDir: false, size: Math.round(73.4 * 1024), compressedSize: Math.round(71.2 * 1024), ratioPercent: 3, modifiedTimestamp: makeTs(11, 21, 40), crc32: 0x67ad0219, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-lockup-horizontal.svg', name: 'zeta-lockup-horizontal.svg', isDir: false, size: Math.round(13.6 * 1024), compressedSize: Math.round(4.0 * 1024), ratioPercent: 71, modifiedTimestamp: makeTs(12, 14, 9), crc32: 0x4f0199a2, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-lockup-stacked.svg', name: 'zeta-lockup-stacked.svg', isDir: false, size: Math.round(12.9 * 1024), compressedSize: Math.round(3.8 * 1024), ratioPercent: 71, modifiedTimestamp: makeTs(12, 14, 9), crc32: 0x5c3018b7, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-ribbon-mono.svg', name: 'zeta-ribbon-mono.svg', isDir: false, size: Math.round(5.9 * 1024), compressedSize: Math.round(1.9 * 1024), ratioPercent: 68, modifiedTimestamp: makeTs(12, 14, 8), crc32: 0x9b2019c4, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-ribbon-primary.svg', name: 'zeta-ribbon-primary.svg', isDir: false, size: Math.round(6.8 * 1024), compressedSize: Math.round(2.1 * 1024), ratioPercent: 69, modifiedTimestamp: makeTs(12, 14, 8), crc32: 0x3e0291aa, encrypted: false, method: 'Deflate' },
  { path: 'design/logos/zeta-wordmark.svg', name: 'zeta-wordmark.svg', isDir: false, size: Math.round(11.2 * 1024), compressedSize: Math.round(3.4 * 1024), ratioPercent: 70, modifiedTimestamp: makeTs(12, 14, 6), crc32: 0x710c2a88, encrypted: false, method: 'Deflate' },
  // Remaining folders to match exact tree counts: icons(39), social(31), photos(24), fonts(6), docs(9) -> total 126
  ...generateBulkDemoFiles('icon', 39, 'svg', 4200, 68),
  ...generateBulkDemoFiles('social', 31, 'png', 94000, 14),
  ...generateBulkDemoFiles('photo', 24, 'jpg', 124000, 12),
  ...generateBulkDemoFiles('font', 6, 'woff2', 64000, 22),
  ...generateBulkDemoFiles('doc', 9, 'pdf', 142000, 28),
];

const DEMO_INVOICES_ENTRIES: ArchiveEntryInfo[] = [
  { path: '2026-Q4/INV-2026-104.pdf', name: 'INV-2026-104.pdf', isDir: false, size: 428000, compressedSize: 192000, ratioPercent: 55, modifiedTimestamp: makeTs(10, 16, 20), crc32: 0x41ca8b22, encrypted: true, method: 'LZMA2' },
  { path: '2026-Q4/INV-2026-105.pdf', name: 'INV-2026-105.pdf', isDir: false, size: 512000, compressedSize: 224000, ratioPercent: 56, modifiedTimestamp: makeTs(11, 11, 5), crc32: 0x82fa1c09, encrypted: true, method: 'LZMA2' },
  { path: '2026-Q4/ledger-summary.csv', name: 'ledger-summary.csv', isDir: false, size: 84000, compressedSize: 18400, ratioPercent: 78, modifiedTimestamp: makeTs(12, 9, 45), crc32: 0x19a03d1f, encrypted: true, method: 'LZMA2' },
];

const DEMO_CUSTOM_ENTRIES: ArchiveEntryInfo[] = [
  { path: 'assets/img/logo-primer.svg', name: 'logo-primer.svg', isDir: false, size: 12288, compressedSize: 4096, ratioPercent: 67, modifiedTimestamp: makeTs(13, 10, 0), crc32: 0x3a2b1c4d, encrypted: false, method: 'Deflate' },
  { path: 'assets/img/hero-banner.png', name: 'hero-banner.png', isDir: false, size: 2516582, compressedSize: 2411724, ratioPercent: 4, modifiedTimestamp: makeTs(13, 10, 0), crc32: 0x9a3f21c7, encrypted: false, method: 'Deflate' },
  { path: 'docs/catatan-revisi.md', name: 'catatan-revisi.md', isDir: false, size: 8192, compressedSize: 3072, ratioPercent: 63, modifiedTimestamp: makeTs(12, 16, 20), crc32: 0x41aa89b2, encrypted: false, method: 'Deflate' },
  { path: 'assets/palet-warna.json', name: 'palet-warna.json', isDir: false, size: 2048, compressedSize: 1024, ratioPercent: 50, modifiedTimestamp: makeTs(11, 14, 15), crc32: 0x8e910c33, encrypted: false, method: 'Deflate' },
];

function demoPreviewFor(entry: ArchiveEntryInfo): EntryPreview {
  if (entry.name.endsWith('.json')) {
    return {
      path: entry.path,
      kind: 'json',
      mimeType: 'application/json',
      textContent: JSON.stringify(
        {
          brand: 'ZetaZip',
          page: '#0b0d14',
          accent: '#6857e8',
          mint: '#52d6c2',
        },
        null,
        2
      ),
      base64Data: null,
      truncated: false,
    };
  }
  if (entry.name.endsWith('.md') || entry.name.endsWith('.txt') || entry.name.endsWith('.csv')) {
    return {
      path: entry.path,
      kind: 'text',
      mimeType: 'text/plain',
      textContent: `# ${entry.name}\n\nZetaZip Brand Kit — 2026\n- Primary Violet: #6857E8\n- Mint Telemetry: #52D6C2\n`,
      base64Data: null,
      truncated: false,
    };
  }
  if (entry.name.endsWith('.svg')) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="88" height="88"><polygon points="5,5 27,5 27,11 5,11" fill="#6857E8"/><polygon points="16,11 27,11 16,21 5,21" fill="#4B3CC4"/><polygon points="5,21 27,21 27,27 5,27" fill="#6857E8"/><polygon points="5,11 11,11 5,17" fill="#52D6C2"/></svg>`;
    return {
      path: entry.path,
      kind: 'image',
      mimeType: 'image/svg+xml',
      textContent: null,
      base64Data: btoa(svg),
      truncated: false,
    };
  }
  return {
    path: entry.path,
    kind: 'binaryUnsupported',
    mimeType: 'application/octet-stream',
    textContent: null,
    base64Data: null,
    truncated: false,
  };
}

function getFileTypeLabel(entry: ArchiveEntryInfo): string {
  if (entry.isDir) return 'File folder';
  const ext = entry.name.includes('.') ? entry.name.split('.').pop()!.toLowerCase() : '';
  switch (ext) {
    case 'png':
      return 'PNG image';
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
      return `${ext.toUpperCase()} image`;
    case 'svg':
      return 'SVG image';
    case 'ico':
      return 'Icon';
    case 'pdf':
      return 'PDF document';
    case 'json':
      return 'JSON file';
    case 'txt':
    case 'md':
      return 'Text document';
    case 'ase':
      return 'ASE file';
    case 'woff2':
    case 'ttf':
    case 'otf':
      return 'Font file';
    case 'csv':
      return 'CSV file';
    default:
      return ext ? `${ext.toUpperCase()} file` : 'File';
  }
}

function getEntryIcon(entry: ArchiveEntryInfo): IconName {
  if (entry.isDir) return 'folder';
  const ext = entry.name.includes('.') ? entry.name.split('.').pop()!.toLowerCase() : '';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp'].includes(ext)) return 'file-image';
  if (['svg', 'json', 'ts', 'tsx', 'js', 'css', 'html', 'xml', 'yml'].includes(ext)) return 'file-code';
  if (['pdf', 'txt', 'md', 'doc', 'docx', 'rtf'].includes(ext)) return 'file-text';
  return 'file';
}

function matchesCategory(entry: ArchiveEntryInfo, filter: BrowseCategoryFilter): boolean {
  if (filter === 'all') return true;
  if (entry.isDir) return false;
  const ext = entry.name.includes('.') ? entry.name.split('.').pop()!.toLowerCase() : '';
  if (filter === 'images') {
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif'].includes(ext);
  }
  if (filter === 'vectors') {
    return ['svg', 'eps', 'ai', 'fig'].includes(ext);
  }
  if (filter === 'documents') {
    return ['pdf', 'txt', 'md', 'doc', 'docx', 'json', 'csv', 'ase', 'rtf'].includes(ext);
  }
  return true;
}

function formatZetaDate(unix: number | null): string {
  if (!unix) return '—';
  const d = new Date(unix * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = months[d.getUTCMonth()] ?? 'Dec';
  const yr = d.getUTCFullYear();
  const hr = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} ${yr} ${hr}:${min}`;
}

function buildSidebarFolderTree(entries: ArchiveEntryInfo[], isDemoBrand: boolean): SidebarFolderNode[] {
  if (isDemoBrand) {
    return [
      {
        path: 'design',
        name: 'design',
        count: 87,
        children: [
          { path: 'design/logos', name: 'logos', count: 17, children: [] },
          { path: 'design/icons', name: 'icons', count: 39, children: [] },
          { path: 'design/social', name: 'social', count: 31, children: [] },
        ],
      },
      { path: 'photos', name: 'photos', count: 24, children: [] },
      { path: 'fonts', name: 'fonts', count: 6, children: [] },
      { path: 'docs', name: 'docs', count: 9, children: [] },
    ];
  }

  interface MutableFolder {
    path: string;
    name: string;
    count: number;
    children: Map<string, MutableFolder>;
  }
  const root = new Map<string, MutableFolder>();

  for (const e of entries) {
    const parts = e.path.split('/').filter(Boolean);
    const dirLimit = e.isDir ? parts.length : parts.length - 1;
    let cur = root;
    let prefix = '';
    for (let i = 0; i < dirLimit; i += 1) {
      const part = parts[i]!;
      prefix = prefix ? `${prefix}/${part}` : part;
      let node = cur.get(part);
      if (!node) {
        node = { path: prefix, name: part, count: 0, children: new Map() };
        cur.set(part, node);
      }
      if (!e.isDir) {
        node.count += 1;
      }
      cur = node.children;
    }
  }

  const convert = (map: Map<string, MutableFolder>): SidebarFolderNode[] =>
    Array.from(map.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => ({
        path: n.path,
        name: n.name,
        count: n.count,
        children: convert(n.children),
      }));

  return convert(root);
}

function buildTreeFromEntries(entries: ArchiveEntryInfo[]): TreeNodeData[] {
  interface MutableNode {
    id: string;
    label: string;
    isFolder: boolean;
    meta?: string;
    childrenMap: Map<string, MutableNode>;
  }
  const rootMap = new Map<string, MutableNode>();

  for (const entry of entries) {
    const parts = entry.path.split('/').filter(Boolean);
    let currentMap = rootMap;
    let prefix = '';

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      prefix = prefix ? `${prefix}/${part}` : part;
      const isLast = i === parts.length - 1;
      const isFolder = !isLast || entry.isDir;

      let node = currentMap.get(part);
      if (!node) {
        node = {
          id: prefix,
          label: part,
          isFolder,
          meta: isLast && !entry.isDir ? formatBytes(entry.size) : undefined,
          childrenMap: new Map(),
        };
        currentMap.set(part, node);
      }
      currentMap = node.childrenMap;
    }
  }

  const convert = (map: Map<string, MutableNode>): TreeNodeData[] =>
    Array.from(map.values())
      .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.label.localeCompare(b.label))
      .map((n) => ({
        id: n.id,
        label: n.label,
        isFolder: n.isFolder,
        meta: n.meta,
        children: n.childrenMap.size > 0 ? convert(n.childrenMap) : undefined,
      }));

  return convert(rootMap);
}

function getDirectChildren(entries: ArchiveEntryInfo[], currentFolder: string): ArchiveEntryInfo[] {
  const prefix = currentFolder ? `${currentFolder}/` : '';
  const map = new Map<string, ArchiveEntryInfo>();

  for (const e of entries) {
    if (prefix && !e.path.startsWith(prefix)) continue;
    const rest = prefix ? e.path.slice(prefix.length) : e.path;
    if (!rest) continue;
    const slashIdx = rest.indexOf('/');
    if (slashIdx < 0) {
      map.set(e.path, e);
    } else {
      const folderName = rest.slice(0, slashIdx);
      const folderPath = prefix ? `${prefix}${folderName}` : folderName;
      const existing = map.get(folderPath);
      if (existing) {
        existing.size += e.size;
        existing.compressedSize += e.compressedSize;
        existing.ratioPercent =
          existing.size > 0
            ? Math.max(0, Math.round((1 - existing.compressedSize / existing.size) * 100))
            : 0;
      } else {
        map.set(folderPath, {
          path: folderPath,
          name: folderName,
          isDir: true,
          size: e.size,
          compressedSize: e.compressedSize,
          ratioPercent: e.ratioPercent,
          modifiedTimestamp: e.modifiedTimestamp,
          crc32: null,
          encrypted: e.encrypted,
          method: e.method,
        });
      }
    }
  }

  return Array.from(map.values());
}

export interface BrowseViewProps {
  active?: boolean;
  externalArchivePath?: string | null;
  onConsumeExternalArchive?: () => void;
  onOpenInCreate?: (paths: string[]) => void;
  onOpenInExtract?: (archivePath: string) => void;
}

export function BrowseView({
  active = true,
  externalArchivePath,
  onConsumeExternalArchive,
  onOpenInCreate,
  onOpenInExtract,
}: BrowseViewProps) {
  const locale = useAppStore((s) => s.locale);
  const preserveZoneId = useAppStore((s) => s.preserveZoneId);
  const activeQuickAccess = useAppStore((s) => s.activeQuickAccess);
  const archiveTabs = useAppStore((s) => s.archiveTabs);
  const activeArchiveTabId = useAppStore((s) => s.activeArchiveTabId);
  const openArchiveTab = useAppStore((s) => s.openArchiveTab);
  const setActiveQuickAccess = useAppStore((s) => s.setActiveQuickAccess);
  const setArchiveTabEncrypted = useAppStore((s) => s.setArchiveTabEncrypted);

  const currentFolder = useBrowseStore((s) => s.currentFolder);
  const search = useBrowseStore((s) => s.search);
  const categoryFilter = useBrowseStore((s) => s.categoryFilter);
  const viewMode = useBrowseStore((s) => s.viewMode);
  const navigateFolder = useBrowseStore((s) => s.navigateFolder);
  const resetNavigation = useBrowseStore((s) => s.resetNavigation);
  const setBrowseSnapshot = useBrowseStore((s) => s.setBrowseSnapshot);
  const setHandlers = useBrowseStore((s) => s.setHandlers);

  const t = useT(locale);
  const pushToast = useToastStore((s) => s.push);
  const upsertEvent = useJobStore((s) => s.upsertEvent);

  const [archivePath, setArchivePath] = useState('');
  const [entries, setEntries] = useState<ArchiveEntryInfo[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [errorInfo, setErrorInfo] = useState<ReturnType<typeof localizeError> | null>(null);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [sortCol, setSortCol] = useState<'name' | 'modified' | 'packed' | 'size' | 'ratio' | 'type'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [detailOpen, setDetailOpen] = useState(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const [archiveComment, setArchiveComment] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [savingComment, setSavingComment] = useState(false);

  const [dualPane, setDualPane] = useState(false);
  const [localListing, setLocalListing] = useState<LocalDirListing | null>(null);
  const [localSelectedPath, setLocalSelectedPath] = useState<string | null>(null);
  const [quickAccessListing, setQuickAccessListing] = useState<LocalDirListing | null>(null);
  const [quickAccessSelected, setQuickAccessSelected] = useState<string | null>(null);

  const [preview, setPreview] = useState<EntryPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [ctxMenu, setCtxMenu] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [archivePassword, setArchivePassword] = useState('');
  const [pwPromptOpen, setPwPromptOpen] = useState(false);
  const [pwPromptError, setPwPromptError] = useState<string | undefined>(undefined);
  const [addPwOpen, setAddPwOpen] = useState(false);
  const [addPwDraft, setAddPwDraft] = useState('');
  const [addPwSaving, setAddPwSaving] = useState(false);

  const activeTab = useMemo(
    () => archiveTabs.find((tb) => tb.id === activeArchiveTabId) ?? null,
    [archiveTabs, activeArchiveTabId]
  );

  const loadArchiveEntries = useCallback(
    async (path: string, overridePassword?: string) => {
      setArchivePath(path);
      setErrorInfo(null);
      setPreview(null);
      setArchiveComment(null);
      setCommentDraft('');
      setSelectedPaths(new Set());
      const pw = overridePassword ?? archivePassword;

      if (path === 'demo://brand-assets.zip') {
        setEntries(DEMO_BRAND_ASSETS_ENTRIES);
        resetNavigation('design/logos');
        setSelectedPath('design/logos/zeta-app-icon-1024.png');
        setFocusedPath('design/logos/zeta-app-icon-256.png');
        return;
      }
      if (path === 'demo://invoices-2026.7z') {
        setEntries(DEMO_INVOICES_ENTRIES);
        resetNavigation('2026-Q4');
        setSelectedPath('2026-Q4/INV-2026-104.pdf');
        setFocusedPath(null);
        return;
      }

      if (!isTauriRuntime()) {
        const lower = path.toLowerCase();
        if (lower.endsWith('.asar')) {
          const demoAsar: ArchiveEntryInfo[] = [
            { path: 'package.json', name: 'package.json', isDir: false, size: 1420, compressedSize: 1420, ratioPercent: 0, modifiedTimestamp: null, crc32: null, encrypted: false, method: 'ASAR' },
            { path: 'dist/main.js', name: 'main.js', isDir: false, size: 32768, compressedSize: 32768, ratioPercent: 0, modifiedTimestamp: null, crc32: null, encrypted: false, method: 'ASAR' },
          ];
          setEntries(demoAsar);
          resetNavigation('');
          setSelectedPath(demoAsar[0]!.path);
        } else if (lower.endsWith('.iso')) {
          const demoIso: ArchiveEntryInfo[] = [
            { path: 'README.TXT', name: 'README.TXT', isDir: false, size: 2048, compressedSize: 2048, ratioPercent: 0, modifiedTimestamp: null, crc32: null, encrypted: false, method: 'ISO 9660' },
            { path: 'boot/grub.cfg', name: 'grub.cfg', isDir: false, size: 4096, compressedSize: 4096, ratioPercent: 0, modifiedTimestamp: null, crc32: null, encrypted: false, method: 'ISO 9660' },
          ];
          setEntries(demoIso);
          resetNavigation('');
          setSelectedPath(demoIso[0]!.path);
        } else if (lower.endsWith('.rar') || /\.r\d{2}$/.test(lower)) {
          const demoRar: ArchiveEntryInfo[] = [
            { path: 'release-notes.txt', name: 'release-notes.txt', isDir: false, size: 4096, compressedSize: 1620, ratioPercent: 60, modifiedTimestamp: makeTs(13, 10, 0), crc32: 0x3a2b1c4d, encrypted: false, method: 'RAR5' },
            { path: 'assets/preview.png', name: 'preview.png', isDir: false, size: 1245184, compressedSize: 1210400, ratioPercent: 3, modifiedTimestamp: makeTs(13, 10, 0), crc32: 0x8c4f1901, encrypted: false, method: 'RAR5' },
          ];
          setEntries(demoRar);
          resetNavigation('');
          setSelectedPath(demoRar[0]!.path);
        } else {
          setEntries(DEMO_CUSTOM_ENTRIES);
          resetNavigation('');
          setSelectedPath(DEMO_CUSTOM_ENTRIES[0]!.path);
          setFocusedPath(null);
        }
        return;
      }

      setLoadingList(true);
      try {
        const list = await listArchive(path, undefined, pw || undefined);
        setEntries(list);
        resetNavigation('');
        const firstFile = list.find((e) => !e.isDir) ?? list[0];
        setSelectedPath(firstFile?.path ?? null);
        setFocusedPath(null);
      } catch (err) {
        if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'WRONG_PASSWORD') {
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
    [archivePassword, locale, resetNavigation]
  );

  // Sync with active TitleBar tab
  useEffect(() => {
    if (activeTab && activeTab.path !== archivePath) {
      void loadArchiveEntries(activeTab.path);
    } else if (!activeTab && archivePath) {
      setArchivePath('');
      setEntries([]);
      setSelectedPath(null);
      setFocusedPath(null);
    }
  }, [activeTab, archivePath, loadArchiveEntries]);

  useEffect(() => {
    if (externalArchivePath) {
      openArchiveTab({
        path: externalArchivePath,
        name: splitPathDirAndName(externalArchivePath).name || externalArchivePath,
        encrypted: false,
      });
      void loadArchiveEntries(externalArchivePath);
      onConsumeExternalArchive?.();
    }
  }, [externalArchivePath, loadArchiveEntries, onConsumeExternalArchive, openArchiveTab]);

  // Load OS Quick Access directory when user clicks Desktop / Downloads / Documents in sidebar
  useEffect(() => {
    if (!activeQuickAccess) {
      setQuickAccessListing(null);
      return;
    }
    let cancelled = false;
    void getQuickAccessDirs()
      .then((dirs) => {
        const dirPath =
          activeQuickAccess === 'desktop'
            ? dirs.desktop
            : activeQuickAccess === 'downloads'
              ? dirs.downloads
              : dirs.documents;
        return listLocalDirectory(dirPath ?? undefined);
      })
      .then((listing) => {
        if (!cancelled) {
          setQuickAccessListing(listing);
          setQuickAccessSelected(listing.entries[0]?.path ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) setQuickAccessListing(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeQuickAccess]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.path === selectedPath) ?? null,
    [entries, selectedPath]
  );

  useEffect(() => {
    if (!selectedEntry || selectedEntry.isDir || !detailOpen) {
      setPreview(null);
      return;
    }
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      setPreview(demoPreviewFor(selectedEntry));
      return;
    }

    let cancelled = false;
    setLoadingPreview(true);
    void previewArchiveEntry(archivePath, selectedEntry.path, undefined, archivePassword || undefined)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [archivePath, selectedEntry, detailOpen, archivePassword]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list: ArchiveEntryInfo[];
    if (q) {
      list = entries.filter(
        (e) =>
          (e.path.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)) &&
          matchesCategory(e, categoryFilter)
      );
    } else if (viewMode === 'tree') {
      list = entries.filter((e) => matchesCategory(e, categoryFilter));
    } else {
      list = getDirectChildren(entries, currentFolder).filter((e) =>
        matchesCategory(e, categoryFilter)
      );
    }

    return [...list].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let cmp = 0;
      if (sortCol === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortCol === 'modified') cmp = (a.modifiedTimestamp ?? 0) - (b.modifiedTimestamp ?? 0);
      else if (sortCol === 'packed') cmp = a.compressedSize - b.compressedSize;
      else if (sortCol === 'size') cmp = a.size - b.size;
      else if (sortCol === 'ratio') cmp = a.ratioPercent - b.ratioPercent;
      else cmp = getFileTypeLabel(a).localeCompare(getFileTypeLabel(b));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [entries, currentFolder, search, categoryFilter, viewMode, sortCol, sortDir]);

  const treeNodes = useMemo(() => buildTreeFromEntries(visibleEntries), [visibleEntries]);

  const totals = useMemo(() => {
    if (archivePath === 'demo://brand-assets.zip') {
      // Exact totals shown in ZetaZip/Main.dc.html & Light.dc.html
      const orig = Math.round(48.2 * 1024 * 1024);
      const comp = Math.round(18.4 * 1024 * 1024);
      return { orig, comp, saved: orig - comp, pctSaved: 62, packedPct: 38 };
    }
    let orig = 0;
    let comp = 0;
    for (const e of entries) {
      if (!e.isDir) {
        orig += e.size;
        comp += e.compressedSize;
      }
    }
    const saved = Math.max(0, orig - comp);
    const pctSaved = orig > 0 ? Math.round((saved / orig) * 100) : 0;
    const packedPct = orig > 0 ? Math.max(4, Math.min(100, Math.round((comp / orig) * 100))) : 0;
    return { orig, comp, saved, pctSaved, packedPct };
  }, [archivePath, entries]);

  const lowerArch = archivePath.toLowerCase();
  const isEditable =
    (lowerArch.endsWith('.zip') || lowerArch.endsWith('.7z')) && !/\.\d{3}$/.test(lowerArch);
  const archiveEncrypted =
    Boolean(activeTab?.encrypted) || entries.some((e) => e.encrypted);

  const archiveFormatLabel = useMemo(() => {
    if (lowerArch.endsWith('.7z')) return '7Z';
    if (lowerArch.endsWith('.rar')) return 'RAR';
    if (lowerArch.endsWith('.tar.zst')) return 'TAR.ZST';
    if (lowerArch.endsWith('.tar.gz')) return 'TAR.GZ';
    if (lowerArch.endsWith('.iso')) return 'ISO';
    return 'ZIP';
  }, [lowerArch]);

  const archiveMethodLabel = entries.find((e) => !e.isDir)?.method || 'Deflate';

  // Push live snapshot to AppShell (Sidebar folder tree + StatusBar telemetry)
  useEffect(() => {
    const isDemoBrand = archivePath === 'demo://brand-assets.zip';
    const selCount = selectedPaths.size > 0 ? selectedPaths.size : selectedEntry ? 1 : 0;
    const selBytes =
      selectedPaths.size > 0
        ? entries
            .filter((e) => selectedPaths.has(e.path))
            .reduce((acc, e) => acc + e.size, 0)
        : selectedEntry?.size ?? 0;

    setBrowseSnapshot({
      archivePath,
      archiveName: splitPathDirAndName(archivePath).name,
      folderTree: buildSidebarFolderTree(entries, isDemoBrand),
      totalEntriesCount: isDemoBrand ? 126 : entries.filter((e) => !e.isDir).length,
      canEditArchive: isEditable,
      hasSelection: selCount > 0,
      dualPane,
      telemetry: {
        itemCount: visibleEntries.length,
        selectedCount: selCount,
        selectedBytes: selBytes,
        formatLabel: archiveFormatLabel,
        methodLabel: archiveMethodLabel,
      },
    });
  }, [
    archivePath,
    entries,
    isEditable,
    dualPane,
    selectedPaths,
    selectedEntry,
    visibleEntries.length,
    archiveFormatLabel,
    archiveMethodLabel,
    setBrowseSnapshot,
  ]);

  const handleOpenPicker = useCallback(async () => {
    const picked = await pickFilesDialog({
      multiple: false,
      directory: false,
      title: t.browse.pickArchive,
      filters: [{ name: 'Archives', extensions: ARCHIVE_PICKER_EXTENSIONS }],
    });
    if (picked[0]) {
      setActiveQuickAccess(null);
      openArchiveTab({
        path: picked[0],
        name: splitPathDirAndName(picked[0]).name || picked[0],
        encrypted: false,
      });
      await loadArchiveEntries(picked[0]);
    }
  }, [loadArchiveEntries, openArchiveTab, setActiveQuickAccess, t.browse.pickArchive]);

  const handleAddFiles = useCallback(async () => {
    if (!archivePath) return;
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      const addedName = currentFolder
        ? `${currentFolder}/attachment-${entries.length + 1}.txt`
        : `attachment-${entries.length + 1}.txt`;
      const shortName = splitPathDirAndName(addedName).name;
      const newEntry: ArchiveEntryInfo = {
        path: addedName,
        name: shortName,
        isDir: false,
        size: 4096,
        compressedSize: 1536,
        ratioPercent: 63,
        modifiedTimestamp: Math.floor(Date.now() / 1000),
        crc32: 0x1234abcd,
        encrypted: false,
        method: 'Deflate',
      };
      setEntries((prev) => [...prev, newEntry]);
      setSelectedPath(addedName);
      pushToast({ tone: 'success', title: 'File added to archive', description: shortName });
      return;
    }

    const picked = await pickFilesDialog({ multiple: true, directory: false, title: t.browse.addBtn });
    if (picked.length === 0) return;
    try {
      await addArchiveEntries(archivePath, picked, archivePassword || undefined);
      await loadArchiveEntries(archivePath, archivePassword || undefined);
      pushToast({ tone: 'success', title: 'Files added to archive' });
    } catch (err) {
      const loc = localizeError(err, locale);
      setErrorInfo(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  }, [archivePath, archivePassword, currentFolder, entries.length, loadArchiveEntries, locale, pushToast, t.browse.addBtn]);

  const handleTestIntegrity = useCallback(async () => {
    if (!archivePath) return;
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      pushToast({
        tone: 'success',
        title: locale === 'en' ? 'Integrity test passed' : 'Uji integritas selesai',
        description: `${splitPathDirAndName(archivePath).name} · 0 errors`,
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
              title: locale === 'en' ? 'Integrity test passed' : 'Uji integritas selesai',
              description: `${splitPathDirAndName(archivePath).name} · 0 errors`,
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
  }, [archivePath, archivePassword, locale, pushToast, upsertEvent]);

  const handleExtractSelected = useCallback(async () => {
    const selectedList =
      selectedPaths.size > 0
        ? Array.from(selectedPaths)
        : selectedPath
          ? [selectedPath]
          : [];
    if (!archivePath || selectedList.length === 0) {
      if (archivePath && onOpenInExtract) onOpenInExtract(archivePath);
      return;
    }
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      pushToast({
        tone: 'success',
        title: t.extract.doneTitle,
        description:
          selectedList.length > 1 ? `${selectedList.length} items` : selectedList[0]!,
      });
      return;
    }
    const picked = await pickFilesDialog({ multiple: false, directory: true, title: t.extract.destinationLabel });
    if (!picked[0]) return;
    try {
      await extractArchiveJob(
        {
          archivePath,
          outputDir: picked[0],
          selectedEntries: selectedList,
          conflictPolicy: 'rename',
          preserveTimestamps: true,
          limits: {
            maxEntries: 100_000,
            maxTotalUncompressedBytes: 16 * 1024 * 1024 * 1024,
            maxCompressionRatio: 100,
          },
          password: archivePassword || null,
          smartExtract: false,
          eliminateDupRoot: false,
          preserveZoneId,
        },
        (ev) => {
          upsertEvent(ev);
          if (ev.status === 'completed') {
            pushToast({ tone: 'success', title: t.extract.doneTitle, description: picked[0] });
          } else if (ev.status === 'failed' && ev.error) {
            const loc = localizeError(ev.error, locale);
            pushToast({ tone: 'danger', title: loc.title, description: loc.description });
          }
        }
      );
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  }, [archivePath, archivePassword, locale, onOpenInExtract, preserveZoneId, pushToast, selectedPath, selectedPaths, t.extract.destinationLabel, t.extract.doneTitle, upsertEvent]);

  const handleExtractTo = useCallback(() => {
    if (!archivePath) return;
    if (selectedPaths.size > 0 || (selectedEntry && isTauriRuntime() && !archivePath.startsWith('demo://'))) {
      void handleExtractSelected();
      return;
    }
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      const dest = proposeExtractFolder(archivePath.replace('demo://', 'C:\\Users\\Documents\\'), 'archiveFolder', '');
      pushToast({
        tone: 'success',
        title: t.extract.doneTitle,
        description: dest,
      });
      return;
    }
    if (onOpenInExtract) onOpenInExtract(archivePath);
  }, [archivePath, handleExtractSelected, onOpenInExtract, pushToast, selectedEntry, selectedPaths.size, t.extract.doneTitle]);

  const openRenameDialog = () => {
    if (!selectedEntry) return;
    setRenameDraft(selectedEntry.path);
    setRenameOpen(true);
  };

  const confirmRename = async () => {
    if (!selectedEntry || !renameDraft.trim()) return;
    const nextPath = renameDraft.trim();
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      setEntries((prev) =>
        prev.map((e) =>
          e.path === selectedEntry.path
            ? { ...e, path: nextPath, name: splitPathDirAndName(nextPath).name || nextPath }
            : e
        )
      );
      setSelectedPath(nextPath);
      setRenameOpen(false);
      pushToast({ tone: 'success', title: 'Renamed', description: nextPath });
      return;
    }

    try {
      await renameArchiveEntry(archivePath, selectedEntry.path, nextPath, archivePassword || undefined);
      setRenameOpen(false);
      await loadArchiveEntries(archivePath, archivePassword || undefined);
      setSelectedPath(nextPath);
      pushToast({ tone: 'success', title: 'Renamed', description: nextPath });
    } catch (err) {
      const loc = localizeError(err, locale);
      setErrorInfo(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const confirmDelete = async () => {
    const deleteTargets =
      selectedPaths.size > 0
        ? Array.from(selectedPaths)
        : selectedEntry
          ? [selectedEntry.path]
          : [];
    if (deleteTargets.length === 0) return;
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      const delSet = new Set(deleteTargets);
      setEntries((prev) => prev.filter((e) => !delSet.has(e.path)));
      setSelectedPath(null);
      setSelectedPaths(new Set());
      pushToast({
        tone: 'warning',
        title: 'Removed from archive',
        description: deleteTargets.length > 1 ? `${deleteTargets.length} items` : deleteTargets[0]!,
      });
      return;
    }

    try {
      await deleteArchiveEntries(archivePath, deleteTargets, archivePassword || undefined);
      setSelectedPaths(new Set());
      await loadArchiveEntries(archivePath, archivePassword || undefined);
      pushToast({
        tone: 'warning',
        title: 'Removed from archive',
        description: deleteTargets.length > 1 ? `${deleteTargets.length} items` : deleteTargets[0]!,
      });
    } catch (err) {
      const loc = localizeError(err, locale);
      setErrorInfo(loc);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const openInfoModal = useCallback(() => {
    setInfoOpen(true);
    if (isTauriRuntime() && archivePath && !archivePath.startsWith('demo://')) {
      void getArchiveComment(archivePath)
        .then((c) => {
          setArchiveComment(c);
          setCommentDraft(c ?? '');
        })
        .catch(() => {
          setArchiveComment(null);
          setCommentDraft('');
        });
    } else {
      setCommentDraft(archiveComment ?? '');
    }
  }, [archivePath, archiveComment]);

  const handleSaveComment = async () => {
    const nextComment = commentDraft.trim();
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      setArchiveComment(nextComment || null);
      pushToast({ tone: 'success', title: 'Archive comment saved' });
      return;
    }
    setSavingComment(true);
    try {
      await saveArchiveCommentIpc(archivePath, nextComment);
      setArchiveComment(nextComment || null);
      pushToast({ tone: 'success', title: 'Archive comment saved' });
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    } finally {
      setSavingComment(false);
    }
  };

  const handleApplyPassword = async () => {
    if (!archivePath || !addPwDraft.trim()) return;
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      setArchivePassword(addPwDraft);
      setArchiveTabEncrypted(archivePath, true);
      setEntries((prev) => prev.map((e) => ({ ...e, encrypted: true })));
      setAddPwOpen(false);
      setAddPwDraft('');
      pushToast({
        tone: 'success',
        title: locale === 'en' ? 'AES-256 encryption applied' : 'Enkripsi AES-256 diterapkan',
        description: splitPathDirAndName(archivePath).name,
      });
      return;
    }

    setAddPwSaving(true);
    try {
      await encryptArchiveWithPassword(
        archivePath,
        addPwDraft,
        archivePassword || undefined
      );
      setArchivePassword(addPwDraft);
      setArchiveTabEncrypted(archivePath, true);
      setAddPwOpen(false);
      setAddPwDraft('');
      await loadArchiveEntries(archivePath, addPwDraft);
      pushToast({
        tone: 'success',
        title: locale === 'en' ? 'AES-256 encryption applied' : 'Enkripsi AES-256 diterapkan',
        description: splitPathDirAndName(archivePath).name,
      });
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    } finally {
      setAddPwSaving(false);
    }
  };

  // Register stable toolbar handlers for AppShell's 48px Toolbar without re-triggering renders
  const toolbarCallbacksRef = useRef({
    onNewArchive: () => onOpenInCreate?.([]),
    onAddFiles: () => void handleAddFiles(),
    onExtractTo: () => handleExtractTo(),
    onTest: () => void handleTestIntegrity(),
    onDelete: () => setDeleteOpen(true),
    onOpenPicker: () => void handleOpenPicker(),
    onToggleDualPane: () => setDualPane((v) => !v),
    onOpenInfo: () => void openInfoModal(),
  });
  toolbarCallbacksRef.current = {
    onNewArchive: () => onOpenInCreate?.([]),
    onAddFiles: () => void handleAddFiles(),
    onExtractTo: () => handleExtractTo(),
    onTest: () => void handleTestIntegrity(),
    onDelete: () => setDeleteOpen(true),
    onOpenPicker: () => void handleOpenPicker(),
    onToggleDualPane: () => setDualPane((v) => !v),
    onOpenInfo: () => void openInfoModal(),
  };

  useEffect(() => {
    setHandlers({
      onNewArchive: () => toolbarCallbacksRef.current.onNewArchive(),
      onAddFiles: () => toolbarCallbacksRef.current.onAddFiles(),
      onExtractTo: () => toolbarCallbacksRef.current.onExtractTo(),
      onTest: () => toolbarCallbacksRef.current.onTest(),
      onDelete: () => toolbarCallbacksRef.current.onDelete(),
      onOpenPicker: () => toolbarCallbacksRef.current.onOpenPicker(),
      onToggleDualPane: () => toolbarCallbacksRef.current.onToggleDualPane(),
      onOpenInfo: () => toolbarCallbacksRef.current.onOpenInfo(),
    });
    return () => setHandlers(null);
  }, [setHandlers]);

  const navigateUpFolder = useCallback(() => {
    if (!currentFolder) return;
    const idx = currentFolder.lastIndexOf('/');
    navigateFolder(idx > 0 ? currentFolder.slice(0, idx) : '');
  }, [currentFolder, navigateFolder]);

  useEffect(() => {
    if (!active || !archivePath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (renameOpen || deleteOpen || pwPromptOpen || infoOpen || addPwOpen) return;
      const targetEl = e.target as HTMLElement | null;
      const isTyping = targetEl?.getAttribute('contenteditable') === 'true';

      if (e.key === 'F8') {
        e.preventDefault();
        setDualPane((v) => !v);
      } else if (e.key === 'F9') {
        e.preventDefault();
        setDetailOpen((v) => !v);
      } else if (e.altKey && e.key === 'Enter') {
        e.preventDefault();
        openInfoModal();
      } else if (e.key === 'Backspace' && !isTyping) {
        e.preventDefault();
        navigateUpFolder();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isTyping) {
        e.preventDefault();
        setSelectedPaths(new Set(visibleEntries.map((item) => item.path)));
      } else if (e.key === 'F2' && selectedEntry) {
        e.preventDefault();
        setRenameDraft(selectedEntry.path);
        setRenameOpen(true);
      } else if ((e.key === 'F3' || (e.key === ' ' && !isTyping)) && selectedEntry) {
        e.preventDefault();
        setDetailOpen(true);
      } else if (e.key === 'F5' && selectedEntry) {
        e.preventDefault();
        void handleExtractSelected();
      } else if (e.key === 'Delete' && selectedEntry && !isTyping) {
        e.preventDefault();
        setDeleteOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && selectedEntry) {
        e.preventDefault();
        void handleExtractSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    active,
    archivePath,
    renameOpen,
    deleteOpen,
    pwPromptOpen,
    infoOpen,
    addPwOpen,
    selectedEntry,
    visibleEntries,
    openInfoModal,
    navigateUpFolder,
    handleExtractSelected,
  ]);

  const loadLocalDir = useCallback(
    async (dirPath?: string) => {
      try {
        const listing = await listLocalDirectory(dirPath);
        setLocalListing(listing);
        const firstFile = listing.entries.find((e) => !e.isDir) ?? listing.entries[0];
        setLocalSelectedPath(firstFile?.path ?? null);
      } catch (err) {
        const loc = localizeError(err, locale);
        pushToast({ tone: 'danger', title: loc.title, description: loc.description });
      }
    },
    [locale, pushToast]
  );

  useEffect(() => {
    if (dualPane && !localListing) {
      void loadLocalDir();
    }
  }, [dualPane, localListing, loadLocalDir]);

  const handleDualAddToArchive = async () => {
    const selectedLocal = localListing?.entries.find((e) => e.path === localSelectedPath);
    if (!archivePath || !selectedLocal) return;
    if (!isTauriRuntime() || archivePath.startsWith('demo://')) {
      const newEntry: ArchiveEntryInfo = {
        path: selectedLocal.name,
        name: selectedLocal.name,
        isDir: selectedLocal.isDir,
        size: selectedLocal.sizeBytes,
        compressedSize: Math.max(256, Math.round(selectedLocal.sizeBytes * 0.5)),
        ratioPercent: 50,
        modifiedTimestamp: Math.floor(Date.now() / 1000),
        crc32: 0x11223344,
        encrypted: false,
        method: 'Deflate',
      };
      setEntries((prev) => [...prev.filter((e) => e.path !== newEntry.path), newEntry]);
      setSelectedPath(newEntry.path);
      pushToast({ tone: 'success', title: 'Added from local pane', description: selectedLocal.name });
      return;
    }
    try {
      await addArchiveEntries(archivePath, [selectedLocal.path], archivePassword || undefined);
      await loadArchiveEntries(archivePath, archivePassword || undefined);
      pushToast({ tone: 'success', title: 'Added from local pane', description: selectedLocal.name });
    } catch (err) {
      const loc = localizeError(err, locale);
      pushToast({ tone: 'danger', title: loc.title, description: loc.description });
    }
  };

  const toggleSortColumn = (col: typeof sortCol) => {
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const handleRowSelect = (entry: ArchiveEntryInfo, e?: React.MouseEvent) => {
    if (e && (e.ctrlKey || e.metaKey)) {
      setFocusedPath(entry.path);
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
      return;
    }
    setSelectedPath(entry.path);
    setFocusedPath(null);
    setSelectedPaths(new Set([entry.path]));
  };

  const handleRowDoubleClick = (entry: ArchiveEntryInfo) => {
    if (entry.isDir) {
      navigateFolder(entry.path);
    }
  };

  const quickAccessColumns: DataTableColumn<LocalDirEntry>[] = useMemo(
    () => [
      {
        key: 'name',
        header: locale === 'en' ? 'Name' : 'Nama',
        sortable: true,
        sortValue: (r) => r.name,
        render: (r) => (
          <Stack direction="row" align="center" gap="8px">
            <Icon name={r.isDir ? 'folder' : isArchiveFileName(r.name) ? 'archive-box' : 'file'} size={16} />
            <Text truncate>{r.name}</Text>
          </Stack>
        ),
      },
      {
        key: 'size',
        header: locale === 'en' ? 'Size' : 'Ukuran',
        width: 110,
        render: (r) => (
          <Text variant="mono" tone="muted">
            {r.isDir ? 'Folder' : formatBytes(r.sizeBytes, locale)}
          </Text>
        ),
      },
    ],
    [locale]
  );

  // Quick Access OS Directory Browser View
  if (activeQuickAccess) {
    return (
      <Box className="zz-browse-layout" data-testid="browse-view">
        <Box className="zz-browse-main" style={{ padding: '16px 20px' }}>
          <Stack gap="12px" flex={1} style={{ minHeight: 0 }}>
            <Stack direction="row" align="center" justify="space-between" gap="12px">
              <Stack gap="2px">
                <Text as="h1" variant="h2">
                  {activeQuickAccess === 'desktop'
                    ? t.nav.desktop
                    : activeQuickAccess === 'downloads'
                      ? t.nav.downloads
                      : t.nav.documents}
                </Text>
                <Text variant="mono" tone="muted">
                  {quickAccessListing?.currentDir ?? '…'}
                </Text>
              </Stack>
              <Stack direction="row" gap="8px">
                {quickAccessListing?.parentDir ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="arrow-up"
                    onClick={() =>
                      void listLocalDirectory(quickAccessListing.parentDir!).then(setQuickAccessListing)
                    }
                  >
                    {locale === 'en' ? 'Up' : 'Naik'}
                  </Button>
                ) : null}
                {quickAccessSelected ? (
                  <Button
                    size="sm"
                    variant="primary"
                    icon="plus"
                    onClick={() => {
                      const entry = quickAccessListing?.entries.find((e) => e.path === quickAccessSelected);
                      if (entry && isArchiveFileName(entry.name)) {
                        setActiveQuickAccess(null);
                        openArchiveTab({ path: entry.path, name: entry.name, encrypted: false });
                        void loadArchiveEntries(entry.path);
                      } else if (entry && onOpenInCreate) {
                        onOpenInCreate([entry.path]);
                      }
                    }}
                  >
                    {quickAccessListing?.entries.find((e) => e.path === quickAccessSelected) &&
                    isArchiveFileName(quickAccessSelected)
                      ? locale === 'en'
                        ? 'Open in ZetaZip'
                        : 'Buka di ZetaZip'
                      : locale === 'en'
                        ? 'Compress selected'
                        : 'Kompres terpilih'}
                  </Button>
                ) : null}
              </Stack>
            </Stack>

            <Box style={{ flex: 1, minHeight: 0 }}>
              <DataTable<LocalDirEntry>
                columns={quickAccessColumns}
                rows={quickAccessListing?.entries ?? []}
                getRowKey={(r) => r.path}
                selectedKey={quickAccessSelected}
                data-testid="browse-qa-table"
                onSelectRow={(row) => {
                  if (row.isDir) {
                    void listLocalDirectory(row.path).then(setQuickAccessListing);
                  } else {
                    setQuickAccessSelected(row.path);
                  }
                }}
                height={520}
              />
            </Box>
          </Stack>
        </Box>
      </Box>
    );
  }

  // Empty state when no archive is open
  if (!archivePath) {
    return (
      <Box className="zz-browse-layout" data-testid="browse-view">
        <Box className="zz-browse-main" style={{ padding: '24px' }}>
          <Stack gap="16px" flex={1} style={{ minHeight: 0 }}>
            <Box
              className="ap-card"
              style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', flex: 1 }}
            >
              <DropZone
                label={t.browse.dropLabel}
                actionLabel={t.browse.pickArchive}
                data-testid="browse-dropzone"
                onActivate={() => void handleOpenPicker()}
                onFilesDropped={(files) => {
                  const f = files[0];
                  if (f) {
                    openArchiveTab({ path: f.name, name: f.name, encrypted: false });
                    void loadArchiveEntries(f.name);
                  }
                }}
              />
              <EmptyState
                icon="archive-box"
                surface="quiet"
                title={t.browse.emptyTitle}
                description={t.browse.emptyDesc}
                chips={['ZIP', '7Z', 'RAR', 'TAR.ZST', 'TAR.GZ', 'ISO', 'ASAR']}
                action={
                  <Button size="lg" variant="primary" icon="folder" onClick={() => void handleOpenPicker()}>
                    {t.browse.pickArchive}
                  </Button>
                }
              />
            </Box>
          </Stack>
        </Box>
      </Box>
    );
  }

  const showZetaRibbonPreview =
    selectedEntry?.name.startsWith('zeta-') || selectedEntry?.name === 'favicon.ico';

  return (
    <Box className="zz-browse-layout" data-testid="browse-view">
      {/* Main Table / Tiles / Tree Workspace */}
      <Box className="zz-browse-main">
        {errorInfo ? (
          <Box style={{ marginBottom: '10px' }}>
            <Banner
              tone="danger"
              title={errorInfo.title}
              description={`${errorInfo.description} ${errorInfo.suggestion}`}
              onDismiss={() => setErrorInfo(null)}
            />
          </Box>
        ) : null}

        <Stack direction="row" gap="12px" style={{ flex: 1, minHeight: 0 }}>
          {dualPane ? (
            <Box
              className="ap-card"
              data-testid="browse-local-pane"
              style={{
                flex: 0.9,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                padding: '12px',
                marginBottom: '12px',
              }}
            >
              <Stack
                direction="row"
                align="center"
                justify="space-between"
                gap="8px"
                style={{ paddingBottom: '8px', borderBottom: '0.5px solid var(--zz-hair)' }}
              >
                <Text variant="mono" tone="muted" truncate style={{ flex: 1 }}>
                  OS: {localListing?.currentDir ?? '…'}
                </Text>
                <Stack direction="row" gap="6px">
                  {localListing?.parentDir ? (
                    <IconButton
                      size="sm"
                      icon="arrow-up"
                      label="Parent folder"
                      onClick={() => void loadLocalDir(localListing.parentDir!)}
                    />
                  ) : null}
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!isEditable || !localSelectedPath}
                    onClick={() => void handleDualAddToArchive()}
                    data-testid="browse-dual-add-btn"
                  >
                    → Archive
                  </Button>
                </Stack>
              </Stack>
              <DataTable<LocalDirEntry>
                columns={quickAccessColumns}
                rows={localListing?.entries ?? []}
                getRowKey={(r) => r.path}
                selectedKey={localSelectedPath}
                onSelectRow={(r) => {
                  if (r.isDir) void loadLocalDir(r.path);
                  else setLocalSelectedPath(r.path);
                }}
                height={420}
                data-testid="browse-local-table"
              />
            </Box>
          ) : null}

          <Box className="zz-browse-scroll">
            {loadingList ? (
              <Stack gap="10px" style={{ padding: '12px 0' }}>
                <Skeleton height="36px" />
                <Skeleton height="36px" />
                <Skeleton height="36px" />
                <Skeleton height="36px" />
              </Stack>
            ) : viewMode === 'tree' ? (
              <Box style={{ padding: '4px 6px' }}>
                <TreeView
                  nodes={treeNodes}
                  selectedId={selectedPath}
                  onSelect={(node) => setSelectedPath(node.id)}
                  defaultExpandedIds={['design', 'design/logos']}
                  data-testid="browse-tree"
                />
              </Box>
            ) : viewMode === 'tiles' ? (
              <Box className="zz-tiles-grid" data-testid="browse-tiles">
                {visibleEntries.map((entry) => {
                  const isSel = selectedPath === entry.path;
                  const isFoc = focusedPath === entry.path;
                  return (
                    <Box
                      key={entry.path}
                      role="button"
                      tabIndex={0}
                      data-selected={isSel ? 'true' : 'false'}
                      data-focused={isFoc ? 'true' : 'false'}
                      data-testid={`browse-tile-${entry.name}`}
                      className="zz-tile-card"
                      onClick={(e) => handleRowSelect(entry, e)}
                      onDoubleClick={() => handleRowDoubleClick(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        handleRowSelect(entry);
                        setCtxMenu({ open: true, x: e.clientX, y: e.clientY });
                      }}
                    >
                      <Stack direction="row" align="center" justify="space-between">
                        <Icon
                          name={getEntryIcon(entry)}
                          size={18}
                          style={{ color: entry.isDir ? 'var(--zz-acc-ink)' : 'var(--zz-t3)' }}
                        />
                        <Text variant="mono" style={{ fontSize: '12px', color: entry.ratioPercent >= 50 ? 'var(--zz-mint)' : 'var(--zz-t3)' }}>
                          −{Math.round(entry.ratioPercent)}%
                        </Text>
                      </Stack>
                      <Text weight="medium" truncate style={{ fontSize: '13px', color: 'var(--zz-t1)' }}>
                        {entry.name}
                      </Text>
                      <Text variant="mono" style={{ fontSize: '12px', color: 'var(--zz-t3)' }}>
                        {formatBytes(entry.compressedSize, locale)} · {getFileTypeLabel(entry)}
                      </Text>
                    </Box>
                  );
                })}
              </Box>
            ) : (
              <Box as="table" className="zz-table" role="table" data-testid="browse-table">
                <Box as="thead">
                  <Box as="tr">
                    <Box
                      as="th"
                      scope="col"
                      className={sortCol === 'name' ? 'so' : undefined}
                      style={{ width: '34%' }}
                      onClick={() => toggleSortColumn('name')}
                    >
                      <Box as="span" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        Name
                        {sortCol === 'name' ? (
                          <Icon name={sortDir === 'asc' ? 'sort-asc' : 'sort-desc'} size={14} />
                        ) : null}
                      </Box>
                    </Box>
                    <Box
                      as="th"
                      scope="col"
                      className={sortCol === 'modified' ? 'so' : undefined}
                      style={{ width: '20%' }}
                      onClick={() => toggleSortColumn('modified')}
                    >
                      Modified
                    </Box>
                    <Box
                      as="th"
                      scope="col"
                      className={`nu ${sortCol === 'packed' ? 'so' : ''}`}
                      style={{ width: '12%' }}
                      onClick={() => toggleSortColumn('packed')}
                    >
                      Packed
                    </Box>
                    <Box
                      as="th"
                      scope="col"
                      className={`nu ${sortCol === 'size' ? 'so' : ''}`}
                      style={{ width: '12%' }}
                      onClick={() => toggleSortColumn('size')}
                    >
                      Size
                    </Box>
                    <Box
                      as="th"
                      scope="col"
                      className={`nu ${sortCol === 'ratio' ? 'so' : ''}`}
                      style={{ width: '10%' }}
                      onClick={() => toggleSortColumn('ratio')}
                    >
                      Ratio
                    </Box>
                    <Box
                      as="th"
                      scope="col"
                      className={sortCol === 'type' ? 'so' : undefined}
                      style={{ width: '12%' }}
                      onClick={() => toggleSortColumn('type')}
                    >
                      Type
                    </Box>
                  </Box>
                </Box>
                <Box as="tbody">
                  {visibleEntries.map((entry) => {
                    const isSelected = selectedPath === entry.path;
                    const isKeyFocused = focusedPath === entry.path;
                    const rowClass = isKeyFocused ? 'k' : isSelected ? 's' : '';
                    const isMintRatio = entry.ratioPercent >= 50;
                    return (
                      <Box
                        as="tr"
                        key={entry.path}
                        role="row"
                        tabIndex={0}
                        aria-selected={isSelected || isKeyFocused}
                        data-testid={`browse-table-row-${entry.name}`}
                        onClick={(e) => handleRowSelect(entry, e)}
                        onDoubleClick={() => handleRowDoubleClick(entry)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          handleRowSelect(entry);
                          setCtxMenu({ open: true, x: e.clientX, y: e.clientY });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleRowDoubleClick(entry);
                          }
                        }}
                      >
                        <Box as="td" className={`nm ${rowClass ? `${rowClass} f` : ''}`}>
                          <Box className="zz-nmw">
                            <Icon name={getEntryIcon(entry)} size={16} />
                            <span>{entry.name}</span>
                          </Box>
                        </Box>
                        <Box as="td" className={`mod ${rowClass}`}>
                          {formatZetaDate(entry.modifiedTimestamp)}
                        </Box>
                        <Box as="td" className={`nu ${rowClass}`}>
                          {formatBytes(entry.compressedSize, 'en')}
                        </Box>
                        <Box as="td" className={`nu ${rowClass}`}>
                          {formatBytes(entry.size, 'en')}
                        </Box>
                        <Box as="td" className={`nu ${isMintRatio ? 'g' : ''} ${rowClass}`}>
                          −{Math.round(entry.ratioPercent)}%
                        </Box>
                        <Box as="td" className={rowClass ? `${rowClass} l` : undefined}>
                          {getFileTypeLabel(entry)}
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            )}
          </Box>
        </Stack>
      </Box>

      {/* Right 320px Inspector Pane (100% match to ZetaZip/Main.dc.html & Light.dc.html) */}
      {detailOpen ? (
        <Box as="aside" className="zz-inspector" data-testid="browse-detail-panel">
          <Box
            className="zz-preview-card"
            data-has-code={
              (preview?.kind === 'text' || preview?.kind === 'json') && preview.textContent !== null
                ? 'true'
                : undefined
            }
            data-testid="browse-preview-box"
          >
            {loadingPreview ? (
              <Skeleton height="96px" width="80%" />
            ) : (preview?.kind === 'text' || preview?.kind === 'json') &&
              preview.textContent !== null ? (
              <ScrollArea style={{ width: '100%', height: '100%' }}>
                <Box className="ap-preview-code">{preview.textContent}</Box>
              </ScrollArea>
            ) : preview?.kind === 'image' && preview.base64Data ? (
              <ImageView
                src={`data:${preview.mimeType};base64,${preview.base64Data}`}
                alt={selectedEntry?.name ?? 'Preview'}
              />
            ) : showZetaRibbonPreview ? (
              <ZetaRibbonMark size={88} label="Zeta ribbon mark preview" />
            ) : selectedEntry ? (
              <Icon
                name={getEntryIcon(selectedEntry)}
                size={42}
                style={{ color: 'var(--zz-acc-ink)' }}
              />
            ) : (
              <ZetaRibbonMark size={72} label="ZetaZip" />
            )}
          </Box>

          <Text
            style={{
              marginTop: '16px',
              fontSize: '16px',
              lineHeight: '24px',
              fontWeight: 500,
              wordBreak: 'break-all',
              color: 'var(--zz-t1)',
            }}
          >
            {selectedEntry?.name ?? splitPathDirAndName(archivePath).name}
          </Text>

          <Text style={{ fontSize: '13px', lineHeight: '20px', color: 'var(--zz-t2)' }}>
            {selectedEntry
              ? selectedEntry.name === 'zeta-app-icon-1024.png'
                ? 'PNG image · 1024 × 1024'
                : selectedEntry.name === 'zeta-app-icon-512.png'
                  ? 'PNG image · 512 × 512'
                  : selectedEntry.name === 'zeta-app-icon-256.png'
                    ? 'PNG image · 256 × 256'
                    : `${getFileTypeLabel(selectedEntry)} · ${formatBytes(selectedEntry.size, 'en')}`
              : `${archiveFormatLabel} archive`}
          </Text>

          {selectedEntry ? (
            <Box as="dl" className="zz-dl">
              <Box as="dt">{t.browse.metaPath}</Box>
              <Box as="dd">
                {selectedEntry.path.includes('/')
                  ? selectedEntry.path.slice(0, selectedEntry.path.lastIndexOf('/'))
                  : '/'}
              </Box>

              <Box as="dt">{t.browse.metaModified}</Box>
              <Box as="dd" className="ap-num" style={{ fontFamily: 'var(--font-mono)' }}>
                {formatZetaDate(selectedEntry.modifiedTimestamp)}
              </Box>

              <Box as="dt">{t.browse.metaSizeToPacked}</Box>
              <Box as="dd" className="ap-num" style={{ fontFamily: 'var(--font-mono)', gap: '6px' }}>
                {formatBytes(selectedEntry.size, 'en')}
                <Icon name="arrow-right" size={14} style={{ color: 'var(--zz-t3)' }} />
                {formatBytes(selectedEntry.compressedSize, 'en')}
              </Box>

              <Box as="dt">{t.browse.metaMethod}</Box>
              <Box as="dd">{selectedEntry.method}</Box>

              <Box as="dt">{t.browse.metaCrc}</Box>
              <Box as="dd" className="ap-num" style={{ fontFamily: 'var(--font-mono)' }}>
                {selectedEntry.crc32 !== null
                  ? selectedEntry.crc32.toString(16).toUpperCase().padStart(8, '0')
                  : '—'}
              </Box>
            </Box>
          ) : null}

          <Box className="zz-inspector-divider" />

          <Text style={{ fontSize: '12px', lineHeight: '16px', color: 'var(--zz-t3)' }}>
            {t.nav.archiveSection}
          </Text>
          <Text
            truncate
            style={{ marginTop: '4px', fontSize: '14px', lineHeight: '20px', fontWeight: 500, color: 'var(--zz-t1)' }}
          >
            {splitPathDirAndName(archivePath).name}
          </Text>

          <Text style={{ marginTop: '12px', fontSize: '12px', lineHeight: '16px', color: 'var(--zz-t3)' }}>
            {t.browse.spaceSaved}
          </Text>
          <Text
            style={{
              marginTop: '4px',
              fontFamily: 'var(--font-mono)',
              fontVariantNumeric: 'tabular-nums',
              fontSize: '28px',
              lineHeight: '32px',
              fontWeight: 500,
              letterSpacing: 0,
              color: 'var(--zz-t1)',
            }}
            data-testid="browse-space-saved"
          >
            {formatBytes(totals.saved, 'en')}
          </Text>
          <Text style={{ marginTop: '4px', fontSize: '13px', lineHeight: '20px', color: 'var(--zz-mint)' }}>
            {totals.pctSaved}% {t.browse.smallerThanUnpacked}
          </Text>

          <Box className="zz-space-bar-track">
            <Box className="zz-space-bar-fill" style={{ width: `${totals.packedPct}%` }} />
          </Box>
          <Stack
            direction="row"
            justify="space-between"
            style={{
              marginTop: '8px',
              fontFamily: 'var(--font-mono)',
              fontVariantNumeric: 'tabular-nums',
              fontSize: '12px',
              lineHeight: '16px',
              color: 'var(--zz-t3)',
            }}
          >
            <span>
              {formatBytes(totals.comp, 'en')} {t.browse.packedLabel}
            </span>
            <span>{formatBytes(totals.orig, 'en')}</span>
          </Stack>

          {!selectedEntry?.isDir && selectedEntry && isExecutableEntryName(selectedEntry.path) ? (
            <Box style={{ marginTop: '12px' }}>
              <Badge tone="danger">{t.extract.executableBadge}</Badge>
            </Box>
          ) : null}

          <Box className="zz-inspector-footer">
            <Icon name="lock" size={16} style={{ color: archiveEncrypted ? 'var(--zz-mint)' : 'var(--zz-t3)' }} />
            <span>{archiveEncrypted ? t.browse.encryptedLabel : t.browse.notEncrypted}</span>
            <Box
              role="button"
              tabIndex={0}
              className="zz-add-pw-btn"
              data-testid="browse-add-password-btn"
              onClick={() => setAddPwOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setAddPwOpen(true);
                }
              }}
            >
              {archiveEncrypted ? t.browse.changePassword : t.browse.addPassword}
            </Box>
          </Box>
        </Box>
      ) : null}

      <ContextMenu
        open={ctxMenu.open}
        x={ctxMenu.x}
        y={ctxMenu.y}
        onClose={() => setCtxMenu((m) => ({ ...m, open: false }))}
        data-testid="browse-context-menu"
        items={[
          {
            id: 'preview',
            label: locale === 'en' ? 'Preview' : 'Pratinjau',
            shortcut: 'Space',
            onSelect: () => setDetailOpen(true),
          },
          {
            id: 'extract',
            label: t.browse.extractToBtn,
            shortcut: 'Ctrl E',
            onSelect: () => void handleExtractSelected(),
          },
          {
            id: 'rename',
            label: locale === 'en' ? 'Rename' : 'Ganti nama',
            shortcut: 'F2',
            disabled: !isEditable,
            onSelect: openRenameDialog,
          },
          {
            id: 'info',
            label: locale === 'en' ? 'Archive properties' : 'Properti arsip',
            shortcut: 'Alt+Enter',
            onSelect: openInfoModal,
          },
          {
            id: 'copy',
            label: locale === 'en' ? 'Copy path' : 'Salin path',
            shortcut: 'Ctrl C',
            onSelect: () => {
              if (selectedPath) {
                void copyTextToClipboard(selectedPath);
                pushToast({ tone: 'info', title: 'Path copied', description: selectedPath });
              }
            },
          },
          {
            id: 'delete',
            label: t.browse.deleteBtn,
            shortcut: 'Del',
            danger: true,
            dividerBefore: true,
            disabled: !isEditable,
            onSelect: () => setDeleteOpen(true),
          },
        ]}
      />

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title={t.browse.renameTitle}
        data-testid="browse-rename-modal"
        footer={
          <>
            <Button onClick={() => setRenameOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => void confirmRename()} data-testid="browse-rename-confirm">
              Save
            </Button>
          </>
        }
      >
        <TextField
          label={t.browse.renameLabel}
          value={renameDraft}
          onChange={setRenameDraft}
          onSubmit={() => void confirmRename()}
          data-testid="browse-rename-input"
        />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void confirmDelete()}
        title={t.browse.deleteTitle}
        description={`${t.browse.deleteDesc} (${selectedEntry?.path ?? ''})`}
        confirmLabel={t.browse.deleteBtn}
        destructive
        data-testid="browse-delete-confirm"
      />

      <Modal
        open={pwPromptOpen}
        onClose={() => setPwPromptOpen(false)}
        title={locale === 'en' ? 'Archive Password Required' : 'Masukkan Password Arsip'}
        description={
          locale === 'en'
            ? 'This archive is encrypted. Enter its password to inspect entries.'
            : 'Arsip ini dienkripsi. Masukkan password untuk melihat isinya.'
        }
        data-testid="browse-password-modal"
        footer={
          <>
            <Button onClick={() => setPwPromptOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                setPwPromptOpen(false);
                void loadArchiveEntries(archivePath, archivePassword);
              }}
            >
              Open archive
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

      <Modal
        open={addPwOpen}
        onClose={() => setAddPwOpen(false)}
        title={archiveEncrypted ? t.browse.changePassword : t.browse.addPassword}
        description={
          locale === 'en'
            ? 'Protect this archive with AES-256 encryption.'
            : 'Lindungi arsip ini dengan enkripsi AES-256.'
        }
        data-testid="browse-add-password-modal"
        footer={
          <>
            <Button onClick={() => setAddPwOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={addPwSaving}
              disabled={!addPwDraft.trim()}
              onClick={() => void handleApplyPassword()}
              data-testid="browse-add-password-confirm"
            >
              {locale === 'en' ? 'Encrypt archive' : 'Enkripsi arsip'}
            </Button>
          </>
        }
      >
        <PasswordField
          label="AES-256 Password"
          value={addPwDraft}
          onChange={setAddPwDraft}
          data-testid="browse-add-password-input"
        />
      </Modal>

      <Modal
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        title={locale === 'en' ? 'Archive Properties & Comment' : 'Properti & Komentar Arsip'}
        data-testid="browse-info-modal"
        footer={
          <Button variant="primary" onClick={() => setInfoOpen(false)}>
            OK
          </Button>
        }
      >
        <Stack gap="10px">
          <Stack direction="row" justify="space-between">
            <Text tone="muted">Archive</Text>
            <Text truncate style={{ maxWidth: '300px' }}>
              {splitPathDirAndName(archivePath).name}
            </Text>
          </Stack>
          <Stack direction="row" justify="space-between">
            <Text tone="muted">Total entries</Text>
            <Text>{entries.length}</Text>
          </Stack>
          <Stack direction="row" justify="space-between">
            <Text tone="muted">Unpacked</Text>
            <Text variant="mono">{formatBytes(totals.orig, 'en')}</Text>
          </Stack>
          <Stack direction="row" justify="space-between">
            <Text tone="muted">Packed</Text>
            <Text variant="mono">{formatBytes(totals.comp, 'en')}</Text>
          </Stack>
          {lowerArch.endsWith('.zip') ? (
            <Stack gap="6px">
              <TextField
                label="ZIP Comment (Ctrl+Z)"
                value={commentDraft}
                onChange={setCommentDraft}
                placeholder="Write archive comment…"
                data-testid="browse-comment-input"
              />
              <Stack direction="row" justify="space-between" align="center">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={savingComment}
                  onClick={() => void handleSaveComment()}
                  data-testid="browse-comment-save"
                >
                  Save comment
                </Button>
                {archiveComment ? <Badge tone="success">Saved</Badge> : null}
              </Stack>
            </Stack>
          ) : null}
        </Stack>
      </Modal>
    </Box>
  );
}
