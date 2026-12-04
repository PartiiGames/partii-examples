// The crowd as native code: ptsc's C (ptsc src/crowd.hot.ts src/hot.d.ts --out native/out --emit c),
// built with a plain C11 compiler and stepped by a team of POSIX threads, the same phases as
// src/team.ts: FLOW (one exit per thread, every REFLOW steps, after the leader flips the gates),
// BIN (the leader) and STEP (a range of agents per thread). Same layout, same seed, same hash.
//
//   cc -std=c11 -O3 -Wall -Wextra -Werror -pthread -Inative/out native/crowd-native.c native/out/crowd.hot.c -o crowd-native
//   ./crowd-native [threads=1] [agents=20000] [steps=600] [W=256] [H=256]
// Prints one CROWD {json} line, the same shape as bench/run.ts: route "native", hash, p50/p90/mean ms.
//
// The memory is what ptsc's C asks of its host (TSC-CONTRACT §8): every array access is the base
// plus a u32 offset, so the host reserves 4 GiB (+ a guard) and makes only the crowd's bytes
// readable and writable. The poll page (read at loop back-edges, revoked to interrupt) stays readable.
#define _GNU_SOURCE
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <sched.h>
#include "crowd.hot.h"

enum { FLOW = 1, STEP = 2, QUIT = 3 };

typedef struct {
  uint32_t ctl, map, dir, start, slots, count, goal, bx, by, slotOf;
  uint32_t px[2], py[2], vx[2], vy[2];
  uint32_t dist[64], queue[64];
  uint32_t bytes;
} layout_t;

static int W = 256, H = 256, N = 20000, T = 1;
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
  uint32_t WH = (uint32_t)(W * H), n = (uint32_t)N;
  at = (CROWD_HEAP_BASE + 15u) & ~15u;
  L.ctl = take(0, 16); L.map = take(1, WH); L.dir = take(1, WH * (uint32_t)crowd_EXITS); L.start = take(0, WH + 1);
  L.slots = take(0, n); L.count = take(0, WH); L.goal = take(1, n); L.bx = take(0, n); L.by = take(0, n); L.slotOf = take(0, n);
  for (int k = 0; k < 2; k++) L.px[k] = take(0, n);
  for (int k = 0; k < 2; k++) L.py[k] = take(0, n);
  for (int k = 0; k < 2; k++) L.vx[k] = take(0, n);
  for (int k = 0; k < 2; k++) L.vy[k] = take(0, n);
  for (int t = 0; t < T; t++) { L.dist[t] = take(0, WH); L.queue[t] = take(0, WH); }
  L.bytes = at;
}

static crowd_ctx *new_ctx(void) {
  crowd_ctx *c = calloc(1, sizeof *c);
  if (!c) { perror("calloc"); exit(1); }
  c->h.mem = mem;
  c->h.stack_limit = 0;
  c->h.poll_page = poll_page;
  c->h.poll_page_size = sizeof poll_page;
  crowd_ctx_init(c);
  return c;
}

/* The team: the leader bumps gen to start a phase; helpers spin (then yield) on it and add to done. */
static _Atomic int gen = 0, cmd = 0, arg = 0, done = 0;
static inline void relax(int *spins) {
#if defined(__x86_64__)
  __builtin_ia32_pause();
#elif defined(__aarch64__)
  __asm__ volatile("yield");
#endif
  if (++*spins > 20000) { sched_yield(); *spins = 0; }
}

static void flow_share(crowd_ctx *c, int index) {
  int WH = W * H;
  for (int e = index; e < crowd_EXITS; e += T) crowd_flowField(c, L.map, W, H, e, L.dist[index], L.queue[index], L.dir, e * WH);
}
static void step_share(crowd_ctx *c, int step, int index) {
  int lo = (int)(((int64_t)N * index) / T), hi = (int)(((int64_t)N * (index + 1)) / T);
  int a = step & 1, b = a ^ 1;
  crowd_stepAgents(c, lo, hi, step, L.map, W, H, L.dir, L.start, L.slots, L.bx, L.by, L.slotOf, L.px[a], L.py[a], L.vx[a], L.vy[a], L.px[b], L.py[b], L.vx[b], L.vy[b], L.goal);
}

static void *helper(void *p) {
  int index = (int)(intptr_t)p, seen = 0;
  crowd_ctx *c = new_ctx();
  for (;;) {
    int spins = 0, g;
    while ((g = atomic_load_explicit(&gen, memory_order_acquire)) == seen) relax(&spins);
    seen = g;
    int k = atomic_load(&cmd), step = atomic_load(&arg);
    if (k == QUIT) break;
    if (k == FLOW) flow_share(c, index);
    else step_share(c, step, index);
    atomic_fetch_add_explicit(&done, 1, memory_order_release);
  }
  free(c);
  return NULL;
}

static void phase(crowd_ctx *c, int k, int step) {
  if (T > 1) {
    atomic_store(&done, 0);
    atomic_store(&cmd, k);
    atomic_store(&arg, step);
    atomic_fetch_add_explicit(&gen, 1, memory_order_release);
  }
  if (k == FLOW) flow_share(c, 0);
  else step_share(c, step, 0);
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
  int steps = 600;
  if (argc > 1) T = atoi(argv[1]);
  if (argc > 2) N = atoi(argv[2]);
  if (argc > 3) steps = atoi(argv[3]);
  if (argc > 4) W = atoi(argv[4]);
  if (argc > 5) H = atoi(argv[5]);
  if (T < 1 || T > 64 || N < 1 || steps < 1 || W < 8 || H < 8) { fprintf(stderr, "usage: crowd-native [threads 1..64] [agents] [steps] [W] [H]\n"); return 2; }
  make_layout();

  /* 4 GiB + guard reserved, the layout's pages committed read+write. */
  size_t span = ((size_t)4 << 30) + 65536, used = ((size_t)L.bytes + 65535) & ~(size_t)65535;
  mem = mmap(NULL, span, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (mem == MAP_FAILED || mprotect(mem, used, PROT_READ | PROT_WRITE) != 0) { perror("memory"); return 1; }

  crowd_ctx *c = new_ctx();
  crowd_init_memory(c);
  crowd_genMap(c, L.map, W, H, 20261204u);
  crowd_initAgents(c, L.map, W, H, N, L.px[0], L.py[0], L.vx[0], L.vy[0], L.goal);

  pthread_t th[64];
  for (int i = 1; i < T; i++)
    if (pthread_create(&th[i], NULL, helper, (void *)(intptr_t)i) != 0) { perror("pthread_create"); return 1; }

  double *ms = malloc(sizeof *ms * (size_t)steps), sum = 0;
  if (!ms) return 1;
  for (int s = 0; s < steps; s++) {
    double t0 = now_ms();
    if (s % crowd_REFLOW == 0) {
      if (s > 0) crowd_flipGates(c, L.map, W * H);
      phase(c, FLOW, s);
    }
    int a = s & 1;
    crowd_bin(c, L.px[a], L.py[a], N, W, H, L.start, L.slots, L.count, L.bx, L.by, L.slotOf);
    phase(c, STEP, s);
    ms[s] = now_ms() - t0;
    sum += ms[s];
  }
  if (T > 1) {
    atomic_store(&cmd, QUIT);
    atomic_fetch_add(&gen, 1);
    for (int i = 1; i < T; i++) pthread_join(th[i], NULL);
  }
  int a = steps & 1;
  uint32_t hash = crowd_hashAgents(c, L.px[a], L.py[a], L.vx[a], L.vy[a], L.goal, N);
  qsort(ms, (size_t)steps, sizeof *ms, cmp);
  int i50 = steps / 2, i90 = (int)(0.9 * steps);
  if (i90 > steps - 1) i90 = steps - 1;
  printf("CROWD {\"route\":\"native\",\"threads\":%d,\"agents\":%d,\"W\":%d,\"H\":%d,\"steps\":%d,\"hash\":\"%08x\",\"p50\":%.3f,\"p90\":%.3f,\"mean\":%.3f}\n",
         T, N, W, H, steps, hash, ms[i50], ms[i90], sum / steps);
  free(ms);
  free(c);
  return 0;
}
