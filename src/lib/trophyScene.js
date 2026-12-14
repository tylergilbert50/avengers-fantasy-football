/**
 * The Stan Lee Award trophy, in 3D: a small hand-rolled WebGL2 renderer for one
 * mesh, in the same spirit as pageCurl.js — no 3D library on the site.
 *
 * The mesh comes from the statue's 3D-print files, simplified and packed into
 * src/assets/stan-lee-trophy.bin (format below). The look is all shader:
 *
 * - **Gold** that is mostly reflection: a fake studio environment (floor,
 *   softbox, horizon band, teal rim) seen through a Fresnel term, so it reads
 *   as polished metal rather than yellow plastic. The base is glossy black.
 * - **Materialise**: the statue builds from the base up. A noisy height
 *   threshold discards everything above the line, and the band just under it
 *   glows molten — the snap, played backwards. Sparks are thrown off the line
 *   on a 2D canvas laid over the top.
 * - **A shine** that sweeps across the gold every few seconds.
 * - **The plaque** on the front of the base. The model's own raised lettering
 *   ("EXCELSIOR / 1922-2018") is pressed flat as the mesh unpacks, and the
 *   winner's name is drawn there instead: a text texture the shader reads as
 *   a bump map, so it stands proud of the plaque the way the original did.
 *
 * Binary layout (little-endian), written by the build script:
 *   'SLT1' | u32 partCount | f32 min[3] | f32 size[3]
 *   per part: u32 vertexCount | u32 indexCount | u32 group (1 = base)
 *             u16 positions[vertexCount*3], padded to 4 bytes
 *             u16|u32 indices[indexCount] (u32 past 65535 vertices), padded to 4
 */

import trophyUrl from '../assets/stan-lee-trophy.bin?url'

let meshPromise = null

/**
 * The plaque's face, in the model file's own units: z = A + B·y + C·x. Fitted
 * to the flat of the plaque around the lettering (it leans back slightly).
 */
const PLAQUE_PLANE = { a: 86.127, b: -0.2675, c: -0.0661 }
/** The box the original lettering sits in, model units. */
const PLAQUE_LETTERS = { x0: 30.5, x1: 62.5, y0: -32.4, y1: -21.1 }
/** The area the new name is laid out in: the plaque inside its frame. */
const PLAQUE_TEXT = { x0: 29.5, x1: 63.5, y0: -33.2, y1: -20.2 }

const plaqueZ = (x, y) => PLAQUE_PLANE.a + PLAQUE_PLANE.b * y + PLAQUE_PLANE.c * x

/** Fetches and unpacks the mesh once; every caller shares the same promise. */
export function loadTrophy() {
  if (!meshPromise) {
    meshPromise = fetch(trophyUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`Trophy model failed to load (HTTP ${response.status}).`)
        return response.arrayBuffer()
      })
      .then(unpack)
    meshPromise.catch(() => {
      meshPromise = null
    })
  }
  return meshPromise
}

/**
 * Turns the packed file into one interleaved-free set of arrays, normalised so
 * the statue stands 1 unit tall with its base at y = 0, centred on x and z.
 */
function unpack(buffer) {
  const view = new DataView(buffer)
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4))
  if (magic !== 'SLT1') throw new Error('Not a trophy model file.')

  const partCount = view.getUint32(4, true)
  const min = [0, 1, 2].map((a) => view.getFloat32(8 + a * 4, true))
  const size = [0, 1, 2].map((a) => view.getFloat32(20 + a * 4, true))
  const scale = 1 / size[1]

  let offset = 32
  const parts = []
  let vertexTotal = 0
  let indexTotal = 0
  for (let p = 0; p < partCount; p++) {
    const vertexCount = view.getUint32(offset, true)
    const indexCount = view.getUint32(offset + 4, true)
    const group = view.getUint32(offset + 8, true)
    offset += 12
    const positions = new Uint16Array(buffer, offset, vertexCount * 3)
    offset += Math.ceil((vertexCount * 6) / 4) * 4
    const wide = vertexCount > 65535
    const indices = wide
      ? new Uint32Array(buffer, offset, indexCount)
      : new Uint16Array(buffer, offset, indexCount)
    offset += Math.ceil((indexCount * (wide ? 4 : 2)) / 4) * 4
    parts.push({ vertexCount, indexCount, group, positions, indices })
    vertexTotal += vertexCount
    indexTotal += indexCount
  }

  const position = new Float32Array(vertexTotal * 3)
  const normal = new Float32Array(vertexTotal * 3)
  const group = new Float32Array(vertexTotal)
  const index = new Uint32Array(indexTotal)

  // Model units -> the normalised space the renderer works in.
  const toLocal = (world, a) => (a === 1 ? world - min[1] : world - (min[a] + size[a] / 2)) * scale

  let vBase = 0
  let iBase = 0
  for (const part of parts) {
    for (let v = 0; v < part.vertexCount; v++) {
      const world = [0, 1, 2].map((a) => min[a] + (part.positions[v * 3 + a] / 65535) * size[a])
      // Press the base's old plaque lettering down into the plaque's face.
      if (part.group === 1) {
        const [x, y, z] = world
        const proud = z - plaqueZ(x, y)
        const inBox =
          x > PLAQUE_LETTERS.x0 && x < PLAQUE_LETTERS.x1 && y > PLAQUE_LETTERS.y0 && y < PLAQUE_LETTERS.y1
        if (inBox && proud > 0.1 && proud < 2) world[2] = plaqueZ(x, y)
      }
      for (let a = 0; a < 3; a++) position[(vBase + v) * 3 + a] = toLocal(world[a], a)
      group[vBase + v] = part.group
    }
    for (let i = 0; i < part.indexCount; i++) index[iBase + i] = part.indices[i] + vBase
    vBase += part.vertexCount
    iBase += part.indexCount
  }

  // Smooth normals: each triangle's area-weighted face normal, summed into its
  // corners. Parts are separate meshes, so seams between them stay sharp.
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3
    const b = index[t + 1] * 3
    const c = index[t + 2] * 3
    const ux = position[b] - position[a]
    const uy = position[b + 1] - position[a + 1]
    const uz = position[b + 2] - position[a + 2]
    const vx = position[c] - position[a]
    const vy = position[c + 1] - position[a + 1]
    const vz = position[c + 2] - position[a + 2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    for (const k of [a, b, c]) {
      normal[k] += nx
      normal[k + 1] += ny
      normal[k + 2] += nz
    }
  }
  for (let k = 0; k < normal.length; k += 3) {
    const length = Math.hypot(normal[k], normal[k + 1], normal[k + 2]) || 1
    normal[k] /= length
    normal[k + 1] /= length
    normal[k + 2] /= length
  }

  // The statue's outline at each height, front-most point included, so sparks
  // can be thrown from where the molten line actually meets the model.
  const BINS = 48
  const profile = Array.from({ length: BINS }, () => ({ minX: Infinity, maxX: -Infinity, maxZ: -Infinity }))
  for (let v = 0; v < vertexTotal; v++) {
    const y = position[v * 3 + 1]
    const bin = profile[Math.min(BINS - 1, Math.max(0, Math.floor(y * BINS)))]
    const x = position[v * 3]
    const z = position[v * 3 + 2]
    if (x < bin.minX) bin.minX = x
    if (x > bin.maxX) bin.maxX = x
    if (z > bin.maxZ) bin.maxZ = z
  }

  // Where the name goes, in normalised space: the text box, and the plaque's
  // plane rewritten as z = a + b·y + c·x in the same space.
  const { a: pa, b: pb, c: pc } = PLAQUE_PLANE
  const plaque = {
    box: [
      toLocal(PLAQUE_TEXT.x0, 0),
      toLocal(PLAQUE_TEXT.y0, 1),
      toLocal(PLAQUE_TEXT.x1, 0),
      toLocal(PLAQUE_TEXT.y1, 1),
    ],
    plane: [
      scale * (pa - (min[2] + size[2] / 2) + pb * min[1] + pc * (min[0] + size[0] / 2)),
      pb,
      pc,
    ],
    aspect: (PLAQUE_TEXT.x1 - PLAQUE_TEXT.x0) / (PLAQUE_TEXT.y1 - PLAQUE_TEXT.y0),
  }

  return { position, normal, group, index, profile, plaque }
}

/**
 * The name for the plaque as a soft-edged white-on-black mask: the shader
 * reads its slope as the letters' bevel. Up to two lines, set as large as
 * they'll go.
 */
function plaqueTexture(name, aspect) {
  const height = 512
  const width = Math.round(height * aspect)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)

  const words = String(name ?? '').trim().toUpperCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return canvas
  const lines = words.length === 1 ? words : [words[0], words.slice(1).join(' ')]
  const family = '"Arial Black", "Helvetica Neue", Arial, sans-serif'

  // Largest size where every line fits the width, capped by the height.
  const lineGap = 1.18
  let fontSize = (height * 0.74) / (lines.length * lineGap)
  ctx.font = `900 ${fontSize}px ${family}`
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width))
  fontSize = Math.min(fontSize, (fontSize * width * 0.86) / widest)

  ctx.font = `900 ${fontSize}px ${family}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fff'
  ctx.filter = `blur(${Math.max(1.5, fontSize * 0.025)}px)`
  const step = fontSize * lineGap
  const top = height / 2 - (step * (lines.length - 1)) / 2
  lines.forEach((line, i) => ctx.fillText(line, width / 2, top + i * step))
  return canvas
}

// ---------- matrices (column-major, as WebGL wants them) ----------

function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2)
  const nf = 1 / (near - far)
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]
}

function lookAt(eye, target, up) {
  let zx = eye[0] - target[0]
  let zy = eye[1] - target[1]
  let zz = eye[2] - target[2]
  let len = Math.hypot(zx, zy, zz)
  zx /= len
  zy /= len
  zz /= len
  let xx = up[1] * zz - up[2] * zy
  let xy = up[2] * zx - up[0] * zz
  let xz = up[0] * zy - up[1] * zx
  len = Math.hypot(xx, xy, xz)
  xx /= len
  xy /= len
  xz /= len
  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx
  return [
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]
}

function multiply(a, b) {
  const out = new Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return out
}

function rotationY(angle) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]
}

function transform(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ]
}

// ---------- shaders ----------

const VERTEX = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in float aGroup;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
out float vGroup;
void main() {
  vec4 world = uModel * vec4(aPosition, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vLocal = aPosition;
  vGroup = aGroup;
  gl_Position = uViewProj * world;
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
in float vGroup;
uniform vec3 uCamera;
uniform float uReveal;
uniform float uTime;
uniform mat4 uModel;
uniform sampler2D uPlaque;
uniform vec4 uPlaqueBox;
uniform vec3 uPlaquePlane;
uniform vec2 uPlaqueTexel;
out vec4 outColor;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

const vec3 KEY = vec3(-0.45, 0.75, 0.55);
const vec3 RIM = vec3(0.75, 0.35, -0.7);

// A dark room with a few big soft lights in it: what the gold reflects.
vec3 environment(vec3 r) {
  vec3 col = mix(vec3(0.03, 0.025, 0.04), vec3(0.55, 0.5, 0.52), smoothstep(-0.15, 0.5, r.y));
  col += vec3(1.4) * pow(max(0.0, 1.0 - abs(r.y - 0.12) * 5.0), 3.0);
  col += vec3(3.2, 3.0, 2.7) * pow(max(dot(r, normalize(KEY)), 0.0), 24.0);
  col += vec3(0.35, 1.1, 1.3) * 1.6 * pow(max(dot(r, normalize(RIM)), 0.0), 10.0);
  col += vec3(1.2, 0.8, 0.5) * 0.6 * pow(max(dot(r, normalize(vec3(0.6, 0.6, 0.6))), 0.0), 6.0);
  return col;
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  // Materialise: everything above the noisy line isn't there yet.
  float grain = noise(vLocal * 34.0) * 0.65 + noise(vLocal * 90.0) * 0.35;
  float edge = uReveal - (vLocal.y + (grain - 0.5) * 0.14);
  if (edge < 0.0) discard;

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(uCamera - vWorld);
  vec3 r = reflect(-v, n);
  float facing = max(dot(n, v), 0.0);
  float fresnel = pow(1.0 - facing, 5.0);

  vec3 color;
  if (vGroup > 0.5) {
    // The plaque: the name's mask read as a bump, tilting the normal at the
    // letters' edges so they catch the light like raised lettering, and the
    // letters themselves in gold.
    float letters = 0.0;
    vec2 puv = (vLocal.xy - uPlaqueBox.xy) / (uPlaqueBox.zw - uPlaqueBox.xy);
    float planeZ = uPlaquePlane.x + uPlaquePlane.y * vLocal.y + uPlaquePlane.z * vLocal.x;
    bool onPlaque = all(greaterThan(puv, vec2(0.0))) && all(lessThan(puv, vec2(1.0)))
      && abs(vLocal.z - planeZ) < 0.004;
    if (onPlaque) {
      // The pressed-flat lettering leaves folded slivers whose own normals
      // point every which way; the plaque is flat, so take its true normal.
      // Only in the middle, though: towards the edge of the box it fades back
      // to the mesh's own shading, so the box doesn't show as a square.
      vec2 inset = min(puv, 1.0 - puv);
      float hold = smoothstep(0.0, 0.065, inset.x) * smoothstep(0.0, 0.15, inset.y);
      vec3 face = normalize(mat3(uModel) * vec3(-uPlaquePlane.z, -uPlaquePlane.y, 1.0));
      n = normalize(mix(n, face, hold));
      letters = smoothstep(0.35, 0.65, texture(uPlaque, puv).r);
      float gx = texture(uPlaque, puv + vec2(uPlaqueTexel.x, 0.0)).r - texture(uPlaque, puv - vec2(uPlaqueTexel.x, 0.0)).r;
      float gy = texture(uPlaque, puv + vec2(0.0, uPlaqueTexel.y)).r - texture(uPlaque, puv - vec2(0.0, uPlaqueTexel.y)).r;
      vec3 tu = normalize(mat3(uModel) * vec3(1.0, 0.0, uPlaquePlane.z));
      vec3 tv = normalize(mat3(uModel) * vec3(0.0, 1.0, uPlaquePlane.y));
      n = normalize(n - (tu * gx + tv * gy) * 1.6);
      r = reflect(-v, n);
      facing = max(dot(n, v), 0.0);
      fresnel = pow(1.0 - facing, 5.0);
    }
    // Glossy black base: a little diffuse, a lot of clear-coat reflection.
    float diffuse = max(dot(n, normalize(KEY)), 0.0);
    vec3 f = vec3(0.04) + 0.96 * fresnel;
    color = vec3(0.015, 0.014, 0.02) * (0.3 + diffuse) + environment(r) * f * 0.9;
    if (letters > 0.0) {
      vec3 gold = vec3(1.0, 0.74, 0.32);
      vec3 gf = gold + (vec3(1.0) - gold) * fresnel;
      vec3 lettering = environment(r) * gf + gold * 0.12;
      color = mix(color, lettering, letters);
    }
  } else {
    vec3 gold = vec3(1.0, 0.74, 0.32);
    vec3 f = gold + (vec3(1.0) - gold) * fresnel;
    color = environment(r) * f;
    color += gold * 0.06;
    // A highlight that sweeps across the statue every few seconds.
    float sweep = fract(uTime * 0.12) * 3.0 - 1.0;
    float band = 1.0 - smoothstep(0.0, 0.06, abs(vLocal.y + vLocal.x * 0.6 - sweep));
    color += vec3(1.0, 0.9, 0.7) * band * 0.9 * (0.4 + fresnel);
  }

  // The molten band under the line, hottest right at it.
  float glow = 1.0 - smoothstep(0.0, 0.04, edge);
  color = mix(color, vec3(1.0, 0.45, 0.08) * 3.5, glow * 0.85);
  color += vec3(1.0, 0.95, 0.75) * pow(glow, 6.0) * 6.0;

  color = aces(color * 1.15);
  outColor = vec4(pow(color, vec3(1.0 / 2.2)), 1.0);
}`

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Trophy shader failed to compile: ${log}`)
  }
  return shader
}

const easeOutCubic = (t) => 1 - (1 - t) ** 3
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const clamp01 = (t) => Math.min(1, Math.max(0, t))

/** How long the statue takes to build itself, in ms. */
const REVEAL_MS = 5200

/** How long the statue takes to build itself, for anything timed to it. */
export const TROPHY_BUILD_MS = REVEAL_MS

/**
 * Sets the trophy up on `canvas`, with sparks and embers on `fxCanvas`.
 * Returns null when WebGL2 isn't available, so the caller can fall back.
 *
 * @returns {{ play(): Promise<void>, showNow(): void, destroy(): void } | null}
 */
export function createTrophyScene(canvas, fxCanvas, mesh, { plaqueName = '' } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true })
  if (!gl) return null
  const fx = fxCanvas.getContext('2d')

  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Trophy shader failed to link: ${gl.getProgramInfoLog(program)}`)
  }

  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const buffers = []
  const attribute = (name, data, size) => {
    const buffer = gl.createBuffer()
    buffers.push(buffer)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    const location = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0)
  }
  attribute('aPosition', mesh.position, 3)
  attribute('aNormal', mesh.normal, 3)
  attribute('aGroup', mesh.group, 1)
  const indexBuffer = gl.createBuffer()
  buffers.push(indexBuffer)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.STATIC_DRAW)
  gl.bindVertexArray(null)

  const uniform = (name) => gl.getUniformLocation(program, name)
  const u = {
    model: uniform('uModel'),
    viewProj: uniform('uViewProj'),
    camera: uniform('uCamera'),
    reveal: uniform('uReveal'),
    time: uniform('uTime'),
    plaque: uniform('uPlaque'),
    plaqueBox: uniform('uPlaqueBox'),
    plaquePlane: uniform('uPlaquePlane'),
    plaqueTexel: uniform('uPlaqueTexel'),
  }

  // The name on the plaque.
  const plaqueImage = plaqueTexture(plaqueName, mesh.plaque.aspect)
  const plaqueTex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, plaqueTex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plaqueImage)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.useProgram(program)
  gl.uniform1i(u.plaque, 0)
  gl.uniform4fv(u.plaqueBox, mesh.plaque.box)
  gl.uniform3fv(u.plaquePlane, mesh.plaque.plane)
  gl.uniform2f(u.plaqueTexel, 1.5 / plaqueImage.width, 1.5 / plaqueImage.height)

  // ---------- state ----------
  let width = 0
  let height = 0
  let frame = 0
  let destroyed = false
  const startedAt = performance.now()
  let revealStart = null
  let revealDone = null
  let reveal = -0.1

  // Spin: it arrives turning, then settles facing front and sways. A drag
  // takes over the angle and lets go with momentum.
  let angle = Math.PI * 1.6
  let velocity = 0
  let dragging = false
  let lastX = 0
  let userAngle = 0

  const sparks = []
  const embers = Array.from({ length: 70 }, () => newEmber(true))

  function newEmber(anywhere) {
    return {
      x: Math.random(),
      y: anywhere ? Math.random() : 1.05,
      r: 0.6 + Math.random() * 1.8,
      speed: 0.00025 + Math.random() * 0.0006,
      drift: (Math.random() - 0.5) * 0.0004,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.15 + Math.random() * 0.45,
    }
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    fxCanvas.width = Math.round(width * dpr)
    fxCanvas.height = Math.round(height * dpr)
    fx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)

  const onDown = (event) => {
    dragging = true
    lastX = event.clientX
    velocity = 0
    canvas.setPointerCapture?.(event.pointerId)
  }
  const onMove = (event) => {
    if (!dragging) return
    const dx = event.clientX - lastX
    lastX = event.clientX
    velocity = dx * 0.008
    userAngle += velocity
  }
  const onUp = () => {
    dragging = false
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)

  let resolvePlay = null

  function camera(now) {
    // Pushes in as the statue builds, then breathes.
    const intro = revealStart == null ? 0 : easeOutCubic(clamp01((now - revealStart) / (REVEAL_MS + 1800)))
    const distance = 4.7 - intro * 1.5
    const bob = Math.sin((now - startedAt) / 2400) * 0.025
    // A narrow screen needs to stand further back to fit the statue's width.
    const aspect = width / Math.max(1, height)
    const fit = aspect < 1 ? Math.min(1.9, 1 / aspect) * 0.95 : 1
    const eye = [0, 0.7 + bob + (1 - intro) * 0.35, distance * Math.max(1, fit)]
    // A little lower on a phone, which lifts the statue clear of the
    // caption along the bottom.
    const target = [0, aspect < 1 ? 0.48 : 0.56, 0]
    return { eye, view: lookAt(eye, target, [0, 1, 0]) }
  }

  function frameAt(now) {
    if (destroyed) return
    const t = (now - startedAt) / 1000

    // Reveal progress, eased so it lingers on the face.
    if (revealStart != null) {
      const p = clamp01((now - revealStart) / REVEAL_MS)
      reveal = -0.08 + easeInOutCubic(p) * 1.2
      if (p >= 1 && resolvePlay) {
        revealDone = now
        const done = resolvePlay
        resolvePlay = null
        done()
      }
    }

    // Spin into place during the reveal, then a slow sway; drags add on top.
    let base
    if (revealStart == null) base = Math.PI * 1.6
    else {
      const p = easeOutCubic(clamp01((now - revealStart) / (REVEAL_MS + 1200)))
      base = Math.PI * 1.6 * (1 - p)
    }
    const sway = revealDone ? Math.sin((now - revealDone) / 3200) * 0.45 : 0
    if (!dragging) {
      userAngle += velocity
      velocity *= 0.95
      // Drift back home once let go.
      if (Math.abs(velocity) < 0.0005) userAngle *= 0.985
    }
    angle = base + sway + userAngle

    const { eye, view } = camera(now)
    const aspect = width / Math.max(1, height)
    const viewProj = multiply(perspective((30 * Math.PI) / 180, aspect, 0.05, 50), view)
    const model = rotationY(angle)

    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.useProgram(program)
    gl.uniformMatrix4fv(u.model, false, model)
    gl.uniformMatrix4fv(u.viewProj, false, viewProj)
    gl.uniform3fv(u.camera, eye)
    gl.uniform1f(u.reveal, reveal)
    gl.uniform1f(u.time, t)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, plaqueTex)
    gl.bindVertexArray(vao)
    gl.drawElements(gl.TRIANGLES, mesh.index.length, gl.UNSIGNED_INT, 0)
    gl.bindVertexArray(null)

    drawFx(now, viewProj, model)
    frame = requestAnimationFrame(frameAt)
  }

  function toScreen(m, x, y, z) {
    const [cx, cy, , cw] = transform(m, x, y, z)
    return [((cx / cw) * 0.5 + 0.5) * width, (1 - ((cy / cw) * 0.5 + 0.5)) * height]
  }

  function drawFx(now, viewProj, model) {
    fx.clearRect(0, 0, width, height)
    const mvp = multiply(viewProj, model)

    // Sparks off the molten line while the statue is building.
    if (revealStart != null && reveal > 0 && reveal < 1.02) {
      const bin = mesh.profile[Math.min(mesh.profile.length - 1, Math.floor(clamp01(reveal) * mesh.profile.length))]
      if (bin && Number.isFinite(bin.minX)) {
        for (let k = 0; k < 7; k++) {
          const x = bin.minX + Math.random() * (bin.maxX - bin.minX)
          const [sx, sy] = toScreen(mvp, x, clamp01(reveal), bin.maxZ * Math.random())
          sparks.push({
            x: sx,
            y: sy,
            vx: (Math.random() - 0.5) * 5,
            vy: -1.5 - Math.random() * 4.5,
            life: 1,
            decay: 0.012 + Math.random() * 0.03,
            size: 0.8 + Math.random() * 2.2,
          })
        }
      }
    }

    fx.globalCompositeOperation = 'lighter'
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]
      s.x += s.vx
      s.y += s.vy
      s.vy += 0.09
      s.vx *= 0.985
      s.life -= s.decay
      if (s.life <= 0) {
        sparks.splice(i, 1)
        continue
      }
      const hot = s.life > 0.6
      fx.fillStyle = hot ? `rgba(255, 240, 200, ${s.life})` : `rgba(255, ${120 + s.life * 120}, 40, ${s.life})`
      fx.beginPath()
      fx.arc(s.x, s.y, s.size * s.life + 0.3, 0, Math.PI * 2)
      fx.fill()
    }

    // Embers drifting up through the whole scene.
    const elapsed = (now - startedAt) / 1000
    for (let i = 0; i < embers.length; i++) {
      const e = embers[i]
      e.y -= e.speed
      e.x += e.drift + Math.sin(elapsed + e.phase) * 0.0003
      if (e.y < -0.05) embers[i] = newEmber(false)
      const twinkle = 0.6 + 0.4 * Math.sin(elapsed * 3 + e.phase)
      fx.fillStyle = `rgba(255, 200, 110, ${e.alpha * twinkle})`
      fx.beginPath()
      fx.arc(e.x * width, e.y * height, e.r, 0, Math.PI * 2)
      fx.fill()
    }
    fx.globalCompositeOperation = 'source-over'
  }

  frame = requestAnimationFrame(frameAt)

  return {
    /** Builds the statue; resolves once it's whole. */
    play() {
      revealStart = performance.now()
      return new Promise((resolve) => {
        resolvePlay = resolve
      })
    },
    /** Skips straight to the finished statue (reduced motion). */
    showNow() {
      revealStart = performance.now() - REVEAL_MS * 2
      reveal = 1.2
      revealDone = performance.now()
    },
    destroy() {
      destroyed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      for (const buffer of buffers) gl.deleteBuffer(buffer)
      gl.deleteVertexArray(vao)
      gl.deleteTexture(plaqueTex)
      gl.deleteProgram(program)
    },
  }
}
