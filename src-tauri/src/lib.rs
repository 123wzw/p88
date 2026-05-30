use serde::{Deserialize, Serialize};

pub mod alignment;
pub mod phylogeny;
pub mod bam_parser;
pub mod commands;
pub mod task_queue;
pub mod storage;
pub mod plugins;
pub mod simd;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FastaSequence {
    pub name: String,
    pub sequence: Vec<u8>,
}

pub use alignment::{AlignmentParams, AlignmentResult, BamRecord};
pub use phylogeny::{PhylogeneticTree, TreeNode};
pub use task_queue::{Task, TaskStatus, TaskQueue};
pub use storage::{DuckDBManager, AlignmentStats, CoverageData, VariationFrequency};
pub use plugins::{PluginManager, PluginInfo};
