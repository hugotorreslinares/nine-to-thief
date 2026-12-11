// Duelo en línea entre dos jugadores: conexión directa por WebRTC (PeerJS), sin servidor propio.
// El anfitrión abre una sala con un código; el amigo entra por la URL ?duelo=CÓDIGO.
import type { DataConnection, Peer } from 'peerjs'
import { peerId } from './padState.ts'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sin caracteres ambiguos
const CODE_RE = /^[A-Z2-9]{5}$/

/** time: cada uno juega su copia y gana quien robe más (o antes). versus: la misma oficina, los objetos se disputan. */
export type DuelMode = 'time' | 'versus'

export interface DuelConfig {
  readonly mode: DuelMode
  readonly level: number
  readonly seed: number
}

export type DuelMessage =
  | { readonly t: 'cfg'; readonly cfg: DuelConfig }
  | { readonly t: 'ready'; readonly char: string | null }
  | { readonly t: 'pos'; readonly x: number; readonly z: number; readonly dir: number }
  | { readonly t: 'took'; readonly index: number; readonly at: number }
  | { readonly t: 'end'; readonly items: number; readonly secs: number; readonly cause: DuelCause }

/** Por qué terminó una partida: se acabó el tiempo, no quedaba nada que robar, o lo vieron. */
export type DuelCause = 'time' | 'done' | 'caught'

export type DuelStatus = 'connecting' | 'waiting' | 'connected' | 'lost'

/** Resultado de un jugador: más objetos gana; a igualdad, el que terminó antes. */
export interface DuelResult {
  readonly items: number
  readonly secs: number
}

export function compareResults(mine: DuelResult, theirs: DuelResult): 'win' | 'lose' | 'draw' {
  if (mine.items !== theirs.items) return mine.items > theirs.items ? 'win' : 'lose'
  if (mine.secs !== theirs.secs) return mine.secs < theirs.secs ? 'win' : 'lose'
  return 'draw'
}

export const newDuelCode = (): string => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => ALPHABET[b % ALPHABET.length]).join('')
export const isDuelCode = (code: string): boolean => CODE_RE.test(code)

/** Generador con semilla (mulberry32): los dos jugadores reparten objetos y eventos igual. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const CHAR_ID = /^[a-z]{2,16}$/

/** Valida un mensaje llegado por la red antes de usarlo. */
export function parseDuelMessage(data: unknown): DuelMessage | undefined {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined
  const m = data as Record<string, unknown>
  switch (m.t) {
    case 'cfg': {
      const c = m.cfg as Record<string, unknown> | null
      if (typeof c !== 'object' || c === null) return undefined
      if ((c.mode !== 'time' && c.mode !== 'versus') || !Number.isInteger(c.level) || !Number.isInteger(c.seed)) return undefined
      return { t: 'cfg', cfg: { mode: c.mode, level: c.level as number, seed: c.seed as number } }
    }
    case 'ready':
      return m.char === null || (typeof m.char === 'string' && CHAR_ID.test(m.char)) ? { t: 'ready', char: m.char } : undefined
    case 'pos':
      return num(m.x) && num(m.z) && num(m.dir) ? { t: 'pos', x: m.x, z: m.z, dir: m.dir } : undefined
    case 'took':
      return Number.isInteger(m.index) && num(m.at) ? { t: 'took', index: m.index as number, at: m.at } : undefined
    case 'end':
      return Number.isInteger(m.items) && num(m.secs) && (m.cause === 'time' || m.cause === 'done' || m.cause === 'caught')
        ? { t: 'end', items: m.items as number, secs: m.secs, cause: m.cause }
        : undefined
    default:
      return undefined
  }
}

export class Duel {
  readonly code: string
  readonly host: boolean
  private status: DuelStatus = 'connecting'
  private conn: DataConnection | undefined
  private peer: Peer | undefined
  private closed = false
  private readonly onStatus: (status: DuelStatus) => void
  private readonly onMessage: (msg: DuelMessage) => void

  /** Sin `code` abre una sala nueva (anfitrión); con `code` entra a la de un amigo. */
  constructor(code: string | undefined, onStatus: (status: DuelStatus) => void, onMessage: (msg: DuelMessage) => void) {
    this.host = code === undefined
    this.code = code ?? newDuelCode()
    this.onStatus = onStatus
    this.onMessage = onMessage
    // peerjs pesa ~110 kB: solo se descarga al abrir o aceptar un duelo.
    void import('peerjs')
      .then(({ Peer }) => {
        if (this.closed) return
        const peer = (this.peer = this.host ? new Peer(peerId('D' + this.code)) : new Peer())
        peer.on('open', () => {
          if (this.host) this.setStatus('waiting')
          else this.attach(peer.connect(peerId('D' + this.code), { reliable: true }))
        })
        peer.on('connection', (conn) => {
          // Sala de dos: un tercero que llegue tarde se rechaza.
          if (this.conn?.open) return void conn.close()
          this.attach(conn)
        })
        peer.on('error', (err) => {
          console.warn(`Duelo: ${err.type}`)
          if (this.status !== 'connected') this.setStatus('lost')
        })
      })
      .catch(() => this.setStatus('lost'))
  }

  private attach(conn: DataConnection): void {
    this.conn = conn
    conn.on('open', () => this.setStatus('connected'))
    conn.on('data', (data) => {
      const msg = parseDuelMessage(data)
      if (msg) this.onMessage(msg)
    })
    conn.on('close', () => this.setStatus('lost'))
    conn.on('error', () => this.setStatus('lost'))
  }

  private setStatus(next: DuelStatus): void {
    if (this.status === next) return
    this.status = next
    this.onStatus(next)
  }

  send(msg: DuelMessage): void {
    if (this.conn?.open) this.conn.send(msg)
  }

  close(): void {
    this.closed = true
    this.conn?.close()
    this.peer?.destroy()
  }
}
