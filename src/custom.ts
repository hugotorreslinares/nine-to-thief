import type { Character, Gear, Hair, Look } from './data.ts'

// Personaje propio: se inventa al azar, se ajusta con sliders y se guarda solo en este dispositivo.

const KEY = 'office-theft-custom'

/** Un nivel de cada valor: 0 = el de un personaje normal; más alto = mejor para el jugador. */
export interface Levels {
  readonly speed: number
  readonly grab: number
  readonly sight: number
  readonly grace: number
}

/** Rango de cada slider y lo que vale cada nivel (los puntos gastados no pueden pasar de BUDGET). */
export const SLIDERS = {
  speed: { min: -4, max: 6, per: 0.05, cost: 1 },
  grab: { min: -4, max: 8, per: 0.05, cost: 1 },
  sight: { min: -6, max: 8, per: 0.05, cost: 1 },
  grace: { min: 0, max: 15, per: 0.1, cost: 0.5 },
} as const satisfies Record<keyof Levels, { min: number; max: number; per: number; cost: number }>

export const BUDGET = 8
export const NO_LEVELS: Levels = { speed: 0, grab: 0, sight: 0, grace: 0 }

const KEYS = Object.keys(SLIDERS) as (keyof Levels)[]

/** Puntos que gastan estos niveles; los niveles negativos devuelven puntos. */
export const spent = (levels: Levels): number => KEYS.reduce((sum, k) => sum + levels[k] * SLIDERS[k].cost, 0)

const clampLevel = (k: keyof Levels, value: unknown): number => {
  const { min, max } = SLIDERS[k]
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : 0
}

/** Estadísticas del juego que salen de los niveles (multiplicadores y segundos). */
export const statsOf = (l: Levels): Pick<Character, 'speed' | 'grabTime' | 'visibility' | 'grace'> => ({
  speed: round(1 + l.speed * SLIDERS.speed.per),
  grabTime: round(1 - l.grab * SLIDERS.grab.per),
  visibility: round(1 - l.sight * SLIDERS.sight.per),
  grace: round(l.grace * SLIDERS.grace.per),
})
const round = (n: number): number => Math.round(n * 100) / 100

export interface Draft {
  readonly name: string
  readonly look: Look
  readonly levels: Levels
  /** Id del personaje cuyo poder se copia. */
  readonly power: string
  /** Retrato en JPEG (data URL) para el menú y la foto de fichaje. */
  readonly portrait?: string
}

// ---------- Azar ----------

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T
const chance = (p: number): boolean => Math.random() < p
const between = (min: number, max: number): number => min + Math.random() * (max - min)

const MALE = ['Tomás', 'Bruno', 'Sergio', 'Hugo', 'Leo', 'Álvaro', 'Gael', 'Mateo', 'Dario', 'Ismael', 'Rafa', 'Nico', 'Cris', 'Emilio', 'Simón', 'Teodoro', 'Aitor', 'Oriol', 'Lalo', 'Wilmer']
const FEMALE = ['Marta', 'Inés', 'Paula', 'Noa', 'Julia', 'Greta', 'Alma', 'Vera', 'Lola', 'Candela', 'Mireia', 'Nuria', 'Olga', 'Pilar', 'Renata', 'Sofi', 'Tania', 'Uma', 'Yara', 'Zoe']
const SKINS = [0xf1c9a5, 0xe3b58a, 0xd9a87c, 0xc98f64, 0xb9825a, 0x8d5a3b, 0x6b4128] as const
const HAIRS = [0x1a1612, 0x3b3231, 0x6b4a2f, 0xc47a3a, 0xd1495b, 0x1d3557, 0x7a6a50, 0xb8b8c0, 0xece7dc] as const
const CLOTHES = [0x1a1a1f, 0x2f7d6d, 0x5b2a86, 0x7fb2e5, 0xf28ab2, 0xffc857, 0x8a8f99, 0x2d6a4f, 0xb5651d, 0x7a1f2b, 0xff7f50, 0x445566, 0x06d6a0, 0x8ecae6] as const
const BOTTOMS = [0x2b2b35, 0x3a3f4a, 0x2e3a52, 0x555a64, 0x3d405b, 0x4a4036, 0x1d3557, 0x333333] as const
const GEAR: readonly Gear[] = ['headset', 'cap', 'lanyard', 'scarf', 'earrings', 'bowtie']

/** Aspecto al azar: el sexo decide cuerpo (falda o no), nombre y peinados posibles. */
export function randomLook(): { readonly look: Look; readonly name: string } {
  const female = chance(0.5)
  const hairStyle: Hair = female ? pick(['long', 'bun', 'curly', 'short']) : pick(['short', 'short', 'bald', 'balding', 'curly'])
  const gear = GEAR.filter((g) => (g === 'earrings' ? female : g === 'bowtie' ? !female : true)).filter(() => chance(0.22)).slice(0, 2)
  const look: Look = {
    skin: pick(SKINS),
    hair: pick(HAIRS),
    hairStyle,
    top: pick(CLOTHES),
    bottom: pick(BOTTOMS),
    ...(chance(0.45) ? { tie: pick(CLOTHES) } : {}),
    ...(chance(0.3) ? { glasses: true } : {}),
    ...(!female && hairStyle !== 'long' && chance(0.3) ? { beard: true } : {}),
    ...(!female && chance(0.15) ? { mustache: true } : {}),
    ...(female ? { skirt: true } : {}),
    scale: round(between(0.9, 1.1)),
    ...(chance(0.25) ? { wide: round(between(1.1, 1.3)) } : {}),
    ...(gear.length > 0 ? { gear } : {}),
  }
  return { look, name: pick(female ? FEMALE : MALE) }
}

/** Niveles al azar que respetan el presupuesto: reparte puntos al tuntún y quita de lo más caro lo que sobre. */
export function randomLevels(): Levels {
  const draft: Record<keyof Levels, number> = { ...NO_LEVELS }
  for (const k of KEYS) draft[k] = Math.round(between(SLIDERS[k].min * 0.3, SLIDERS[k].max * 0.6))
  while (spent(draft) > BUDGET) {
    const worst = KEYS.reduce((a, b) => (draft[b] * SLIDERS[b].cost > draft[a] * SLIDERS[a].cost ? b : a))
    draft[worst] -= 1
  }
  return draft
}

// ---------- Guardado ----------

/** Solo letras, números, espacio, guion y apóstrofo: el nombre acaba en HTML del menú. */
export const cleanName = (value: unknown): string => {
  const text = typeof value === 'string' ? value.replace(/[^\p{L}\p{N} '-]/gu, '').trim().slice(0, 14) : ''
  return text === '' ? 'Sin nombre' : text
}

const color = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff ? value : fallback)
const HAIR_STYLES: readonly Hair[] = ['short', 'bald', 'balding', 'long', 'bun', 'curly']
const PORTRAIT = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,200000}$/

/** Lee lo guardado y descarta lo que no cuadre: el almacenamiento local lo puede tocar cualquiera. */
export function parseDraft(raw: unknown, powers: readonly string[]): Draft | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const d = raw as Record<string, unknown>
  const l = (typeof d.look === 'object' && d.look !== null ? d.look : {}) as Record<string, unknown>
  const lv = (typeof d.levels === 'object' && d.levels !== null ? d.levels : {}) as Record<string, unknown>
  const levels: Levels = { speed: clampLevel('speed', lv.speed), grab: clampLevel('grab', lv.grab), sight: clampLevel('sight', lv.sight), grace: clampLevel('grace', lv.grace) }
  if (spent(levels) > BUDGET) return undefined
  const power = typeof d.power === 'string' && powers.includes(d.power) ? d.power : undefined
  if (!power) return undefined
  const hairStyle = HAIR_STYLES.find((h) => h === l.hairStyle) ?? 'short'
  const gear = Array.isArray(l.gear) ? GEAR.filter((g) => (l.gear as unknown[]).includes(g)) : []
  const look: Look = {
    skin: color(l.skin, SKINS[0]),
    hair: color(l.hair, HAIRS[0]),
    hairStyle,
    top: color(l.top, CLOTHES[0]),
    bottom: color(l.bottom, BOTTOMS[0]),
    ...(l.tie !== undefined ? { tie: color(l.tie, CLOTHES[0]) } : {}),
    ...(l.glasses === true ? { glasses: true } : {}),
    ...(l.beard === true ? { beard: true } : {}),
    ...(l.mustache === true ? { mustache: true } : {}),
    ...(l.skirt === true ? { skirt: true } : {}),
    scale: typeof l.scale === 'number' && l.scale >= 0.8 && l.scale <= 1.2 ? l.scale : 1,
    ...(typeof l.wide === 'number' && l.wide >= 1 && l.wide <= 1.4 ? { wide: l.wide } : {}),
    ...(gear.length > 0 ? { gear } : {}),
  }
  const portrait = typeof d.portrait === 'string' && PORTRAIT.test(d.portrait) ? d.portrait : undefined
  return { name: cleanName(d.name), look, levels, power, ...(portrait ? { portrait } : {}) }
}

export function readDraft(powers: readonly string[]): Draft | undefined {
  if (typeof localStorage === 'undefined') return undefined // pruebas en Node: no hay almacenamiento
  try {
    const text = localStorage.getItem(KEY)
    return text ? parseDraft(JSON.parse(text), powers) : undefined
  } catch (err) {
    console.warn('Sin acceso al personaje propio', err)
    return undefined
  }
}

/** Guarda el personaje; devuelve false si el almacenamiento no deja (modo privado, cuota). */
export function writeDraft(draft: Draft | undefined): boolean {
  try {
    if (draft) localStorage.setItem(KEY, JSON.stringify(draft))
    else localStorage.removeItem(KEY)
    return true
  } catch (err) {
    console.warn('No se pudo guardar el personaje propio', err)
    return false
  }
}

/** El personaje jugable que sale de un borrador: copia el poder del personaje elegido y toma el hogar del protagonista. */
export function toCharacter(draft: Draft, base: readonly Character[]): Character | undefined {
  const source = base.find((c) => c.id === draft.power)
  const hero = base.find((c) => c.hero)
  if (!source || !hero) return undefined
  return {
    id: 'custom',
    name: draft.name,
    custom: true,
    ...(draft.portrait ? { portrait: draft.portrait } : {}),
    look: draft.look,
    home: hero.home,
    desk: hero.desk,
    ...statsOf(draft.levels),
    ability: source.ability,
  }
}

/** Lista de personajes propios (hoy, uno) para sumar a los del juego. */
export function loadCustom(base: readonly Character[]): readonly Character[] {
  const draft = readDraft(base.map((c) => c.id))
  const character = draft && toCharacter(draft, base)
  return character ? [character] : []
}
