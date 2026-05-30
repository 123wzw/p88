use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use std::collections::HashMap;
use std::sync::Arc;
use parking_lot::Mutex;

use crate::alignment::{self, AlignmentResult, BamRecord};
use crate::phylogeny::{self, PhylogeneticTree};
use crate::task_queue::{Task, TaskStatus, TaskQueue};
use crate::storage::{DuckDBManager, AlignmentStats, CoverageData, VariationFrequency};

#[tauri::command]
pub async fn align_sequences(
    query: String,
    reference: String,
    params: alignment::AlignmentParams,
) -> Result<AlignmentResult, String> {
    let query_bytes = query.as_bytes();
    let ref_bytes = reference.as_bytes();
    Ok(alignment::banded_smith_waterman(query_bytes, ref_bytes, &params))
}

#[tauri::command]
pub async fn parse_bam(file_path: String) -> Result<Vec<BamRecord>, String> {
    let bytes = std::fs::read(&file_path).map_err(|e| e.to_string())?;
    alignment::parse_bam_bytes(&bytes)
}

#[tauri::command]
pub async fn parse_cram(file_path: String) -> Result<Vec<BamRecord>, String> {
    Err("CRAM parsing not fully implemented yet - use BAM for now".to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuildTreeRequest {
    pub sequences: Vec<(String, String)>,
    pub method: String,
    pub bootstrap: u32,
}

#[tauri::command]
pub async fn build_phylogenetic_tree(
    request: BuildTreeRequest,
) -> Result<PhylogeneticTree, String> {
    let fasta_seqs: Vec<super::FastaSequence> = request.sequences
        .iter()
        .map(|(name, seq)| super::FastaSequence {
            name: name.clone(),
            sequence: seq.as_bytes().to_vec(),
        })
        .collect();

    let distances = phylogeny::compute_distance_matrix(&fasta_seqs);
    let labels: Vec<String> = request.sequences.iter().map(|(name, _)| name.clone()).collect();

    let mut tree = match request.method.as_str() {
        "rapidnj" => phylogeny::rapid_nj(&distances, &labels),
        _ => phylogeny::neighbor_joining(&distances, &labels),
    };

    if request.bootstrap > 0 {
        let support = phylogeny::bootstrap(&fasta_seqs, request.bootstrap, &request.method);
        if let Some(root) = tree.root {
            propagate_bootstrap(&mut tree, root, &support, &labels);
        }
    }

    Ok(tree)
}

fn propagate_bootstrap(
    tree: &mut PhylogeneticTree,
    node_id: usize,
    support: &HashMap<(String, String), f64>,
    labels: &[String],
) -> Vec<String> {
    let node = &tree.nodes[node_id];
    if node.children.is_empty() {
        return node.name.clone().into_iter().collect();
    }

    let mut all_leaves = Vec::new();
    for &child in &node.children {
        let leaves = propagate_bootstrap(tree, child, support, labels);
        all_leaves.extend(leaves);
    }

    all_leaves.sort();
    if all_leaves.len() >= 2 {
        let mut avg_support = 0.0;
        let mut count = 0;
        for i in 0..all_leaves.len() {
            for j in (i + 1)..all_leaves.len() {
                if let Some(&s) = support.get(&(all_leaves[i].clone(), all_leaves[j].clone())) {
                    avg_support += s;
                    count += 1;
                }
            }
        }
        if count > 0 {
            tree.nodes[node_id].bootstrap = Some(avg_support / count as f64 * 100.0);
        }
    }

    all_leaves
}

#[tauri::command]
pub async fn parse_newick(newick: String) -> Result<PhylogeneticTree, String> {
    phylogeny::parse_newick(&newick)
}

#[tauri::command]
pub async fn export_nexus(tree: PhylogeneticTree, taxa: Vec<String>) -> Result<String, String> {
    Ok(phylogeny::export_nexus(&tree, &taxa))
}

#[tauri::command]
pub async fn export_phylip(sequences: Vec<(String, String)>) -> Result<String, String> {
    let fasta_seqs: Vec<super::FastaSequence> = sequences
        .iter()
        .map(|(name, seq)| super::FastaSequence {
            name: name.clone(),
            sequence: seq.as_bytes().to_vec(),
        })
        .collect();
    Ok(phylogeny::export_phylip(&fasta_seqs))
}

#[tauri::command]
pub async fn query_duckdb(
    query: String,
    db_manager: State<'_, Arc<Mutex<DuckDBManager>>>,
) -> Result<Vec<HashMap<String, serde_json::Value>>, String> {
    let manager = db_manager.lock();
    manager.query(&query).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn submit_task(
    task: Task,
    task_queue: State<'_, Arc<Mutex<TaskQueue>>>,
) -> Result<String, String> {
    let mut queue = task_queue.lock();
    Ok(queue.submit(task))
}

#[tauri::command]
pub async fn get_task_status(
    task_id: String,
    task_queue: State<'_, Arc<Mutex<TaskQueue>>>,
) -> Result<Option<TaskStatus>, String> {
    let queue = task_queue.lock();
    Ok(queue.get_status(&task_id))
}

#[tauri::command]
pub async fn cancel_task(
    task_id: String,
    task_queue: State<'_, Arc<Mutex<TaskQueue>>>,
) -> Result<bool, String> {
    let mut queue = task_queue.lock();
    Ok(queue.cancel(&task_id))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub functions: Vec<String>,
}

#[tauri::command]
pub async fn load_plugin(
    plugin_path: String,
    app: AppHandle,
) -> Result<PluginInfo, String> {
    use crate::plugins::PluginManager;
    let plugin_manager = app.state::<Arc<Mutex<PluginManager>>>();
    let mut manager = plugin_manager.lock();
    manager.load(&plugin_path).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn unload_plugin(
    plugin_id: String,
    app: AppHandle,
) -> Result<bool, String> {
    use crate::plugins::PluginManager;
    let plugin_manager = app.state::<Arc<Mutex<PluginManager>>>();
    let mut manager = plugin_manager.lock();
    Ok(manager.unload(&plugin_id))
}

#[tauri::command]
pub async fn list_plugins(
    app: AppHandle,
) -> Result<Vec<PluginInfo>, String> {
    use crate::plugins::PluginManager;
    let plugin_manager = app.state::<Arc<Mutex<PluginManager>>>();
    let manager = plugin_manager.lock();
    Ok(manager.list())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginCallRequest {
    pub plugin_id: String,
    pub function: String,
    pub args: serde_json::Value,
}

#[tauri::command]
pub async fn call_plugin_function(
    request: PluginCallRequest,
    app: AppHandle,
) -> Result<serde_json::Value, String> {
    use crate::plugins::PluginManager;
    let plugin_manager = app.state::<Arc<Mutex<PluginManager>>>();
    let manager = plugin_manager.lock();
    manager.call(&request.plugin_id, &request.function, request.args)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_alignment_stats(
    bam_records: Vec<BamRecord>,
    reference_length: usize,
    db_manager: State<'_, Arc<Mutex<DuckDBManager>>>,
) -> Result<AlignmentStats, String> {
    let mut manager = db_manager.lock();
    manager.store_alignment_stats(&bam_records, reference_length)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_coverage_data(
    region: Option<(String, usize, usize)>,
    db_manager: State<'_, Arc<Mutex<DuckDBManager>>>,
) -> Result<Vec<CoverageData>, String> {
    let manager = db_manager.lock();
    manager.get_coverage(region).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_variation_frequency(
    region: Option<(String, usize, usize)>,
    db_manager: State<'_, Arc<Mutex<DuckDBManager>>>,
) -> Result<Vec<VariationFrequency>, String> {
    let manager = db_manager.lock();
    manager.get_variation_frequency(region).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportSvgRequest {
    pub tree: PhylogeneticTree,
    pub width: f64,
    pub height: f64,
    pub layout: String,
}

#[tauri::command]
pub async fn export_svg(request: ExportSvgRequest) -> Result<String, String> {
    Ok(phylogeny::export_svg(&request.tree, request.width, request.height, &request.layout))
}
