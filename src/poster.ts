import type { Character } from './data.ts'
import { PIXEL, TV } from './device.ts'
import { t } from './i18n.ts'
import { VERSION } from './version.ts'

/** Ruta de la foto de fichaje (generada con IA, ver scripts/mugshots.ts) y texto de su pie. */
export const mugshotSrc = (c: Character): string => c.portrait ?? `/mugshots/${c.id}.jpg`
export const mugshotCaption = (c: Character, capture: number): string =>
  `${c.name.toUpperCase()} · ${t('CAPTURA N.º {n}', { n: String(capture).padStart(3, '0') })}`

/** Foto de fichaje del personaje atrapado, con su nombre y el número de captura al pie. Solo datos estáticos propios. */
export function mugshotHtml(c: Character, capture: number): string {
  return `
  <div class="relative inline-block h-full">
    <img src="${mugshotSrc(c)}" alt="Foto de fichaje de ${c.name}" class="h-full w-auto" />
    <div class="font-gta absolute inset-x-0 bottom-0 bg-black/75 py-1 text-center text-xl tracking-wider text-white">${mugshotCaption(c, capture)}</div>
  </div>`
}

/** Portada: el art toy como héroe sobre rayos de color, con el título. Solo datos estáticos propios. */
export function posterHtml(): string {
  const outline = '[-webkit-text-stroke:0.07em_black] [paint-order:stroke_fill]'
  return `
    <div class="group absolute right-[8%] bottom-0 aspect-[0.58] h-[96%] max-w-[46%] drop-shadow-[10px_12px_0_rgb(0_0_0/0.35)] portrait:top-[3%] portrait:right-1/2 portrait:bottom-auto portrait:h-[54%] portrait:max-w-[80%] portrait:translate-x-1/2">
      <img src="/toy-hide.webp" alt="" class="absolute inset-0 size-full object-contain object-bottom transition duration-300 group-hover:scale-95 group-hover:opacity-0" />
      <img src="/toy.webp" alt="" class="absolute inset-0 size-full origin-bottom scale-90 object-contain object-bottom opacity-0 transition duration-300 group-hover:scale-100 group-hover:opacity-100" />
    </div>
    <div class="ink absolute top-[40%] left-[5%] flex -translate-y-1/2 flex-col leading-[0.9] portrait:inset-x-0 portrait:top-auto portrait:bottom-[5%] portrait:left-0 portrait:translate-y-0 portrait:items-center portrait:text-center">
      <span class="font-title text-[min(6vw,8.5vh)] text-white ${outline}">NINE TO</span>
      <span class="font-title text-[min(14vw,20vh)] text-yellow-300 ${outline}">THIEF</span>
      <span class="mt-3 text-[min(2.8vw,3.8vh)] text-white ${outline}">${t('ROBA LA OFICINA SIN QUE TE VEAN')}</span>
      ${
        TV
          ? `<span class="mt-4 text-[min(2.6vw,3.4vh)] text-yellow-300 ${outline}">${t('OK PARA EMPEZAR')}</span>`
          : `<div class="mt-5 flex gap-3 text-[min(2.6vw,3.4vh)] leading-none">
        <button id="playNormal" class="pointer-events-auto cursor-pointer rounded-lg border-[3px] border-black bg-yellow-300 px-[1.2em] py-[0.5em] text-black transition hover:bg-yellow-200">${t('JUGAR')}</button>
        <button id="playHorror" class="pointer-events-auto cursor-pointer rounded-lg border-[3px] border-black bg-neutral-900 px-[1.2em] py-[0.5em] text-red-300 transition hover:bg-neutral-800">${t('MODO TERROR')}</button>
        <button id="playPixel" class="pointer-events-auto cursor-pointer rounded-lg border-[3px] border-black bg-sky-300 px-[1.2em] py-[0.5em] text-black transition hover:bg-sky-200">${t(PIXEL ? 'VERSIÓN NORMAL' : 'VERSIÓN PIXEL')}</button>
      </div>`
      }
    </div>
    <span class="absolute right-2 bottom-1 font-mono text-xs text-white/80 [text-shadow:0_1px_2px_black]">${VERSION}</span>`
}
