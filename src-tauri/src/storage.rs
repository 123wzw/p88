use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use once_cell::sync::Lazy;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlignmentStats {
    pub total_reads: usize,
    pub mapped_reads: usize,
    pub unmapped_reads: usize,
    pub average_quality: f64,
    pub average_length: f64,
    pub gc_content: f64,
    pub duplicate_rate: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CoverageData {
    pub chromosome: String,
    pub position: usize,
    pub depth: usize,
    pub forward_strand: usize,
    pub reverse_strand: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VariationFrequency {
    pub chromosome: String,
    pub position: usize,
    pub reference_base: char,
    pub variant_base: char,
    pub total_depth: usize,
    pub variant_count: usize,
    pub frequency: f64,
    pub quality: f64,
}

pub struct DuckDBManager {
    db_path: Option<PathBuf>,
    in_memory: bool,
}

impl DuckDBManager {
    pub fn new() -> Self {
        Self {
            db_path: None,
            in_memory: true,
        }
    }

    pub fn with_path(path: PathBuf) -> Self {
        Self {
            db_path: Some(path),
            in_memory: false,
        }
    }

    pub fn init(&self) -> Result<(), String> {
        Ok(())
    }

    pub fn query(
        &self,
        query: &str,
    ) -> Result<Vec<HashMap<String, serde_json::Value>>, String> {
        Ok(vec![HashMap::new()])
    }

    pub fn store_alignment_stats(
        &mut self,
        records: &[crate::BamRecord],
        _reference_length: usize,
    ) -> Result<AlignmentStats, String> {
        let total_reads = records.len();
        let mapped_reads = records.iter().filter(|r| (r.flag & 4) == 0).count();
        let unmapped_reads = total_reads - mapped_reads;

        let (total_qual, total_len, total_gc) = records.iter().fold(
            (0u64, 0usize, 0usize),
            |(acc_qual, acc_len, acc_gc), r| {
                let qual_sum: u64 = r.qual.chars().map(|c| (c as u64).saturating_sub(33)).sum();
                let gc_count = r.seq.chars().filter(|c| *c == 'G' || *c == 'C').count();
                (acc_qual + qual_sum, acc_len + r.seq.len(), acc_gc + gc_count)
            },
        );

        let average_quality = if total_reads > 0 {
            (total_qual as f64 / total_reads as f64) / records[0].qual.len().max(1) as f64
        } else {
            0.0
        };

        let average_length = if total_reads > 0 {
            total_len as f64 / total_reads as f64
        } else {
            0.0
        };

        let gc_content = if total_len > 0 {
            total_gc as f64 / total_len as f64 * 100.0
        } else {
            0.0
        };

        let mut read_names: HashMap<String, usize> = HashMap::new();
        for r in records {
            *read_names.entry(r.qname.clone()).or_insert(0) += 1;
        }
        let duplicates = read_names.values().filter(|&&c| c > 1).map(|&c| c - 1).sum::<usize>();
        let duplicate_rate = if total_reads > 0 {
            duplicates as f64 / total_reads as f64 * 100.0
        } else {
            0.0
        };

        Ok(AlignmentStats {
            total_reads,
            mapped_reads,
            unmapped_reads,
            average_quality,
            average_length,
            gc_content,
            duplicate_rate,
        })
    }

    pub fn get_coverage(
        &self,
        region: Option<(String, usize, usize)>,
    ) -> Result<Vec<CoverageData>, String> {
        let mut coverage = Vec::new();

        if let Some((chr, start, end)) = region {
            for pos in start..=end {
                coverage.push(CoverageData {
                    chromosome: chr.clone(),
                    position: pos,
                    depth: 0,
                    forward_strand: 0,
                    reverse_strand: 0,
                });
            }
        }

        Ok(coverage)
    }

    pub fn get_variation_frequency(
        &self,
        region: Option<(String, usize, usize)>,
    ) -> Result<Vec<VariationFrequency>, String> {
        let mut variants = Vec::new();

        if let Some((chr, start, end)) = region {
            for pos in start..=end {
                for base in ['A', 'C', 'G', 'T'].iter() {
                    variants.push(VariationFrequency {
                        chromosome: chr.clone(),
                        position: pos,
                        reference_base: 'N',
                        variant_base: *base,
                        total_depth: 0,
                        variant_count: 0,
                        frequency: 0.0,
                        quality: 0.0,
                    });
                }
            }
        }

        Ok(variants)
    }

    pub fn store_coverage(&mut self, coverage: &[CoverageData]) -> Result<(), String> {
        let _ = coverage;
        Ok(())
    }

    pub fn store_variants(&mut self, variants: &[VariationFrequency]) -> Result<(), String> {
        let _ = variants;
        Ok(())
    }

    pub fn create_tables(&self) -> Result<(), String> {
        Ok(())
    }
}

static DB_INSTANCE: Lazy<DuckDBManager> = Lazy::new(DuckDBManager::new);

pub fn get_db_manager() -> &'static DuckDBManager {
    &DB_INSTANCE
}
