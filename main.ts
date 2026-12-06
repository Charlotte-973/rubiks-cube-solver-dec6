// Solver Rubik's Cube two-phase ala Kociemba, ditulis dari nol untuk make.fun
// "Build the best Rubik's Cube solver, 6 December 2026".
//
// Cara kerja: fase 1 mencari urutan move yang membawa kubus ke subgrup H
// (semua corner/edge terorientasi + edge slice di tempatnya), lalu fase 2
// menyelesaikan di dalam H dengan move U, D, R2, F2, L2, B2 saja. Pencarian
// memakai iterative deepening + tabel pruning (jarak lower-bound), dan
// TIDAK berhenti di solusi pertama: semua solusi fase-1 pada tiap kedalaman
// dicoba, dan yang totalnya terpendek yang disimpan.
//
// Deterministik penuh: anggaran dihitung dari jumlah node pencarian, bukan
// dari jam. Tidak ada Date, tidak ada Math.random, tidak ada bacaan di luar
// /bot, /input, /output, /tmp. Dua run pada set yang sama menulis byte yang
// identik.
//
// Format: node /bot/main.ts (Node 22, sintaks TypeScript erasable saja).
// Membaca /input/<id>/cube.txt, menulis /output/<id>/solution.txt.
// Env MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR didukung seperti starter.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- geometri kubus

const FACES = 'URFDLB';
const SUFFIX = ['', '2', "'"];

// Putaran seperempat tiap face, sebagai data cubie. Konvensi:
//   cp[to] = posisi yang cubie-nya pindah ke `to`; co[to] = twist yang ditambah.
//   ep/eo analog untuk edge. Ini geometri kubus, bukan kode siapa pun.
const QT_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const QT_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const QT_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const QT_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function resetCube(c: Cubie): void {
  for (let i = 0; i < 8; i++) {
    c.cp[i] = i;
    c.co[i] = 0;
  }
  for (let i = 0; i < 12; i++) {
    c.ep[i] = i;
    c.eo[i] = 0;
  }
}

/** Putaran seperempat searah jarum jam pada face f (0=U, 1=R, 2=F, 3=D, 4=L, 5=B). */
function quarterTurn(c: Cubie, f: number): void {
  const cp = QT_CP[f];
  const co = QT_CO[f];
  const ep = QT_EP[f];
  const eo = QT_EO[f];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  for (let t = 0; t < 8; t++) {
    const from = cp[t];
    ncp[t] = c.cp[from];
    nco[t] = (c.co[from] + co[t]) % 3;
  }
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let t = 0; t < 12; t++) {
    const from = ep[t];
    nep[t] = c.ep[from];
    neo[t] = (c.eo[from] + eo[t]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

/** Kubus invers: keadaan yang membatalkan c (c lalu inversnya = terpecahkan). */
function invertCube(c: Cubie): Cubie {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

/** Balikkan urutan move: dibalik urutannya, tiap move di-invers (U<->U', U2 tetap). */
function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const power = m % 3;
    out[i] = power === 1 ? m : m + (power === 0 ? 2 : -2);
  }
  return out;
}

// ---------------------------------------------------------------- facelet <-> cubie

// Nomor facelet Kociemba (face U,R,F,D,L,B x 9). Posisi corner URF, UFL, ULB,
// UBR, DFR, DLF, DBL, DRB; edge UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[fl[ori]];
    const b = s[fl[(ori + 1) % 3]];
    const d = s[fl[(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (CORNER_COLOR[k][0] === a && CORNER_COLOR[k][1] === b && CORNER_COLOR[k][2] === d) {
        j = k;
        break;
      }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = s[fl[0]];
    const b = s[fl[1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) {
        j = k;
        break;
      }
    }
    if (j < 0) {
      for (let k = 0; k < 12; k++) {
        if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) {
          j = k;
          o = 1;
          break;
        }
      }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------- kombinatorik kecil

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n].push(0);
    else if (k === 0 || k === n) CNK[n].push(1);
    else CNK[n].push(CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}

/** Indeks kombinasi: posisi terurut menaik p[0]<...<p[k-1] -> sum C(p[i], i+1). */
function combIndex(pos: number[]): number {
  let v = 0;
  for (let i = 0; i < pos.length; i++) v += CNK[pos[i]][i + 1];
  return v;
}

function combDecode(idx: number, k: number, n: number): number[] {
  const pos = new Array<number>(k);
  let rem = idx;
  let hi = n - 1;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (p < hi && CNK[p + 1][i + 1] <= rem) p++;
    pos[i] = p;
    rem -= CNK[p][i + 1];
    hi = p - 1;
  }
  return pos;
}

/** Kode Lehmer: seq adalah permutasi dari values. */
function permIndex(seq: number[], values: number[]): number {
  const used = new Set<number>();
  let v = 0;
  const k = seq.length;
  for (let i = 0; i < k; i++) {
    let r = 0;
    for (const w of values) if (!used.has(w) && w < seq[i]) r++;
    v += r * FACT[k - 1 - i];
    used.add(seq[i]);
  }
  return v;
}

function permDecode(code: number, values: number[]): number[] {
  const avail = values.slice();
  const seq = new Array<number>(values.length);
  let rem = code;
  const k = values.length;
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const r = (rem / f) | 0;
    rem -= r * f;
    seq[i] = avail.splice(r, 1)[0];
  }
  return seq;
}

// ---------------------------------------------------------------- koordinat

// twist: co[0..6] basis-3 (2187). flip: eo[0..10] basis-2 (2048).
function twistGet(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c: Cubie, t: number): void {
  resetCube(c);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    sum += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
}
function flipGet(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c: Cubie, t: number): void {
  resetCube(c);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = t % 2;
    sum += c.eo[i];
    t = (t / 2) | 0;
  }
  c.eo[11] = (2 - (sum % 2)) % 2;
}

// FRtoBR: posisi edge slice (8..11) di antara 12 slot (495 kombinasi) x
// urutan mereka (24) = 11880. Slice murni = kombinasi (indeks / 24).
function frtobrGet(c: Cubie): number {
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < 12; j++) {
    if (c.ep[j] >= 8) {
      pos.push(j);
      seq.push(c.ep[j]);
    }
  }
  return combIndex(pos) * 24 + permIndex(seq, [8, 9, 10, 11]);
}
function frtobrSet(c: Cubie, idx: number): void {
  resetCube(c);
  const comb = (idx / 24) | 0;
  const ord = idx % 24;
  const pos = combDecode(comb, 4, 12);
  const seq = permDecode(ord, [8, 9, 10, 11]);
  const placed = new Set<number>(pos);
  let r = 0;
  for (let j = 0; j < 12; j++) {
    if (placed.has(j)) continue;
    c.ep[j] = r++;
  }
  for (let t = 0; t < 4; t++) c.ep[pos[t]] = seq[t];
}

// URFtoDLF: corner 0..5 di antara 8 slot (28 kombinasi) x urutan (720) = 20160.
function urftodlfGet(c: Cubie): number {
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < 8; j++) {
    if (c.cp[j] <= 5) {
      pos.push(j);
      seq.push(c.cp[j]);
    }
  }
  return combIndex(pos) * 720 + permIndex(seq, [0, 1, 2, 3, 4, 5]);
}
function urftodlfSet(c: Cubie, idx: number): void {
  resetCube(c);
  const comb = (idx / 720) | 0;
  const ord = idx % 720;
  const pos = combDecode(comb, 6, 8);
  const seq = permDecode(ord, [0, 1, 2, 3, 4, 5]);
  const placed = new Set<number>(pos);
  let r = 6;
  for (let j = 0; j < 8; j++) {
    if (placed.has(j)) continue;
    c.cp[j] = r++;
  }
  for (let t = 0; t < 6; t++) c.cp[pos[t]] = seq[t];
}

// URtoDF: edge 0..5 di antara 12 slot (kombinasi < 28 di dalam fase 2, karena
// edge ini terkungkung di slot 0..7) x urutan (720) = 20160. Hanya valid
// untuk state fase 2; get() di luar itu bisa keluar rentang.
function urtodfGet(c: Cubie): number {
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < 12; j++) {
    if (c.ep[j] <= 5) {
      pos.push(j);
      seq.push(c.ep[j]);
    }
  }
  return combIndex(pos) * 720 + permIndex(seq, [0, 1, 2, 3, 4, 5]);
}
function urtodfSet(c: Cubie, idx: number): void {
  resetCube(c);
  const comb = (idx / 720) | 0;
  const ord = idx % 720;
  const pos = combDecode(comb, 6, 12);
  const seq = permDecode(ord, [0, 1, 2, 3, 4, 5]);
  const placed = new Set<number>(pos);
  let r = 6;
  for (let j = 0; j < 12; j++) {
    if (placed.has(j)) continue;
    if (j < 8) c.ep[j] = r++;
    else c.ep[j] = j;
  }
  for (let t = 0; t < 6; t++) c.ep[pos[t]] = seq[t];
}

// URtoUL: edge 0..2 di antara 12 slot (220 kombinasi) x urutan (6) = 1320.
// UBtoDF: edge 3..5, sama. Keduanya valid untuk semua state.
function urtoulGet(c: Cubie): number {
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < 12; j++) {
    if (c.ep[j] <= 2) {
      pos.push(j);
      seq.push(c.ep[j]);
    }
  }
  return combIndex(pos) * 6 + permIndex(seq, [0, 1, 2]);
}
function urtoulSet(c: Cubie, idx: number): void {
  resetCube(c);
  const comb = (idx / 6) | 0;
  const ord = idx % 6;
  const pos = combDecode(comb, 3, 12);
  const seq = permDecode(ord, [0, 1, 2]);
  const placed = new Set<number>(pos);
  let r = 3;
  for (let j = 0; j < 12; j++) {
    if (placed.has(j)) continue;
    c.ep[j] = r++;
  }
  for (let t = 0; t < 3; t++) c.ep[pos[t]] = seq[t];
}
function ubtodfGet(c: Cubie): number {
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < 12; j++) {
    if (c.ep[j] >= 3 && c.ep[j] <= 5) {
      pos.push(j);
      seq.push(c.ep[j]);
    }
  }
  return combIndex(pos) * 6 + permIndex(seq, [3, 4, 5]);
}
function ubtodfSet(c: Cubie, idx: number): void {
  resetCube(c);
  const comb = (idx / 6) | 0;
  const ord = idx % 6;
  const pos = combDecode(comb, 3, 12);
  const seq = permDecode(ord, [3, 4, 5]);
  const placed = new Set<number>(pos);
  let r = 0;
  for (let j = 0; j < 12; j++) {
    if (placed.has(j)) continue;
    if (r === 3) r = 6;
    c.ep[j] = r++;
  }
  for (let t = 0; t < 3; t++) c.ep[pos[t]] = seq[t];
}

function cornerParity(c: Cubie): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) {
      if (c.cp[j] > c.cp[i]) s++;
    }
  }
  return s % 2;
}

// ---------------------------------------------------------------- tabel move

interface CoordOps {
  size: number;
  get: (c: Cubie) => number;
  set: (c: Cubie, i: number) => void;
}

function buildMoveTable(ops: CoordOps): Int32Array {
  const tab = new Int32Array(ops.size * 18);
  const c = solvedCube();
  for (let i = 0; i < ops.size; i++) {
    ops.set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarterTurn(c, f);
        const g = ops.get(c);
        tab[i * 18 + f * 3 + p] = g >= 0 && g < ops.size ? g : 0;
      }
      quarterTurn(c, f); // putaran ke-4: kembali ke state set()
    }
  }
  return tab;
}

// ---------------------------------------------------------------- tabel pruning (BFS)

function buildPruning(size: number, moves: number[], next: (i: number, m: number) => number, start = 0): Uint8Array {
  const tab = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  tab[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const i = queue[head++];
    const d = tab[i];
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (j >= 0 && j < size && tab[j] === 255) {
        tab[j] = d + 1;
        queue[tail++] = j;
      }
    }
  }
  return tab;
}

// ---------------------------------------------------------------- konstanta pencarian

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_SLICE2 = 24;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;

// Indeks kombinasi saat keempat edge slice (FR, FL, BL, BR) sudah di slotnya
// (slot 8..11): ini "slice di tempat". Bukan 0 — kombinasi dihitung dari slot
// menaik, jadi set {8,9,10,11} berindeks 494. Tabel pruning fase 1 mengukur
// jarak KE state ini, jadi BFS-nya harus mulai dari sini.
const SLICE_HOME = 494;

// Move fase 2: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Paritas corner berbalik pada tiap putaran seperempat face mana pun (suatu
// putaran seperempat mengsiklus 4 corner — permutasi ganjil); setengah
// putaran (dua pertukaran) tidak mengubah paritas.
const PARITY_FLIP = new Uint8Array(18);
for (let m = 0; m < 18; m++) {
  PARITY_FLIP[m] = m % 3 !== 1 ? 1 : 0;
}

// Move yang boleh mengikuti move dengan face `last` (6 = belum ada move):
// face yang sama tidak boleh; face berlawanan hanya dalam urutan U-D, R-L,
// F-B (face berlawanan yang "lebih dulu" tidak boleh mengikuti) — ini
// membuang duplikat karena face berlawanan komutatif.
function allowedNext(last: number, moves2Only: boolean): number[] {
  const out: number[] = [];
  const pool = moves2Only ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  for (const m of pool) {
    const f = (m / 3) | 0;
    if (f === last) continue;
    if (last >= 3 && f === last - 3) continue;
    out.push(m);
  }
  return out;
}
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  NEXT1.push(allowedNext(last === 6 ? -1 : last, false));
  NEXT2.push(allowedNext(last === 6 ? -1 : last, true));
}

// Anggaran kerja total untuk 10 kubus, dalam node pencarian. Bukan jam:
// jumlah node yang sama selalu memberi hasil yang sama.
const TOTAL_NODES = 180000000;
// Fase 1 paling banyak dicoba sampai kedalaman minimal + ini.
const EXTRA_D1 = 4;

// ---------------------------------------------------------------- tabel (dibangun sekali)

const T = {
  twist: null as unknown as Int32Array,
  flip: null as unknown as Int32Array,
  frtobr: null as unknown as Int32Array,
  urftodlf: null as unknown as Int32Array,
  urtodf: null as unknown as Int32Array,
  urtoul: null as unknown as Int32Array,
  ubtodf: null as unknown as Int32Array,
  merge: null as unknown as Int32Array,
  sliceTwist: null as unknown as Uint8Array,
  sliceFlip: null as unknown as Uint8Array,
  sliceCorner: null as unknown as Uint8Array,
  sliceEdge: null as unknown as Uint8Array,
};

function initTables(): void {
  T.twist = buildMoveTable({ size: N_TWIST, get: twistGet, set: twistSet });
  T.flip = buildMoveTable({ size: N_FLIP, get: flipGet, set: flipSet });
  T.frtobr = buildMoveTable({ size: N_FRTOBR, get: frtobrGet, set: frtobrSet });
  T.urftodlf = buildMoveTable({ size: N_URFTODLF, get: urftodlfGet, set: urftodlfSet });
  T.urtodf = buildMoveTable({ size: N_URTODF, get: urtodfGet, set: urtodfSet });
  T.urtoul = buildMoveTable({ size: N_URTOUL, get: urtoulGet, set: urtoulSet });
  T.ubtodf = buildMoveTable({ size: N_UBTODF, get: ubtodfGet, set: ubtodfSet });

  // Gabung URtoUL + UBtoDF -> URtoDF (hanya valid di fase 2: edge 0..5 di slot 0..7).
  T.merge = new Int32Array(336 * 336);
  const a = solvedCube();
  const b = solvedCube();
  const combo = solvedCube();
  for (let x = 0; x < 336; x++) {
    urtoulSet(a, x);
    for (let y = 0; y < 336; y++) {
      ubtodfSet(b, y);
      for (let j = 0; j < 12; j++) combo.ep[j] = -1;
      let ok = true;
      for (let j = 0; j < 12; j++) {
        if (a.ep[j] <= 2) {
          if (b.ep[j] >= 3 && b.ep[j] <= 5) {
            ok = false;
            break;
          }
          combo.ep[j] = a.ep[j];
        } else if (b.ep[j] >= 3 && b.ep[j] <= 5) {
          combo.ep[j] = b.ep[j];
        }
      }
      if (!ok) {
        T.merge[x * 336 + y] = -1;
        continue;
      }
      // Slot 0..7 yang tersisa diisi edge 6,7; slot slice diisi 8..11.
      let r = 6;
      for (let j = 0; j < 12; j++) {
        if (combo.ep[j] !== -1) continue;
        if (j < 8) combo.ep[j] = r++;
        else combo.ep[j] = j;
      }
      T.merge[x * 336 + y] = urtodfGet(combo);
    }
  }

  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  // Akar BFS = state terpecahkan (twist/flip 0, slice di tempat): indeks
  // twist/flip 0 dikali N_SLICE + SLICE_HOME.
  T.sliceTwist = buildPruning(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  }, SLICE_HOME);
  T.sliceFlip = buildPruning(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  }, SLICE_HOME);
  T.sliceCorner = buildPruning(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    const ns = T.frtobr[(SLICE_HOME * 24 + slice) * 18 + m] - SLICE_HOME * 24;
    return (T.urftodlf[c * 18 + m] * N_SLICE2 + ns) * 2 + (parity ^ PARITY_FLIP[m]);
  });
  T.sliceEdge = buildPruning(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    const ns = T.frtobr[(SLICE_HOME * 24 + slice) * 18 + m] - SLICE_HOME * 24;
    return (T.urtodf[c * 18 + m] * N_SLICE2 + ns) * 2 + (parity ^ PARITY_FLIP[m]);
  });
}

// ---------------------------------------------------------------- pencarian

interface Solver {
  nodes: number;
  limit: number;
  stopped: boolean;
  best: number[] | null;
  bestLen: number;
  path: Int8Array;
}

function h1(flip: number, twist: number, slice: number): number {
  const a = T.sliceFlip[N_SLICE * flip + slice];
  const b = T.sliceTwist[N_SLICE * twist + slice];
  return a > b ? a : b;
}

function h2(urtodf: number, urftodlf: number, frtobr: number, parity: number): number {
  const s = frtobr - SLICE_HOME * 24;
  const a = T.sliceEdge[(N_SLICE2 * urtodf + s) * 2 + parity];
  const b = T.sliceCorner[(N_SLICE2 * urftodlf + s) * 2 + parity];
  return a > b ? a : b;
}

function solveCube(cube: Cubie, nodeLimit: number): { moves: number[]; nodes: number } {
  const S: Solver = {
    nodes: 0,
    limit: nodeLimit,
    stopped: false,
    best: null,
    bestLen: 23,
    path: new Int8Array(64),
  };

  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = frtobrGet(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = urftodlfGet(cube);
  const urtoul0 = urtoulGet(cube);
  const ubtodf0 = ubtodfGet(cube);

  const startD1 = h1(flip0, twist0, slice0);

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++S.nodes > S.limit) {
      S.stopped = true;
      return false;
    }
    if (togo === 0) return h2(urtodf, urftodlf, frtobr, parity) === 0;
    if (h2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      S.path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.urtodf[urtodf * 18 + m],
          T.urftodlf[urftodlf * 18 + m],
          T.frtobr[frtobr * 18 + m],
          parity ^ PARITY_FLIP[m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (S.stopped) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = S.path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = parity ^ PARITY_FLIP[m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (S.path[d1 - 1] / 3) | 0;
    const d2min = h2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < S.bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        S.best = Array.from(S.path.subarray(0, d1 + d2));
        S.bestLen = d1 + d2;
        return;
      }
      if (S.stopped) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++S.nodes > S.limit) {
      S.stopped = true;
      return;
    }
    if (togo === 0) {
      // Solusi fase 1 yang berakhir dengan move fase 2 dilewati: urutan yang
      // sama ditemukan dengan fase 1 satu move lebih pendek (move terakhir
      // itu menjaga subgrup H, jadi state sebelumnya pun sudah di H).
      if (h1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[S.path[depth - 1]])) {
        startPhase2(depth);
      }
      return;
    }
    if (h1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      S.path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T.flip[flip * 18 + m],
        T.twist[twist * 18 + m],
        (T.frtobr[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0,
      );
      if (S.stopped) return;
    }
  }

  let d1min = -1;
  for (let d1 = startD1; d1 < S.bestLen && !S.stopped; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
    if (S.best !== null && d1min < 0) d1min = d1;
    if (d1min >= 0 && d1 >= d1min + EXTRA_D1) break;
  }
  return { moves: S.best ?? [], nodes: S.nodes };
}

// ---------------------------------------------------------------- driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();

const ids = readdirSync(I).sort();
let remaining = TOTAL_NODES;
for (let k = 0; k < ids.length; k++) {
  const id = ids[k];
  const left = ids.length - k;
  const share = (remaining / left) | 0;
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  // Dua arah: selesaikan kubus asli dan kubus inversnya (pencarian two-phase
  // tidak simetris terhadap inversi, jadi salah satunya bisa lebih pendek),
  // lalu pakai yang terpendek. Anggaran per kubus dibagi dua arah.
  const half = (share / 2) | 0;
  const r1 = solveCube(cube, half);
  remaining -= r1.nodes;
  const r2 = solveCube(invertCube(cube), share - r1.nodes);
  remaining -= r2.nodes;
  let moves = r1.moves;
  if (r2.moves.length > 0 && (moves.length === 0 || r2.moves.length < moves.length)) {
    moves = invertMoves(r2.moves);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(
    join(O, id, 'solution.txt'),
    moves.map((m) => FACES[(m / 3) | 0] + SUFFIX[m % 3]).join(' ') + '\n',
  );
}
