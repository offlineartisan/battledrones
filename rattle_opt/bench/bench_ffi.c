/* SPDX-License-Identifier: Apache-2.0 */
/* Direct C ABI FFI benchmark & header compile-check for libbattledrones_rattle.so. */
#define _POSIX_C_SOURCE 200809L
#include "battledrones_rattle.h"
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static uint32_t det_u32(uint32_t a, uint32_t b) {
    uint32_t x = a * 374761393u + b * 668265263u;
    x = (x ^ (x >> 13)) * 1274126177u;
    return x ^ (x >> 16);
}

static int cmp_double(const void *a, const void *b) {
    double x = *(const double *)a;
    double y = *(const double *)b;
    return (x > y) - (x < y);
}

static double now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1e9 + (double)ts.tv_nsec;
}

static void run_base_fft(
    double *re, double *im, size_t n, int inverse,
    const uint32_t *rev, const double *cos_t, const double *sin_t, const double *neg_sin_t, size_t tw_len)
{
    const double *st = inverse ? sin_t : neg_sin_t;
    bd_fft_bitrev_base(re, n, im, n, rev, n, n);
    for (size_t len = 2; len <= n; len <<= 1) {
        size_t half = len >> 1;
        size_t step = n / len;
        bd_fft_radix2_stage_base(re, n, im, n, cos_t, tw_len, st, tw_len, n, half, step);
    }
}

static void run_opt_fft(
    double *re, double *im, size_t n, int inverse,
    const uint32_t *pairs, size_t pair_count,
    const double *cos_t, const double *sin_t, const double *neg_sin_t, size_t tw_len)
{
    size_t passes = 0;
    for (size_t t = n; t > 1; t >>= 1) passes++;
    passes += 1;
    bd_fft_bitrev_swap_opt(re, n, im, n, pairs, pair_count * 2, pair_count);
    size_t p = 1;
    size_t end_pass = passes - 1;
    if (p == 1 && end_pass >= 2) {
        if (inverse) bd_fft_stage12_inv_opt(re, n, im, n, n);
        else bd_fft_stage12_fwd_opt(re, n, im, n, n);
        p = 3;
    } else if (p == 1 && end_pass == 1) {
        bd_fft_stage1_only_opt(re, n, im, n, n);
        p = 2;
    }
    while (p + 1 <= end_pass) {
        size_t q = (size_t)1 << (p - 1);
        size_t len4 = q << 2;
        size_t step4 = n / len4;
        if (inverse) bd_fft_radix4_stage_inv_opt(re, n, im, n, cos_t, tw_len, sin_t, tw_len, n, q, step4);
        else bd_fft_radix4_stage_fwd_opt(re, n, im, n, cos_t, tw_len, neg_sin_t, tw_len, n, q, step4);
        p += 2;
    }
    if (p <= end_pass) {
        size_t half = (size_t)1 << (p - 1);
        size_t step = n / (half << 1);
        const double *st = inverse ? sin_t : neg_sin_t;
        bd_fft_radix2_stage_opt(re, n, im, n, cos_t, tw_len, st, tw_len, n, half, step);
    }
}

static void bench_size(size_t n, int inverse, int rounds, int inner) {
    size_t tw_len = n >= 4 ? (3 * n) / 4 : n / 2;
    double *sig_re = (double *)malloc(n * sizeof(double));
    double *sig_im = (double *)malloc(n * sizeof(double));
    double *re = (double *)malloc(n * sizeof(double));
    double *im = (double *)malloc(n * sizeof(double));
    double *cos_t = (double *)malloc(tw_len * sizeof(double));
    double *sin_t = (double *)malloc(tw_len * sizeof(double));
    double *neg_sin_t = (double *)malloc(tw_len * sizeof(double));
    uint32_t *rev = (uint32_t *)malloc(n * sizeof(uint32_t));
    uint32_t *pairs = (uint32_t *)malloc(n * sizeof(uint32_t));

    for (size_t i = 0; i < n; i++) {
        sig_re[i] = sin(0.37 * (double)i + 4.2) + ((double)det_u32((uint32_t)i, 42) / 4294967296.0 - 0.5);
        sig_im[i] = cos(1.31 * (double)i - 8.4) + ((double)det_u32((uint32_t)i, 59) / 4294967296.0 - 0.5);
    }
    for (size_t i = 0; i < tw_len; i++) {
        double ang = (2.0 * M_PI * (double)i) / (double)n;
        cos_t[i] = cos(ang);
        sin_t[i] = sin(ang);
        neg_sin_t[i] = -sin_t[i];
    }
    size_t bits = 0;
    for (size_t t = n; t > 1; t >>= 1) bits++;
    size_t pair_count = 0;
    for (size_t i = 0; i < n; i++) {
        size_t r = 0;
        for (size_t b = 0; b < bits; b++) r |= ((i >> b) & 1u) << (bits - 1 - b);
        rev[i] = (uint32_t)r;
        if (r > i) {
            pairs[pair_count * 2] = (uint32_t)i;
            pairs[pair_count * 2 + 1] = (uint32_t)r;
            pair_count++;
        }
    }

    double *times_base = (double *)malloc((size_t)rounds * sizeof(double));
    double *times_opt = (double *)malloc((size_t)rounds * sizeof(double));
    volatile double sink = 0.0;

    for (int w = 0; w < 5; w++) {
        memcpy(re, sig_re, n * sizeof(double));
        memcpy(im, sig_im, n * sizeof(double));
        run_base_fft(re, im, n, inverse, rev, cos_t, sin_t, neg_sin_t, tw_len);
        sink += re[0];
        memcpy(re, sig_re, n * sizeof(double));
        memcpy(im, sig_im, n * sizeof(double));
        run_opt_fft(re, im, n, inverse, pairs, pair_count, cos_t, sin_t, neg_sin_t, tw_len);
        sink += re[0];
    }

    for (int r = 0; r < rounds; r++) {
        double t0 = now_ns();
        for (int k = 0; k < inner; k++) {
            memcpy(re, sig_re, n * sizeof(double));
            memcpy(im, sig_im, n * sizeof(double));
            run_base_fft(re, im, n, inverse, rev, cos_t, sin_t, neg_sin_t, tw_len);
        }
        times_base[r] = (now_ns() - t0) / 1000.0 / (double)inner;
        sink += re[0];

        t0 = now_ns();
        for (int k = 0; k < inner; k++) {
            memcpy(re, sig_re, n * sizeof(double));
            memcpy(im, sig_im, n * sizeof(double));
            run_opt_fft(re, im, n, inverse, pairs, pair_count, cos_t, sin_t, neg_sin_t, tw_len);
        }
        times_opt[r] = (now_ns() - t0) / 1000.0 / (double)inner;
        sink += re[0];
    }

    qsort(times_base, (size_t)rounds, sizeof(double), cmp_double);
    qsort(times_opt, (size_t)rounds, sizeof(double), cmp_double);
    double med_b = times_base[rounds / 2];
    double med_o = times_opt[rounds / 2];
    printf("FFT(%4zu) %s | rattle-base=%6.2f us (min=%.2f) | rattle-opt=%6.2f us (min=%.2f) | speedup=%.2fx\n",
           n, inverse ? "inv" : "fwd", med_b, times_base[0], med_o, times_opt[0], med_b / med_o);
    (void)sink;

    free(sig_re); free(sig_im); free(re); free(im);
    free(cos_t); free(sin_t); free(neg_sin_t); free(rev); free(pairs);
    free(times_base); free(times_opt);
}

int main(void) {
    printf("=== Direct C FFI Benchmark (libbattledrones_rattle.so, 25 rounds) ===\n");
    bench_size(1024, 0, 25, 1000);
    bench_size(1024, 1, 25, 1000);
    bench_size(2048, 0, 25, 500);
    bench_size(2048, 1, 25, 500);
    bench_size(4096, 0, 25, 250);
    bench_size(4096, 1, 25, 250);
    return 0;
}
