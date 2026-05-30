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

    #[target_feature(enable = "sse4.1")]
    pub unsafe fn compare_bytes_sse41(a: &[u8], b: &[u8], match_score: i32, mismatch_score: i32) -> Vec<i32> {
        let len = a.len().min(b.len());
        let mut result = vec![0; len];
        let chunk_size = 16;

        let match_vec = _mm_set1_epi8(match_score as i8);
        let mismatch_vec = _mm_set1_epi8(mismatch_score as i8);

        for i in (0..len).step_by(chunk_size) {
            let end = (i + chunk_size).min(len);
            let actual_len = end - i;

            if actual_len == chunk_size {
                let a_vec = _mm_loadu_si128(a.as_ptr().add(i) as *const __m128i);
                let b_vec = _mm_loadu_si128(b.as_ptr().add(i) as *const __m128i);
                let cmp = _mm_cmpeq_epi8(a_vec, b_vec);
                let scores = _mm_blendv_epi8(mismatch_vec, match_vec, cmp);
                _mm_storeu_si128(result.as_mut_ptr().add(i) as *mut __m128i, scores);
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
        if x86::has_sse41() {
            return unsafe { x86::compare_bytes_sse41(a, b, match_score, mismatch_score) };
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

pub fn vector_max(a: &[i32], b: &[i32]) -> Vec<i32> {
    a.iter().zip(b.iter()).map(|(x, y)| (*x).max(*y)).collect()
}

pub fn vector_add(a: &[i32], b: &[i32]) -> Vec<i32> {
    a.iter().zip(b.iter()).map(|(x, y)| x + y).collect()
}
