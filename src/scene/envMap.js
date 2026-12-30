import * as THREE from 'three';

function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- reflection environment ------------------------------------------------------------------------------
let envTexture = null;
/** Daylight sky/ground equirectangular map used for reflections on paint, glass and metal. */
export function getEnvMap() {
  if (envTexture) return envTexture;
  const W = 512; const H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#3567a8');
  grad.addColorStop(0.2, '#5f90cc');
  grad.addColorStop(0.4, '#a9c8e6');
  grad.addColorStop(0.49, '#e4edf5');
  grad.addColorStop(0.505, '#a8ad9c');
  grad.addColorStop(0.58, '#6b7260');
  grad.addColorStop(1, '#2f3328');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  const R = rng(7);
  for (let i = 0; i < 60; i++) {
    const x = R() * W; const y = H * (0.08 + R() * 0.36);
    const rw = 20 + R() * 60; const rh = 5 + R() * 12;
    const rg = g.createRadialGradient(x, y, 0, x, y, rw);
    rg.addColorStop(0, `rgba(255,255,255,${0.18 + R() * 0.2})`);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.save(); g.translate(x, y); g.scale(1, rh / rw); g.translate(-x, -y);
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, rw, 0, Math.PI * 2); g.fill(); g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  envTexture = tex;
  return tex;
}
