use serde::{Deserialize, Serialize};
use std::io::Cursor;
use byteorder::{LittleEndian, ReadBytesExt};
use flate2::read::MultiGzDecoder;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BamHeader {
    pub version: String,
    pub sort_order: Option<String>,
    pub references: Vec<RefSequence>,
    pub read_groups: Vec<ReadGroup>,
    pub programs: Vec<Program>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RefSequence {
    pub name: String,
    pub length: i32,
    pub assembly: Option<String>,
    pub md5: Option<String>,
    pub species: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadGroup {
    pub id: String,
    pub sample: Option<String>,
    pub library: Option<String>,
    pub platform: Option<String>,
    pub platform_unit: Option<String>,
    pub center: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Program {
    pub id: String,
    pub name: Option<String>,
    pub command_line: Option<String>,
    pub version: Option<String>,
}

pub fn parse_bam_header(bytes: &[u8]) -> Result<BamHeader, String> {
    let mut cursor = Cursor::new(bytes);
    let mut gz = MultiGzDecoder::new(&mut cursor);
    let mut decompressed = Vec::new();
    gz.read_to_end(&mut decompressed).map_err(|e| e.to_string())?;

    let mut cursor = Cursor::new(decompressed);

    let mut magic = [0u8; 4];
    cursor.read_exact(&mut magic).map_err(|e| e.to_string())?;
    if &magic != b"BAM\0" {
        return Err("Invalid BAM magic number".to_string());
    }

    let l_text = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
    let mut text = vec![0u8; l_text as usize];
    cursor.read_exact(&mut text).map_err(|e| e.to_string())?;

    let header_text = String::from_utf8_lossy(&text);
    parse_sam_header(&header_text)
}

fn parse_sam_header(text: &str) -> Result<BamHeader, String> {
    let mut header = BamHeader {
        version: String::new(),
        sort_order: None,
        references: Vec::new(),
        read_groups: Vec::new(),
        programs: Vec::new(),
    };

    for line in text.lines() {
        if line.is_empty() {
            continue;
        }

        let parts: Vec<&str> = line.split('\t').collect();
        if parts.is_empty() {
            continue;
        }

        match parts[0] {
            "@HD" => {
                for part in &parts[1..] {
                    if let Some((key, value)) = part.split_once(':') {
                        match key {
                            "VN" => header.version = value.to_string(),
                            "SO" => header.sort_order = Some(value.to_string()),
                            _ => {}
                        }
                    }
                }
            }
            "@SQ" => {
                let mut ref_seq = RefSequence {
                    name: String::new(),
                    length: 0,
                    assembly: None,
                    md5: None,
                    species: None,
                };
                for part in &parts[1..] {
                    if let Some((key, value)) = part.split_once(':') {
                        match key {
                            "SN" => ref_seq.name = value.to_string(),
                            "LN" => ref_seq.length = value.parse().unwrap_or(0),
                            "AS" => ref_seq.assembly = Some(value.to_string()),
                            "M5" => ref_seq.md5 = Some(value.to_string()),
                            "SP" => ref_seq.species = Some(value.to_string()),
                            _ => {}
                        }
                    }
                }
                header.references.push(ref_seq);
            }
            "@RG" => {
                let mut rg = ReadGroup {
                    id: String::new(),
                    sample: None,
                    library: None,
                    platform: None,
                    platform_unit: None,
                    center: None,
                    date: None,
                };
                for part in &parts[1..] {
                    if let Some((key, value)) = part.split_once(':') {
                        match key {
                            "ID" => rg.id = value.to_string(),
                            "SM" => rg.sample = Some(value.to_string()),
                            "LB" => rg.library = Some(value.to_string()),
                            "PL" => rg.platform = Some(value.to_string()),
                            "PU" => rg.platform_unit = Some(value.to_string()),
                            "CN" => rg.center = Some(value.to_string()),
                            "DT" => rg.date = Some(value.to_string()),
                            _ => {}
                        }
                    }
                }
                header.read_groups.push(rg);
            }
            "@PG" => {
                let mut pg = Program {
                    id: String::new(),
                    name: None,
                    command_line: None,
                    version: None,
                };
                for part in &parts[1..] {
                    if let Some((key, value)) = part.split_once(':') {
                        match key {
                            "ID" => pg.id = value.to_string(),
                            "PN" => pg.name = Some(value.to_string()),
                            "CL" => pg.command_line = Some(value.to_string()),
                            "VN" => pg.version = Some(value.to_string()),
                            _ => {}
                        }
                    }
                }
                header.programs.push(pg);
            }
            _ => {}
        }
    }

    Ok(header)
}

pub fn parse_cram_header(_bytes: &[u8]) -> Result<BamHeader, String> {
    Err("CRAM parsing not fully implemented".to_string())
}
