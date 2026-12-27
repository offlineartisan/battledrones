/* SPDX-License-Identifier: Apache-2.0 */
#ifndef BATTLEDRO_RATTLE_H
#define BATTLEDRO_RATTLE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Proved reference (`battledrones_base`) and radix-4/radix-2 optimized
 * (`battledrones_opt`) FFT kernels exported from `libbattledrones_rattle.so`.
 *
 * Every slice parameter is passed as a `(ptr, len)` pair matching Rattle's
 * `extern "C"` slice ABI. Callers must ensure non-NULL, non-aliasing buffers
 * satisfying the documented `requires` preconditions.
 */

/* Reference bit-reversal permutation (`if rev[i] > i { swap }`).
 * Preconditions: re_len == n, im_len == n, rev_len == n.
 */
void bd_fft_bitrev_base(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const uint32_t *rev_ptr, size_t rev_len,
    size_t n);

/* Reference single radix-2 DIT stage (`len = 2 * half`, twiddle stride `step`).
 * `sgn_sin_ptr` holds `+sin` (inverse) or `-sin` (forward).
 * Preconditions: re_len == im_len == n, 0 < half, 2 * half <= n, n % (2 * half) == 0,
 *   half * step <= cos_len, half * step <= sgn_sin_len, n < 2^30, step <= n.
 */
void bd_fft_radix2_stage_base(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const double *cos_ptr, size_t cos_len,
    const double *sgn_sin_ptr, size_t sgn_sin_len,
    size_t n, size_t half, size_t step);

/* Branchless compact-pair bit-reversal swap over precomputed (i, j) pairs.
 * Preconditions: re_len == im_len, 2 * pair_count <= pairs_len, pair_count < 2^30,
 *   every pairs[k] < re_len for k < 2 * pair_count.
 */
void bd_fft_bitrev_swap_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const uint32_t *pairs_ptr, size_t pairs_len,
    size_t pair_count);

/* Zero-multiply single pass 1 (len = 2).
 * Preconditions: re_len == im_len == n, n % 2 == 0, n < 2^30.
 */
void bd_fft_stage1_only_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    size_t n);

/* Zero-multiply single pass 2 (len = 4, forward: W = {1, -j}).
 * Preconditions: re_len == im_len == n, n % 4 == 0, n < 2^30.
 */
void bd_fft_stage2_only_fwd_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    size_t n);

/* Zero-multiply single pass 2 (len = 4, inverse: W = {1, +j}).
 * Preconditions: re_len == im_len == n, n % 4 == 0, n < 2^30.
 */
void bd_fft_stage2_only_inv_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    size_t n);

/* Zero-multiply fused pass 1 + pass 2 forward sweep (0 ULP vs stage12_ref_fwd).
 * Preconditions: re_len == im_len == n, n % 4 == 0, n < 2^30.
 */
void bd_fft_stage12_fwd_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    size_t n);

/* Zero-multiply fused pass 1 + pass 2 inverse sweep (0 ULP vs stage12_ref_inv).
 * Preconditions: re_len == im_len == n, n % 4 == 0, n < 2^30.
 */
void bd_fft_stage12_inv_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    size_t n);

/* Fused DIT radix-4 stage (forward) covering pass pair [p, p+1].
 * Preconditions: re_len == im_len == n, 0 < q, 4 * q <= n, n % (4 * q) == 0,
 *   3 * q * step4 <= cos_len, 3 * q * step4 <= neg_sin_len, n < 2^29, step4 <= n.
 */
void bd_fft_radix4_stage_fwd_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const double *cos_ptr, size_t cos_len,
    const double *neg_sin_ptr, size_t neg_sin_len,
    size_t n, size_t q, size_t step4);

/* Fused DIT radix-4 stage (inverse) covering pass pair [p, p+1].
 * Preconditions: re_len == im_len == n, 0 < q, 4 * q <= n, n % (4 * q) == 0,
 *   3 * q * step4 <= cos_len, 3 * q * step4 <= sin_len, n < 2^29, step4 <= n.
 */
void bd_fft_radix4_stage_inv_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const double *cos_ptr, size_t cos_len,
    const double *sin_ptr, size_t sin_len,
    size_t n, size_t q, size_t step4);

/* Optimized single radix-2 fallback stage with k=0 unrolled.
 * Preconditions: re_len == im_len == n, 0 < half, 2 * half <= n, n % (2 * half) == 0,
 *   half * step <= cos_len, half * step <= sgn_sin_len, n < 2^30, step <= n.
 */
void bd_fft_radix2_stage_opt(
    double *re_ptr, size_t re_len,
    double *im_ptr, size_t im_len,
    const double *cos_ptr, size_t cos_len,
    const double *sgn_sin_ptr, size_t sgn_sin_len,
    size_t n, size_t half, size_t step);

#ifdef __cplusplus
}
#endif

#endif /* BATTLEDRO_RATTLE_H */
