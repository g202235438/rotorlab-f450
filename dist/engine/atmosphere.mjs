// Air state and ISO 9613-1 atmospheric absorption.
export function air(temperatureC = 20, pressurePa = 101325, humidity = 50) {
  const T = temperatureC + 273.15;
  // Moist-air gas constant via vapour mole fraction.
  const psat = 101325 * 10 ** (-6.8346 * (273.16 / T) ** 1.261 + 4.6151);
  const h = Math.max(0, Math.min(100, humidity)) / 100 * psat / pressurePa; // mole fraction
  const Rm = 287.05 / (1 - h * (1 - 0.622));
  const gamma = 1.4 - 0.01 * h; // small humidity effect
  const rho = pressurePa / (Rm * T);
  const c = Math.sqrt(gamma * Rm * T);
  const mu = 1.716e-5 * (T / 273.15) ** 1.5 * (273.15 + 110.4) / (T + 110.4); // Sutherland
  return { T, temperatureC, pressure: pressurePa, humidity, rho, c, mu, nu: mu / rho, h };
}

// Pure-tone absorption coefficient in dB/m (ISO 9613-1:1993 eq. 3-5).
export function absorptionDbPerM(f, a) {
  const pr = 101325, T0 = 293.15, T01 = 273.16;
  const pa = a.pressure / pr, Tr = a.T / T0;
  const C = -6.8346 * (T01 / a.T) ** 1.261 + 4.6151;
  const h = a.humidity * 10 ** C / pa; // molar concentration of water vapour, %
  const frO = pa * (24 + 4.04e4 * h * (0.02 + h) / (0.391 + h));
  const frN = pa * Tr ** -0.5 * (9 + 280 * h * Math.exp(-4.170 * (Tr ** (-1 / 3) - 1)));
  const f2 = f * f;
  return 8.686 * f2 * (1.84e-11 / pa * Tr ** 0.5 + Tr ** -2.5 * (
    0.01275 * Math.exp(-2239.1 / a.T) / (frO + f2 / frO) +
    0.1068 * Math.exp(-3352.0 / a.T) / (frN + f2 / frN)));
}

// Frequency weightings (IEC 61672-1 analytic form), returned as amplitude gains.
export function weightGain(f, type = 'A') {
  if (type === 'Z') return 1;
  const f2 = f * f, c1 = 20.598997 ** 2, c4 = 12194.217 ** 2;
  const rc = c4 * f2 / ((f2 + c1) * (f2 + c4));
  if (type === 'C') return rc * 1.0072; // +0.062 dB at 1 kHz
  const ra = c4 * f2 * f2 / ((f2 + c1) * Math.sqrt((f2 + 107.65265 ** 2) * (f2 + 737.86223 ** 2)) * (f2 + c4));
  return ra * 1.2589; // +2.00 dB normalisation
}

// Nominal 1/3-octave bands, 25 Hz .. 20 kHz (base-10 exact centres).
export const BANDS = Array.from({ length: 30 }, (_, i) => {
  const n = i + 14; // 10^(14/10) = 25.1 Hz
  const fc = 10 ** (n / 10);
  return { fc, lo: fc * 10 ** -0.05, hi: fc * 10 ** 0.05, label: nominal(fc) };
});
function nominal(f) {
  const list = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
  return list.reduce((b, v) => Math.abs(Math.log(v / f)) < Math.abs(Math.log(b / f)) ? v : b, list[0]);
}
export function bandIndex(f) {
  for (let i = 0; i < BANDS.length; i++) if (f >= BANDS[i].lo && f < BANDS[i].hi) return i;
  return -1;
}
