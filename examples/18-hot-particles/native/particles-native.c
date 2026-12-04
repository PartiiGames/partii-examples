// The particles as native code: ptsc's C for src/particles.hot.ts (bash native/build.sh), one thread, the
// same layout, seed and hash as src/world.ts and bench/run.ts.
//   native/out/particles-native [n=100000] [steps=1000]
// Prints one PARTICLES {json} line, the shape bench/run.ts prints: route "native", hash, p50 (ms a step).
//
// The memory is what ptsc's C asks of its host (TSC-CONTRACT §8): every array access is the base plus a
// u32 offset, so the host reserves 4 GiB (+ a guard) and makes only the used bytes readable and writable.
// The poll page (read once per chunk of a loop, revoked to interrupt) stays readable.
#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include "particles.hot.h"

static _Alignas(65536) const uint8_t poll_page[65536];
static const int32_t W = 4096 << 8, H = 2048 << 8;
static const uint32_t SEED = 20261204u;

static double now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}
static int cmp(const void *a, const void *b) {
  double x = *(const double *)a, y = *(const double *)b;
  return (x > y) - (x < y);
}

int main(int argc, char **argv) {
  int n = argc > 1 ? atoi(argv[1]) : 100000, steps = argc > 2 ? atoi(argv[2]) : 1000;
  if (n < 4 || steps < 10) { fprintf(stderr, "usage: particles-native [n >= 4] [steps >= 10]\n"); return 2; }
  /* src/world.ts layout(): four Int32Arrays, 16-byte aligned, from the module's heap base. */
  uint32_t at = (PARTICLES_HEAP_BASE + 15u) & ~15u, o[4];
  for (int k = 0; k < 4; k++) { o[k] = at; at += ((uint32_t)n * 4u + 15u) & ~15u; }
  size_t span = ((size_t)4 << 30) + 65536, used = ((size_t)at + 65535) & ~(size_t)65535;
  uint8_t *mem = mmap(NULL, span, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (mem == MAP_FAILED || mprotect(mem, used, PROT_READ | PROT_WRITE) != 0) { perror("memory"); return 1; }
  particles_ctx c = {0};
  c.h.mem = mem;
  c.h.poll_page = poll_page;
  c.h.poll_page_size = sizeof poll_page;
  particles_ctx_init(&c);
  particles_init_memory(&c);
  particles_seed(&c, n, o[0], o[1], o[2], o[3], W, H, SEED);
  int blocks = steps / 10;
  double *ms = malloc(sizeof *ms * (size_t)blocks);
  if (!ms) return 1;
  for (int b = 0; b < blocks; b++) {
    double t0 = now_ms();
    for (int k = 0; k < 10; k++) particles_step(&c, n, o[0], o[1], o[2], o[3], W, H);
    ms[b] = (now_ms() - t0) / 10;
  }
  qsort(ms, (size_t)blocks, sizeof *ms, cmp);
  printf("PARTICLES {\"route\":\"native\",\"variant\":\"native\",\"n\":%d,\"steps\":%d,\"hash\":\"%08x\",\"p50\":%.4f}\n", n, blocks * 10,
         particles_hash(&c, n, o[0], o[1]), ms[blocks / 2]);
  free(ms);
  return 0;
}
