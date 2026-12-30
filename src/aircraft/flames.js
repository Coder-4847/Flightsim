import * as THREE from 'three';

// Afterburner, rocket and scramjet flames: soft additive shells with shock diamonds.
const FLAME = {
  // [outer, inner, shock diamond count, strength]
  jet: [0xff7a2a, 0x9fb4ff, 6, 1],
  rocket: [0xffa648, 0xfff0cc, 3, 1.35],
  scram: [0x6a7bff, 0xd8c8ff, 8, 1],
};
const flameVert = `
varying vec3 vN; varying vec3 vV; varying float vS; varying float vA;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vS = uv.y; vA = uv.x;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const flameFrag = `
uniform vec3 uOuter; uniform vec3 uInner; uniform float uTime; uniform float uK; uniform float uN; uniform float uCore; uniform float uGain;
varying vec3 vN; varying vec3 vV; varying float vS; varying float vA;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float s = 1.0 - vS; // 0 at the nozzle, 1 at the tip
  float body = pow(abs(dot(normalize(vN), normalize(vV))), mix(2.2, 1.3, uCore)); // soft edges: thin at the rim, dense through the middle
  float flick = 0.88 + 0.12 * sin(uTime * 47.0 + s * 23.0) * sin(uTime * 31.0 - s * 11.0 + vA * 12.0);
  float d = fract(s * uN + 0.35);
  float shock = pow(1.0 - abs(d * 2.0 - 1.0), 5.0) * smoothstep(0.02, 0.08, s) * (1.0 - s);
  float fade = pow(1.0 - s, 1.4) * smoothstep(0.0, 0.015, s);
  vec3 c = mix(uInner, uOuter, smoothstep(0.0, 0.45, s) * (1.0 - uCore * 0.7));
  c = mix(c, vec3(1.0, 0.95, 0.85), shock * 0.8);
  float a = body * (fade * 0.75 + shock * uCore * 1.3) * flick * uK * uGain;
  gl_FragColor = vec4(c * a * 1.5, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Afterburner, rocket or scramjet flame along -X from the group's origin. style: jet | rocket | scram. */
export function burnerFlame(radius, length, style = 'jet') {
  const [outerC, innerC, n, gain] = FLAME[style];
  const group = new THREE.Group();
  const uTime = { value: 0 }; const uK = { value: 1 };
  const layer = (r0, r1, len, core) => {
    const geo = new THREE.CylinderGeometry(r0, r1, len, 24, 10, true); // +Y end becomes the nozzle end
    geo.rotateZ(-Math.PI / 2); geo.translate(-len / 2, 0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uOuter: { value: new THREE.Color(outerC) }, uInner: { value: new THREE.Color(innerC) }, uTime, uK, uN: { value: n }, uCore: { value: core }, uGain: { value: gain } },
      vertexShader: flameVert, fragmentShader: flameFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 3;
    group.add(m);
    return mat;
  };
  const mat = layer(radius * 0.97, radius * (style === 'rocket' ? 1.5 : 0.35), length, 0);
  layer(radius * 0.55, radius * 0.12, length * 0.72, 1);
  const hot = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.92, 24).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: style === 'scram' ? 0xb8b0ff : 0xffd9a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  hot.position.x = 0.12;
  group.add(hot);
  group.visible = false;
  return { group, mat, tick(time, k) { uTime.value = time; uK.value = Math.min(1, 0.35 + k * 0.75); hot.material.opacity = 0.3 + 0.55 * Math.min(1, k); } };
}

