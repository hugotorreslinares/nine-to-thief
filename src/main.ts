import * as THREE from 'three'
import './style.css'
import { icon } from './icons'
import {
  CHAIRS, CHAIR_R, CHARACTERS, CONFERENCE, isThief, FURNITURE, LEVEL_SECONDS, MAP, OBJECTS, PATROL_ORDER, ROOMS, ROUTES, SPAWN, WALLS,
  COOP_EXTRA, awayCount, extraObjects, levelConfig, randomLayout, type Character, type Effect, type Furniture, type LevelConfig, type OfficeObject,
} from './data.ts'
import { bakeChildren, mergeColored } from './bake.ts'
import { loadClears, markCleared } from './clears.ts'
import { SUPPORT_URL } from './preorder.ts'
import { PixelPass } from './pixel.ts'
import { FPS, TPS, PIXEL, HORROR, LITE, TOUCH, TV } from './device.ts'

/** Vistas con cámara en perspectiva controlada por el jugador: primera persona o sobre el hombro. */
const VIEW3D = FPS || TPS
import { buildFigure, baseScale, idleFigure, loadPersonFigure, reactFigure, setMask, swingLimbs, updateModels } from './figure.ts'
import { lang, setLang, t } from './i18n.ts'
import { SPEED_BONUS_PERCENT } from './config.ts'
import { COUNTS, DEMO_COUNTS, LEVELS } from './levels.ts'
import { track } from './track.ts'
import { FRESH, MAX_STARS, caught, steal, type Progress } from './progress.ts'
import { PlayError, close, idle, open, register, report, sendFeedback, type Account } from './session.ts'
import { PAD_BUTTON, applyPick, type Picks } from './padState.ts'
import { mugshotCaption, mugshotHtml, mugshotSrc, posterHtml } from './poster.ts'
import { Remote, type RemoteStatus } from './remote.ts'
import { VERSION } from './version.ts'
import { Duel, compareResults, isDuelCode, seeded, type DuelConfig, type DuelCause, type DuelMessage, type DuelMode, type DuelResult, type DuelStatus } from './duel.ts'
import { sendToy } from './toyLink.ts'
import { surface, type Surface } from './surface.ts'
import { addOffice, addPlant, tickDust } from './props.ts'
import { burstConfetti, burstSparks, fx, puffDust, tickFx } from './fx.ts'
import { addFixedContact, createMovingContact } from './contact.ts'
import { STORIES } from './stories.ts'
import { carpetTexture } from './textures.ts'
import { claimNick, cleanNick, fetchBoard, isTaken, loadNick, saveNick, submitScore } from './scores.ts'
import { canSee, coopZoom, rayDistance, resolveCircle, turnToward, type Box, type Pt } from './logic.ts'

const BASE_SPEED = 5
const BASE_GRAB = 0.65
const REACH = 1.5
const PLAYER_R = 0.35
const NPC_R = 0.3
const NPC_GAP = 0.6
/** Fracción del solape que cede el vigilante al ser empujado. */
const PUSH_NPC = 0.7
/** Velocidad con la que un vigilante empujado vuelve a su puesto. */
const RETURN_SPEED = 1.5
const VIEW = 15
const VIEW_SHORT = 10
/** Ancho mínimo visible en metros: en vertical la cámara se aleja para no quedar a ciegas. */
const MIN_VIEW_WIDTH = 10
/** Con un solo jugador, la vista puede acercarse al personaje (se recuerda en cada dispositivo; la tele arranca cerca). */
const ZOOM_KEY = 'office-theft-zoom'
const CLOSE_ZOOM = 0.62

/** Silencio: se recuerda en cada dispositivo. */
const MUTE_KEY = 'office-theft-muted'

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch (err) {
    console.warn('Sin acceso a localStorage', err)
    return false
  }
}

function loadCloseUp(): boolean {
  try {
    const saved = localStorage.getItem(ZOOM_KEY)
    if (saved === 'close' || saved === 'far') return saved === 'close'
  } catch (err) {
    console.warn('Sin acceso a localStorage', err)
  }
  return TV
}

/** Texto según el aparato: táctil, televisor o teclado. */
const pick = (touch: string, tv: string, keyboard: string): string => t(TOUCH ? touch : TV ? tv : keyboard)
/** Leyenda de controles durante la partida: teclas en cajitas y lo que hace cada una. Solo textos propios. */
function legendHtml(): string {
  const key = (k: string): string => `<kbd class="rounded border border-b-2 border-slate-400 bg-slate-100 px-1.5 font-sans font-bold tracking-normal text-slate-800">${k}</kbd>`
  const item = (keys: string, what: string): string => `<span class="flex items-center gap-1">${keys} <span>${what}</span></span>`
  if (TV) {
    return [
      item(`${key('◀')}${key('▲')}${key('▼')}${key('▶')}`, t('MOVER')),
      item(key('OK'), t('ROBAR (mantén)')),
      item(key('PLAY'), t('HABILIDAD')),
      item(key(t('ATRÁS')), t('MENÚ')),
    ].join('')
  }
  if (VIEW3D) {
    return [
      item(`${key('W')}${key('A')}${key('S')}${key('D')} / ${key('↑')}${key('↓')}`, t('MOVER')),
      item(`${key('←')}${key('→')}`, t('GIRAR')),
      item(key(t('arrastrar')), t('MIRAR')),
      item(key('E'), t('ROBAR (mantén)')),
      item(key('Q'), t('HABILIDAD')),
      item(key('F'), t('LANZAR')),
      item(key('Esc'), t('MENÚ')),
    ].join('')
  }
  return [
    item(`${key('W')}${key('A')}${key('S')}${key('D')} / ${key('←')}${key('↑')}${key('↓')}${key('→')}`, t('MOVER')),
    item(key('E'), t('ROBAR (mantén)')),
    item(key('Q'), t('HABILIDAD')),
    item(key('Z'), t('ZOOM')),
    item(key('F'), t('LANZAR')),
    item(key('M'), t('SILENCIO')),
    item(key('Esc'), t('MENÚ')),
  ].join('')
}

/** Teclas de habilidad: Q, y en el mando de la tele Menú, los botones de colores y Play/Pausa. */
const ABILITY_KEYS = new Set(['KeyQ', 'ContextMenu', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'MediaPlayPause'])

declare global {
  interface Window {
    /** Lo llama la app Android al pulsar Atrás: true si el juego lo gestionó, false para cerrar la app. */
    tvBack?: () => boolean
  }
}
/** Más rayos = el cono recorta mejor las esquinas de las paredes (con pocos, el triángulo entre dos rayos las atraviesa). */
const RAYS = LITE ? 48 : 96
const WALL_H = VIEW3D ? 3 : 1.2 // en primera y tercera persona las paredes llegan por encima de la vista
const CONE = { idle: 0xffe066, inside: 0xff9f1a, alert: 0xff2d2d } as const

/** Muebles que el jugador puede empujar como las sillas: plantas y el dispensador de agua. */
const isPushable = (f: Furniture): boolean => f.kind === 'plant' || f.kind === 'cooler'
const SOLID: readonly Box[] = [...WALLS, ...FURNITURE.filter((f) => !isPushable(f)).map((f) => f.box)]
const SIGHT: readonly Box[] = [...WALLS, ...FURNITURE.filter((f) => f.sight).map((f) => f.box)]

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Falta el elemento ${selector}`)
  return found
}

// ---------- Render ----------

const canvas = el<HTMLCanvasElement>('#game')
// Muchos televisores Android solo dan WebGL 1: Three.js r162 es la última que trae el renderizador para eso.
const probe = document.createElement('canvas').getContext('webgl2')
const hasWebGL2 = probe !== null
probe?.getExtension('WEBGL_lose_context')?.loseContext() // el sondeo no debe gastar uno de los pocos contextos del navegador
const renderer = new (hasWebGL2 ? THREE.WebGLRenderer : THREE.WebGL1Renderer)({ canvas, antialias: !LITE && !PIXEL, alpha: true })
const pixelPass = PIXEL ? new PixelPass(renderer) : undefined
renderer.shadowMap.enabled = !LITE
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.shadowMap.autoUpdate = false // las sombras se redibujan una de cada dos veces (ver frame)

// ?modelos=nuevos pone a todos los personajes (menos el protagonista) los modelos de Quaternius; sin el parámetro, las figuras de siempre.
const newModels = new URLSearchParams(location.search).get('modelos') === 'nuevos'
const figures = new Map(
  await Promise.all(
    CHARACTERS.map(async (c) => {
      const model = newModels ? await loadPersonFigure(c.look, 1.5) : undefined
      return [c.id, model ?? buildFigure(c.look)] as const
    }),
  ),
)
const figureOf = (c: Character): THREE.Group => {
  const fig = figures.get(c.id)
  if (!fig) throw new Error(`Sin figura para ${c.id}`)
  return fig
}
for (const c of CHARACTERS) if (isThief(c)) setMask(figureOf(c), true) // el antifaz no se quita nunca

/** Retrato feliz del personaje para el menú: foto generada con IA (scripts/portraits.ts), la misma persona de su foto de fichaje. */
const portraitSrc = (c: Character): string => c.portrait ?? `/portraits/${c.id}.jpg`

const scene = new THREE.Scene()
if (!LITE) scene.add(fx)
// En la tele (GPU débil) el fondo es un color opaco: sin degradado ni viñeta de CSS que componer encima del canvas.
if (LITE || HORROR) {
  scene.background = new THREE.Color(HORROR ? 0x010102 : 0x15161c)
  document.getElementById('vignette')?.remove()
}
// Sin fondo propio: el canvas es transparente y detrás va el degradado de la página (ver index.html).
scene.add(HORROR ? new THREE.HemisphereLight(0x6a7a9c, 0x14141c, 0.4) : new THREE.HemisphereLight(0xfff6ea, 0x7f8399, 1.7)) // cielo cálido, rebote frío
const sun = new THREE.DirectionalLight(0xfff2dd, HORROR ? 0 : 2)
sun.position.set(MAP.w / 2 - 10, 26, MAP.d / 2 + 9)
sun.target.position.set(MAP.w / 2, 0, MAP.d / 2)
sun.castShadow = !LITE && !HORROR
sun.shadow.mapSize.setScalar(2048)
sun.shadow.normalBias = 0.03
sun.shadow.bias = -0.0004
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 80 })
scene.add(sun, sun.target)

const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200)
const fpsCamera = new THREE.PerspectiveCamera(75, 1, 0.05, 200)
fpsCamera.rotation.order = 'YXZ'
let camera: THREE.Camera = VIEW3D ? fpsCamera : ortho

/** Zoom de la cámara compartida: 1 con un jugador; con dos se aleja lo justo para que quepan. */
let zoom = 1

/** Alto de la vista (en metros) con un solo jugador. */
function baseView(): number {
  // Celular en horizontal: pantalla baja, se acerca para que las figuras no queden diminutas.
  const base = innerHeight < 500 ? VIEW_SHORT : VIEW
  return Math.max(base, MIN_VIEW_WIDTH / (innerWidth / innerHeight))
}

function applyView(): void {
  const aspect = innerWidth / innerHeight
  fpsCamera.aspect = aspect
  fpsCamera.updateProjectionMatrix()
  if (VIEW3D) return
  const view = baseView() * zoom
  ortho.left = (-view * aspect) / 2
  ortho.right = (view * aspect) / 2
  ortho.top = view / 2
  ortho.bottom = -view / 2
  ortho.updateProjectionMatrix()
}

function resize(): void {
  applyView()
  renderer.setPixelRatio(LITE || PIXEL ? 1 : Math.min(devicePixelRatio, 1.5)) // la GPU de la tele no da para 1080p
  renderer.setSize(innerWidth, innerHeight, false)
  pixelPass?.setSize(innerWidth, innerHeight)
}
addEventListener('resize', resize)
resize()

/** Altura de la cámara sobre el suelo con un desplazamiento horizontal de 15 + 15: 12,25 daba 30° de inclinación, 17,8 da 40° (más vista desde arriba). */
const CAMERA_HEIGHT = 17.8

/** Cuartos de vuelta de la cámara alrededor del personaje. El nivel 1 mira desde (+x, +z); cada nivel cambia de lado. */
let viewTurns = 0
/** Orden de los lados por nivel: 1 como siempre, 2 desde la puerta de entrada (esquina opuesta), luego los otros dos. */
const VIEW_ORDER = [0, 2, 1, 3] as const

/** Gira un vector del plano `turns` cuartos de vuelta, igual que la cámara. */
function rotateView(x: number, z: number, turns: number = viewTurns): Pt {
  let p: Pt = { x, z }
  for (let i = 0; i < turns; i++) p = { x: -p.z, z: p.x }
  return p
}

/** Cambia el lado desde el que mira la cámara y gira el radar para que siga coincidiendo con la vista. */
function setViewTurns(turns: number): void {
  viewTurns = turns
  dom.radar.style.rotate = `${45 - 90 * turns}deg`
}

function lookAt(x: number, z: number): void {
  if (VIEW3D) {
    // Fuera de partida (menú) se ve el mapa desde arriba.
    fpsCamera.position.set(x, 26, z + 20)
    fpsCamera.lookAt(x, 0, z)
    return
  }
  const offset = rotateView(15, 15)
  camera.position.set(x + offset.x, CAMERA_HEIGHT, z + offset.z)
  camera.lookAt(x, 0, z)
}

/**
 * Primera persona: hacia dónde mira el jugador (yaw 0 mira hacia -z; pitch positivo mira arriba). Al soltar el ratón o
 * el dedo la vista vuelve sola al horizonte, así el trackpad no la deja torcida.
 */
let yaw = 0
let pitch = 0
let lookHeld = false
let lastLookAt = 0
/** Francotirador: con la mira puesta la vista pasa a primera persona con zoom, sea cual sea la vista del juego. */
let scoped = false
let ammo = 0
const NORMAL_FOV = 75
const SCOPE_FOV = 16
/** Velocidad al caminar con la mira puesta. */
const SCOPE_MOVE = 0.35
/** Sensibilidad mínima con la mira (1 = la normal): con el zoom completo sería demasiado lenta. */
const SCOPE_SENS = 0.5
/** Ayuda de puntería: ángulo (radianes) alrededor de la retícula en el que un vigilante cuenta como apuntado. */
const ASSIST_ANGLE = 0.03
const AIM_HEIGHT = 1
/** Mirar arriba: en tercera persona la cámara baja con la vista, así que se limita para que no entre en el suelo. */
const MAX_PITCH = TPS ? 0.35 : 0.9
const MIN_PITCH = -0.9
/** Tercera persona sobre el hombro: distancia detrás del personaje, desvío a su derecha y altura de su cabeza. */
const TPS_DISTANCE = 3.2
const TPS_SHOULDER = 0.7
const TPS_HEAD = 1.55
const TPS_WALL_GAP = 0.3
const RECENTER_AFTER_MS = 800
const RECENTER_RATE = 4
const EYE_HEIGHT = 1.5
const LOOK_SPEED = 0.004
/** Giro con el dedo en el celular, en radianes por píxel. */
const TOUCH_LOOK = 0.006
/** Giro con las flechas ← →, en radianes por segundo. */
const KEY_TURN = 2.2
/** En primera persona las flechas ← → giran; A y D se desplazan de lado. */
const RIGHT_KEYS = VIEW3D ? ['KeyD'] : ['KeyD', 'ArrowRight']
const LEFT_KEYS = VIEW3D ? ['KeyA'] : ['KeyA', 'ArrowLeft']

function lookBy(dYaw: number, dPitch: number): void {
  const k = Math.max(SCOPE_SENS, fpsCamera.fov / NORMAL_FOV) // con zoom la mirada se mueve menos
  yaw += dYaw * k
  pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch + dPitch * k))
  lastLookAt = performance.now()
}

function eyes(x: number, z: number, dt: number): void {
  if (!scoped && !lookHeld && performance.now() - lastLookAt > RECENTER_AFTER_MS) pitch *= Math.max(0, 1 - dt * RECENTER_RATE)
  if (TPS && !scoped) {
    // La cámara se coloca detrás y a la derecha de la cabeza, y se acerca si una pared se interpone.
    const back = Math.cos(pitch) * TPS_DISTANCE
    const ox = Math.sin(yaw) * back + Math.cos(yaw) * TPS_SHOULDER
    const oz = Math.cos(yaw) * back - Math.sin(yaw) * TPS_SHOULDER
    const len = Math.hypot(ox, oz)
    const free = rayDistance(x, z, ox / len, oz / len, len + TPS_WALL_GAP, WALLS) - TPS_WALL_GAP
    const k = Math.max(0.15, Math.min(1, free / len))
    fpsCamera.position.set(x + ox * k, Math.max(0.3, TPS_HEAD - Math.sin(pitch) * TPS_DISTANCE * k), z + oz * k)
  } else {
    fpsCamera.position.set(x, EYE_HEIGHT, z)
  }
  fpsCamera.rotation.set(pitch, yaw, 0)
  dom.radar.style.rotate = `${(yaw * 180) / Math.PI}deg` // el radar gira para que "arriba" sea hacia donde se mira
}

// Un clic con la partida en marcha captura el ratón; Esc lo libera (y abre el menú). Solo si se mira con el ratón: vista 3D o mira del francotirador.
// Si el navegador no deja capturarlo, se mira arrastrando con el botón pulsado.
document.addEventListener('click', () => {
  if (phase !== 'playing' || !(VIEW3D || scoped) || document.pointerLockElement) return
  Promise.resolve(canvas.requestPointerLock()).catch((err: unknown) => console.warn('Sin captura de ratón: se mira arrastrando', err))
})
document.addEventListener('mousemove', (e) => {
  if (!(VIEW3D || scoped) || (!scoped && document.pointerLockElement !== canvas && e.buttons !== 1)) return
  lookBy(-e.movementX * LOOK_SPEED, -e.movementY * LOOK_SPEED)
})
// Celular: un dedo arrastrando fuera de la palanca y los botones gira la vista.
let lookId: number | undefined
let lookX = 0
let lookY = 0
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || phase !== 'playing' || !(VIEW3D || scoped) || lookId !== undefined) return
  if (e.target instanceof Element && e.target.closest('button, #stick')) return
  lookId = e.pointerId
  lookX = e.clientX
  lookY = e.clientY
  lookHeld = true
})
document.addEventListener('pointermove', (e) => {
  if (e.pointerId !== lookId) return
  lookBy(-(e.clientX - lookX) * TOUCH_LOOK, (lookY - e.clientY) * TOUCH_LOOK)
  lookX = e.clientX
  lookY = e.clientY
})
for (const type of ['pointerup', 'pointercancel'] as const) {
  document.addEventListener(type, (e) => {
    if (e.pointerId !== lookId) return
    lookId = undefined
    lookHeld = false
  })
}

// Francotirador: clic derecho mantenido apunta, clic izquierdo dispara.
document.addEventListener('mousedown', (e) => {
  if (phase !== 'playing' || !sniperOf(player)) return
  if (e.target instanceof Element && e.target.closest('button')) return
  if (e.button === 2) setScope(true)
  else if (e.button === 0) {
    if (scoped) lockMouse()
    fireSniper()
  }
})
document.addEventListener('mouseup', (e) => {
  if (e.button === 2) setScope(false)
})
document.addEventListener('contextmenu', (e) => {
  if (sniperOf(player)) e.preventDefault()
})

function sniperOf(p: Player): { readonly shots: number; readonly seconds: number } | undefined {
  const effect = p.char.ability.effect
  return effect?.kind === 'sniper' ? effect : undefined
}

/** Pone o quita la mira. Siempre pasa a primera persona; en la vista cenital apunta hacia donde mira el personaje. */
function setScope(on: boolean): void {
  if (on === scoped) return
  if (on && (phase !== 'playing' || !sniperOf(player))) return
  scoped = on
  dom.scope.classList.toggle('hidden', !on)
  dom.fireBtn.classList.toggle('hidden', !on)
  if (on) lockMouse()
  if (VIEW3D) return
  pitch = 0
  if (on) {
    yaw = Math.atan2(-Math.cos(player.dir), -Math.sin(player.dir))
  } else {
    setViewTurns(viewTurns) // el radar vuelve a girar con la cámara cenital
    if (document.pointerLockElement) document.exitPointerLock()
  }
}

/** Captura el ratón para apuntar sin que el cursor llegue al borde de la pantalla. */
function lockMouse(): void {
  if (document.pointerLockElement) return
  Promise.resolve(canvas.requestPointerLock()).catch((err: unknown) => console.warn('Sin captura de ratón: se apunta igual moviéndolo', err))
}

/** Mallas del mundo contra las que chocan las balas (paredes y muebles, ya fundidos). */
const shootables: THREE.Object3D[] = []
const raycaster = new THREE.Raycaster()
const CENTER = new THREE.Vector2(0, 0)

/** Dispara por el centro de la mira: si da a un vigilante, lo deja ciego; las paredes y muebles paran la bala. */
function fireSniper(): void {
  const gun = sniperOf(player)
  if (!gun || !scoped || phase !== 'playing') return
  if (ammo <= 0) return notify(t('Sin balas'))
  ammo--
  sfx.shot()
  pitch = Math.min(MAX_PITCH, pitch + 0.03) // retroceso
  lastLookAt = performance.now()
  const aim = aimAt()
  if (aim.point) burstSparks(aim.point)
  if (!aim.npc || !aim.point) return
  // Ciego: su alcance de visión queda en cero (blindK 0) hasta que pasa el tiempo.
  Object.assign(aim.npc, { blindT: gun.seconds, blindK: 0 })
  floatText(aim.point, t('¡CIEGO!'))
}

const AIM_POINT = new THREE.Vector3()
const aimOwner = (obj: THREE.Object3D, n: Npc): boolean => {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) if (o === n.fig) return true
  return false
}

/**
 * Qué hay bajo la retícula: el vigilante al que apunta, o el punto donde chocaría la bala. Con ayuda: un vigilante
 * muy cerca de la retícula (ASSIST_ANGLE) cuenta como apuntado si no hay pared entre él y el jugador.
 */
function aimAt(): { readonly npc?: Npc; readonly point?: THREE.Vector3 } {
  scene.updateMatrixWorld()
  raycaster.setFromCamera(CENTER, fpsCamera)
  const { origin, direction } = raycaster.ray
  const alive = npcs.filter((n) => n.fig.visible)
  const hit = raycaster.intersectObjects([...shootables, ...alive.map((n) => n.fig)], true)[0]
  const direct = hit ? alive.find((n) => aimOwner(hit.object, n)) : undefined
  if (direct) return { npc: direct, point: hit?.point }
  let best: { readonly npc: Npc; readonly angle: number } | undefined
  const aim = direction.clone()
  for (const n of alive) {
    AIM_POINT.set(n.x, AIM_HEIGHT, n.z).sub(origin)
    const angle = AIM_POINT.angleTo(aim)
    if (angle >= ASSIST_ANGLE || (best && angle >= best.angle)) continue
    const dist = AIM_POINT.length()
    raycaster.set(origin, AIM_POINT.normalize())
    raycaster.far = dist
    const blocked = raycaster.intersectObjects(shootables, false).length > 0
    raycaster.far = Infinity
    if (!blocked) best = { npc: n, angle }
  }
  return best ? { npc: best.npc, point: new THREE.Vector3(best.npc.x, AIM_HEIGHT, best.npc.z) } : { point: hit?.point }
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1)

// El mundo fijo (suelos, paredes, muebles) se arma pieza a pieza y se funde al final en dos mallas.
const floorParts: THREE.Mesh[] = []
const solidParts: THREE.Mesh[] = []

function addBox(b: Box, h: number, color: number, y = 0, into: THREE.Mesh[] = solidParts): void {
  const mesh = new THREE.Mesh(UNIT_BOX, surface(color, 0.8))
  mesh.scale.set(b.maxX - b.minX, h, b.maxZ - b.minZ)
  mesh.position.set((b.minX + b.maxX) / 2, y + h / 2, (b.minZ + b.maxZ) / 2)
  into.push(mesh)
}

for (const room of ROOMS) addBox(room.box, 0.02, room.color, -0.02, floorParts)
for (const wall of WALLS) addBox(wall, WALL_H, 0xe8e4da)
const UNIT_CYLINDER = new THREE.CylinderGeometry(0.5, 0.5, 1, LITE ? 8 : 16)

function addDetail(geo: THREE.BufferGeometry, color: number, size: readonly [number, number, number], at: readonly [number, number, number]): void {
  const mesh = new THREE.Mesh(geo, surface(color, 0.6))
  mesh.scale.set(...size)
  mesh.position.set(...at)
  solidParts.push(mesh)
}

for (const f of FURNITURE) {
  if (isPushable(f)) continue
  addBox(f.box, f.h, f.color)
  const fx = (f.box.minX + f.box.maxX) / 2
  const fz = (f.box.minZ + f.box.maxZ) / 2
  if (f.kind === 'cooler') {
    addDetail(UNIT_CYLINDER, 0x6ec6ff, [0.34, 0.45, 0.34], [fx, f.h + 0.225, fz])
  } else if (f.kind === 'copier') {
    addDetail(UNIT_BOX, 0x3a3d44, [1.45, 0.08, 1.05], [fx, f.h + 0.04, fz]) // tapa
    addDetail(UNIT_BOX, 0x22252b, [0.4, 0.06, 0.25], [fx + 0.4, f.h + 0.11, fz - 0.3]) // panel
    addDetail(UNIT_BOX, 0xf5f5f5, [0.5, 0.04, 0.7], [f.box.minX - 0.25, f.h * 0.6, fz]) // bandeja con papel
  }
}
// Utilería: monitores y detalles de escritorio, alfombras, ventanas, pared... (src/props.ts)
addOffice(solidParts, floorParts, scene)

const carpet = PIXEL ? undefined : { map: carpetTexture(), metersPerTile: 1 } // en pixel art los suelos van lisos
for (const [parts, casts, texture] of [[floorParts, false, carpet], [solidParts, true, undefined]] as const) {
  const world = mergeColored(parts as THREE.Mesh<THREE.BufferGeometry, Surface>[], 0.8, texture)
  if (!world) continue
  world.castShadow = casts
  world.receiveShadow = true
  scene.add(world)
  if (casts) shootables.push(world)
}
addFixedContact(scene, FURNITURE.filter((f) => !isPushable(f)).map((f) => f.box)) // sombras de contacto de los muebles fijos

// ---------- Estado ----------

interface Npc {
  readonly char: Character
  readonly fig: THREE.Group
  readonly cone: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  readonly phase: number
  x: number
  z: number
  dir: number
  route: readonly Pt[] | undefined
  wp: number
  lure: Pt
  lureT: number
  freezeT: number
  blindT: number
  blindK: number
  seenT: number
  /** Sorpresa 0..1 al ver a alguien; anima la figura. */
  alert: number
}

interface Chair {
  readonly home: Pt
  readonly radius: number
  readonly mesh: THREE.Group
  x: number
  z: number
}

function makeChair(at: Pt & { readonly dir: number }): THREE.Group {
  const g = new THREE.Group()
  const mat = surface(0x2b2f38, 0.7)
  const part = (geo: THREE.BufferGeometry, size: readonly [number, number, number], at: readonly [number, number, number]): void => {
    const mesh = new THREE.Mesh(geo, mat)
    mesh.scale.set(...size)
    mesh.position.set(...at)
    mesh.castShadow = true
    g.add(mesh)
  }
  part(UNIT_CYLINDER, [0.5, 0.05, 0.5], [0, 0.03, 0]) // base
  part(UNIT_CYLINDER, [0.07, 0.4, 0.07], [0, 0.25, 0])
  part(UNIT_BOX, [0.46, 0.08, 0.46], [0, 0.47, 0])
  part(UNIT_BOX, [0.07, 0.5, 0.44], [-0.21, 0.76, 0]) // espaldar: mira hacia +x
  bakeChildren(g, 0.7)
  g.position.set(at.x, 0, at.z)
  g.rotation.y = -at.dir
  scene.add(g)
  return g
}

/** Planta o dispensador que se mueve al empujarlo: mismo trato que una silla. */
function makeProp(f: Furniture): Chair {
  const g = new THREE.Group()
  const piece = (geo: THREE.BufferGeometry, color: number, size: readonly [number, number, number], at: readonly [number, number, number]): void => {
    const mesh = new THREE.Mesh(geo, surface(color, 0.8))
    mesh.scale.set(...size)
    mesh.position.set(...at)
    g.add(mesh)
  }
  const w = f.box.maxX - f.box.minX
  const d = f.box.maxZ - f.box.minZ
  piece(UNIT_BOX, f.color, [w, f.h, d], [0, f.h / 2, 0])
  if (f.kind === 'plant') {
    const bits: THREE.Mesh[] = []
    addPlant(bits, 0, 0, f.h)
    g.add(...bits)
  } else piece(UNIT_CYLINDER, 0x6ec6ff, [0.34, 0.45, 0.34], [0, f.h + 0.225, 0])
  bakeChildren(g, 0.8)
  const home = { x: (f.box.minX + f.box.maxX) / 2, z: (f.box.minZ + f.box.maxZ) / 2 }
  g.position.set(home.x, 0, home.z)
  scene.add(g)
  return { home, radius: Math.max(w, d) / 2, mesh: g, ...home }
}

const chairs: readonly Chair[] = [
  ...CHAIRS.map((c) => ({ home: c, radius: CHAIR_R, mesh: makeChair(c), x: c.x, z: c.z })),
  ...FURNITURE.filter(isPushable).map(makeProp),
]

/** Objeto robable en su sitio fijo de la oficina. */
interface Item {
  readonly level: number
  readonly index: number
  /** Posición: cambia al empezar una partida nueva (el reparto es al azar). */
  x: number
  y: number
  z: number
  turn: number
  readonly mesh: THREE.Group
  readonly marker: THREE.Mesh
  /** Objeto extra del modo de dos jugadores: no forma parte del progreso guardado. */
  readonly extra?: boolean
}

/** Los objetos reales son diminutos desde la cámara: se agrandan para que se note cuándo faltan. */
const OBJECT_SCALE = 1.5
const MARKER_GEO = new THREE.OctahedronGeometry(0.16)
const MARKER_MAT = new THREE.MeshBasicMaterial({ color: 0xffd400 })
const partMats = new Map<number, Surface>()

function buildItem(o: OfficeObject, extra = false): Item {
  const kind = LEVELS[o.level - 1]
  if (!kind) throw new Error(`Objeto sin nivel: ${o.level}`)
  const mesh = new THREE.Group()
  for (const part of kind.parts) {
    let mat = partMats.get(part.color)
    if (!mat) partMats.set(part.color, mat = surface(part.color, 0.5))
    const piece = new THREE.Mesh(part.shape === 'box' ? UNIT_BOX : UNIT_CYLINDER, mat)
    piece.scale.set(...part.size)
    piece.position.set(...part.at)
    piece.castShadow = true
    mesh.add(piece)
  }
  bakeChildren(mesh, 0.5)
  const marker = new THREE.Mesh(MARKER_GEO, MARKER_MAT)
  marker.position.y = 1.1 / OBJECT_SCALE
  mesh.add(marker)
  mesh.scale.setScalar(OBJECT_SCALE)
  mesh.position.set(o.x, o.y, o.z)
  mesh.rotation.y = o.turn
  scene.add(mesh)
  return { ...o, mesh, marker, ...(extra ? { extra } : {}) }
}

const objects: readonly Item[] = OBJECTS.map((o) => buildItem(o))

/** Cambia de sitio los objetos: los mismos y con los mismos índices (lo que guarda el servidor), pero en otros escritorios. */
function relayout(rand?: () => number): void {
  const next = randomLayout(rand)
  for (const item of objects) {
    const spot = next.find((o) => o.level === item.level && o.index === item.index)
    if (spot) Object.assign(item, { x: spot.x, y: spot.y, z: spot.z, turn: spot.turn })
  }
}
relayout() // cada vez que se abre el juego, el reparto es distinto

/** Objetos recién robados, con los segundos que llevan desapareciendo. */
const vanishing = new Map<Item, number>()
const fxPoint = new THREE.Vector3()
const SHAKE_SECONDS = 0.35
let shakeT = 0

/** Texto que sube y se desvanece sobre un punto del mundo (CSS: float-up). */
function floatText(world: THREE.Vector3, text: string): void {
  const p = world.clone().project(camera)
  const label = document.createElement('div')
  label.className = 'float-up ink pointer-events-none fixed z-30 text-3xl text-yellow-300'
  label.style.left = `${((p.x + 1) / 2) * innerWidth}px`
  label.style.top = `${((1 - p.y) / 2) * innerHeight}px`
  label.textContent = text
  label.addEventListener('animationend', () => label.remove())
  setTimeout(() => label.remove(), 1500) // por si el navegador no llega a emitir animationend
  document.body.appendChild(label)
}
const VANISH_SECONDS = 0.4

function makeCone(): Npc['cone'] {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((RAYS + 2) * 3), 3))
  const index: number[] = []
  for (let i = 1; i <= RAYS; i++) index.push(0, i, i + 1)
  geo.setIndex(index)
  const cone = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color: CONE.idle, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide,
  }))
  cone.frustumCulled = false
  cone.visible = false
  scene.add(cone)
  return cone
}

// El protagonista (el art toy) solo se juega: no se sienta en la oficina como vigilante.
const allNpcs: readonly Npc[] = CHARACTERS.filter((c) => !isThief(c)).map((char, i) => {
  const fig = figureOf(char)
  scene.add(fig)
  return {
    char, fig, cone: makeCone(), phase: i * 1.7,
    x: char.home.x, z: char.home.z, dir: char.home.dir,
    route: undefined, wp: 0, lure: CONFERENCE, lureT: 0, freezeT: 0, blindT: 0, blindK: 1, seenT: 0, alert: 0,
  }
})

// Sombras de contacto de lo que se mueve: figuras, sillas, plantas y dispensadores (una sola malla).
const updateContact = createMovingContact(scene, [
  ...[...figures.values()].map((obj) => ({ obj, radius: 0.55 })),
  ...chairs.map((c) => ({ obj: c.mesh, radius: c.radius + 0.25 })),
])

/** `stride` es la fase del paso mientras camina; sin ella la figura queda quieta. */
function place(fig: THREE.Group, x: number, z: number, dir: number, stride?: number): void {
  fig.position.set(x, stride === undefined ? 0 : Math.abs(Math.sin(stride)) * 0.05, z)
  fig.rotation.y = -dir
  swingLimbs(fig, stride === undefined ? 0 : Math.sin(stride) * 0.6, stride === undefined ? 0 : Math.cos(stride))
  fig.scale.y = baseScale(fig) // restablece la respiración de `idleFigure`
}
// La figura del protagonista está en escena solo mientras se juega con él.
for (const c of CHARACTERS) {
  if (!isThief(c)) continue
  const fig = figureOf(c)
  fig.visible = false
  scene.add(fig)
}
for (const n of allNpcs) place(n.fig, n.x, n.z, n.dir)

/** Gota de sudor: se dibuja una vez y la comparten los dos jugadores. */
const sweatTexture = ((): THREE.CanvasTexture => {
  const art = document.createElement('canvas')
  art.width = 64
  art.height = 96
  const ctx = art.getContext('2d')
  if (!ctx) throw new Error('Sin contexto 2D para la gotita')
  const fill = ctx.createLinearGradient(0, 8, 0, 90)
  fill.addColorStop(0, '#9be4ff')
  fill.addColorStop(1, '#1f9be0')
  ctx.beginPath()
  ctx.moveTo(32, 6)
  ctx.bezierCurveTo(40, 30, 56, 50, 56, 68)
  ctx.arc(32, 68, 24, 0, Math.PI, false)
  ctx.bezierCurveTo(8, 50, 24, 30, 32, 6)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = 5
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#111'
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.beginPath()
  ctx.ellipse(22, 66, 5, 10, 0.3, 0, Math.PI * 2)
  ctx.fill()
  return new THREE.CanvasTexture(art)
})()

/** Un jugador en la oficina: su personaje, su estado y lo que lo marca en pantalla (anillo de color y gotita de sudor). */
interface Player {
  readonly slot: 0 | 1
  readonly color: number
  char: Character
  x: number
  z: number
  dir: number
  grab: number
  cooldown: number
  cloakT: number
  dashT: number
  dashK: number
  stealing: boolean
  readonly ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  readonly sweat: THREE.Sprite
  /** Nombre sobre la cabeza, solo cuando juegan dos. */
  readonly tag: THREE.Sprite
}

function makePlayer(slot: 0 | 1, color: number, char: Character): Player {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.55, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
  )
  ring.visible = false
  scene.add(ring)
  const sweat = new THREE.Sprite(new THREE.SpriteMaterial({ map: sweatTexture, transparent: true, depthTest: false }))
  sweat.scale.set(0.55, 0.82, 1)
  sweat.renderOrder = 10
  sweat.visible = false
  scene.add(sweat)
  const art = document.createElement('canvas')
  art.width = 256
  art.height = 64
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(art), transparent: true, depthTest: false }))
  tag.scale.set(1.3, 0.325, 1)
  tag.renderOrder = 11
  tag.visible = false
  scene.add(tag)
  return { slot, color, char, x: SPAWN.x, z: SPAWN.z, dir: 0, grab: 0, cooldown: 0, cloakT: 0, dashT: 0, dashK: 1, stealing: false, ring, sweat, tag }
}

/** Escribe "J1 · Nombre" en la etiqueta del jugador, con el color de su anillo. */
function drawTag(p: Player): void {
  const map = p.tag.material.map
  const art = map?.image
  if (!(art instanceof HTMLCanvasElement)) throw new Error('Etiqueta sin lienzo')
  const ctx = art.getContext('2d')
  if (!ctx || !map) throw new Error('Sin contexto 2D para la etiqueta')
  ctx.clearRect(0, 0, art.width, art.height)
  ctx.fillStyle = 'rgba(0,0,0,0.75)'
  ctx.beginPath()
  ctx.roundRect(4, 4, art.width - 8, art.height - 8, 20)
  ctx.fill()
  ctx.font = '40px Anton, Impact, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = `#${p.color.toString(16).padStart(6, '0')}`
  ctx.fillText(`J${p.slot + 1} · ${p.char.name.toUpperCase()}`, art.width / 2, art.height / 2 + 2)
  map.needsUpdate = true
}

type Phase = 'menu' | 'playing' | 'won' | 'busted'

let phase: Phase = 'menu'
/** Jugador del art toy; sin él se juega la demo, que no se guarda. */
let account: Account | undefined
let progress: Progress = FRESH
const demoCounts = (): readonly number[] => DEMO_COUNTS
let counts: readonly number[] = demoCounts()
let level = 1
let cfg: LevelConfig = levelConfig(1)
let npcs: Npc[] = []
let items: Item[] = []
let total = 0
let timeLeft = LEVEL_SECONDS
let clock = 0
let closeUp = loadCloseUp()
/** Objetos extra de esta partida (solo con dos jugadores), cuántos faltan y el último robo del nivel retenido hasta completarlos. */
let extraItems: Item[] = []
let extrasLeft = 0
let heldBase: Item | undefined
const firstChar = CHARACTERS[0] ?? (() => { throw new Error('Sin personajes') })()
/** Jugador 1 (anillo verde) y jugador 2 (anillo celeste). */
const players: readonly [Player, Player] = [makePlayer(0, 0x39ff88, firstChar), makePlayer(1, 0x4dd2ff, firstChar)]
const player = players[0]
/** Quienes juegan el nivel en curso: solo el jugador 1, o los dos si hay dos celulares conectados. */
let crew: readonly Player[] = [player]

// ---------- Linterna (modo terror) ----------

interface Torch {
  readonly beam: THREE.SpotLight
  readonly halo: THREE.PointLight
  readonly body: THREE.Mesh
}
/** Una linterna por jugador: foco que alumbra hacia donde mira, un resplandor mínimo alrededor y el cuerpo de la linterna en la mano. */
const torches: readonly Torch[] = HORROR
  ? players.map(() => {
      const beam = new THREE.SpotLight(0xfff0cc, 320, 15, 0.5, 0.75, 1.3)
      beam.castShadow = !LITE
      beam.shadow.mapSize.setScalar(1024)
      beam.shadow.bias = -0.002
      const halo = new THREE.PointLight(0x8a93b8, 6, 4, 2)
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.3, 8).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd9d6c8 }))
      scene.add(beam, beam.target, halo, body)
      return { beam, halo, body }
    })
  : []

/** Coloca cada linterna en la mano de su jugador, apuntando hacia donde mira, y apaga la de quien no juega. */
function updateTorches(): void {
  players.forEach((p, i) => {
    const torch = torches[i]
    if (!torch) return
    const on = phase === 'playing' && crew.includes(p)
    torch.beam.visible = on
    torch.halo.visible = on
    torch.body.visible = on
    if (!on) return
    const cos = Math.cos(p.dir)
    const sin = Math.sin(p.dir)
    // Un leve bamboleo, como una mano que camina.
    const sway = Math.sin(clock * 2.3 + i) * 0.12
    torch.body.position.set(p.x + cos * 0.45 - sin * 0.25, 0.85, p.z + sin * 0.45 + cos * 0.25)
    torch.body.rotation.y = -p.dir
    torch.beam.position.copy(torch.body.position)
    torch.beam.target.position.set(p.x + Math.cos(p.dir + sway * 0.4) * 4.5, 0, p.z + Math.sin(p.dir + sway * 0.4) * 4.5)
    torch.halo.position.set(p.x, 1.2, p.z)
  })
}

// ---------- Sonido ----------

let audio: AudioContext | undefined
let muted = loadMuted()

function tone(freq: number, start: number, seconds: number, type: OscillatorType = 'square', volume = 0.07): void {
  if (!audio || muted) return
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.type = type
  osc.frequency.value = freq
  gain.gain.value = volume
  osc.connect(gain).connect(audio.destination)
  osc.start(audio.currentTime + start)
  osc.stop(audio.currentTime + start + seconds)
}

const sfx = {
  alarm: (): void => { for (let i = 0; i < 10; i++) tone(i % 2 ? 660 : 880, i * 0.18, 0.16) },
  pick: (): void => { tone(880, 0, 0.08, 'sine', 0.12); tone(1320, 0.08, 0.12, 'sine', 0.12) },
  win: (): void => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.18, 'triangle', 0.12)) },
  ability: (): void => tone(330, 0, 0.15, 'sawtooth', 0.06),
  shot: (): void => { tone(140, 0, 0.12, 'sawtooth', 0.12); tone(60, 0.02, 0.2, 'square', 0.08) },
  spot: (): void => { tone(1100, 0, 0.07, 'square', 0.09); tone(1100, 0.1, 0.07, 'square', 0.09) },
}

/** Volumen de la música de suspenso; se crea al primer robo y queda sonando en silencio. */
let suspense: GainNode | undefined
let pulseRate: AudioParam | undefined

/** Bajo que alterna dos notas a un semitono, con pulso. Suena solo mientras se roba. */
function makeSuspense(ctx: AudioContext): GainNode {
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(ctx.destination)
  const pulse = ctx.createGain()
  pulse.gain.value = 0.5
  pulse.connect(master)
  const lfo = (type: OscillatorType, hz: number, depth: number, target: AudioParam): OscillatorNode => {
    const osc = ctx.createOscillator()
    const amount = ctx.createGain()
    osc.type = type
    osc.frequency.value = hz
    amount.gain.value = depth
    osc.connect(amount).connect(target)
    osc.start()
    return osc
  }
  pulseRate = lfo('sine', 6, 0.5, pulse.gain).frequency // pulso: se acelera al acabarse el tiempo
  for (const [type, hz, volume] of [['triangle', 84.86, 1], ['sawtooth', 169.72, 0.12]] as const) {
    const voice = ctx.createOscillator()
    const level = ctx.createGain()
    voice.type = type
    voice.frequency.value = hz
    level.gain.value = volume
    voice.connect(level).connect(pulse)
    voice.start()
    lfo('square', 1.5, hz * 0.029, voice.frequency) // mi ↔ fa
  }
  return master
}

/** Volumen de la música del modo terror; solo existe con ?modo=terror. */
let dread: GainNode | undefined
const DREAD_VOLUME = 0.045

/** Zumbido grave que late despacio, un silbido agudo que vibra desafinado y, de vez en cuando, un crujido lejano. Muy tenue. */
function makeDread(ctx: AudioContext): GainNode {
  const master = ctx.createGain()
  master.gain.value = 0
  master.connect(ctx.destination)
  const low = ctx.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 220
  low.connect(master)
  for (const hz of [49, 49.7, 73.4]) {
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = hz
    osc.connect(low)
    osc.start()
  }
  const sweep = ctx.createOscillator()
  const sweepDepth = ctx.createGain()
  sweep.frequency.value = 0.07
  sweepDepth.gain.value = 110
  sweep.connect(sweepDepth).connect(low.frequency)
  sweep.start()
  // Silbido agudo: dos senos a un tritono con vibrato lento.
  const whistle = ctx.createGain()
  whistle.gain.value = 0.05
  whistle.connect(master)
  for (const hz of [1318, 1864]) {
    const osc = ctx.createOscillator()
    const vibrato = ctx.createOscillator()
    const vibratoDepth = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = hz
    vibrato.frequency.value = 0.31
    vibratoDepth.gain.value = hz * 0.012
    vibrato.connect(vibratoDepth).connect(osc.frequency)
    osc.connect(whistle)
    osc.start()
    vibrato.start()
  }
  const breath = ctx.createOscillator()
  const breathDepth = ctx.createGain()
  breath.frequency.value = 0.09
  breathDepth.gain.value = 0.045
  breath.connect(breathDepth).connect(whistle.gain)
  breath.start()
  const creak = (): void => {
    if (!muted) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(140, ctx.currentTime)
      osc.frequency.exponentialRampToValueAtTime(55, ctx.currentTime + 1.6)
      gain.gain.setValueAtTime(0.0001, ctx.currentTime)
      gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.4)
      gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 1.6)
      osc.connect(low)
      low.connect(master)
      osc.connect(gain).connect(master)
      osc.start()
      osc.stop(ctx.currentTime + 1.7)
    }
    setTimeout(creak, 9000 + Math.random() * 14000)
  }
  setTimeout(creak, 6000)
  return master
}

/** Pone o quita la música del modo terror según el silencio. */
function syncDread(): void {
  if (!HORROR || !audio) return
  dread ??= makeDread(audio)
  dread.gain.setTargetAtTime(muted ? 0 : DREAD_VOLUME, audio.currentTime, 0.3)
}

/** Antifaz y música: puestos mientras roba, fuera en cuanto suelta. */
function setStealing(p: Player, on: boolean): void {
  p.stealing = on
  setMask(figureOf(p.char), on || isThief(p.char))
  const any = players.some((q) => q.stealing)
  if (!audio || (!any && !suspense)) return
  suspense ??= makeSuspense(audio)
  suspense.gain.setTargetAtTime(any && !muted ? 0.22 : 0, audio.currentTime, 0.04)
}

function stopStealing(): void {
  for (const p of players) setStealing(p, false)
}

const SKIP_POSTER_KEY = 'office-theft-skip-poster'

/** Recarga la partida saltando la portada: lo guardado (o borrado) del personaje propio se incorpora al arrancar. */
function reloadToMenu(): void {
  sessionStorage.setItem(SKIP_POSTER_KEY, '1')
  location.reload()
}

// ---------- Interfaz ----------

/** Aviso y barra de robo de un jugador: flotan sobre su cabeza. */
function headHtml(i: number): string {
  const color = i === 0 ? '#fde047' : '#67e8f9'
  return `
    <div id="head${i}" class="ink pointer-events-none absolute left-0 top-0 hidden flex-col items-center gap-1">
      <div class="headPrompt rounded-lg border-2 border-black px-3 py-0.5 text-2xl text-black [text-shadow:none]" style="background:${color}"></div>
      <progress class="headGrab h-3 w-28" style="accent-color:${color}" max="1" value="0"></progress>
      <div class="text-xl leading-none" style="color:${color}">▼</div>
    </div>`
}

const ui = el<HTMLDivElement>('#ui')
ui.innerHTML = `
  <div id="hud" class="hidden">
    <div id="hintArrow" class="ink pointer-events-none absolute z-10 hidden text-4xl text-yellow-300">▲</div>
    <div id="vignette" class="pointer-events-none absolute inset-0 z-10 opacity-0 transition-opacity duration-200"></div>
    <div id="threats" class="pointer-events-none absolute inset-0 z-10"></div>
    <div id="scope" class="pointer-events-none absolute inset-0 z-20 hidden bg-[radial-gradient(circle_at_center,transparent_0,transparent_34vmin,#000_34.5vmin)]">
      <div class="absolute top-1/2 left-0 h-px w-full bg-black/80"></div>
      <div class="absolute top-0 left-1/2 h-full w-px bg-black/80"></div>
      <div id="scopeDot" class="absolute top-1/2 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500"></div>
      <p id="scopeAmmo" class="ink absolute bottom-6 left-1/2 -translate-x-1/2 text-2xl tracking-widest text-yellow-300"></p>
    </div>
    <div class="sticky absolute top-4 left-3 w-44 px-3 py-2 md:top-5 md:left-4 md:w-60">
      <div class="text-[10px] tracking-widest uppercase opacity-70 md:text-xs">${t('PENDIENTES')}</div>
      <div id="mission" class="text-sm leading-tight md:text-base"></div>
      <div id="count" class="text-3xl md:text-5xl"></div>
    </div>
    <div class="absolute top-3 right-3 flex flex-col items-end gap-2 md:top-4 md:right-4">
      <div class="clock px-3 py-1 text-right">
        <div class="text-[10px] tracking-widest uppercase opacity-70 md:text-xs">${t('HORA DE SALIDA')}</div>
        <div id="timer" class="text-4xl leading-none tabular-nums md:text-6xl"></div>
      </div>
      <div id="stars" class="paper rounded px-2 py-0.5 text-xl text-amber-500 md:text-2xl"></div>
      <div class="flex gap-2">
        <button id="throwBtn" class="btn-office btn-office-warn pointer-events-auto hidden"></button>
        <button id="zoomBtn" class="btn-office pointer-events-auto">${icon('search')}${t('ZOOM')}</button>
        <button id="menuBtn" class="btn-office pointer-events-auto">${t('MENÚ')}</button>
      </div>
    </div>
    <div id="legend" class="paper pointer-events-none absolute bottom-2 left-1/2 flex max-w-[68vw] -translate-x-1/2 flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded px-3 py-1.5 text-xs text-slate-700 pointer-coarse:hidden md:text-sm">${legendHtml()}</div>
    <canvas id="radar" width="192" height="90" class="absolute bottom-16 left-10 rotate-45 rounded border-2 border-white/80 bg-[#1d3f6e]/90 shadow-lg pointer-coarse:top-24 pointer-coarse:bottom-auto pointer-coarse:left-0 pointer-coarse:scale-50"></canvas>
    <div id="abilityBox" class="paper pointer-events-auto absolute right-4 bottom-4 cursor-pointer touch-none rounded px-3 py-2 text-right pointer-coarse:bottom-36">
      <div id="abilityName" class="font-type text-sm text-blue-700 md:text-base"></div>
      <div id="abilityState" class="font-type text-2xl md:text-3xl"></div>
    </div>
    <div id="pauseBox" class="paper hidden absolute inset-x-4 top-1/3 z-30 mx-auto max-w-xl flex-col items-center gap-2 rounded py-6 text-center">
      <div id="pauseTitle" class="font-type text-3xl text-red-700 md:text-5xl"></div>
      <div id="pauseText" class="text-lg md:text-2xl"></div>
    </div>
    <div id="ability2Box" class="paper hidden absolute right-4 bottom-28 rounded px-3 py-2 text-right">
      <div id="ability2Name" class="font-type text-sm text-cyan-700"></div>
      <div id="ability2State" class="font-type text-xl"></div>
    </div>
    ${headHtml(0)}${headHtml(1)}
    <div id="touch" class="hidden pointer-coarse:block">
      <div id="stick" class="pointer-events-auto absolute bottom-6 left-6 flex size-32 touch-none items-center justify-center rounded-full border-4 border-white/50 bg-black/30">
        <div id="knob" class="size-14 rounded-full bg-white/70"></div>
      </div>
      <button id="fireBtn" class="ink pointer-events-auto absolute right-32 bottom-10 z-30 hidden size-24 touch-none rounded-full border-4 border-black bg-red-500/90 text-xl">${t('DISPARAR')}</button>
      <button id="grabBtn" class="ink pointer-events-auto absolute right-6 bottom-6 size-24 touch-none rounded-full border-4 border-black bg-yellow-400/90 text-xl">${t('ROBAR')}</button>
    </div>
  </div>
  <div id="notice" class="paper absolute top-24 left-1/2 z-20 hidden w-max max-w-[90vw] -translate-x-1/2 overflow-hidden rounded border-l-8 border-blue-600 px-4 py-2 text-left"></div>
  <div id="banner" class="pointer-events-auto absolute inset-0 hidden flex-col items-center gap-3 overflow-y-auto bg-black/55 p-4">
    <div class="m-auto flex w-full max-w-2xl flex-col items-center gap-3">
      <div id="mugshot" class="hidden h-[min(30dvh,14rem)] -rotate-2 border-4 border-white bg-white tracking-normal shadow-2xl [text-shadow:none]"></div>
      <article class="paper paper-lined w-full -rotate-1 px-5 pt-5 pb-6 text-left md:px-10">
        <header class="memo-head">${t('MEMORANDO')}</header>
        <dl class="mt-3 space-y-1 font-type text-sm md:text-base">
          <div class="memo-row"><dt>${t('PARA:')}</dt><dd id="memoTo"></dd></div>
          <div class="memo-row"><dt>${t('DE:')}</dt><dd id="memoFrom"></dd></div>
          <div class="memo-row"><dt>${t('FECHA:')}</dt><dd id="memoDate"></dd></div>
          <div class="memo-row"><dt>${t('ASUNTO:')}</dt><dd id="memoSubject" class="font-bold"></dd></div>
        </dl>
        <p id="bannerText" class="mt-4 font-type text-base leading-relaxed md:text-xl"></p>
        <p id="bannerRank" class="mt-2 font-type text-sm text-blue-700 md:text-lg"></p>
        <div class="mt-5 flex flex-wrap items-end justify-between gap-3">
          <div id="bannerHint" class="max-w-[55%] text-xs text-slate-500 md:text-sm"></div>
          <div id="bannerTitle" class="stamp text-4xl md:text-6xl"></div>
        </div>
        <button id="shareBtn" class="btn-office btn-office-primary mt-3 hidden">${t('COMPARTIR')}</button>
      </article>
    </div>
  </div>
  <dialog id="feedback" data-title="${t('Correo nuevo: Tu opinión')}" class="pointer-events-auto m-auto w-full max-w-sm mail-window p-5 backdrop:bg-black/70">
    <p class="mb-1 text-xl font-semibold text-slate-900">${t('TU OPINIÓN')}</p>
    <p class="mb-3 font-sans text-sm text-slate-600">${t('Cuéntanos qué funcionó y qué no. Lo leo todo.')}</p>
    <form id="fbForm" class="flex flex-col gap-2 font-sans">
      <div id="fbStars" class="flex justify-center gap-1 text-3xl text-amber-500"></div>
      <textarea id="fbText" required maxlength="1000" rows="4" placeholder="${t('Tu opinión')}" class="field text-base select-text"></textarea>
      <input id="fbEmail" type="email" maxlength="254" autocomplete="email" placeholder="${t('Correo (opcional, solo si quieres respuesta)')}" class="field text-base select-text" />
      <input id="fbTrap" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" class="absolute -left-[9999px]" />
      <p id="fbStatus" class="min-h-5 text-sm text-slate-600"></p>
      <button id="fbSend" class="btn-office btn-office-primary">${t('ENVIAR')}</button>
      <button id="fbClose" type="button" class="btn-office">${t('CERRAR')}</button>
    </form>
  </dialog>
  <div id="padPoster" class="pointer-events-none absolute bottom-2 left-2 z-20 hidden w-40 flex-col items-center gap-1 rounded bg-white p-2 text-center font-sans text-xs leading-tight text-black">
    <img class="padQr size-32 [image-rendering:pixelated]" alt="" />
    <span class="padText"></span>
    <b class="padCode text-base tracking-widest"></b>
  </div>
  <div id="poster" class="pointer-events-auto absolute inset-0 z-10 cursor-pointer overflow-hidden bg-[repeating-conic-gradient(from_0deg_at_72%_50%,#ff8a1f_0_7.5deg,#c2410c_7.5deg_15deg)] portrait:bg-[repeating-conic-gradient(from_0deg_at_50%_30%,#ff8a1f_0_7.5deg,#c2410c_7.5deg_15deg)]">${posterHtml()}</div>
  <div id="menu" class="pointer-events-auto absolute inset-0 flex flex-col items-center gap-4 overflow-y-auto bg-black/75 p-3 md:p-6">
    <h1 class="ink font-title text-center text-4xl text-yellow-300 md:text-7xl">NINE TO <span class="text-emerald-400">THIEF</span></h1>
    <p class="ink text-center text-base text-neutral-200 md:text-xl">${t('Elige a tu ladrón. Roba sin que te vean mientras lo coges. Un minuto por nivel.')}</p>
    <div id="padMenu" class="hidden items-center gap-3 rounded-lg bg-white p-2 font-sans text-sm text-black">
      <img class="padQr size-24 [image-rendering:pixelated]" alt="" />
      <span class="max-w-48 text-left"><span class="padText"></span><br /><b class="padCode text-lg tracking-widest"></b></span>
    </div>
    <p id="account" class="ink text-center text-lg text-emerald-400 md:text-2xl"></p>
    <p id="clears" class="ink hidden text-center text-base text-sky-300 md:text-xl"></p>
    <p id="challenge" class="ink hidden text-center text-lg text-pink-400 md:text-2xl"></p>
    <div id="duelNote" class="paper hidden max-w-xl items-center gap-3 rounded px-4 py-2 text-left">
      <p id="duelNoteText" class="min-w-0 flex-1 text-base"></p>
      <button id="duelCancel" class="btn-office">${t('CANCELAR')}</button>
    </div>
    <div class="flex flex-wrap items-center justify-center gap-2">
      ${SUPPORT_URL ? `<a id="supportBtn" href="${SUPPORT_URL}" target="_blank" rel="noopener noreferrer" class="btn-office">${icon('heart')}${t('APÓYAME · $5.000')}</a>` : ''}
      <button id="duelBtn" class="btn-office">${icon('swords')}${t('RETAR A UN AMIGO')}</button>
      <button id="fbBtn" class="btn-office">${icon('message-square')}${t('OPINIÓN')}</button>
      <button id="createBtn" class="btn-office">${icon('user-plus')}${t('CREAR PERSONAJE')}</button>
      <button id="muteBtn" class="btn-office"></button>
      <button id="langBtn" class="btn-office">${lang === 'es' ? 'ENGLISH' : 'ESPAÑOL'}</button>
    </div>
    <dialog id="duelDlg" data-title="${t('Nuevo reto')}" class="pointer-events-auto m-auto w-full max-w-sm mail-window p-5 backdrop:bg-black/70">
      <p class="mb-1 text-xl font-semibold text-slate-900">${t('RETAR A UN AMIGO')}</p>
      <p class="mb-3 font-sans text-sm text-slate-600">${t('Crea la partida y comparte el enlace. Tu amigo lo abre y juegan en línea.')}</p>
      <form id="duelForm" class="flex flex-col gap-2 font-sans">
        <label class="text-sm font-semibold text-slate-700">${t('Modo')}
          <select id="duelMode" class="field mt-1 w-full">
            <option value="time">${t('Contrarreloj: cada uno en su oficina')}</option>
            <option value="versus">${t('Versus: la misma oficina a la vez')}</option>
          </select>
        </label>
        <label class="text-sm font-semibold text-slate-700">${t('Nivel')}
          <select id="duelLevel" class="field mt-1 w-full"></select>
        </label>
        <p class="text-xs text-slate-500">${t('Gana quien robe más objetos y en menos tiempo. El reclutamiento no se puede usar: sería injusto.')}</p>
        <button class="btn-office btn-office-primary">${t('CREAR PARTIDA')}</button>
      </form>
      <div id="duelShare" class="mt-1 hidden flex-col gap-2 font-sans">
        <input id="duelUrl" readonly aria-label="${t('Enlace del reto')}" class="field text-sm select-text" />
        <div class="flex gap-2">
          <button id="duelCopy" type="button" class="btn-office flex-1">${t('COPIAR ENLACE')}</button>
          <button id="duelSend" type="button" class="btn-office btn-office-primary flex-1">${t('COMPARTIR')}</button>
        </div>
        <p id="duelStatus" class="text-sm text-slate-600"></p>
      </div>
      <form method="dialog" class="mt-3 text-right">
        <button class="btn-office">${t('CERRAR')}</button>
      </form>
    </dialog>
    <dialog id="signup" data-title="${t('Alta de empleado')}" class="pointer-events-auto m-auto w-full max-w-sm mail-window p-5 backdrop:bg-black/70">
      <p class="mb-1 text-xl font-semibold text-slate-900">${t('CUENTA NUEVA')}</p>
      <p class="mb-3 font-sans text-sm text-slate-600">${t('Regístrate una sola vez. Después basta con acercar tu etiqueta para seguir tu partida.')}</p>
      <form id="signupForm" class="flex flex-col gap-2 font-sans">
        <input id="signupName" required maxlength="24" autocomplete="name" placeholder="${t('Tu nombre')}" class="field text-base select-text" />
        <input id="signupEmail" required type="email" maxlength="254" autocomplete="email" placeholder="${t('Tu correo')}" class="field text-base select-text" />
        <p id="signupError" class="min-h-5 text-sm text-red-700"></p>
        <button id="signupBtn" class="btn-office btn-office-primary">${t('EMPEZAR A ROBAR')}</button>
      </form>
    </dialog>
    <button id="tvLinkBtn" class="btn-office hidden">${icon('tv')}${t('JUGAR EN LA TELE')}</button>
    <dialog id="tvLink" data-title="${t('Conectar pantalla')}" class="pointer-events-auto m-auto w-full max-w-sm mail-window p-5 backdrop:bg-black/70">
      <p class="mb-1 text-xl font-semibold text-slate-900">${icon('tv')}${t('JUGAR EN LA TELE')}</p>
      <p class="mb-3 font-sans text-sm text-slate-600">${t('Abre la app en tu tele y escribe aquí el código de 5 letras que muestra en la pantalla de inicio.')}</p>
      <form id="tvLinkForm" class="flex gap-2 font-sans">
        <input id="tvLinkCode" maxlength="5" required autocomplete="off" autocapitalize="characters" aria-label="${t('Código de la tele')}" class="w-32 field text-center text-xl tracking-widest  uppercase select-text" />
        <button class="btn-office btn-office-primary">${t('ENVIAR')}</button>
      </form>
      <p id="tvLinkStatus" class="mt-2 min-h-5 font-sans text-sm text-slate-600"></p>
      <form method="dialog" class="mt-3 text-right">
        <button class="btn-office">${t('CERRAR')}</button>
      </form>
    </dialog>
    <div class="flex flex-wrap items-center justify-center gap-2">
      <input id="nick" maxlength="12" autocomplete="nickname" placeholder="${t('Tu apodo para el tablón')}" class="field font-sans text-base select-text" />
      <button id="boardBtn" class="btn-office">${icon('trophy')}${t('TABLÓN')}</button>
    </div>
    <p id="nickStatus" class="min-h-5 font-sans text-sm text-neutral-300"></p>
    <dialog id="board" data-title="${t('Empleados del mes')}" class="pointer-events-auto m-auto w-full max-w-sm mail-window p-5 backdrop:bg-black/70">
      <p class="mb-3 text-xl font-semibold text-slate-900">TOP 10</p>
      <ol id="boardList" class="space-y-1 font-sans text-base"></ol>
      <p id="boardMe" class="mt-3 text-lg text-emerald-700"></p>
      <form method="dialog" class="mt-4 text-right">
        <button class="btn-office">${t('CERRAR')}</button>
      </form>
    </dialog>
    <button id="installBtn" class="btn-office hidden">${t('＋ AÑADIR A PANTALLA DE INICIO')}</button>
    <dialog id="installHelp" data-title="${t('Instrucciones de instalación')}" class="pointer-events-auto m-auto max-w-sm mail-window p-5 font-sans backdrop:bg-black/70">
      <p class="mb-3 text-xl font-semibold text-slate-900">${t('Añadir a pantalla de inicio')}</p>
      <ol class="list-decimal space-y-2 pl-5 text-base">
        <li>${t('Toca el botón <b>Compartir</b> del navegador (cuadro con flecha hacia arriba).')}</li>
        <li>${t('Elige <b>Añadir a pantalla de inicio</b>.')}</li>
        <li>${t('Abre el juego desde el icono nuevo: pantalla completa y sin zoom.')}</li>
      </ol>
      <form method="dialog" class="mt-4 text-right">
        <button class="btn-office">${t('LISTO')}</button>
      </form>
    </dialog>
    <div class="flex w-full max-w-6xl items-stretch gap-2">
      <button id="rosterPrev" aria-label="${t('Anteriores')}" class="btn-office pointer-events-auto self-center px-3 py-6 text-3xl">‹</button>
      <div id="roster" class="${TV ? 'grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3' : 'flex min-w-0 flex-1 gap-3'}"></div>
      <button id="rosterNext" aria-label="${t('Siguientes')}" class="btn-office pointer-events-auto self-center px-3 py-6 text-3xl">›</button>
    </div>
    <p class="ink text-center text-base text-neutral-300 md:text-lg">${pick('Palanca: moverse · mantén ROBAR · toca la habilidad para usarla', 'Flechas: moverse · mantén OK: robar · PLAY: habilidad · Atrás: menú', 'WASD / flechas: moverse · mantén E: robar · Q: habilidad · Esc: menú')}</p>
    <footer class="mt-4 flex w-full max-w-6xl flex-col items-center gap-3 border-t-2 border-neutral-700 pt-5 pb-6 text-center font-sans text-sm text-neutral-400">
      <a href="https://www.instagram.com/mrmonomalo/" target="_blank" rel="noopener noreferrer" class="btn-office">
        <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>
        ${t('Creado por @mrmonomalo')}
      </a>
      <a href="/tv/" class="btn-office">${icon('tv')}${t('Descargar para Android TV')}</a>
      <p>${t('Sígueme en Instagram para ver los próximos personajes.')}</p>
      <p class="text-xs text-neutral-500">
        ${t('Código abierto en')} <a href="https://github.com/hugotorreslinares/nine-to-thief" target="_blank" rel="noopener noreferrer" class="text-sky-300 underline hover:text-sky-200">GitHub</a>
        · ${t('Todos los personajes y situaciones son ficticios.')}
        · <span class="font-mono">${VERSION}</span>
      </p>
    </footer>
  </div>`

const dom = {
  hud: el<HTMLDivElement>('#hud'),
  menu: el<HTMLDivElement>('#menu'),
  account: el<HTMLParagraphElement>('#account'),
  challenge: el<HTMLParagraphElement>('#challenge'),
  duelBtn: el<HTMLButtonElement>('#duelBtn'),
  duelDlg: el<HTMLDialogElement>('#duelDlg'),
  duelForm: el<HTMLFormElement>('#duelForm'),
  duelMode: el<HTMLSelectElement>('#duelMode'),
  duelLevel: el<HTMLSelectElement>('#duelLevel'),
  duelShare: el<HTMLDivElement>('#duelShare'),
  duelUrl: el<HTMLInputElement>('#duelUrl'),
  duelCopy: el<HTMLButtonElement>('#duelCopy'),
  duelSend: el<HTMLButtonElement>('#duelSend'),
  duelStatus: el<HTMLParagraphElement>('#duelStatus'),
  duelNote: el<HTMLDivElement>('#duelNote'),
  duelNoteText: el<HTMLParagraphElement>('#duelNoteText'),
  duelCancel: el<HTMLButtonElement>('#duelCancel'),
  fbBtn: el<HTMLButtonElement>('#fbBtn'),
  feedback: el<HTMLDialogElement>('#feedback'),
  fbForm: el<HTMLFormElement>('#fbForm'),
  fbStars: el<HTMLDivElement>('#fbStars'),
  fbText: el<HTMLTextAreaElement>('#fbText'),
  fbEmail: el<HTMLInputElement>('#fbEmail'),
  fbTrap: el<HTMLInputElement>('#fbTrap'),
  fbStatus: el<HTMLParagraphElement>('#fbStatus'),
  fbSend: el<HTMLButtonElement>('#fbSend'),
  fbClose: el<HTMLButtonElement>('#fbClose'),
  langBtn: el<HTMLButtonElement>('#langBtn'),
  createBtn: el<HTMLButtonElement>('#createBtn'),
  clears: el<HTMLParagraphElement>('#clears'),
  throwBtn: el<HTMLButtonElement>('#throwBtn'),
  hintArrow: el<HTMLDivElement>('#hintArrow'),
  vignette: el<HTMLDivElement>('#vignette'),
  threats: el<HTMLDivElement>('#threats'),
  scope: el<HTMLDivElement>('#scope'),
  scopeAmmo: el<HTMLParagraphElement>('#scopeAmmo'),
  scopeDot: el<HTMLDivElement>('#scopeDot'),
  fireBtn: el<HTMLButtonElement>('#fireBtn'),
  muteBtn: el<HTMLButtonElement>('#muteBtn'),
  notice: el<HTMLDivElement>('#notice'),
  signup: el<HTMLDialogElement>('#signup'),
  signupForm: el<HTMLFormElement>('#signupForm'),
  signupName: el<HTMLInputElement>('#signupName'),
  signupEmail: el<HTMLInputElement>('#signupEmail'),
  signupError: el<HTMLParagraphElement>('#signupError'),
  signupBtn: el<HTMLButtonElement>('#signupBtn'),
  installBtn: el<HTMLButtonElement>('#installBtn'),
  installHelp: el<HTMLDialogElement>('#installHelp'),
  tvLinkBtn: el<HTMLButtonElement>('#tvLinkBtn'),
  tvLink: el<HTMLDialogElement>('#tvLink'),
  tvLinkForm: el<HTMLFormElement>('#tvLinkForm'),
  tvLinkCode: el<HTMLInputElement>('#tvLinkCode'),
  tvLinkStatus: el<HTMLParagraphElement>('#tvLinkStatus'),
  nick: el<HTMLInputElement>('#nick'),
  nickStatus: el<HTMLParagraphElement>('#nickStatus'),
  boardBtn: el<HTMLButtonElement>('#boardBtn'),
  board: el<HTMLDialogElement>('#board'),
  boardList: el<HTMLOListElement>('#boardList'),
  boardMe: el<HTMLParagraphElement>('#boardMe'),
  bannerRank: el<HTMLDivElement>('#bannerRank'),
  shareBtn: el<HTMLButtonElement>('#shareBtn'),
  stick: el<HTMLDivElement>('#stick'),
  knob: el<HTMLDivElement>('#knob'),
  grabBtn: el<HTMLButtonElement>('#grabBtn'),
  touch: el<HTMLDivElement>('#touch'),
  menuBtn: el<HTMLButtonElement>('#menuBtn'),
  zoomBtn: el<HTMLButtonElement>('#zoomBtn'),
  abilityBox: el<HTMLDivElement>('#abilityBox'),
  poster: el<HTMLDivElement>('#poster'),
  banner: el<HTMLDivElement>('#banner'),
  mugshot: el<HTMLDivElement>('#mugshot'),
  bannerTitle: el<HTMLDivElement>('#bannerTitle'),
  memoTo: el<HTMLElement>('#memoTo'),
  memoFrom: el<HTMLElement>('#memoFrom'),
  memoDate: el<HTMLElement>('#memoDate'),
  memoSubject: el<HTMLElement>('#memoSubject'),
  bannerText: el<HTMLDivElement>('#bannerText'),
  bannerHint: el<HTMLDivElement>('#bannerHint'),
  mission: el<HTMLDivElement>('#mission'),
  count: el<HTMLDivElement>('#count'),
  stars: el<HTMLDivElement>('#stars'),
  timer: el<HTMLDivElement>('#timer'),
  abilityName: el<HTMLDivElement>('#abilityName'),
  abilityState: el<HTMLDivElement>('#abilityState'),
  heads: [0, 1].map((i) => ({
    root: el<HTMLDivElement>('#head' + i),
    prompt: el<HTMLDivElement>('#head' + i + ' .headPrompt'),
    bar: el<HTMLProgressElement>('#head' + i + ' .headGrab'),
  })),
  ability2Box: el<HTMLDivElement>('#ability2Box'),
  pauseBox: el<HTMLDivElement>('#pauseBox'),
  pauseTitle: el<HTMLDivElement>('#pauseTitle'),
  pauseText: el<HTMLDivElement>('#pauseText'),
  ability2Name: el<HTMLDivElement>('#ability2Name'),
  ability2State: el<HTMLDivElement>('#ability2State'),
  roster: el<HTMLDivElement>('#roster'),
  rosterPrev: el<HTMLButtonElement>('#rosterPrev'),
  rosterNext: el<HTMLButtonElement>('#rosterNext'),
  radar: el<HTMLCanvasElement>('#radar'),
}

const radar = ((): CanvasRenderingContext2D => {
  const ctx = dom.radar.getContext('2d')
  if (!ctx) throw new Error('Sin contexto 2D para el radar')
  return ctx
})()

const starsText = (): string => '★'.repeat(progress.stars) + '☆'.repeat(MAX_STARS - progress.stars)
const finished = (): boolean => progress.level > counts.length

/** Pinta la línea de cuenta y el elenco. Con art toy, el personaje elegido queda fijo. */
/** Marca J1 o J2 en el personaje que un celular ya eligió. Solo datos propios. */
function pickTag(id: string): string {
  const slot = picks.indexOf(id)
  if (slot < 0) return ''
  return `<span class="ml-auto self-start rounded px-2 text-sm font-bold text-black" style="background:${slot === 0 ? '#39ff88' : '#4dd2ff'}">J${slot + 1}</span>`
}

let clears = loadClears()

function clearsText(): string {
  const list = (levels: readonly number[]): string => (levels.length > 0 ? levels.join(' ') : '—')
  const line = `${t('Solo')}: ${list(clears.solo)} · ${t('De a dos')}: ${list(clears.duo)}`
  return clears.solo.length > 0 && clears.duo.length === 0 ? `${line} · ${t('pruébalo de a dos')}` : line
}

/** Carrusel sin scroll: se pinta solo la página actual (3 personajes en pantalla ancha, 1 en celular). */
let rosterPage = 0
const rosterSize = (): number => (innerWidth >= 1024 ? 3 : 1)

function rosterCards(own: Character | undefined): readonly Character[] {
  if (own || TV) return own ? [own] : CHARACTERS
  const size = rosterSize()
  const pages = Math.ceil(CHARACTERS.length / size)
  rosterPage = (rosterPage + pages) % pages
  return CHARACTERS.slice(rosterPage * size, rosterPage * size + size)
}

function renderMenu(): void {
  dom.clears.textContent = clearsText()
  dom.clears.classList.toggle('hidden', clears.solo.length + clears.duo.length === 0)
  // textContent: el nombre lo escribió el jugador.
  dom.account.textContent = account
    ? `${account.name} · ${finished() ? t('OFICINA VACÍA') : t('NIVEL {n}', { n: progress.level })} · ${starsText()}`
    : ''
  // Con art toy sobran la lista de espera y el cambio de idioma (recargar cerraría la sesión).
  // Con un art toy abierto en este celular se puede mandar la partida a la tele.
  dom.tvLinkBtn.classList.toggle('hidden', account === undefined || tagCode === undefined || TV)
  dom.langBtn.classList.toggle('hidden', account !== undefined)
  dom.duelBtn.classList.toggle('hidden', account !== undefined || TV)
  // Con art toy se juega con el protagonista, y la tele no tiene teclado ni ratón para crear.
  dom.createBtn.classList.toggle('hidden', account !== undefined || TV)
  // Con art toy se juega siempre con el protagonista (salvo cuentas antiguas con otro personaje).
  const own = account ? CHARACTERS.find((c) => c.id === progress.char) ?? CHARACTERS.find((c) => c.hero) : undefined
  // Datos estáticos propios: no hay entrada de usuario en este HTML.
  dom.roster.innerHTML = rosterCards(own).map((c) => TV ? `
  <button data-id="${c.id}" data-tab="${t('EXPEDIENTE CONFIDENCIAL')}" class="dossier flex cursor-pointer items-center gap-4 p-3 text-left">
    <img src="${portraitSrc(c)}" alt="${c.name}" class="dossier-photo size-20 shrink-0 object-cover object-top md:size-28" />
    <span class="flex flex-col">
      <span class="font-type text-3xl text-slate-900">${c.name}</span>
      <span class="text-xl font-semibold text-blue-800">${t(c.ability.name)}</span>
      <span class="text-sm text-slate-700 md:text-base">${t(c.ability.text)}</span>
    </span>
    ${pickTag(c.id)}
  </button>` : `
  <button data-id="${c.id}" data-tab="${t('EXPEDIENTE CONFIDENCIAL')}" class="dossier flex min-w-0 flex-1 cursor-pointer flex-col gap-3 p-3 text-left">
    <span class="flex items-center gap-4">
      <img src="${portraitSrc(c)}" alt="${c.name}" class="dossier-photo size-24 shrink-0 object-cover object-top md:size-32" />
      <span class="flex flex-col">
        <span class="font-type text-3xl text-slate-900">${c.name}</span>
        <span class="text-xl font-semibold text-blue-800">${t(c.ability.name)}</span>
        <span class="text-sm text-slate-700 md:text-base">${t(c.ability.text)}</span>
      </span>
    </span>
    ${STORIES[c.id] ? `<span class="font-type text-sm text-slate-600 md:text-base">“${t(STORIES[c.id]?.es ?? '')}”</span>` : ''}
    ${pickTag(c.id)}
  </button>`).join('')
  const several = !own
  // En la tele el mando no maneja el carrusel: allí se queda la cuadrícula de siempre.
  dom.rosterPrev.classList.toggle('hidden', !several || TV)
  dom.rosterNext.classList.toggle('hidden', !several || TV)
}

/** Una "página" del carrusel: 3 personajes en pantalla ancha, 1 en celular. */
const turnRoster = (dir: -1 | 1): void => {
  rosterPage += dir
  renderMenu()
}
dom.rosterPrev.addEventListener('click', () => turnRoster(-1))
dom.rosterNext.addEventListener('click', () => turnRoster(1))

dom.roster.addEventListener('click', (e) => {
  const button = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-id]') : null
  const chosen = CHARACTERS.find((c) => c.id === button?.dataset.id)
  if (chosen) beginGame(chosen)
})

/** Empieza la partida con `chosen` como jugador 1 (el segundo, si lo hay, sale de lo que eligió su celular). */
function beginGame(chosen: Character): void {
  if (connecting) return
  if (picks[1] === chosen.id && (remote?.connected() ?? 0) >= 2) {
    notify(t('Ese personaje ya lo eligió el jugador 2'))
    return
  }
  audio ??= new AudioContext()
  syncDread()
  if (duel) return pickDuelChar(chosen)
  relayout() // cada partida nueva reparte los objetos en otros sitios
  player.char = chosen
  if (account) progress = { ...progress, char: progress.char ?? chosen.id }
  else progress = FRESH // la demo empieza de cero cada vez
  startLevel()
}

// ---------- Art toy ----------

let noticeTimer: ReturnType<typeof setTimeout> | undefined
function notify(text: string): void {
  const from = document.createElement('div')
  from.className = 'text-[11px] font-semibold tracking-wide text-blue-700 uppercase'
  from.textContent = t('Correo nuevo · Recursos Humanos')
  const body = document.createElement('div')
  body.className = 'font-type text-base md:text-xl'
  body.textContent = text
  dom.notice.replaceChildren(from, body)
  dom.notice.classList.remove('hidden')
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => dom.notice.classList.add('hidden'), 5000)
}

/** Muestra u oculta cada objeto según el progreso: lo robado no está, lo del nivel en curso lleva marcador. */
function clearExtras(): void {
  for (const e of extraItems) {
    scene.remove(e.mesh)
    // La geometría fundida es propia de cada objeto; el marcador y los materiales se comparten.
    e.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== MARKER_GEO) o.geometry.dispose()
    })
  }
  extraItems = []
  extrasLeft = 0
  heldBase = undefined
}

function syncObjects(): void {
  clearExtras()
  vanishing.clear()
  const stealable = !finished()
  for (const o of objects) {
    const current = o.level === progress.level
    o.mesh.visible = o.level > progress.level || (current && !progress.stolen.includes(o.index))
    o.marker.visible = current && stealable
    o.mesh.scale.setScalar(OBJECT_SCALE)
    o.mesh.position.set(o.x, o.y, o.z)
    o.mesh.rotation.y = o.turn
  }
  items = stealable ? objects.filter((o) => o.level === progress.level && o.mesh.visible) : []
}

/** Último progreso confirmado por el servidor; manda sobre el local en cuanto no hay partida en curso. */
let confirmed: Progress | undefined

function settle(): void {
  if (!account || !confirmed || !idle() || phase === 'playing') return
  progress = confirmed
  confirmed = undefined
  syncObjects()
  renderMenu()
}

function onSaved(saved: Progress): void {
  confirmed = saved
  settle()
}

function onSaveFailed(err: unknown): void {
  if (!(err instanceof PlayError && err.status === 401)) {
    console.error(err)
    return notify(t('Sin conexión: este progreso no se guardó'))
  }
  // Otra pestaña hizo tap, o la sesión caducó: esta ya no puede seguir.
  close()
  account = undefined
  confirmed = undefined
  counts = demoCounts()
  progress = FRESH
  showMenu()
  notify(t('Sesión terminada.'))
}

function signIn(next: Account): void {
  account = next
  progress = next.progress
  counts = COUNTS
  player.char = CHARACTERS.find((c) => c.id === progress.char) ?? player.char
  // Con art toy el jugador 1 es siempre el personaje de su cuenta: el segundo no puede repetirlo.
  const mate = picks[1] === player.char.id ? null : picks[1]
  setPicks([null, mate])
  syncObjects()
  renderMenu()
}

// La URL del art toy es una credencial: se saca de la barra de direcciones nada más leerla.
const tagCode = /^\/play\/([\w-]{16,64})\/?$/.exec(location.pathname)?.[1]
if (location.pathname !== '/') history.replaceState(null, '', `/${location.search}`)
let connecting = tagCode !== undefined

if (tagCode) {
  dom.poster.classList.add('hidden')
  dom.account.textContent = t('Conectando tu cuenta…')
  open(tagCode).then((found) => {
    if (found) signIn(found)
    else {
      dom.account.textContent = t('Cuenta nueva: regístrala para empezar')
      dom.signup.showModal()
    }
  }).catch((err: unknown) => {
    console.error(err)
    renderMenu()
    notify(err instanceof PlayError && err.status === 404 ? t('Etiqueta no reconocida') : t('No se pudo conectar'))
  }).finally(() => { connecting = false })

  dom.signupForm.addEventListener('submit', (e) => {
    e.preventDefault()
    dom.signupBtn.disabled = true
    dom.signupError.textContent = ''
    register(tagCode, dom.signupName.value, dom.signupEmail.value).then((created) => {
      dom.signup.close()
      signIn(created)
    }).catch((err: unknown) => {
      console.error(err)
      dom.signupError.textContent = err instanceof PlayError && err.status === 400 ? t('Revisa tu nombre y tu correo') : t('No se pudo registrar')
    }).finally(() => { dom.signupBtn.disabled = false })
  })
  dom.signup.addEventListener('close', renderMenu)
}

// ---------- Instalación ----------

/** Evento de Chrome/Android; iOS no lo emite y solo admite el camino manual. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>
}

let installPrompt: InstallPromptEvent | undefined
const installed = matchMedia('(display-mode: standalone)').matches
  || ('standalone' in navigator && navigator.standalone === true)

if (!installed && TOUCH) dom.installBtn.classList.remove('hidden')
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installPrompt = e as InstallPromptEvent
  dom.installBtn.classList.remove('hidden')
})
dom.installBtn.addEventListener('click', () => {
  if (!installPrompt) return dom.installHelp.showModal()
  installPrompt.prompt().catch((err: unknown) => console.error('No se pudo instalar', err))
  installPrompt = undefined
})

// ---------- Tablón ----------

/** Mayor nivel superado en esta sesión y último puesto que devolvió el servidor. */
let bestLevel = 0
/** Segundos que sobraron al superar `bestLevel`: van en el enlace de reto. */
let bestSeconds = 0
let rank: number | undefined

dom.nick.value = loadNick()

function setNickStatus(text: string, color: 'text-neutral-300' | 'text-emerald-400' | 'text-red-400'): void {
  dom.nickStatus.textContent = text
  dom.nickStatus.className = `min-h-5 font-sans text-sm ${color}`
}

/** Reserva en el servidor el apodo escrito y avisa si es de otro jugador. */
function reserveNick(): void {
  const typed = dom.nick.value
  if (typed.trim() === '') return setNickStatus('', 'text-neutral-300')
  const name = cleanNick(typed)
  if (!name) return setNickStatus(t('Usa 1 a 12 letras, números, espacios, - o _'), 'text-red-400')
  setNickStatus(t('Comprobando…'), 'text-neutral-300')
  claimNick(name).then(() => {
    if (dom.nick.value === typed) setNickStatus(t('Apodo reservado para ti'), 'text-emerald-400')
  }).catch((err: unknown) => {
    if (dom.nick.value !== typed) return
    if (isTaken(err)) return setNickStatus(t('Ese apodo ya es de otro jugador. Elige otro.'), 'text-red-400')
    console.error(err)
    setNickStatus(t('No se pudo comprobar el apodo'), 'text-neutral-300')
  })
}

// El apodo se guarda al teclear, pero solo se reserva al terminar (salir del campo o Enter):
// reservar en cada pausa dejaba apodos a medio escribir ("hu", "hugo") ocupados para siempre.
dom.nick.addEventListener('input', () => saveNick(dom.nick.value.trim()))
dom.nick.addEventListener('change', reserveNick)
reserveNick()

dom.boardBtn.addEventListener('click', () => {
  const nick = cleanNick(dom.nick.value)
  dom.boardList.replaceChildren()
  dom.boardMe.textContent = t('Cargando…')
  dom.board.showModal()
  fetchBoard(nick).then(({ top, me }) => {
    // textContent: los apodos vienen de otros jugadores.
    dom.boardList.replaceChildren(...top.map((row, i) => {
      const li = document.createElement('li')
      li.textContent = t('{i}. {name} — nivel {level}', { i: i + 1, name: row.name, level: row.level })
      return li
    }))
    dom.boardMe.textContent = me ? t('Tú ({name}): puesto #{rank}, nivel {level}', { name: me.name, rank: me.rank, level: me.level })
      : top.length === 0 ? t('Nadie todavía. Sé el primero') : ''
  }).catch((err: unknown) => {
    console.error(err)
    dom.boardMe.textContent = t('Tablón no disponible ahora')
  })
})

function reportWin(): void {
  const name = cleanNick(dom.nick.value)
  if (!name) {
    dom.bannerRank.textContent = t('Pon un apodo en el menú para entrar al tablón')
    return
  }
  submitScore({ name, level, seconds: Math.min(99, Math.max(0, Math.ceil(timeLeft))) }).then((place) => {
    rank = place
    if (place) dom.bannerRank.textContent = t('Puesto #{place} en el tablón', { place })
  }).catch((err: unknown) => {
    if (isTaken(err)) {
      dom.bannerRank.textContent = t('Tu apodo es de otro jugador: cámbialo en el menú')
      return
    }
    console.error(err)
    dom.bannerRank.textContent = t('Tablón no disponible ahora')
  })
}

const thingsOf = (n: number): string => t(LEVELS[n - 1]?.plural ?? '')

/** Reto recibido por enlace (?reto=nivel.segundos): superar ese nivel con más tiempo de sobra. */
const challenge = ((): { readonly level: number; readonly seconds: number } | undefined => {
  const found = /^(\d{1,2})\.(\d{1,2})$/.exec(new URLSearchParams(location.search).get('reto') ?? '')
  return found ? { level: Number(found[1]), seconds: Number(found[2]) } : undefined
})()
if (challenge) {
  dom.challenge.textContent = t('RETO: supera el nivel {level} con más de {s} s de sobra', { level: challenge.level, s: challenge.seconds })
  dom.challenge.classList.remove('hidden')
}

/** Tarjeta para compartir: la foto de fichaje con el nombre del juego y su dirección debajo. */
async function mugshotCard(char: Character, capture: number): Promise<Blob> {
  const photo = new Image()
  photo.src = mugshotSrc(char)
  await photo.decode()
  const card = document.createElement('canvas')
  card.width = 720
  card.height = 1040
  const ctx = card.getContext('2d')
  if (!ctx) throw new Error('Sin contexto 2D para la tarjeta')
  ctx.fillStyle = '#0f1838'
  ctx.fillRect(0, 0, card.width, card.height)
  ctx.drawImage(photo, 0, 0, 720, 900)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'
  ctx.fillRect(0, 840, 720, 60)
  ctx.textAlign = 'center'
  ctx.font = '36px Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif'
  ctx.fillStyle = '#fff'
  ctx.fillText(mugshotCaption(char, capture), 360, 884)
  ctx.font = '58px Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif'
  ctx.fillStyle = '#fde047'
  ctx.fillText('NINE TO THIEF', 360, 966)
  ctx.font = '30px Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif'
  ctx.fillStyle = '#34d399'
  ctx.fillText(`${t('¿ME SUPERAS?')}  ${location.host}`, 360, 1012)
  return new Promise((resolve, reject) => {
    card.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo crear la imagen'))), 'image/png')
  })
}

/** Dirección que se comparte: /en lleva la vista previa en inglés. */
const SHARE_URL = `${location.origin}/${lang === 'en' ? 'en/' : ''}`

/** Tarjeta de la última captura, lista antes del clic: compartir archivos exige ir pegado al gesto. */
let shot: Promise<Blob> | undefined

async function share(): Promise<void> {
  if (shot) {
    const text = `${t('Me ficharon robando {things} en Nine to Thief. ¿Duras más que yo?', { things: thingsOf(level) })} ${SHARE_URL}`
    const file = new File([await shot], 'nine-to-thief.png', { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], text })
    // Sin hoja de compartir con archivos (escritorio): se descarga la imagen y se copia el texto.
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    link.click()
    URL.revokeObjectURL(link.href)
    dom.shareBtn.textContent = t('IMAGEN GUARDADA')
    return navigator.clipboard.writeText(text)
  }
  const text = rank
    ? t('Llegué al nivel {level} y voy #{rank} en Nine to Thief. ¿Me superas?', { level: bestLevel, rank })
    : t('Llegué al nivel {level} en Nine to Thief. ¿Me superas?', { level: bestLevel })
  const url = `${SHARE_URL}?reto=${bestLevel}.${bestSeconds}`
  if (navigator.share) return navigator.share({ text, url })
  await navigator.clipboard.writeText(`${text} ${url}`)
  dom.shareBtn.textContent = t('COPIADO')
}

dom.shareBtn.addEventListener('click', (e) => {
  e.stopPropagation() // el cartel entero avanza de nivel al tocarlo
  share().catch((err: unknown) => {
    if (!(err instanceof DOMException && err.name === 'AbortError')) console.error('No se pudo compartir', err)
  })
})

// ---------- Lista de espera e idioma ----------

dom.createBtn.addEventListener('click', () => {
  void import('./creator.ts').then(({ openCreator }) => openCreator({ newModels, onChanged: reloadToMenu }))
})

let rating = 0
const stars = [1, 2, 3, 4, 5].map((n) => {
  const star = document.createElement('button')
  star.type = 'button'
  star.className = 'cursor-pointer'
  star.setAttribute('aria-label', `${n}/5`)
  star.addEventListener('click', () => {
    rating = n
    stars.forEach((s, i) => (s.textContent = i < n ? '★' : '☆'))
  })
  star.textContent = '☆'
  return star
})
dom.fbStars.replaceChildren(...stars)
dom.fbBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  dom.feedback.showModal()
})
dom.fbClose.addEventListener('click', () => dom.feedback.close())
dom.fbForm.addEventListener('submit', (e) => {
  e.preventDefault()
  if (rating === 0) {
    dom.fbStatus.textContent = t('Elige una valoración de 1 a 5 estrellas')
    return
  }
  dom.fbSend.disabled = true
  sendFeedback(rating, dom.fbText.value, dom.fbEmail.value, lang, dom.fbTrap.value).then(() => {
    dom.fbStatus.textContent = t('Gracias por tu opinión')
    dom.fbText.value = ''
  }).catch((err: unknown) => {
    console.error(err)
    dom.fbSend.disabled = false
    dom.fbStatus.textContent = err instanceof PlayError && err.status === 429 ? t('Demasiados mensajes, prueba más tarde') : t('No se pudo guardar. Inténtalo de nuevo.')
  })
})
function toggleMute(): void {
  muted = !muted
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
  } catch (err) {
    console.warn('Sin acceso a localStorage', err)
  }
  dom.muteBtn.innerHTML = muted ? icon('volume-x') + t('SIN SONIDO') : icon('volume-2') + t('SONIDO')
  if (suspense && audio) suspense.gain.setTargetAtTime(!muted && players.some((q) => q.stealing) ? 0.22 : 0, audio.currentTime, 0.04)
  syncDread()
}
dom.muteBtn.innerHTML = muted ? icon('volume-x') + t('SIN SONIDO') : icon('volume-2') + t('SONIDO')
dom.muteBtn.addEventListener('click', toggleMute)
dom.throwBtn.addEventListener('click', () => throwDecoy())
dom.langBtn.addEventListener('click', () => setLang(lang === 'es' ? 'en' : 'es'))
document.documentElement.lang = lang

interface Memo {
  readonly to: string
  readonly from: string
  readonly subject: string
}

/** Muestra el cartel de fin de nivel como un memorando con su sello (verde: aprobado, rojo: despedido). */
function showBanner(title: string, kind: 'win' | 'lose', text: string, hint: string, memo: Memo): void {
  stopStealing()
  shot = undefined
  dom.mugshot.classList.add('hidden')
  dom.bannerRank.textContent = ''
  dom.shareBtn.textContent = t('COMPARTIR')
  dom.shareBtn.classList.toggle('hidden', bestLevel === 0)
  dom.bannerTitle.textContent = title
  dom.bannerTitle.className = `stamp text-4xl md:text-6xl stamp-${kind}${LITE ? '' : ' stamp-in'}`
  dom.memoTo.textContent = memo.to
  dom.memoFrom.textContent = memo.from
  dom.memoDate.textContent = new Date().toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' })
  dom.memoSubject.textContent = memo.subject
  dom.bannerText.textContent = text
  dom.bannerHint.textContent = hint
  dom.banner.classList.replace('hidden', 'flex')
}

function showMenu(): void {
  if (duel?.started) endDuel()
  phase = 'menu'
  setViewTurns(0)
  stopStealing()
  dom.hud.classList.add('hidden')
  dom.banner.classList.replace('flex', 'hidden')
  dom.menu.classList.remove('hidden')
  settle()
  syncObjects()
  renderMenu()
  focusRoster()
}

// ---------- Niveles ----------

/** Objetos que el jugador lleva robados en este intento del nivel sin que lo atrapen; cada uno da velocidad. */
let cleanLoot = 0

function startLevel(): void {
  settle()
  cleanLoot = 0
  if (finished()) return showMenu()
  level = progress.level
  cfg = levelConfig(level)
  setViewTurns(VIEW_ORDER[(level - 1) % VIEW_ORDER.length] ?? 0)
  timeLeft = LEVEL_SECONDS

  // Con dos celulares conectados se juega de a dos. El segundo personaje es el que eligió su celular, o se asigna solo.
  const second = !duel && (remote?.connected() ?? 0) >= 2
  const partner = players[1]
  if (second) {
    const wanted = CHARACTERS.find((c) => c.id === picks[1] && c !== player.char)
    partner.char = wanted ?? CHARACTERS.find((c) => isThief(c) && c !== player.char) ?? CHARACTERS.find((c) => c !== player.char) ?? partner.char
  }
  crew = second ? players : [player]
  if (duel?.oppChar) players[1].char = duel.oppChar // el rival se ve como un fantasma, no juega aquí
  for (const p of players) {
    const s = resolveCircle(SPAWN.x + 0.9 * p.slot, SPAWN.z, PLAYER_R, SOLID)
    Object.assign(p, { x: s.x, z: s.z, dir: -Math.PI / 2, grab: 0, cooldown: 0, cloakT: 0, dashT: 0, dashK: 1 })
    if (VIEW3D && p === player) yaw = Math.atan2(s.x - MAP.w / 2, s.z - MAP.d / 2) // empieza mirando hacia el centro de la oficina
    if (p === player) {
      ammo = sniperOf(p)?.shots ?? 0
      setScope(false)
      if (sniperOf(p)) notify(t('Q o clic derecho: mira · clic o Espacio: disparar'))
    }
    p.ring.visible = crew.includes(p)
    p.sweat.visible = false
    padSeen[p.slot] = false
  }
  pauseT = 0
  inMeeting = []
  seeing.clear()
  threats.clear()
  decoys = 0
  decoyT = 0
  decoyMesh.visible = false
  eventTimes = eventSchedule(level)
  const plays = (c: Character): boolean => crew.some((p) => p.char === c) || duel?.oppChar === c

  const patrollers = PATROL_ORDER.filter((id) => !crew.some((p) => p.char.id === id) && duel?.oppChar?.id !== id).slice(0, cfg.patrols)
  // Ausentes: entre los que no patrullan ni juegan, rotando según el nivel para que no sean siempre los mismos.
  const staying = allNpcs.filter((npc) => !plays(npc.char) && !patrollers.includes(npc.char.id))
  const away = new Set(Array.from({ length: Math.min(awayCount(level), staying.length) }, (_, i) => staying[(level * 3 + i) % staying.length]))
  devoured.clear()
  thieves = []
  npcs = allNpcs.filter((npc) => !plays(npc.char) && !away.has(npc))
  for (const npc of allNpcs) {
    const route = ROUTES[patrollers.indexOf(npc.char.id) % ROUTES.length]
    const start = route?.[0] ?? npc.char.home
    Object.assign(npc, {
      x: start.x, z: start.z, dir: npc.char.home.dir, route, wp: 1,
      lureT: 0, freezeT: 0, blindT: 0, seenT: 0, alert: 0,
    })
    npc.cone.visible = npcs.includes(npc)
    npc.fig.visible = !away.has(npc)
    setMask(npc.fig, false)
  }
  for (const c of CHARACTERS) if (isThief(c)) figureOf(c).visible = plays(c)

  for (const chair of chairs) {
    chair.x = chair.home.x
    chair.z = chair.home.z
    chair.mesh.position.set(chair.x, 0, chair.z)
  }

  syncObjects()
  // De a dos hay más objetos: extras en escritorios libres que no se guardan en el progreso.
  const base = counts[level - 1] ?? 0
  if (second) {
    extraItems = extraObjects(level, Math.ceil(base * COOP_EXTRA), objects).map((o) => buildItem(o, true))
    extrasLeft = extraItems.length
    items = [...items, ...extraItems]
  }
  total = base + extraItems.length
  if (!duel) report({ action: 'start', char: player.char.id }, onSaved, onSaveFailed)

  dom.mission.textContent = t('NIVEL {n} · ROBA {total} {things}', { n: level, total, things: thingsOf(level).toUpperCase() })
  dom.stars.textContent = starsText()
  dom.abilityName.textContent = t(player.char.ability.name)
  for (const p of crew) drawTag(p)
  dom.zoomBtn.classList.toggle('hidden', second)
  dom.ability2Box.classList.toggle('hidden', !second)
  dom.ability2Name.textContent = t(partner.char.ability.name)
  dom.menu.classList.add('hidden')
  dom.banner.classList.replace('flex', 'hidden')
  dom.hud.classList.remove('hidden')
  phase = 'playing'
  track('level_start', { level })
}

/** `captured`: lo vio un vigilante. Suma una estrella; a la quinta se pierde un nivel. */
function bust(reason: string, captured: boolean, culprit: Player = player): void {
  if (duel) return finishDuelRun('caught', reason)
  phase = 'busted'
  if (captured && !LITE) shakeT = SHAKE_SECONDS
  track('level_lose', { level })
  sfx.alarm()
  let text = reason
  if (captured) {
    const from = progress.level
    progress = caught(progress)
    report({ action: 'caught' }, onSaved, onSaveFailed)
    if (progress.stars === 0) {
      text = from > 1
        ? t('{reason} Te atraparon {max} veces: pierdes un nivel y vuelves al {level}.', { reason, max: MAX_STARS, level: progress.level })
        : t('{reason} Te atraparon {max} veces: tus robos del nivel 1 vuelven a su sitio.', { reason, max: MAX_STARS })
      syncObjects()
    } else {
      text = t('{reason} Capturas: {stars}', { reason, stars: starsText() })
    }
    dom.stars.textContent = starsText()
  }
  showBanner('BUSTED', 'lose', text, pick('Toca para reintentar', 'OK: reintentar · Atrás: cambiar de personaje', 'ENTER: reintentar · ESC: cambiar de personaje'), {
    to: culprit.char.name,
    from: t('Recursos Humanos'),
    subject: captured ? t('Aviso disciplinario') : t('Fin del turno'),
  })
  if (!captured) return
  // Datos estáticos propios y un número: no hay entrada de usuario en este HTML.
  const photo = mugshotHtml(culprit.char, progress.captures)
  dom.mugshot.innerHTML = photo
  dom.mugshot.classList.remove('hidden')
  shot = mugshotCard(culprit.char, progress.captures)
  shot.catch((err: unknown) => console.error('No se pudo preparar la tarjeta', err))
  dom.shareBtn.classList.remove('hidden')
}

function win(): void {
  phase = 'won'
  track('level_win', { level })
  burstConfetti(fxPoint.set(player.x, 0, player.z))
  clears = markCleared(clears, level, crew.length > 1)
  sfx.win()
  const spare = Math.ceil(timeLeft)
  if (level >= bestLevel) {
    bestLevel = level
    bestSeconds = Math.min(99, Math.max(0, spare))
  }
  shot = undefined // se comparte el avance, no la foto de fichaje de una captura anterior
  dom.shareBtn.textContent = t('COMPARTIR')
  dom.shareBtn.classList.remove('hidden')
  const more = pick('Toca para seguir', 'OK: siguiente nivel', 'ENTER: siguiente nivel')
  const back = pick('Toca para volver al menú', 'OK: volver al menú', 'ENTER: volver al menú')
  if (!finished()) {
    showBanner('MISSION PASSED', 'win', t('Nivel {level} superado con {s} s de sobra', { level, s: spare }), more, {
      to: t('Gerencia General'),
      from: player.char.name,
      subject: t('Informe: nivel {level} completado', { level }),
    })
  } else {
    showBanner(t('OFICINA VACÍA'), 'win', t('Te lo robaste todo. No queda nada.'), back, {
      to: t('Gerencia General'),
      from: player.char.name,
      subject: t('Informe final: oficina vaciada'),
    })
  }
  // Una segunda lluvia de confeti mientras se lee el memorando.
  setTimeout(() => {
    if (!LITE && phase === 'won') burstConfetti(fxPoint.set(player.x, 0, player.z))
  }, 600)
  if (challenge && (level > challenge.level || (level === challenge.level && spare > challenge.seconds))) dom.bannerTitle.textContent = t('Reto superado')
  reportWin()
}

// ---------- Duelo en línea ----------

const DUEL_COUNTDOWN = 3
/** Marca de "sin robos" en el tiempo que se envía por la red (debe ser finita). */
const NO_TIME = 999
const MODE_NAME: Readonly<Record<DuelMode, string>> = { time: 'Contrarreloj', versus: 'Versus' }

interface DuelState {
  readonly link: Duel
  status: DuelStatus
  cfg: DuelConfig | undefined
  myChar: Character | undefined
  oppChar: Character | undefined
  started: boolean
  mine: number
  theirs: number
  /** Segundos del nivel en que robé el último objeto. */
  lastMine: number
  tookAt: Map<number, number>
  myEnd: DuelResult | undefined
  oppEnd: DuelResult | undefined
  /** Posición real del rival y la que se dibuja (suavizada). */
  opp: { x: number; z: number; dir: number } | undefined
  shown: { x: number; z: number; dir: number } | undefined
  sentAt: number
  /** Hora (performance.now) en que se acaba el tiempo, aunque esta pestaña no pinte cuadros. */
  deadline: number
  saved: { readonly progress: Progress; readonly counts: readonly number[] } | undefined
}

let duel: DuelState | undefined
let duelWait = 0
let lastCount = 0

const recruits = (c: Character): boolean => c.ability.effect?.kind === 'convert'
const elapsed = (): number => LEVEL_SECONDS - timeLeft
const duelUrl = (code: string): string => `${location.origin}/?duelo=${code}`

function openDuel(link: Duel, cfg: DuelConfig | undefined): void {
  duel = { link, status: 'connecting', cfg, myChar: undefined, oppChar: undefined, started: false, mine: 0, theirs: 0, lastMine: NO_TIME, tookAt: new Map(), myEnd: undefined, oppEnd: undefined, opp: undefined, shown: undefined, sentAt: 0, deadline: Infinity, saved: undefined }
  renderDuelNote()
}

function endDuel(): void {
  const d = duel
  if (!d) return
  duel = undefined
  d.link.close()
  rand = Math.random
  duelWait = 0
  if (d.saved) {
    progress = d.saved.progress
    counts = d.saved.counts
  }
  players[1].ring.visible = false
  relayout()
  renderDuelNote()
}

function renderDuelNote(): void {
  const d = duel
  dom.duelNote.classList.toggle('hidden', !d)
  dom.duelNote.classList.toggle('flex', !!d)
  if (!d) return
  let text: string
  if (d.status === 'lost') text = t('Se perdió la conexión con tu rival')
  else if (d.status !== 'connected') text = d.link.host ? t('Esperando a tu amigo…') : t('Conectando con tu rival…')
  else if (!d.cfg) text = t('Conectado. Esperando la configuración…')
  else {
    const mode = `${t(MODE_NAME[d.cfg.mode])} · ${t('nivel {n}', { n: d.cfg.level })}`
    text = `${mode}. ${d.myChar ? t('Esperando a que tu rival elija personaje') : t('Elige tu personaje')}`
  }
  dom.duelNoteText.textContent = text
  dom.duelStatus.textContent = d.status === 'connected' ? t('Tu amigo ya está. Elige personaje') : t('Esperando a tu amigo…')
}

function onDuelStatus(status: DuelStatus): void {
  const d = duel
  if (!d) return
  d.status = status
  if (status === 'connected') {
    if (d.cfg) d.link.send({ t: 'cfg', cfg: d.cfg })
    if (dom.duelDlg.open) dom.duelDlg.close()
    focusRoster()
  }
  if (status === 'lost' && d.started && !d.oppEnd) {
    // El rival se fue a media partida: cuenta lo que llevaba.
    d.oppEnd = { items: d.theirs, secs: NO_TIME }
    notify(t('Tu rival se desconectó'))
    settleDuel()
  }
  renderDuelNote()
}

function onDuelMessage(msg: DuelMessage): void {
  const d = duel
  if (!d) return
  switch (msg.t) {
    case 'cfg':
      if (d.link.host || msg.cfg.level < 1 || msg.cfg.level > DEMO_COUNTS.length) return
      d.cfg = msg.cfg
      return renderDuelNote()
    case 'ready': {
      d.oppChar = CHARACTERS.find((c) => c.id === msg.char && !recruits(c))
      // Si los dos eligieron lo mismo a la vez, cede el invitado.
      if (d.oppChar && d.oppChar === d.myChar && !d.link.host) {
        d.myChar = undefined
        notify(t('Tu rival ya eligió ese personaje'))
      }
      renderDuelNote()
      return maybeStartDuel()
    }
    case 'pos':
      d.opp = { x: msg.x, z: msg.z, dir: msg.dir }
      return
    case 'took':
      return oppTook(msg.index, msg.at)
    case 'end':
      d.oppEnd = { items: msg.items, secs: msg.secs }
      // En versus se juega la misma oficina: si el rival agotó el tiempo o se llevó el último objeto, la partida acaba para los dos.
      if (d.cfg?.mode === 'versus' && msg.cause !== 'caught') finishDuelRun(msg.cause)
      return settleDuel()
  }
}

function pickDuelChar(chosen: Character): void {
  const d = duel
  if (!d || d.started) return
  if (recruits(chosen)) return notify(t('El reclutamiento no vale en duelos: sería injusto'))
  if (d.status !== 'connected' || !d.cfg) return notify(t('Aún no hay rival conectado'))
  if (d.oppChar === chosen) return notify(t('Tu rival ya eligió ese personaje'))
  d.myChar = chosen
  d.link.send({ t: 'ready', char: chosen.id })
  renderDuelNote()
  maybeStartDuel()
}

function maybeStartDuel(): void {
  const d = duel
  if (!d || d.started || !d.cfg || !d.myChar || !d.oppChar) return
  d.started = true
  d.saved = { progress, counts }
  rand = seeded(d.cfg.seed)
  relayout(seeded(d.cfg.seed ^ 0x9e3779b9))
  counts = COUNTS
  progress = { ...FRESH, level: d.cfg.level }
  player.char = d.myChar
  duelWait = DUEL_COUNTDOWN
  lastCount = 0
  d.deadline = performance.now() + (DUEL_COUNTDOWN + LEVEL_SECONDS + 1) * 1000
  dom.poster.classList.add('hidden')
  startLevel()
}

// Reloj de pared: una pestaña oculta no recibe cuadros y su cuenta atrás se congelaría mientras el rival sigue jugando.
setInterval(() => {
  if (duel?.started && !duel.myEnd && performance.now() > duel.deadline) finishDuelRun('time')
}, 500)

function countDown(dt: number): void {
  duelWait -= dt
  const n = Math.ceil(duelWait)
  if (n > 0 && n !== lastCount) {
    lastCount = n
    notify(t('Empieza en {n}', { n }))
  } else if (n <= 0) notify(t('¡YA!'))
}

/** Dibuja al rival como fantasma y le manda mi posición cada 100 ms. */
function syncDuel(dt: number): void {
  const d = duel
  if (!d) return
  if (clock - d.sentAt > 0.1) {
    d.sentAt = clock
    d.link.send({ t: 'pos', x: player.x, z: player.z, dir: player.dir })
  }
  const g = players[1]
  if (!d.opp || !d.oppChar) return
  const s = (d.shown ??= { ...d.opp })
  const k = Math.min(1, dt * 12)
  s.x += (d.opp.x - s.x) * k
  s.z += (d.opp.z - s.z) * k
  s.dir = turnToward(s.dir, d.opp.dir, 14 * dt)
  place(figureOf(d.oppChar), s.x, s.z, s.dir)
  g.ring.visible = true
  g.ring.position.set(s.x, 0.05, s.z)
  g.ring.material.color.set(g.color)
}

function duelTook(target: Item): void {
  const d = duel
  if (!d) return
  const at = elapsed()
  d.mine += 1
  d.lastMine = at
  d.tookAt.set(target.index, at)
  d.link.send({ t: 'took', index: target.index, at })
}

/** El rival robó un objeto. En versus desaparece también aquí; si los dos lo cogieron a la vez, se lo queda quien llegó antes. */
// ponytail: los relojes de los dos jugadores se dan por alineados; con mucho retraso un empate de milisegundos puede salir distinto a cada lado.
function oppTook(index: number, at: number): void {
  const d = duel
  if (!d) return
  d.theirs += 1
  if (d.cfg?.mode !== 'versus') return
  const item = items.find((i) => i.index === index)
  if (item) {
    vanishing.set(item, 0)
    burstSparks(item.mesh.getWorldPosition(fxPoint))
    item.marker.visible = false
    items = items.filter((i) => i !== item)
    if (items.length === 0 && phase === 'playing') finishDuelRun('done')
    return
  }
  const mine = d.tookAt.get(index)
  if (mine !== undefined && mine > at) {
    d.mine -= 1
    d.tookAt.delete(index)
  } else d.theirs -= 1
}

/** Mi partida terminó: se acabó el tiempo, no queda nada que robar o me vieron. */
function finishDuelRun(cause: DuelCause, reason?: string): void {
  const d = duel
  if (!d || d.myEnd) return
  phase = 'won' // detiene la simulación; el desenlace lo pinta settleDuel
  stopStealing()
  d.myEnd = { items: d.mine, secs: d.mine > 0 ? d.lastMine : NO_TIME }
  d.link.send({ t: 'end', items: d.myEnd.items, secs: d.myEnd.secs, cause })
  if (reason) {
    sfx.alarm()
    notify(reason)
  }
  settleDuel()
}

function settleDuel(): void {
  const d = duel
  if (!d?.myEnd) return
  const memo = { to: t('Todos los empleados'), from: t('Recursos Humanos'), subject: t('Resultado del duelo') }
  const back = pick('Toca para volver al menú', 'OK: volver al menú', 'ENTER: volver al menú')
  const line = (r: DuelResult): string => `${r.items} ${t('objetos')}${r.secs < NO_TIME ? ` · ${r.secs.toFixed(1)} s` : ''}`
  if (!d.oppEnd) {
    showBanner(t('ESPERANDO'), 'win', `${t('Tú')}: ${line(d.myEnd)}. ${t('Esperando a que termine tu rival…')}`, back, memo)
  } else {
    const result = compareResults(d.myEnd, d.oppEnd)
    const title = result === 'win' ? t('GANASTE') : result === 'lose' ? t('PERDISTE') : t('EMPATE')
    showBanner(title, result === 'lose' ? 'lose' : 'win', `${t('Tú')}: ${line(d.myEnd)} · ${t('Rival')}: ${line(d.oppEnd)}`, back, memo)
    if (result === 'win') {
      sfx.win()
      burstConfetti(fxPoint.set(player.x, 0, player.z))
    }
  }
  dom.shareBtn.classList.add('hidden')
}

// Menú: crear el reto y compartir el enlace.
dom.duelLevel.innerHTML = DEMO_COUNTS.map((_, i) => `<option value="${i + 1}">${t('Nivel')} ${i + 1}</option>`).join('')
dom.duelBtn.addEventListener('click', () => {
  dom.duelDlg.showModal()
})
dom.duelForm.addEventListener('submit', (e) => {
  e.preventDefault()
  endDuel()
  const mode: DuelMode = dom.duelMode.value === 'versus' ? 'versus' : 'time'
  const level = Math.min(DEMO_COUNTS.length, Math.max(1, Number(dom.duelLevel.value) || 1))
  const link = new Duel(undefined, onDuelStatus, onDuelMessage)
  openDuel(link, { mode, level, seed: Math.floor(Math.random() * 2 ** 31) })
  dom.duelUrl.value = duelUrl(link.code)
  dom.duelForm.classList.add('hidden')
  dom.duelShare.classList.replace('hidden', 'flex')
})
/** Copia con la API moderna y, si el navegador la niega, con el método clásico sobre el campo seleccionado. */
async function copyDuelLink(): Promise<boolean> {
  const field = dom.duelUrl
  field.focus()
  field.select()
  field.setSelectionRange(0, field.value.length)
  try {
    await navigator.clipboard.writeText(field.value)
    return true
  } catch {
    return document.execCommand('copy')
  }
}
dom.duelCopy.addEventListener('click', () => {
  void copyDuelLink().then((ok) => {
    // El aviso general queda tapado por el diálogo modal: el resultado se muestra en el propio botón.
    dom.duelCopy.textContent = ok ? t('¡COPIADO!') : t('COPIA A MANO')
    setTimeout(() => (dom.duelCopy.textContent = t('COPIAR ENLACE')), 2000)
  })
})
dom.duelSend.addEventListener('click', () => {
  const url = dom.duelUrl.value
  if (!navigator.share) return dom.duelCopy.click()
  navigator.share({ title: 'Nine to Thief', text: t('Te reto a un duelo en Nine to Thief'), url }).catch(() => undefined) // cancelar el menú de compartir no es un error
})
dom.duelCancel.addEventListener('click', () => {
  endDuel()
  dom.duelForm.classList.remove('hidden')
  dom.duelShare.classList.replace('flex', 'hidden')
})
dom.duelDlg.addEventListener('close', () => {
  if (!duel) {
    dom.duelForm.classList.remove('hidden')
    dom.duelShare.classList.replace('flex', 'hidden')
  }
})

// ---------- Habilidades ----------

/** Vigilantes eliminados en este nivel: no vuelven aunque termine la reunión. */
const devoured = new Set<Npc>()

/** Devora al vigilante más cercano si ningún otro tiene al jugador a la vista. */
function devour(p: Player, range: number, wait: number): void {
  const prey = npcs
    .filter((n) => Math.hypot(n.x - p.x, n.z - p.z) <= range)
    .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]
  if (!prey) return notify(t('No hay nadie al alcance'))
  const witnessed = npcs.some((n) => n !== prey && canSee({ x: n.x, z: n.z, dir: n.dir, range: cfg.range * (p.char.visibility ?? 1) * (n.blindT > 0 ? n.blindK : 1), halfAngle: cfg.halfAngle }, p, SIGHT))
  if (witnessed) return notify(t('Hay testigos'))
  p.cooldown = wait
  devoured.add(prey)
  npcs = npcs.filter((n) => n !== prey)
  inMeeting = inMeeting.filter((n) => n !== prey)
  prey.fig.visible = false
  prey.cone.visible = false
  seeing.delete(prey)
  tone(80, 0, 0.45, 'sawtooth', 0.14)
  tone(60, 0.12, 0.4, 'square', 0.1)
  if (!LITE) burstSparks(fxPoint.set(prey.x, 0.6, prey.z))
  notify(t('{name} desapareció', { name: prey.char.name }))
}

/** Vigilantes convertidos en ladrones: caminan hacia un objeto, lo roban y suman al progreso del nivel. */
interface Thief {
  readonly npc: Npc
  target: Item | undefined
  grab: number
  left: number
}
let thieves: Thief[] = []
const THIEF_SPEED = 3.2
const THIEF_GRAB_SECONDS = 1.4
const THIEF_REACH = 1.1

/** Convierte a los vigilantes más cercanos; no gasta la recarga si no hay nadie al alcance. */
function convert(p: Player, effect: Extract<Effect, { kind: 'convert' }>, wait: number): void {
  const recruits = npcs
    .filter((n) => Math.hypot(n.x - p.x, n.z - p.z) <= effect.radius)
    .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))
    .slice(0, effect.max)
  if (recruits.length === 0) return notify(t('No hay nadie al alcance'))
  p.cooldown = wait
  sfx.ability()
  for (const n of recruits) {
    npcs = npcs.filter((other) => other !== n)
    n.cone.visible = false
    seeing.delete(n)
    setMask(n.fig, true)
    thieves.push({ npc: n, target: undefined, grab: 0, left: effect.seconds })
  }
  notify(t('Tienes ayudantes: {n}', { n: recruits.length }))
}

/** El objeto libre más cercano que nadie más persigue, prefiriendo los que se alcanzan en línea recta. */
function nextLoot(n: Npc, taken: ReadonlySet<Item>): Item | undefined {
  const free = items.filter((i) => !taken.has(i))
  const dist = (i: Item): number => Math.hypot(i.x - n.x, i.z - n.z)
  const reachable = free.filter((i) => {
    const d = dist(i)
    return d < 1e-6 || rayDistance(n.x, n.z, (i.x - n.x) / d, (i.z - n.z) / d, d, SOLID) >= d - THIEF_REACH
  })
  // ponytail: sin búsqueda de ruta; si no hay línea recta, el ladrón se atasca contra el mueble hasta que acabe su tiempo.
  return (reachable.length > 0 ? reachable : free).sort((a, b) => dist(a) - dist(b))[0]
}

/** Roba un objeto en nombre de un ayudante. Devuelve true si con él se supera el nivel. */
function thiefSteal(target: Item): boolean {
  vanishing.set(target, 0)
  if (!LITE) burstSparks(target.mesh.getWorldPosition(fxPoint))
  target.marker.visible = false
  items = items.filter((i) => i !== target)
  sfx.pick()
  return completeItem(target)
}

function updateThieves(dt: number): boolean {
  const taken = new Set<Item>()
  for (const th of thieves) if (th.target) taken.add(th.target)
  for (const th of thieves) {
    th.left -= dt
    const { npc: n } = th
    if (th.target && !items.includes(th.target)) th.target = undefined
    if (!th.target) {
      th.target = nextLoot(n, taken)
      th.grab = 0
      if (th.target) taken.add(th.target)
    }
    let walking = false
    const target = th.target
    if (target) {
      const dx = target.x - n.x
      const dz = target.z - n.z
      const d = Math.hypot(dx, dz)
      n.dir = turnToward(n.dir, Math.atan2(dz, dx), 10 * dt)
      if (d > THIEF_REACH) {
        const step = Math.min(d - THIEF_REACH + 0.05, THIEF_SPEED * dt)
        const next = resolveCircle(n.x + (dx / d) * step, n.z + (dz / d) * step, NPC_R, SOLID)
        n.x = next.x
        n.z = next.z
        walking = true
        th.grab = 0
      } else {
        th.grab += dt / THIEF_GRAB_SECONDS
        if (th.grab >= 1) {
          th.target = undefined
          th.grab = 0
          if (thiefSteal(target)) return true
        }
      }
    }
    place(n.fig, n.x, n.z, n.dir, walking ? clock * 9 + n.phase : undefined)
  }
  // Pasado su tiempo vuelven a ser vigilantes.
  for (const th of thieves) {
    if (th.left > 0) continue
    setMask(th.npc.fig, false)
    th.npc.cone.visible = true
    npcs = [...npcs, th.npc]
  }
  thieves = thieves.filter((th) => th.left > 0)
  return false
}

function useAbility(p: Player): void {
  const { effect, cooldown: wait } = p.char.ability
  if (!effect || p.cooldown > 0 || phase !== 'playing' || !crew.includes(p)) return
  if (effect.kind === 'sniper') return p === player ? setScope(!scoped) : undefined
  if (effect.kind === 'devour') return devour(p, effect.range, wait ?? 0)
  if (effect.kind === 'convert') return convert(p, effect, wait ?? 0)
  p.cooldown = wait ?? 0
  sfx.ability()
  const near = (radius: number): Npc[] =>
    npcs.filter((n) => Math.hypot(n.x - p.x, n.z - p.z) <= radius)
  switch (effect.kind) {
    case 'lure': {
      const at = effect.at === 'self' ? { x: p.x, z: p.z } : CONFERENCE
      for (const n of near(effect.radius)) Object.assign(n, { lure: at, lureT: effect.seconds })
      break
    }
    case 'freeze':
      for (const n of near(effect.radius)) n.freezeT = effect.seconds
      break
    case 'blind':
      for (const n of near(effect.radius)) Object.assign(n, { blindT: effect.seconds, blindK: effect.factor })
      break
    case 'cloak':
      p.cloakT = effect.seconds
      break
    case 'dash':
      p.dashT = effect.seconds
      p.dashK = effect.factor
      break
    case 'time':
      timeLeft += effect.seconds
      break
  }
}

// ---------- Entrada ----------

const keys = new Set<string>()

/** En el televisor no hay puntero: lleva el foco al primer personaje. Con retraso para que el OK que lo provocó no lo pulse. */
function focusRoster(): void {
  if (TV) setTimeout(() => dom.roster.querySelector('button')?.focus(), 50)
}

/** Enter o toque: avanza desde el póster o desde el cartel de fin de nivel. */
function confirm(): void {
  if (phase === 'menu') {
    dom.poster.classList.add('hidden')
    focusRoster()
  }
  else if (phase === 'won' || phase === 'busted') duel ? showMenu() : startLevel()
}

// Palanca táctil: dirección unitaria en pantalla (y hacia arriba).
const stick = { x: 0, y: 0 }
const STICK_TRAVEL = 40
const STICK_DEAD = 10

function moveStick(e: PointerEvent): void {
  const r = dom.stick.getBoundingClientRect()
  const dx = e.clientX - (r.left + r.width / 2)
  const dy = e.clientY - (r.top + r.height / 2)
  const len = Math.hypot(dx, dy)
  const k = len > STICK_TRAVEL ? STICK_TRAVEL / len : 1
  dom.knob.style.translate = `${dx * k}px ${dy * k}px`
  stick.x = len < STICK_DEAD ? 0 : dx / len
  stick.y = len < STICK_DEAD ? 0 : -dy / len
}

function releaseStick(): void {
  stick.x = 0
  stick.y = 0
  dom.knob.style.translate = ''
}

dom.stick.addEventListener('pointerdown', (e) => {
  dom.stick.setPointerCapture(e.pointerId)
  moveStick(e)
})
dom.stick.addEventListener('pointermove', (e) => {
  if (dom.stick.hasPointerCapture(e.pointerId)) moveStick(e)
})
dom.stick.addEventListener('pointerup', releaseStick)
dom.stick.addEventListener('pointercancel', releaseStick)

// El botón ROBAR equivale a mantener E.
dom.grabBtn.addEventListener('pointerdown', () => keys.add('KeyE'))
for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
  dom.grabBtn.addEventListener(type, () => keys.delete('KeyE'))
}
dom.touch.addEventListener('contextmenu', (e) => e.preventDefault())
dom.fireBtn.addEventListener('pointerdown', fireSniper)

// iOS Safari ignora user-scalable=no y touch-action con dos dedos en elementos distintos:
// se cancela el pellizco siempre, y cualquier arrastre fuera del menú (que sí necesita scroll).
addEventListener('touchmove', (e) => {
  if (e.touches.length > 1 || phase !== 'menu') e.preventDefault()
}, { passive: false })
addEventListener('gesturestart', (e) => e.preventDefault())
dom.abilityBox.addEventListener('click', () => useAbility(player))
dom.menuBtn.addEventListener('click', () => showMenu())
dom.zoomBtn.addEventListener('click', toggleZoom)
dom.banner.addEventListener('click', confirm)
/** El OK y las flechas del mando de la tele no siempre traen `code`; `key` sí. */
const keyId = (e: KeyboardEvent): string => (e.key === 'Enter' || e.key.startsWith('Arrow') ? e.key : e.code)

window.tvBack = () => {
  const open = document.querySelector<HTMLDialogElement>('dialog[open]')
  if (open) {
    open.close()
    return true
  }
  if (phase === 'menu') return false
  showMenu()
  return true
}

// ---------- Celular como mando (televisor) ----------

const padBoxes = { poster: el<HTMLDivElement>('#padPoster'), menu: el<HTMLDivElement>('#padMenu') }
let remote: Remote | undefined
/** Botones de cada celular ahora y en el cuadro anterior: ability, ok y back actúan al pulsar, grab mientras se mantiene. */
const padHeld: [number, number] = [0, 0]
const padWas: [number, number] = [0, 0]

/** Qué personaje eligió cada celular (null: aún nada). Se publica a los celulares y se marca en el menú. */
let picks: Picks = [null, null]

function setPicks(next: Picks): void {
  picks = next
  remote?.setPicks(picks)
  if (phase !== 'menu') return
  // Repintar el menú no debe quitarle el foco al personaje que el mando de la tele tiene enfocado.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.id : undefined
  renderMenu()
  if (focused) dom.roster.querySelector<HTMLElement>(`[data-id="${focused}"]`)?.focus()
}

/** Un celular quiere ese personaje: solo desde el menú, sin repetir, y con art toy el jugador 1 no cambia. */
function onPick(slot: 0 | 1, id: string): void {
  if (phase !== 'menu') return remote?.setPicks(picks)
  const known = new Set(CHARACTERS.map((c) => c.id))
  const ownId = account ? player.char.id : undefined
  const blocked = new Set<string>()
  if (ownId && slot === 1) blocked.add(ownId)
  if (ownId && slot === 0 && id !== ownId) blocked.add(id)
  const next = applyPick(picks, slot, id, known, blocked)
  if (next === picks) return remote?.setPicks(picks) // el celular vuelve a ver la lista como está
  setPicks(next)
}

function padStatus(status: RemoteStatus, connected: number): void {
  // Un celular que se va deja libre su personaje.
  const gone = ([0, 1] as const).filter((slot) => picks[slot] !== null && remote !== undefined && !remote.occupied(slot))
  if (gone.length > 0) setPicks([gone.includes(0) ? null : picks[0], gone.includes(1) ? null : picks[1]])
  const text = status === 'connecting' ? t('Preparando el mando…')
    : status === 'offline' ? t('Mando por celular no disponible')
    : connected === 0 ? t('Escanea con tu celular para controlar')
    : connected === 1 ? t('Jugador 1 conectado Otro celular puede unirse para jugar de a dos')
    : t('Jugadores 1 y 2 conectados')
  for (const box of Object.values(padBoxes)) {
    const label = box.querySelector('.padText')
    if (label) label.textContent = text
    // El QR sigue a la vista hasta que entra el segundo jugador.
    for (const part of box.querySelectorAll('.padQr, .padCode')) part.classList.toggle('hidden', connected >= 2)
  }
}

if (TV) {
  remote = new Remote(padStatus, enterWithToy, onPick)
  const joinUrl = `${location.origin}/pad.html?c=${remote.code}`
  // Solo la tele dibuja el QR: la librería se descarga únicamente allí.
  void import('qrcode-generator').then(({ default: qrcode }) => {
    const qr = qrcode(0, 'M')
    qr.addData(joinUrl)
    qr.make()
    for (const img of document.querySelectorAll<HTMLImageElement>('.padQr')) img.src = qr.createDataURL(4, 4)
  })
  // El código escrito sirve cuando la cámara del celular no lee el QR (se teclea en /pad.html).
  for (const code of document.querySelectorAll('.padCode')) code.textContent = remote.code
  padBoxes.menu.classList.replace('hidden', 'flex')
}

/** Un celular manda su art toy: la tele entra con esa cuenta. Solo desde el menú, nunca a media partida. */
function enterWithToy(code: string): void {
  if (phase !== 'menu') return
  dom.poster.classList.add('hidden')
  open(code).then((found) => {
    if (found) signIn(found)
    else notify(t('Cuenta nueva: regístrala primero en tu celular'))
  }).catch((err: unknown) => {
    console.error(err)
    notify(err instanceof PlayError && err.status === 404 ? t('Etiqueta no reconocida') : t('No se pudo conectar'))
  })
}

/** OK del celular: avanza el póster o el cartel; en el menú pulsa el personaje enfocado. */
/** El celular mueve el foco de la cuadrícula de personajes con su palanca (la tele no tiene por qué tener su mando a mano). */
const NAV_REPEAT_MS = 350
const NAV_THRESHOLD = 0.6
let navAt = 0
let padNavigated = false

function padNavigate(now: number): void {
  if (phase !== 'menu' || !dom.poster.classList.contains('hidden') || now < navAt) return
  const stick = remote?.source(0) ?? remote?.source(1)
  if (!stick) return
  const horizontal = Math.abs(stick.x) > Math.abs(stick.y)
  const amount = horizontal ? stick.x : stick.y
  if (Math.abs(amount) < NAV_THRESHOLD) return
  const cards = [...dom.roster.querySelectorAll<HTMLElement>('[data-id]')]
  const columns = Math.max(1, cards.filter((c) => c.offsetTop === cards[0]?.offsetTop).length)
  const step = horizontal ? Math.sign(amount) : -Math.sign(amount) * columns
  const current = cards.indexOf(document.activeElement as HTMLElement)
  const next = cards[Math.min(cards.length - 1, Math.max(0, (current < 0 ? 0 : current + step)))]
  if (!next) return
  next.focus()
  next.scrollIntoView({ block: 'nearest' })
  padNavigated = true
  navAt = now + NAV_REPEAT_MS
}

function padOk(): void {
  if (phase !== 'menu') return confirm()
  // Si el celular movió el foco, OK elige ese personaje.
  const focusedCard = document.activeElement instanceof HTMLElement && document.activeElement.dataset.id ? document.activeElement : undefined
  if (padNavigated && focusedCard) {
    padNavigated = false
    return focusedCard.click()
  }
  // Los celulares se conectan desde el póster: si ya eligieron, OK empieza sin pasar por el menú.
  const first = CHARACTERS.find((c) => c.id === picks[0])
  if (first || picks[1] !== null) {
    dom.poster.classList.add('hidden')
    const fallback = CHARACTERS.find((c) => c.id !== picks[1]) ?? player.char
    return beginGame(first ?? (player.char.id === picks[1] ? fallback : player.char))
  }
  // Sin elecciones: el primer OK deja el póster y los siguientes pulsan el personaje que la tele tiene enfocado.
  if (!dom.poster.classList.contains('hidden')) return confirm()
  const focused = document.activeElement
  if (focused instanceof HTMLElement) focused.click()
}

/** Acerca o aleja la vista. Solo con un jugador: con dos, la cámara compartida los mantiene a ambos a la vista. */
function toggleZoom(): void {
  if (crew.length > 1) return
  closeUp = !closeUp
  try {
    localStorage.setItem(ZOOM_KEY, closeUp ? 'close' : 'far')
  } catch (err) {
    console.warn('No se pudo guardar el zoom', err)
  }
}

/** Celular que ya jugaba este nivel y dejó de enviar (se cayó la red o apagó la pantalla). */
const PAD_QUIET_MS = 3000
/** Segundos que la partida espera a que vuelva antes de seguir sin él. */
const PAUSE_GIVE_UP_S = 15
const padSeen: [boolean, boolean] = [false, false]
let pauseT = 0

function padMissing(): Player | undefined {
  for (const p of crew) {
    const live = (remote?.quietMs(p.slot) ?? Infinity) < PAD_QUIET_MS
    if (live) padSeen[p.slot] = true
    else if (padSeen[p.slot]) return p
  }
  return undefined
}

/** Cartel de pausa mientras falta un celular. */
function showPause(absent: Player | undefined): void {
  dom.pauseBox.classList.toggle('hidden', absent === undefined)
  dom.pauseBox.classList.toggle('flex', absent !== undefined)
  if (!absent) return
  dom.pauseTitle.textContent = t('PARTIDA EN PAUSA')
  dom.pauseText.textContent = t('Jugador {n} desconectado. Esperando… {s} s', { n: absent.slot + 1, s: Math.max(0, Math.ceil(PAUSE_GIVE_UP_S - pauseT)) })
}

function pollPad(): void {
  padNavigate(performance.now())
  for (const slot of [0, 1] as const) {
    const buttons = remote?.source(slot)?.buttons ?? 0
    padHeld[slot] = buttons
    const pressed = buttons & ~padWas[slot]
    padWas[slot] = buttons
    if (pressed & PAD_BUTTON.ability) useAbility(players[slot])
    if (pressed & PAD_BUTTON.zoom) toggleZoom()
    if (pressed & PAD_BUTTON.throw) throwDecoy(players[slot])
    if (pressed & PAD_BUTTON.back) window.tvBack?.()
    if (pressed & PAD_BUTTON.ok) padOk()
  }
  // El código QR sobra en cuanto se pasa del póster.
  padBoxes.poster.classList.toggle('hidden', !TV || dom.poster.classList.contains('hidden'))
}

dom.tvLinkBtn.addEventListener('click', () => {
  dom.tvLinkStatus.textContent = ''
  dom.tvLink.showModal()
})
dom.tvLinkForm.addEventListener('submit', (e) => {
  e.preventDefault()
  if (!tagCode) return
  dom.tvLinkStatus.textContent = t('Enviando…')
  sendToy(dom.tvLinkCode.value.trim().toUpperCase(), tagCode).then(() => {
    dom.tvLinkStatus.textContent = t('Enviado: mira la tele')
  }).catch((err: unknown) => {
    console.error(err)
    dom.tvLinkStatus.textContent = err instanceof Error && err.message === 'not-found' ? t('No hay ninguna tele con ese código') : t('No se pudo enviar')
  })
})

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return // escribiendo, o con la lista de espera abierta
  const id = keyId(e)
  // Jugando, las flechas y OK no deben mover el foco ni pulsar botones de la interfaz.
  if (phase === 'playing' && (id.startsWith('Arrow') || id === 'Enter' || id === 'Space')) e.preventDefault()
  keys.add(id)
  if (e.repeat) return
  if (ABILITY_KEYS.has(id) || ABILITY_KEYS.has(e.key)) useAbility(player)
  else if (id === 'KeyZ') toggleZoom()
  else if (id === 'KeyM') toggleMute()
  else if (id === 'KeyF') throwDecoy()
  else if (id === 'Space') fireSniper()
  else if (id === 'Enter') confirm()
  else if (id === 'Escape' && phase !== 'menu') showMenu()
})
addEventListener('keyup', (e) => keys.delete(keyId(e)))
dom.poster.addEventListener('click', confirm)
// Los dos botones de la portada eligen la versión: la del modo actual empieza ya; la otra recarga con (o sin) ?modo=terror y salta la portada.
document.getElementById('playPixel')?.addEventListener('click', (e) => {
  e.stopPropagation()
  const url = new URL(location.href)
  if (PIXEL) url.searchParams.delete('estilo')
  else url.searchParams.set('estilo', 'pixel')
  sessionStorage.setItem(SKIP_POSTER_KEY, '1')
  location.assign(url)
})
for (const [id, horror] of [['playNormal', false], ['playHorror', true]] as const) {
  document.getElementById(id)?.addEventListener('click', (e) => {
    e.stopPropagation()
    if (horror === HORROR) return confirm()
    const url = new URL(location.href) // conserva el resto de parámetros, como ?estilo=pixel
    if (horror) url.searchParams.set('modo', 'terror')
    else url.searchParams.delete('modo')
    sessionStorage.setItem(SKIP_POSTER_KEY, '1')
    location.assign(url)
  })
}
if (sessionStorage.getItem(SKIP_POSTER_KEY)) {
  sessionStorage.removeItem(SKIP_POSTER_KEY)
  setTimeout(confirm, 0)
}
addEventListener('blur', () => keys.clear())
// En segundo plano el audio sigue gastando batería: se suspende y se retoma al volver.
document.addEventListener('visibilitychange', () => {
  if (audio) void (document.hidden ? audio.suspend() : audio.resume())
})

const held = (...codes: string[]): number => (codes.some((c) => keys.has(c)) ? 1 : 0)

// ---------- Simulación ----------

function updateNpc(n: Npc, dt: number): void {
  n.blindT = Math.max(0, n.blindT - dt)
  if (n.freezeT > 0) {
    n.freezeT -= dt
    return
  }
  let want = n.char.home.dir + Math.sin(clock * cfg.sweepSpeed + n.phase) * cfg.sweepAmp
  let walking = false
  if (!n.route) {
    const hx = n.char.home.x - n.x
    const hz = n.char.home.z - n.z
    const away = Math.hypot(hx, hz)
    if (away > 0.02) {
      const step = Math.min(away, RETURN_SPEED * dt)
      n.x += (hx / away) * step
      n.z += (hz / away) * step
    }
  }
  if (n.lureT > 0) {
    n.lureT -= dt
    want = Math.atan2(n.lure.z - n.z, n.lure.x - n.x)
  } else if (n.route) {
    const target = n.route[n.wp % n.route.length] ?? n.char.home
    const dx = target.x - n.x
    const dz = target.z - n.z
    const dist = Math.hypot(dx, dz)
    const step = cfg.walk * dt
    walking = true
    if (dist <= step) {
      n.x = target.x
      n.z = target.z
      n.wp = (n.wp + 1) % n.route.length
      want = n.dir
    } else {
      n.x += (dx / dist) * step
      n.z += (dz / dist) * step
      want = Math.atan2(dz, dx) + Math.sin(clock * 2 + n.phase) * 0.35
    }
  }
  n.dir = turnToward(n.dir, want, 5 * dt)
  place(n.fig, n.x, n.z, n.dir, walking ? clock * 7 + n.phase : undefined)
  if (!walking) idleFigure(n.fig, clock, n.phase, LITE ? 0 : Math.round(n.phase / 1.7) % 4)
}

function updateCone(n: Npc, range: number): void {
  const attr = n.cone.geometry.getAttribute('position')
  attr.setXYZ(0, n.x, 0.04, n.z)
  for (let i = 0; i <= RAYS; i++) {
    const a = n.dir - cfg.halfAngle + (2 * cfg.halfAngle * i) / RAYS
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const d = rayDistance(n.x, n.z, dx, dz, range, SIGHT)
    attr.setXYZ(i + 1, n.x + dx * d, 0.04, n.z + dz * d)
  }
  attr.needsUpdate = true
}

/** Registra el robo de un objeto de pared: true si con él se supera el nivel. */
function commitSteal(item: Item): boolean {
  const next = steal(progress, item.index, counts)
  if (!next) throw new Error(`Robo inválido: nivel ${progress.level}, objeto ${item.index}`)
  const passed = next.level !== progress.level
  progress = next
  report({ action: 'steal', index: item.index }, onSaved, onSaveFailed)
  return passed
}

/** Un objeto recién robado. Devuelve true si con él se supera el nivel. */
function completeItem(target: Item): boolean {
  if (target.extra) {
    extrasLeft -= 1
    if (extrasLeft > 0 || !heldBase) return false
    const last = heldBase
    heldBase = undefined
    return commitSteal(last)
  }
  const next = steal(progress, target.index, counts)
  if (!next) throw new Error(`Robo inválido: nivel ${progress.level}, objeto ${target.index}`)
  // Con extras pendientes, el último objeto del nivel se retiene: el nivel no se cierra hasta robarlos todos.
  if (next.level !== progress.level && extrasLeft > 0) {
    heldBase = target
    return false
  }
  return commitSteal(target)
}

// Señuelos: cada objeto robado se puede lanzar para que los vigilantes cercanos vayan a mirar.
const MAX_DECOYS = 3
const THROW_RANGE = 4
const DECOY_RADIUS = 7
const DECOY_SECONDS = 4
let decoys = 0
let decoyT = 0
const decoyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.25), new THREE.MeshBasicMaterial({ color: 0xfde047 }))
decoyMesh.visible = false
scene.add(decoyMesh)

function throwDecoy(thrower: Player = player): void {
  if (phase !== 'playing' || decoys <= 0) return
  decoys -= 1
  const land = resolveCircle(thrower.x + Math.cos(thrower.dir) * THROW_RANGE, thrower.z + Math.sin(thrower.dir) * THROW_RANGE, 0.2, SOLID)
  decoyMesh.position.set(land.x, 0.2, land.z)
  decoyMesh.visible = true
  decoyT = DECOY_SECONDS
  for (const n of npcs) if (Math.hypot(n.x - land.x, n.z - land.z) <= DECOY_RADIUS) Object.assign(n, { lure: land, lureT: DECOY_SECONDS })
  tone(220, 0, 0.12, 'triangle', 0.12)
}

// Eventos: pasan cosas en la oficina durante el nivel. Uno desde el nivel 2, dos desde el 4.
const EVENT_FROM_LEVEL = 2
const MEETING_SECONDS = 12
type OfficeEvent = 'meeting' | 'blackout' | 'coffee' | 'audit'
const EVENTS: readonly OfficeEvent[] = ['meeting', 'blackout', 'coffee', 'audit']
const COOLER_SPOT: Pt = { x: 17.7, z: 8.2 }
/** Segundos transcurridos a los que salta cada evento pendiente, en orden. */
let eventTimes: number[] = []
/** Azar de los eventos: en un duelo lleva semilla, para que los dos jugadores vean lo mismo. */
let rand: () => number = Math.random
let lastEvent: OfficeEvent | undefined
let meetingEnd = 0
let inMeeting: Npc[] = []
/** Vigilantes que ya ven a alguien: el aviso suena al empezar a verlo, no en cada cuadro. */
const seeing = new Set<Npc>()
/** Cómo amenaza cada vigilante al jugador: cerca de su alcance, viéndolo, o viéndolo robar. Lo usan las flechas, la viñeta y el radar de la primera persona. */
type Threat = 'near' | 'sees' | 'grab'
const threats = new Map<Npc, Threat>()

function endMeeting(): void {
  for (const n of inMeeting) {
    n.fig.visible = !devoured.has(n)
    n.cone.visible = !devoured.has(n)
  }
  npcs = [...npcs, ...inMeeting.filter((n) => !devoured.has(n))]
  inMeeting = []
}

/** Un evento cada ~25 s, sin pasar de los 50 s: así nunca coinciden dos. */
function eventSchedule(n: number): number[] {
  if (n < EVENT_FROM_LEVEL) return []
  const count = n >= 4 ? 2 : 1
  return Array.from({ length: count }, (_, i) => 10 + i * 25 + rand() * 12)
}

function startEvent(kind: OfficeEvent): boolean {
  switch (kind) {
    case 'meeting':
      inMeeting = npcs.filter((n) => !n.route).slice(0, Math.floor(npcs.length / 2))
      if (inMeeting.length === 0) return false
      for (const n of inMeeting) {
        n.fig.visible = false
        n.cone.visible = false
      }
      npcs = npcs.filter((n) => !inMeeting.includes(n))
      meetingEnd = clock + MEETING_SECONDS
      notify(t('Reunión: varios se fueron a la sala. Aprovecha'))
      return true
    case 'blackout':
      for (const n of npcs) Object.assign(n, { blindT: 8, blindK: 0.35 })
      notify(t('Apagón: casi no ven. Aprovecha'))
      return true
    case 'coffee':
      for (const n of npcs) Object.assign(n, { lure: COOLER_SPOT, lureT: 8 })
      notify(t('Café gratis: todos miran al dispensador. Aprovecha'))
      return true
    case 'audit':
      for (const n of npcs) Object.assign(n, { blindT: 9, blindK: 1.5 })
      notify(t('Auditoría: ven más lejos. Cuidado'))
      return true
  }
}

function runEvent(): void {
  if (inMeeting.length > 0 && clock >= meetingEnd) endMeeting()
  const next = eventTimes[0]
  if (next === undefined || LEVEL_SECONDS - timeLeft < next) return
  eventTimes = eventTimes.slice(1)
  // No repite el anterior; si el elegido no se puede dar (nadie para la reunión) pasa de turno.
  const pool = EVENTS.filter((e) => e !== lastEvent)
  const kind = pool[Math.floor(rand() * pool.length)]
  if (!kind || !startEvent(kind)) return
  lastEvent = kind
  sfx.spot()
}

function update(dt: number): void {
  if (duel && duelWait > 0) return countDown(dt)
  clock += dt
  timeLeft -= dt
  runEvent()
  if (decoyT > 0 && (decoyT -= dt) <= 0) decoyMesh.visible = false
  // La música se acelera en los últimos 30 s.
  if (pulseRate && audio) pulseRate.setTargetAtTime(6 + 6 * Math.min(1, Math.max(0, (30 - timeLeft) / 30)), audio.currentTime, 0.2)
  for (const item of items) {
    item.marker.rotateY(dt * 3)
    // Saltito suave y desfasado: el objeto se distingue del mobiliario quieto.
    const t = clock * 3 + item.index * 1.7
    item.mesh.position.y = item.y + 0.07 + 0.07 * Math.sin(t)
    item.mesh.rotation.y = item.turn + 0.12 * Math.sin(t * 0.6)
  }

  // Cada jugador elige el objeto que tiene a mano, decide si roba y se mueve.
  const plans: { readonly p: Player; readonly target: Item | undefined; readonly grabbing: boolean }[] = []
  for (const p of crew) {
    p.cooldown = Math.max(0, p.cooldown - dt)
    p.cloakT = Math.max(0, p.cloakT - dt)
    p.dashT = Math.max(0, p.dashT - dt)

    let target: Item | undefined
    let best = REACH
    for (const item of items) {
      const d = Math.hypot(item.x - p.x, item.z - p.z)
      if (d <= best) {
        best = d
        target = item
      }
    }
    // Teclado, mando de la tele y palanca táctil mueven al jugador 1; el celular de cada jugador, al suyo.
    const own = p === player
    const pad = remote?.source(p.slot)
    const wantsGrab = (own && (keys.has('KeyE') || (TV && keys.has('Enter')))) || (padHeld[p.slot] & PAD_BUTTON.grab) !== 0
    const grabbing = target !== undefined && wantsGrab
    if (grabbing !== p.stealing) setStealing(p, grabbing)
    plans.push({ p, target, grabbing })

    // Pantalla: derecha = (1, -1), arriba = (-1, -1) sobre XZ.
    if ((VIEW3D || scoped) && own) lookBy(-(held('ArrowRight') - held('ArrowLeft')) * KEY_TURN * dt, 0)
    const ix = (own ? held(...RIGHT_KEYS) - held(...LEFT_KEYS) + stick.x : 0) + (pad?.x ?? 0)
    const iy = (own ? held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') + stick.y : 0) + (pad?.y ?? 0)
    // La palanca va hacia donde se ve en pantalla: se gira igual que la cámara.
    // En primera persona, adelante es hacia donde mira el jugador y la palanca se mueve en su propia derecha.
    const { x: mx, z: mz } = (VIEW3D || scoped) && own
      ? { x: ix * Math.cos(yaw) - iy * Math.sin(yaw), z: -ix * Math.sin(yaw) - iy * Math.cos(yaw) }
      : rotateView(ix - iy, -ix - iy)
    const moving = !grabbing && (mx !== 0 || mz !== 0)
    if (moving) {
      if (frameCount % 6 === 0) puffDust(p.x, p.z)
      const len = Math.hypot(mx, mz)
      const speed = BASE_SPEED * (p.char.speed ?? 1) * (own && scoped ? SCOPE_MOVE : 1) * (p.dashT > 0 ? p.dashK : 1) * (1 + (cleanLoot * SPEED_BONUS_PERCENT) / 100)
      let next = resolveCircle(p.x + (mx / len) * speed * dt, p.z + (mz / len) * speed * dt, PLAYER_R, SOLID)
      // A los vigilantes se les puede empujar un poco: ceden la mayor parte y el jugador avanza más lento.
      for (const n of npcs) {
        const dx = next.x - n.x
        const dz = next.z - n.z
        const d = Math.hypot(dx, dz)
        if (d < 1e-6 || d >= NPC_GAP) continue
        const overlap = NPC_GAP - d
        const moved = resolveCircle(n.x - (dx / d) * overlap * PUSH_NPC, n.z - (dz / d) * overlap * PUSH_NPC, NPC_R, SOLID)
        n.x = moved.x
        n.z = moved.z
        // Lo que el vigilante no pudo ceder (contra una pared o mueble) se lo queda el jugador.
        const left = NPC_GAP - Math.hypot(next.x - n.x, next.z - n.z)
        if (left > 0) next = { x: next.x + (dx / d) * left, z: next.z + (dz / d) * left }
      }
      // Los dos jugadores tampoco se atraviesan.
      for (const other of crew) {
        if (other === p) continue
        const dx = next.x - other.x
        const dz = next.z - other.z
        const d = Math.hypot(dx, dz)
        if (d > 1e-6 && d < 0.6) next = { x: other.x + (dx / d) * 0.6, z: other.z + (dz / d) * 0.6 }
      }
      // ponytail: las sillas no chocan entre sí ni con los vigilantes; añadir si se nota al jugar.
      for (const chair of chairs) {
        let dx = chair.x - next.x
        let dz = chair.z - next.z
        let d = Math.hypot(dx, dz)
        const gap = PLAYER_R + chair.radius
        if (d >= gap || d < 1e-6) continue
        const pushed = resolveCircle(next.x + (dx / d) * gap, next.z + (dz / d) * gap, chair.radius, SOLID)
        chair.x = pushed.x
        chair.z = pushed.z
        chair.mesh.position.set(chair.x, 0, chair.z)
        // Silla trabada contra un mueble o pared: frena al jugador en vez de dejarlo atravesarla.
        dx = chair.x - next.x
        dz = chair.z - next.z
        d = Math.hypot(dx, dz)
        if (d > 1e-6 && d < gap) next = { x: chair.x - (dx / d) * gap, z: chair.z - (dz / d) * gap }
      }
      p.x = next.x
      p.z = next.z
      p.dir = turnToward(p.dir, Math.atan2(mz, mx), 14 * dt)
    } else if (target) {
      p.dir = turnToward(p.dir, Math.atan2(target.z - p.z, target.x - p.x), 14 * dt)
    }

    if ((FPS || scoped) && own) p.dir = Math.atan2(-Math.cos(yaw), -Math.sin(yaw))
    const fig = figureOf(p.char)
    place(fig, p.x, p.z, p.dir, moving ? clock * 11 : undefined)
    fig.visible = !((FPS || scoped) && own) && (p.cloakT <= 0 || Math.floor(clock * 12) % 2 === 0) // en primera persona uno no se ve a sí mismo
    p.ring.visible = !((FPS || scoped) && own)
    p.ring.position.set(p.x, 0.05, p.z)
    p.ring.material.color.set(p.cloakT > 0 ? 0xffffff : p.color)
  }

  updateTorches()
  syncDuel(dt)

  // Los vigilantes miran a todos: ven a quien tengan en su cono y se alarman si ese roba.
  let caughtBy: { readonly npc: Npc; readonly by: Player } | undefined
  const spotted = new Set<Player>()
  for (const n of npcs) {
    updateNpc(n, dt)
    let range = 0
    let sawAny = false
    let grabber: Player | undefined
    for (const { p, grabbing } of plans) {
      const reach = cfg.range * (p.char.visibility ?? 1) * (n.blindT > 0 ? n.blindK : 1)
      range = Math.max(range, reach)
      const sees = p.cloakT <= 0 && canSee({ x: n.x, z: n.z, dir: n.dir, range: reach, halfAngle: cfg.halfAngle }, p, SIGHT)
      if (!sees) continue
      sawAny = true
      spotted.add(p)
      if (grabbing) grabber ??= p
    }
    if (!sawAny) seeing.delete(n)
    else if (!seeing.has(n)) {
      seeing.add(n)
      sfx.spot()
      navigator.vibrate?.(60)
    }
    n.alert += ((sawAny ? 1 : 0) - n.alert) * Math.min(1, dt * 10)
    reactFigure(n.fig, n.alert, clock)
    updateCone(n, range)
    n.seenT = grabber ? n.seenT + dt : 0
    const threat: Threat | undefined = grabber ? 'grab' : sawAny ? 'sees' : Math.hypot(n.x - player.x, n.z - player.z) < range * 1.3 ? 'near' : undefined
    if (threat) threats.set(n, threat)
    else threats.delete(n)
    n.cone.material.color.set(sawAny ? (grabber ? CONE.alert : CONE.inside) : CONE.idle)
    if (grabber && n.seenT > (grabber.char.grace ?? 0)) caughtBy ??= { npc: n, by: grabber }
  }
  for (const p of crew) {
    p.sweat.visible = spotted.has(p)
    p.sweat.position.set(p.x, 2 + Math.sin(clock * 12) * 0.05, p.z)
    p.tag.visible = crew.length > 1
    p.tag.position.set(p.x, 2.5, p.z)
  }

  for (const { p, grabbing } of plans) p.grab = grabbing ? p.grab + dt / (BASE_GRAB * (p.char.grabTime ?? 1)) : 0
  if (caughtBy) return bust(t('{name} te vio robando', { name: caughtBy.npc.char.name }), true, caughtBy.by)
  for (const { p, target } of plans) {
    if (!target || p.grab < 1) continue
    p.grab = 0
    if (!items.includes(target)) continue // el otro jugador se lo llevó primero
    vanishing.set(target, 0)
    burstSparks(target.mesh.getWorldPosition(fxPoint))
    cleanLoot += 1
    if (!LITE) floatText(fxPoint, SPEED_BONUS_PERCENT > 0 ? `+1 · +${cleanLoot * SPEED_BONUS_PERCENT}% ${t('velocidad')}` : '+1')
    target.marker.visible = false
    items = items.filter((i) => i !== target)
    decoys = Math.min(MAX_DECOYS, decoys + 1)
    sfx.pick()
    if (duel) {
      duelTook(target)
      if (items.length === 0) return finishDuelRun('done')
    } else if (completeItem(target)) return win()
  }
  if (updateThieves(dt)) return win()
  if (timeLeft <= 0) return duel ? finishDuelRun('time') : bust(t('Se acabó el tiempo'), false)

  headInfo = plans.map(({ p, target, grabbing }) => ({ p, target, grabbing }))
}

/** Estado de la habilidad de un jugador: pasiva, usada, segundos de recarga o lista (con su botón). */
function abilityText(p: Player, ready: string): string {
  const { effect } = p.char.ability
  if (effect?.kind === 'sniper') return p === player ? `${ammo}/${effect.shots} ${t('BALAS')}` : ready
  return !effect ? t('PASIVA') : p.cooldown > 99 ? t('USADA') : p.cooldown > 0 ? `${Math.ceil(p.cooldown)} s` : ready
}

/** Flecha al borde de la pantalla hacia el objeto más cercano cuando ninguno se ve. */
const hintPoint = new THREE.Vector3()

const hintScratch = new THREE.Vector3()
function drawHint(): void {
  let near: Item | undefined
  let best = Infinity
  if (phase === 'playing') {
    for (const i of items) {
      const d = (i.x - player.x) ** 2 + (i.z - player.z) ** 2
      if (d < best) {
        best = d
        near = i
      }
    }
  }
  if (!near) return void dom.hintArrow.classList.add('hidden')
  hintPoint.set(near.x, near.y, near.z).project(camera)
  const onScreen = items.some((i) => {
    const p = hintScratch.set(i.x, i.y, i.z).project(camera)
    return Math.abs(p.x) < 0.9 && Math.abs(p.y) < 0.85
  })
  dom.hintArrow.classList.toggle('hidden', onScreen)
  if (onScreen) return
  // Desde el personaje (centro de la pantalla) hacia el objeto, recortado a un margen del borde.
  const k = 0.82 / Math.max(Math.abs(hintPoint.x) / 0.9, Math.abs(hintPoint.y) / 0.85)
  const x = hintPoint.x * k
  const y = hintPoint.y * k
  dom.hintArrow.style.left = `${((x + 1) / 2) * 100}%`
  dom.hintArrow.style.top = `${((1 - y) / 2) * 100}%`
  dom.hintArrow.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(x, y)}rad)`
}

const RADAR_CONE = { idle: 'rgba(255,224,102,0.22)', near: 'rgba(255,224,102,0.3)', sees: 'rgba(255,159,26,0.5)', grab: 'rgba(255,45,45,0.6)' } as const
const THREAT_ARROW: Record<Threat, string> = { near: 'text-yellow-300 opacity-70', sees: 'text-orange-400', grab: 'text-red-500 animate-pulse' }
const VIGNETTE = {
  none: 'opacity-0',
  sees: 'opacity-100 shadow-[inset_0_0_120px_20px_rgba(255,159,26,0.45)]',
  grab: 'opacity-100 animate-pulse shadow-[inset_0_0_140px_40px_rgba(255,45,45,0.75)]',
} as const
const VIGNETTE_BASE = 'pointer-events-none absolute inset-0 z-10 transition-opacity duration-200'
const threatArrows: HTMLDivElement[] = []
let vignetteLevel: keyof typeof VIGNETTE = 'none'

/** Primera persona: una flecha en el borde de la pantalla por cada vigilante que amenaza, también los que están a la espalda, y viñeta de color si alguien te ve. */
function drawThreats(): void {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  let shown = 0
  let worst: keyof typeof VIGNETTE = 'none'
  for (const [n, level] of threats) {
    const dx = n.x - player.x
    const dz = n.z - player.z
    // Ángulo del vigilante respecto a hacia dónde mira el jugador: 0 delante, positivo a la derecha.
    const angle = Math.atan2(dx * cos - dz * sin, -dx * sin - dz * cos)
    let arrow = threatArrows[shown]
    if (!arrow) {
      arrow = document.createElement('div')
      arrow.textContent = '▲'
      dom.threats.append(arrow)
      threatArrows[shown] = arrow
    }
    arrow.className = `ink absolute text-4xl ${THREAT_ARROW[level]}`
    arrow.style.left = `${50 + Math.sin(angle) * 38}%`
    arrow.style.top = `${50 - Math.cos(angle) * 34}%`
    arrow.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`
    shown++
    if (level === 'grab') worst = 'grab'
    else if (level === 'sees' && worst === 'none') worst = 'sees'
  }
  for (let i = shown; i < threatArrows.length; i++) threatArrows[i]?.classList.add('hidden')
  if (worst !== vignetteLevel) {
    vignetteLevel = worst
    dom.vignette.className = `${VIGNETTE_BASE} ${VIGNETTE[worst]}`
  }
}

/** Escribe en el DOM solo si el valor cambió: el HUD se repinta cada cuadro y reescribir lo mismo fuerza trabajo del navegador. */
const written = new WeakMap<Element, string>()
function setText(el: Element, value: string): void {
  if (written.get(el) === value) return
  written.set(el, value)
  el.textContent = value
}
function setHtml(el: Element, html: string): void {
  if (written.get(el) === html) return
  written.set(el, html)
  el.innerHTML = html
}

/** Planos de las paredes del radar, dibujados una sola vez (el mapa no cambia). */
let radarWalls: HTMLCanvasElement | undefined
function radarBackdrop(k: number): HTMLCanvasElement {
  if (radarWalls) return radarWalls
  radarWalls = document.createElement('canvas')
  radarWalls.width = dom.radar.width
  radarWalls.height = dom.radar.height
  const ctx = radarWalls.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#d9d4c8'
    for (const w of WALLS) ctx.fillRect(w.minX * k, w.minZ * k, (w.maxX - w.minX) * k, (w.maxZ - w.minZ) * k)
  }
  return radarWalls
}

function drawHud(): void {
  if (duel) setHtml(dom.count, `${duel.mine} / ${total}<span class="block text-lg">${t('Rival')}: ${duel.theirs}</span>`) // solo números y texto propio
  else setText(dom.count, `${total - items.length} / ${total}`)
  dom.throwBtn.classList.toggle('hidden', decoys === 0)
  setHtml(dom.throwBtn, `${icon('target')}${t('LANZAR')} ×${decoys}${TV ? '' : ' (F)'}`)
  drawHint()
  const shots = sniperOf(player)?.shots ?? 0
  setText(dom.scopeAmmo, '●'.repeat(ammo) + '○'.repeat(Math.max(0, shots - ammo)))
  const secs = Math.max(0, Math.ceil(timeLeft))
  setText(dom.timer, `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`)
  dom.timer.classList.toggle('text-red-500', timeLeft <= 10)
  setText(dom.abilityState, abilityText(player, pick('TOCA · LISTA', 'PLAY · LISTA', 'Q · LISTA')))
  setText(dom.ability2State, abilityText(players[1], t('LISTA')))

  const k = dom.radar.width / MAP.w
  radar.clearRect(0, 0, dom.radar.width, dom.radar.height)
  radar.drawImage(radarBackdrop(k), 0, 0)
  const dot = (p: Pt, color: string, r: number): void => {
    radar.fillStyle = color
    radar.beginPath()
    radar.arc(p.x * k, p.z * k, r, 0, Math.PI * 2)
    radar.fill()
  }
  if (VIEW3D) {
    for (const n of npcs) {
      radar.fillStyle = RADAR_CONE[threats.get(n) ?? 'idle']
      radar.beginPath()
      radar.moveTo(n.x * k, n.z * k)
      radar.arc(n.x * k, n.z * k, cfg.range * k, n.dir - cfg.halfAngle, n.dir + cfg.halfAngle)
      radar.closePath()
      radar.fill()
    }
  }
  for (const n of npcs) dot(n, '#ff4d4d', 2.5)
  for (const item of items) dot(item, '#ffd400', 4)
  for (const p of crew) dot(p, p === player ? '#39ff88' : '#4dd2ff', 4)
}

syncObjects()
const duelCode = new URLSearchParams(location.search).get('duelo')?.toUpperCase() ?? ''
if (isDuelCode(duelCode)) {
  openDuel(new Duel(duelCode, onDuelStatus, onDuelMessage), undefined)
  dom.poster.classList.add('hidden')
}
if (!connecting) renderMenu()

let last = performance.now()
let frameCount = 0

/** Quién tiene un objeto a su alcance y si lo está robando: el aviso y la barra van sobre su cabeza. */
let headInfo: readonly { readonly p: Player; readonly target: Item | undefined; readonly grabbing: boolean }[] = []
const headPoint = new THREE.Vector3()
const targetRings = [0, 1].map(() => {
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.4, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }))
  ring.visible = false
  scene.add(ring)
  return ring
})

function placeHeadUi(): void {
  const prompt = pick('MANTÉN ROBAR', 'MANTÉN OK', 'MANTÉN E')
  dom.heads.forEach((head, i) => {
    const info = phase === 'playing' ? headInfo[i] : undefined
    const ring = targetRings[i]
    const show = info?.target !== undefined
    head.root.classList.toggle('hidden', !show)
    head.root.classList.toggle('flex', show)
    if (ring) ring.visible = show
    if (!info || !info.target) return
    head.prompt.textContent = prompt
    head.prompt.classList.toggle('hidden', info.grabbing)
    head.bar.classList.toggle('hidden', !info.grabbing)
    head.bar.value = Math.min(info.p.grab, 1)
    headPoint.set(info.p.x, 2, info.p.z).project(camera)
    head.root.style.transform = `translate(${((headPoint.x + 1) / 2) * innerWidth}px, ${((1 - headPoint.y) / 2) * innerHeight}px) translate(-50%, -100%)`
    if (ring) {
      ring.position.set(info.target.x, 0.06, info.target.z)
      ring.scale.setScalar(1 + 0.25 * Math.sin(clock * 8))
      ring.material.color.set(i === 0 ? 0xfde047 : 0x67e8f9)
    }
  })
}

function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05)
  updateModels(dt)
  last = now
  tickDust(now)
  tickFx(dt)
  pollPad()
  if (phase !== 'playing') {
    for (const p of players) {
      p.sweat.visible = false
      p.tag.visible = false
    }
    showPause(undefined)
  }
  let wantZoom = phase === 'won' || phase === 'busted' ? zoom : 1
  if (phase === 'playing') {
    // Si un celular se cae, el reloj y los vigilantes esperan; pasado un rato, sigue sin él.
    const absent = padMissing()
    if (absent) {
      pauseT += dt
      stopStealing()
      if (pauseT >= PAUSE_GIVE_UP_S) {
        padSeen[absent.slot] = false
        pauseT = 0
      }
    } else {
      pauseT = 0
      update(dt)
    }
    if (phase === 'playing') showPause(absent)
    drawHud()
    if (VIEW3D) drawThreats()
    // Cámara en el punto medio de quienes juegan; con dos se aleja lo justo para que quepan.
    const [a, b] = crew
    if (VIEW3D || scoped) {
      eyes(player.x, player.z, dt)
    } else if (a && b) {
      lookAt((a.x + b.x) / 2, (a.z + b.z) / 2)
      // coopZoom supone la vista del nivel 1: se devuelven las posiciones a ese lado.
      const back = (4 - viewTurns) % 4
      wantZoom = coopZoom(rotateView(a.x, a.z, back), rotateView(b.x, b.z, back), innerWidth / innerHeight, baseView())
    } else {
      lookAt(player.x, player.z)
      wantZoom = closeUp ? CLOSE_ZOOM : 1
    }
  } else if (phase === 'menu') {
    lookAt(MAP.w / 2, MAP.d / 2)
  }
  if (VIEW3D && phase !== 'playing' && document.pointerLockElement) document.exitPointerLock()
  if (Math.abs(wantZoom - zoom) > 0.002) {
    zoom += (wantZoom - zoom) * Math.min(1, dt * 3)
    applyView()
  }
  // Lo robado sube girando y se encoge hasta desaparecer.
  for (const [item, t] of vanishing) {
    const progressK = (t + dt) / VANISH_SECONDS
    const k = 1 - progressK
    if (k <= 0) {
      item.mesh.visible = false
      vanishing.delete(item)
      continue
    }
    vanishing.set(item, t + dt)
    // Primero crece un golpe (pop) y luego se encoge.
    item.mesh.scale.setScalar(OBJECT_SCALE * k * (LITE ? 1 : 1 + 0.6 * Math.sin(Math.min(progressK * 4, 1) * Math.PI)))
    item.mesh.position.y += dt * 1.5
    item.mesh.rotation.y += dt * 14
  }
  // El menú no necesita 60 fps: se dibuja a 30. Las sombras se actualizan en cuadros alternos.
  if (phase !== 'playing') setScope(false)
  if (scoped && frameCount % 3 === 0) {
    // La retícula se pone verde y grande cuando un disparo ahora acertaría a un vigilante.
    fpsCamera.updateMatrixWorld()
    const dot = `absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${aimAt().npc ? 'size-3 bg-lime-400' : 'size-1.5 bg-red-500'}`
    if (dom.scopeDot.className !== dot) dom.scopeDot.className = dot
  }
  camera = VIEW3D || scoped ? fpsCamera : ortho
  const wantFov = scoped ? SCOPE_FOV : NORMAL_FOV
  if (Math.abs(fpsCamera.fov - wantFov) > 0.05) {
    fpsCamera.fov += (wantFov - fpsCamera.fov) * Math.min(1, dt * 12)
    fpsCamera.updateProjectionMatrix()
  }
  camera.updateMatrixWorld()
  placeHeadUi()
  updateContact()
  frameCount++
  // Sacudida al ser atrapado: se desplaza la cámara solo para este dibujo y se devuelve.
  const shake = shakeT > 0 ? (shakeT / SHAKE_SECONDS) * 0.35 : 0
  shakeT = Math.max(0, shakeT - dt)
  const { x: camX, y: camY } = camera.position
  camera.position.x += (Math.random() - 0.5) * shake
  camera.position.y += (Math.random() - 0.5) * shake
  // Con el póster de inicio encima (opaco) no hay nada que dibujar debajo.
  const covered = phase === 'menu' && !dom.poster.classList.contains('hidden')
  if (!covered && (phase !== 'menu' || frameCount % 2 === 0)) {
    renderer.shadowMap.needsUpdate = HORROR || frameCount % 2 === 0 // la linterna se mueve: sus sombras se redibujan siempre
    if (pixelPass) pixelPass.render(scene, camera)
    else renderer.render(scene, camera)
  }
  camera.position.x = camX
  camera.position.y = camY

  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
