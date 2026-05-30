import { create } from 'zustand';
import type {
  BamRecord,
  PhylogeneticTree,
  AlignmentResult,
  AlignmentStats,
  CoverageData,
  VariationFrequency,
  Task,
  PluginInfo,
  ViewState,
  SyntenyRegion,
  TrackConfig,
} from '../types';

interface WorkbenchState {
  bamRecords: BamRecord[];
  alignmentResult: AlignmentResult | null;
  phylogeneticTree: PhylogeneticTree | null;
  alignmentStats: AlignmentStats | null;
  coverageData: CoverageData[];
  variationData: VariationFrequency[];
  tasks: Task[];
  plugins: PluginInfo[];
  syntenyRegions: SyntenyRegion[];
  viewState: ViewState;
  selectedRead: BamRecord | null;
  selectedNode: number | null;
  scrollPosition: { alignment: number; tree: number; browser: number };
  isLoading: Record<string, boolean>;
  error: string | null;

  setBamRecords: (records: BamRecord[]) => void;
  setAlignmentResult: (result: AlignmentResult | null) => void;
  setPhylogeneticTree: (tree: PhylogeneticTree | null) => void;
  setTree: (tree: PhylogeneticTree) => void;
  setAlignmentStats: (stats: AlignmentStats | null) => void;
  setCoverageData: (data: CoverageData[]) => void;
  setVariationData: (data: VariationFrequency[]) => void;
  addTask: (task: Task) => void;
  updateTask: (taskId: string, updates: Partial<Task>) => void;
  setPlugins: (plugins: PluginInfo[]) => void;
  setSyntenyRegions: (regions: SyntenyRegion[]) => void;
  setViewState: (state: Partial<ViewState>) => void;
  setSelectedRead: (read: BamRecord | null) => void;
  setSelectedNode: (nodeId: number | null) => void;
  setScrollPosition: (component: 'alignment' | 'tree' | 'browser', position: number) => void;
  setLoading: (key: string, value: boolean) => void;
  setError: (error: string | null) => void;
  addTrack: (track: TrackConfig) => void;
  removeTrack: (trackId: string) => void;
  toggleTrack: (trackId: string) => void;
  updateTrack: (trackId: string, updates: Partial<TrackConfig>) => void;
  clearAll: () => void;
}

const defaultTracks: TrackConfig[] = [
  { id: 'alignment', name: 'Sequence Alignment', type: 'alignment', visible: true, height: 300 },
  { id: 'coverage', name: 'Coverage', type: 'coverage', visible: true, height: 100 },
  { id: 'variants', name: 'Variants', type: 'variants', visible: true, height: 80 },
  { id: 'synteny', name: 'Synteny', type: 'synteny', visible: true, height: 150 },
];

export const useWorkbenchStore = create<WorkbenchState>((set) => ({
  bamRecords: [],
  alignmentResult: null,
  phylogeneticTree: null,
  alignmentStats: null,
  coverageData: [],
  variationData: [],
  tasks: [],
  plugins: [],
  syntenyRegions: [],
  viewState: {
    chromosome: 'chr1',
    start: 0,
    end: 10000,
    zoom: 1,
    tracks: defaultTracks,
  },
  selectedRead: null,
  selectedNode: null,
  scrollPosition: { alignment: 0, tree: 0, browser: 0 },
  isLoading: {},
  error: null,

  setBamRecords: (records) => set({ bamRecords: records }),
  setAlignmentResult: (result) => set({ alignmentResult: result }),
  setPhylogeneticTree: (tree) => set({ phylogeneticTree: tree }),
  setTree: (tree) => set({ phylogeneticTree: tree }),
  setAlignmentStats: (stats) => set({ alignmentStats: stats }),
  setCoverageData: (data) => set({ coverageData: data }),
  setVariationData: (data) => set({ variationData: data }),

  addTask: (task) => set((state) => ({ tasks: [...state.tasks, task] })),
  updateTask: (taskId, updates) =>
    set((state) => ({
      tasks: state.tasks.map((t) =>
        t.id === taskId ? { ...t, ...updates } : t
      ),
    })),

  setPlugins: (plugins) => set({ plugins }),
  setSyntenyRegions: (regions) => set({ syntenyRegions: regions }),

  setViewState: (state) =>
    set((prev) => ({
      viewState: { ...prev.viewState, ...state },
    })),

  setSelectedRead: (read) => set({ selectedRead: read }),
  setSelectedNode: (nodeId) => set({ selectedNode: nodeId }),

  setScrollPosition: (component, position) =>
    set((state) => ({
      scrollPosition: { ...state.scrollPosition, [component]: position },
    })),

  setLoading: (key, value) =>
    set((state) => ({
      isLoading: { ...state.isLoading, [key]: value },
    })),

  setError: (error) => set({ error }),

  addTrack: (track) =>
    set((state) => ({
      viewState: {
        ...state.viewState,
        tracks: [...state.viewState.tracks, track],
      },
    })),

  removeTrack: (trackId) =>
    set((state) => ({
      viewState: {
        ...state.viewState,
        tracks: state.viewState.tracks.filter((t) => t.id !== trackId),
      },
    })),

  toggleTrack: (trackId) =>
    set((state) => ({
      viewState: {
        ...state.viewState,
        tracks: state.viewState.tracks.map((t) =>
          t.id === trackId ? { ...t, visible: !t.visible } : t
        ),
      },
    })),

  updateTrack: (trackId, updates) =>
    set((state) => ({
      viewState: {
        ...state.viewState,
        tracks: state.viewState.tracks.map((t) =>
          t.id === trackId ? { ...t, ...updates } : t
        ),
      },
    })),

  clearAll: () =>
    set({
      bamRecords: [],
      alignmentResult: null,
      phylogeneticTree: null,
      alignmentStats: null,
      coverageData: [],
      variationData: [],
      selectedRead: null,
      selectedNode: null,
    }),
}));
