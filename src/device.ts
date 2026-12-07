/** Pantalla táctil (celular o tableta). */
export const TOUCH = matchMedia('(pointer: coarse)').matches

/** Televisor Android: sin puntero ni teclado, solo el mando a distancia (flechas, OK, Atrás). */
export const TV = !TOUCH && (/Android/i.test(navigator.userAgent) || new URLSearchParams(location.search).has('tv'))

/** GPU débil (los televisores baratos traen Mali-470): menos polígonos, materiales simples y sin sombras. */
export const LITE = TV

/** ?modo=terror: oficina a oscuras, linterna en la mano y música inquietante. */
export const HORROR = new URLSearchParams(location.search).get('modo') === 'terror'

/** ?estilo=pixel: la escena se dibuja a baja resolución, con paleta reducida y contorno, como pixel art. */
export const PIXEL = new URLSearchParams(location.search).get('estilo') === 'pixel'

/** ?vista=fps: primera persona. La cámara va en los ojos del jugador y mira con el ratón (prototipo, un solo jugador). */
export const FPS = new URLSearchParams(location.search).get('vista') === 'fps'

/** ?vista=tps: tercera persona sobre el hombro, al estilo Resident Evil 4. Mismos controles que ?vista=fps, pero con el personaje a la vista. */
export const TPS = new URLSearchParams(location.search).get('vista') === 'tps'
