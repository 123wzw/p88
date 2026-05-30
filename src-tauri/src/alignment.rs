use serde::{Deserialize, Serialize};
use std::io::Cursor;
use byteorder::{LittleEndian, ReadBytesExt};
use flate2::read::MultiGzDecoder;
use crate::simd;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlignmentParams {
    pub match_score: i32,
    pub mismatch_score: i32,
    pub gap_open: i32,
    pub gap_extend: i32,
    pub band_width: i32,
    pub use_simd: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlignmentResult {
    pub score: i32,
    pub query_start: usize,
    pub query_end: usize,
    pub ref_start: usize,
    pub ref_end: usize,
    pub query_alignment: String,
    pub ref_alignment: String,
    pub alignment_string: String,
    pub identity: f64,
    pub gaps: usize,
    pub mismatches: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BamRecord {
    pub qname: String,
    pub flag: u16,
    pub rname: String,
    pub pos: i32,
    pub mapq: u8,
    pub cigar: String,
    pub rnext: String,
    pub pnext: i32,
    pub tlen: i32,
    pub seq: String,
    pub qual: String,
    pub tags: std::collections::HashMap<String, String>,
}

pub fn banded_smith_waterman(
    query: &[u8],
    reference: &[u8],
    params: &AlignmentParams,
) -> AlignmentResult {
    let m = query.len();
    let n = reference.len();
    let band = params.band_width as usize;

    let mut score = vec![vec![0i32; n + 1]; m + 1];
    let mut e = vec![vec![0i32; n + 1]; m + 1];
    let mut f = vec![vec![0i32; n + 1]; m + 1];
    let mut traceback = vec![vec![0u8; n + 1]; m + 1];

    let mut max_score = 0i32;
    let mut max_i = 0usize;
    let mut max_j = 0usize;

    for i in 1..=m {
        let j_start = if i > band { i - band } else { 1 };
        let j_end = (i + band).min(n);

        let query_base = query[i - 1];
        for j in j_start..=j_end {
            let ref_base = reference[j - 1];

            let match_score = if query_base == ref_base {
                params.match_score
            } else {
                params.mismatch_score
            };

            e[i][j] = (score[i][j - 1] + params.gap_open)
                .max(e[i][j - 1] + params.gap_extend)
                .max(0);

            f[i][j] = (score[i - 1][j] + params.gap_open)
                .max(f[i - 1][j] + params.gap_extend)
                .max(0);

            let diag = score[i - 1][j - 1] + match_score;
            let current_score = diag.max(e[i][j]).max(f[i][j]).max(0);

            score[i][j] = current_score;

            if current_score > max_score {
                max_score = current_score;
                max_i = i;
                max_j = j;
            }

            traceback[i][j] = if current_score == 0 {
                0
            } else if current_score == diag {
                1
            } else if current_score == e[i][j] {
                2
            } else {
                3
            };
        }
    }

    let mut query_aligned = Vec::new();
    let mut ref_aligned = Vec::new();
    let mut alignment_str = Vec::new();

    let mut i = max_i;
    let mut j = max_j;

    while traceback[i][j] != 0 {
        match traceback[i][j] {
            1 => {
                query_aligned.push(query[i - 1] as char);
                ref_aligned.push(reference[j - 1] as char);
                if query[i - 1] == reference[j - 1] {
                    alignment_str.push('|');
                } else {
                    alignment_str.push('*');
                }
                i -= 1;
                j -= 1;
            }
            2 => {
                query_aligned.push('-');
                ref_aligned.push(reference[j - 1] as char);
                alignment_str.push(' ');
                j -= 1;
            }
            3 => {
                query_aligned.push(query[i - 1] as char);
                ref_aligned.push('-');
                alignment_str.push(' ');
                i -= 1;
            }
            _ => break,
        }
    }

    query_aligned.reverse();
    ref_aligned.reverse();
    alignment_str.reverse();

    let identity = alignment_str.iter().filter(|&&c| c == '|').count() as f64
        / alignment_str.len() as f64
        * 100.0;
    let gaps = query_aligned.iter().filter(|&&c| c == '-').count()
        + ref_aligned.iter().filter(|&&c| c == '-').count();
    let mismatches = alignment_str.iter().filter(|&&c| c == '*').count();

    AlignmentResult {
        score: max_score,
        query_start: i,
        query_end: max_i,
        ref_start: j,
        ref_end: max_j,
        query_alignment: query_aligned.into_iter().collect(),
        ref_alignment: ref_aligned.into_iter().collect(),
        alignment_string: alignment_str.into_iter().collect(),
        identity,
        gaps,
        mismatches,
    }
}

pub fn parse_bam_bytes(bytes: &[u8]) -> Result<Vec<BamRecord>, String> {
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

    let n_ref = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
    let mut ref_names = Vec::new();
    for _ in 0..n_ref {
        let l_name = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        let mut name = vec![0u8; l_name as usize];
        cursor.read_exact(&mut name).map_err(|e| e.to_string())?;
        let _l_ref = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        ref_names.push(String::from_utf8_lossy(&name[..(l_name - 1) as usize]).to_string());
    }

    let n_ref_usize = n_ref as usize;
    let mut records = Vec::new();

    while let Ok(block_size) = cursor.read_i32::<LittleEndian>() {
        let block_start = cursor.position() as usize;

        let ref_id = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        let pos = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        let l_read_name = cursor.read_u8().map_err(|e| e.to_string())?;
        let mapq = cursor.read_u8().map_err(|e| e.to_string())?;
        let _bin = cursor.read_u16::<LittleEndian>().map_err(|e| e.to_string())?;
        let n_cigar_op = cursor.read_u16::<LittleEndian>().map_err(|e| e.to_string())?;
        let flag = cursor.read_u16::<LittleEndian>().map_err(|e| e.to_string())?;
        let l_seq = cursor.read_u32::<LittleEndian>().map_err(|e| e.to_string())?;
        let next_ref_id = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        let next_pos = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
        let tlen = cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;

        let mut read_name = vec![0u8; l_read_name as usize];
        cursor.read_exact(&mut read_name).map_err(|e| e.to_string())?;
        let qname = String::from_utf8_lossy(&read_name[..(l_read_name - 1) as usize]).to_string();

        let mut cigar_ops = Vec::new();
        for _ in 0..n_cigar_op {
            let op = cursor.read_u32::<LittleEndian>().map_err(|e| e.to_string())?;
            let len = op >> 4;
            let op_char = match op & 0xF {
                0 => 'M', 1 => 'I', 2 => 'D', 3 => 'N', 4 => 'S',
                5 => 'H', 6 => 'P', 7 => '=', 8 => 'X', _ => '?',
            };
            cigar_ops.push(format!("{}{}", len, op_char));
        }
        let cigar = cigar_ops.join("");

        let seq_len = ((l_seq + 1) / 2) as usize;
        let mut seq_packed = vec![0u8; seq_len];
        cursor.read_exact(&mut seq_packed).map_err(|e| e.to_string())?;
        let mut seq = String::with_capacity(l_seq as usize);
        for i in 0..l_seq as usize {
            let byte = seq_packed[i / 2];
            let nibble = if i % 2 == 0 { byte >> 4 } else { byte & 0xF };
            seq.push(match nibble {
                1 => 'A', 2 => 'C', 4 => 'G', 8 => 'T', 15 => 'N', _ => 'N',
            });
        }

        let mut qual = vec![0u8; l_seq as usize];
        cursor.read_exact(&mut qual).map_err(|e| e.to_string())?;
        let qual_str: String = qual.iter().map(|&q| (q + 33) as char).collect();

        let rname = if ref_id >= 0 && (ref_id as usize) < n_ref_usize {
            ref_names[ref_id as usize].clone()
        } else {
            "*".to_string()
        };

        let rnext = if next_ref_id >= 0 && (next_ref_id as usize) < n_ref_usize {
            ref_names[next_ref_id as usize].clone()
        } else {
            "*".to_string()
        };

        let block_end = block_start + block_size as usize - 4;
        let remaining = block_end - cursor.position() as usize;
        let mut tags_data = vec![0u8; remaining];
        cursor.read_exact(&mut tags_data).map_err(|e| e.to_string())?;

        let mut tags = std::collections::HashMap::new();
        let mut tag_cursor = Cursor::new(tags_data);
        while tag_cursor.position() < remaining as u64 {
            let mut tag_bytes = [0u8; 2];
            tag_cursor.read_exact(&mut tag_bytes).map_err(|e| e.to_string())?;
            let tag = String::from_utf8_lossy(&tag_bytes).to_string();
            let val_type = tag_cursor.read_u8().map_err(|e| e.to_string())? as char;

            let value = match val_type {
                'A' => {
                    let c = tag_cursor.read_u8().map_err(|e| e.to_string())? as char;
                    c.to_string()
                }
                'c' => (tag_cursor.read_i8().map_err(|e| e.to_string())?).to_string(),
                'C' => (tag_cursor.read_u8().map_err(|e| e.to_string())?).to_string(),
                's' => (tag_cursor.read_i16::<LittleEndian>().map_err(|e| e.to_string())?).to_string(),
                'S' => (tag_cursor.read_u16::<LittleEndian>().map_err(|e| e.to_string())?).to_string(),
                'i' => (tag_cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?).to_string(),
                'I' => (tag_cursor.read_u32::<LittleEndian>().map_err(|e| e.to_string())?).to_string(),
                'f' => (tag_cursor.read_f32::<LittleEndian>().map_err(|e| e.to_string())?).to_string(),
                'Z' => {
                    let mut s = Vec::new();
                    loop {
                        let b = tag_cursor.read_u8().map_err(|e| e.to_string())?;
                        if b == 0 { break; }
                        s.push(b);
                    }
                    String::from_utf8_lossy(&s).to_string()
                }
                'H' => {
                    let len = tag_cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
                    let mut hex = vec![0u8; len as usize];
                    tag_cursor.read_exact(&mut hex).map_err(|e| e.to_string())?;
                    hex.iter().map(|b| format!("{:02x}", b)).collect()
                }
                'B' => {
                    let subtype = tag_cursor.read_u8().map_err(|e| e.to_string())? as char;
                    let count = tag_cursor.read_i32::<LittleEndian>().map_err(|e| e.to_string())?;
                    format!("[{} x {}]", subtype, count)
                }
                _ => {
                    tag_cursor.read_u8().map_err(|e| e.to_string())?;
                    "?".to_string()
                }
            };
            tags.insert(tag, value);
        }

        records.push(BamRecord {
            qname,
            flag,
            rname,
            pos,
            mapq,
            cigar,
            rnext,
            pnext: next_pos,
            tlen,
            seq,
            qual: qual_str,
            tags,
        });
    }

    Ok(records)
}

mod simd {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    mod x86 {
        #[cfg(target_arch = "x86")]
        use std::arch::x86::*;
        #[cfg(target_arch = "x86_64")]
        use std::arch::x86_64::*;

        #[inline]
        pub fn has_avx2() -> bool {
            is_x86_feature_detected!("avx2")
        }

        #[inline]
        pub fn has_sse41() -> bool {
            is_x86_feature_detected!("sse4.1")
        }

        #[target_feature(enable = "avx2")]
        pub unsafe fn compare_bytes_avx2(a: &[u8], b: &[u8], match_score: i32, mismatch_score: i32) -> Vec<i32> {
            let len = a.len().min(b.len());
            let mut result = vec![0; len];
            let chunk_size = 32;

            let match_vec = _mm256_set1_epi8(match_score as i8);
            let mismatch_vec = _mm256_set1_epi8(mismatch_score as i8);

            for i in (0..len).step_by(chunk_size) {
                let end = (i + chunk_size).min(len);
                let actual_len = end - i;

                if actual_len == chunk_size {
                    let a_vec = _mm256_loadu_si256(a.as_ptr().add(i) as *const __m256i);
                    let b_vec = _mm256_loadu_si256(b.as_ptr().add(i) as *const __m256i);
                    let cmp = _mm256_cmpeq_epi8(a_vec, b_vec);
                    let scores = _mm256_blendv_epi8(mismatch_vec, match_vec, cmp);
                    _mm256_storeu_si256(result.as_mut_ptr().add(i) as *mut __m256i, scores);
                } else {
                    for j in i..end {
                        result[j] = if a[j] == b[j] { match_score } else { mismatch_score };
                    }
                }
            }

            result
        }
    }

    #[cfg(any(target_arch = "arm", target_arch = "aarch64"))]
    mod arm {
        #[cfg(target_arch = "arm")]
        use std::arch::arm::*;
        #[cfg(target_arch = "aarch64")]
        use std::arch::aarch64::*;

        #[inline]
        pub fn has_neon() -> bool {
            is_aarch64_feature_detected!("neon")
        }

        #[target_feature(enable = "neon")]
        pub unsafe fn compare_bytes_neon(a: &[u8], b: &[u8], match_score: i32, mismatch_score: i32) -> Vec<i32> {
            let len = a.len().min(b.len());
            let mut result = vec![0; len];
            let chunk_size = 16;

            let match_vec = vdupq_n_s8(match_score as i8);
            let mismatch_vec = vdupq_n_s8(mismatch_score as i8);

            for i in (0..len).step_by(chunk_size) {
                let end = (i + chunk_size).min(len);
                let actual_len = end - i;

                if actual_len == chunk_size {
                    let a_vec = vld1q_u8(a.as_ptr().add(i));
                    let b_vec = vld1q_u8(b.as_ptr().add(i));
                    let cmp = vceqq_u8(a_vec, b_vec);
                    let scores = vbslq_s8(cmp, match_vec, mismatch_vec);
                    vst1q_s8(result.as_mut_ptr().add(i) as *mut i8, scores);
                } else {
                    for j in i..end {
                        result[j] = if a[j] == b[j] { match_score } else { mismatch_score };
                    }
                }
            }

            result
        }
    }

    pub fn compare_bytes(a: &[u8], b: &[u8], match_score: i32, mismatch_score: i32, use_simd: bool) -> Vec<i32> {
        if !use_simd {
            return a.iter().zip(b.iter())
                .map(|(x, y)| if x == y { match_score } else { mismatch_score })
                .collect();
        }

        #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
        {
            if x86::has_avx2() {
                return unsafe { x86::compare_bytes_avx2(a, b, match_score, mismatch_score) };
            }
        }

        #[cfg(any(target_arch = "arm", target_arch = "aarch64"))]
        {
            if arm::has_neon() {
                return unsafe { arm::compare_bytes_neon(a, b, match_score, mismatch_score) };
            }
        }

        a.iter().zip(b.iter())
            .map(|(x, y)| if x == y { match_score } else { mismatch_score })
            .collect()
    }
}
