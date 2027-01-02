import { OrbitControls, PerformanceMonitor } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import clsx from 'clsx'
import { type RefObject, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as Controls } from 'three-stdlib'
import { duration, percent } from '../utils/format'
import { RING_GAP, type SceneModel, type SceneNode } from './model'
import { core, gauge, light, MAX_SLOTS, plane, ribbon, ripple } from './shaders'

export const HEALTH = { healthy: '#35d6a0', degraded: '#f2b85b', down: '#ff5368', unknown: '#6b7a90' }

export interface SceneHandle {
  zoom: (factor: number) => void
  turn: (angle: number) => void
  reset: () => void
}
export interface SceneProps {
  model: SceneModel
  selected: string | null
  onSelect: (id: string | null) => void
  /** Services the camera should frame. Empty means all of them. */
  focus?: string[]
  /** Share of the width covered by panels on the left and right, so the view stays centred. */
  inset?: [left: number, right: number]
  still: boolean
  visible: boolean
  /** Readings are old: lights stop, because moving lights would look live. */
  stale: boolean
  onLost: () => void
  handle?: RefObject<SceneHandle | null>
}

const SEGMENTS = 28
const CAPACITY = 1600
const dummy = new THREE.Object3D()
const colour = new THREE.Color()

/** Current values drift towards the model, so a change of state is seen and never jumps. */
function useMoving(model: SceneModel, selected: string | null, still: boolean) {
  const state = useRef(new Map<string, { at: THREE.Vector3; radius: number; tint: THREE.Color; values: number[]; error: number }>())
  const settled = useRef(false)
  // biome-ignore lint: any new model starts a new movement
  useEffect(() => void (settled.current = false), [model, selected])
  const step = (dt: number) => {
    const ease = still ? 1 : 1 - Math.exp(-dt * 3.2)
    const incident = model.nodes.some((n) => n.order !== null)
    let moving = false
    for (const n of model.nodes) {
      const values = [
        Math.min(1, Math.log10(1 + n.rps) / 2),
        n.order !== null || n.health === 'down' || n.health === 'degraded' ? 1 : 0,
        n.id === selected ? 1 : 0,
        incident && n.order === null ? 1 : 0,
      ]
      colour.set(HEALTH[n.health])
      let s = state.current.get(n.id)
      if (!s) {
        s = { at: new THREE.Vector3(...n.position), radius: still ? n.radius : 0.01, tint: colour.clone(), values, error: n.errorRate ?? 0 }
        state.current.set(n.id, s)
      }
      const gap = Math.abs(s.radius - n.radius) + s.at.distanceTo(dummy.position.set(...n.position)) + s.values.reduce((sum, v, i) => sum + Math.abs(v - values[i]), 0)
      if (gap > 0.002) moving = true
      s.at.lerp(dummy.position, ease)
      s.radius += (n.radius - s.radius) * ease
      s.tint.lerp(colour, ease)
      s.error += ((n.errorRate ?? 0) - s.error) * ease
      s.values = s.values.map((v, i) => v + (values[i] - v) * ease)
    }
    const was = settled.current
    settled.current = !moving
    return !was || moving
  }
  return { state: state.current, step }
}

function World({ model, selected, onSelect, still, stale, labels }: SceneProps & { labels: Labels }) {
  const { state, step } = useMoving(model, selected, still)
  const invalidate = useThree((s) => s.invalidate)
  // biome-ignore lint: draw again when the data changes, also when nothing is animated
  useEffect(() => invalidate(), [model, selected, invalidate])
  const count = Math.max(1, model.nodes.length)
  const cores = useRef<THREE.InstancedMesh>(null)
  const gauges = useRef<THREE.InstancedMesh>(null)
  const ripples = useRef<THREE.InstancedMesh>(null)
  const stems = useRef<THREE.LineSegments>(null)

  const shared = useMemo(() => {
    const attribute = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size)
    const tint = attribute(3)
    const values = attribute(4)
    const error = attribute(1)
    const alarm = attribute(1)
    const delay = attribute(1)
    const sphere = new THREE.IcosahedronGeometry(1, 5)
    sphere.setAttribute('aColor', tint)
    sphere.setAttribute('aState', values)
    const card = new THREE.PlaneGeometry(2, 2)
    card.setAttribute('aColor', tint)
    card.setAttribute('aState', values)
    card.setAttribute('aError', error)
    const disc = new THREE.PlaneGeometry(2, 2)
    disc.setAttribute('aAlarm', alarm)
    disc.setAttribute('aDelay', delay)
    const stem = new THREE.BufferGeometry()
    stem.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3))
    return { tint, values, error, alarm, delay, sphere, card, disc, stem }
  }, [count])

  const time = useMemo(() => ({ value: 0 }), [])
  const travel = useMemo(() => ({ value: new Array<number>(MAX_SLOTS).fill(0) }), [])
  const scale = useMemo(() => ({ value: 100 }), [])
  const extent = (model.rings + 1.6) * RING_GAP
  const materials = useMemo(() => {
    const make = (s: { vertex: string; fragment: string }, uniforms: object, options: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader: s.vertex, fragmentShader: s.fragment, uniforms: uniforms as never, ...options })
    const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
    return {
      core: make(core, { uTime: time }),
      gauge: make(gauge, { uTime: time }, glow),
      ripple: make(ripple, { uTime: time }, { ...glow, side: THREE.DoubleSide }),
      plane: make(plane, { uGap: { value: RING_GAP }, uRings: { value: model.rings }, uExtent: { value: extent } }, { ...glow, side: THREE.DoubleSide }),
      ribbon: make(ribbon, { uWidth: { value: 0.045 } }, { ...glow, side: THREE.DoubleSide }),
      light: make(light, { uTravel: travel, uScale: scale }, glow),
    }
  }, [time, travel, scale, model.rings, extent])

  const ribbons = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const verts = model.links.length * (SEGMENTS + 1) * 2
    for (const [name, size] of [['position', 3], ['aNext', 3], ['aTint', 3], ['aSide', 1], ['aAlong', 1], ['aSlot', 1]] as const)
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(verts * size), size))
    const index: number[] = []
    model.links.forEach((_, l) => {
      for (let i = 0; i <= SEGMENTS; i++) {
        const v = (l * (SEGMENTS + 1) + i) * 2
        for (const side of [0, 1]) {
          g.attributes.aSide.setX(v + side, side ? 1 : -1)
          g.attributes.aAlong.setX(v + side, i / SEGMENTS)
        }
        if (i < SEGMENTS) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
      }
    })
    g.setIndex(index)
    return g
  }, [model.links.length]) // biome-ignore lint: only the number of links matters here

  const lights = useMemo(() => {
    const g = new THREE.BufferGeometry()
    for (const [name, size] of [['position', 3], ['aMid', 3], ['aEnd', 3], ['aPhase', 1], ['aSlot', 1], ['aFailed', 1]] as const)
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(CAPACITY * size), size))
    g.setDrawRange(0, 0)
    return g
  }, [])

  const stars = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const p = new Float32Array(420 * 3)
    for (let i = 0; i < 420; i++) {
      // A fixed sequence, so the sky is the same on every visit.
      const u = ((i * 0.754877) % 1) * 2 - 1
      const a = ((i * 0.569840) % 1) * Math.PI * 2
      const d = 48 + ((i * 0.3719) % 1) * 30
      const s = Math.sqrt(1 - u * u)
      p.set([Math.cos(a) * s * d, u * d, Math.sin(a) * s * d], i * 3)
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3))
    return g
  }, [])

  // Free GPU memory when a piece is replaced or the page is left.
  useEffect(() => () => [shared.sphere, shared.card, shared.disc, shared.stem].forEach((g) => g.dispose()), [shared])
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials])
  useEffect(() => () => ribbons.dispose(), [ribbons])
  useEffect(() => () => [lights, stars].forEach((g) => g.dispose()), [lights, stars])

  useFrame(({ gl, size, camera }, delta) => {
    const dt = Math.min(delta, 0.1)
    if (!still && !stale) {
      time.value += dt
      model.links.forEach((l, i) => {
        travel.value[i % MAX_SLOTS] = (travel.value[i % MAX_SLOTS] + l.speed * dt) % 1
      })
    }
    scale.value = size.height * gl.getPixelRatio() * 0.16
    if (step(dt)) place()
    for (const n of model.nodes) {
      const element = labels.current.get(n.id)
      const s = state.get(n.id)
      if (!element || !s) continue
      dummy.position.copy(s.at)
      dummy.position.y += s.radius * 1.72
      dummy.position.project(camera)
      const shown = dummy.position.z < 1
      element.style.visibility = shown ? 'visible' : 'hidden'
      element.style.transform = `translate(${((dummy.position.x + 1) / 2) * size.width}px, ${((1 - dummy.position.y) / 2) * size.height}px)`
    }
  })

  function place() {
    model.nodes.forEach((n, i) => {
      const s = state.get(n.id)
      if (!s) return
      dummy.rotation.set(0, 0, 0)
      dummy.position.copy(s.at)
      dummy.scale.setScalar(s.radius)
      dummy.updateMatrix()
      cores.current?.setMatrixAt(i, dummy.matrix)
      gauges.current?.setMatrixAt(i, dummy.matrix)
      shared.tint.setXYZ(i, s.tint.r, s.tint.g, s.tint.b)
      shared.values.setXYZW(i, s.values[0], s.values[1], s.values[2], s.values[3])
      shared.error.setX(i, s.error)
      dummy.position.y = 0.02
      dummy.rotation.x = -Math.PI / 2
      dummy.scale.setScalar(3.1)
      dummy.updateMatrix()
      ripples.current?.setMatrixAt(i, dummy.matrix)
      shared.alarm.setX(i, n.order !== null || n.health === 'down' || n.health === 'degraded' ? s.values[1] : 0)
      shared.delay.setX(i, (n.order ?? 0) * 0.55)
      shared.stem.attributes.position.setXYZ(i * 2, s.at.x, 0, s.at.z)
      shared.stem.attributes.position.setXYZ(i * 2 + 1, s.at.x, Math.max(0, s.at.y - s.radius), s.at.z)
    })
    for (const mesh of [cores.current, gauges.current, ripples.current]) if (mesh) mesh.instanceMatrix.needsUpdate = true
    for (const a of [shared.tint, shared.values, shared.error, shared.alarm, shared.delay, shared.stem.attributes.position]) a.needsUpdate = true

    let drawn = 0
    const incident = model.links.some((l) => l.affected)
    model.links.forEach((l, index) => {
      const a = state.get(model.nodes[l.from].id)?.at
      const b = state.get(model.nodes[l.to].id)?.at
      if (!a || !b) return
      const mid = a.clone().add(b).multiplyScalar(0.5)
      mid.y = Math.max(a.y, b.y) + a.distanceTo(b) * 0.16
      const at = (t: number, out: THREE.Vector3) => out.copy(a).multiplyScalar((1 - t) ** 2).addScaledVector(mid, 2 * t * (1 - t)).addScaledVector(b, t * t)
      const tint = l.affected ? [0.85, 0.07, 0.11] : incident ? [0.02, 0.05, 0.12] : [0.05, 0.22, 0.72]
      const p = new THREE.Vector3()
      for (let i = 0; i <= SEGMENTS; i++) {
        const v = (index * (SEGMENTS + 1) + i) * 2
        for (const side of [0, 1]) {
          at(i / SEGMENTS, p)
          ribbons.attributes.position.setXYZ(v + side, p.x, p.y, p.z)
          at(i / SEGMENTS + 0.02, p)
          ribbons.attributes.aNext.setXYZ(v + side, p.x, p.y, p.z)
          ribbons.attributes.aTint.setXYZ(v + side, tint[0], tint[1], tint[2])
        }
      }
      for (let i = 0; i < l.particles && drawn < CAPACITY; i++, drawn++) {
        lights.attributes.position.setXYZ(drawn, a.x, a.y, a.z)
        lights.attributes.aMid.setXYZ(drawn, mid.x, mid.y, mid.z)
        lights.attributes.aEnd.setXYZ(drawn, b.x, b.y, b.z)
        // Uneven gaps look like traffic. Failures are spread through the stream.
        lights.attributes.aPhase.setX(drawn, (i + 0.35 * Math.sin(i * 12.9898)) / l.particles)
        lights.attributes.aSlot.setX(drawn, index % MAX_SLOTS)
        lights.attributes.aFailed.setX(drawn, Math.floor(((i + 1) * l.failed) / l.particles) > Math.floor((i * l.failed) / l.particles) ? 1 : 0)
      }
    })
    lights.setDrawRange(0, drawn)
    for (const g of [ribbons, lights]) for (const a of Object.values(g.attributes)) (a as THREE.BufferAttribute).needsUpdate = true
  }

  return (
    <>
      <points geometry={stars} frustumCulled={false}>
        <pointsMaterial size={0.16} color="#8fb4e6" transparent opacity={0.34} depthWrite={false} />
      </points>
      <mesh rotation-x={-Math.PI / 2} material={materials.plane}>
        <planeGeometry args={[extent * 2, extent * 2]} />
      </mesh>
      <lineSegments ref={stems} geometry={shared.stem} frustumCulled={false}>
        <lineBasicMaterial color="#35506f" transparent opacity={0.75} />
      </lineSegments>
      <instancedMesh key={`r${count}`} ref={ripples} args={[shared.disc, materials.ripple, count]} frustumCulled={false} />
      {model.links.length > 0 && <mesh geometry={ribbons} material={materials.ribbon} frustumCulled={false} />}
      <points geometry={lights} material={materials.light} frustumCulled={false} />
      <instancedMesh
        key={`c${count}`}
        ref={cores}
        args={[shared.sphere, materials.core, count]}
        frustumCulled={false}
        onClick={(e) => {
          e.stopPropagation()
          if (e.instanceId !== undefined) onSelect(model.nodes[e.instanceId]?.id ?? null)
        }}
      />
      <instancedMesh key={`g${count}`} ref={gauges} args={[shared.card, materials.gauge, count]} frustumCulled={false} raycast={() => null} />
    </>
  )
}

type Labels = RefObject<Map<string, HTMLElement>>

/** Plain HTML over the canvas: sharp text that the page can style. Only the position is set here. */
function Label({ node, labels, selected, crowded, dim, onSelect }: { node: SceneNode; labels: Labels; selected: boolean; crowded: boolean; dim: boolean; onSelect: (id: string) => void }) {
  const quiet = crowded && !selected && node.health === 'healthy'
  return (
    <div
      ref={(element) => {
        if (element) labels.current.set(node.id, element)
        else labels.current.delete(node.id)
      }}
      className="absolute top-0 left-0 will-change-transform"
      style={{ visibility: 'hidden' }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={() => onSelect(node.id)}
        className={clsx('pointer-events-auto block -translate-x-1/2 -translate-y-full px-2 pb-1 text-center leading-tight whitespace-nowrap transition-opacity', dim ? 'opacity-45' : quiet && 'opacity-60')}
      >
        <span className={clsx('block text-[13px] font-medium [text-shadow:0_0_6px_#07090d,0_0_3px_#07090d]', selected ? 'text-live' : 'text-ink')}>{node.name}</span>
        {!quiet && (
          <span className="readout block text-[11px] text-[#b6c4d8] [text-shadow:0_0_6px_#07090d,0_0_3px_#07090d]">
            {duration(node.p95)}
            {node.errorRate ? <span className="text-bad"> {percent(node.errorRate)} err</span> : ''}
          </span>
        )}
      </button>
    </div>
  )
}

function Rig({ model, focus = [], inset = [0, 0], still, handle }: SceneProps) {
  const controls = useRef<Controls>(null)
  const { camera, size, invalidate } = useThree()
  const goal = useRef<{ target: THREE.Vector3; position: THREE.Vector3 } | null>(null)
  const arrived = useRef(false)
  const key = `${focus.join()}|${model.nodes.map((n) => n.id).join()}|${model.rings}`

  /** Look at the centre of the chosen services from far enough away to see them all. */
  const frame = (direction?: THREE.Vector3) => {
    const some = focus.length ? model.nodes.filter((n) => focus.includes(n.id) || focus.includes(n.name)) : model.nodes
    const nodes = some.length ? some : model.nodes
    if (!nodes.length) return
    const box = new THREE.Box3()
    for (const n of nodes) {
      box.expandByPoint(new THREE.Vector3(...n.position))
      box.expandByPoint(new THREE.Vector3(n.position[0], 0, n.position[2])) // Its foot on the plane.
    }
    const target = box.getCenter(new THREE.Vector3())
    const open = Math.max(0.35, 1 - inset[0] - inset[1])
    const aspect = (size.width * open) / size.height
    const reach = Math.max(box.getSize(new THREE.Vector3()).length() / 2 + 1.5, focus.length ? 3.2 : 4.6)
    const distance = (reach / Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)) * Math.max(0.86, 1.22 / aspect)
    const from = direction ?? new THREE.Vector3(0.42, 0.56, 1)
    goal.current = { target, position: target.clone().add(from.clone().normalize().multiplyScalar(Math.min(distance, 58))) }
    invalidate()
  }

  // biome-ignore lint: reframe only when the chosen services or the canvas shape change
  useEffect(() => {
    const now = controls.current
    frame(arrived.current && now ? camera.position.clone().sub(now.target) : undefined)
    if (!goal.current) return
    if (still || !arrived.current) {
      // The first view starts a little further out, then moves in.
      camera.position.copy(goal.current.position)
      if (!still) camera.position.sub(goal.current.target).multiplyScalar(1.45).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.5).add(goal.current.target)
      now?.target.copy(goal.current.target)
      now?.update()
      arrived.current = true
    }
  }, [key, size.width > 0, still])

  // Panels cover part of the canvas, so the picture is shifted into the open part.
  useEffect(() => {
    const c = camera as THREE.PerspectiveCamera
    c.setViewOffset(size.width, size.height, ((inset[1] - inset[0]) / 2) * size.width, 0, size.width, size.height)
    invalidate()
    return () => c.clearViewOffset()
  }, [camera, size, inset[0], inset[1], invalidate])

  useImperativeHandle(handle, () => {
    const move = (change: (offset: THREE.Vector3) => THREE.Vector3) => {
      const target = goal.current?.target ?? controls.current?.target.clone() ?? new THREE.Vector3()
      const position = goal.current?.position ?? camera.position
      goal.current = { target, position: target.clone().add(change(position.clone().sub(target))) }
      invalidate()
    }
    return {
      zoom: (factor) => move((o) => o.setLength(THREE.MathUtils.clamp(o.length() * factor, 5, 60))),
      turn: (angle) => move((o) => o.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)),
      reset: () => frame(),
    }
  })

  useFrame((_, delta) => {
    if (!goal.current || !controls.current) return
    const ease = still ? 1 : 1 - Math.exp(-Math.min(delta, 0.1) * 2.6)
    camera.position.lerp(goal.current.position, ease)
    controls.current.target.lerp(goal.current.target, ease)
    controls.current.update()
    if (camera.position.distanceTo(goal.current.position) < 0.02) goal.current = null
    else invalidate()
  })
  return (
    <OrbitControls
      ref={controls as never}
      makeDefault
      enableDamping={!still}
      dampingFactor={0.08}
      enablePan={false}
      minDistance={5}
      maxDistance={60}
      minPolarAngle={0.15}
      maxPolarAngle={Math.PI * 0.49}
      onStart={() => {
        goal.current = null // The person has taken over.
      }}
    />
  )
}

function Watch({ onLost }: { onLost: () => void }) {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const canvas = gl.domElement
    const lost = (e: Event) => {
      e.preventDefault()
      onLost()
    }
    canvas.addEventListener('webglcontextlost', lost)
    return () => canvas.removeEventListener('webglcontextlost', lost)
  }, [gl, onLost])
  return null
}

export default function Scene(props: SceneProps) {
  const limit = Math.min(window.devicePixelRatio || 1, 1.75)
  const [dpr, setDpr] = useState(limit)
  const { still, visible, onLost, onSelect } = props
  const labels = useRef(new Map<string, HTMLElement>())
  const incident = props.model.nodes.some((n) => n.order !== null)
  return (
    <>
      <Canvas
        dpr={dpr}
        frameloop={!visible ? 'never' : still ? 'demand' : 'always'}
        camera={{ fov: 38, near: 0.1, far: 200, position: [8, 10, 22] }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        flat
        onPointerMissed={() => onSelect(null)}
      >
        <PerformanceMonitor bounds={() => [28, 55]} onDecline={() => setDpr((d) => Math.max(0.75, d * 0.8))} onIncline={() => setDpr((d) => Math.min(limit, d * 1.15))} flipflops={4} onFallback={() => setDpr(1)} />
        <World {...props} labels={labels} />
        <Rig {...props} />
        <Watch onLost={onLost} />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {props.model.nodes.map((n) => (
          <Label key={n.id} node={n} labels={labels} selected={n.id === props.selected} crowded={props.model.nodes.length > 18} dim={incident && n.order === null} onSelect={onSelect} />
        ))}
      </div>
    </>
  )
}
