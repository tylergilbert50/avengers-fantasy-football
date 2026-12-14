// Turns the Stan Lee statue's 3D-print STL parts into one small binary mesh
// file the site can load. Each part is welded (STL repeats every vertex per
// triangle), simplified with meshoptimizer to a triangle budget, then
// quantised to 16-bit positions.
//
// Output layout (little-endian):
//   'SLT1' | u32 partCount | f32 min[3] | f32 size[3]
//   per part: u32 vertexCount | u32 indexCount | u32 group
//             u16 positions[vertexCount*3] (padded to 4 bytes)
//             u16|u32 indices[indexCount]  (u32 when vertexCount > 65535; padded to 4)
//
// usage (meshoptimizer is only needed for this, so it is not a dependency):
//   npm install --no-save meshoptimizer@0.22
//   node scripts/trophy/build.mjs <folder of STLs> src/assets/stan-lee-trophy.bin
//
// The source is the statue's 3D-print model (stan-lee-marvel-model_files.zip).
// Two of its files are skipped: stan_lee_base-1.stl duplicates the base, and
// stan_lee_cabeca2.stl is a spare head sat at the origin.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MeshoptSimplifier } from 'meshoptimizer'

const [dir, out] = process.argv.slice(2)

// Triangle budget per part, by how much detail it carries. group 1 = base.
const PARTS = [
  ['stan_lee_cabeca.stl', 26000],
  ['stan_lee_peito.stl', 16000],
  ['stan_lee_pernas.stl', 14000],
  ['stan_lee_mao.stl', 9000],
  ['stan_lee_manopla.stl', 12000],
  ['stan_lee_bracodireito.stl', 7000],
  ['stan_lee_bracoesquerdo.stl', 7000],
  ['stan_lee_escudo.stl', 12000],
  ['stan_lee_capaceteiron.stl', 10000],
  ['stan_lee_apoiocadeira.stl', 7000],
  ['stan_lee_bracoscadeira.stl', 9000],
  ['stan_lee_pescadeirafrente.stl', 5000],
  ['stan_lee_pescadeiratras.stl', 5000],
  ['stan_lee_sustentopernascadeiradireita.stl', 3000],
  ['stan_lee_sustentopernascadeiraesquerdo.stl', 3000],
  ['stan_lee_livros.stl', 8000],
  ['stan_lee_livrosdetras.stl', 9000],
  ['stan_lee_livrosmartelo.stl', 6000],
  ['stan_lee_livrosmascaraaranha.stl', 14000],
  ['stan_lee_base.stl', 14000, 1],
]

await MeshoptSimplifier.ready

function readStl(path) {
  const buf = readFileSync(path)
  const count = buf.readUInt32LE(80)
  const tri = new Float32Array(count * 9)
  for (let t = 0; t < count; t++) {
    const o = 84 + t * 50 + 12
    for (let k = 0; k < 9; k++) tri[t * 9 + k] = buf.readFloatLE(o + k * 4)
  }
  return tri
}

/** Shares identical corners between triangles, so the mesh is connected. */
function weld(tri) {
  const bits = new Uint32Array(tri.buffer)
  const map = new Map()
  const positions = []
  const indices = new Uint32Array(tri.length / 3)
  for (let v = 0; v < tri.length / 3; v++) {
    const key = `${bits[v * 3]},${bits[v * 3 + 1]},${bits[v * 3 + 2]}`
    let index = map.get(key)
    if (index === undefined) {
      index = positions.length / 3
      map.set(key, index)
      positions.push(tri[v * 3], tri[v * 3 + 1], tri[v * 3 + 2])
    }
    indices[v] = index
  }
  return { positions: new Float32Array(positions), indices }
}

/** Drops the vertices the simplified index buffer no longer uses. */
function compact(positions, indices) {
  const remap = new Int32Array(positions.length / 3).fill(-1)
  const kept = []
  const out = new Uint32Array(indices.length)
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i]
    if (remap[v] < 0) {
      remap[v] = kept.length / 3
      kept.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
    }
    out[i] = remap[v]
  }
  return { positions: new Float32Array(kept), indices: out }
}

const parts = []
const min = [Infinity, Infinity, Infinity]
const max = [-Infinity, -Infinity, -Infinity]
let total = 0

for (const [name, budget, group = 0] of PARTS) {
  const started = Date.now()
  const welded = weld(readStl(join(dir, name)))
  const [simplified] = MeshoptSimplifier.simplify(
    welded.indices, welded.positions, 3, Math.min(welded.indices.length, budget * 3), 0.05,
  )
  const part = compact(welded.positions, simplified)
  for (let i = 0; i < part.positions.length; i++) {
    const a = i % 3
    if (part.positions[i] < min[a]) min[a] = part.positions[i]
    if (part.positions[i] > max[a]) max[a] = part.positions[i]
  }
  parts.push({ ...part, group })
  total += part.indices.length / 3
  console.log(`${name.padEnd(46)} ${welded.indices.length / 3} -> ${part.indices.length / 3} tris (${Date.now() - started}ms)`)
}

const size = max.map((m, a) => m - min[a])
const chunks = []
const header = Buffer.alloc(4 + 4 + 24)
header.write('SLT1', 0, 'ascii')
header.writeUInt32LE(parts.length, 4)
for (let a = 0; a < 3; a++) {
  header.writeFloatLE(min[a], 8 + a * 4)
  header.writeFloatLE(size[a], 20 + a * 4)
}
chunks.push(header)
const pad4 = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b)

for (const part of parts) {
  const count = part.positions.length / 3
  const head = Buffer.alloc(12)
  head.writeUInt32LE(count, 0)
  head.writeUInt32LE(part.indices.length, 4)
  head.writeUInt32LE(part.group, 8)
  const q = new Uint16Array(part.positions.length)
  for (let i = 0; i < q.length; i++) {
    const a = i % 3
    q[i] = Math.round(((part.positions[i] - min[a]) / size[a]) * 65535)
  }
  const idx = count > 65535 ? new Uint32Array(part.indices) : new Uint16Array(part.indices)
  chunks.push(head, pad4(Buffer.from(q.buffer)), pad4(Buffer.from(idx.buffer)))
}

const file = Buffer.concat(chunks)
writeFileSync(out, file)
console.log(`\n${total} triangles, ${(file.length / 1024 / 1024).toFixed(2)} MB -> ${out}`)
console.log('bounds min', min.map((x) => x.toFixed(1)).join(','), 'size', size.map((x) => x.toFixed(1)).join(','))
