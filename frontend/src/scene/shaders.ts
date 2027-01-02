/** GLSL for the scene. Every effect reads a value that comes from telemetry. */
const NOISE = /* glsl */ `
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`

/** aState = (activity 0..1, alarm 0..1, selected 0..1, dimmed 0..1) */
export const core = {
  vertex: /* glsl */ `
    attribute vec3 aColor; attribute vec4 aState;
    varying vec3 vColor, vNormal2, vView, vLocal; varying vec4 vState;
    void main() {
      vColor = aColor; vState = aState; vLocal = position;
      vec4 world = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      vNormal2 = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
      vView = normalize(-world.xyz);
      gl_Position = projectionMatrix * world;
    }`,
  fragment: /* glsl */ `
    uniform float uTime;
    varying vec3 vColor, vNormal2, vView, vLocal; varying vec4 vState;
    ${NOISE}
    void main() {
      float facing = clamp(dot(vNormal2, vView), 0.0, 1.0);
      float rim = pow(1.0 - facing, 2.2);
      // The surface moves faster the more requests the service handles.
      float flow = noise(vLocal * 4.4 + vec3(0.0, uTime * (0.12 + vState.x * 0.9), 0.0));
      float bands = smoothstep(0.42, 0.5, abs(fract(vLocal.y * 5.0) - 0.5)) * 0.35;
      vec3 deep = vec3(0.022, 0.040, 0.072);
      vec3 live = vec3(0.16, 0.46, 0.95);
      vec3 colour = deep + live * (flow * flow * flow * (0.25 + vState.x * 1.5) + bands * (0.10 + 0.25 * flow)) * (0.25 + 0.75 * facing);
      float beat = 0.5 + 0.5 * sin(uTime * 3.2);
      colour = mix(colour, vColor * (0.10 + flow * flow * (0.45 + 0.25 * beat)) * (0.4 + 0.6 * facing), vState.y * 0.94);
      colour += vColor * rim * (1.05 + vState.z * 0.5);
      gl_FragColor = vec4(mix(colour, colour * 0.22, vState.w), 1.0);
      #include <colorspace_fragment>
    }`,
}

/** A billboard around each node: glow, a gauge whose red arc is the error rate, and selection marks. */
export const gauge = {
  vertex: /* glsl */ `
    attribute vec3 aColor; attribute vec4 aState; attribute float aError;
    varying vec2 vUv2; varying vec3 vColor; varying vec4 vState; varying float vError;
    void main() {
      vUv2 = position.xy; vColor = aColor; vState = aState; vError = aError;
      vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      float size = length(instanceMatrix[0].xyz);
      centre.xy += position.xy * size * 2.6;
      gl_Position = projectionMatrix * centre;
    }`,
  fragment: /* glsl */ `
    uniform float uTime;
    varying vec2 vUv2; varying vec3 vColor; varying vec4 vState; varying float vError;
    float ring(float r, float at, float width) { float e = fwidth(r) * 1.2; return smoothstep(width + e, width, abs(r - at)); }
    void main() {
      float r = length(vUv2);
      if (r > 1.0) discard;
      float turn = fract(atan(vUv2.x, vUv2.y) / 6.2831853 + 1.0);
      float glow = exp(-r * 4.6) * (0.55 + vState.y * 0.5 * (0.5 + 0.5 * sin(uTime * 3.2)));
      float track = ring(r, 0.56, 0.006) * 0.45;
      float ticks = ring(r, 0.60, 0.022) * step(0.90, fract(turn * 24.0)) * 0.5;
      float bad = ring(r, 0.56, 0.020) * step(turn, vError) * step(0.0001, vError);
      // Four brackets when selected.
      float corner = ring(r, 0.74, 0.012) * step(0.34, abs(fract(turn * 4.0) - 0.5)) * vState.z;
      vec3 colour = vColor * (glow + track + ticks) + vec3(1.0, 0.087, 0.138) * bad + vec3(0.09, 0.78, 1.0) * corner;
      float alpha = clamp(glow + track + ticks + bad + corner, 0.0, 1.0);
      float dim = mix(1.0, 0.25, vState.w);
      gl_FragColor = vec4(colour * dim, alpha * dim);
      #include <colorspace_fragment>
    }`,
}

/** Distance rings on the reference plane: one per step away from the entry service. */
export const plane = {
  vertex: /* glsl */ `varying vec2 vAt; void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragment: /* glsl */ `
    uniform float uGap, uRings, uExtent; varying vec2 vAt;
    float line(float d, float w) { float e = fwidth(d); return 1.0 - smoothstep(w * e, (w + 1.2) * e, abs(d)); }
    void main() {
      float r = length(vAt), turn = atan(vAt.y, vAt.x) / 6.2831853;
      float fade = 1.0 - smoothstep(uExtent * 0.45, uExtent, r);
      float nearest = floor(r / uGap + 0.5);
      float counted = step(0.5, nearest) * step(nearest, uRings);
      float major = line(r - nearest * uGap, 0.6) * mix(0.10, 0.50, counted);
      float minor = line(mod(r + uGap * 0.125, uGap * 0.25) - uGap * 0.125, 0.0) * 0.045;
      float spoke = line((fract(turn * 12.0 + 0.5) - 0.5) * r * 0.5236, 0.0) * 0.12 * smoothstep(0.6, 2.5, r);
      float edge = nearest * uGap;
      float tick = step(abs(r - edge - 0.14), 0.14) * line((fract(turn * 72.0 + 0.5) - 0.5) * r * 0.0873, 0.3) * 0.4 * counted;
      float a = (major + minor + spoke + tick) * fade;
      gl_FragColor = vec4(vec3(0.06, 0.17, 0.44), a * 0.8);
      #include <colorspace_fragment>
    }`,
}

/** Waves on the plane below an affected service. They start in the order of detection. */
export const ripple = {
  vertex: /* glsl */ `
    attribute float aAlarm; attribute float aDelay; varying vec2 vAt; varying float vAlarm, vDelay;
    void main() { vAt = position.xy; vAlarm = aAlarm; vDelay = aDelay; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
  fragment: /* glsl */ `
    uniform float uTime; varying vec2 vAt; varying float vAlarm, vDelay;
    void main() {
      float r = length(vAt);
      if (vAlarm < 0.01 || r > 1.0) discard;
      float a = 0.0;
      for (int i = 0; i < 2; i++) {
        float t = fract((uTime - vDelay) / 3.6 + float(i) * 0.5);
        a += smoothstep(0.035, 0.0, abs(r - t)) * (1.0 - t) * 0.9;
      }
      a += smoothstep(0.012, 0.0, abs(r - 0.18)) * 0.6;
      gl_FragColor = vec4(1.0, 0.087, 0.138, a * vAlarm * 0.85);
      #include <colorspace_fragment>
    }`,
}

/** Camera-facing ribbons. The faint dashes move in the direction of the calls. */
export const ribbon = {
  vertex: /* glsl */ `
    attribute vec3 aNext; attribute float aSide, aAlong, aSlot; attribute vec3 aTint;
    uniform float uWidth; varying float vAlong, vSide, vSlot; varying vec3 vTint;
    void main() {
      vAlong = aAlong; vSide = aSide; vTint = aTint; vSlot = aSlot;
      vec4 here = modelViewMatrix * vec4(position, 1.0), next = modelViewMatrix * vec4(aNext, 1.0);
      vec2 along = normalize(next.xy - here.xy + vec2(1e-5));
      here.xy += vec2(-along.y, along.x) * aSide * uWidth;
      gl_Position = projectionMatrix * here;
    }`,
  fragment: /* glsl */ `
    varying float vAlong, vSide; varying vec3 vTint;
    void main() {
      float soft = 1.0 - abs(vSide);
      float ends = smoothstep(0.0, 0.07, vAlong) * smoothstep(1.0, 0.93, vAlong);
      gl_FragColor = vec4(vTint, soft * ends * 0.62);
      #include <colorspace_fragment>
    }`,
}

/** Each light runs along a curve. The GPU moves it, so thousands cost almost nothing. */
export const MAX_SLOTS = 64
export const light = {
  vertex: /* glsl */ `
    attribute vec3 aMid, aEnd; attribute float aPhase, aSlot, aFailed;
    uniform float uTravel[${MAX_SLOTS}]; uniform float uScale;
    varying float vFailed, vFade;
    void main() {
      float t = fract(aPhase + uTravel[int(aSlot)]);
      vec3 p = mix(mix(position, aMid, t), mix(aMid, aEnd, t), t);
      vFailed = aFailed; vFade = smoothstep(0.02, 0.12, t) * smoothstep(0.98, 0.88, t);
      vec4 view = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * view;
      gl_PointSize = (aFailed > 0.5 ? 1.45 : 1.0) * uScale / max(-view.z, 0.1);
    }`,
  fragment: /* glsl */ `
    varying float vFailed, vFade;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      float a = exp(-r * r * 5.0) * 0.8 + smoothstep(0.34, 0.2, r) * 0.7;
      vec3 colour = mix(vec3(0.09, 0.78, 1.0), vec3(1.0, 0.05, 0.09), vFailed);
      gl_FragColor = vec4(colour, a * vFade);
      #include <colorspace_fragment>
    }`,
}
