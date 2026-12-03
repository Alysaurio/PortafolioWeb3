// particles.js — motor de partículas ASCII sobre grilla fija (splatting):
// • Física en dos fases (humo inercial → retorno violento), regeneración acelerada de huecos, plegado bilateral ALYSAURIO → Aro
// • DETAIL_RECT con asentamiento sobreamortiguado (sin rebote), ondas contrapuestas, interacción unidireccional y barrera SDF estricta
// • Agujero negro gravitacional en HERO_TEXT (masa progresiva, disco de acreción, absorción del fondo/textos y explosión restauradora)
import * as THREE from 'three';
import { GRID_CELL_SIZE, GRID_FS, BLOOM_FS, BH_GLOW_FS, BH_CORE_FS, QUAD_VS } from './shaders.js';
export { GRID_CELL_SIZE };

/* ======================= AJUSTES FÍSICOS CENTRALIZADOS ======================= */
export const PHYSICS_CONFIG = {
  charset: ['.', ':', ';', '=', '+', 'x', '#', '%', '@'],   // rampa Técnica (baja → alta densidad)
  cellSize: GRID_CELL_SIZE,          // fuente única compartida con BG_FS y GRID_FS (7 px CSS)
  particleCount: { low: 2600, mid: 2900, high: 3200 },   // pool fijo estrictamente conservado
  pushForce: 0.52,                   // impulso recalibrado en estado base (controlado y elegante)
  maxDispersionSpeed: 460,           // px/s, tope de velocidad en dispersión de humo (420–480 px/s)
  previewPushMultiplier: 0.40,       // multiplicador relativo con «arito» activo (efectivo ~0.21)
  dwellBaseDurationMs: 350,          // ms para conquistar y abrir el «arito» con el cursor estático
  dwellMovingSlowdown: 2.8,          // ralentización mientras el cursor se mueve jugando con el humo (~0.98 s)
  dwellSpeedRefPxPerSec: 260,        // px/s, velocidad de referencia para interpolar quieto ↔ en movimiento
  dwellRetractDurationMs: 280,       // ms de retroceso suave del contador y líneas al salir del segmento
  ringColorMode: 'vibrantAccent',    // calibración cromática del aro: 'vibrantAccent' | 'complementary'
  magneticBrake: 0.20,               // 20 % — leve rebote elástico en el Aro y Hero
  cursorRadius: 85,                  // px, radio base restaurado (sin «arito» activo) y radio de brisa en Sección 3
  candleSolidRadius: 30,             // px, núcleo sólido impenetrable del cursor sobre la llama de vela (28–32 px)
  xsphCohesion: 0.30,                // arrastre de vecinas (XSPH)
  dispersionDrag: 0.94,              // fricción atmosférica progresiva en Fase 1 (0.935–0.945)
  smokeCurlStrength: 340,            // px/s², turbulencia curl-noise 2D tipo aro de humo
  smokeMaxSplatRadius: 2.45,         // celdas, expansión volumétrica del splatting durante dispersión (1.0 → ~2.45)
  apexDelayMs: 220,                  // pausa en el ápice antes de detonar Fase 2
  returnAcceleration: 72,            // rigidez (1/s²) de Fase 2 en Aro / Hero
  returnDamping: 0.12,
  lateralDamping: 11,
  settleStiffness: 1000, settleDamping: 0.5, settleTime: 0.32,
  // asentamiento crítico / sobreamortiguado exclusivo de DETAIL_RECT (sin rebotes ni oscilación)
  detailReturnK: 86,
  detailArrivalBrake: 0.02,          // frena en seco la velocidad entrante al encajar
  detailSettleK: 340, detailSettleDamping: 1.28, detailHoldK: 170, detailHoldDamping: 29,
  arrivalRadius: 30, inset: 6,
  holdStiffness: 450, relapseDistance: 26,
  spacing: 1100, spacingScale: 1.15,
  apexSpeed: 110, smokeMax: 1.7, turbulence: 140,
  burstTime: 0.42,                   // s expansión pantalla completa (Aro → Hero)
  foldDuration: 0.40,                // s plegado bilateral ALYSAURIO → halo anular
  // regeneración progresiva de huecos en micro-cúmulos periféricos (tasa lenta → aceleración cuadrática/cúbica)
  gapRegenBaseRate: 7, gapRegenAccel2: 46, gapRegenAccel3: 82,
  gapHaloMin: 55, gapHaloMax: 115,   // px, halo periférico exterior donde nacen los micro-cúmulos
  gapClusterMin: 8, gapClusterMax: 16,
  gapClusterRadiusMin: 10, gapClusterRadiusMax: 18,
  gapClusterStaggerMs: 65,           // ms de escalonamiento dentro de cada micro-cúmulo
  gapPreviewRateMult: 1.55,          // 1.5× aceleración de regeneración con «arito» activo
  // interacción unidireccional en DETAIL_RECT (solo desde el interior y salida rápida)
  rectPushRadius: 78, rectInnerBulge: 2600, rectExitImpulse: 0.65,
  // agujero negro gravitacional en HERO_TEXT
  bhGravityBase: 2.2e7,              // fuerza gravitacional base (escala con mass = 1 + ratio^1.35 * 14)
  bhSoftening: 42,                   // px, suavizado de la ley inversa cuadrática
  bhInitRadius: 240,                 // px, alcance inicial localizado
  bhDetachThreshold: 120,            // px/s², umbral para desprender letras lejanas
  bhEhMin: 12, bhEhMax: 50,          // px, radio del horizonte de eventos (#000000)
  bhClimaxRatio: 0.78,               // umbral de captura para devorar fondo + textos HTML
  bhExplodeTime: 0.19,               // s de expansión explosiva antes de la reconstrucción violenta
  maxSpeed: 4200, edgeMargin: 28, edgeForce: 3500,
  kernelSigma: 0.75, fill: 1.0,
  enableHoldAttraction: false,       // en el Aro el clic mantenido sigue desactivado (exclusivo de HERO_TEXT)
};
const C = PHYSICS_CONFIG;
const HC = 16;
const TC = 4;
const ROPE_N = 96;
const LW = 24, LH = 14;
const RING_BUCKETS = 36, ARITO_BUCKETS = 24, TOTAL_BUCKETS = RING_BUCKETS + ARITO_BUCKETS;
const MAX_EXTRA = 16000;             // pool plano O(N) para captura 1:1 del fondo ASCII + textos HTML (60 FPS)
const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;

export const centerAngle = (k, N) => HALF_PI - k * (TWO_PI / N);
export const boundaryAngle = (j, N) => HALF_PI - (j + 0.5) * (TWO_PI / N);
export function wrapAngle(a) {
  a = (a + Math.PI) % TWO_PI;
  return a < 0 ? a + Math.PI : a - Math.PI;
}
export function segmentAt(angle, N) {
  const seg = TWO_PI / N;
  let u = (HALF_PI + seg / 2 - angle) / seg;
  u = ((u % N) + N) % N;
  const k = Math.floor(u);
  return { k, f: u - k };
}

/* ---------- Parametrización por longitud de arco del rectángulo redondeado (sentido horario desde arriba-centro) ---------- */
export function sampleRoundRect(u, bx, by, hw, hh, cr, off, out) {
  const sx = Math.max(0, hw - cr), sy = Math.max(0, hh - cr), r = Math.max(0.5, cr + off);
  const q = HALF_PI * r, P = 4 * sx + 4 * sy + TWO_PI * r;
  let s = ((u % 1) + 1) % 1 * P;
  let x, y, nx, ny;
  if (s < sx) {
    x = s; y = sy + r; nx = 0; ny = 1;
  } else if ((s -= sx) < q) {
    const a = HALF_PI - s / r; nx = Math.cos(a); ny = Math.sin(a); x = sx + nx * r; y = sy + ny * r;
  } else if ((s -= q) < 2 * sy) {
    x = sx + r; y = sy - s; nx = 1; ny = 0;
  } else if ((s -= 2 * sy) < q) {
    const a = -s / r; nx = Math.cos(a); ny = Math.sin(a); x = sx + nx * r; y = -sy + ny * r;
  } else if ((s -= q) < 2 * sx) {
    x = sx - s; y = -(sy + r); nx = 0; ny = -1;
  } else if ((s -= 2 * sx) < q) {
    const a = -HALF_PI - s / r; nx = Math.cos(a); ny = Math.sin(a); x = -sx + nx * r; y = -sy + ny * r;
  } else if ((s -= q) < 2 * sy) {
    x = -(sx + r); y = -sy + s; nx = -1; ny = 0;
  } else if ((s -= 2 * sy) < q) {
    const a = Math.PI - s / r; nx = Math.cos(a); ny = Math.sin(a); x = -sx + nx * r; y = sy + ny * r;
  } else {
    s -= q; x = -sx + s; y = sy + r; nx = 0; ny = 1;
  }
  out.x = bx + x; out.y = by + y; out.nx = nx; out.ny = ny;
}

function roundRectU(wx, wy, hw, hh, cr, off) {
  const sx = Math.max(0, hw - cr), sy = Math.max(0, hh - cr), r = Math.max(0.5, cr + off);
  const q = HALF_PI * r, P = 4 * sx + 4 * sy + TWO_PI * r;
  let s;
  if (Math.abs(wx) <= sx && wy >= 0) s = wx >= 0 ? wx : P + wx;
  else if (wx > sx && wy > sy) s = sx + (HALF_PI - Math.atan2(wy - sy, wx - sx)) * r;
  else if (wx >= 0 && Math.abs(wy) <= sy) s = sx + q + (sy - wy);
  else if (wx > sx && wy < -sy) s = sx + q + 2 * sy + (-Math.atan2(wy + sy, wx - sx)) * r;
  else if (Math.abs(wx) <= sx && wy < 0) s = sx + 2 * q + 2 * sy + (sx - wx);
  else if (wx < -sx && wy < -sy) s = 3 * sx + 2 * q + 2 * sy + (-HALF_PI - Math.atan2(wy + sy, wx + sx)) * r;
  else if (wx < 0 && Math.abs(wy) <= sy) s = 3 * sx + 3 * q + 2 * sy + (wy + sy);
  else s = 3 * sx + 3 * q + 4 * sy + (Math.PI - Math.atan2(wy - sy, wx + sx)) * r;
  return (((s % P) + P) % P) / P;
}

/* ---------- Barrera SDF estricta del rectángulo redondeado: proyecta afuera si sd < 0 ---------- */
let pPushX = 0, pPushY = 0, pNx = 0, pNy = 0;
function clampOutsideRoundBox(x, y, bx, by, hw, hh, cr) {
  const wx = x - bx, wy = y - by;
  const ax = Math.abs(wx), ay = Math.abs(wy);
  const sx = Math.max(0, hw - cr), sy = Math.max(0, hh - cr);
  const qx = ax - sx, qy = ay - sy;
  if (qx > 0 && qy > 0) {
    const len = Math.sqrt(qx * qx + qy * qy);
    if (len >= cr) return false;
    const inv = len > 1e-4 ? 1 / len : 0;
    const nx = (wx >= 0 ? 1 : -1) * (len > 1e-4 ? qx * inv : 0.7071);
    const ny = (wy >= 0 ? 1 : -1) * (len > 1e-4 ? qy * inv : 0.7071);
    const push = cr - len + 0.5;
    pNx = nx; pNy = ny; pPushX = x + nx * push; pPushY = y + ny * push;
    return true;
  }
  const dxW = hw - ax, dyW = hh - ay;
  if (dxW <= 0 || dyW <= 0) return false;
  if (dxW < dyW) {
    pNx = wx >= 0 ? 1 : -1; pNy = 0; pPushX = bx + pNx * (hw + 0.5); pPushY = y;
  } else {
    pNx = 0; pNy = wy >= 0 ? 1 : -1; pPushX = x; pPushY = by + pNy * (hh + 0.5);
  }
  return true;
}

/* ---------- Ondas simbióticas contrapuestas sobre el perímetro de DETAIL_RECT ---------- */
let wSum = 0, wCol = 0;
function wrapU(a, b) { let d = (a - b) % 1; if (d < -0.5) d += 1; else if (d > 0.5) d -= 1; return d; }
function evalRectWaves(u, t) {
  const d0 = wrapU(u, (t * 0.137) % 1) / 0.056;
  const d1 = wrapU(u, (1 - (t * 0.173) % 1) % 1) / 0.048;
  const d2 = wrapU(u, (0.41 + t * 0.089) % 1) / 0.064;
  const w0 = 0.56 * Math.exp(-0.5 * d0 * d0);
  const w1 = 0.54 * Math.exp(-0.5 * d1 * d1);
  const w2 = 0.42 * Math.exp(-0.5 * d2 * d2);
  const fwd = w0 + w2, bwd = w1;
  wSum = fwd + bwd;
  wCol = Math.min(1.4, fwd * bwd * 2.9);
}

/* ---------- Envolvente de vela real: cuerpo lleno en el bulbo inferior (u ≈ 0.16) y afilado cóncavo en aguja (u → 1) ---------- */
function candleHalfWidth(u, wScale = 1) {
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const p = u < 0.16
    ? Math.pow(u / 0.16, 0.55)
    : Math.pow(1.0 - (u - 0.16) / 0.84, 1.85);
  return 28.0 * p * wScale;
}

/* ------------------------- SDF de la escena ------------------------- */
let tSd = 0, tGx = 0, tGy = 1, tComp = -1;

function sdfScene(S, x, y) {
  let d = 1e9; tComp = -1;
  const R = S.R, rb = S.rb, ac = S.arcCount;
  for (let k = 0; k < ac; k++) {
    const c = S.aCosM[k], s = S.aSinM[k];
    const py = x * c + y * s, px = Math.abs(-x * s + y * c);
    const sa = S.aSinH[k], ca = S.aCosH[k];
    let dd;
    if (ca * px > sa * py) { const ex = px - sa * R, ey = py - ca * R; dd = Math.sqrt(ex * ex + ey * ey) - rb; }
    else dd = Math.abs(Math.sqrt(px * px + py * py) - R) - rb;
    if (dd < d) { d = dd; tComp = 0; }
  }
  if (S.boxOn) {
    const wx = x - S.bx, wy = y - S.by;
    const qx = Math.abs(wx) - S.bhw + S.bcr, qy = Math.abs(wy) - S.bhh + S.bcr;
    const mx = qx > 0 ? qx : 0, my = qy > 0 ? qy : 0;
    const sd0 = Math.sqrt(mx * mx + my * my) + Math.min(Math.max(qx, qy), 0) - S.bcr;
    let bulge = 0, extraRb = 0;
    if (S.boxD > 0.15) {
      evalRectWaves(roundRectU(wx, wy, S.bhw, S.bhh, S.bcr, S.boff), S.time);
      bulge = (wSum * 4.5 + wCol * 9.5) * S.boxD;
      extraRb = wCol * 2.5 * S.boxD;
    }
    const dd = Math.abs(sd0 - (S.boff + bulge)) - (S.brb + extraRb);
    if (dd < d) { d = dd; tComp = 1; }
  }
  if (S.jr > 1.5) {
    const ex = x - S.jx, ey = y - S.jy, dd = Math.sqrt(ex * ex + ey * ey) - S.jr;
    if (dd < d) { d = dd; tComp = 2; }
  }
  if (S.L > 2) {
    const yLoc = y - S.lineY;
    const u = (yLoc + S.L) / (2 * S.L);
    let f = (u < 0 ? 0 : u > 1 ? 1 : u) * (ROPE_N - 1);
    if (f > ROPE_N - 1.001) f = ROPE_N - 1.001;
    const i0 = f | 0, fr = f - i0;
    const off = S.ro[i0] * (1 - fr) + S.ro[i0 + 1] * fr;
    const hw = candleHalfWidth(u, S.candleWScale);
    const ex = Math.abs(x - off), ay = Math.abs(yLoc) - S.L, ey = ay > 0 ? ay : 0;
    const dd = Math.sqrt(ex * ex + ey * ey) - hw;
    if (dd < d) { d = dd; tComp = 3; }
  }
  return d;
}

let oR = 1, oG = 1, oB = 1, oW = 0;
function arcColor(S, x, y) {
  const N = S.N, col = S.colors;
  const ang = Math.atan2(y, x);
  const { k, f } = segmentAt(ang, N);
  const c = col[k % N];
  let r = c[0], g = c[1], b = c[2];
  oW = 0;

  // degradado cromático orgánico estrecho (~7° totales = ±3.5°) entre segmentos adyacentes
  if (N >= 2) {
    const segRad = TWO_PI / N;
    const gradHalf = 3.5 * Math.PI / 180;
    const d0 = f * segRad, d1 = (1 - f) * segRad;
    if (d0 < gradHalf) {
      const prev = col[(k + N - 1) % N];
      const t = 0.5 + 0.5 * (d0 / gradHalf);
      const w = t * t * (3 - 2 * t);
      r = prev[0] + (r - prev[0]) * w;
      g = prev[1] + (g - prev[1]) * w;
      b = prev[2] + (b - prev[2]) * w;
    } else if (d1 < gradHalf) {
      const next = col[(k + 1) % N];
      const t = 0.5 + 0.5 * (d1 / gradHalf);
      const w = t * t * (3 - 2 * t);
      r = next[0] + (r - next[0]) * w;
      g = next[1] + (g - next[1]) * w;
      b = next[2] + (b - next[2]) * w;
    }
  }

  // onda de conquista integrada al material ASCII: degradado móvil (~6° = ±3°) + sutil pulso luminoso en la cresta
  if (S.conqSeg >= 0 && S.conqP > 0.001) {
    const frontHalf = 3.0 * Math.PI / 180;
    const halfSpan = Math.PI / N;
    const conqHalf = halfSpan + S.conqP * (Math.PI + frontHalf - halfSpan);
    const ad = Math.abs(wrapAngle(ang - centerAngle(S.conqSeg, N)));
    let u = (conqHalf + frontHalf - ad) / (2 * frontHalf);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const fi = S.conqP < 0.06 ? (S.conqP / 0.06) : 1;
    const cw = (u * u * (3 - 2 * u)) * (fi * fi * (3 - 2 * fi));
    const cc = col[S.conqSeg % N];
    r += (cc[0] - r) * cw;
    g += (cc[1] - g) * cw;
    b += (cc[2] - b) * cw;

    const rawP = S.conqRawP;
    if (rawP > 0.02 && rawP < 0.96) {
      const dFront = Math.abs(ad - conqHalf);
      if (dFront < frontHalf) {
        let s0 = (rawP - 0.02) / 0.12; s0 = s0 < 0 ? 0 : s0 > 1 ? 1 : s0; s0 = s0 * s0 * (3 - 2 * s0);
        let s1 = (0.96 - rawP) / 0.12; s1 = s1 < 0 ? 0 : s1 > 1 ? 1 : s1; s1 = s1 * s1 * (3 - 2 * s1);
        const cf = 1 - dFront / frontHalf;
        const crest = (cf * cf * (3 - 2 * cf)) * s0 * s1;
        const boost = 0.22 * crest;
        r += (1 - r) * boost;
        g += (1 - g) * boost;
        b += (1 - b) * boost;
        oW = 0.15 * crest;
      }
    }
  }

  oR = r; oG = g; oB = b;
}

/* ---------- Dispersión cromática óptica estilo "Creation by Silexars" y paleta ígnea de cuerpo negro ---------- */
let sxR = 1, sxG = 1, sxB = 1, sxCrest = 0;
function evalSilexars(nx, ny, t) {
  const tt = t * 0.45;
  const px = nx * 1.15, py = ny * 0.85;
  const r = Math.hypot(px, py) + 1e-4;
  const ring = (Math.sin(tt * 0.75) + 1.0) * 0.24;
  // 3 canales con pequeño desfase óptico RGB (análogo a z += 0.07)
  const wR = Math.abs(Math.sin(r * 2.8 - tt * 1.45));
  const wG = Math.abs(Math.sin(r * 2.8 - (tt + 0.07) * 1.45));
  const wB = Math.abs(Math.sin(r * 2.8 - (tt + 0.14) * 1.45));
  const phiBase = px * 2.1 - py * 1.4 + tt * 0.95 + Math.sin(px * 1.3 + py * 1.7 - tt * 0.6) * 0.65;
  const phiR = phiBase + ring * wR * 2.4;
  const phiG = phiBase + 0.62 + ring * wG * 2.4;
  const phiB = phiBase + 1.28 + ring * wB * 2.4;
  let pr = 0.54 + 0.44 * Math.sin(phiR) + 0.09 * Math.sin(phiR * 2.0 + 0.6);
  let pg = 0.52 + 0.38 * Math.sin(phiG);
  let pb = 0.56 + 0.42 * Math.sin(phiB);
  pr = pr < 0.14 ? 0.14 : pr > 1 ? 1 : pr;
  pg = pg < 0.14 ? 0.14 : pg > 1 ? 1 : pg;
  pb = pb < 0.14 ? 0.14 : pb > 1 ? 1 : pb;
  const peak = pr > pg ? (pr > pb ? pr : pb) : (pg > pb ? pg : pb);
  const lift = 0.97 / (peak > 0.35 ? peak : 0.35);
  sxR = pr * lift; if (sxR > 1) sxR = 1;
  sxG = pg * lift; if (sxG > 1) sxG = 1;
  sxB = pb * lift; if (sxB > 1) sxB = 1;
  sxCrest = (wR + wG + wB) * 0.3333;
}

// rampa de fuego de cuerpo negro: #8A1C0A → #D93B14 → #FF6414 → #FFA826 → #FFE7A8 → #FFF7E6 → #FFFFFF
let fiR = 1, fiG = 1, fiB = 1;
function evalFire(h) {
  h = h < 0 ? 0 : h > 1 ? 1 : h;
  if (h < 0.35) {
    const u = h / 0.35;
    fiR = 0.541 + (0.851 - 0.541) * u; fiG = 0.110 + (0.231 - 0.110) * u; fiB = 0.039 + (0.078 - 0.039) * u;
  } else if (h < 0.54) {
    const u = (h - 0.35) / 0.19;
    fiR = 0.851 + (1.000 - 0.851) * u; fiG = 0.231 + (0.392 - 0.231) * u; fiB = 0.078;
  } else if (h < 0.72) {
    const u = (h - 0.54) / 0.18;
    fiR = 1.000; fiG = 0.392 + (0.659 - 0.392) * u; fiB = 0.078 + (0.149 - 0.078) * u;
  } else if (h < 0.86) {
    const u = (h - 0.72) / 0.14;
    fiR = 1.000; fiG = 0.659 + (0.906 - 0.659) * u; fiB = 0.149 + (0.659 - 0.149) * u;
  } else if (h < 0.94) {
    const u = (h - 0.86) / 0.08;
    fiR = 1.000; fiG = 0.906 + (0.969 - 0.906) * u; fiB = 0.659 + (0.902 - 0.659) * u;
  } else {
    const u = (h - 0.94) / 0.06;
    fiR = 1.000; fiG = 0.969 + (1.000 - 0.969) * u; fiB = 0.902 + (1.000 - 0.902) * u;
  }
}

/* ---------- Interferencia cromática irregular en ALYSAURIO (domain-warped, sin bandas arcoíris) ---------- */
const HERO_PAL = [
  [0.361, 0.882, 1.000], // #5CE1FF cian eléctrico
  [0.353, 0.510, 1.000], // #5A82FF azul cobalto
  [1.000, 0.757, 0.302], // #FFC14D ámbar luminoso
  [1.000, 0.435, 0.349], // #FF6F59 coral
];
let hcR = 1, hcG = 1, hcB = 1, hcAmt = 0;
function evalHeroChaos(x, y, t) {
  const sx = x * 0.017, sy = y * 0.021;
  // domain warping con frecuencias no armónicas para evitar barridos regulares
  const wx = sx + 0.88 * Math.sin(sy * 1.73 + t * 0.67 + Math.cos(sx * 1.19 - t * 0.43));
  const wy = sy + 0.88 * Math.cos(sx * 1.61 - t * 0.59 + Math.sin(sy * 1.37 + t * 0.51));
  const n1 = Math.sin(wx * 2.31 - wy * 1.87 + t * 0.83) * Math.cos(wx * 1.47 + wy * 2.63 - t * 0.71);
  const n2 = Math.sin(wx * 4.17 + wy * 3.29 + t * 1.37) * Math.sin(wx * 2.89 - wy * 3.71 - t * 1.09);
  const env = 0.5 + 0.5 * Math.sin(wx * 1.13 + wy * 0.91 - t * 0.53) * Math.cos(wx * 0.79 - wy * 1.41 + t * 0.39);
  const raw = Math.abs(n1 * 0.60 + n2 * 0.40);
  const hSel = (Math.sin(wx * 3.11 + wy * 2.77 + t * 0.77) + Math.cos(wx * 2.13 - wy * 3.53 - t * 0.61)) * 0.5;
  let idxF = ((hSel + 1.0) * 2.0) % 4;
  if (idxF < 0) idxF += 4;
  const i0 = idxF | 0, i1 = (i0 + 1) & 3, fr = idxF - i0;
  const c0 = HERO_PAL[i0], c1 = HERO_PAL[i1];
  hcR = c0[0] + (c1[0] - c0[0]) * fr;
  hcG = c0[1] + (c1[1] - c0[1]) * fr;
  hcB = c0[2] + (c1[2] - c0[2]) * fr;
  let a = (raw * (0.55 + 0.68 * env) - 0.20) / 0.58;
  a = a < 0 ? 0 : a > 1 ? 1 : a;
  hcAmt = a * a * (3 - 2 * a);
}

/* ---------- Bisel metálico anodizado sutil (titanio-platino #D8DFE8 / champán #EDE6D6 / dorado #E5C98E) ---------- */
let mbR = 1, mbG = 1, mbB = 1;
function applyMetallicBevel(r, g, b, edgeW, ang, t) {
  if (edgeW <= 0.002) { mbR = r; mbG = g; mbB = b; return; }
  // dos reflejos especulares lentos deslizándose como metal cepillado recibiendo luz rasante
  const sp1 = Math.pow(0.5 + 0.5 * Math.cos(ang * 2.0 - t * 0.42 + 0.6), 3.0);
  const sp2 = Math.pow(0.5 + 0.5 * Math.cos(ang * 3.0 + t * 0.27 - 1.1), 2.5);
  const spec = 0.42 + 0.58 * Math.min(1, sp1 * 0.78 + sp2 * 0.48);
  const warmT = 0.5 + 0.5 * Math.sin(ang * 2.0 + t * 0.31);
  let mR = 0.847 + (0.929 - 0.847) * warmT;
  let mG = 0.875 + (0.902 - 0.875) * warmT;
  let mB = 0.910 + (0.839 - 0.910) * warmT;
  const gAmt = sp1 * 0.42;
  mR += (0.898 - mR) * gAmt; mG += (0.788 - mG) * gAmt; mB += (0.557 - mB) * gAmt;
  // mezcla contenida (máx. ~38 % en el filo especular) sin cubrir el color ADN ni los degradados
  const mix = edgeW * (0.19 + 0.19 * spec);
  mbR = r + (mR - r) * mix;
  mbG = g + (mG - g) * mix;
  mbB = b + (mB - b) * mix;
}

/* ---------- Paleta caótica cálido/frío para la columna llama de vela (ABOUT_DIVIDER) ---------- */
const CANDLE_WARM = [
  [1.000, 0.722, 0.302], // #FFB84D ámbar dorado
  [1.000, 0.471, 0.220], // #FF7838 fuego suave
  [1.000, 0.369, 0.424], // #FF5E6C destello coral
];
const CANDLE_COOL = [
  [0.298, 0.878, 1.000], // #4CE0FF cian eléctrico
  [0.357, 0.545, 1.000], // #5B8BFF azul plasma
  [0.502, 0.420, 1.000], // #806BFF violeta-azulado base/bordes
];
let cdR = 1, cdG = 1, cdB = 1;
function evalCandleColor(x, y, yNorm, distFrac, agit, t) {
  const sy = y * 0.025 - t * 2.25;
  const sx = x * 0.044;
  const wy = sy + 0.78 * Math.sin(sx * 1.93 + sy * 1.37 + t * 0.88);
  const wx = sx + 0.66 * Math.cos(sy * 1.67 - sx * 1.21 - t * 1.07);
  // balance caótico cálido ↔ frío con sesgo azulado/violeta sutil en la base y bordes exteriores
  const baseCoolBias = (1 - Math.min(1, yNorm / 0.32)) * 0.38 + Math.min(1, distFrac) * 0.16;
  const wc = Math.sin(wx * 2.17 + wy * 1.89) * 0.58 + Math.cos(wx * 3.41 - wy * 2.73 + t * 1.45) * 0.42 - baseCoolBias;
  let coolW = (0.12 - wc) / 0.62; coolW = coolW < 0 ? 0 : coolW > 1 ? 1 : coolW;
  coolW = coolW * coolW * (3 - 2 * coolW);

  // selección dentro de tonos cálidos y fríos con desfase RGB tipo Silexars
  const wSel = 0.5 + 0.5 * Math.sin(wx * 2.83 - wy * 2.41 + t * 1.13);
  const wi = wSel < 0.5 ? 0 : 1, wf = wSel < 0.5 ? wSel * 2 : (wSel - 0.5) * 2;
  const wa = CANDLE_WARM[wi], wb = CANDLE_WARM[wi + 1];
  const wr = wa[0] + (wb[0] - wa[0]) * wf, wg = wa[1] + (wb[1] - wa[1]) * wf, wbb = wa[2] + (wb[2] - wa[2]) * wf;

  const cSel = 0.5 + 0.5 * Math.cos(wx * 2.57 + wy * 2.91 - t * 1.31);
  const cBias = Math.min(1, cSel * 0.75 + (1 - Math.min(1, yNorm / 0.38)) * 0.35);
  const ci = cBias < 0.5 ? 0 : 1, cf = cBias < 0.5 ? cBias * 2 : (cBias - 0.5) * 2;
  const ca = CANDLE_COOL[ci], cb = CANDLE_COOL[ci + 1];
  const cr = ca[0] + (cb[0] - ca[0]) * cf, cg = ca[1] + (cb[1] - ca[1]) * cf, cbb = ca[2] + (cb[2] - ca[2]) * cf;

  const pR = wr + (cr - wr) * coolW;
  const pG = wg + (cg - wg) * coolW;
  const pB = wbb + (cbb - wbb) * coolW;

  // núcleo interno blanco incandescente (#F5F7FA); calma (~35–45 % bordes) en reposo → viva (~78–90 %) al agitar
  let env = (distFrac - 0.24) / 0.68; env = env < 0 ? 0 : env > 1 ? 1 : env;
  env = env * env * (3 - 2 * env);
  const restMix = 0.08 + 0.36 * env;
  const agitMix = 0.42 + 0.48 * Math.min(1, env + 0.35);
  const mix = restMix + (agitMix - restMix) * agit;
  cdR = 0.961 + (pR - 0.961) * mix;
  cdG = 0.969 + (pG - 0.969) * mix;
  cdB = 0.980 + (pB - 0.980) * mix;
}

function propagate(mask, gw, gh) {
  const nx = new Int16Array(gw * gh).fill(-1), ny = new Int16Array(gw * gh).fill(-1);
  for (let i = 0; i < mask.length; i++) if (mask[i]) { nx[i] = i % gw; ny[i] = (i / gw) | 0; }
  const tryN = (i, x, y, j) => {
    const sx = nx[j]; if (sx < 0) return;
    const sy = ny[j];
    if (nx[i] < 0) { nx[i] = sx; ny[i] = sy; return; }
    const d0 = (nx[i] - x) ** 2 + (ny[i] - y) ** 2, d1 = (sx - x) ** 2 + (sy - y) ** 2;
    if (d1 < d0) { nx[i] = sx; ny[i] = sy; }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (x > 0) tryN(i, x, y, i - 1);
      if (y > 0) { tryN(i, x, y, i - gw); if (x > 0) tryN(i, x, y, i - gw - 1); if (x < gw - 1) tryN(i, x, y, i - gw + 1); }
    }
    for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) {
      const i = y * gw + x;
      if (x < gw - 1) tryN(i, x, y, i + 1);
      if (y < gh - 1) { tryN(i, x, y, i + gw); if (x < gw - 1) tryN(i, x, y, i + gw + 1); if (x > 0) tryN(i, x, y, i + gw - 1); }
    }
  }
  return { nx, ny };
}

function ihash(a, b) {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export class ParticleSystem {
  constructor({ atlas, N, count }) {
    this.n = count;
    this.W = 1; this.H = 1; this.frame = 0;
    const n = count;
    this.px = new Float32Array(n); this.py = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    // 0 reposo · 1 humo · 2 ápice · 3 regeneración violenta · 4 expansión pantalla · 5 plegado Hero→Aro · 6 explosión BH
    this.phase = new Uint8Array(n);
    this.timer = new Float32Array(n); this.t1 = new Float32Array(n); this.settle = new Float32Array(n);
    this.arrived = new Uint8Array(n); this.heat = new Float32Array(n); this.rnd = new Float32Array(n);
    this.emerge = new Float32Array(n).fill(1);
    this.puff = new Float32Array(n);         // factor de expansión volumétrica de humo [0..1] (1.0 → ~2.45 celdas)
    this.bhPulled = new Uint8Array(n);       // partículas de ALYSAURIO ya desprendidas por el agujero negro
    this.bhTemp = new Float32Array(n);       // factor térmico [0..1] para rampa ígnea y enfriamiento suave al soltar
    this.heroModeSm = 1;                     // suavizado [0..1] para equilibrio núcleo-blanco / borde-prismático en HERO_TEXT
    this.hasTarget = new Uint8Array(n);
    this.clusterFlight = new Uint8Array(n);  // micro-cúmulo regenerativo en vuelo (cohesión XSPH + leve curvatura)
    this.clusterCurve = new Float32Array(n);
    this.tx = new Float32Array(n); this.ty = new Float32Array(n);
    this.rectU = new Float32Array(n); this.rectOff = new Float32Array(n);
    this.bdx = new Float32Array(n); this.bdy = new Float32Array(n);
    this.fx0 = new Float32Array(n); this.fy0 = new Float32Array(n);
    this.fx1 = new Float32Array(n); this.fy1 = new Float32Array(n);
    this.fx2 = new Float32Array(n); this.fy2 = new Float32Array(n);
    this.foldDur = new Float32Array(n);

    this.cr = new Float32Array(n).fill(1); this.cg = new Float32Array(n).fill(1); this.cb = new Float32Array(n).fill(1);
    this.en = new Float32Array(n);
    this.hItems = new Int32Array(n); this.hCell = new Int32Array(n);
    this.bHead = new Int32Array(TOTAL_BUCKETS); this.bNext = new Int32Array(n);
    this.bCount = new Int32Array(TOTAL_BUCKETS); this.bIdeal = new Float32Array(TOTAL_BUCKETS);
    this.bActive = new Uint8Array(TOTAL_BUCKETS);
    this.gapAge = new Float32Array(TOTAL_BUCKETS); this.spawnAcc = new Float32Array(TOTAL_BUCKETS);

    // pool plano O(N) para captura 1:1 del fondo ASCII y textos HTML en el agujero negro (cero SPH, 60 FPS)
    this.extraCount = 0;
    this.exX = new Float32Array(MAX_EXTRA); this.exY = new Float32Array(MAX_EXTRA);
    this.exOx = new Float32Array(MAX_EXTRA); this.exOy = new Float32Array(MAX_EXTRA);
    this.exVx = new Float32Array(MAX_EXTRA); this.exVy = new Float32Array(MAX_EXTRA);
    this.exR0 = new Float32Array(MAX_EXTRA); this.exG0 = new Float32Array(MAX_EXTRA); this.exB0 = new Float32Array(MAX_EXTRA);
    this.exR = new Float32Array(MAX_EXTRA); this.exG = new Float32Array(MAX_EXTRA); this.exB = new Float32Array(MAX_EXTRA);
    this.exLum = new Float32Array(MAX_EXTRA); this.exE = new Float32Array(MAX_EXTRA);
    this.exRnd = new Float32Array(MAX_EXTRA);
    this.exIsBg = new Uint8Array(MAX_EXTRA);
    for (let i = 0; i < MAX_EXTRA; i++) this.exRnd[i] = Math.random();

    // estado interno del agujero negro
    this.bh = { active: false, releasing: false, x: 0, y: 0, time: 0, bgTime: 0, bgCaptured: false, relTime: 0, ratio: 0, ratioSm: 0, ehR: 0, ehVis: 0, rim: 0, warm: 0 };
    this.heroNoBounce = false;
    this.heroNoBounceTimer = 0;

    for (let i = 0; i < n; i++) { this.rnd[i] = Math.random(); this.rectU[i] = i / n; this.rectOff[i] = (Math.random() - 0.5) * 1.5; }

    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: GRID_FS, transparent: true, depthTest: false, depthWrite: false,
      uniforms: {
        tGrid: { value: null }, tAtlas: { value: atlas }, uGrid: { value: new THREE.Vector2(1, 1) },
        uRes: { value: new THREE.Vector2(1, 1) }, uCell: { value: C.cellSize }, uDpr: { value: 1 },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;

    // pase de bloom selectivo de fósforo (1/4 resolución, AdditiveBlending = lighter, renderOrder = 4)
    const fxQuad = new THREE.PlaneGeometry(2, 2);
    this.bloomMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: BLOOM_FS, transparent: true,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
      uniforms: {
        tBloom: { value: null }, uBloomSize: { value: new THREE.Vector2(1, 1) },
        uRes: this.material.uniforms.uRes, uCell: { value: C.cellSize },
        uDpr: this.material.uniforms.uDpr, uStrength: { value: 0.28 },
      },
    });
    this.bloomMesh = new THREE.Mesh(fxQuad, this.bloomMat);
    this.bloomMesh.frustumCulled = false; this.bloomMesh.renderOrder = 4;
    this.mesh.add(this.bloomMesh);

    // dos capas independientes para el horizonte de eventos (siempre DESPUÉS del bloom: renderOrder 5 y 6)
    this.bhU = {
      uBhPos: { value: new THREE.Vector2() }, uBhR: { value: 0 },
      uBhGlow: { value: 0 }, uBhTime: { value: 0 }, uDpr: { value: 1 },
    };
    this.bhGlowMesh = new THREE.Mesh(fxQuad, new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: BH_GLOW_FS, transparent: true,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
      uniforms: this.bhU,
    }));
    this.bhGlowMesh.frustumCulled = false; this.bhGlowMesh.renderOrder = 5; this.bhGlowMesh.visible = false;
    this.bhCoreMesh = new THREE.Mesh(fxQuad, new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: BH_CORE_FS, transparent: true,
      blending: THREE.NormalBlending, depthTest: false, depthWrite: false,
      uniforms: { uBhPos: this.bhU.uBhPos, uBhR: this.bhU.uBhR, uDpr: this.bhU.uDpr },
    }));
    this.bhCoreMesh.frustumCulled = false; this.bhCoreMesh.renderOrder = 6; this.bhCoreMesh.visible = false;
    this.mesh.add(this.bhGlowMesh);
    this.mesh.add(this.bhCoreMesh);

    // linterna óptica suave en HERO_TEXT (sin deformación) y telemetría ambiental de la llama en Sección 3
    this.heroLitX = 0; this.heroLitY = 0; this.heroLitAmt = 0;
    this.candleGlowX = 0; this.candleAgitSm = 0;
    // emisor de caudal constante (flameAlive/emitAcc), flujo envolvente (flameDeflect/flameSide) y espiral «S»
    this.flameLife = new Float32Array(n);
    this.flameAlive = new Uint8Array(n).fill(1);
    this.flameDeflect = new Float32Array(n);
    this.flameSide = new Int8Array(n);
    this.snuff = new Float32Array(n);
    this.emitAcc = 0;
    for (let i = 0; i < n; i++) this.flameLife[i] = Math.random();
    this.gx0 = new Float32Array(n); this.gy0 = new Float32Array(n);
    this.galArm = new Uint8Array(n); this.galS = new Float32Array(n);
    this.galOff = new Float32Array(n); this.galRadJ = new Float32Array(n);
    this.galFlameU = new Float32Array(n); this.galFlameX = new Float32Array(n);
    this.gal = { active: false, dir: 1, p: 0, dur: 0.84, R: 300, rb: 19.4, baseY: -260, flameH: 240, wScale: 1.18 };

    this.setProjects(N);
    this.ropeO = new Float32Array(ROPE_N); this.ropeV = new Float32Array(ROPE_N); this.ropeE = new Float32Array(ROPE_N);
    this.S.ro = this.ropeO;
    this.tgw = 1; this.tgh = 1; this.tMask = new Uint8Array(1);
    this.tIn = null; this.tOut = null; this.textArea = 20000; this.textHalfW = 300;
    this.textSamplesX = new Float32Array(0); this.textSamplesY = new Float32Array(0);
    this.cursorEnabled = false;
    this.areaSm = 20000;
    this.inited = false;
    this._pt = { x: 0, y: 0, nx: 0, ny: 1 };
  }

  setProjects(N) {
    const maxArcs = N + 2;
    this.S = {
      N, mode: 1, R: 300, rb: 17, time: 0,
      arcCount: 0,
      aMid: new Float32Array(maxArcs), aHalf: new Float32Array(maxArcs),
      aCosM: new Float32Array(maxArcs), aSinM: new Float32Array(maxArcs),
      aCosH: new Float32Array(maxArcs), aSinH: new Float32Array(maxArcs),
      colors: Array.from({ length: N }, () => [1, 1, 1]),
      boxOn: false, bx: 0, by: 0, bhw: 0, bhh: 0, bcr: 0, brb: 9, boff: 0, boxD: 0, vidR: 0, local: null, isDetail: false,
      curInsideRect: false, curWasInsideRect: false,
      pusher: null,
      jx: 0, jy: 0, jr: 0, jtx: 0, jty: 0, jtr: 0,
      L: 0, LT: 0, lineY: 0, lrb: 13, ropeH: 400, ro: null, candleWScale: 1, s3Progress: 1,
      ringActive: false, charge: 0, conqSeg: -1, conqP: 0, conqRawP: 0,
    };
  }

  resize(W, H, dpr) {
    this.W = W; this.H = H;
    const cs = C.cellSize;
    this.gw = Math.ceil(W / cs); this.gh = Math.ceil(H / cs);
    const sz = this.gw * this.gh;
    this.Dm = new Float32Array(sz); this.Dr = new Float32Array(sz); this.Dg = new Float32Array(sz);
    this.Db = new Float32Array(sz); this.De = new Float32Array(sz);
    this.gridData = new Float32Array(sz * 4);
    if (this.gridTex) this.gridTex.dispose();
    this.gridTex = new THREE.DataTexture(this.gridData, this.gw, this.gh, THREE.RGBAFormat, THREE.FloatType);
    this.gridTex.minFilter = this.gridTex.magFilter = THREE.NearestFilter;
    this.gridTex.generateMipmaps = false; this.gridTex.needsUpdate = true;
    const u = this.material.uniforms;
    u.tGrid.value = this.gridTex; u.uGrid.value.set(this.gw, this.gh); u.uRes.value.set(W, H); u.uDpr.value = dpr;
    this.bhU.uDpr.value = dpr;
    // textura auxiliar a 1/4 de resolución para bloom selectivo de fósforo (cero shadowBlur)
    const bw = Math.max(1, Math.ceil(this.gw / 2)), bh = Math.max(1, Math.ceil(this.gh / 2));
    this.bw = bw; this.bhG = bh;
    this.bR = new Float32Array(bw * bh); this.bG = new Float32Array(bw * bh); this.bB = new Float32Array(bw * bh);
    this.bloomBytes = new Uint8Array(bw * bh * 4);
    if (this.bloomTex) this.bloomTex.dispose();
    this.bloomTex = new THREE.DataTexture(this.bloomBytes, bw, bh, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.bloomTex.minFilter = this.bloomTex.magFilter = THREE.LinearFilter;
    this.bloomTex.generateMipmaps = false; this.bloomTex.needsUpdate = true;
    this.bloomMat.uniforms.tBloom.value = this.bloomTex;
    this.bloomMat.uniforms.uBloomSize.value.set(bw, bh);
    this.hgw = Math.ceil(W / HC) + 3; this.hgh = Math.ceil(H / HC) + 3;
    this.hStart = new Int32Array(this.hgw * this.hgh + 1);
    this.S.ropeH = H * 0.46;
    if (!this.inited) { this.scatter(true); this.inited = true; }
  }

  _stratified() {
    const n = this.n, W = this.W, H = this.H;
    const cols = Math.ceil(Math.sqrt(n * W / H)), rows = Math.ceil(n / cols);
    const pts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([((c + Math.random()) / cols - 0.5) * W, ((r + Math.random()) / rows - 0.5) * H]);
    for (let i = pts.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [pts[i], pts[j]] = [pts[j], pts[i]]; }
    return pts;
  }

  _assignTextTargets() {
    const m = this.textSamplesX.length;
    if (m === 0) { this.hasTarget.fill(0); return; }
    for (let i = 0; i < this.n; i++) {
      const j = (Math.random() * m) | 0;
      this.tx[i] = this.textSamplesX[j] + (Math.random() - 0.5) * TC;
      this.ty[i] = this.textSamplesY[j] + (Math.random() - 0.5) * TC;
      this.hasTarget[i] = 1;
    }
  }

  scatter(toHero = true) {
    const pts = this._stratified();
    for (let i = 0; i < this.n; i++) {
      this.px[i] = pts[i][0]; this.py[i] = pts[i][1]; this.vx[i] = this.vy[i] = 0;
      this.phase[i] = 2; this.timer[i] = 0.35 + this.rnd[i] * 0.48; this.heat[i] = 0; this.emerge[i] = 1;
    }
    if (toHero && this.textSamplesX.length > 0) this._assignTextTargets();
    else this.hasTarget.fill(0);
  }

  burstToHero() {
    const pts = this._stratified();
    this._assignTextTargets();
    this.heroNoBounce = false; this.heroNoBounceTimer = 0;
    this.clusterFlight.fill(0); this.puff.fill(0);
    for (let i = 0; i < this.n; i++) {
      this.bdx[i] = pts[i][0]; this.bdy[i] = pts[i][1];
      this.phase[i] = 4; this.timer[i] = C.burstTime * (0.85 + this.rnd[i] * 0.3);
      this.arrived[i] = 0; this.emerge[i] = 1;
    }
    this.gapAge.fill(0); this.spawnAcc.fill(0);
  }

  /** Detonación explosiva desde el aro comprimido al 50 % → nube expansiva → reconstrucción limpia sin elasticidad en ALYSAURIO. */
  detonateToHero() {
    this._assignTextTargets();
    this.heroNoBounce = true; this.heroNoBounceTimer = 1.15;
    this.clusterFlight.fill(0);
    for (let i = 0; i < this.n; i++) {
      const ang = Math.atan2(this.py[i], this.px[i]) + (this.rnd[i] - 0.5) * 0.44;
      const sp = 1450 + 1750 * Math.random();
      this.vx[i] = Math.cos(ang) * sp;
      this.vy[i] = Math.sin(ang) * sp;
      this.phase[i] = 6;
      this.timer[i] = 0.16 + 0.05 * this.rnd[i];   // 160–210 ms de expansión radial
      this.arrived[i] = 0; this.heat[i] = 1.0; this.emerge[i] = 1;
    }
    this.gapAge.fill(0); this.spawnAcc.fill(0);
  }

  foldHeroToRing(R, rb) {
    this.heroNoBounce = false; this.heroNoBounceTimer = 0;
    this.clusterFlight.fill(0); this.puff.fill(0);
    const halfW = Math.max(80, this.textHalfW);
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const x0 = this.px[i], y0 = this.py[i];
      const u = Math.max(-1, Math.min(1, x0 / halfW));
      const ang = HALF_PI - u * Math.PI + (this.rnd[i] - 0.5) * 0.16;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const rFinal = R + (Math.random() - 0.5) * 1.65 * rb;
      this.tx[i] = ca * rFinal; this.ty[i] = sa * rFinal; this.hasTarget[i] = 1;
      const rHalo = R + (this.rnd[i] - 0.5) * (rb * 4.8) + (Math.random() - 0.5) * 28;
      this.fx0[i] = x0; this.fy0[i] = y0;
      this.fx2[i] = ca * rHalo; this.fy2[i] = sa * rHalo;
      const ctrlAng = HALF_PI - u * Math.PI * 0.52;
      const ctrlR = R * (1.15 + 0.10 * Math.abs(u)) + (this.rnd[i] - 0.5) * 28;
      this.fx1[i] = Math.cos(ctrlAng) * ctrlR; this.fy1[i] = Math.sin(ctrlAng) * ctrlR;
      this.phase[i] = 5; this.timer[i] = 0;
      this.foldDur[i] = C.foldDuration * (0.88 + this.rnd[i] * 0.24);
      this.arrived[i] = 0; this.emerge[i] = 1;
    }
    this.gapAge.fill(0); this.spawnAcc.fill(0);
  }

  distributeRect(box, off, brb) {
    const n = this.n, bx = box.x, by = box.y;
    const order = new Array(n);
    const angs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      order[i] = i;
      let a = (HALF_PI - Math.atan2(this.py[i] - by, this.px[i] - bx)) % TWO_PI;
      if (a < 0) a += TWO_PI;
      angs[i] = a;
    }
    order.sort((a, b) => angs[a] - angs[b]);
    const pt = this._pt;
    for (let rank = 0; rank < n; rank++) {
      const i = order[rank];
      const u = (rank + Math.random()) / n;
      const ro = (Math.random() - 0.5) * 1.55;
      this.rectU[i] = u; this.rectOff[i] = ro;
      sampleRoundRect(u, bx, by, box.hw, box.hh, box.cr, off, pt);
      this.tx[i] = pt.x + pt.nx * ro * brb; this.ty[i] = pt.y + pt.ny * ro * brb;
      this.hasTarget[i] = 1; this.phase[i] = 3;
      this.arrived[i] = 0; this.settle[i] = 0.45;
      this.heat[i] = 0.65; this.emerge[i] = 1;
    }
    this.gapAge.fill(0); this.spawnAcc.fill(0);
  }

  clearExplicitTargets() { this.hasTarget.fill(0); }

  /** Distribuye objetivos iniciales sesgados hacia el bulbo inferior (u = t^1.55 → ~64 % en la mitad inferior). */
  distributeCandle(halfL, midY, wScale = 1) {
    const n = this.n, flameBaseY = midY - halfL, flameH = Math.max(10, 2 * halfL);
    this.snuff.fill(0); this.flameAlive.fill(1); this.flameDeflect.fill(0); this.flameSide.fill(0); this.emitAcc = 0;
    for (let i = 0; i < n; i++) {
      const tNorm = (i + Math.random()) / n;
      const u = Math.pow(tNorm, 1.55);
      const hw = candleHalfWidth(u, wScale);
      const rLat = (Math.random() * 2 - 1) * Math.sqrt(Math.random()) * hw * 0.92;
      this.tx[i] = rLat;
      this.ty[i] = flameBaseY + u * flameH;
      this.flameLife[i] = u * 0.96;
      this.hasTarget[i] = 1;
      this.phase[i] = 3;
      this.arrived[i] = 0;
      this.heat[i] = 0.55;
      this.emerge[i] = 1;
    }
    this.ropeO.fill(0); this.ropeV.fill(0); this.ropeE.fill(0);
  }

  /** Inicia la transición galáctica en espiral doble «S» entre Sección 3 ↔ Sección 2 (dir=+1 subida, -1 bajada; 100 % interrumpible). */
  startGalaxyTransition(dir, R, rb, baseY, flameH, wScale = 1.18) {
    const n = this.n, g = this.gal;
    g.active = true; g.dir = dir; g.p = 0; g.dur = 0.84;
    g.R = R; g.rb = rb; g.baseY = baseY; g.flameH = Math.max(60, flameH); g.wScale = wScale;
    this.snuff.fill(0); this.flameAlive.fill(1); this.flameDeflect.fill(0); this.flameSide.fill(0); this.emitAcc = 0;
    this.puff.fill(0); this.clusterFlight.fill(0); this.hasTarget.fill(0);
    this.gapAge.fill(0); this.spawnAcc.fill(0);
    if (dir < 0) { this.ropeO.fill(0); this.ropeV.fill(0); this.ropeE.fill(0); }

    for (let i = 0; i < n; i++) {
      const x0 = this.px[i], y0 = this.py[i];
      this.gx0[i] = x0; this.gy0[i] = y0;
      if (dir > 0) {
        // subida S3 → S2: división equilibrada 50/50 en 2 brazos espirales opuestos (arm 0 y arm 1)
        this.galArm[i] = i & 1;
        this.galS[i] = ((i >> 1) + Math.random()) / Math.max(1, n >> 1);
      } else {
        // bajada S2 → S3: asigna brazo y parámetro s directamente según ángulo actual en el Aro (cero saltos)
        let ang = Math.atan2(y0, x0);
        if (ang < 0) ang += TWO_PI;
        this.galArm[i] = ang < Math.PI ? 0 : 1;
        this.galS[i] = (ang % Math.PI) / Math.PI;
        const tNorm = (i + Math.random()) / n;
        const uF = Math.pow(tNorm, 1.55);
        this.galFlameU[i] = uF;
        this.galFlameX[i] = (Math.random() * 2 - 1) * Math.sqrt(Math.random()) * candleHalfWidth(uF, 1) * 0.90;
      }
      this.galOff[i] = (Math.random() * 2 - 1) * Math.sqrt(Math.random());
      this.galRadJ[i] = (Math.random() * 2 - 1) * 0.86;
      this.emerge[i] = 1;
      this.phase[i] = 0;
    }
  }

  cancelGalaxyTransition() {
    this.gal.active = false;
  }

  /** Ejecuta un fotograma de la coreografía paramétrica galáctica en doble espiral «S» (S3 ↔ S2). */
  _updateGalaxy(dt, t) {
    const g = this.gal, S = this.S, n = this.n;
    const hW = this.W * 0.5, hH = this.H * 0.5;
    g.p += dt / g.dur;
    const p = g.p >= 1 ? 1 : g.p;

    // si estamos bajando a la llama, acompaña en vivo los límites/escala actuales del scroll de Sección 3
    if (g.dir < 0 && S.L > 2) {
      g.baseY = S.lineY - S.L;
      g.flameH = Math.max(60, 2 * S.L);
      g.wScale = S.candleWScale || 1.18;
    }
    const R = g.R, rb = g.rb;
    const px = this.px, py = this.py, vxA = this.vx, vyA = this.vy;
    const gx0 = this.gx0, gy0 = this.gy0, arm = this.galArm, gs = this.galS;
    const gOff = this.galOff, gRadJ = this.galRadJ, fU = this.galFlameU, fX = this.galFlameX;
    const ccr = this.cr, ccg = this.cg, ccb = this.cb, en = this.en;
    const eCubic = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
    const eOut = (u) => 1 - Math.pow(1 - u, 3);
    const spinTotal = 8.5; // ~1.35 vueltas fluidas con aceleración angular
    const omega0 = 2.6, alpha = 2 * (spinTotal - omega0);

    if (g.dir > 0) {
      // === SUBIDA: SECCIÓN 3 (LLAMA) → SECCIÓN 2 (ARO) ===
      for (let i = 0; i < n; i++) {
        const s = gs[i], aOff = arm[i] * Math.PI;
        const rCore = 7 + 16 * s;
        const angCore = aOff - s * Math.PI * 1.65;
        const coreX = Math.cos(angCore) * rCore, coreY = Math.sin(angCore) * rCore;
        let nx, ny, eNow = 0.35;

        if (p < 0.24) {
          // Fase 1 (0.00 → 0.24): elevación y concentración limpia en núcleo central (0, 0)
          const u1 = eCubic(p / 0.24);
          nx = gx0[i] + (coreX - gx0[i]) * u1;
          ny = gy0[i] + (coreY - gy0[i]) * u1;
          eNow = 0.25 + 0.55 * u1;
          const ck = 1 - Math.exp(-8 * dt);
          ccr[i] += (1.0 - ccr[i]) * ck * 0.55;
          ccg[i] += (0.92 - ccg[i]) * ck * 0.55;
          ccb[i] += (0.78 - ccb[i]) * ck * 0.55;
        } else if (p < 0.84) {
          // Fase 2 (0.24 → 0.84): rotación acelerada en espiral doble galáctica «S» y expansión hacia R_main
          const u = (p - 0.24) / 0.60;
          const spin = omega0 * u + 0.5 * alpha * u * u;
          const twist = Math.PI * (1.65 - 0.65 * eCubic(u));
          const theta = aOff + spin - s * twist;
          let rp = u * 1.25 - s * 0.25; rp = rp < 0 ? 0 : rp > 1 ? 1 : rp;
          const rProg = eOut(rp);
          const rTarget = R + gRadJ[i] * rb;
          const spread = (1 - 0.55 * u) * 15 * gOff[i] * Math.sin(s * Math.PI);
          const rad = rCore + (rTarget - rCore) * rProg + spread;
          nx = Math.cos(theta) * rad;
          ny = Math.sin(theta) * rad;
          eNow = 0.42 + 0.48 * Math.sin(u * Math.PI);
          if (u > 0.22) {
            arcColor(S, nx, ny);
            const ck = 1 - Math.exp(-(4.5 + 10 * u) * dt);
            ccr[i] += (oR - ccr[i]) * ck; ccg[i] += (oG - ccg[i]) * ck; ccb[i] += (oB - ccb[i]) * ck;
          }
        } else {
          // Fase 3 (0.84 → 1.00): fusión sin costuras y asentamiento en RING_IDLE al 100 %
          const u3 = eOut((p - 0.84) / 0.16);
          const theta = aOff + spinTotal - s * Math.PI;
          const rTarget = R + gRadJ[i] * rb;
          const rad = rTarget + (1 - u3) * 6 * gOff[i] * Math.sin(s * Math.PI);
          nx = Math.cos(theta) * rad;
          ny = Math.sin(theta) * rad;
          eNow = (1 - u3) * 0.42;
          arcColor(S, nx, ny);
          const ck = 1 - Math.exp(-16 * dt);
          ccr[i] += (oR - ccr[i]) * ck; ccg[i] += (oG - ccg[i]) * ck; ccb[i] += (oB - ccb[i]) * ck;
        }
        vxA[i] = (nx - px[i]) / Math.max(dt, 1e-3);
        vyA[i] = (ny - py[i]) / Math.max(dt, 1e-3);
        px[i] = Math.max(-hW + 1, Math.min(hW - 1, nx));
        py[i] = Math.max(-hH + 1, Math.min(hH - 1, ny));
        en[i] = eNow;
      }
    } else {
      // === BAJADA INVERSA: SECCIÓN 2 (ARO) → SECCIÓN 3 (LLAMA COMPACTA SOBRE SCROLL ↑) ===
      for (let i = 0; i < n; i++) {
        const s = gs[i];
        const r0 = Math.hypot(gx0[i], gy0[i]);
        const ang0 = Math.atan2(gy0[i], gx0[i]);
        const rCore = 7 + 15 * s;
        let nx, ny, eNow = 0.35;

        if (p < 0.62) {
          // Fase 1 inversa (0.00 → 0.62): el aro se enrolla en espiral doble en «S» contrayéndose al núcleo (0, 0)
          const w = p / 0.62;
          const spin = -(omega0 * w + 0.5 * alpha * w * w);
          const twistAdd = Math.PI * 0.65 * eCubic(w) * s;
          const theta = ang0 + spin + twistAdd;
          let cp = w * 1.22 - (1 - s) * 0.22; cp = cp < 0 ? 0 : cp > 1 ? 1 : cp;
          const cProg = eCubic(cp);
          const spread = Math.sin(w * Math.PI) * 14 * gOff[i] * Math.sin(s * Math.PI);
          const rad = r0 + (rCore - r0) * cProg + spread;
          nx = Math.cos(theta) * rad;
          ny = Math.sin(theta) * rad;
          eNow = 0.32 + 0.52 * Math.sin(w * Math.PI);
          if (w > 0.30) {
            evalCandleColor(nx, ny, fU[i], 0.55, 0.72, t);
            const ck = 1 - Math.exp(-(4 + 8 * w) * dt);
            ccr[i] += (cdR - ccr[i]) * ck; ccg[i] += (cdG - ccg[i]) * ck; ccb[i] += (cdB - ccb[i]) * ck;
          }
        } else {
          // Fase 2 inversa (0.62 → 1.00): descenso desde el centro e ignición de la llama anclada sobre SCROLL ↑
          const u2 = eCubic((p - 0.62) / 0.38);
          const endTheta = ang0 - spinTotal + Math.PI * 0.65 * s;
          const sx = Math.cos(endTheta) * rCore, sy = Math.sin(endTheta) * rCore;
          const txF = fX[i] * g.wScale;
          const tyF = g.baseY + fU[i] * g.flameH;
          nx = sx + (txF - sx) * u2;
          ny = sy + (tyF - sy) * u2;
          eNow = (1 - u2) * 0.55;
          evalCandleColor(nx, ny, fU[i], Math.min(1, Math.abs(txF) / Math.max(3, candleHalfWidth(fU[i], g.wScale))), (1 - u2) * 0.65, t);
          const ck = 1 - Math.exp(-12 * dt);
          ccr[i] += (cdR - ccr[i]) * ck; ccg[i] += (cdG - ccg[i]) * ck; ccb[i] += (cdB - ccb[i]) * ck;
        }
        vxA[i] = (nx - px[i]) / Math.max(dt, 1e-3);
        vyA[i] = (ny - py[i]) / Math.max(dt, 1e-3);
        px[i] = Math.max(-hW + 1, Math.min(hW - 1, nx));
        py[i] = Math.max(-hH + 1, Math.min(hH - 1, ny));
        en[i] = eNow;
      }
    }

    if (g.p >= 1) {
      g.active = false;
      for (let i = 0; i < n; i++) {
        this.phase[i] = 0; this.arrived[i] = 1; this.hasTarget[i] = 0;
        if (g.dir > 0) { vxA[i] *= 0.15; vyA[i] *= 0.15; }
        else {
          this.flameLife[i] = Math.min(0.95, Math.max(0.01, fU[i]));
          this.flameAlive[i] = 1; this.flameDeflect[i] = 0; this.flameSide[i] = 0; this.snuff[i] = 0;
          vxA[i] *= 0.25; vyA[i] = Math.max(180, g.flameH * 1.25) * (0.85 + 0.30 * this.rnd[i]);
        }
      }
      if (g.dir > 0) S.L = 0;
    }
  }

  /* ==================== AGUJERO NEGRO EN HERO_TEXT ==================== */
  startBlackHole(x, y) {
    const bh = this.bh;
    bh.active = true; bh.releasing = false; bh.x = x; bh.y = y;
    bh.time = 0; bh.bgTime = 0; bh.bgCaptured = false; bh.relTime = 0; bh.ratio = 0; bh.ratioSm = 0;
    bh.ehR = C.bhEhMin; bh.ehVis = 4; bh.rim = 0.55; bh.warm = 0;
    this.heroNoBounce = false;
    this.bhPulled.fill(0);
    this.bhTemp.fill(0);
    this.extraCount = 0;
  }

  /** Añade partículas temporales (isBg=true para captura 1:1 del fondo ASCII, false para textos HTML). */
  addExtraParticles(list, isBg = false) {
    let k = this.extraCount;
    for (let i = 0; i < list.length && k < MAX_EXTRA; i++, k++) {
      const p = list[i];
      this.exX[k] = this.exOx[k] = p.x;
      this.exY[k] = this.exOy[k] = p.y;
      this.exVx[k] = 0; this.exVy[k] = 0;
      this.exR0[k] = this.exR[k] = p.r;
      this.exG0[k] = this.exG[k] = p.g;
      this.exB0[k] = this.exB[k] = p.b;
      this.exLum[k] = p.lum;
      this.exE[k] = 0;
      this.exIsBg[k] = isBg ? 1 : 0;
    }
    this.extraCount = k;
    if (isBg) { this.bh.bgCaptured = true; this.bh.bgTime = 0; }
  }

  clearExtraParticles() { this.extraCount = 0; }

  /** Suelta el clic: dispersión por pantalla (estilo Aro → ALYSAURIO) + reconstrucción limpia sin elasticidad. */
  releaseBlackHole() {
    const bh = this.bh;
    if (!bh.active) return;
    bh.active = false; bh.releasing = true; bh.relTime = 0;
    this.heroNoBounce = true;
    const bx = bh.x, by = bh.y, n = this.n;
    const pts = this._stratified();
    const wideSpread = bh.ratioSm > 0.14;
    this._assignTextTargets();
    for (let i = 0; i < n; i++) {
      const dx = this.px[i] - bx, dy = this.py[i] - by;
      const d = Math.hypot(dx, dy);
      if (wideSpread || this.bhPulled[i] || d < 260) {
        this.bdx[i] = pts[i][0]; this.bdy[i] = pts[i][1];
        const ang = d > 1 ? Math.atan2(dy, dx) : this.rnd[i] * TWO_PI;
        const kick = 550 + 650 * this.rnd[i];
        this.vx[i] = Math.cos(ang) * kick; this.vy[i] = Math.sin(ang) * kick;
        this.phase[i] = 4;
        this.timer[i] = 0.28 + 0.12 * this.rnd[i];
        this.arrived[i] = 0; this.heat[i] = 0.85;
      }
      this.bhPulled[i] = 0;
    }
    const power = 750 + 950 * Math.max(0.25, bh.ratioSm);
    for (let k = 0; k < this.extraCount; k++) {
      const dx = this.exX[k] - bx, dy = this.exY[k] - by, d = Math.hypot(dx, dy);
      const ang = d > 1 ? Math.atan2(dy, dx) : this.exRnd[k] * TWO_PI;
      const sp = power * (0.65 + 0.65 * this.exRnd[k]);
      this.exVx[k] = Math.cos(ang) * sp; this.exVy[k] = Math.sin(ang) * sp;
      this.exE[k] = 0.65;
    }
  }

  getBlackHoleState() {
    return { active: this.bh.active, releasing: this.bh.releasing, ratio: this.bh.ratioSm, time: this.bh.time, relTime: this.bh.relTime, x: this.bh.x, y: this.bh.y };
  }

  /** Telemetría suavizada de la llama de vela (posición horizontal media y energía de agitación) para iluminación ambiental. */
  getCandleTelemetry() {
    const flameBaseY = this.S.lineY - this.S.L;
    return { x: this.candleGlowX, y: flameBaseY + this.S.L * 0.68, agit: this.candleAgitSm };
  }

  buildTextField(text, fontSpec) {
    const W = this.W, H = this.H;
    const gw = Math.ceil(W / TC), gh = Math.ceil(H / TC);
    const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.scale(1 / TC, 1 / TC);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const fPrefix = typeof fontSpec === 'string' ? '800' : `${fontSpec.style || 'normal'} ${fontSpec.weight || '800'}`;
    const fFamily = typeof fontSpec === 'string' ? fontSpec : fontSpec.family;
    // autoajuste dinámico de fontSize (~78–84 % del viewport) usando ancho real de caja para fuentes anchas/cursivas
    g.font = `${fPrefix} 200px ${fFamily}`;
    const m0 = g.measureText(text);
    const boxW0 = (m0.actualBoundingBoxLeft !== undefined && m0.actualBoundingBoxRight !== undefined)
      ? Math.max(m0.width, m0.actualBoundingBoxLeft + m0.actualBoundingBoxRight)
      : m0.width;
    let fs = Math.min(200 * (W * 0.81) / Math.max(1, boxW0), H * 0.35);
    g.font = `${fPrefix} ${fs}px ${fFamily}`;
    let m1 = g.measureText(text);
    const boxW1 = (m1.actualBoundingBoxLeft !== undefined && m1.actualBoundingBoxRight !== undefined)
      ? Math.max(m1.width, m1.actualBoundingBoxLeft + m1.actualBoundingBoxRight)
      : m1.width;
    if (boxW1 > W * 0.85) {
      fs *= (W * 0.83) / boxW1;
      g.font = `${fPrefix} ${fs}px ${fFamily}`;
      m1 = g.measureText(text);
    }
    const asc = m1.actualBoundingBoxAscent || fs * 0.73;
    const desc = m1.actualBoundingBoxDescent || 0;
    const xShift = (m1.actualBoundingBoxLeft !== undefined && m1.actualBoundingBoxRight !== undefined)
      ? (m1.actualBoundingBoxLeft - m1.actualBoundingBoxRight) * 0.5
      : 0;
    g.fillText(text, W * 0.5 + xShift, H * 0.44 + (asc - desc) * 0.5);
    const data = g.getImageData(0, 0, gw, gh).data;
    const inside = new Uint8Array(gw * gh), outside = new Uint8Array(gw * gh);
    const sx = [], sy = [];
    const hW = W * 0.5, hH = H * 0.5;
    let minX = hW, maxX = -hW;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const v = data[i * 4 + 3] > 110 ? 1 : 0;
      inside[i] = v; outside[i] = 1 - v;
      if (v) {
        const wx = (x + 0.5) * TC - hW, wy = hH - (y + 0.5) * TC;
        sx.push(wx); sy.push(wy);
        if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      }
    }
    this.tgw = gw; this.tgh = gh;
    this.tIn = propagate(inside, gw, gh);
    this.tOut = propagate(outside, gw, gh);
    this.tMask = inside;
    this.textSamplesX = new Float32Array(sx); this.textSamplesY = new Float32Array(sy);
    this.textArea = Math.max(5000, sx.length * TC * TC);
    this.textHalfW = maxX > minX ? Math.max(Math.abs(minX), Math.abs(maxX)) : W * 0.42;
    if (this.frame < 2) this._assignTextTargets();
  }

  _textEval(x, y) {
    const gw = this.tgw, gh = this.tgh, hW = this.W * 0.5, hH = this.H * 0.5;
    const cx = x + hW, cy = hH - y;
    let gx = (cx / TC) | 0, gy = (cy / TC) | 0;
    gx = gx < 0 ? 0 : gx >= gw ? gw - 1 : gx; gy = gy < 0 ? 0 : gy >= gh ? gh - 1 : gy;
    const i = gy * gw + gx; tComp = 4;
    if (this.tMask[i]) {
      const sx = this.tOut.nx[i];
      if (sx < 0) { tSd = -50; tGx = 0; tGy = 1; return; }
      const dxc = (sx + 0.5) * TC - cx, dyc = (this.tOut.ny[i] + 0.5) * TC - cy, L = Math.sqrt(dxc * dxc + dyc * dyc) || 1;
      tSd = -Math.max(0, L - TC * 0.5); tGx = dxc / L; tGy = -dyc / L;
    } else {
      const sx = this.tIn.nx[i];
      if (sx < 0) { tSd = 1e3; tGx = 0; tGy = 1; return; }
      const dxc = (sx + 0.5) * TC - cx, dyc = (this.tIn.ny[i] + 0.5) * TC - cy, L = Math.sqrt(dxc * dxc + dyc * dyc) || 1;
      tSd = L; tGx = -dxc / L; tGy = dyc / L;
    }
  }

  _eval(x, y, needGrad) {
    if (this.S.mode === 0) { this._textEval(x, y); return; }
    const S = this.S;
    const d = sdfScene(S, x, y); const comp = tComp;
    tSd = d;
    if (d > 1e8) { tGx = 0; tGy = 1; return; }
    if (needGrad || d > 0) {
      const e = 2, gx = (sdfScene(S, x + e, y) - d) / e, gy = (sdfScene(S, x, y + e) - d) / e;
      const l = Math.sqrt(gx * gx + gy * gy) || 1; tGx = gx / l; tGy = gy / l;
    }
    tComp = comp;
  }

  setTargets(t) {
    const S = this.S;
    S.mode = t.mode; S.R = t.R; S.rb = t.rb;
    S.ringActive = !!t.ringActive;
    S.charge = t.charge || 0;
    S.conqSeg = t.conqSeg !== undefined ? t.conqSeg : -1;
    S.conqP = t.conqP || 0;
    S.conqRawP = t.conqRawP || 0;
    S.isDetail = !!t.isDetail;
    S.curInsideRect = !!t.curInsideRect;
    S.curWasInsideRect = !!t.curWasInsideRect;
    S.pusher = t.pusher || null;
    const ac = Math.min(t.arcs.length, S.aMid.length);
    S.arcCount = ac;
    for (let k = 0; k < ac; k++) {
      const m = t.arcs[k].mid, h = t.arcs[k].half;
      S.aMid[k] = m; S.aHalf[k] = h;
      S.aCosM[k] = Math.cos(m); S.aSinM[k] = Math.sin(m);
      S.aCosH[k] = Math.cos(h); S.aSinH[k] = Math.sin(h);
    }
    S.colors = t.colors;
    if (t.box) {
      S.boxOn = true; S.bx = t.box.x; S.by = t.box.y; S.bhw = t.box.hw; S.bhh = t.box.hh;
      S.bcr = t.box.cr; S.brb = t.box.rb; S.boff = t.box.off; S.boxD = t.box.d; S.vidR = t.box.vidR || 0; S.local = t.box.local;
    } else { S.boxOn = false; S.vidR = 0; }
    S.jtx = t.junction.x; S.jty = t.junction.y; S.jtr = t.junction.r;
    S.LT = t.lineL; S.lineY = t.lineY || 0; S.lrb = t.lrb || 13;
    S.candleWScale = t.candleWScale !== undefined ? t.candleWScale : 1;
    S.s3Progress = t.s3Progress !== undefined ? t.s3Progress : 1;
    if (t.lineL > 2) S.ropeH = t.lineL;
    this.cursorEnabled = t.enabled;
  }

  _rope(dt, cur) {
    const S = this.S, n = ROPE_N, o = this.ropeO, v = this.ropeV, e = this.ropeE;
    const maxX = 72; // límite horizontal seguro: nunca invade los textos laterales («Sobre mí» / «Contacto»)
    const dy = (2 * S.ropeH) / (n - 1), c2 = (380 / dy) ** 2, steps = 4, h = dt / steps;
    const t = S.time;
    const s3 = S.s3Progress !== undefined ? S.s3Progress : 1;
    const vivid = 1.0 + 0.55 * (1 - s3); // titileo más vivo arriba (s3 ≈ 0) → más sereno abajo (s3 = 1)
    const eDecay = Math.exp(-3.4 * dt);
    for (let k = 0; k < n; k++) e[k] *= eDecay;

    if (cur.valid && S.LT > 30) {
      const cSp = Math.hypot(cur.vx, cur.vy);
      const solidR = C.candleSolidRadius, draftR = C.cursorRadius; // ~30 px núcleo sólido, ~85 px brisa
      for (let k = 1; k < n - 1; k++) {
        const u = k / (n - 1);
        const yNode = S.lineY - S.ropeH + k * dy;
        const ddy = Math.abs(yNode - cur.y);
        if (ddy > draftR + 24) continue;
        const distX = Math.abs(cur.x - o[k]);
        // protección estricta de la zona del pabilo (u < 0.14): solo perturbable por contacto sólido directo
        if (u < 0.14 && Math.hypot(cur.x - o[k], cur.y - yNode) >= solidR) continue;
        const w = (1 - ddy / (draftR + 24)) ** 2;
        if (distX < solidR + 18) {
          const wp = w * Math.max(0, 1 - distX / (solidR + 18));
          const pushAway = Math.abs(cur.x - o[k]) < solidR * 1.1 ? (o[k] >= cur.x ? 1 : -1) * 14 * wp : 0;
          v[k] += (cur.vx * 0.08 * wp + pushAway);
          e[k] = Math.min(1, e[k] + wp * Math.min(1, 0.42 + cSp / 500));
        } else if (distX < draftR + 24 && cSp > 55) {
          // corriente de aire exterior (entre solidRadius y draftRadius = 85 px)
          const proxAir = Math.max(0, 1 - (distX - solidR) / Math.max(1, draftR + 24 - solidR));
          const topBias = 0.28 + 0.72 * Math.pow(u, 1.15);
          const air = w * proxAir * proxAir * topBias;
          v[k] += cur.vx * 0.11 * air;
          e[k] = Math.min(1, e[k] + air * Math.min(1, cSp / 750) * 0.65);
        }
      }
    }
    // amortiguamiento alto (casi crítico) + restauración veloz + oscilación viva de vela en la parte superior
    const damp = Math.exp(-12.5 * h);
    for (let s = 0; s < steps; s++) {
      for (let k = 1; k < n - 1; k++) {
        const u = k / (n - 1);
        const swayEnv = Math.pow(u, 1.32); // base firme (u ≈ 0), lengua superior baila con soltura
        const tf = t * (1 + 0.35 * (1 - s3));
        const idle = (Math.sin(u * 6.5 - tf * 3.8) * 5.2 + Math.sin(u * 11.4 - tf * 6.1) * 2.4) * swayEnv * (0.85 + 0.25 * vivid);
        const lap = c2 * (o[k - 1] + o[k + 1] - 2 * o[k]);
        const advectUp = (o[k - 1] - o[k]) * 34; // convección ascendente ágil hacia la punta
        v[k] += (lap + advectUp - 48 * (o[k] - idle)) * h;
      }
      for (let k = 1; k < n - 1; k++) {
        v[k] *= damp;
        o[k] += v[k] * h;
        if (o[k] > maxX) { o[k] = maxX; v[k] *= 0.2; }
        else if (o[k] < -maxX) { o[k] = -maxX; v[k] *= 0.2; }
      }
      o[0] = 0; v[0] = 0;
      o[n - 1] = o[n - 2] * 0.96; v[n - 1] = v[n - 2] * 0.9;
    }
    // promedia desplazamiento y agitación del tercio inferior-medio para acoplar el resplandor ambiental de Sección 3
    let sx = 0, sa = 0, cnt = 0;
    for (let k = 8; k <= 48 && k < n; k++) { sx += o[k]; if (e[k] > sa) sa = e[k]; cnt++; }
    const avgX = cnt > 0 ? sx / cnt : 0;
    this.candleGlowX += (avgX - this.candleGlowX) * (1 - Math.exp(-7 * dt));
    this.candleAgitSm += (sa - this.candleAgitSm) * (1 - Math.exp(-6 * dt));
  }

  _area() {
    const S = this.S;
    let a = 0;
    if (S.mode === 0) return this.textArea;
    for (let k = 0; k < S.arcCount; k++) a += 2 * S.aHalf[k] * S.R * 2 * S.rb;
    if (S.boxOn) {
      const per = 2 * (2 * S.bhw + 2 * S.bhh) - 8 * S.bcr + TWO_PI * S.bcr + TWO_PI * Math.max(0, S.boff);
      a += per * 2 * S.brb;
    }
    if (S.jr > 1.5) a += Math.PI * S.jr * S.jr;
    if (S.L > 2) a += 2 * S.L * 2 * S.lrb;
    return Math.max(a, 3000);
  }

  _rebalanceGaps(dt) {
    const S = this.S;
    if (!S.ringActive || S.mode === 0 || S.isDetail || S.boxD > 0.08) { this.gapAge.fill(0); this.spawnAcc.fill(0); return; }

    const bActive = this.bActive, bIdeal = this.bIdeal, bCount = this.bCount, bHead = this.bHead, bNext = this.bNext;
    bActive.fill(0); bIdeal.fill(0); bCount.fill(0); bHead.fill(-1);

    const R = S.R, rb = S.rb, ac = S.arcCount;
    const aritoOn = S.boxOn && S.boxD < 0.05 && S.vidR > 18;
    const bx = S.bx, by = S.by, rp = S.vidR, brb = S.brb;

    let totalArea = 0;
    const ringBucketArea = (TWO_PI / RING_BUCKETS) * R * (2 * rb);
    for (let b = 0; b < RING_BUCKETS; b++) {
      const ang = (b + 0.5) / RING_BUCKETS * TWO_PI;
      let on = false;
      for (let k = 0; k < ac; k++) {
        if (Math.abs(wrapAngle(ang - S.aMid[k])) <= S.aHalf[k]) { on = true; break; }
      }
      if (on) { bActive[b] = 1; bIdeal[b] = ringBucketArea; totalArea += ringBucketArea; }
    }
    if (aritoOn) {
      const aritoBucketArea = (TWO_PI / ARITO_BUCKETS) * rp * (2 * brb);
      for (let ab = 0; ab < ARITO_BUCKETS; ab++) {
        const b = RING_BUCKETS + ab;
        bActive[b] = 1; bIdeal[b] = aritoBucketArea; totalArea += aritoBucketArea;
      }
    }
    if (totalArea < 100) return;

    const n = this.n;
    for (let b = 0; b < TOTAL_BUCKETS; b++) bIdeal[b] = bActive[b] ? (bIdeal[b] / totalArea) * n : 0;

    const px = this.px, py = this.py, phase = this.phase, clF = this.clusterFlight;
    for (let i = 0; i < n; i++) {
      const ph = phase[i];
      const isClWait = ph === 2 && clF[i];
      if (ph !== 0 && ph !== 3 && !isClWait) continue;
      const x = ((ph === 3 || isClWait) && this.hasTarget[i]) ? this.tx[i] : px[i];
      const y = ((ph === 3 || isClWait) && this.hasTarget[i]) ? this.ty[i] : py[i];
      const dRing = Math.abs(Math.hypot(x, y) - R) - rb;
      let dArito = 1e9;
      if (aritoOn) dArito = Math.abs(Math.hypot(x - bx, y - by) - rp) - brb;
      let b = -1;
      if (aritoOn && dArito < dRing && dArito < 34) {
        let a = Math.atan2(y - by, x - bx); if (a < 0) a += TWO_PI;
        b = RING_BUCKETS + Math.min(ARITO_BUCKETS - 1, (a / TWO_PI * ARITO_BUCKETS) | 0);
      } else if (dRing < 34) {
        let a = Math.atan2(y, x); if (a < 0) a += TWO_PI;
        b = Math.min(RING_BUCKETS - 1, (a / TWO_PI * RING_BUCKETS) | 0);
      }
      if (b >= 0 && bActive[b]) {
        bCount[b]++;
        if (ph === 0) { bNext[i] = bHead[b]; bHead[b] = i; }
      }
    }

    const hW = this.W * 0.5, hH = this.H * 0.5;
    const hMin = C.gapHaloMin, hSpan = C.gapHaloMax - C.gapHaloMin;
    const aritoAng = aritoOn ? Math.atan2(by, bx) : 0;
    const staggerS = C.gapClusterStaggerMs / 1000;

    for (let b = 0; b < TOTAL_BUCKETS; b++) {
      if (!bActive[b] || bIdeal[b] < 2) { this.gapAge[b] = 0; this.spawnAcc[b] = 0; continue; }
      const ratio = bCount[b] / bIdeal[b];
      if (ratio < 0.80 || (this.gapAge[b] > 0 && ratio < 0.94)) {
        const isAritoBucket = b >= RING_BUCKETS;
        // prioridad ágil en el contorno del arito y su estela inmediata en el aro principal
        let nearWake = false;
        if (aritoOn && !isAritoBucket) {
          const bAng = (b + 0.5) / RING_BUCKETS * TWO_PI;
          nearWake = Math.abs(wrapAngle(bAng - aritoAng)) < 0.85;
        }
        const agile = aritoOn && (isAritoBucket || nearWake);
        // latencia inicial reducida a la mitad con «arito» activo (0.07 s vs 0.14 s)
        const latency = agile ? 0.07 : 0.14;
        const prevAge = this.gapAge[b];
        const age = (this.gapAge[b] += dt * (agile ? 1.25 : 1.0));
        if (age < latency) continue;

        const effAge = age - latency;
        const mult = agile ? (isAritoBucket ? C.gapPreviewRateMult * 1.15 : C.gapPreviewRateMult) : 1.0;
        const rate = (C.gapRegenBaseRate + C.gapRegenAccel2 * effAge * effAge + C.gapRegenAccel3 * effAge * effAge * effAge) * mult;
        // pre-carga discreta al vencer la latencia para lanzar enseguida el primer micro-cúmulo
        if (prevAge < latency) this.spawnAcc[b] += agile ? 6.5 : 3.5;
        this.spawnAcc[b] += rate * dt;

        const deficit = Math.max(0, Math.ceil(bIdeal[b] * 0.96 - bCount[b]));
        const minBatch = Math.min(deficit, C.gapClusterMin);
        if (this.spawnAcc[b] < minBatch || deficit <= 0) continue;

        // forma 1–2 micro-cúmulos compactos (8–16 partículas cada uno, 2–4 en huecos amplios a lo largo de varios frames)
        const batchTarget = Math.min(deficit, Math.min(C.gapClusterMax, Math.max(minBatch, this.spawnAcc[b] | 0)));
        this.spawnAcc[b] = Math.max(0, this.spawnAcc[b] - batchTarget);

        const numClusters = batchTarget >= 14 ? 2 : 1;
        let remaining = batchTarget;
        for (let cl = 0; cl < numClusters && remaining > 0; cl++) {
          const cSize = cl === numClusters - 1 ? remaining : Math.ceil(remaining / (numClusters - cl));
          remaining -= cSize;

          // foco compacto del micro-cúmulo en el halo exterior (55–115 px hacia afuera del tramo vacío)
          let fx, fy, fAng, fNx, fNy;
          if (!isAritoBucket) {
            fAng = (b + 0.18 + Math.random() * 0.64) / RING_BUCKETS * TWO_PI;
            fNx = Math.cos(fAng); fNy = Math.sin(fAng);
            const hDist = hMin + Math.random() * hSpan;
            fx = fNx * (R + hDist); fy = fNy * (R + hDist);
          } else {
            const ab = b - RING_BUCKETS;
            fAng = (ab + 0.18 + Math.random() * 0.64) / ARITO_BUCKETS * TWO_PI;
            fNx = Math.cos(fAng); fNy = Math.sin(fAng);
            const hDist = hMin + Math.random() * hSpan;
            fx = bx + fNx * (rp + hDist); fy = by + fNy * (rp + hDist);
          }
          const cRad = C.gapClusterRadiusMin + Math.random() * (C.gapClusterRadiusMax - C.gapClusterRadiusMin);
          const curveDir = (Math.random() < 0.5 ? 1 : -1) * (agile ? 1.25 : 1.0);

          for (let m = 0; m < cSize && bCount[b] < bIdeal[b] * 0.96; m++) {
            let src = -1, bestExcess = 1.04;
            for (let s = 0; s < TOTAL_BUCKETS; s++) {
              if (!bActive[s] || bHead[s] < 0 || bIdeal[s] < 1) continue;
              const ex = bCount[s] / bIdeal[s];
              if (ex > bestExcess) { bestExcess = ex; src = s; }
            }
            if (src < 0) break;

            const i = bHead[src];
            bHead[src] = bNext[i];
            bCount[src]--; bCount[b]++;

            let tx, ty;
            if (!isAritoBucket) {
              const ang = (b + Math.random()) / RING_BUCKETS * TWO_PI;
              const rr = R + (Math.random() - 0.5) * 1.45 * rb;
              tx = Math.cos(ang) * rr; ty = Math.sin(ang) * rr;
              arcColor(S, tx, ty); this.cr[i] = oR; this.cg[i] = oG; this.cb[i] = oB;
            } else {
              const ab = b - RING_BUCKETS;
              const ang = (ab + Math.random()) / ARITO_BUCKETS * TWO_PI;
              const rr = rp + brb * (0.35 + Math.random() * 0.85);
              tx = bx + Math.cos(ang) * rr; ty = by + Math.sin(ang) * rr;
              arcColor(S, bx, by); this.cr[i] = oR; this.cg[i] = oG; this.cb[i] = oB;
            }

            // empaquetado dentro del radio compacto del micro-cúmulo (~10–18 px)
            const oa = Math.random() * TWO_PI, or = Math.sqrt(Math.random()) * cRad;
            px[i] = Math.max(-hW + 4, Math.min(hW - 4, fx + Math.cos(oa) * or));
            py[i] = Math.max(-hH + 4, Math.min(hH - 4, fy + Math.sin(oa) * or));

            this.vx[i] = 0; this.vy[i] = 0;
            this.tx[i] = tx; this.ty[i] = ty; this.hasTarget[i] = 1;
            this.clusterFlight[i] = 1; this.clusterCurve[i] = curveDir;
            // ligero escalonamiento temporal (0–65 ms) para estirar el micro-cúmulo como filamento coalescente
            const delay = (m / Math.max(1, cSize)) * staggerS * (0.7 + 0.3 * Math.random());
            if (delay > 0.004) {
              this.phase[i] = 2; this.timer[i] = delay;
            } else {
              // empuje inicial con leve curvatura hacia el tramo vacío (1.5× más decidido con arito activo)
              const dx = tx - px[i], dy = ty - py[i], dl = Math.hypot(dx, dy) || 1;
              const nx = dx / dl, ny = dy / dl, kick = agile ? 420 : 280;
              this.vx[i] = nx * kick - ny * curveDir * 170;
              this.vy[i] = ny * kick + nx * curveDir * 170;
              this.phase[i] = 3;
            }
            this.arrived[i] = 0; this.settle[i] = C.settleTime;
            this.heat[i] = 0.78; this.emerge[i] = 0.18;
          }
        }
      } else if (ratio >= 0.94) {
        this.gapAge[b] = 0; this.spawnAcc[b] = 0;
      }
    }
  }

  /** Actualiza la física gravitacional: arrastre de marco (cero desfase), espiral cercana (sin segundo anillo) y dispersión exterior. */
  _updateBlackHole(dt, cur) {
    const bh = this.bh, n = this.n, hW = this.W * 0.5, hH = this.H * 0.5;
    const px = this.px, py = this.py, vxA = this.vx, vyA = this.vy;
    const pulled = this.bhPulled, rnd = this.rnd;

    if (bh.active) {
      bh.time += dt;
      const prevX = bh.x, prevY = bh.y;
      if (cur.valid) {
        const k = 1 - Math.exp(-18 * dt);
        bh.x += (cur.x - bh.x) * k; bh.y += (cur.y - bh.y) * k;
      }
      const dBhX = bh.x - prevX, dBhY = bh.y - prevY;
      const moved = (dBhX * dBhX + dBhY * dBhY) > 1e-6;

      // cuenta partículas atrapadas en la región de acreción → masa progresiva
      const capR = Math.max(135, bh.ehR * 3.4), capR2 = capR * capR;
      let captured = 0;
      for (let i = 0; i < n; i++) {
        const dx = bh.x - px[i], dy = bh.y - py[i];
        if (dx * dx + dy * dy < capR2) captured++;
      }
      bh.ratio = captured / n;
      bh.ratioSm += (bh.ratio - bh.ratioSm) * (1 - Math.exp(-7 * dt));

      const mass = 1 + Math.pow(bh.ratioSm, 1.35) * 14;
      bh.ehR = C.bhEhMin + Math.pow(bh.ratioSm, 0.85) * (C.bhEhMax - C.bhEhMin);
      bh.ehVis += (bh.ehR - bh.ehVis) * (1 - Math.exp(-12 * dt));
      bh.rim = 0.52 + 0.48 * Math.min(1, bh.ratioSm * 1.4);

      const diag = Math.hypot(this.W, this.H);
      const rInf = C.bhInitRadius + Math.pow(bh.ratioSm, 0.65) * diag * 0.95 + Math.min(280, bh.time * 65);
      const soft2 = C.bhSoftening * C.bhSoftening;
      const gConst = C.bhGravityBase * mass;
      // R_physicsInner <= R_drawBlack - cellSize * 0.45 → la primera corona ASCII solapa limpiamente bajo #000000 (cero foso)
      const ehMin = Math.max(4, bh.ehVis - C.cellSize * 0.45);
      const rInnerWell = bh.ehVis * 2.6;
      const rAccOuter = bh.ehVis * 3.8 + 46;
      const diskSpread = 52 + bh.ratioSm * 42;
      const vTangBase = 410 + 490 * (0.25 + 0.75 * bh.ratioSm);
      const dragDen = Math.max(1, rAccOuter - bh.ehVis * 1.15);
      const sxHalfW = Math.max(220, this.textHalfW * 1.15), sxHalfH = Math.max(90, this.H * 0.22);
      const tNow = this.S.time, bhTemp = this.bhTemp;
      // parámetros del degradado térmico orgánico e irregular (sin borde circular geométrico)
      const outerThermalR = Math.max(rInf * 0.96, rAccOuter * 2.4 + 150);
      const innerCoreR = ehMin + 6;
      const thermalSpan = Math.max(40, outerThermalR - innerCoreR);

      for (let i = 0; i < n; i++) {
        let x = px[i], y = py[i], vx = vxA[i], vy = vyA[i];

        // arrastre de marco (Frame-Dragging): disco interno y horizonte viajan unidos sin huecos en media luna
        if (pulled[i] && moved) {
          const distPrev = Math.hypot(x - prevX, y - prevY);
          let tD = (rAccOuter - distPrev) / dragDen;
          tD = tD < 0 ? 0 : tD > 1 ? 1 : tD;
          const drag = tD * tD * (3 - 2 * tD) * 0.94;
          x += dBhX * drag; y += dBhY * drag;
        }

        const dx = bh.x - x, dy = bh.y - y;
        const d2 = dx * dx + dy * dy, d = Math.sqrt(d2) + 1e-4;
        const att = d < rInf ? Math.pow(1 - d / rInf, 1.45) : 0;
        let gAcc = (gConst / (d2 + soft2)) * att;

        // pozo interno exponencial / inverso cúbico (R_horizon a R_horizon * 2.6)
        if (d < rInnerWell) {
          const uIn = Math.max(0, 1 - (d - ehMin) / Math.max(1, rInnerWell - ehMin));
          gAcc += (3800 + 2600 * bh.ratioSm) * (uIn * uIn * uIn + 0.45 * Math.exp(2.4 * uIn - 2.4));
        }

        // perturbación radial orgánica para el campo térmico (sin límite circular geométrico sobre ALYSAURIO)
        const angBh = Math.atan2(y - bh.y, x - bh.x);
        const warpNorm = Math.sin(angBh * 3.0 + tNow * 1.4) * 0.55
          + Math.cos(angBh * 5.0 - tNow * 2.1) * 0.30
          + Math.sin(angBh * 8.0 + rnd[i] * TWO_PI) * 0.15;
        const effDist = d + warpNorm * (outerThermalR * 0.24);
        let hd = (outerThermalR - effDist) / thermalSpan;
        hd = hd < 0 ? 0 : hd > 1 ? 1 : hd;
        const heatDist = hd * hd * (3 - 2 * hd);

        if (!pulled[i]) {
          if (gAcc > C.bhDetachThreshold || d < ehMin + 34) {
            pulled[i] = 1; this.phase[i] = 1; this.hasTarget[i] = 0;
          } else {
            vx *= Math.exp(-12 * dt); vy *= Math.exp(-12 * dt);
            vxA[i] = vx; vyA[i] = vy;
            // letras aún intactas: interferencia prismática + rubor térmico ámbar/carmín suave e irregular por distancia
            this._textEval(x, y);
            evalHeroChaos(x, y, tNow);
            let cw = (-tSd - 2.0) / 10.5; cw = cw < 0 ? 0 : cw > 1 ? 1 : cw; cw = cw * cw * (3 - 2 * cw);
            const chroma = (0.14 + 0.56 * hcAmt) * (1 - cw) + (0.06 + 0.14 * hcAmt) * cw;
            let cr = 0.949 + (hcR - 0.949) * chroma;
            let cg = 0.957 + (hcG - 0.957) * chroma;
            let cb = 0.973 + (hcB - 0.973) * chroma;
            if (heatDist > 0.004) {
              const blushTh = heatDist * 0.44;
              evalFire(blushTh);
              const blushMix = Math.pow(heatDist, 1.32) * 0.72;
              cr += (fiR - cr) * blushMix; cg += (fiG - cg) * blushMix; cb += (fiB - cb) * blushMix;
              bhTemp[i] = blushTh * blushMix;
            } else {
              bhTemp[i] = 0;
            }
            this.cr[i] = cr; this.cg[i] = cg; this.cb[i] = cb;
            this.en[i] = Math.max(0, this.en[i] - dt * 3);
            continue;
          }
        }

        const nx = dx / d, ny = dy / d;            // radial hacia adentro
        const tx = -ny, ty = nx;                  // tangente orbital
        // distribución radial asimétrica: núcleo denso tocando directamente el horizonte (#000000) sin foso vacío
        const rSlot = ehMin + Math.pow(rnd[i], 2.25) * diskSpread;
        // velocidad tangencial diferencial: ω ∝ r^-1.15 → v = ω·r ∝ r^-0.15
        const vTangTarget = vTangBase * Math.pow(Math.max(bh.ehVis, 8) / Math.max(d, bh.ehVis, 8), 0.15) * (0.86 + 0.28 * rnd[i]);
        const vt = vx * tx + vy * ty;
        const vr = vx * nx + vy * ny;             // positivo = cayendo hacia adentro
        // aceleración centrípeta exacta (vt²/r) para que el equilibrio orbital coincida con rSlot y no cree brecha centrífuga
        const centrip = Math.min(20000, (vt * vt) / Math.max(d, ehMin));

        let ax = 0, ay = 0;
        if (d > rSlot + 16) {
          // espiral entrante continua (sin órbita lejana estable → cero segundo anillo)
          const vInTarget = Math.min(1850, 250 + 520 * bh.ratioSm + Math.sqrt(Math.min(gAcc, 14000)) * 9.5);
          const pullR = (vInTarget - vr) * 5.2 + Math.min(gAcc, 6500) * 0.45 + (d < rAccOuter ? centrip * 0.85 : 0);
          const pullT = (vTangTarget * Math.min(1, (rAccOuter * 1.4) / Math.max(d, ehMin)) - vt) * 3.8;
          ax = nx * pullR + tx * pullT;
          ay = ny * pullR + ty * pullT;
        } else {
          // dentro del disco de acreción: rotación rápida pegada al borde del horizonte sin desfase centrífugo
          const jitter = Math.sin(bh.time * 2.6 + rnd[i] * 18.0) * (2.5 + 9 * rnd[i] * rnd[i]);
          const err = d - (rSlot + jitter);
          const pullR = centrip + err * 42 - vr * 7.5 + (d < rInnerWell ? Math.min(gAcc, 4500) * 0.12 : 0);
          const pullT = (vTangTarget - vt) * 7.5;
          ax = nx * pullR + tx * pullT;
          ay = ny * pullR + ty * pullT;
        }

        vx = (vx + ax * dt) * Math.exp(-0.75 * dt);
        vy = (vy + ay * dt) * Math.exp(-0.75 * dt);
        const sp2 = vx * vx + vy * vy;
        if (sp2 > 7.5e6) { const s = 2740 / Math.sqrt(sp2); vx *= s; vy *= s; }
        x += vx * dt; y += vy * dt;

        // núcleo negro hueco estricto
        const ox = x - bh.x, oy = y - bh.y, od = Math.hypot(ox, oy);
        if (od < ehMin) {
          const onx = od > 1e-4 ? ox / od : Math.cos(rnd[i] * TWO_PI);
          const ony = od > 1e-4 ? oy / od : Math.sin(rnd[i] * TWO_PI);
          x = bh.x + onx * ehMin; y = bh.y + ony * ehMin;
          const vn = vx * onx + vy * ony;
          if (vn < 0) { vx -= onx * vn; vy -= ony * vn; }
        }
        x = Math.max(-hW + 1, Math.min(hW - 1, x)); y = Math.max(-hH + 1, Math.min(hH - 1, y));
        px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy;
        // paleta ígnea de cuerpo negro con distancia perturbada orgánica (smoothstep amplio + velocidad + ondas Silexars)
        const spdNow = Math.sqrt(sp2);
        const effInnerD = d + warpNorm * (diskSpread * 0.34);
        let pIn = (ehMin + diskSpread * 1.55 - effInnerD) / Math.max(1, diskSpread * 1.55);
        pIn = pIn < 0 ? 0 : pIn > 1 ? 1 : pIn;
        const proxRad = Math.pow(pIn * pIn * (3 - 2 * pIn), 1.15);
        const spdF = Math.min(1, spdNow / 2150);
        evalSilexars((x - bh.x) / 180, (y - bh.y) / 180, tNow * 1.45);
        const flickW = (sxCrest - 0.5) * 0.18;
        let th = Math.max(heatDist * 0.48, proxRad * 0.78) + spdF * 0.28 + flickW;
        th = th < 0 ? 0 : th > 1 ? 1 : th;
        bhTemp[i] = th;
        evalFire(th);
        let fr = fiR, fg = fiG, fb = fiB;
        if (th < 0.35) {
          // chispas sutiles del color prismático original en las partículas recién desprendidas
          const spk = (1 - th / 0.35) * 0.24 * (0.55 + 0.45 * sxCrest);
          fr += (sxR - fr) * spk; fg += (sxG - fg) * spk; fb += (sxB - fb) * spk;
        } else if (th < 0.74 && sxCrest > 0.60 && spdF > 0.40) {
          // breves destellos de dispersión cálida en las crestas rápidas del disco intermedio
          const glt = (sxCrest - 0.60) * 0.34 * spdF;
          const sr = Math.min(1, sxR * 1.12), sg = sxG * 0.90, sb = sxB * 0.68;
          fr += (sr - fr) * glt; fg += (sg - fg) * glt; fb += (sb - fb) * glt;
        }
        this.cr[i] = fr; this.cg[i] = fg; this.cb[i] = fb;
        const eRad = Math.pow(Math.max(0, 1 - (d - ehMin) / (diskSpread * 1.15)), 1.55);
        this.en[i] = Math.min(1, Math.max(eRad, spdNow / 3400 * 0.45));
      }

      // física gravitacional O(N) pura (mismo giro horario, pozo interno y arrastre de marco) + fusión cromática cálida
      if (bh.bgCaptured) bh.bgTime += dt;
      const bgBaseLift = bh.bgCaptured ? Math.min(1, bh.bgTime / 0.35) : 1;
      const exDamp = Math.exp(-0.8 * dt);
      const proxOuter = rAccOuter * 1.45, proxInner = ehMin * 1.15;
      const proxDen = Math.max(1, proxOuter - proxInner);
      const innerSpan = Math.max(1, rInnerWell - ehMin);
      const exX = this.exX, exY = this.exY, exVx = this.exVx, exVy = this.exVy;
      const exR0 = this.exR0, exG0 = this.exG0, exB0 = this.exB0;
      const exR = this.exR, exG = this.exG, exB = this.exB;
      const exRnd = this.exRnd, exIsBg = this.exIsBg, exE = this.exE;
      const bhX = bh.x, bhY = bh.y, ratioSm = bh.ratioSm;
      let bgNear = 0, bgTotal = 0;

      for (let k = 0; k < this.extraCount; k++) {
        let x = exX[k], y = exY[k], vx = exVx[k], vy = exVy[k];
        if (moved) {
          const distPrev = Math.hypot(x - prevX, y - prevY);
          let tD = (rAccOuter - distPrev) / dragDen;
          tD = tD < 0 ? 0 : tD > 1 ? 1 : tD;
          const drag = tD * tD * (3 - 2 * tD) * 0.94;
          x += dBhX * drag; y += dBhY * drag;
        }
        const dx = bhX - x, dy = bhY - y, d2 = dx * dx + dy * dy, d = Math.sqrt(d2) + 1e-4;
        const nx = dx / d, ny = dy / d, tx = -ny, ty = nx;
        const rn = exRnd[k];
        const rSlot = ehMin + 0.5 + rn * rn * diskSpread;
        const invR = Math.max(bh.ehVis, 8) / (d > bh.ehVis ? d : Math.max(bh.ehVis, 8));
        const vTangTarget = vTangBase * (0.78 + 0.22 * Math.sqrt(invR)) * (0.86 + 0.28 * rn);
        const vt = vx * tx + vy * ty, vr = vx * nx + vy * ny;
        const centrip = Math.min(20000, (vt * vt) / (d > ehMin ? d : ehMin));

        let gLocal = gConst / (d2 + soft2);
        if (d < rInnerWell) {
          const uIn = 1 - (d - ehMin) / innerSpan;
          if (uIn > 0) gLocal += (3800 + 2600 * ratioSm) * (uIn * uIn * uIn + 0.35 * uIn);
        }

        let ax, ay;
        if (d > rSlot + 16) {
          const vIn = 340 + 580 * ratioSm + Math.sqrt(gLocal < 14000 ? gLocal : 14000) * 8.5;
          const pullR = ((vIn < 1950 ? vIn : 1950) - vr) * 5.2 + (gLocal < 6000 ? gLocal : 6000) * 0.38 + (d < rAccOuter ? centrip * 0.85 : 0);
          const tAtt = (rAccOuter * 1.35) / (d > ehMin ? d : ehMin);
          const pullT = (vTangTarget * (tAtt < 1 ? tAtt : 1) - vt) * 3.8;
          ax = nx * pullR + tx * pullT; ay = ny * pullR + ty * pullT;
        } else {
          const pullR = centrip + (d - rSlot) * 40 - vr * 7.2;
          const pullT = (vTangTarget - vt) * 7.4;
          ax = nx * pullR + tx * pullT; ay = ny * pullR + ty * pullT;
        }
        vx = (vx + ax * dt) * exDamp; vy = (vy + ay * dt) * exDamp;
        const sp2 = vx * vx + vy * vy;
        if (sp2 > 7.5e6) { const s = 2740 / Math.sqrt(sp2); vx *= s; vy *= s; }
        x += vx * dt; y += vy * dt;

        const ox = x - bhX, oy = y - bhY, od = Math.hypot(ox, oy);
        if (od < ehMin) {
          const onx = od > 1e-4 ? ox / od : Math.cos(rn * TWO_PI);
          const ony = od > 1e-4 ? oy / od : Math.sin(rn * TWO_PI);
          x = bhX + onx * ehMin; y = bhY + ony * ehMin;
          const vn = vx * onx + vy * ony; if (vn < 0) { vx -= onx * vn; vy -= ony * vn; }
        }
        exX[k] = x; exY[k] = y; exVx[k] = vx; exVy[k] = vy;

        // proximidad radial al horizonte + velocidad orbital → paleta ígnea de cuerpo negro modulada por onda Silexars
        let pt = (proxOuter - d) / proxDen;
        pt = pt < 0 ? 0 : pt > 1 ? 1 : pt;
        const prox = pt * pt * (3 - 2 * pt);
        const spd = Math.sqrt(sp2);
        const waveMod = 0.5 + 0.5 * Math.sin((x - bhX) * 0.018 - (y - bhY) * 0.015 + tNow * 1.9 + rn * 2.4);

        if (exIsBg[k]) {
          bgTotal++;
          if (d < rAccOuter * 1.15) bgNear++;
          // realce suave de brillo y saturación desde la opacidad tenue del fondo hasta nitidez de ALYSAURIO (~350 ms)
          const lift = Math.min(1, bgBaseLift + Math.min(0.55, spd / 1100));
          const r0 = exR0[k], g0 = exG0[k], b0 = exB0[k];
          const avg = (r0 + g0 + b0) * 0.3333;
          const sat = 1 + 0.38 * lift;
          const bri = 0.44 + 0.68 * lift;
          let cr = Math.min(1, Math.max(0, (avg + (r0 - avg) * sat) * bri));
          let cg = Math.min(1, Math.max(0, (avg + (g0 - avg) * sat) * bri));
          let cb = Math.min(1, Math.max(0, (avg + (b0 - avg) * sat) * bri));

          // conserva colores reales del vídeo afuera y se funde suavemente hacia la paleta de fuego al caer al disco
          const mixP = Math.min(1, prox + Math.min(0.22, spd / 2500) * prox);
          if (mixP > 0.02) {
            let mt = (mixP - 0.02) / 0.84; mt = mt < 0 ? 0 : mt > 1 ? 1 : mt;
            const fm = mt * mt * (3 - 2 * mt);
            let bgTh = prox * 0.84 + Math.min(1, spd / 2400) * 0.22 + (waveMod - 0.5) * 0.14;
            bgTh = bgTh < 0 ? 0 : bgTh > 1 ? 1 : bgTh;
            evalFire(bgTh);
            cr += (fiR - cr) * fm; cg += (fiG - cg) * fm; cb += (fiB - cb) * fm;
          }
          exR[k] = cr; exG[k] = cg; exB[k] = cb;
        } else {
          // textos HTML capturados: ignición térmica progresiva (brasa → naranja/ámbar → blanco-fuego en el horizonte)
          let tTh = prox * 0.78 + Math.min(1, spd / 2200) * 0.28 + (waveMod - 0.5) * 0.14;
          tTh = tTh < 0 ? 0 : tTh > 1 ? 1 : tTh;
          let fm = (tTh - 0.04) / 0.32; fm = fm < 0 ? 0 : fm > 1 ? 1 : fm; fm = fm * fm * (3 - 2 * fm);
          evalFire(tTh);
          exR[k] = exR0[k] + (fiR - exR0[k]) * fm;
          exG[k] = exG0[k] + (fiG - exG0[k]) * fm;
          exB[k] = exB0[k] + (fiB - exB0[k]) * fm;
        }
        const eU = Math.max(0, 1 - (d - ehMin) / (diskSpread * 1.25));
        exE[k] = eU * eU * 0.78;
      }

      const warmTarget = bgTotal > 20 ? Math.min(1, (bgNear / Math.max(1, bgTotal * 0.35))) : 0;
      bh.warm += (warmTarget - bh.warm) * (1 - Math.exp(-4 * dt));
    } else if (bh.releasing) {
      bh.relTime += dt;
      bh.ehVis = Math.max(0, bh.ehVis - dt * 520);
      bh.rim = Math.max(0, bh.rim - dt * 4.8);
      bh.warm = Math.max(0, bh.warm - dt * 2.5);
      // réplicas temporales se dispersan y se disipan hacia sus orígenes mientras el fondo y textos vuelven limpiamente
      const fadeOut = Math.max(0, 1 - Math.max(0, bh.relTime - 0.14) / 0.55);
      const dkExpl = Math.pow(0.94, dt * 60), dkRet = Math.exp(-11 * dt), dkE = Math.exp(-4.5 * dt);
      for (let k = 0; k < this.extraCount; k++) {
        let x = this.exX[k], y = this.exY[k], vx = this.exVx[k], vy = this.exVy[k];
        if (bh.relTime < 0.22) {
          vx *= dkExpl; vy *= dkExpl; x += vx * dt; y += vy * dt;
        } else {
          const ax = (this.exOx[k] - x) * 38, ay = (this.exOy[k] - y) * 38;
          vx = (vx + ax * dt) * dkRet; vy = (vy + ay * dt) * dkRet;
          x += vx * dt; y += vy * dt;
        }
        this.exX[k] = Math.max(-hW + 1, Math.min(hW - 1, x));
        this.exY[k] = Math.max(-hH + 1, Math.min(hH - 1, y));
        this.exVx[k] = vx; this.exVy[k] = vy;
        this.exE[k] *= dkE;
        // enfriamiento progresivo de las réplicas hacia su color original durante la dispersión
        const cCool = 1 - Math.exp(-3.6 * dt);
        this.exR[k] += (this.exR0[k] - this.exR[k]) * cCool;
        this.exG[k] += (this.exG0[k] - this.exG[k]) * cCool;
        this.exB[k] += (this.exB0[k] - this.exB[k]) * cCool;
      }
      this._extraAlpha = fadeOut;
      if (bh.relTime >= 1.05) {
        bh.releasing = false; bh.ehVis = 0; bh.rim = 0; bh.warm = 0; bh.bgCaptured = false;
        this.extraCount = 0; this.heroNoBounce = false;
      }
    }

    // actualiza uniformes de las dos capas del horizonte (brillo aditivo + núcleo #000000 encima)
    const bu = this.bhU;
    const vis = bh.ehVis > 0.5;
    bu.uBhPos.value.set(hW + bh.x, hH + bh.y);
    bu.uBhR.value = bh.ehVis;
    bu.uBhTime.value = bh.active ? bh.time : (bh.time + bh.relTime);
    const massScale = Math.min(1, 0.45 + 0.55 * bh.ratioSm);
    bu.uBhGlow.value = bh.active ? massScale : Math.max(0, massScale * (1 - bh.relTime / 0.16));
    this.bhGlowMesh.visible = vis && bu.uBhGlow.value > 0.002;
    this.bhCoreMesh.visible = vis;
  }

  /** cur: {x,y,px,py,vx,vy,speed,valid} coords centradas (y arriba), px/s */
  update(dt, t, cur) {
    const S = this.S, W = this.W, H = this.H, n = this.n, cs = C.cellSize;
    const hW = W * 0.5, hH = H * 0.5;
    this.frame++;
    S.time = t;

    // si el agujero negro está activo en HERO_TEXT, toma el control físico completo
    if (this.bh.active) {
      this.heroModeSm += (0 - this.heroModeSm) * (1 - Math.exp(-8 * dt));
      this._extraAlpha = 1;
      this._updateBlackHole(dt, cur);
      const area = this._area();
      this.areaSm += (area - this.areaSm) * (1 - Math.exp(-6 * dt));
      this._splat(t, this.areaSm / (cs * cs * n) * C.fill);
      return;
    }
    const heroTargetSm = (S.mode === 0 && (!this.bh.releasing || this.bh.relTime > 0.32)) ? 1 : 0;
    this.heroModeSm += (heroTargetSm - this.heroModeSm) * (1 - Math.exp(-7 * dt));
    // linterna de contraste en HERO_TEXT en reposo (suavizada, sin deformar ni mover ALYSAURIO)
    const litTarget = (S.mode === 0 && !this.bh.active && !this.bh.releasing && cur.valid) ? 1 : 0;
    this.heroLitAmt += (litTarget - this.heroLitAmt) * (1 - Math.exp(-6.5 * dt));
    if (cur.valid) {
      const kl = 1 - Math.exp(-10 * dt);
      this.heroLitX += (cur.x - this.heroLitX) * kl;
      this.heroLitY += (cur.y - this.heroLitY) * kl;
    }
    if (this.bh.releasing) this._updateBlackHole(dt, cur);
    else {
      this.bhU.uBhR.value = 0;
      this.bhU.uBhGlow.value = 0;
      this.bhGlowMesh.visible = false;
      this.bhCoreMesh.visible = false;
      this._extraAlpha = 0;
      if (this.heroNoBounceTimer > 0) {
        this.heroNoBounceTimer -= dt;
        if (this.heroNoBounceTimer <= 0) this.heroNoBounce = false;
      }
    }

    // --- suavizado de unión y cuerda ---
    const kj = 1 - Math.exp(-14 * dt), kl = 1 - Math.exp(-9 * dt);
    if (S.jr < 1.5 && S.jtr > 1.5) { S.jx = S.jtx; S.jy = S.jty; }
    S.jx += (S.jtx - S.jx) * kj; S.jy += (S.jty - S.jy) * kj; S.jr += (S.jtr - S.jr) * kj;
    S.L += (S.LT - S.L) * kl;
    this._rope(dt, cur);

    // --- transición galáctica en doble espiral «S» entre Sección 3 ↔ Sección 2 (cero fragmentos sueltos) ---
    if (this.gal.active) {
      this._updateGalaxy(dt, t);
      const area = this._area();
      this.areaSm += (area - this.areaSm) * (1 - Math.exp(-6 * dt));
      this._splat(t, this.areaSm / (cs * cs * n) * C.fill);
      return;
    }

    // --- balanceo y regeneración progresiva de huecos (aro + arito) ---
    this._rebalanceGaps(dt);

    // --- volumen objetivo → espaciado y masa de splatting (durante compresión se conserva la densidad creciente del pool) ---
    const area = this._area();
    this.areaSm += (area - this.areaSm) * (1 - Math.exp(-6 * dt));
    const h = Math.max(5, Math.min(16, Math.sqrt(this.areaSm / n) * C.spacingScale));
    const massScale = (this.areaSm / (cs * cs * n) * C.fill) * (1 + 0.65 * S.charge);

    // --- hash espacial O(N) ---
    const hgw = this.hgw, hgh = this.hgh, hStart = this.hStart, hItems = this.hItems, hCell = this.hCell;
    const px = this.px, py = this.py, vxA = this.vx, vyA = this.vy;
    hStart.fill(0);
    for (let i = 0; i < n; i++) {
      let cx = ((px[i] + hW) / HC | 0) + 1, cy = ((py[i] + hH) / HC | 0) + 1;
      cx = cx < 1 ? 1 : cx > hgw - 2 ? hgw - 2 : cx; cy = cy < 1 ? 1 : cy > hgh - 2 ? hgh - 2 : cy;
      const c = cy * hgw + cx; hCell[i] = c; hStart[c + 1]++;
    }
    for (let c = 0; c < hgw * hgh; c++) hStart[c + 1] += hStart[c];
    const fillp = this._fillp || (this._fillp = new Int32Array(hgw * hgh + 1));
    if (fillp.length !== hStart.length) this._fillp = new Int32Array(hStart.length);
    const fp = this._fillp; fp.set(hStart);
    for (let i = 0; i < n; i++) hItems[fp[hCell[i]]++] = i;

    // --- cápsula barrida (cursor con radio ~85 px en estado base, o círculo del vídeo del «arito» cuando está visible) ---
    const P = S.pusher;
    const capOn = this.cursorEnabled && !!P;
    const ppx = P ? P.px : 0, ppy = P ? P.py : 0;
    const sx = P ? P.x - P.px : 0, sy = P ? P.y - P.py : 0, sl2 = sx * sx + sy * sy, sl = Math.sqrt(sl2);
    const cspeed = Math.min(sl / Math.max(dt, 1e-3), 6000);
    const capActive = capOn && sl > 0.6 && cspeed > 45;
    const ux = sl > 1e-4 ? sx / sl : 0, uy = sl > 1e-4 ? sy / sl : 0;
    const cr0 = P ? P.radius : C.cursorRadius, cr2 = cr0 * cr0;
    const pushMul = P ? C.pushForce * P.pushScale : C.pushForce;

    // --- interacción unidireccional en DETAIL_RECT (solo desde dentro y salida rápida) ---
    const curSx = cur.x - cur.px, curSy = cur.y - cur.py, curSl2 = curSx * curSx + curSy * curSy, curSl = Math.sqrt(curSl2);
    const curSp = Math.min(curSl / Math.max(dt, 1e-3), 6000);
    const curUx = curSl > 1e-4 ? curSx / curSl : 0, curUy = curSl > 1e-4 ? curSy / curSl : 0;
    const detailInner = S.isDetail && S.boxOn && cur.valid && S.curInsideRect && S.curWasInsideRect;
    const detailExit = S.isDetail && S.boxOn && cur.valid && !S.curInsideRect && S.curWasInsideRect && curSl > 1.5 && curSp > 130;
    const rPush2 = C.rectPushRadius * C.rectPushRadius;
    const exitR = 64, exitR2 = exitR * exitR;

    const phase = this.phase, timer = this.timer, t1 = this.t1, settle = this.settle, arrived = this.arrived;
    const heat = this.heat, rnd = this.rnd, en = this.en, ccr = this.cr, ccg = this.cg, ccb = this.cb;
    const hasT = this.hasTarget, txA = this.tx, tyA = this.ty, emerge = this.emerge, puff = this.puff;
    const clFlight = this.clusterFlight, clCurve = this.clusterCurve;
    const charge = S.ringActive && !S.isDetail ? S.charge : 0;
    const c2 = charge * charge, cFreq = 18 + 38 * charge;
    const dragK = Math.pow(C.dispersionDrag, dt * 60), xsphK = C.xsphCohesion * Math.min(1, dt * 60);
    const dispVmax = C.maxDispersionSpeed, dispVmax2 = dispVmax * dispVmax;
    const puffGrowK = 1 - Math.exp(-6.5 * dt), puffCompK = 1 - Math.exp(-13 * dt), puffDecay = Math.exp(-13 * dt);
    const Kret = C.returnAcceleration, wRet = Math.sqrt(Kret), cRet = 2 * C.returnDamping * wRet;
    const Kset = C.settleStiffness, cSet = 2 * C.settleDamping * Math.sqrt(Kset);
    // parámetros sobreamortiguados para DETAIL_RECT (cero rebote)
    const KdetRet = C.detailReturnK, cDetRet = 2 * 0.45 * Math.sqrt(KdetRet);
    const KdetSet = C.detailSettleK, cDetSet = 2 * C.detailSettleDamping * Math.sqrt(KdetSet);
    const detRest = Math.exp(-C.detailHoldDamping * dt);
    const latK = Math.exp(-C.lateralDamping * dt), rest = Math.exp(-9 * dt);
    const h2 = h * h, NR2 = 18 * 18, vmax2 = C.maxSpeed * C.maxSpeed;
    const mg = C.edgeMargin, EF = C.edgeForce, inset = C.inset, arrR = C.arrivalRadius;
    const local = S.local, isDetail = S.isDetail && S.boxOn;
    const aritoBarrier = !isDetail && S.boxOn && S.vidR > 1;
    const aboutOn = S.mode === 1 && !S.ringActive && !isDetail && S.L > 2;
    const aboutMaxX = 74;
    const flameBaseY = S.lineY - S.L, flameTopY = S.lineY + S.L, flameH = Math.max(10, 2 * S.L);
    const candleWScale = S.candleWScale || 1;
    const solidR = C.candleSolidRadius, solidR2 = solidR * solidR;
    const flowR = solidR * 1.45, flowR2 = flowR * flowR;
    const draftR = C.cursorRadius, draftR2 = draftR * draftR;
    const aboutHoldDamp = Math.exp(-11.5 * dt);
    const ropeO = this.ropeO, ropeE = this.ropeE, snuff = this.snuff;
    const flameLife = this.flameLife, flameAlive = this.flameAlive;
    const flameDeflect = this.flameDeflect, flameSide = this.flameSide;
    // calibración física directa en función de flameH: las partículas recorren el 100 % de la altura objetivo
    const baseUpSpeed = flameH * 1.35;
    const avgLifeSec = 0.86;
    const baseLifeRate = 1.0 / avgLifeSec;
    // alineación horizontal del cursor respecto al eje central de la llama (centerAlign ∈ [0, 1])
    let curInCandleZone = false, centerAlign = 0, curAxisX = 0, extraReach = flameH;
    let fastSweepHit = false;
    if (aboutOn && cur.valid && cur.y >= flameBaseY - solidR && cur.y <= flameTopY + solidR * 1.5) {
      const uCur = Math.max(0, Math.min(1, (cur.y - flameBaseY) / flameH));
      let rfCur = uCur * (ROPE_N - 1); if (rfCur > ROPE_N - 1.001) rfCur = ROPE_N - 1.001;
      curAxisX = ropeO[rfCur | 0];
      const dxAxisCur = Math.abs(cur.x - curAxisX);
      if (dxAxisCur < solidR * 2.1 + 24) {
        curInCandleZone = true;
        centerAlign = Math.max(0, Math.min(1, 1.0 - dxAxisCur / (solidR * 1.35)));
        // rozando de costado (centerAlign ≈ 0) conserva casi toda la altura; centrado (centerAlign → 1) acorta lenguas sobre el cursor
        extraReach = flameH * (0.86 - 0.68 * Math.pow(centerAlign, 1.15));
        if (curSp >= 220 && dxAxisCur < solidR * 1.45 + 14) fastSweepHit = true;
      }
    }
    // emisor de caudal constante en el pabilo (desacoplado de extinciones en lote → cero huecos ni cortes en la base)
    let emitBudget = 0;
    if (aboutOn) {
      this.emitAcc = Math.min(n * 0.25, this.emitAcc + (n / avgLifeSec) * dt);
      emitBudget = this.emitAcc | 0;
      this.emitAcc -= emitBudget;
    }
    let emittedNow = 0;
    const emitTotalRef = Math.max(1, emitBudget);
    const sxHalfW = Math.max(220, this.textHalfW * 1.15), sxHalfH = Math.max(90, H * 0.22);
    const bhTemp = this.bhTemp, heroCk = 1 - Math.exp(-7.5 * dt);
    const pt = this._pt;

    for (let i = 0; i < n; i++) {
      let x = px[i], y = py[i], vx = vxA[i], vy = vyA[i];
      let ph = phase[i], waveE = 0;
      if (emerge[i] < 1) emerge[i] = Math.min(1, emerge[i] + dt * 11.0);

      // === SECCIÓN 3 (ABOUT_DIVIDER): LLAMA AFILADA + CAUDAL CONSTANTE EN PABILO + FLUJO ENVOLVENTE AERODINÁMICO ===
      if (aboutOn) {
        // 1) partículas en reserva salen a caudal constante desde flameBaseY con sub-escalonamiento vertical (cero franjas)
        if (!flameAlive[i]) {
          if (emittedNow < emitBudget) {
            const subT = (emittedNow + Math.random()) / emitTotalRef;
            emittedNow++;
            const vInit = baseUpSpeed * (0.86 + 0.28 * rnd[i]);
            y = flameBaseY + subT * vInit * dt;
            const u0 = Math.max(0.005, Math.min(0.08, (y - flameBaseY) / flameH));
            const hw0 = candleHalfWidth(Math.max(0.03, u0), candleWScale);
            const sp0 = ropeO[0];
            x = sp0 + (Math.random() * 2 - 1) * Math.sqrt(Math.random()) * hw0 * 0.85;
            vx = (Math.random() - 0.5) * 24;
            vy = vInit;
            flameAlive[i] = 1; flameLife[i] = u0 * 0.5; snuff[i] = 0;
            flameDeflect[i] = 0; flameSide[i] = 0;
            emerge[i] = 0.14 + 0.35 * subT;
            ph = 0; arrived[i] = 1; hasT[i] = 0; heat[i] = 0; puff[i] = 0;
            evalCandleColor(x, y, u0, Math.abs(x - sp0) / Math.max(3, hw0), 0.08, t);
            ccr[i] = cdR; ccg[i] = cdG; ccb[i] = cdB;
            px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy; phase[i] = 0; en[i] = 0.08;
          }
          continue;
        }

        let life = flameLife[i];
        const uNow = Math.max(0, Math.min(1, (y - flameBaseY) / flameH));
        let rf = uNow * (ROPE_N - 1); if (rf > ROPE_N - 1.001) rf = ROPE_N - 1.001;
        const ri = rf | 0, rfr = rf - ri;
        const spX = ropeO[ri] * (1 - rfr) + ropeO[ri + 1] * rfr;
        const hwNow = candleHalfWidth(uNow, candleWScale);
        const dxAx = x - spX, absDx = Math.abs(dxAx);
        let defl = flameDeflect[i], fSide = flameSide[i];

        // 2) velocidad ascendente ligada a flameH (recorre 100 % de la altura hasta primera línea de «Sobre mí»)
        const vUp = baseUpSpeed * (0.86 + 0.56 * Math.pow(uNow, 1.35)) * (0.86 + 0.28 * rnd[i]);
        let axC = Math.sin(t * 5.2 - uNow * 9.0 + rnd[i] * 6.28) * (10 + 58 * uNow * uNow) * (1 - 0.45 * uNow);
        let ayC = (vUp - vy) * 8.2;

        // convergencia lateral ceñida hacia la aguja afilada en la punta (más fuerte conforme sube u)
        const tipPinch = 1.0 + 4.8 * uNow * uNow;
        if (defl > 0.05 && cur.valid && y > cur.y) {
          // lenguas desviadas por encima del ecuador del cursor: succión de estela + afilado obligado hacia punta fina
          const overY = y - cur.y;
          const overU = Math.max(0, Math.min(1, overY / Math.max(26, extraReach)));
          // la lengua converge suavemente hacia el eje original mientras su ancho se estrecha a aguja
          const tongueAnchorX = spX + fSide * solidR * (0.92 - 0.52 * overU) * (0.55 + 0.45 * centerAlign);
          const tongueHW = Math.max(1.2, (solidR * 0.44) * Math.pow(1 - overU, 1.75));
          const dxT = x - tongueAnchorX, absDxT = Math.abs(dxT);
          if (absDxT > tongueHW) axC -= (dxT > 0 ? 1 : -1) * (absDxT - tongueHW) * (340 + 260 * overU);
          else axC -= dxT * (28 + 85 * overU);
          // acorta suavemente el alcance vertical por encima del cursor según centerAlign
          if (overU > 0.52) {
            snuff[i] = Math.max(snuff[i], (overU - 0.52) / 0.48);
            life += dt * baseLifeRate * 2.2;
          }
          if (overU >= 0.99) life = 1.05;
        } else {
          if (absDx > hwNow) axC -= (dxAx > 0 ? 1 : -1) * (absDx - hwNow) * (270 + 180 * uNow);
          else axC -= dxAx * (14 * tipPinch);
        }

        // 3) interacción con el cursor en dos radios concéntricos (protegiendo estrictamente el pabilo u < 0.14)
        let agitLocal = ropeE[ri];
        let fastDetached = false;
        if (cur.valid) {
          const cdx = x - cur.x, cdy = y - cur.y, cd2 = cdx * cdx + cdy * cdy;
          const baseProtected = uNow < 0.14;
          if (cd2 < flowR2) {
            // capa límite aerodinámica (solidR * 1.45): desvío suave rodeando los flancos sin matar la partícula
            const cd = Math.sqrt(cd2);
            const cnx = cd > 1e-4 ? cdx / cd : (x >= cur.x ? 1 : -1);
            const cny = cd > 1e-4 ? cdy / cd : -1;
            const nearW = 1 - Math.max(0, cd - solidR) / Math.max(1, flowR - solidR);
            // elige flanco: rozando de costado rodea ese único flanco; centrado divide limpiamente izq/der
            let side = fSide;
            if (!side) {
              if (centerAlign < 0.42) side = curAxisX >= cur.x ? 1 : -1;
              else side = (cnx + (rnd[i] - 0.5) * 0.12) >= 0 ? 1 : -1;
            }
            // fuerza tangencial ascendente rodeando el círculo
            const txC = -cny * side, tyC = cnx * side;
            const glide = (180 + baseUpSpeed * 0.45) * nearW * nearW;
            axC += txC * glide * 2.2 + cnx * nearW * 480;
            ayC += Math.max(40, tyC * glide * 1.5);
            defl = Math.min(1, defl + dt * 6.5 * nearW);
            fSide = side;
            agitLocal = Math.max(agitLocal, 0.75 * nearW);
          } else if (!baseProtected && cd2 < draftR2 && curSp > 45) {
            // zona exterior de corriente de aire (entre flowR y draftRadius = 85 px, nunca corta u < 0.14)
            const cd = Math.sqrt(cd2);
            const dw = 1 - (cd - solidR) / Math.max(1, draftR - solidR);
            const draftF = dw * dw * (0.35 + 0.65 * uNow);
            axC += cur.vx * 2.1 * draftF;
            ayC += cur.vy * 0.35 * draftF;
            agitLocal = Math.max(agitLocal, draftF * Math.min(1, curSp / 700));
          }
          // barrido rápido (>= 220 px/s): solo partículas desprendidas por encima del barrido aceleran su extinción
          if (fastSweepHit && !baseProtected && y > cur.y + solidR * 0.45) {
            fastDetached = true;
            axC += cur.vx * 0.65;
            ayC += 210;
          }
        }

        // avance de vida + extinción rápida solo si queda desprendida por barrido veloz (85–120 ms)
        life += dt * baseLifeRate * (0.92 + 0.24 * rnd[i]) * (fastDetached ? 3.5 : 1.0);
        if (fastDetached) snuff[i] = Math.min(1, snuff[i] + dt * (8.5 + 3.5 * rnd[i]));

        vx = (vx + axC * dt) * aboutHoldDamp;
        vy = (vy + ayC * dt) * Math.exp(-3.0 * dt);
        x += vx * dt; y += vy * dt;

        // 4) proyección estricta fuera del núcleo sólido impenetrable (solidRadius ~30 px) con deslizamiento ascendente
        if (cur.valid) {
          const cdx = x - cur.x, cdy = y - cur.y, cd2 = cdx * cdx + cdy * cdy;
          if (cd2 < solidR2) {
            const cd = Math.sqrt(cd2);
            const cnx = cd > 1e-4 ? cdx / cd : (x >= cur.x ? 1 : -1);
            const cny = cd > 1e-4 ? cdy / cd : -1;
            x = cur.x + cnx * (solidR + 0.8);
            y = cur.y + cny * (solidR + 0.8);
            const vn = vx * cnx + vy * cny;
            if (vn < 0) { vx -= cnx * vn; vy -= cny * vn; }
            let side = fSide;
            if (!side) side = centerAlign < 0.42 ? (curAxisX >= cur.x ? 1 : -1) : ((cnx + (rnd[i] - 0.5) * 0.14) >= 0 ? 1 : -1);
            const txC = -cny * side, tyC = cnx * side;
            const slip = Math.max(185, Math.abs(vn) * 1.1 + baseUpSpeed * 0.35);
            vx += txC * slip * 0.52 + cur.vx * 0.22;
            vy = Math.max(vy + Math.max(0, tyC) * slip * 0.45, baseUpSpeed * 0.55);
            defl = 1.0; fSide = side;
            heat[i] = 0.88; agitLocal = 1.0;
          }
        }

        // límites seguros horizontales (nunca invade «Sobre mí» ni «Contacto») y protección inferior sobre SCROLL ↑
        if (x < -aboutMaxX) { x = -aboutMaxX; vx = Math.abs(vx) * 0.2; }
        else if (x > aboutMaxX) { x = aboutMaxX; vx = -Math.abs(vx) * 0.2; }
        if (y < flameBaseY - 2) { y = flameBaseY - 2; if (vy < baseUpSpeed * 0.65) vy = baseUpSpeed * 0.65; }

        // si completó la altura/vida o se extinguió → pasa a reserva (el emisor de caudal constante la relanzará sin olas)
        if (life >= 1.0 || snuff[i] >= 1.0 || y >= flameTopY) {
          flameAlive[i] = 0; flameLife[i] = 0; snuff[i] = 0; flameDeflect[i] = 0; flameSide[i] = 0;
          continue;
        }

        // coloración caótica cálido/fría conservada intacta
        const uPost = Math.max(0, Math.min(1, (y - flameBaseY) / flameH));
        const hwPost = candleHalfWidth(uPost, candleWScale);
        const distFrac = Math.min(1.25, Math.abs(x - spX) / Math.max(3, hwPost));
        const agit = Math.min(1, Math.max(agitLocal, Math.min(1, Math.hypot(vx, vy) / 680) * 0.72, heat[i] * 0.8));
        evalCandleColor(x, y, uPost, distFrac, agit, t);
        ccr[i] = cdR; ccg[i] = cdG; ccb[i] = cdB;

        if (heat[i] > 0) heat[i] = Math.max(0, heat[i] - dt * 3.2);
        flameLife[i] = life; flameDeflect[i] = defl; flameSide[i] = fSide;
        px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy; phase[i] = 0;
        en[i] = Math.min(1, Math.max(heat[i], agit * 0.46) * (1 - snuff[i] * 0.65));
        continue;
      } else {
        if (snuff[i] > 0) snuff[i] = 0;
        if (!flameAlive[i]) flameAlive[i] = 1;
      }

      // 1) impulso del cursor o del círculo del «arito» (expansión radial/lateral tipo aro de humo + tope contenido)
      if (capActive) {
        const l = ((x - ppx) * sx + (y - ppy) * sy) / sl2, s = l < 0 ? 0 : l > 1 ? 1 : l;
        const dx = x - (ppx + sx * s), dy = y - (ppy + sy * s), d2 = dx * dx + dy * dy;
        if (d2 < cr2) {
          const d = Math.sqrt(d2) + 1e-4, f = 1 - d / cr0, f2 = f * f;
          const side = (ux * dy - uy * dx) >= 0 ? 1 : -1;
          const rdx = dx / d, rdy = dy / d;
          const mag = Math.min(cspeed, 2400) * 0.55 * pushMul * f2;
          // apertura radial/lateral + dispersión gaseosa en vez de empujar en hilo compacto
          const angJ = rnd[i] * TWO_PI + t * 1.3;
          vx += ux * mag * 0.68 + rdx * mag * 0.42 - uy * side * mag * 0.36 + Math.cos(angJ) * mag * 0.28;
          vy += uy * mag * 0.68 + rdy * mag * 0.42 + ux * side * mag * 0.36 + Math.sin(angJ) * mag * 0.28;
          const v2 = vx * vx + vy * vy;
          if (v2 > dispVmax2) { const sc = dispVmax / Math.sqrt(v2); vx *= sc; vy *= sc; }
          ph = 1; t1[i] = 0; arrived[i] = 0; hasT[i] = 0; clFlight[i] = 0;
        }
      }

      // 2) estela de salida rápida en DETAIL_RECT (solo si el cursor venía de DENTRO y acaba de salir)
      if (detailExit) {
        const l = ((x - cur.px) * curSx + (y - cur.py) * curSy) / curSl2, s = l < 0 ? 0 : l > 1 ? 1 : l;
        const dx = x - (cur.px + curSx * s), dy = y - (cur.py + curSy * s), d2 = dx * dx + dy * dy;
        if (d2 < exitR2) {
          const d = Math.sqrt(d2), f = 1 - d / exitR, f2 = f * f;
          const mag = Math.min(curSp, 2800) * C.rectExitImpulse * f2;
          vx += curUx * mag + (rnd[i] - 0.5) * mag * 0.22;
          vy += curUy * mag + (Math.random() - 0.5) * mag * 0.22;
          ph = 1; t1[i] = 0; arrived[i] = 0;
        }
      }

      // vecinos (hash espacial O(N))
      let rx = 0, ry = 0, sw = 0, svx = 0, svy = 0, prx = 0, pry = 0;
      {
        const c = hCell[i];
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const cc = c + oy * hgw + ox;
          for (let q = hStart[cc], e = hStart[cc + 1]; q < e; q++) {
            const j = hItems[q]; if (j === i) continue;
            const dx = x - px[j], dy = y - py[j], r2 = dx * dx + dy * dy;
            if (r2 >= NR2) continue;
            const r = Math.sqrt(r2) + 1e-4;
            if (r2 < h2) { const f = 1 - r / h; rx += dx / r * f; ry += dy / r * f; }
            if (ph === 1 || (ph === 3 && clFlight[i])) {
              const w = 1 - r / 18; sw += w; svx += w * vxA[j]; svy += w * vyA[j];
              if (ph === 1 && r < 7) { const f = 1 - r / 7; prx += dx / r * f; pry += dy / r * f; }
            }
          }
        }
      }

      let ax = 0, ay = 0;
      if (x < -hW + mg) ax += EF * (1 - (x + hW) / mg); else if (x > hW - mg) ax -= EF * (1 - (hW - x) / mg);
      if (y < -hH + mg) ay += EF * (1 - (y + hH) / mg); else if (y > hH - mg) ay -= EF * (1 - (hH - y) / mg);

      // 3) abombamiento suave desde el interior del vídeo en DETAIL_RECT
      if (detailInner && (ph === 0 || (ph === 3 && arrived[i]))) {
        const dx = x - cur.x, dy = y - cur.y, d2 = dx * dx + dy * dy;
        if (d2 < rPush2 && d2 > 1) {
          const d = Math.sqrt(d2), f = 1 - d / C.rectPushRadius, f2 = f * f;
          const ox = x - S.bx, oy = y - S.by, ol = Math.sqrt(ox * ox + oy * oy) || 1;
          ax += (ox / ol) * C.rectInnerBulge * f2 + (dx / d) * C.rectInnerBulge * 0.45 * f2;
          ay += (oy / ol) * C.rectInnerBulge * f2 + (dy / d) * C.rectInnerBulge * 0.45 * f2;
        }
      }

      if (ph === 6) {                                     // FASE 6 — expansión explosiva tras soltar el agujero negro
        const dk = Math.pow(0.94, dt * 60);
        vx = (vx + ax * dt) * dk; vy = (vy + ay * dt) * dk;
        timer[i] -= dt;
        if (timer[i] <= 0) { ph = 3; heat[i] = 1; arrived[i] = 0; settle[i] = C.settleTime; }
      } else if (ph === 5) {                              // FASE 5 — plegado bilateral ALYSAURIO → halo anular
        timer[i] += dt;
        const s = Math.min(1, timer[i] / this.foldDur[i]);
        const e = s < 0.5 ? 2 * s * s : 1 - Math.pow(-2 * s + 2, 2) * 0.5;
        const om = 1 - e;
        const nx = om * om * this.fx0[i] + 2 * om * e * this.fx1[i] + e * e * this.fx2[i];
        const ny = om * om * this.fy0[i] + 2 * om * e * this.fy1[i] + e * e * this.fy2[i];
        vx = (nx - x) / Math.max(dt, 1e-3); vy = (ny - y) / Math.max(dt, 1e-3);
        x = nx; y = ny;
        if (s > 0.16) {
          arcColor(S, txA[i], tyA[i]);
          const ck = 1 - Math.exp(-dt * 7.5);
          ccr[i] += (oR - ccr[i]) * ck; ccg[i] += (oG - ccg[i]) * ck; ccb[i] += (oB - ccb[i]) * ck;
        }
        if (s >= 1) { ph = 3; hasT[i] = 0; heat[i] = 0.85; arrived[i] = 0; settle[i] = C.settleTime; }
        px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy; phase[i] = ph;
        en[i] = Math.min(1, 0.25 + Math.hypot(vx, vy) / 2400);
        continue;
      } else if (ph === 4) {                              // FASE 4 — expansión pantalla completa (Aro → Hero)
        const k = 1 - Math.exp(-10 * dt);
        const dx = (this.bdx[i] - x) * k, dy = (this.bdy[i] - y) * k;
        x += dx; y += dy; vx = dx / dt * 0.5; vy = dy / dt * 0.5;
        timer[i] -= dt;
        if (bhTemp[i] > 0) {
          bhTemp[i] = Math.max(0, bhTemp[i] - dt * 1.25);
          evalFire(bhTemp[i]);
          const wCool = bhTemp[i] > 0.01 ? Math.min(1, bhTemp[i] * 1.35) : 0;
          evalHeroChaos(x, y, t);
          const chM = 0.14 + 0.42 * hcAmt;
          const tr = 0.949 + (hcR - 0.949) * chM, tg = 0.957 + (hcG - 0.957) * chM, tb = 0.973 + (hcB - 0.973) * chM;
          ccr[i] = tr + (fiR - tr) * wCool; ccg[i] = tg + (fiG - tg) * wCool; ccb[i] = tb + (fiB - tb) * wCool;
        }
        if (timer[i] <= 0) { ph = 2; timer[i] = C.apexDelayMs / 1000 * (0.75 + rnd[i] * 0.4); }
        px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy; phase[i] = ph;
        en[i] = Math.min(1, Math.hypot(vx, vy) / 2200) * 0.6;
        continue;
      } else if (ph === 1) {                              // FASE 1 — expansión volumétrica tipo «aro de humo» (retorno = 0 %)
        if (aboutOn) {
          // volutas ascendentes de llama de vela: flotabilidad vertical + leve rizo curl y reintegración rápida
          const cP = x * 0.042 + y * 0.028 - t * 3.4 + rnd[i] * 6.28;
          ax += Math.sin(cP) * 260 + prx * 420;
          ay += 540 + Math.cos(cP * 1.23) * 190 + pry * 320;
          vx = (vx + ax * dt) * Math.exp(-4.2 * dt);
          vy = (vy + ay * dt) * Math.exp(-3.4 * dt);
          puff[i] *= puffDecay;
          const yNorm = Math.max(0, Math.min(1, (y - (S.lineY - S.L)) / Math.max(1, 2 * S.L)));
          evalCandleColor(x, y, yNorm, 0.85, Math.min(1, 0.68 + Math.hypot(vx, vy) / 700), t);
          ccr[i] = cdR; ccg[i] = cdG; ccb[i] = cdB;
          t1[i] += dt;
          if (t1[i] > 0.28 + rnd[i] * 0.10) { ph = 3; heat[i] = Math.max(heat[i], 0.65); arrived[i] = 0; settle[i] = 0.22; }
        } else {
          if (isDetail) {
            // conserva intacta la estela de salida en DETAIL_RECT
            ax += prx * 900 + C.turbulence * Math.sin(y * 0.021 + t * 3.1 + rnd[i] * 6.28);
            ay += pry * 900 + C.turbulence * Math.cos(x * 0.019 + t * 2.7 + rnd[i] * 6.28);
            if (sw > 0.01) { const k = xsphK * Math.min(1, sw); vx += (svx / sw - vx) * k; vy += (svy / sw - vy) * k; }
            vx += ax * dt; vy += ay * dt; vx *= dragK; vy *= dragK;
            puff[i] *= puffDecay;
          } else {
            // curl noise 2D libre de divergencia (volutas suaves) + presión de expansión lateral/radial
            const p1x = 0.017 * x + 1.3 * t, p1y = 0.017 * y - 1.1 * t;
            const p2 = 0.031 * y - 0.023 * x + 2.1 * t;
            const c2cos = Math.cos(p2);
            const curlX = (-Math.sin(p1x) * Math.sin(p1y) + 0.95 * c2cos) * C.smokeCurlStrength;
            const curlY = (-Math.cos(p1x) * Math.cos(p1y) + 0.72 * c2cos) * C.smokeCurlStrength;
            // expansión gaseosa: empuje de presión de vecinos + divergencia radial suave
            ax += prx * 1450 + rx * 420 + curlX;
            ay += pry * 1450 + ry * 420 + curlY;
            // cohesión direccional XSPH reducida al dispersarse rápido (evita «hilos» rígidos)
            if (sw > 0.01) {
              const xScale = 0.16 + 0.24 * Math.min(1, t1[i] / 0.55);
              const k = xsphK * xScale * Math.min(1, sw);
              vx += (svx / sw - vx) * k; vy += (svy / sw - vy) * k;
            }
            vx += ax * dt; vy += ay * dt; vx *= dragK; vy *= dragK;
            const spNow2 = vx * vx + vy * vy;
            if (spNow2 > dispVmax2) { const sc = dispVmax / Math.sqrt(spNow2); vx *= sc; vy *= sc; }
            // aumenta el volumen de splatting (puffFactor 0 → 1) conforme se expande lejos del aro
            const dRing = Math.abs(Math.hypot(x, y) - S.R);
            const pTgt = Math.min(1, t1[i] * 2.2 + Math.max(0, dRing - S.rb * 0.8) / 72);
            puff[i] += (pTgt - puff[i]) * puffGrowK;
          }
          t1[i] += dt;
          const sp2 = vx * vx + vy * vy;
          if ((sp2 < C.apexSpeed * C.apexSpeed && t1[i] > 0.1) || t1[i] > C.smokeMax) {
            ph = 2; timer[i] = C.apexDelayMs / 1000 * (0.85 + rnd[i] * 0.3);
          }
        }
      } else if (ph === 2) {                              // pausa en el ápice (o escalonamiento 0–65 ms de micro-cúmulo)
        vx += ax * dt; vy += ay * dt;
        const k = Math.exp(-14 * dt); vx *= k; vy *= k;
        if (!isDetail && S.ringActive && !clFlight[i]) {
          puff[i] += (Math.min(1, puff[i] + 0.12) - puff[i]) * puffGrowK;
        } else {
          puff[i] *= puffDecay;
        }
        timer[i] -= dt;
        if (timer[i] <= 0) {
          ph = 3; heat[i] = 1; arrived[i] = 0; settle[i] = C.settleTime;
          if (clFlight[i] && hasT[i]) {
            const dx = txA[i] - x, dy = tyA[i] - y, dl = Math.hypot(dx, dy) || 1;
            const nx = dx / dl, ny = dy / dl, cv = clCurve[i];
            const kick = Math.abs(cv) > 1.1 ? 420 : 280;
            vx = nx * kick - ny * cv * 165;
            vy = ny * kick + nx * cv * 165;
          }
        }
      } else {                                            // 0 reposo / 3 regeneración
        if (isDetail) {
          evalRectWaves(this.rectU[i], t);
          const waveBulge = (wSum * 4.5 + wCol * 9.5) * S.boxD;
          sampleRoundRect(this.rectU[i], S.bx, S.by, S.bhw, S.bhh, S.bcr, S.boff + waveBulge, pt);
          // garantiza que el destino radial nunca quede dentro del vídeo (ro > -0.85)
          const radOff = Math.max(-S.boff + 2, this.rectOff[i] * (S.brb + wCol * 2.5 * S.boxD));
          txA[i] = pt.x + pt.nx * radOff;
          tyA[i] = pt.y + pt.ny * radOff;
          if (ph === 3) hasT[i] = 1;
        }

        let sd, gx, gy, comp;
        if (ph === 3 && hasT[i]) {
          const dx = x - txA[i], dy = y - tyA[i], dist = Math.sqrt(dx * dx + dy * dy);
          sd = dist;
          if (dist > 1e-4) { gx = dx / dist; gy = dy / dist; } else { gx = 0; gy = 1; }
          comp = isDetail ? 1 : (aboutOn ? 3 : (S.mode === 0 ? 4 : 0));
        } else {
          this._eval(x, y, ph === 3);
          sd = tSd; gx = tGx; gy = tGy; comp = tComp;
        }

        // coloración por figura / borde local del vídeo
        if (isDetail && local) {
          let lu = (x - (S.bx - S.bhw)) / (2 * S.bhw), lv = ((S.by + S.bhh) - y) / (2 * S.bhh);
          lu = lu < 0 ? 0 : lu > 0.999 ? 0.999 : lu; lv = lv < 0 ? 0 : lv > 0.999 ? 0.999 : lv;
          const li = ((lv * LH | 0) * LW + (lu * LW | 0)) * 3;
          ccr[i] = local[li]; ccg[i] = local[li + 1]; ccb[i] = local[li + 2];
        } else if (comp >= 0 && sd < 1e8) {
          if (comp === 0 || comp === 2) {
            if (ph === 0 || arrived[i]) {
              arcColor(S, x, y);
              let rr = oR, gg = oG, bb = oB;
              // bisel metálico anodizado sutil en el borde interior/exterior (~22–25 %) del aro principal
              if (comp === 0 && S.ringActive) {
                const radF = Math.abs(Math.hypot(x, y) - S.R) / Math.max(1, S.rb);
                if (radF > 0.72 && radF < 1.42) {
                  let eIn = (radF - 0.72) / 0.28; eIn = eIn < 0 ? 0 : eIn > 1 ? 1 : eIn; eIn = eIn * eIn * (3 - 2 * eIn);
                  let eOut = (1.42 - radF) / 0.26; eOut = eOut < 0 ? 0 : eOut > 1 ? 1 : eOut; eOut = eOut * eOut * (3 - 2 * eOut);
                  applyMetallicBevel(rr, gg, bb, eIn * eOut, Math.atan2(y, x), t);
                  rr = mbR; gg = mbG; bb = mbB;
                }
              }
              ccr[i] = rr; ccg[i] = gg; ccb[i] = bb; waveE = oW;
            } else if (hasT[i]) {
              // micro-cúmulos y objetivos explícitos evalúan su ángulo destino sobre el aro (cero cambios al cruzar fronteras)
              arcColor(S, txA[i], tyA[i]); ccr[i] = oR; ccg[i] = oG; ccb[i] = oB; waveE = oW;
            } else if (sd < S.rb * 2.2) {
              // humo libre regresando: mantiene su color intacto en el aire y se reintegra suavemente al tocar el aro
              arcColor(S, x, y);
              const ck = 1 - Math.exp(-8 * dt);
              ccr[i] += (oR - ccr[i]) * ck; ccg[i] += (oG - ccg[i]) * ck; ccb[i] += (oB - ccb[i]) * ck;
              waveE = oW * 0.5;
            }
          } else if (comp === 1) {
            arcColor(S, S.bx, S.by);
            let rr = oR, gg = oG, bb = oB;
            // bisel metálico sutil en los contornos del «arito» (solo en RING_PREVIEW, sin tocar DETAIL_RECT)
            if (S.boxD < 0.08 && S.vidR > 2 && (ph === 0 || arrived[i])) {
              const adx = x - S.bx, ady = y - S.by, adist = Math.hypot(adx, ady);
              const uR = (adist - S.vidR) / Math.max(1, S.brb);
              let ew = 0;
              if (uR < 0.26) { let u = (0.26 - uR) / 0.24; u = u < 0 ? 0 : u > 1 ? 1 : u; ew = u * u * (3 - 2 * u); }
              else if (uR > 0.74 && uR < 1.38) {
                let u1 = (uR - 0.74) / 0.26; u1 = u1 < 0 ? 0 : u1 > 1 ? 1 : u1;
                let u2 = (1.38 - uR) / 0.24; u2 = u2 < 0 ? 0 : u2 > 1 ? 1 : u2;
                ew = (u1 * u1 * (3 - 2 * u1)) * (u2 * u2 * (3 - 2 * u2));
              }
              if (ew > 0.002) {
                applyMetallicBevel(rr, gg, bb, ew * (1 - S.boxD / 0.08), Math.atan2(ady, adx), t);
                rr = mbR; gg = mbG; bb = mbB;
              }
            }
            if (local && S.boxD > 0.01) {
              let lu = (x - (S.bx - S.bhw)) / (2 * S.bhw), lv = ((S.by + S.bhh) - y) / (2 * S.bhh);
              lu = lu < 0 ? 0 : lu > 0.999 ? 0.999 : lu; lv = lv < 0 ? 0 : lv > 0.999 ? 0.999 : lv;
              const li = ((lv * LH | 0) * LW + (lu * LW | 0)) * 3;
              const bd = S.boxD;
              rr += (local[li] - rr) * bd; gg += (local[li + 1] - gg) * bd; bb += (local[li + 2] - bb) * bd;
            }
            ccr[i] = rr; ccg[i] = gg; ccb[i] = bb;
          } else if (comp === 3) {
            // columna llama de vela (ABOUT_DIVIDER): variación cromática caótica cálido/frío modulada por agitación
            const yNorm = Math.max(0, Math.min(1, (y - flameBaseY) / flameH));
            let rf = yNorm * (ROPE_N - 1);
            if (rf > ROPE_N - 1.001) rf = ROPE_N - 1.001;
            const ri = rf | 0, rfr = rf - ri;
            const spX = ropeO[ri] * (1 - rfr) + ropeO[ri + 1] * rfr;
            const hwL = candleHalfWidth(yNorm, candleWScale);
            const distFrac = Math.min(1.25, Math.abs(x - spX) / Math.max(3, hwL));
            const agit = Math.min(1, Math.max(ropeE[ri], Math.min(1, Math.hypot(vx, vy) / 480) * 0.85, (ph === 3 && !hasT[i]) ? 0.45 : 0));
            evalCandleColor(x, y, yNorm, distFrac, agit, t);
            ccr[i] = cdR; ccg[i] = cdG; ccb[i] = cdB;
            waveE = agit * 0.42;
          } else if (comp === 4) {
            // interferencia cromática irregular en HERO_TEXT (núcleo blanco #F2F4F8 + racimos asimétricos)
            const rxC = (ph === 3 && hasT[i]) ? txA[i] : x;
            const ryC = (ph === 3 && hasT[i]) ? tyA[i] : y;
            evalHeroChaos(rxC, ryC, t);
            let cw = 0.35;
            if (ph === 0) { cw = (-sd - 2.0) / 10.5; cw = cw < 0 ? 0 : cw > 1 ? 1 : cw; cw = cw * cw * (3 - 2 * cw); }
            const chroma = (0.14 + 0.56 * hcAmt) * (1 - cw) + (0.06 + 0.14 * hcAmt) * cw;
            let tr = 0.949 + (hcR - 0.949) * chroma;
            let tg = 0.957 + (hcG - 0.957) * chroma;
            let tb = 0.973 + (hcB - 0.973) * chroma;
            if (bhTemp[i] > 0) {
              bhTemp[i] = Math.max(0, bhTemp[i] - dt * 1.45);
              evalFire(bhTemp[i]);
              const wCool = Math.min(1, bhTemp[i] * 1.35);
              tr += (fiR - tr) * wCool; tg += (fiG - tg) * wCool; tb += (fiB - tb) * wCool;
            }
            if (ph === 0 && bhTemp[i] === 0) { ccr[i] = tr; ccg[i] = tg; ccb[i] = tb; }
            else { ccr[i] += (tr - ccr[i]) * heroCk; ccg[i] += (tg - ccg[i]) * heroCk; ccb[i] += (tb - ccb[i]) * heroCk; }
          }
        }

        if (ph === 0) {
          if (puff[i] > 0) { puff[i] *= puffDecay; if (puff[i] < 0.02) puff[i] = 0; }
          ax += rx * C.spacing; ay += ry * C.spacing;
          if (isDetail) {
            // anclaje sobreamortiguado en DETAIL_RECT: cero oscilaciones, sigue ondas y abombamiento interno suave
            ax += (txA[i] - x) * C.detailHoldK;
            ay += (tyA[i] - y) * C.detailHoldK;
            vx = (vx + ax * dt) * detRest; vy = (vy + ay * dt) * detRest;
          } else if (aboutOn) {
            // convección ascendente ágil de vela real (~2.4× más veloz: bulbo denso abajo → lengua veloz arriba)
            const uNow = Math.max(0, Math.min(1, (y - flameBaseY) / flameH));
            let rf = uNow * (ROPE_N - 1); if (rf > ROPE_N - 1.001) rf = ROPE_N - 1.001;
            const ri = rf | 0, rfr = rf - ri;
            const spX = ropeO[ri] * (1 - rfr) + ropeO[ri + 1] * rfr;
            const hwNow = candleHalfWidth(uNow, candleWScale);
            const dxAx = x - spX, absDx = Math.abs(dxAx);
            const vRise = (128 + 290 * Math.pow(uNow, 1.35)) * (0.82 + 0.36 * rnd[i]);
            ay += (vRise - vy) * 8.5;
            // contención lateral en lágrima (sin rebote elástico) + baile vivo en la punta superior
            ax += Math.sin(t * 4.8 - uNow * 8.5 + rnd[i] * 6.28) * (16 + 84 * uNow * uNow);
            if (absDx > hwNow) {
              ax -= (dxAx > 0 ? 1 : -1) * (absDx - hwNow) * 290;
            } else {
              ax -= dxAx * (12 + 40 * uNow * uNow);
            }
            ax += rx * C.spacing * 0.28; ay += ry * C.spacing * 0.14;
            vx = (vx + ax * dt) * aboutHoldDamp;
            vy = (vy + ay * dt) * Math.exp(-3.4 * dt);
          } else {
            // energía cinética acumulada durante la compresión reversible al subir hacia ALYSAURIO
            if (charge > 0.002) {
              const rLen = Math.hypot(x, y) || 1, rnx = x / rLen, rny = y / rLen;
              const nRad = Math.sin(t * cFreq + rnd[i] * 73.1) + 0.6 * Math.cos(t * cFreq * 1.73 + i * 1.9);
              const nTan = Math.cos(t * cFreq * 1.29 + rnd[i] * 51.7) + 0.5 * Math.sin(t * cFreq * 2.11 + i * 2.7);
              const jAmp = 1450 * c2 + 2500 * c2 * charge;
              ax += (rnx * nRad - rny * nTan * 0.65) * jAmp;
              ay += (rny * nRad + rnx * nTan * 0.65) * jAmp;
              if (charge > 0.60 && Math.random() < (charge - 0.60) * 0.045) {
                const spk = 280 + 380 * charge;
                vx += rnx * spk; vy += rny * spk; heat[i] = 1;
              }
            }
            if (sd > 0 && sd < 1e8) { const pull = Math.min(sd + 1, 700); ax -= gx * C.holdStiffness * pull; ay -= gy * C.holdStiffness * pull; }
            if (sd > C.relapseDistance && sd < 1e8) { ph = 3; heat[i] = 1; arrived[i] = 0; settle[i] = C.settleTime; }
            vx = (vx + ax * dt) * rest; vy = (vy + ay * dt) * rest;
          }
        } else if (sd >= 1e8) {
          vx *= rest; vy *= rest;
        } else if (aboutOn) {
          // retorno rápido y sobreamortiguado hacia la silueta de llama (con flujo ascendente si ya no viene del aro)
          ax += rx * C.spacing * 0.22; ay += ry * C.spacing * 0.18 + (hasT[i] ? 0 : 95);
          const an = -aboutRetK * Math.min(sd, 480);
          vx += (ax + gx * an) * dt; vy += (ay + gy * an) * dt;
          let vn = vx * gx + vy * gy;
          const ttx = vx - vn * gx, tty = vy - vn * gy;
          vn *= Math.exp(-aboutRetC * dt);
          const lk = Math.exp(-9.5 * dt);
          vx = ttx * lk + vn * gx; vy = tty * lk + vn * gy;
          if (sd < (hasT[i] ? 16 : 5.5)) { ph = 0; arrived[i] = 1; hasT[i] = 0; }
        } else if (isDetail || (S.mode === 0 && this.heroNoBounce)) {
          // FASE 2 sobreamortiguada: DETAIL_RECT y restauración de agujero negro (encaja en seco sin elasticidad ni rebotes)
          ax += rx * C.spacing * 0.25; ay += ry * C.spacing * 0.25;
          let K = KdetRet, c = cDetRet;
          if (arrived[i]) { K = KdetSet; c = cDetSet; }
          else if (sd < arrR) {
            const vn = vx * gx + vy * gy;
            vx -= gx * vn * (1 - C.detailArrivalBrake); vy -= gy * vn * (1 - C.detailArrivalBrake);
            arrived[i] = 1; K = KdetSet; c = cDetSet;
          }
          const an = -K * Math.min(sd, 700);
          vx += (ax + gx * an) * dt; vy += (ay + gy * an) * dt;
          let vn = vx * gx + vy * gy;
          const ttx = vx - vn * gx, tty = vy - vn * gy;
          vn *= Math.exp(-c * dt);
          const lk = arrived[i] ? Math.exp(-16 * dt) : latK;
          vx = ttx * lk + vn * gx; vy = tty * lk + vn * gy;
          if (arrived[i]) { settle[i] -= dt; if (settle[i] <= 0 || sd < 2.5) { ph = 0; if (!isDetail) hasT[i] = 0; } }
        } else {
          // FASE 2 simbiótica violenta con freno magnético al 20 % (Aro / Hero / Arito)
          const e = hasT[i] ? sd : (sd + inset);
          // compresión volumétrica al retornar hacia el aro (splatRadius se contrae rápidamente hacia 1.0)
          if (puff[i] > 0) {
            const targetPuff = arrived[i] ? 0 : Math.min(0.7, Math.max(0, sd / 100)) * 0.65;
            puff[i] += (targetPuff - puff[i]) * puffCompK;
            if (puff[i] < 0.02) puff[i] = 0;
          }
          ax += rx * C.spacing * 0.35; ay += ry * C.spacing * 0.35;
          // cohesión XSPH ligera en micro-cúmulos regenerativos → forma gotas/filamentos coalescentes
          if (clFlight[i] && !arrived[i] && sw > 0.01) {
            const ck = xsphK * 0.42 * Math.min(1, sw);
            vx += (svx / sw - vx) * ck; vy += (svy / sw - vy) * ck;
          }
          let K = Kret, c = cRet;
          if (arrived[i]) { K = Kset; c = cSet; }
          else if (Math.abs(e) < arrR) {
            const vn = vx * gx + vy * gy;
            vx -= gx * vn * (1 - C.magneticBrake); vy -= gy * vn * (1 - C.magneticBrake);
            arrived[i] = 1; clFlight[i] = 0; K = Kset; c = cSet;
          }
          const an = -K * (e > 700 ? 700 : e < -700 ? -700 : e);
          vx += (ax + gx * an) * dt; vy += (ay + gy * an) * dt;
          let vn = vx * gx + vy * gy;
          const ttx = vx - vn * gx, tty = vy - vn * gy;
          vn *= Math.exp(-c * dt);
          const lk = arrived[i] ? 1 : latK;
          vx = ttx * lk + vn * gx; vy = tty * lk + vn * gy;
          if (arrived[i]) { settle[i] -= dt; if (settle[i] <= 0) { ph = 0; hasT[i] = 0; clFlight[i] = 0; } }
        }
      }

      const sp2 = vx * vx + vy * vy;
      if (sp2 > vmax2) { const s = C.maxSpeed / Math.sqrt(sp2); vx *= s; vy *= s; }
      x += vx * dt; y += vy * dt;

      // BARRERA GEOMÉTRICA ESTRICTA (hard SDF clamp) contra invasión del interior de los vídeos
      if (isDetail) {
        if (clampOutsideRoundBox(x, y, S.bx, S.by, S.bhw, S.bhh, S.bcr)) {
          x = pPushX; y = pPushY;
          const vn = vx * pNx + vy * pNy;
          if (vn < 0) { vx -= pNx * vn; vy -= pNy * vn; }
        }
      } else if (aritoBarrier) {
        const dx = x - S.bx, dy = y - S.by, dist = Math.hypot(dx, dy);
        if (dist < S.vidR) {
          const nx = dist > 1e-4 ? dx / dist : Math.cos(rnd[i] * TWO_PI);
          const ny = dist > 1e-4 ? dy / dist : Math.sin(rnd[i] * TWO_PI);
          x = S.bx + nx * (S.vidR + 0.5); y = S.by + ny * (S.vidR + 0.5);
          const vn = vx * nx + vy * ny;
          if (vn < 0) { vx -= nx * vn; vy -= ny * vn; }
        }
      }

      // reciclaje térmico continuo + anclaje estricto sobre SCROLL ↑ + límite horizontal seguro en ABOUT_DIVIDER
      if (aboutOn) {
        if (x < -aboutMaxX) { x = -aboutMaxX; vx = Math.abs(vx) * 0.2; }
        else if (x > aboutMaxX) { x = aboutMaxX; vx = -Math.abs(vx) * 0.2; }
        if (y >= flameTopY) {
          // recicla al instante de vuelta al nacimiento en la base (u ∈ [0, 0.06]) con fade-in rápido (cero cúmulo arriba)
          const uNew = Math.random() * 0.06;
          y = flameBaseY + uNew * flameH;
          const hw0 = candleHalfWidth(uNew, candleWScale);
          const sp0 = ropeO[Math.min(ROPE_N - 1, (uNew * (ROPE_N - 1)) | 0)];
          x = sp0 + (Math.random() * 2 - 1) * hw0 * 0.86;
          vx = (Math.random() - 0.5) * 24; vy = 88 + Math.random() * 64;
          ph = 0; arrived[i] = 1; hasT[i] = 0; heat[i] = 0; puff[i] = 0; emerge[i] = 0.06;
          evalCandleColor(x, y, uNew, Math.abs(x - sp0) / Math.max(3, hw0), 0, t);
          ccr[i] = cdR; ccg[i] = cdG; ccb[i] = cdB;
        } else if (y < flameBaseY - 2) {
          y = flameBaseY - 2;
          if (vy < 72) vy = 72 + Math.random() * 38;
        }
      }
      if (x < -hW + 1) { x = -hW + 1; vx = Math.abs(vx) * 0.4; } else if (x > hW - 1) { x = hW - 1; vx = -Math.abs(vx) * 0.4; }
      if (y < -hH + 1) { y = -hH + 1; vy = Math.abs(vy) * 0.4; } else if (y > hH - 1) { y = hH - 1; vy = -Math.abs(vy) * 0.4; }
      px[i] = x; py[i] = y; vxA[i] = vx; vyA[i] = vy; phase[i] = ph;

      if (heat[i] > 0) heat[i] = Math.max(0, heat[i] - dt * 2.6);
      const spd = Math.sqrt(vx * vx + vy * vy) / 2200;
      en[i] = Math.min(1, Math.max(heat[i], spd, waveE));
    }

    this._splat(t, massScale);
  }

  _splat(t, massScale) {
    const S = this.S, n = this.n, cs = C.cellSize, gw = this.gw, gh = this.gh, hW = this.W * 0.5, hH = this.H * 0.5;
    const Dm = this.Dm, Dr = this.Dr, Dg = this.Dg, Db = this.Db, De = this.De;
    Dm.fill(0); Dr.fill(0); Dg.fill(0); Db.fill(0); De.fill(0);
    const inv2s = 1 / (2 * C.kernelSigma * C.kernelSigma);
    const w9 = this._w9 || (this._w9 = new Float32Array(9));
    const w25 = this._w25 || (this._w25 = new Float32Array(25));
    const px = this.px, py = this.py, emerge = this.emerge, puff = this.puff;
    const puffSpan = Math.max(0.2, C.smokeMaxSplatRadius - 1.0);
    const aboutSplat = S.mode === 1 && !S.ringActive && !S.isDetail && S.L > 2 && !this.gal.active;
    const flameBaseY = S.lineY - S.L, flameH = Math.max(10, 2 * S.L);
    const snuff = this.snuff, flameLife = this.flameLife, flameAlive = this.flameAlive, flameDeflect = this.flameDeflect;
    const s3 = S.s3Progress !== undefined ? S.s3Progress : 1;
    const flickVivid = aboutSplat ? (1.0 + 0.55 * (1 - s3)) : 1.0;

    for (let i = 0; i < n; i++) {
      if (aboutSplat && !flameAlive[i]) continue;
      // origen superior-izquierdo unificado con BG_FS y GRID_FS
      const gx = (px[i] + hW) / cs, gy = (hH - py[i]) / cs, cx = Math.floor(gx), cy = Math.floor(gy);
      const pf = S.ringActive && !S.isDetail && !this.gal.active ? puff[i] : 0;
      const e = this.en[i], r = this.cr[i], g = this.cg[i], b = this.cb[i];
      let emW = emerge[i], sharpTip = false;
      if (aboutSplat) {
        if (snuff[i] > 0) {
          const rem = 1 - snuff[i];
          emW *= rem * rem;
          sharpTip = snuff[i] > 0.25;
          if (emW < 0.01) continue;
        }
        // degradado de densidad y afilado a 1 sola celda ASCII en el último tramo (u > 0.72 → 1.0)
        const uP = (py[i] - flameBaseY) / flameH;
        const lf = flameLife[i];
        const topM = uP > lf ? uP : lf;
        if (topM >= 1.0) continue;
        if (topM > 0.72) {
          const ft = (1.0 - topM) / 0.28;
          emW *= ft * ft * (3 - 2 * ft);
          if (topM > 0.78) sharpTip = true;
          if (emW < 0.01) continue;
        }
        if (flameDeflect[i] > 0.45 && snuff[i] > 0.15) sharpTip = true;
      }
      if (sharpTip) {
        // punta en aguja de 1 sola celda ASCII (evita terminaciones gruesas o redondeadas)
        if (cx >= 0 && cy >= 0 && cx < gw && cy < gh) {
          const gi = cy * gw + cx;
          Dm[gi] += emW; Dr[gi] += emW * r; Dg[gi] += emW * g; Db[gi] += emW * b; De[gi] += emW * e;
        }
      } else if (pf <= 0.05) {
        // estado cohesionado: splatRadius = 1.0 (huella compacta 3×3 nítida)
        let sum = 0, q = 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++, q++) {
          const dx = gx - (cx + ox + 0.5), dy = gy - (cy + oy + 0.5);
          const w = Math.exp(-(dx * dx + dy * dy) * inv2s); w9[q] = w; sum += w;
        }
        const inv = emW / sum;
        q = 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++, q++) {
          const xx = cx + ox, yy = cy + oy;
          if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
          const w = w9[q] * inv, gi = yy * gw + xx;
          Dm[gi] += w; Dr[gi] += w * r; Dg[gi] += w * g; Db[gi] += w * b; De[gi] += w * e;
        }
      } else {
        // dispersión tipo «aro de humo»: amplía splatRadius (1.0 → ~2.45 celdas) sobre huella 5×5 distribuyendo masa
        const rad = 1.0 + pf * puffSpan;
        const sig = C.kernelSigma * rad, inv2sP = 1 / (2 * sig * sig);
        let sum = 0, q = 0;
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++, q++) {
          const dx = gx - (cx + ox + 0.5), dy = gy - (cy + oy + 0.5);
          const w = Math.exp(-(dx * dx + dy * dy) * inv2sP); w25[q] = w; sum += w;
        }
        // ligero realce de masa (+22 %) para que la nube esponjosa (+ = ; : .) conserve presencia sin volverse invisible
        const inv = (emerge[i] * (1.0 + 0.22 * pf)) / sum;
        q = 0;
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++, q++) {
          const xx = cx + ox, yy = cy + oy;
          if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
          const w = w25[q] * inv, gi = yy * gw + xx;
          Dm[gi] += w; Dr[gi] += w * r; Dg[gi] += w * g; Db[gi] += w * b; De[gi] += w * e;
        }
      }
    }

    // splat directo O(N) de partículas capturadas 1:1 del fondo ASCII y textos HTML sobre la misma grilla fija
    const exN = this.extraCount, exA = this._extraAlpha || 0;
    if (exN > 0 && exA > 0.01) {
      const invMs = exA / Math.max(massScale, 0.14);
      const lift = this.bh.bgCaptured ? Math.min(1, this.bh.bgTime / 0.35) : 1;
      const bgScale = (0.30 + 0.95 * lift) * invMs;
      const txtScale = 0.85 * invMs;
      const exX = this.exX, exY = this.exY, exR = this.exR, exG = this.exG, exB = this.exB;
      const exLum = this.exLum, exE = this.exE, exIsBg = this.exIsBg;
      for (let k = 0; k < exN; k++) {
        const cx = Math.floor((exX[k] + hW) / cs), cy = Math.floor((hH - exY[k]) / cs);
        if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) continue;
        const w = exIsBg[k] ? (exLum[k] * bgScale) : (exLum[k] * txtScale);
        const gi = cy * gw + cx;
        Dm[gi] += w; Dr[gi] += w * exR[k]; Dg[gi] += w * exG[k]; Db[gi] += w * exB[k]; De[gi] += w * exE[k];
      }
    }

    const out = this.gridData, size = gw * gh;
    const ch = S.ringActive && !S.isDetail ? S.charge : 0;
    const flick = (t * (7 + 48 * ch * ch)) | 0;
    const boxOn = S.boxOn && S.boxD > 0.001;
    const bandW = Math.max(1, 2 * S.brb);
    const heroSm = this.heroModeSm;
    const bhFireMul = this.bh.active ? 0.30 : (this.bh.releasing ? (0.30 + 1.05 * Math.min(1, this.bh.relTime / 0.85)) : (aboutSplat ? 0.44 : 1.35));
    const spTime = t * 3.1;
    const litAmt = heroSm > 0.005 ? this.heroLitAmt * heroSm : 0;
    const litX = this.heroLitX, litY = this.heroLitY, litR2 = 175 * 175, invLitR2 = 1 / litR2;
    const bw = this.bw, bhG = this.bhG, bR = this.bR, bG = this.bG, bB = this.bB;
    bR.fill(0); bG.fill(0); bB.fill(0);
    const ringLift = S.ringActive && !S.isDetail ? 1 : 0;

    for (let gi = 0; gi < size; gi++) {
      const m = Dm[gi], o = gi * 4;
      if (m < 0.004) { out[o + 3] = 0; continue; }
      const inv = 1 / m;
      let E = De[gi] * inv;
      let L = m * massScale;
      const hs = ihash(gi, flick);
      const amp = 0.2 + 0.6 * (1 - Math.min(1, L));
      L *= 1 - amp * (1 - hs) * 0.6;
      const gxCell = gi % gw, gyCell = (gi / gw) | 0;
      const cellWx = (gxCell + 0.5) * cs - hW, cellWy = hH - (gyCell + 0.5) * cs;
      if (boxOn) {
        const wx = cellWx - S.bx, wy = cellWy - S.by;
        const qx = Math.abs(wx) - S.bhw + S.bcr, qy = Math.abs(wy) - S.bhh + S.bcr;
        const mx = qx > 0 ? qx : 0, my = qy > 0 ? qy : 0;
        const sd0 = Math.sqrt(mx * mx + my * my) + Math.min(Math.max(qx, qy), 0) - S.bcr;
        evalRectWaves(roundRectU(wx, wy, S.bhw, S.bhh, S.bcr, S.boff), t);
        let tt = (sd0 - (S.boff - S.brb)) / (bandW + wCol * 5 * S.boxD);
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const p = (1.35 + (0.18 - 1.35) * tt) * (0.90 + 0.28 * wSum + 0.68 * wCol);
        L *= 1 + (p - 1) * S.boxD;
        E = Math.min(1, E + (wCol * 0.42 + wSum * 0.06) * S.boxD);
      }
      let flash = 0;
      if (ch > 0.005) {
        // mutación frenética de glifos hacia x # % @ + calentamiento incandescente pulsante irregular
        const ang = Math.atan2(cellWy, cellWx);
        const p1 = Math.sin(ang * 3.0 + t * 9.5) * Math.sin(ang * 5.0 - t * 13.2);
        const p2 = Math.cos(ang * 7.0 - t * 17.4 + hs * 2.4);
        const hot = Math.max(0, 0.5 + 0.5 * (p1 * 0.6 + p2 * 0.4));
        flash = Math.min(1, ch * ch * (0.42 + 0.88 * hot * hot) + (ch > 0.72 ? (ch - 0.72) * 1.4 : 0));
        E = Math.min(1, E + flash * 0.85);
      }
      if (aboutSplat) {
        // preserva el bulbo lleno abajo y degrada suavemente la densidad en la punta (u > 0.72 → # % @ → x + = → ; : .)
        const uG = (cellWy - flameBaseY) / flameH;
        if (uG > 0.72) {
          let ft = (1.0 - uG) / 0.28; ft = ft < 0 ? 0 : ft > 1 ? 1 : ft;
          L *= 0.14 + 0.86 * ft * ft * (3 - 2 * ft);
        }
        if (flickVivid > 1.01) {
          const tf = t * (5.2 * flickVivid);
          const fWave = 0.5 + 0.5 * (Math.sin(tf + uG * 4.5) * 0.6 + Math.sin(tf * 1.73 - uG * 7.2 + hs * 3.1) * 0.4);
          L *= 1 + (flickVivid - 1) * (0.28 * fWave - 0.06);
        }
      }
      // linterna óptica suave en HERO_TEXT (realce de contraste sin deformación)
      let lit = 0;
      if (litAmt > 0.005) {
        const ldx = cellWx - litX, ldy = cellWy - litY, ld2 = ldx * ldx + ldy * ldy;
        if (ld2 < litR2) {
          const lu = 1 - ld2 * invLitR2;
          lit = lu * lu * litAmt;
          L *= 1 + 0.14 * lit;
        }
      }
      L *= 1 + 0.5 * E;
      let f = (L - 0.05) / 1.5; f = f < 0 ? 0 : f > 1 ? 1 : f;
      let gl = Math.pow(f, 0.85) * 8.99 + E * 1.5 + (ch > 0.005 ? ch * (1.6 + 2.6 * hs) : 0);
      if (gl > 8.99) gl = 8.99;
      let al = (L - 0.03) / 0.19; al = al < 0 ? 0 : al > 1 ? 1 : al; al = al * al * (3 - 2 * al);
      const white = Math.min(1, Math.max(E * bhFireMul, flash));
      let rr = Dr[gi] * inv + (1 - Dr[gi] * inv) * white;
      let gg = Dg[gi] * inv + (1 - Dg[gi] * inv) * white;
      let bb = Db[gi] * inv + (1 - Db[gi] * inv) * white;
      if (heroSm > 0.005) {
        // núcleo denso (# % @) elevado a blanco limpio #FFFFFF + micro-chispas irregulares realzadas por la linterna
        let gt = (gl - 4.7) / 2.2; gt = gt < 0 ? 0 : gt > 1 ? 1 : gt; gt = gt * gt * (3 - 2 * gt);
        const coreLift = gt * (0.56 + 0.22 * lit) * heroSm;
        rr += (1.0 - rr) * coreLift;
        gg += (1.0 - gg) * coreLift;
        bb += (1.0 - bb) * coreLift;
        if (gt < 0.88) {
          const phCell = spTime + ihash(gi, 137) * 8.0;
          const tk = phCell | 0, fr = phCell - tk;
          const v0 = ihash(gi, tk * 19 + 7), v1 = ihash(gi, (tk + 1) * 19 + 7);
          const sv = v0 + (v1 - v0) * (fr * fr * (3 - 2 * fr));
          const spTh = 0.72 - 0.12 * lit;
          if (sv > spTh) {
            const pk = HERO_PAL[(ihash(gi, tk * 31 + 3) * 4) | 0];
            const sm = Math.min(0.95, ((sv - spTh) / (1 - spTh)) * (1 - gt * 0.80) * (0.72 + 0.28 * lit) * heroSm);
            rr += (pk[0] - rr) * sm; gg += (pk[1] - gg) * sm; bb += (pk[2] - bb) * sm;
          }
        }
        if (lit > 0.005) {
          const lb = lit * 0.25;
          rr += (1.0 - rr) * lb; gg += (1.0 - gg) * lb; bb += (1.0 - bb) * lb;
        }
      } else if (aboutSplat) {
        // micro-centelleo caótico cálido/frío por celda en la envoltura de la llama (núcleo # % @ más blanco incandescente)
        let gt = (gl - 5.4) / 2.4; gt = gt < 0 ? 0 : gt > 1 ? 1 : gt; gt = gt * gt * (3 - 2 * gt);
        const coreW = gt * (0.42 - Math.min(0.24, E * 0.45));
        rr += (1.0 - rr) * coreW; gg += (1.0 - gg) * coreW; bb += (1.0 - bb) * coreW;
        if (gt < 0.82) {
          const phC = t * 4.4 + ihash(gi, 211) * 9.0;
          const tk = phC | 0, fr = phC - tk;
          const sv = ihash(gi, tk * 23 + 11) * (1 - fr) + ihash(gi, (tk + 1) * 23 + 11) * fr;
          if (sv > 0.74) {
            const pick = ihash(gi, tk * 17 + 5) < 0.52 ? CANDLE_WARM[(ihash(gi, tk * 13 + 2) * 3) | 0] : CANDLE_COOL[(ihash(gi, tk * 13 + 2) * 3) | 0];
            const sm = ((sv - 0.74) / 0.26) * (0.32 + 0.52 * Math.min(1, E * 1.4)) * (1 - gt * 0.65);
            rr += (pick[0] - rr) * sm; gg += (pick[1] - gg) * sm; bb += (pick[2] - bb) * sm;
          }
        }
      } else if (ringLift && gl > 5.2) {
        // realce sutil de vitalidad/luminancia en núcleos densos (# % @) del aro y arito sin alterar tonos ADN
        const rk = ((gl - 5.2) / 3.8) * 0.13;
        rr = Math.min(1, rr * (1 + rk) + rk * 0.28);
        gg = Math.min(1, gg * (1 + rk) + rk * 0.28);
        bb = Math.min(1, bb * (1 + rk) + rk * 0.28);
      }

      // estampado selectivo en el búfer de bloom (1/4 res) solo para glifos densos (# % @), crestas energéticas y linterna
      if (gl >= 5.5 || E > 0.30 || flash > 0.08 || lit > 0.12) {
        const denseW = gl >= 5.5 ? ((gl - 5.2) / 3.8) : 0;
        const vividBloom = aboutSplat ? (1 + (flickVivid - 1) * 0.52) : 1;
        const bwW = Math.min(1.45, (denseW * 0.42 + E * 0.52 + flash * 0.65 + lit * 0.48) * vividBloom) * al * 0.34;
        if (bwW > 0.01) {
          const bi = (gyCell >> 1) * bw + (gxCell >> 1);
          bR[bi] += rr * bwW; bG[bi] += gg * bwW; bB[bi] += bb * bwW;
        }
      }

      out[o] = rr; out[o + 1] = gg; out[o + 2] = bb;
      out[o + 3] = Math.floor(gl) + al * 0.99;
    }

    // vuelca el búfer de bloom 1/4 res a RGBA8 para el desenfoque gaussiano aditivo en GPU
    const bOut = this.bloomBytes, bLen = bw * bhG;
    for (let bi = 0; bi < bLen; bi++) {
      const bo = bi * 4;
      const r8 = bR[bi] * 255, g8 = bG[bi] * 255, b8 = bB[bi] * 255;
      bOut[bo] = r8 > 255 ? 255 : r8 | 0;
      bOut[bo + 1] = g8 > 255 ? 255 : g8 | 0;
      bOut[bo + 2] = b8 > 255 ? 255 : b8 | 0;
      bOut[bo + 3] = 255;
    }
    this.bloomTex.needsUpdate = true;
    this.gridTex.needsUpdate = true;
  }
}
