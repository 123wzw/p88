use clap::{Parser, Subcommand};
use std::io::{self, Read, Write};
use std::process::exit;

mod alignment;
mod phylogeny;
mod simd;

#[derive(Parser)]
#[command(name = "bioalign-core")]
#[command(about = "BioAlign Core - High-performance bioinformatics algorithms", long_about = None)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    Align {
        #[arg(short, long)]
        query: String,
        #[arg(short, long)]
        reference: String,
        #[arg(short, long, default_value_t = 10)]
        band_width: i32,
        #[arg(long, default_value_t = 2)]
        match_score: i32,
        #[arg(long, default_value_t = -2)]
        mismatch_score: i32,
        #[arg(long, default_value_t = -5)]
        gap_open: i32,
        #[arg(long, default_value_t = -1)]
        gap_extend: i32,
        #[arg(long, default_value_t = true)]
        use_simd: bool,
    },
    BuildTree {
        #[arg(short, long)]
        input: String,
        #[arg(short, long, default_value = "nj")]
        method: String,
        #[arg(long, default_value_t = 100)]
        bootstrap: u32,
    },
    ParseBam {
        #[arg(short, long)]
        input: String,
        #[arg(short, long)]
        output: String,
    },
}

fn main() {
    let cli = Cli::parse();

    let result = match &cli.command {
        Commands::Align {
            query,
            reference,
            band_width,
            match_score,
            mismatch_score,
            gap_open,
            gap_extend,
            use_simd,
        } => {
            let query_seq = read_sequence(query);
            let ref_seq = read_sequence(reference);

            let params = alignment::AlignmentParams {
                match_score: *match_score,
                mismatch_score: *mismatch_score,
                gap_open: *gap_open,
                gap_extend: *gap_extend,
                band_width: *band_width,
                use_simd: *use_simd,
            };

            let result = alignment::banded_smith_waterman(&query_seq, &ref_seq, &params);
            serde_json::to_writer(io::stdout(), &result)
        }
        Commands::BuildTree {
            input,
            method,
            bootstrap,
        } => {
            let sequences = read_fasta_sequences(input);
            let distances = phylogeny::compute_distance_matrix(&sequences);
            let tree = match method.as_str() {
                "nj" => phylogeny::neighbor_joining(&distances, &sequences.iter().map(|s| s.name.clone()).collect::<Vec<_>>()),
                "rapidnj" => phylogeny::rapid_nj(&distances, &sequences.iter().map(|s| s.name.clone()).collect::<Vec<_>>()),
                _ => {
                    eprintln!("Unknown method: {}", method);
                    exit(1);
                }
            };

            if *bootstrap > 0 {
                let bootstrapped = phylogeny::bootstrap(&sequences, *bootstrap, method);
                let output = serde_json::json!({
                    "tree": tree.to_newick(),
                    "bootstrap_support": bootstrapped,
                });
                serde_json::to_writer(io::stdout(), &output)
            } else {
                let output = serde_json::json!({
                    "tree": tree.to_newick(),
                });
                serde_json::to_writer(io::stdout(), &output)
            }
        }
        Commands::ParseBam { input, output } => {
            match std::fs::File::open(input) {
                Ok(mut file) => {
                    let mut bytes = Vec::new();
                    if let Err(e) = file.read_to_end(&mut bytes) {
                        eprintln!("Error reading file: {}", e);
                        exit(1);
                    }
                    let result = alignment::parse_bam_bytes(&bytes);
                    match result {
                        Ok(records) => {
                            let output_file = std::fs::File::create(output);
                            match output_file {
                                Ok(mut f) => {
                                    let json = serde_json::to_string(&records).unwrap();
                                    if let Err(e) = f.write_all(json.as_bytes()) {
                                        eprintln!("Error writing output: {}", e);
                                        exit(1);
                                    }
                                    Ok(())
                                }
                                Err(e) => {
                                    eprintln!("Error creating output file: {}", e);
                                    exit(1);
                                }
                            }
                        }
                        Err(e) => {
                            eprintln!("Error parsing BAM: {}", e);
                            exit(1);
                        }
                    }
                }
                Err(e) => {
                    eprintln!("Error opening file: {}", e);
                    exit(1);
                }
            }
        }
    };

    if let Err(e) = result {
        eprintln!("Error: {}", e);
        exit(1);
    }
}

fn read_sequence(path: &str) -> Vec<u8> {
    let mut content = String::new();
    if path == "-" {
        io::stdin().read_to_string(&mut content).unwrap();
    } else {
        std::fs::read_to_string(path).unwrap();
    }
    content.as_bytes().to_vec()
}

struct FastaSequence {
    name: String,
    sequence: Vec<u8>,
}

fn read_fasta_sequences(path: &str) -> Vec<FastaSequence> {
    let content = std::fs::read_to_string(path).unwrap();
    let mut sequences = Vec::new();
    let mut current_name = String::new();
    let mut current_seq = Vec::new();

    for line in content.lines() {
        if line.starts_with('>') {
            if !current_name.is_empty() {
                sequences.push(FastaSequence {
                    name: std::mem::take(&mut current_name),
                    sequence: std::mem::take(&mut current_seq),
                });
            }
            current_name = line[1..].trim().to_string();
        } else {
            current_seq.extend_from_slice(line.trim().as_bytes());
        }
    }

    if !current_name.is_empty() {
        sequences.push(FastaSequence {
            name: current_name,
            sequence: current_seq,
        });
    }

    sequences
}
