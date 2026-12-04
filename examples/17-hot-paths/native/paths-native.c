// The paths as native code: ptsc's C (ptsc src/paths.hot.ts src/hot.d.ts --out native/out --emit c),
// built with a plain C11 compiler and run by a team of POSIX threads, the same frame as src/team.ts:
// the leader flips the doors when due and makes the queries, every thread answers a range of them,
// the leader folds the answers into the running hash. Same layout, same seed, same hash.
//
//   bash native/build.sh [cc] [flags...]
//   native/out/paths-native [threads=1] [queries=256] [frames=120] [W=512] [H=512]
// Prints one PATHS {json} line, the same shape as bench/run.ts: route "native", hash, p50/p90/mean ms.
//
// The memory is what ptsc's C asks of its host (TSC-CONTRACT §8): every array access is the base
// plus a u32 offset, so the host reserves 4 GiB (+ a guard) and makes only the used bytes readable
// and writable. The poll page (read at loop back-edges, revoked to interrupt) stays readable.
#define _GNU_SOURCE
#include <pthread.h>
#include <sched.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include "paths.hot.h"

enum { STEP = 2, QUIT = 3, DOORS = 30 };
static const uint32_t SEED = 20261204u;

typedef struct {
  uint32_t ctl, grid, qs, out;
  uint32_t g[64], stamp[64], from[64], hk[64], hv[64];
  uint32_t bytes;
  int cap;
} layout_t;

static int W = 512, H = 512, Q = 256, T = 1;
static layout_t L;
static uint8_t *mem;
static _Alignas(65536) const uint8_t poll_page[65536];

/* src/world.ts layout(): 16-byte aligned, in the same order, from the module's heap base. */
static uint32_t at;
static uint32_t take(int u8, uint32_t length) {
  uint32_t h = at;
  at += ((u8 ? length : length * 4u) + 15u) & ~15u;
  return h;
}
static void make_layout(void) {
  uint32_t WH = (uint32_t)(W * H);
  L.cap = (int)(2 * WH);
  at = (PATHS_HEAP_BASE + 15u) & ~15u;
  L.ctl = take(0, 16); L.grid = take(1, WH); L.qs = take(0, (uint32_t)Q * 2); L.out = take(0, (uint32_t)Q * 4);
  for (int t = 0; t < T; t++) {
    L.g[t] = take(0, WH); L.stamp[t] = take(0, WH); L.from[t] = take(1, WH);
    L.hk[t] = take(0, (uint32_t)L.cap); L.hv[t] = take(0, (uint32_t)L.cap);
  }
  L.bytes = at;
}

static paths_ctx *new_ctx(void) {
  paths_ctx *c = calloc(1, sizeof *c);
  if (!c) { perror("calloc"); exit(1); }
  c->h.mem = mem;
  c->h.stack_limit = 0;
  c->h.poll_page = poll_page;
  c->h.poll_page_size = sizeof poll_page;
  paths_ctx_init(c);
  return c;
}

/* The team: the leader bumps gen to start a frame's answers; helpers spin (then yield) on it and add to done. */
static _Atomic int gen = 0, cmd = 0, arg = 0, done = 0;
static inline void relax(int *spins) {
#if defined(__x86_64__)
  __builtin_ia32_pause();
#elif defined(__aarch64__)
  __asm__ volatile("yield");
#endif
  if (++*spins > 20000) { sched_yield(); *spins = 0; }
}

static void answer_share(paths_ctx *c, int frame, int index) {
  int lo = (int)(((int64_t)Q * index) / T), hi = (int)(((int64_t)Q * (index + 1)) / T);
  paths_answer(c, lo, hi, L.grid, W, H, L.qs, L.out, L.g[index], L.stamp[index], L.from[index], L.hk[index], L.hv[index], L.cap, frame * Q + 1);
}

static void *helper(void *p) {
  int index = (int)(intptr_t)p, seen = 0;
  paths_ctx *c = new_ctx();
  for (;;) {
    int spins = 0, g;
    while ((g = atomic_load_explicit(&gen, memory_order_acquire)) == seen) relax(&spins);
    seen = g;
    int k = atomic_load(&cmd), frame = atomic_load(&arg);
    if (k == QUIT) break;
    answer_share(c, frame, index);
    atomic_fetch_add_explicit(&done, 1, memory_order_release);
  }
  free(c);
  return NULL;
}

static void phase(paths_ctx *c, int frame) {
  if (T > 1) {
    atomic_store(&done, 0);
    atomic_store(&cmd, STEP);
    atomic_store(&arg, frame);
    atomic_fetch_add_explicit(&gen, 1, memory_order_release);
  }
  answer_share(c, frame, 0);
  int spins = 0;
  if (T > 1) while (atomic_load_explicit(&done, memory_order_acquire) < T - 1) relax(&spins);
}

static double now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec * 1e3 + ts.tv_nsec / 1e6;
}
static int cmp(const void *a, const void *b) { double x = *(const double *)a, y = *(const double *)b; return (x > y) - (x < y); }

int main(int argc, char **argv) {
  int frames = 120;
  if (argc > 1) T = atoi(argv[1]);
  if (argc > 2) Q = atoi(argv[2]);
  if (argc > 3) frames = atoi(argv[3]);
  if (argc > 4) W = atoi(argv[4]);
  if (argc > 5) H = atoi(argv[5]);
  if (T < 1 || T > 64 || Q < 1 || frames < 1 || W < 32 || H < 32) { fprintf(stderr, "usage: paths-native [threads 1..64] [queries] [frames] [W] [H]\n"); return 2; }
  make_layout();

  size_t span = ((size_t)4 << 30) + 65536, used = ((size_t)L.bytes + 65535) & ~(size_t)65535;
  mem = mmap(NULL, span, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (mem == MAP_FAILED || mprotect(mem, used, PROT_READ | PROT_WRITE) != 0) { perror("memory"); return 1; }

  paths_ctx *c = new_ctx();
  paths_init_memory(c);
  paths_genGrid(c, L.grid, W, H, SEED);

  pthread_t th[64];
  for (int i = 1; i < T; i++)
    if (pthread_create(&th[i], NULL, helper, (void *)(intptr_t)i) != 0) { perror("pthread_create"); return 1; }

  double *ms = malloc(sizeof *ms * (size_t)frames), sum = 0;
  if (!ms) return 1;
  uint32_t hash = 0;
  for (int f = 0; f < frames; f++) {
    double t0 = now_ms();
    if (f > 0 && f % DOORS == 0) paths_flipDoors(c, L.grid, W, H, SEED, f / DOORS);
    paths_genQueries(c, L.grid, W, H, SEED, f, Q, L.qs);
    phase(c, f);
    hash = paths_hashAnswers(c, L.out, Q, hash);
    ms[f] = now_ms() - t0;
    sum += ms[f];
  }
  if (T > 1) {
    atomic_store(&cmd, QUIT);
    atomic_fetch_add(&gen, 1);
    for (int i = 1; i < T; i++) pthread_join(th[i], NULL);
  }
  qsort(ms, (size_t)frames, sizeof *ms, cmp);
  int i50 = frames / 2, i90 = (int)(0.9 * frames);
  if (i90 > frames - 1) i90 = frames - 1;
  printf("PATHS {\"route\":\"native\",\"threads\":%d,\"queries\":%d,\"W\":%d,\"H\":%d,\"steps\":%d,\"hash\":\"%08x\",\"p50\":%.3f,\"p90\":%.3f,\"mean\":%.3f}\n",
         T, Q, W, H, frames, hash, ms[i50], ms[i90], sum / frames);
  free(ms);
  free(c);
  return 0;
}
