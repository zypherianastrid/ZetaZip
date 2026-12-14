import { create } from 'zustand';

export type BrowseCategoryFilter = 'all' | 'images' | 'vectors' | 'documents';
export type BrowseViewMode = 'details' | 'tiles' | 'tree';

export interface SidebarFolderNode {
  path: string;
  name: string;
  count: number;
  children: SidebarFolderNode[];
}

export interface BrowseStatusTelemetry {
  itemCount: number;
  selectedCount: number;
  selectedBytes: number;
  formatLabel: string;
  methodLabel: string;
}

export interface BrowseToolbarHandlers {
  onNewArchive: () => void;
  onAddFiles: () => void;
  onExtractTo: () => void;
  onTest: () => void;
  onDelete: () => void;
  onOpenPicker: () => void;
  onToggleDualPane: () => void;
  onOpenInfo: () => void;
}

interface BrowseStoreState {
  archivePath: string;
  archiveName: string;
  currentFolder: string;
  historyStack: string[];
  historyIndex: number;
  folderTree: SidebarFolderNode[];
  totalEntriesCount: number;
  expandedFolders: Record<string, boolean>;
  search: string;
  categoryFilter: BrowseCategoryFilter;
  viewMode: BrowseViewMode;
  canEditArchive: boolean;
  hasSelection: boolean;
  dualPane: boolean;
  telemetry: BrowseStatusTelemetry;
  searchInputFocusTick: number;
  handlers: BrowseToolbarHandlers | null;
  setBrowseSnapshot: (patch: {
    archivePath?: string;
    archiveName?: string;
    folderTree?: SidebarFolderNode[];
    totalEntriesCount?: number;
    canEditArchive?: boolean;
    hasSelection?: boolean;
    dualPane?: boolean;
    telemetry?: BrowseStatusTelemetry;
  }) => void;
  navigateFolder: (folder: string, pushHistory?: boolean) => void;
  resetNavigation: (initialFolder?: string) => void;
  goBack: () => void;
  goForward: () => void;
  goUp: () => void;
  toggleFolderExpanded: (folderPath: string) => void;
  setExpandedFolders: (map: Record<string, boolean>) => void;
  setSearch: (q: string) => void;
  setCategoryFilter: (f: BrowseCategoryFilter) => void;
  setViewMode: (m: BrowseViewMode) => void;
  requestSearchFocus: () => void;
  setHandlers: (handlers: BrowseToolbarHandlers | null) => void;
}

export const useBrowseStore = create<BrowseStoreState>((set, get) => ({
  archivePath: '',
  archiveName: '',
  currentFolder: '',
  historyStack: [''],
  historyIndex: 0,
  folderTree: [],
  totalEntriesCount: 0,
  expandedFolders: { '': true, design: true },
  search: '',
  categoryFilter: 'all',
  viewMode: 'details',
  canEditArchive: false,
  hasSelection: false,
  dualPane: false,
  telemetry: {
    itemCount: 0,
    selectedCount: 0,
    selectedBytes: 0,
    formatLabel: 'ZIP',
    methodLabel: 'Deflate',
  },
  searchInputFocusTick: 0,
  handlers: null,

  setBrowseSnapshot: (patch) => set(patch),

  navigateFolder: (folder, pushHistory = true) =>
    set((state) => {
      if (folder === state.currentFolder) return state;
      if (!pushHistory) {
        return { currentFolder: folder };
      }
      const nextStack = state.historyStack.slice(0, state.historyIndex + 1);
      nextStack.push(folder);
      return {
        currentFolder: folder,
        historyStack: nextStack,
        historyIndex: nextStack.length - 1,
      };
    }),

  resetNavigation: (initialFolder = '') =>
    set({
      currentFolder: initialFolder,
      historyStack: [initialFolder],
      historyIndex: 0,
    }),

  goBack: () => {
    const { historyIndex, historyStack } = get();
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    set({
      historyIndex: nextIdx,
      currentFolder: historyStack[nextIdx] ?? '',
    });
  },

  goForward: () => {
    const { historyIndex, historyStack } = get();
    if (historyIndex >= historyStack.length - 1) return;
    const nextIdx = historyIndex + 1;
    set({
      historyIndex: nextIdx,
      currentFolder: historyStack[nextIdx] ?? '',
    });
  },

  goUp: () => {
    const { currentFolder, navigateFolder } = get();
    if (!currentFolder) return;
    const idx = currentFolder.lastIndexOf('/');
    navigateFolder(idx > 0 ? currentFolder.slice(0, idx) : '');
  },

  toggleFolderExpanded: (folderPath) =>
    set((state) => ({
      expandedFolders: {
        ...state.expandedFolders,
        [folderPath]: !state.expandedFolders[folderPath],
      },
    })),

  setExpandedFolders: (expandedFolders) => set({ expandedFolders }),
  setSearch: (search) => set({ search }),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
  setViewMode: (viewMode) => set({ viewMode }),
  requestSearchFocus: () => set((s) => ({ searchInputFocusTick: s.searchInputFocusTick + 1 })),
  setHandlers: (handlers) => set({ handlers }),
}));
