import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Look } from './data.ts'
import { LITE, PIXEL } from './device.ts'

/**
 * Geometría a medida para las figuras, al estilo de los juegos de PS1: pocas caras planas y angulosas, pero con
 * cráneo, mandíbula, nariz, órbitas, orejas, hombros, codos y rodillas de verdad. Nada de esferas ni cilindros.
 * La figura mira a +x, el lado es z y arriba es y; el suelo está en y = 0 y la cabeza llega a ~1,65.
 */

export type V3 = readonly [number, number, number]
export interface Piece {
  readonly geo: THREE.BufferGeometry
  readonly color: number
}

const SIDES = LITE ? 6 : PIXEL ? 16 : 12
const HEAD_N = 12

// ---------- Utilidades de malla ----------

/** Sopa de triángulos sin índices: cada cara lleva su propia normal, así el sombreado queda facetado. */
class Soup {
  readonly pos: number[] = []
  tri(a: V3, b: V3, c: V3): void {
    this.pos.push(...a, ...b, ...c)
  }
  quad(a: V3, b: V3, c: V3, d: V3): void {
    this.tri(a, b, c)
    this.tri(a, c, d)
  }
  /** Triángulo con el frente hacia fuera de `inside`: gira el orden si apuntaba hacia dentro. */
  facing(a: V3, b: V3, c: V3, inside: V3): void {
    const n = cross(sub(b, a), sub(c, a))
    const out = sub(a, inside)
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) this.tri(a, c, b)
    else this.tri(a, b, c)
  }
  /** Con `smooth`, las caras comparten normales en los vértices: se ve redondeado en vez de facetado. */
  geometry(smooth = false): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    if (!smooth) {
      geo.computeVertexNormals()
      return geo
    }
    const joined = mergeVertices(geo)
    geo.dispose()
    joined.computeVertexNormals()
    const flat = joined.toNonIndexed()
    joined.dispose()
    return flat
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const mean = (points: readonly V3[]): V3 => {
  const sum = points.reduce<V3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0])
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length]
}

/** Sección de un volumen: elipse con `rx` de fondo y `rz` de ancho a la altura `y`. `zig` alterna el radio para dar pliegues. */
export interface Section {
  readonly y: number
  readonly rx: number
  readonly rz: number
  readonly cx?: number
  readonly cz?: number
  readonly zig?: number
  readonly rot?: number
  /** Factor del radio según el ángulo (0 = al frente, +x). */
  readonly shape?: (angle: number) => number
}

interface LoftOptions {
  readonly n?: number
  readonly top?: boolean
  readonly bottom?: boolean
  /** Omite el tramo `k` (entre la columna k y la siguiente) de la banda `band` (entre la sección `band` y la siguiente). */
  readonly skip?: (k: number, band: number) => boolean
}

function ring(s: Section, n: number): V3[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (s.rot ?? 0) + (k / n) * Math.PI * 2
    const f = (1 + (s.zig ?? 0) * (k % 2 === 0 ? 1 : -1)) * (s.shape?.(a) ?? 1)
    return [(s.cx ?? 0) + s.rx * f * Math.cos(a), s.y, (s.cz ?? 0) + s.rz * f * Math.sin(a)] as V3
  })
}

/** Une anillos consecutivos en caras planas. Acepta secciones de abajo arriba o de arriba abajo. */
export function loft(input: readonly Section[], { n = SIDES, top = true, bottom = true, skip }: LoftOptions = {}): THREE.BufferGeometry {
  const first = input[0]
  const last = input[input.length - 1]
  if (!first || !last) throw new Error('Un volumen necesita secciones')
  const descending = last.y < first.y
  const sections = descending ? [...input].reverse() : input
  const [capTop, capBottom] = descending ? [bottom, top] : [top, bottom]
  const rings = sections.map((s) => ring(s, n))
  const soup = new Soup()
  for (let i = 0; i < rings.length - 1; i++) {
    const lower = rings[i]
    const upper = rings[i + 1]
    if (!lower || !upper) continue
    for (let k = 0; k < n; k++) {
      if (skip?.(k, i)) continue
      const k2 = (k + 1) % n
      const [p00, p10, p11, p01] = [lower[k], lower[k2], upper[k2], upper[k]] as [V3, V3, V3, V3]
      soup.tri(p00, p11, p10)
      soup.tri(p00, p01, p11)
    }
  }
  const cap = (points: readonly V3[], up: boolean): void => {
    const c = mean(points)
    for (let k = 0; k < points.length; k++) {
      const a = points[k] as V3
      const b = points[(k + 1) % points.length] as V3
      if (up) soup.tri(c, b, a)
      else soup.tri(c, a, b)
    }
  }
  const bottomRing = rings[0]
  const topRing = rings[rings.length - 1]
  if (capBottom && bottomRing) cap(bottomRing, false)
  if (capTop && topRing) cap(topRing, true)
  return soup.geometry(!PIXEL) // en pixel art se queda facetado: el tramado marca mejor los planos
}

/** Sólido entre dos contornos de igual número de puntos (como una caja con tapa menor); las caras se orientan solas. */
function prism(a: readonly V3[], b: readonly V3[]): THREE.BufferGeometry {
  const soup = new Soup()
  const centre = mean([...a, ...b])
  const n = a.length
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n
    const [a0, a1, b0, b1] = [a[k], a[k2], b[k], b[k2]] as [V3, V3, V3, V3]
    soup.facing(a0, a1, b1, centre)
    soup.facing(a0, b1, b0, centre)
  }
  const capCentre = (loop: readonly V3[]): void => {
    const c = mean(loop)
    for (let k = 0; k < loop.length; k++) soup.facing(c, loop[k] as V3, loop[(k + 1) % loop.length] as V3, centre)
  }
  capCentre(a)
  capCentre(b)
  return soup.geometry()
}

/** Caja a medida (con la tapa superior más chica si `taper` < 1), girada sobre su centro. */
function block(size: V3, at: V3, taper = 1, turn: V3 = [0, 0, 0]): THREE.BufferGeometry {
  const [sx, sy, sz] = size
  const loop = (y: number, k: number): V3[] => [
    [-sx * k, y, -sz * k],
    [sx * k, y, -sz * k],
    [sx * k, y, sz * k],
    [-sx * k, y, sz * k],
  ]
  const geo = prism(loop(-sy / 2, 0.5), loop(sy / 2, 0.5 * taper))
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), new THREE.Vector3(1, 1, 1)))
  return geo
}

/** Losa hexagonal de frente hacia +x (ojos, boca): `half` = medio ancho en z y medio alto en y. */
function disc(at: V3, half: readonly [number, number], depth: number, yaw = 0, sides = 6): THREE.BufferGeometry {
  const hex = (x: number): V3[] =>
    Array.from({ length: sides }, (_, k) => {
      const a = (k / sides) * Math.PI * 2 + Math.PI / 6
      return [x, Math.sin(a) * half[1], Math.cos(a) * half[0]] as V3
    })
  const geo = prism(hex(0), hex(depth))
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1)))
  return geo
}

/** Octaedro (un diamante de seis puntas): botones, aretes, rizos. */
function gem(at: V3, size: V3): THREE.BufferGeometry {
  const [x, y, z] = at
  const [sx, sy, sz] = size
  const top: V3 = [x, y + sy, z]
  const bottom: V3 = [x, y - sy, z]
  const mid: V3[] = [
    [x + sx, y, z],
    [x, y, z + sz],
    [x - sx, y, z],
    [x, y, z - sz],
  ]
  const soup = new Soup()
  for (let k = 0; k < 4; k++) {
    soup.facing(top, mid[k] as V3, mid[(k + 1) % 4] as V3, at)
    soup.facing(bottom, mid[k] as V3, mid[(k + 1) % 4] as V3, at)
  }
  return soup.geometry()
}

/** Tubo de cuatro caras que sigue un camino (diademas, correas). */
function sweep(path: readonly V3[], radius: number): THREE.BufferGeometry {
  const soup = new Soup()
  const rings = path.map((p, i) => {
    const tangent = norm(sub(path[Math.min(i + 1, path.length - 1)] as V3, path[Math.max(i - 1, 0)] as V3))
    const side = norm(Math.abs(tangent[0]) > 0.9 ? cross(tangent, [0, 1, 0]) : cross(tangent, [1, 0, 0]))
    const up = cross(tangent, side)
    return Array.from({ length: 4 }, (_, k) => {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4
      return [p[0] + radius * (Math.cos(a) * side[0] + Math.sin(a) * up[0]), p[1] + radius * (Math.cos(a) * side[1] + Math.sin(a) * up[1]), p[2] + radius * (Math.cos(a) * side[2] + Math.sin(a) * up[2])] as V3
    })
  })
  for (let i = 0; i < rings.length - 1; i++) {
    const [a, b] = [rings[i], rings[i + 1]] as [V3[], V3[]]
    const centre = mean([...a, ...b])
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4
      soup.facing(a[k] as V3, a[k2] as V3, b[k2] as V3, centre)
      soup.facing(a[k] as V3, b[k2] as V3, b[k] as V3, centre)
    }
  }
  return soup.geometry()
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Fondo (x) de un volumen a la altura `y`, por interpolación entre sus secciones. */
function frontAt(sections: readonly Section[], y: number): number {
  for (let i = 0; i < sections.length - 1; i++) {
    const [a, b] = [sections[i], sections[i + 1]] as [Section, Section]
    const [lo, hi] = a.y <= b.y ? [a, b] : [b, a]
    if (y >= lo.y && y <= hi.y) {
      const t = (y - lo.y) / (hi.y - lo.y || 1)
      return lerp((lo.cx ?? 0) + lo.rx, (hi.cx ?? 0) + hi.rx, t)
    }
  }
  const edge = sections[sections.length - 1] as Section
  return (edge.cx ?? 0) + edge.rx
}

// ---------- Cabeza ----------

/** Filas del cráneo de la barbilla a la coronilla: altura y radios de fondo (x) y ancho (z). */
const HEAD_ROWS = [
  { y: 1.3, rx: 0.045, rz: 0.04, cx: 0.03 }, // 0 base de la barbilla
  { y: 1.332, rx: 0.095, rz: 0.085, cx: 0.03 }, // 1 barbilla
  { y: 1.375, rx: 0.135, rz: 0.115, cx: 0.01 }, // 2 mandíbula
  { y: 1.41, rx: 0.148, rz: 0.13, cx: 0 }, // 3 boca
  { y: 1.445, rx: 0.155, rz: 0.138, cx: 0 }, // 4 base de la nariz y pómulos
  { y: 1.48, rx: 0.158, rz: 0.142, cx: 0 }, // 5 ojos y orejas
  { y: 1.52, rx: 0.16, rz: 0.142, cx: 0 }, // 6 cejas
  { y: 1.565, rx: 0.152, rz: 0.134, cx: -0.005 }, // 7 frente
  { y: 1.61, rx: 0.13, rz: 0.115, cx: -0.012 }, // 8 frente alta
  { y: 1.64, rx: 0.085, rz: 0.075, cx: -0.018 }, // 9 coronilla
] as const
const CROWN_Y = 1.652
/** Altura de los ojos, para colocar lo que va sobre la cara. */
export const EYE_Y = 1.48

/** Punto de la cabeza en la fila `i`, columna `k`, engordado `grow` hacia fuera. */
function headPoint(i: number, k: number, grow = 0): V3 {
  const r = HEAD_ROWS[i] as (typeof HEAD_ROWS)[number]
  const a = (k / HEAD_N) * Math.PI * 2
  // El cráneo sobresale por detrás.
  const back = i >= 4 && Math.cos(a) < 0 ? 1.1 : 1
  return [r.cx + (r.rx * back + grow) * Math.cos(a), r.y, (r.rz + grow) * Math.sin(a)]
}

/** Rasgos suaves de la piel: cuánto se desplazan (dx adelante, dy arriba, dz hacia fuera) los puntos de cada fila y columna (0 = frente, 6 = nuca). La nariz y los labios son piezas aparte. */
const FACE: Readonly<Record<string, V3>> = {
  '0:0': [0.016, 0, 0], // punta de la barbilla
  '1:0': [0.022, 0, 0],
  '2:0': [0.006, 0, 0],
  '4:2': [0, 0, 0.01], // pómulo
  '5:1': [-0.01, 0, 0], // órbita del ojo
  '5:2': [-0.004, 0, 0],
  '6:0': [0.006, 0, 0], // entrecejo
  '6:1': [0.012, 0, 0], // arco de la ceja
  '3:3': [0, 0, -0.006], // mejilla bajo el pómulo
  '2:3': [0, 0, -0.008], // ángulo de la mandíbula
}

/** Rostro masculino: mandíbula más cuadrada, barbilla más fuerte, cejas y pómulos más marcados. */
const FACE_MALE: Readonly<Record<string, V3>> = {
  ...FACE,
  '0:0': [0.024, 0, 0],
  '1:0': [0.03, 0, 0],
  '1:1': [0.012, 0, 0.012], // barbilla cuadrada
  '2:2': [0, 0, 0.01], // ángulo de la mandíbula
  '4:2': [0.004, 0, 0.016],
  '5:1': [-0.016, 0, 0], // ojos algo más hundidos
  '6:0': [0.012, 0, 0],
  '6:1': [0.02, 0, 0], // arco de las cejas
}

/** Punto de la piel: la cabeza con los rasgos ya moldeados. */
function skinPoint(i: number, k: number, male = false): V3 {
  const base = headPoint(i, k)
  const c = Math.min(k, HEAD_N - k)
  const off = (male ? FACE_MALE : FACE)[`${i}:${c}`]
  if (!off) return base
  const side = k === 0 || k === HEAD_N / 2 ? 0 : k < HEAD_N / 2 ? 1 : -1
  return [base[0] + off[0], base[1] + off[1], base[2] + side * off[2]]
}

/** Interpolación Catmull-Rom entre `b` y `c` (pasa por los cuatro puntos de control). */
const spline = (a: V3, b: V3, c: V3, d: V3, t: number): V3 => {
  const t2 = t * t
  const t3 = t2 * t
  const at = (n: 0 | 1 | 2): number => 0.5 * (2 * b[n] + (-a[n] + c[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t2 + (-a[n] + 3 * b[n] - 3 * c[n] + d[n]) * t3)
  return [at(0), at(1), at(2)]
}

/** Piel de la cabeza: la rejilla de rasgos se subdivide con splines (pasa por cada punto) y se sombrea suave, como una cabeza redondeada. */
function smoothSkin(rows: readonly (readonly V3[])[]): THREE.BufferGeometry {
  const n = HEAD_N
  const colsOut = n * 2
  // Se duplican las columnas con una curva cerrada.
  const wide = rows.map((row) => {
    const out: V3[] = []
    for (let k = 0; k < n; k++) {
      const p = (m: number): V3 => row[(m + n) % n] as V3
      out.push(p(k), spline(p(k - 1), p(k), p(k + 1), p(k + 2), 0.5))
    }
    return out
  })
  // Y las filas con una curva abierta.
  const grid: V3[][] = []
  for (let i = 0; i < wide.length; i++) {
    grid.push(wide[i] as V3[])
    if (i === wide.length - 1) break
    const at = (m: number): readonly V3[] => wide[Math.min(wide.length - 1, Math.max(0, m))] as V3[]
    grid.push(Array.from({ length: colsOut }, (_, k) => spline(at(i - 1)[k] as V3, at(i)[k] as V3, at(i + 1)[k] as V3, at(i + 2)[k] as V3, 0.5)))
  }
  const pos: number[] = []
  for (const row of grid) for (const p of row) pos.push(...p)
  const crown = pos.length / 3
  pos.push(-0.02, CROWN_Y, 0)
  pos.push(0.03, 1.296, 0)
  const index: number[] = []
  for (let i = 0; i < grid.length - 1; i++) {
    for (let k = 0; k < colsOut; k++) {
      const k2 = (k + 1) % colsOut
      const [a, b, c, d] = [i * colsOut + k, i * colsOut + k2, (i + 1) * colsOut + k, (i + 1) * colsOut + k2]
      index.push(a, d, b, a, c, d)
    }
  }
  const top = (grid.length - 1) * colsOut
  for (let k = 0; k < colsOut; k++) index.push(crown, top + ((k + 1) % colsOut), top + k, crown + 1, k, (k + 1) % colsOut)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo.toNonIndexed()
}

/** Cabeza con cráneo, mandíbula, barbilla, pómulos, nariz, órbitas y orejas. La piel es suave; las orejas, facetadas. */
function head(male: boolean): THREE.BufferGeometry {
  const soup = new Soup()
  const rows = HEAD_ROWS.map((_, i) => Array.from({ length: HEAD_N }, (_, k) => skinPoint(i, k, male)))
  // Orejas: prismas que nacen dentro del cráneo y salen de lado, más chicos por fuera.
  for (const side of [1, -1]) {
    const outline: readonly (readonly [number, number])[] = [
      [0.035, 0.03],
      [0.002, 0.052],
      [-0.03, 0.025],
      [-0.032, -0.028],
      [-0.005, -0.056],
      [0.03, -0.034],
    ]
    const z0 = side * 0.128
    const inner = outline.map(([x, y]): V3 => [x - 0.012, EYE_Y - 0.008 + y, z0])
    const outer = outline.map(([x, y]): V3 => [x - 0.012 - x * 0.3, EYE_Y - 0.008 + y * 0.8, side * 0.176])
    const ear = prism(inner, outer)
    soup.pos.push(...(ear.getAttribute('position') as THREE.BufferAttribute).array)
  }
  const ears = soup.geometry()
  const skin = smoothSkin(rows)
  const merged = mergeGeometries([skin, ears])
  skin.dispose()
  ears.dispose()
  return merged
}

/** Punto delante de la superficie, en la dirección del frente de esa columna, para pegar ojos y cejas. */
function onFace(i: number, k: number, lift: number, male: boolean): { readonly at: V3; readonly yaw: number } {
  const p = skinPoint(i, k, male)
  const a = (k / HEAD_N) * Math.PI * 2
  return { at: [p[0] + Math.cos(a) * lift, p[1], p[2] + Math.sin(a) * lift], yaw: -a * 0.55 }
}

/** Sin falda ni melena o moño: se modela con el rostro masculino. */
const isMale = (look: Look): boolean => !look.skirt && look.hairStyle !== 'long' && look.hairStyle !== 'bun'

// ---------- Cuerpo ----------

const HIP_Y = 0.8
const SHOULDER_Y = 1.19

interface Dims {
  readonly wide: number
}

/** Torso de la cadera a los hombros: cintura marcada, pecho, línea de hombros y caída del trapecio hacia el cuello. */
const torsoSections = (wide: number, grow = 0): Section[] => [
  { y: 0.8, rx: 0.13 * wide + grow, rz: 0.19 * wide + grow }, // cadera
  { y: 0.87, rx: 0.124 * wide + grow, rz: 0.178 * wide + grow },
  { y: 0.95, rx: 0.108 * wide + grow, rz: 0.158 * wide + grow }, // cintura
  { y: 1.03, rx: 0.118 * wide + grow, rz: 0.178 * wide + grow },
  { y: 1.11, rx: 0.136 * wide + grow, rz: 0.2 * wide + grow, cx: 0.01 }, // pecho
  { y: 1.17, rx: 0.12 * wide + grow, rz: 0.21 * wide + grow }, // línea de hombros
  { y: 1.215, rx: 0.088 + grow, rz: 0.15 + grow }, // trapecio
  { y: 1.25, rx: 0.062 + grow, rz: 0.085 + grow },
]

const NECK: readonly Section[] = [
  { y: 1.2, rx: 0.068, rz: 0.068 },
  { y: 1.27, rx: 0.056, rz: 0.056, cx: 0.005 },
  { y: 1.315, rx: 0.054, rz: 0.054, cx: 0.014 },
]

function bodyPieces(look: Look, { wide }: Dims): Piece[] {
  const pieces: Piece[] = []
  const formal = look.tie !== undefined
  const add = (geo: THREE.BufferGeometry, color: number): void => {
    pieces.push({ geo, color })
  }
  const SHIRT = 0xf4f4f4

  add(head(isMale(look)), look.skin)
  add(loft(NECK, { n: SIDES }), look.skin)

  // Prenda de arriba: chaqueta (formal) o camisa, con dobladillo en pliegues y cuello propio.
  const shirt = torsoSections(wide, 0.012)
  const first = shirt[0] as Section
  add(loft([{ ...first, y: 0.72, zig: 0.035 }, ...shirt], { n: SIDES * 2 }), look.top)
  add(loft([{ y: 1.2, rx: 0.088, rz: 0.108, zig: 0.06 }, { y: 1.265, rx: 0.07, rz: 0.088, cx: 0.005 }], { n: SIDES, top: false, bottom: false }), formal ? SHIRT : look.top) // cuello

  const front = (y: number): number => frontAt(shirt, y) + 0.004
  if (formal && look.tie !== undefined) {
    // Camisa blanca en V y corbata con nudo, sobre el pecho.
    add(block([0.012, 0.36, 0.13], [front(1.02), 1.02, 0], 0.6), SHIRT)
    add(block([0.016, 0.07, 0.06], [front(1.2) + 0.012, 1.2, 0], 0.75), look.tie)
    add(block([0.014, 0.3, 0.052], [front(1.0) + 0.016, 1.0, 0], 0.45, [Math.PI, 0, 0]), look.tie)
    for (const side of [1, -1]) {
      // Solapas de la chaqueta: cuñas que se abren en V.
      const base = front(1.0) + 0.01
      add(prism([[base, 1.2, side * 0.075], [base, 0.98, side * 0.06], [base + 0.008, 0.98, side * 0.095]], [[base + 0.02, 1.2, side * 0.11], [base + 0.02, 0.97, side * 0.1], [base + 0.026, 0.96, side * 0.13]]), look.top)
    }
  } else {
    for (const y of [1.1, 1.0, 0.9]) add(gem([front(y) + 0.008, y, 0], [0.008, 0.012, 0.012]), SHIRT) // botones
  }

  if (look.skirt) {
    // Falda plisada: pliegues alternos que se abren hacia abajo.
    add(loft([{ y: 0.9, rx: 0.13, rz: 0.19, zig: 0.02 }, { y: 0.72, rx: 0.2, rz: 0.26, zig: 0.08 }, { y: 0.5, rx: 0.25, rz: 0.31, zig: 0.12 }], { n: 12, top: false }), look.bottom)
  } else {
    // Pantalón con la cadera ancha.
    add(loft([{ y: 0.66, rx: 0.125 * wide, rz: 0.185 * wide }, { y: 0.74, rx: 0.136 * wide, rz: 0.2 * wide }, { y: 0.84, rx: 0.132 * wide, rz: 0.19 * wide }], { n: SIDES * 2, top: false }), look.bottom)
  }

  // Accesorios del cuerpo.
  const gear = look.gear ?? []
  for (const item of gear) {
    if (item === 'lanyard') {
      for (const side of [1, -1]) add(sweep([[front(1.23) + 0.008, 1.23, side * 0.07], [front(1.1) + 0.012, 1.1, side * 0.045], [front(0.98) + 0.014, 0.98, 0]], 0.007), 0xd62828)
      add(block([0.012, 0.1, 0.07], [front(0.95) + 0.016, 0.93, 0], 0.9), 0xffffff)
    } else if (item === 'scarf') {
      add(loft([{ y: 1.2, rx: 0.1, rz: 0.12, zig: 0.08 }, { y: 1.3, rx: 0.085, rz: 0.1, zig: 0.08 }], { n: SIDES * 2, top: false, bottom: false }), 0xe11d48)
      add(block([0.02, 0.3, 0.07], [front(1.0) + 0.016, 1.04, 0.07], 0.7), 0xe11d48)
    } else if (item === 'rifle') {
      // Fusil colgado a la espalda: culata, cañón largo en diagonal y mira.
      const at = -front(1.0) - 0.05
      add(block([0.045, 1.05, 0.05], [at, 1.0, 0.03], 0.5, [0, 0, 0.32]), 0x2a2d31)
      add(block([0.06, 0.28, 0.06], [at - 0.03, 0.52, 0.03], 0.6, [0, 0, 0.32]), 0x6b4f2d)
      add(block([0.04, 0.16, 0.04], [at + 0.01, 1.05, 0.03], 0.4, [0, 0, 0.32]), 0x111111)
    } else if (item === 'bowtie') {
      for (const side of [1, -1]) add(prism([[front(1.22) + 0.012, 1.215, 0.0], [front(1.22) + 0.012, 1.215, 0.0], [front(1.22) + 0.012, 1.215, 0.0]], [[front(1.22) + 0.016, 1.255, side * 0.06], [front(1.22) + 0.016, 1.175, side * 0.06], [front(1.22) + 0.026, 1.215, side * 0.045]]), 0xe11d48)
      add(gem([front(1.22) + 0.02, 1.215, 0], [0.012, 0.016, 0.014]), 0xe11d48)
    }
  }
  return pieces
}

/** Pieza articulada: lo de arriba cuelga de la cadera u hombro y lo de abajo gira en la rodilla o el codo. */
export interface Limb {
  readonly upper: readonly Piece[]
  readonly lower: readonly Piece[]
}
/** Altura de la rodilla bajo la cadera y del codo bajo el hombro: ahí están los pivotes. */
export const KNEE_Y = -0.4
export const ELBOW_Y = -0.29

/** Pierna con muslo, rodilla, pantorrilla, tobillo y zapato; la pantorrilla y el zapato giran en la rodilla. */
function legPieces(look: Look): Limb {
  const trousers = !look.skirt
  const cloth = trousers ? look.bottom : look.skin
  const k = trousers ? 1.08 : 1 // el pantalón es un poco más ancho que la pierna
  const thigh: Section[] = [
    { y: 0, rx: 0.098 * k, rz: 0.098 * k },
    { y: -0.12, rx: 0.094 * k, rz: 0.095 * k },
    { y: -0.25, rx: 0.08 * k, rz: 0.082 * k },
    { y: -0.35, rx: 0.07 * k, rz: 0.072 * k },
    { y: -0.4, rx: 0.072 * k, rz: 0.074 * k, cx: 0.006 }, // rótula
    { y: -0.43, rx: 0.05 * k, rz: 0.052 * k }, // remate redondeado que tapa el hueco al doblar
  ]
  const shin: Section[] = [
    { y: -0.37, rx: 0.05 * k, rz: 0.052 * k },
    { y: -0.4, rx: 0.07 * k, rz: 0.072 * k, cx: 0.004 },
    { y: -0.47, rx: 0.076 * k, rz: 0.072 * k, cx: -0.012 }, // pantorrilla
    { y: -0.56, rx: 0.068 * k, rz: 0.064 * k, cx: -0.008 },
    { y: -0.68, rx: trousers ? 0.062 : 0.045, rz: trousers ? 0.058 : 0.045, zig: trousers ? 0.06 : 0 }, // bajo del pantalón o tobillo
  ]
  const lower: Piece[] = [{ geo: loft(shin, { n: SIDES, top: true, bottom: false }), color: cloth }]
  if (trousers) lower.push({ geo: loft([{ y: -0.68, rx: 0.046, rz: 0.046 }, { y: -0.73, rx: 0.044, rz: 0.044 }], { n: SIDES, top: false }), color: look.skin })
  // Zapato: puntera adelante, talón detrás, suela plana.
  const shoe = loft(
    [
      { y: -0.8, cx: 0.05, rx: 0.13, rz: 0.054 },
      { y: -0.775, cx: 0.048, rx: 0.128, rz: 0.062 }, // suela y puntera
      { y: -0.735, cx: 0.036, rx: 0.1, rz: 0.058 }, // empeine
      { y: -0.69, cx: 0.0, rx: 0.058, rz: 0.05 }, // tobillo
    ],
    { n: 8 },
  )
  lower.push({ geo: shoe, color: 0x1a1a1a })
  return { upper: [{ geo: loft(thigh, { n: SIDES }), color: cloth }], lower }
}

/** Brazo con deltoides, bíceps, codo, antebrazo y mano; el antebrazo y la mano giran en el codo. */
function armPieces(look: Look, side: number): Limb {
  const formal = look.tie !== undefined
  const sleeve = look.top
  const upper: Section[] = [
    { y: 0.03, rx: 0.03, rz: 0.036 }, // hombro: sigue la línea del torso, sin sobresalir
    { y: 0.01, rx: 0.056, rz: 0.06 },
    { y: -0.04, rx: 0.066, rz: 0.066 }, // deltoides
    { y: -0.1, rx: 0.062, rz: 0.062 }, // bíceps
    { y: -0.2, rx: 0.054, rz: 0.054 },
    { y: -0.29, rx: 0.052, rz: 0.052, cx: -0.004 }, // codo
    { y: -0.32, rx: 0.036, rz: 0.036 }, // remate redondeado
  ]
  const fore: Section[] = [
    { y: -0.26, rx: 0.036, rz: 0.036 },
    { y: -0.29, rx: 0.05, rz: 0.05 },
    { y: -0.35, rx: 0.056, rz: 0.058 }, // músculo del antebrazo
    { y: -0.43, rx: 0.05, rz: 0.052 },
    { y: -0.5, rx: 0.042, rz: 0.044 },
    { y: -0.55, rx: 0.036, rz: 0.04 }, // muñeca
  ]
  const sleeveK = 1.08
  const scale = (sections: Section[], factor: number): Section[] => sections.map((x) => ({ ...x, rx: x.rx * factor, rz: x.rz * factor }))
  // La manga corta termina en el codo; la formal llega a la muñeca con puño blanco.
  const top: Piece[] = [{ geo: loft(scale(upper, sleeveK), { n: SIDES }), color: sleeve }]
  const lower: Piece[] = []
  if (formal) {
    lower.push({ geo: loft(scale(fore.slice(0, 5), sleeveK), { n: SIDES, bottom: false }), color: sleeve })
    lower.push({ geo: loft([{ y: -0.5, rx: 0.044, rz: 0.048 }, { y: -0.56, rx: 0.04, rz: 0.044 }], { n: SIDES, top: false }), color: 0xf4f4f4 })
  } else {
    lower.push({ geo: loft(fore, { n: SIDES, bottom: false }), color: look.skin })
  }
  // Mano: palma, dedos y pulgar.
  lower.push({
    geo: loft(
      [
        { y: -0.55, rx: 0.034, rz: 0.042 }, // muñeca
        { y: -0.585, rx: 0.036, rz: 0.054 }, // palma
        { y: -0.62, rx: 0.032, rz: 0.054 }, // nudillos
        { y: -0.665, rx: 0.026, rz: 0.046 }, // dedos
        { y: -0.7, rx: 0.016, rz: 0.03 }, // yemas
      ],
      { n: 8, top: false },
    ),
    color: look.skin,
  })
  lower.push({
    geo: prism(
      [[0.02, -0.57, side * 0.045], [0.034, -0.57, side * 0.04], [0.034, -0.57, side * 0.052]],
      [[0.04, -0.63, side * 0.05], [0.052, -0.63, side * 0.046], [0.052, -0.63, side * 0.058]],
    ),
    color: look.skin,
  })
  if (look.loot) {
    if (side > 0) {
      // Engrapador en la mano: base oscura y tapa amarilla.
      lower.push({ geo: block([0.3, 0.06, 0.12], [0.18, -0.64, 0], 0.9), color: 0x2f2f33 })
      lower.push({ geo: block([0.32, 0.07, 0.13], [0.18, -0.59, 0], 0.8, [0, 0, 0.14]), color: 0xf2c015 })
    } else {
      lower.push({ geo: block([0.26, 0.34, 0.045], [0.14, -0.3, 0.08], 0.95), color: 0xd9b98a })
      lower.push({ geo: block([0.26, 0.04, 0.047], [0.14, -0.14, 0.08]), color: 0xc8a574 })
    }
  }
  return { upper: top, lower }
}

// ---------- Cara, pelo y complementos ----------

/** Ojos con órbita, cejas, boca y nariz ya van en la cabeza; aquí lo que se pinta encima. */
function facePieces(look: Look): Piece[] {
  const pieces: Piece[] = []
  const male = isMale(look)
  const skin = new THREE.Color(look.skin)
  const irisColor = new THREE.Color(look.hair).getHSL({ h: 0, s: 0, l: 0 }).l > 0.55 ? 0x4a7ab0 : 0x4b3322
  const lid = skin.clone().lerp(new THREE.Color(0x24160f), 0.7).getHex()
  const lip = skin.clone().lerp(new THREE.Color(0xb5524e), 0.45).getHex()
  // Nariz: puente, dorso, punta con aletas y base; sombreada suave como el resto de la piel.
  const wide = male ? 1.1 : 0.92
  pieces.push({
    geo: loft(
      [
        { y: 1.505, rx: 0.016, rz: 0.012, cx: 0.142 },
        { y: 1.48, rx: 0.026, rz: 0.015 * wide, cx: 0.15 },
        { y: 1.455, rx: 0.034, rz: 0.019 * wide, cx: 0.158 },
        { y: 1.435, rx: 0.036, rz: 0.03 * wide, cx: 0.156 }, // punta y aletas
        { y: 1.42, rx: 0.02, rz: 0.026 * wide, cx: 0.15 },
      ],
      { n: 8 },
    ),
    color: look.skin,
  })
  // Labios: el superior más fino y recto, el inferior más lleno; la boca oscura queda entre ambos y se abre al asustarse.
  pieces.push({ geo: loft([{ y: 1.4215, rx: 0.014, rz: 0.036 * (male ? 1 : 0.92), cx: 0.141 }, { y: 1.4315, rx: 0.01, rz: 0.03 * (male ? 1 : 0.92), cx: 0.14 }], { n: 8 }), color: lip })
  pieces.push({ geo: loft([{ y: 1.388, rx: 0.012, rz: 0.028, cx: 0.141 }, { y: 1.4, rx: 0.017, rz: 0.034, cx: 0.142 }, { y: 1.41, rx: 0.013, rz: 0.031, cx: 0.142 }], { n: 8 }), color: lip })
  for (const side of [1, -1]) {
    const k = side > 0 ? 1 : HEAD_N - 1
    // Ojo: esclerótica, iris con color, pupila, brillo y párpado marcado.
    const eye = onFace(5, k, 0.004, male)
    pieces.push({ geo: disc(eye.at, [0.027, 0.02], 0.01, eye.yaw, 10), color: 0xf4f1ec })
    const iris = onFace(5, k, 0.011, male)
    const toward = -side * 0.002 // la mirada va un pelín hacia la nariz
    pieces.push({ geo: disc([iris.at[0] + 0.001, iris.at[1] - 0.001, iris.at[2] + toward], [0.0155, 0.0175], 0.006, iris.yaw, 10), color: irisColor })
    const pupil = onFace(5, k, 0.016, male)
    pieces.push({ geo: disc([pupil.at[0] + 0.001, pupil.at[1] - 0.001, pupil.at[2] + toward], [0.008, 0.009], 0.005, pupil.yaw, 8), color: 0x0c0c0c })
    const glint = onFace(5, k, 0.02, male)
    pieces.push({ geo: disc([glint.at[0] + 0.001, glint.at[1] + 0.006, glint.at[2] + toward - side * 0.004], [0.0035, 0.0035], 0.003, glint.yaw, 6), color: 0xffffff })
    pieces.push({ geo: block([0.008, 0.006, 0.06], [eye.at[0] + 0.007, eye.at[1] + 0.019, eye.at[2]], 1, [0, eye.yaw, 0]), color: lid })
    const brow = onFace(6, k, 0.01, male)
    pieces.push({ geo: block([0.012, 0.012, 0.062], [brow.at[0] + 0.004, brow.at[1] + 0.008, brow.at[2]], 1, [side * 0.18, brow.yaw, 0]), color: look.hair })
    if (look.glasses) {
      // Montura angulosa: cuatro barras por lente, puente y patillas.
      const c = onFace(5, k, 0.022, male)
      const [x, y, z] = c.at
      const w = 0.036
      const h = 0.026
      const bar = (sx: number, sy: number, sz: number, dx: number, dy: number, dz: number): void => {
        pieces.push({ geo: block([sx, sy, sz], [x + dx, y + dy, z + dz], 1, [0, c.yaw, 0]), color: 0x222222 })
      }
      bar(0.008, 0.007, w * 2, 0, h, 0)
      bar(0.008, 0.007, w * 2, 0, -h, 0)
      bar(0.008, h * 2, 0.007, 0, 0, w)
      bar(0.008, h * 2, 0.007, 0, 0, -w)
      pieces.push({ geo: block([0.2, 0.007, 0.007], [x - 0.1, y + 0.012, z + side * 0.052], 1), color: 0x222222 })
    }
    if (look.gear?.includes('earrings')) pieces.push({ geo: gem([-0.012, EYE_Y - 0.075, side * 0.15], [0.012, 0.02, 0.012]), color: 0xd4af37 })
  }
  if (look.glasses) pieces.push({ geo: block([0.008, 0.008, 0.045], [0.17, EYE_Y + 0.012, 0]), color: 0x222222 })
  if (look.mustache) {
    for (const side of [1, -1]) pieces.push({ geo: block([0.025, 0.02, 0.07], [0.172, 1.425, side * 0.035], 0.8, [0, 0, side * -0.2]), color: look.hair })
  }
  if (look.beard) {
    // Barba: cubre barbilla, mandíbula y patillas.
    // Rows 0-2 cubren la barbilla; la franja de la boca solo deja patillas a los lados.
    const skip = (k: number, band: number): boolean => (band === 2 ? ![2, 3, 9, 10].includes(k) : ![9, 10, 11, 0, 1, 2, 3].includes(k))
    pieces.push({
      geo: loft(
        Array.from({ length: 4 }, (_, i): Section => {
          const r = HEAD_ROWS[i] as (typeof HEAD_ROWS)[number]
          return { y: r.y, rx: r.rx + 0.016, rz: r.rz + 0.014, cx: r.cx + 0.012, zig: i === 0 ? 0.07 : 0 }
        }),
        { n: HEAD_N, top: false, bottom: true, skip },
      ),
      color: look.hair,
    })
  }
  return pieces
}

/** Pelo según el peinado, con casquete, flequillo, melena, moño o rizos. */
function hairPieces(look: Look): Piece[] {
  const style = look.hairStyle
  if (style === 'bald') return []
  const pieces: Piece[] = []
  const grow = style === 'curly' ? 0.03 : 0.014
  const rows = [4, 5, 6, 7, 8, 9]
  const sections = rows.map((i): Section => {
    const r = HEAD_ROWS[i] as (typeof HEAD_ROWS)[number]
    return { y: r.y, rx: r.rx + grow, rz: r.rz + grow, cx: r.cx - 0.004, zig: style === 'curly' ? 0.06 : 0 }
  })
  // Remate sobre la coronilla de la piel (CROWN_Y) para que no asome un círculo de piel.
  sections.push({ y: CROWN_Y + 0.016, rx: 0.05, rz: 0.045, cx: -0.02 })
  // La banda `b` va de la fila rows[b] a la siguiente. Al frente solo cubre la frente alta; atrás y a los lados baja por el cuello.
  const front = (k: number): boolean => [10, 11, 0, 1, 2].includes(k)
  const side = (k: number): boolean => [3, 9].includes(k)
  const keep =
    style === 'balding'
      ? (k: number, b: number): boolean => b <= 1 && !front(k) // solo un aro bajo, sin la coronilla
      : (k: number, b: number): boolean => {
          if (b >= rows.length - 1) return true
          const row = (rows[b] as number) ?? 0
          if (row >= 7) return true // casquete: cubre toda la parte alta
          if (row === 6) return !front(k) || (style === 'short' && [11, 0, 1].includes(k)) // flequillo sobre la frente
          if (row === 5) return !front(k) && !side(k) // detrás de las orejas
          return !front(k) && !side(k) && ![2, 10].includes(k)
        }
  const cap = loft(sections, { n: HEAD_N, top: style !== 'balding', bottom: false, skip: (k, b) => !keep(k, b) })
  pieces.push({ geo: cap, color: look.hair })
  if (style === 'short') {
    // Flequillo: cuña oscura que cae sobre la frente.
    const f: V3[] = [[0.12, 1.605, -0.07], [0.12, 1.605, 0.07], [0.145, 1.565, 0.09], [0.15, 1.56, -0.04]]
    pieces.push({ geo: prism(f.map(([x, y, z]): V3 => [x, y, z]), f.map(([x, y, z]): V3 => [x + 0.018, y - 0.035, z * 0.85])), color: look.hair })
  }
  if (style === 'long') {
    // Melena: cae por detrás de los hombros, ensanchándose con pliegues.
    const mane = loft(
      [
        { y: 1.5, rx: 0.172, rz: 0.158, cx: -0.012 },
        { y: 1.38, rx: 0.172, rz: 0.166, cx: -0.035 },
        { y: 1.24, rx: 0.15, rz: 0.19, cx: -0.075, zig: 0.06 },
        { y: 1.1, rx: 0.1, rz: 0.17, cx: -0.1, zig: 0.1 },
      ],
      { n: HEAD_N, top: false, skip: (k) => [10, 11, 0, 1, 2].includes(k) },
    )
    pieces.push({ geo: mane, color: look.hair })
  }
  if (style === 'bun') {
    pieces.push({ geo: loft([{ y: 1.63, rx: 0.04, rz: 0.04, cx: -0.1 }, { y: 1.68, rx: 0.07, rz: 0.07, cx: -0.12 }, { y: 1.74, rx: 0.045, rz: 0.045, cx: -0.12 }], { n: 6 }), color: look.hair })
  }
  if (style === 'curly') {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      pieces.push({ geo: gem([-0.02 + Math.cos(a) * 0.11, 1.65 - Math.abs(Math.cos(a)) * 0.01, Math.sin(a) * 0.11], [0.055, 0.05, 0.055]), color: look.hair })
    }
  }
  return pieces
}

/** Gorra, auriculares y lobo: complementos de cabeza. */
function headGear(look: Look): Piece[] {
  const pieces: Piece[] = []
  for (const item of look.gear ?? []) {
    if (item === 'cap') {
      const rows = [6, 7, 8, 9].map((i): Section => {
        const r = HEAD_ROWS[i] as (typeof HEAD_ROWS)[number]
        return { y: r.y + 0.01, rx: r.rx + 0.026, rz: r.rz + 0.024, cx: r.cx - 0.004 }
      })
      pieces.push({ geo: loft(rows, { n: HEAD_N, bottom: false }), color: 0x1d4ed8 })
      pieces.push({ geo: block([0.22, 0.02, 0.26], [0.2, 1.565, 0], 0.75, [0, 0, -0.1]), color: 0x1d4ed8 })
    } else if (item === 'headset') {
      const arch: V3[] = Array.from({ length: 9 }, (_, i): V3 => {
        const t = (i / 8) * Math.PI
        return [-0.01, 1.47 + Math.sin(t) * 0.2, Math.cos(t) * 0.17]
      })
      pieces.push({ geo: sweep(arch, 0.012), color: 0x2b2b30 })
      for (const side of [1, -1]) pieces.push({ geo: block([0.07, 0.11, 0.045], [-0.012, EYE_Y - 0.01, side * 0.185], 0.85), color: 0x2b2b30 })
    } else if (item === 'wolf') {
      for (const side of [1, -1]) pieces.push({ geo: prism([[-0.07, 1.64, side * 0.1], [-0.01, 1.64, side * 0.1], [-0.04, 1.64, side * 0.17]], [[-0.04, 1.78, side * 0.12], [-0.03, 1.78, side * 0.12], [-0.035, 1.78, side * 0.14]]), color: look.hair })
      pieces.push({ geo: block([0.12, 0.07, 0.1], [0.2, 1.41, 0], 0.7, [0, 0, 0.08]), color: look.hair })
      pieces.push({ geo: block([0.03, 0.03, 0.04], [0.27, 1.43, 0], 1), color: 0x111111 })
      pieces.push({ geo: loft([{ y: 0.0, rx: 0.045, rz: 0.045 }, { y: 0.2, rx: 0.05, rz: 0.05 }, { y: 0.34, rx: 0.02, rz: 0.02 }], { n: 6 }).rotateZ(1.2).translate(-0.1, 0.78, 0), color: look.hair })
    }
  }
  return pieces
}

/** Antifaz de ladrón: banda con los ojos asomando, nudo y tiras en la nuca. */
function maskPieces(): Piece[] {
  const pieces: Piece[] = []
  const bulge = (a: number): number => 1 + 0.17 * Math.max(0, Math.cos(a)) ** 2
  const band = loft(
    [
      { y: 1.452, rx: 0.17, rz: 0.15, cx: 0, shape: bulge },
      { y: 1.5, rx: 0.176, rz: 0.156, cx: 0, shape: bulge },
      { y: 1.548, rx: 0.172, rz: 0.152, cx: 0, shape: bulge },
    ],
    { n: HEAD_N * 2, top: false, bottom: false },
  )
  pieces.push({ geo: band, color: 0x16161a })
  pieces.push({ geo: gem([-0.2, 1.5, 0], [0.03, 0.03, 0.03]), color: 0x16161a })
  for (const side of [1, -1]) {
    pieces.push({ geo: block([0.014, 0.12, 0.03], [-0.22, 1.43, side * 0.03], 0.6, [side * 0.35, 0, 0]), color: 0x16161a })
    // Ojos asomando por la banda.
    const a = side * 0.43
    const x = 0.176 * 1.15 * Math.cos(a) + 0.006
    const z = 0.156 * 1.15 * Math.sin(a)
    pieces.push({ geo: disc([x, 1.5, z], [0.03, 0.026], 0.012, -a), color: 0xffffff })
    pieces.push({ geo: disc([x + 0.008, 1.498, z - side * 0.004], [0.014, 0.016], 0.01, -a), color: 0x111111 })
  }
  return pieces
}

/** Boca: losa que se abre al asustarse (se anima con la escala en y); mide 1 de alto por 1 de ancho. */
export function mouthGeometry(): THREE.BufferGeometry {
  return disc([0, 0, 0], [1, 1], 1)
}

export interface Parts {
  readonly body: readonly Piece[]
  readonly legs: readonly [Limb, Limb]
  readonly arms: readonly [Limb, Limb]
  readonly mask: readonly Piece[]
  readonly hipY: number
  readonly shoulderY: number
  readonly legZ: number
  readonly armZ: number
}

/** Todas las piezas de una persona según su aspecto, ya con las caras orientadas y sin esferas ni cilindros. */
export function buildParts(look: Look): Parts {
  const wide = look.wide ?? 1
  return {
    body: [...bodyPieces(look, { wide }), ...facePieces(look), ...hairPieces(look), ...headGear(look)],
    legs: [legPieces(look), legPieces(look)],
    arms: [armPieces(look, 1), armPieces(look, -1)],
    mask: maskPieces(),
    hipY: HIP_Y,
    shoulderY: SHOULDER_Y,
    legZ: 0.098 * wide,
    armZ: 0.2 * wide + 0.02,
  }
}
