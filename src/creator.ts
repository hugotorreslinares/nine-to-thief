import * as THREE from 'three'
import { BASE_CHARACTERS, type Look } from './data.ts'
import { BUDGET, NO_LEVELS, SLIDERS, cleanName, randomLevels, randomLook, readDraft, spent, writeDraft, type Draft, type Levels } from './custom.ts'
import { buildFigure, loadPersonFigure, setMask } from './figure.ts'
import { t } from './i18n.ts'
import { icon } from './icons.ts'
import { PIXEL } from './device.ts'
import { PixelPass } from './pixel.ts'

/** Creador de personaje: figura al azar a la izquierda, sliders y poder a la derecha. Se guarda solo en este dispositivo. */

const W = 320
const H = 400
/** En pixel art el lienzo es el doble de grande, para que la cara tenga más píxeles. */
const SCALE = PIXEL ? 2 : 1
const KEYS = Object.keys(SLIDERS) as (keyof Levels)[]

const LABELS: Record<keyof Levels, string> = {
  speed: 'Velocidad',
  grab: 'Rapidez para robar',
  sight: 'Sigilo ante los vecinos',
  grace: 'Margen antes de la alarma',
}

/** Lo que significa cada nivel, en palabras. */
function describe(k: keyof Levels, level: number): string {
  const pct = (n: number): string => `${n > 0 ? '+' : ''}${n} %`
  if (k === 'speed') return pct(level * 5)
  if (k === 'grab') return pct(level * 5)
  if (k === 'sight') return pct(level * 5)
  return `${(level * 0.1).toFixed(1).replace('.', ',')} s`
}

const powers = BASE_CHARACTERS.filter((c) => c.ability.effect !== undefined)

interface Options {
  /** Usa los modelos nuevos (?modelos=nuevos) en la vista previa, como en la partida. */
  readonly newModels: boolean
  /** Se llama cuando el personaje quedó guardado o borrado: la partida se recarga para incorporarlo. */
  readonly onChanged: () => void
}

export function openCreator({ newModels, onChanged }: Options): void {
  const saved = readDraft(powers.map((c) => c.id))
  let { look, name } = saved ?? randomLook()
  let levels: Levels = saved?.levels ?? randomLevels()
  let power = saved?.power ?? powers[Math.floor(Math.random() * powers.length)]?.id ?? 'nine'

  const dialog = document.createElement('dialog')
  dialog.className = 'pointer-events-auto m-auto w-[min(56rem,94vw)] max-h-[94vh] overflow-y-auto rounded-xl border-2 border-yellow-300 bg-neutral-900 p-4 text-white backdrop:bg-black/80 md:p-6'
  // Datos estáticos propios: ni el nombre ni nada escrito por el jugador entra en este HTML.
  dialog.innerHTML = `
    <p class="font-gta mb-3 text-3xl text-yellow-300">${t('CREAR PERSONAJE')}</p>
    <div class="flex flex-col gap-5 md:flex-row">
      <div class="flex flex-col items-center gap-3 md:w-80 md:shrink-0">
        <canvas id="crPreview" width="${W * SCALE}" height="${H * SCALE}" class="h-auto w-full max-w-80 rounded-lg border-2 border-neutral-700"></canvas>
        <input id="crName" maxlength="14" autocomplete="off" aria-label="${t('Nombre')}" class="font-gta w-full max-w-80 rounded-lg border-2 border-neutral-600 bg-neutral-800 px-3 py-2 text-center text-2xl text-white select-text" />
        <button id="crRoll" type="button" class="font-gta w-full max-w-80 cursor-pointer rounded-lg border-2 border-yellow-300 bg-yellow-300 px-4 py-2 text-xl text-black hover:bg-yellow-200">${icon('dices')}${t('OTRO AL AZAR')}</button>
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-4 font-sans">
        <div id="crSliders" class="flex flex-col gap-3"></div>
        <div class="flex items-center justify-between gap-3 text-sm text-neutral-300">
          <span id="crPoints"></span>
          <button id="crStats" type="button" class="cursor-pointer rounded-lg border-2 border-neutral-600 bg-neutral-800 px-3 py-1 hover:border-yellow-300">${icon('dices')}${t('Repartir al azar')}</button>
        </div>
        <label class="flex flex-col gap-1 text-sm text-neutral-300">${t('Poder')}
          <select id="crPower" class="rounded-lg border-2 border-neutral-600 bg-neutral-800 px-3 py-2 text-base text-white"></select>
        </label>
        <p id="crPowerText" class="min-h-10 text-sm text-neutral-200"></p>
        <p id="crStatus" class="min-h-5 text-sm text-red-300"></p>
        <div class="flex flex-wrap gap-2">
          <button id="crSave" type="button" class="font-gta cursor-pointer rounded-lg bg-yellow-300 px-5 py-2 text-xl text-black hover:bg-yellow-200">${icon('save')}${t('GUARDAR')}</button>
          <button id="crCancel" type="button" class="font-gta cursor-pointer rounded-lg bg-neutral-700 px-5 py-2 text-xl text-white hover:bg-neutral-600">${t('CANCELAR')}</button>
          <button id="crDelete" type="button" class="font-gta ml-auto cursor-pointer rounded-lg bg-neutral-800 px-4 py-2 text-lg text-red-300 hover:bg-neutral-700 ${saved ? '' : 'hidden'}">${t('BORRAR MI PERSONAJE')}</button>
        </div>
      </div>
    </div>`
  document.body.append(dialog)
  const q = <T extends HTMLElement>(id: string): T => {
    const found = dialog.querySelector<T>(`#${id}`)
    if (!found) throw new Error(`Falta #${id} en el creador`)
    return found
  }
  const nameInput = q<HTMLInputElement>('crName')
  const status = q<HTMLParagraphElement>('crStatus')
  const points = q<HTMLSpanElement>('crPoints')
  nameInput.value = name

  // ---------- Vista previa ----------

  const canvas = q<HTMLCanvasElement>('crPreview')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !PIXEL, preserveDrawingBuffer: true })
  renderer.setPixelRatio(PIXEL ? 1 : Math.min(devicePixelRatio, 2))
  renderer.setSize(W * SCALE, H * SCALE, false)
  const pixelPass = PIXEL ? new PixelPass(renderer, 720) : undefined
  pixelPass?.setSize(W * SCALE, H * SCALE)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x23242c)
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x7f8399, 1.7))
  const key = new THREE.DirectionalLight(0xfff2dd, 2)
  key.position.set(3, 5, 4)
  scene.add(key)
  const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 50)
  const holder = new THREE.Group()
  scene.add(holder)
  let figureHeight = 1.7
  let version = 0

  /** Encuadre: cuerpo entero para la vista previa, busto para el retrato guardado. */
  function frame(bust: boolean): void {
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const centre = bust ? figureHeight * 0.72 : figureHeight * 0.5
    const reach = bust ? figureHeight * 0.36 : figureHeight * 0.58
    camera.position.set(0, centre, reach / half)
    camera.lookAt(0, centre, 0)
  }

  async function showFigure(): Promise<void> {
    const mine = ++version
    const figure = newModels ? (await loadPersonFigure(look, 1.6)) ?? buildFigure(look) : buildFigure(look)
    if (mine !== version) return // llegó tarde: ya hay otro aspecto pedido
    setMask(figure, true)
    holder.clear()
    holder.add(figure)
    figureHeight = new THREE.Box3().setFromObject(figure).max.y || 1.7
    frame(false)
  }
  void showFigure()

  let raf = 0
  let clock = 0
  const tick = (): void => {
    clock += 1 / 60
    // Las figuras miran a +x: giran para ponerse de frente y se mecen despacio.
    holder.rotation.y = -Math.PI / 2 + Math.sin(clock * 0.8) * 0.55
    if (pixelPass) pixelPass.render(scene, camera)
    else renderer.render(scene, camera)
    raf = requestAnimationFrame(tick)
  }
  tick()

  function portrait(): string {
    const swing = holder.rotation.y
    holder.rotation.y = -Math.PI / 2
    frame(true)
    if (pixelPass) pixelPass.render(scene, camera)
    else renderer.render(scene, camera)
    const url = canvas.toDataURL('image/jpeg', 0.82)
    holder.rotation.y = swing
    frame(false)
    return url
  }

  // ---------- Controles ----------

  const sliders = q<HTMLDivElement>('crSliders')
  for (const k of KEYS) {
    const { min, max } = SLIDERS[k]
    const row = document.createElement('label')
    row.className = 'flex flex-col gap-1 text-sm text-neutral-300'
    row.innerHTML = `<span class="flex justify-between"><span>${t(LABELS[k])}</span><span data-value="${k}" class="text-yellow-300 tabular-nums"></span></span><input data-slider="${k}" type="range" min="${min}" max="${max}" step="1" class="w-full accent-yellow-300" />`
    sliders.append(row)
  }
  const sliderOf = (k: keyof Levels): HTMLInputElement => {
    const found = sliders.querySelector<HTMLInputElement>(`[data-slider="${k}"]`)
    if (!found) throw new Error(`Falta el slider ${k}`)
    return found
  }

  function refresh(): void {
    for (const k of KEYS) {
      sliderOf(k).value = String(levels[k])
      const value = sliders.querySelector<HTMLElement>(`[data-value="${k}"]`)
      if (value) value.textContent = describe(k, levels[k])
    }
    const used = spent(levels)
    points.textContent = t('Puntos: {used} de {max}', { used: String(Math.round(used * 10) / 10).replace('.', ','), max: BUDGET })
  }

  sliders.addEventListener('input', (e) => {
    const input = e.target
    if (!(input instanceof HTMLInputElement)) return
    const k = KEYS.find((name) => name === input.dataset.slider)
    if (!k) return
    // Si el nivel pedido pasa del presupuesto, se queda en el más alto que cabe.
    const others = spent(levels) - levels[k] * SLIDERS[k].cost
    const room = Math.floor((BUDGET - others) / SLIDERS[k].cost)
    levels = { ...levels, [k]: Math.min(Number(input.value), room) }
    refresh()
  })

  const select = q<HTMLSelectElement>('crPower')
  for (const c of powers) {
    const option = document.createElement('option')
    option.value = c.id
    option.textContent = t(c.ability.name)
    select.append(option)
  }
  const powerText = q<HTMLParagraphElement>('crPowerText')
  const showPower = (): void => {
    select.value = power
    const source = powers.find((c) => c.id === power)
    powerText.textContent = source ? t(source.ability.text) : ''
  }
  select.addEventListener('change', () => {
    power = select.value
    showPower()
  })

  q<HTMLButtonElement>('crRoll').addEventListener('click', () => {
    const fresh = randomLook()
    look = fresh.look
    name = fresh.name
    nameInput.value = name
    void showFigure()
  })
  q<HTMLButtonElement>('crStats').addEventListener('click', () => {
    levels = randomLevels()
    refresh()
  })

  function close(): void {
    cancelAnimationFrame(raf)
    version++
    renderer.dispose()
    renderer.forceContextLoss()
    dialog.close()
    dialog.remove()
  }

  q<HTMLButtonElement>('crCancel').addEventListener('click', close)
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    close()
  })
  q<HTMLButtonElement>('crDelete').addEventListener('click', () => {
    if (!writeDraft(undefined)) {
      status.textContent = t('No se pudo borrar en este dispositivo')
      return
    }
    close()
    onChanged()
  })
  q<HTMLButtonElement>('crSave').addEventListener('click', () => {
    if (spent(levels) > BUDGET) {
      status.textContent = t('Gastaste más puntos de los que hay: baja algún valor')
      return
    }
    const draft: Draft = { name: cleanName(nameInput.value), look: look as Look, levels: { ...NO_LEVELS, ...levels }, power, portrait: portrait() }
    if (!writeDraft(draft)) {
      status.textContent = t('No se pudo guardar en este dispositivo')
      return
    }
    close()
    onChanged()
  })

  refresh()
  showPower()
  dialog.showModal()
}
