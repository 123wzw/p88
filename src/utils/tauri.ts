import { invoke } from '@tauri-apps/api/core';
import type {
  AlignmentParams,
  AlignmentResult,
  BamRecord,
  PhylogeneticTree,
  AlignmentStats,
  CoverageData,
  VariationFrequency,
  Task,
  PluginInfo,
} from '../types';

export async function alignSequences(
  query: string,
  reference: string,
  params: AlignmentParams
): Promise<AlignmentResult> {
  return invoke('align_sequences', { query, reference, params });
}

export async function parseBam(filePath: string): Promise<BamRecord[]> {
  return invoke('parse_bam', { filePath });
}

export async function parseCram(filePath: string): Promise<BamRecord[]> {
  return invoke('parse_cram', { filePath });
}

export async function buildPhylogeneticTree(
  sequences: Array<{ name: string; sequence: string }>,
  method: string = 'rapidnj',
  bootstrap: number = 0
): Promise<PhylogeneticTree> {
  return invoke('build_phylogenetic_tree', {
    request: { sequences, method, bootstrap },
  });
}

export async function parseNewick(newick: string): Promise<PhylogeneticTree> {
  return invoke('parse_newick', { newick });
}

export async function exportNexus(tree: PhylogeneticTree, taxa: string[]): Promise<string> {
  return invoke('export_nexus', { tree, taxa });
}

export async function exportPhylip(sequences: Array<{ name: string; sequence: string }>): Promise<string> {
  return invoke('export_phylip', { sequences });
}

export async function exportSvg(
  tree: PhylogeneticTree,
  width: number,
  height: number,
  layout: 'rectangular' | 'radial'
): Promise<string> {
  return invoke('export_svg', {
    request: { tree, width, height, layout },
  });
}

export async function queryDuckDB(query: string): Promise<Array<Record<string, any>>> {
  return invoke('query_duckdb', { query });
}

export async function queryDuckDBSharded(
  query: string,
  offset: number,
  limit: number
): Promise<Array<Record<string, any>>> {
  const upperQuery = query.trim().toUpperCase();
  const hasLimit = upperQuery.includes(' LIMIT ');
  const hasOffset = upperQuery.includes(' OFFSET ');

  let effectiveQuery = query.trim();
  if (!hasLimit) {
    effectiveQuery = `${effectiveQuery} LIMIT ${limit} OFFSET ${offset}`;
  } else if (!hasOffset && offset > 0) {
    effectiveQuery = effectiveQuery.replace(
      /LIMIT\s+(\d+)/i,
      `LIMIT ${limit} OFFSET ${offset}`
    );
  }

  return invoke<Array<Record<string, any>>>('query_duckdb', { query: effectiveQuery });
}

export interface PaginatedResult {
  rows: Array<Record<string, any>>;
  totalRows: number;
  page: number;
  pageSize: number;
  totalPages: number;
  truncated: boolean;
  fromCache?: boolean;
}

export async function queryDuckDBPaginated(
  query: string,
  page: number = 1,
  pageSize: number = 1000
): Promise<PaginatedResult> {
  const upperQuery = query.trim().toUpperCase();
  const hasLimit = upperQuery.includes(' LIMIT ');
  const hasOffset = upperQuery.includes(' OFFSET ');

  let effectiveQuery = query.trim();
  if (!hasLimit) {
    effectiveQuery = `${effectiveQuery} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  } else if (!hasOffset && page > 1) {
    effectiveQuery = effectiveQuery.replace(
      /LIMIT\s+(\d+)/i,
      `LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
    );
  }

  try {
    const rows = await invoke<Array<Record<string, any>>>('query_duckdb', { query: effectiveQuery });
    const truncated = !hasLimit && rows.length === pageSize;
    const totalPages = truncated ? page + 1 : page;

    return {
      rows,
      totalRows: rows.length,
      page,
      pageSize,
      totalPages,
      truncated,
      fromCache: false,
    };
  } catch (e: any) {
    const msg = e?.message || String(e);
    if (msg.includes('out of memory') || msg.includes('MemoryError')) {
      if (pageSize > 100) {
        return queryDuckDBPaginated(query, page, Math.floor(pageSize / 4));
      }
    }
    throw e;
  }
}

export async function getDuckDBRowCount(query: string): Promise<number> {
  const countQuery = `SELECT COUNT(*) as cnt FROM (${query}) _subq`;
  const result = await invoke<Array<Record<string, any>>>('query_duckdb', { query: countQuery });
  return result?.[0]?.cnt ?? 0;
}

export async function submitTask(task: Omit<Task, 'id' | 'status' | 'created_at'>): Promise<string> {
  return invoke('submit_task', { task });
}

export async function getTaskStatus(taskId: string): Promise<Task['status'] | null> {
  return invoke('get_task_status', { taskId });
}

export async function cancelTask(taskId: string): Promise<boolean> {
  return invoke('cancel_task', { taskId });
}

export async function loadPlugin(pluginPath: string): Promise<PluginInfo> {
  return invoke('load_plugin', { pluginPath });
}

export async function unloadPlugin(pluginId: string): Promise<boolean> {
  return invoke('unload_plugin', { pluginId });
}

export async function listPlugins(): Promise<PluginInfo[]> {
  return invoke('list_plugins', {});
}

export async function callPluginFunction(
  pluginId: string,
  functionName: string,
  args: any
): Promise<any> {
  return invoke('call_plugin_function', {
    request: { plugin_id: pluginId, function: functionName, args },
  });
}

export async function getAlignmentStats(
  bamRecords: BamRecord[],
  referenceLength: number
): Promise<AlignmentStats> {
  return invoke('get_alignment_stats', { bamRecords, referenceLength });
}

export async function getCoverageData(
  region?: { chromosome: string; start: number; end: number }
): Promise<CoverageData[]> {
  const regionParam = region ? [region.chromosome, region.start, region.end] : null;
  return invoke('get_coverage_data', { region: regionParam });
}

export async function getVariationFrequency(
  region?: { chromosome: string; start: number; end: number }
): Promise<VariationFrequency[]> {
  const regionParam = region ? [region.chromosome, region.start, region.end] : null;
  return invoke('get_variation_frequency', { region: regionParam });
}

export function downloadFile(content: string, filename: string, mimeType: string = 'text/plain') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
