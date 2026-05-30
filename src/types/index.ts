export interface AlignmentParams {
  match_score: number;
  mismatch_score: number;
  gap_open: number;
  gap_extend: number;
  band_width: number;
  use_simd: boolean;
}

export interface AlignmentResult {
  score: number;
  query_start: number;
  query_end: number;
  ref_start: number;
  ref_end: number;
  query_alignment: string;
  ref_alignment: string;
  alignment_string: string;
  identity: number;
  gaps: number;
  mismatches: number;
}

export interface BamRecord {
  qname: string;
  flag: number;
  rname: string;
  pos: number;
  mapq: number;
  cigar: string;
  rnext: string;
  pnext: number;
  tlen: number;
  seq: string;
  qual: string;
  tags: Record<string, string>;
}

export interface TreeNode {
  id: number;
  name: string | null;
  children: number[];
  parent: number | null;
  branch_length: number | null;
  bootstrap: number | null;
  x: number;
  y: number;
}

export interface PhylogeneticTree {
  nodes: TreeNode[];
  root: number | null;
  leaf_count: number;
}

export type TaskType = 'Alignment' | 'Phylogeny' | 'BamParsing' | 'CoverageAnalysis' | 'VariantCalling' | 'Custom';

export type TaskStatus = 
  | { type: 'Pending' }
  | { type: 'Running'; progress: number; message: string }
  | { type: 'Completed'; result: any }
  | { type: 'Failed'; error: string }
  | { type: 'Cancelled' };

export interface Task {
  id: string;
  task_type: TaskType;
  name: string;
  description: string;
  parameters: any;
  status: TaskStatus;
  priority: number;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  checkpoint: any;
  depends_on: string[];
}

export interface AlignmentStats {
  total_reads: number;
  mapped_reads: number;
  unmapped_reads: number;
  average_quality: number;
  average_length: number;
  gc_content: number;
  duplicate_rate: number;
}

export interface CoverageData {
  chromosome: string;
  position: number;
  depth: number;
  forward_strand: number;
  reverse_strand: number;
}

export interface VariationFrequency {
  chromosome: string;
  position: number;
  reference_base: string;
  variant_base: string;
  total_depth: number;
  variant_count: number;
  frequency: number;
  quality: number;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  functions: string[];
}

export interface SyntenyRegion {
  id: string;
  species1: string;
  chr1: string;
  start1: number;
  end1: number;
  species2: string;
  chr2: string;
  start2: number;
  end2: number;
  strand: '+' | '-';
  color: string;
}

export interface TrackConfig {
  id: string;
  name: string;
  type: 'alignment' | 'coverage' | 'variants' | 'genes' | 'synteny';
  visible: boolean;
  height: number;
}

export interface ViewState {
  chromosome: string;
  start: number;
  end: number;
  zoom: number;
  tracks: TrackConfig[];
}
