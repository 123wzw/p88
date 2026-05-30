#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod alignment;
mod phylogeny;
mod bam_parser;
mod task_queue;
mod storage;
mod plugins;
mod simd;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use std::sync::Arc;
use parking_lot::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FastaSequence {
    pub name: String,
    pub sequence: Vec<u8>,
}

#[tokio::main]
async fn main() {
    let db_manager = Arc::new(Mutex::new(storage::DuckDBManager::new()));
    let task_queue = Arc::new(Mutex::new(task_queue::TaskQueue::new(num_cpus::get())));
    let plugin_manager = plugins::init_plugin_manager_local();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(db_manager)
        .manage(task_queue)
        .manage(plugin_manager)
        .invoke_handler(tauri::generate_handler![
            commands::align_sequences,
            commands::parse_bam,
            commands::parse_cram,
            commands::build_phylogenetic_tree,
            commands::parse_newick,
            commands::export_nexus,
            commands::export_phylip,
            commands::export_svg,
            commands::query_duckdb,
            commands::submit_task,
            commands::get_task_status,
            commands::cancel_task,
            commands::load_plugin,
            commands::unload_plugin,
            commands::list_plugins,
            commands::call_plugin_function,
            commands::get_alignment_stats,
            commands::get_coverage_data,
            commands::get_variation_frequency,
        ])
        .setup(|app| {
            let app_handle = app.handle().clone();
            std::thread::spawn(move || {
                task_queue::init_task_queue(app_handle);
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
