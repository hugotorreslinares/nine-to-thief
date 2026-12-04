import * as THREE from 'three'
import { LITE } from './device.ts'

/** Lado aproximado de cada "pixel de arte" en pixeles de pantalla; cambia con el tamaño de la ventana. */
const ART_PIXELS_TALL = LITE ? 270 : 480
/** Niveles por canal de color: pocos colores dan el aire de paleta limitada. */
const LEVELS = 12
/** Diferencia de profundidad que se considera borde de un objeto. */
const EDGE = 0.0016

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const fragment = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform float levels;
uniform float edge;
varying vec2 vUv;

float bayer(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float i = q.x + q.y * 4.0;
  // Matriz de Bayer 4x4 normalizada.
  float m[16];
  m[0] = 0.0; m[1] = 8.0; m[2] = 2.0; m[3] = 10.0;
  m[4] = 12.0; m[5] = 4.0; m[6] = 14.0; m[7] = 6.0;
  m[8] = 3.0; m[9] = 11.0; m[10] = 1.0; m[11] = 9.0;
  m[12] = 15.0; m[13] = 7.0; m[14] = 13.0; m[15] = 5.0;
  for (int k = 0; k < 16; k++) if (float(k) == i) return m[k] / 16.0 - 0.5;
  return 0.0;
}

void main() {
  vec4 c = texture2D(tColor, vUv);
  float d = texture2D(tDepth, vUv).r;
  float e = 0.0;
  vec2 o[4];
  o[0] = vec2(texel.x, 0.0); o[1] = vec2(-texel.x, 0.0); o[2] = vec2(0.0, texel.y); o[3] = vec2(0.0, -texel.y);
  for (int k = 0; k < 4; k++) {
    float dn = texture2D(tDepth, vUv + o[k]).r;
    // Contorno solo en el borde de lo que está delante (el objeto más cercano), no dentro de superficies planas.
    if (d - dn < -edge) e = 1.0;
  }
  // El objetivo es lineal: se pasa a sRGB antes de reducir la paleta para que las sombras no se aplasten.
  vec3 rgb = pow(max(c.rgb, 0.0), vec3(1.0 / 2.2));
  // Algo más de saturación, como en los sprites.
  float l = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = clamp(mix(vec3(l), rgb, 1.18), 0.0, 1.0);
  vec2 px = vUv / texel;
  rgb = floor(rgb * (levels - 1.0) + 0.5 + bayer(px) * 0.3) / (levels - 1.0);
  rgb = mix(rgb, rgb * 0.28, e);
  gl_FragColor = vec4(rgb, max(c.a, e));
}`

/** Dibuja la escena a baja resolución en un objetivo con profundidad y la amplía sin suavizar. */
export class PixelPass {
  private readonly target = new THREE.WebGLRenderTarget(2, 2, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private readonly material: THREE.ShaderMaterial
  private readonly quad: THREE.Mesh
  private readonly screen = new THREE.Scene()
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  private readonly renderer: THREE.WebGLRenderer

  private readonly rows: number

  /** `rows`: alto en pixeles de arte; más filas, más detalle. */
  constructor(renderer: THREE.WebGLRenderer, rows = ART_PIXELS_TALL) {
    this.rows = rows
    this.renderer = renderer
    this.target.depthTexture = new THREE.DepthTexture(2, 2)
    this.target.depthTexture.minFilter = THREE.NearestFilter
    this.target.depthTexture.magFilter = THREE.NearestFilter
    this.material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        texel: { value: new THREE.Vector2(1, 1) },
        levels: { value: LEVELS },
        edge: { value: EDGE },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    this.quad.frustumCulled = false
    this.screen.add(this.quad)
  }

  /** `width` y `height` en pixeles de pantalla. */
  setSize(width: number, height: number): void {
    const h = this.rows
    const w = Math.max(2, Math.round((width / height) * h))
    this.target.setSize(w, h)
    this.target.depthTexture?.dispose()
    this.target.depthTexture = new THREE.DepthTexture(w, h)
    this.target.depthTexture.minFilter = THREE.NearestFilter
    this.target.depthTexture.magFilter = THREE.NearestFilter
    this.material.uniforms.tDepth = { value: this.target.depthTexture }
    this.material.uniforms.texel = { value: new THREE.Vector2(1 / w, 1 / h) }
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.setRenderTarget(this.target)
    this.renderer.clear()
    this.renderer.render(scene, camera)
    this.renderer.setRenderTarget(null)
    this.renderer.clear()
    this.renderer.render(this.screen, this.cam)
  }
}
