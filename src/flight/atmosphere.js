// US Standard Atmosphere 1976 up to 86 km, then an exponential tail (enough for a Shuttle or X-15 arc).
const G0 = 9.80665;
const R = 287.053;
// Layer base altitude (m), base temperature (K), lapse rate (K/m).
const LAYERS = [
  [0, 288.15, -0.0065], [11000, 216.65, 0], [20000, 216.65, 0.001], [32000, 228.65, 0.0028],
  [47000, 270.65, 0], [51000, 270.65, -0.0028], [71000, 214.65, -0.002], [86000, 184.65, 0],
].map(([h, T, lapse]) => ({ h, T, lapse, p: 0 }));
const pressureIn = (l, h) => (l.lapse === 0
  ? l.p * Math.exp((-G0 * (h - l.h)) / (R * l.T))
  : l.p * ((l.T + l.lapse * (h - l.h)) / l.T) ** (-G0 / (R * l.lapse)));
LAYERS[0].p = 101325;
for (let i = 1; i < LAYERS.length; i++) LAYERS[i].p = pressureIn(LAYERS[i - 1], LAYERS[i].h);

export function isa(altitudeM) {
  const h = Math.min(200000, Math.max(-500, altitudeM));
  let i = 0;
  while (i < LAYERS.length - 1 && h > LAYERS[i + 1].h) i++;
  const l = LAYERS[i];
  const T = l.T + l.lapse * (h - l.h);
  const p = pressureIn(l, h);
  const rho = p / (R * T);
  return { T, p, rho, sigma: rho / 1.225, speedOfSound: Math.sqrt(1.4 * R * T) };
}
