import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { bakeChildren } from './bake.ts'
import type { Look } from './data.ts'
import { LITE } from './device.ts'
import { ELBOW_Y, EYE_Y, KNEE_Y, buildParts, loft, mouthGeometry, type Piece } from './lowpoly.ts'
import { surface, type Surface } from './surface.ts'

const HEAD_Y = EYE_Y
/** Tamaño general de las personas respecto a la geometría base (un poco más grandes para que se lean en la vista isométrica). */
const SIZE = 1.12

interface Limbs {
  readonly legs: readonly [THREE.Group, THREE.Group]
  readonly arms: readonly [THREE.Group, THREE.Group]
  /** Rodillas y codos: pivotes hijos de las piernas y los brazos. */
  readonly knees: readonly [THREE.Group, THREE.Group]
  readonly elbows: readonly [THREE.Group, THREE.Group]
}
/** Flexión de reposo del codo, para que el brazo no cuelgue recto. */
const ELBOW_REST = 0.22
const LIMBS = new WeakMap<THREE.Group, Limbs>()
const MASKS = new WeakMap<THREE.Group, THREE.Group>()
/**
 * Oclusión ambiental falsa: oscurece los vértices cerca de los extremos de cada pieza larga (cuello, codos, rodillas,
 * bajos), donde se juntan con otra pieza. Va en el atributo `color`, que `mergeColored` multiplica por el color del material.
 */
function occlude(geo: THREE.BufferGeometry): void {
  geo.computeBoundingBox()
  const box = geo.boundingBox
  const pos = geo.getAttribute('position')
  if (!box || box.max.y - box.min.y < 0.12) return
  const height = box.max.y - box.min.y
  const shade = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - box.min.y) / height
    const d = Math.min(1, Math.min(t, 1 - t) / 0.14)
    shade.fill(0.78 + 0.22 * d * d * (3 - 2 * d), i * 3, i * 3 + 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 3))
}

/** Boca y signo de exclamación de las figuras de piezas, para la reacción al ver a un ladrón. */
interface Reaction {
  readonly mouth: THREE.Mesh
  readonly bang: THREE.Group
}
const REACTIONS = new WeakMap<THREE.Group, Reaction>()

/** Figuras hechas con un modelo 3D: cuerpo de una pieza y, si las trae, dos piernas que se balancean al caminar. */
interface ModelRig {
  readonly lean: THREE.Group
  /** Piernas del modelo (pivote en la cadera); vacío si el modelo no las trae separadas. */
  readonly legs: readonly THREE.Object3D[]
  /** Brazos del modelo (pivote en el hombro); vacío si no los trae separados. */
  readonly arms: readonly THREE.Object3D[]
  /** Animaciones del esqueleto: quieto y caminando, mezcladas según la velocidad. */
  readonly clips?: { readonly idle: THREE.AnimationAction; readonly walk: THREE.AnimationAction }
}
const MIXERS = new Set<THREE.AnimationMixer>()

/** Avanza las animaciones de esqueleto de todos los modelos; se llama una vez por frame. */
export function updateModels(dt: number): void {
  for (const mixer of MIXERS) mixer.update(dt)
}
const MODELS = new WeakMap<THREE.Group, ModelRig>()

/**
 * Carga un modelo GLB como figura: mira a +x como las demás y mide `height` metros.
 * Devuelve undefined si no se pudo cargar: el juego usa entonces la figura de piezas.
 */
export async function loadModelFigure(url: string, height: number): Promise<THREE.Group | undefined> {
  try {
    const gltf = await new GLTFLoader().loadAsync(url)
    const g = new THREE.Group()
    const lean = new THREE.Group()
    const facing = new THREE.Group()
    facing.rotation.y = Math.PI / 2 // los modelos de Blender miran a +z; las figuras, a +x
    gltf.scene.scale.setScalar(height)
    gltf.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      o.castShadow = true
      // En GPU débil, sombreado simple con la misma textura.
      if (LITE && o.material instanceof THREE.MeshStandardMaterial) o.material = new THREE.MeshLambertMaterial({ map: o.material.map })
    })
    facing.add(gltf.scene)
    lean.add(facing)
    g.add(lean)
    const find = (names: readonly string[]): THREE.Object3D[] => names.flatMap((name) => gltf.scene.getObjectByName(name) ?? [])
    // Nine trae `leg_l`/`leg_r`; los modelos de Kenney, `leg-left`/`leg-right` y `arm-left`/`arm-right`.
    const legs = find(['leg_l', 'leg_r']).concat(find(['leg-left', 'leg-right']))
    const arms = find(['arm-left', 'arm-right'])
    const idleClip = THREE.AnimationClip.findByName(gltf.animations, 'idle')
    const walkClip = THREE.AnimationClip.findByName(gltf.animations, 'walk')
    let clips: ModelRig['clips']
    if (idleClip && walkClip) {
      const mixer = new THREE.AnimationMixer(gltf.scene)
      MIXERS.add(mixer)
      clips = { idle: mixer.clipAction(idleClip).play(), walk: mixer.clipAction(walkClip).play() }
    }
    MODELS.set(g, { lean, legs, arms, clips })
    return g
  } catch (err) {
    console.warn(`No se pudo cargar el modelo ${url}`, err)
    return undefined
  }
}

const GLTFS = new Map<string, Promise<GLTF>>()
const loadOnce = (file: string): Promise<GLTF> => {
  const cached = GLTFS.get(file)
  if (cached) return cached
  const loading = new GLTFLoader().loadAsync(`/models/quaternius/${file}.glb`)
  GLTFS.set(file, loading)
  return loading
}

const HAIR_FILES: Record<Look['hairStyle'], { readonly male?: string; readonly female?: string }> = {
  short: { male: 'Hair_Buzzed', female: 'Hair_BuzzedFemale' },
  balding: { male: 'Hair_Buzzed', female: 'Hair_BuzzedFemale' },
  bald: {},
  long: { male: 'Hair_Long', female: 'Hair_Long' },
  bun: { male: 'Hair_Buns', female: 'Hair_Buns' },
  curly: { male: 'Hair_Buns', female: 'Hair_Buns' },
}

/**
 * El modelo base viene en ropa interior: pinta camisa y pantalón (o falda) del look sobre el cuerpo según la altura
 * de cada punto en la pose de reposo (T): tronco y mangas cortas arriba, piernas abajo.
 */
function dress(body: THREE.SkinnedMesh, look: Look): void {
  const mat = body.material
  if (!(mat instanceof THREE.MeshStandardMaterial)) return
  body.geometry.computeBoundingBox()
  const box = body.geometry.boundingBox
  if (!box) return
  const dressed = mat.clone()
  const top = new THREE.Color(look.top)
  const bottom = new THREE.Color(look.bottom)
  const tie = look.tie === undefined ? undefined : new THREE.Color(look.tie)
  const cut = look.skirt ? 0.4 : 0.06 // dónde acaba la prenda de abajo, de 0 (pies) a 1 (cabeza)
  dressed.onBeforeCompile = (shader) => {
    shader.uniforms.uBox = { value: new THREE.Vector4(box.min.y, box.max.y - box.min.y, box.max.x - box.min.x, 0) }
    shader.uniforms.uTop = { value: top }
    shader.uniforms.uBottom = { value: bottom }
    shader.uniforms.uTie = { value: tie ?? top }
    shader.uniforms.uHasTie = { value: tie ? 1 : 0 }
    shader.uniforms.uCut = { value: cut }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nuniform vec4 uBox;\nuniform vec3 uTop;\nuniform vec3 uBottom;\nuniform vec3 uTie;\nuniform float uHasTie;\nuniform float uCut;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float h = (vRest.y - uBox.x) / uBox.y;
        float shade = 0.55 + 0.45 * dot(diffuseColor.rgb, vec3(0.333));
        float shirt = smoothstep(0.50, 0.52, h) * (1.0 - smoothstep(0.80, 0.83, h)) * (1.0 - smoothstep(0.13, 0.15, abs(vRest.x) / uBox.y));
        float pants = (1.0 - smoothstep(0.50, 0.52, h)) * smoothstep(uCut - 0.01, uCut, h);
        float stripe = uHasTie * step(abs(vRest.x) / uBox.y, 0.012) * step(0.60, h) * (1.0 - step(0.76, h)) * shirt;
        diffuseColor.rgb = mix(diffuseColor.rgb, uTop * shade, shirt);
        diffuseColor.rgb = mix(diffuseColor.rgb, uBottom * shade, pants);
        diffuseColor.rgb = mix(diffuseColor.rgb, uTie * shade, stripe);`,
      )
  }
  body.material = dressed
}

/**
 * Persona con los modelos de Quaternius (Universal Base Characters + Universal Animation Library, CC0):
 * cuerpo según el sexo del look, pelo y barba atados al mismo esqueleto, y animaciones de quieto y caminar.
 * Devuelve undefined si algo no carga: el juego usa entonces la figura de piezas.
 */
export async function loadPersonFigure(look: Look, height: number): Promise<THREE.Group | undefined> {
  try {
    const sex = look.skirt ? 'female' : 'male'
    const hairFile = HAIR_FILES[look.hairStyle][sex]
    const files = [sex, `Eyebrows_${sex === 'female' ? 'Female' : 'Regular'}`, ...(hairFile ? [hairFile] : []), ...(look.beard ? ['Hair_Beard'] : [])]
    const [body, anims, ...extras] = await Promise.all([loadOnce(sex), loadOnce('anims'), ...files.slice(1).map(loadOnce)])
    const root = cloneSkinned(body.scene)
    const bodyMesh = root.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh | undefined
    if (!bodyMesh?.parent) throw new Error('El cuerpo no trae malla con esqueleto')
    // Pelo, cejas y barba son mallas propias con el mismo esqueleto: se atan al del cuerpo para moverse con él.
    extras.forEach((gltf, i) => {
      const name = files.slice(1)[i] ?? ''
      const isHair = name.startsWith('Hair_') && name !== 'Hair_Beard'
      for (const part of cloneSkinned(gltf.scene).children.flatMap((c) => c.getObjectsByProperty('isSkinnedMesh', true)) as THREE.SkinnedMesh[]) {
        part.bind(bodyMesh.skeleton, part.bindMatrix)
        if (isHair && part.material instanceof THREE.MeshStandardMaterial) {
          const tinted = part.material.clone()
          tinted.color.set(look.hair)
          part.material = tinted
        }
        bodyMesh.parent?.add(part)
      }
    })
    const skinned = root.getObjectsByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh[]
    const torso = skinned.reduce((a, b) => ((b.geometry.getAttribute('position')?.count ?? 0) > (a.geometry.getAttribute('position')?.count ?? 0) ? b : a))
    dress(torso, look)
    root.traverse((o) => {
      if (!(o instanceof THREE.SkinnedMesh)) return
      o.castShadow = true
      o.frustumCulled = false
      if (LITE && o.material instanceof THREE.MeshStandardMaterial) o.material = new THREE.MeshLambertMaterial({ map: o.material.map, transparent: o.material.transparent, alphaTest: o.material.alphaTest })
    })
    const size = new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3())
    root.scale.setScalar((height * (look.scale ?? 1)) / size.y)
    const idle = THREE.AnimationClip.findByName(anims.animations, 'Idle_Loop')
    const walk = THREE.AnimationClip.findByName(anims.animations, 'Walk_Loop')
    if (!idle || !walk) throw new Error('Faltan las animaciones Idle_Loop o Walk_Loop')
    const mixer = new THREE.AnimationMixer(root)
    MIXERS.add(mixer)
    const g = new THREE.Group()
    const lean = new THREE.Group()
    const facing = new THREE.Group()
    facing.rotation.y = Math.PI / 2
    facing.add(root)
    lean.add(facing)
    g.add(lean)
    MODELS.set(g, { lean, legs: [], arms: [], clips: { idle: mixer.clipAction(idle).play(), walk: mixer.clipAction(walk).play() } })
    return g
  } catch (err) {
    console.warn('No se pudo cargar la persona con modelos de Quaternius', err)
    return undefined
  }
}

/** Pone o quita el antifaz de ladrón. */
export function setMask(fig: THREE.Group, on: boolean): void {
  // Los personajes ya no llevan antifaz: el grupo existe pero nunca se muestra.
  void on
  const mask = MASKS.get(fig)
  if (mask) mask.visible = false
}

/** Escala base de cada figura (look.scale): la respiración se aplica sobre ella, no sobre 1. */
const BASE_SCALE = new WeakMap<THREE.Group, number>()
export const baseScale = (fig: THREE.Group): number => BASE_SCALE.get(fig) ?? 1

/** Balancea piernas y brazos opuestos; ángulo 0 = quieto. */
export function swingLimbs(fig: THREE.Group, angle: number, phase = 0): void {
  // Un modelo mueve las piernas desde la cadera (si las trae) y se inclina un poco, como una figura de vinilo.
  const rig = MODELS.get(fig)
  if (rig?.clips) {
    const walking = Math.min(1, Math.abs(angle) / 0.3)
    rig.clips.walk.setEffectiveWeight(walking)
    rig.clips.idle.setEffectiveWeight(1 - walking)
    return
  }
  if (rig) {
    rig.lean.rotation.x = angle * 0.1
    const [left, right] = rig.legs
    if (left) left.rotation.x = angle * 0.8
    if (right) right.rotation.x = -angle * 0.8
    const [armL, armR] = rig.arms
    if (armL) armL.rotation.x = -angle * 0.8
    if (armR) armR.rotation.x = angle * 0.8
    return
  }
  const limbs = LIMBS.get(fig)
  if (!limbs) throw new Error('Figura sin extremidades registradas')
  limbs.legs[0].rotation.z = angle
  limbs.legs[1].rotation.z = -angle
  limbs.arms[0].rotation.z = -angle * 0.8
  limbs.arms[1].rotation.z = angle * 0.8
  // Rodilla: la pierna que va hacia delante dobla la pantorrilla hacia atrás al pasar bajo el cuerpo; al apoyar se estira.
  // Codo: el brazo que avanza se flexiona más. `phase` es el coseno del paso (0 si está quieto).
  limbs.knees[0].rotation.z = -1.1 * Math.max(0, phase)
  limbs.knees[1].rotation.z = -1.1 * Math.max(0, -phase)
  limbs.elbows[0].rotation.z = ELBOW_REST + 0.9 * Math.max(0, limbs.arms[0].rotation.z)
  limbs.elbows[1].rotation.z = ELBOW_REST + 0.9 * Math.max(0, limbs.arms[1].rotation.z)
}

/**
 * Reposo de un personaje quieto: respira siempre y, según `variant` (0 y 3 solo respiran, 1 teclea, 2 bebe café),
 * hace un gesto. Se llama justo después de `swingLimbs(fig, 0)`, que deja la pose neutra; `reactFigure` manda sobre los brazos.
 */
export function idleFigure(fig: THREE.Group, clock: number, phase: number, variant: number): void {
  fig.scale.y = baseScale(fig) * (1 + Math.sin(clock * 1.8 + phase) * 0.012)
  const limbs = LIMBS.get(fig)
  if (!limbs || MODELS.has(fig)) return
  if (variant === 1) {
    // Teclear: brazos adelantados con vaivén corto y rápido, en contrafase.
    limbs.arms[0].rotation.z = 0.9 + Math.sin(clock * 18 + phase) * 0.1
    limbs.arms[1].rotation.z = 0.9 - Math.sin(clock * 18 + phase) * 0.1
  } else if (variant === 2) {
    // Café: cada 7 s el brazo sube y baja despacio.
    const t = ((clock + phase * 3) % 7) / 7
    if (t < 0.35) limbs.arms[0].rotation.z = Math.sin((t / 0.35) * Math.PI) * 1.7
  }
}

/** Sorpresa de 0 (nada) a 1 (alarmado): abre la boca, levanta los brazos y muestra un "!" que rebota. No afecta a los modelos 3D. */
export function reactFigure(fig: THREE.Group, k: number, clock: number): void {
  const reaction = REACTIONS.get(fig)
  const limbs = LIMBS.get(fig)
  if (!reaction || !limbs) return
  reaction.mouth.scale.y = 0.012 + 0.05 * k
  reaction.bang.visible = k > 0.3
  reaction.bang.position.y = HEAD_Y + 0.62 + Math.abs(Math.sin(clock * 9)) * 0.06
  if (k > 0.01) for (const arm of limbs.arms) arm.rotation.z = 2.3 * k + Math.sin(clock * 20) * 0.1 * k
}

/** Persona de pocos polígonos al estilo PS1 (ver lowpoly.ts), ~1,65 m, mirando hacia +x. */
export function buildFigure(look: Look): THREE.Group {
  const g = new THREE.Group()
  const mats = new Map<number, Surface>()
  const mat = (color: number): Surface => {
    let m = mats.get(color)
    if (!m) {
      m = surface(color, 0.55)
      mats.set(color, m)
    }
    return m
  }
  const attach = (pieces: readonly Piece[], parent: THREE.Object3D): void => {
    for (const { geo, color } of pieces) {
      occlude(geo)
      const mesh = new THREE.Mesh(geo, mat(color))
      mesh.castShadow = true
      parent.add(mesh)
    }
  }
  const pivot = (x: number, y: number, z: number): THREE.Group => {
    const group = new THREE.Group()
    group.position.set(x, y, z)
    g.add(group)
    return group
  }

  const parts = buildParts(look)
  attach(parts.body, g)
  const legs = [pivot(0, parts.hipY, parts.legZ), pivot(0, parts.hipY, -parts.legZ)] as const
  const arms = [pivot(0, parts.shoulderY, parts.armZ), pivot(0, parts.shoulderY, -parts.armZ)] as const
  /** Cuelga de `parent` un pivote en (0, y, 0) con las piezas dadas, que se dibujan en coordenadas del padre. */
  const joint = (parent: THREE.Group, y: number, pieces: readonly Piece[]): THREE.Group => {
    const group = new THREE.Group()
    group.position.y = y
    parent.add(group)
    attach(pieces.map(({ geo, color }) => ({ geo: geo.translate(0, -y, 0), color })), group)
    return group
  }
  attach(parts.legs[0].upper, legs[0])
  attach(parts.legs[1].upper, legs[1])
  attach(parts.arms[0].upper, arms[0])
  attach(parts.arms[1].upper, arms[1])
  const knees = [joint(legs[0], KNEE_Y, parts.legs[0].lower), joint(legs[1], KNEE_Y, parts.legs[1].lower)] as const
  const elbows = [joint(arms[0], ELBOW_Y, parts.arms[0].lower), joint(arms[1], ELBOW_Y, parts.arms[1].lower)] as const
  for (const elbow of elbows) elbow.rotation.z = ELBOW_REST
  LIMBS.set(g, { legs, arms, knees, elbows })

  // Boca (se abre al asustarse) y "!" sobre la cabeza.
  const mouth = new THREE.Mesh(mouthGeometry(), mat(0x5a1d1d))
  mouth.scale.set(0.012, 0.012, 0.045)
  mouth.position.set(0.147, 1.41, 0)
  mouth.userData.keep = true // se anima: no entra en la fusión
  g.add(mouth)
  const bang = new THREE.Group()
  bang.visible = false
  g.add(bang)
  bang.add(new THREE.Mesh(loft([{ y: -0.1, rx: 0.025, rz: 0.04 }, { y: 0.0, rx: 0.045, rz: 0.045 }, { y: 0.16, rx: 0.045, rz: 0.045 }], { n: 6 }), mat(0xff3b30)))
  bang.add(new THREE.Mesh(loft([{ y: -0.17, rx: 0.04, rz: 0.04 }, { y: -0.1, rx: 0.045, rz: 0.045 }], { n: 6 }), mat(0xff3b30)))
  REACTIONS.set(g, { mouth, bang })

  // Antifaz de ladrón, oculto hasta que roba.
  const mask = new THREE.Group()
  mask.visible = false
  g.add(mask)
  MASKS.set(g, mask)
  attach(parts.mask, mask)

  // Una llamada de dibujo por pieza móvil (cuerpo, cada pierna y brazo, antifaz, signo) en vez de decenas de mallas sueltas.
  bakeChildren(g, 0.55)
  for (const group of [mask, bang, ...legs, ...arms, ...knees, ...elbows]) bakeChildren(group, 0.55)
  const scale = (look.scale ?? 1) * SIZE
  g.scale.setScalar(scale)
  BASE_SCALE.set(g, scale)
  return g
}
