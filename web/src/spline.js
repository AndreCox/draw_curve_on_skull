/**
 * 1-D interpolation matching the scipy calls in geometry.py:
 *   - CubicSpline(bc_type="not-a-knot")  -> notAKernelCubic()
 *   - PchipInterpolator()                -> pchip()
 *   - np.interp() (clamped ends)         -> linear()
 * All take strictly increasing x arrays (Float64Array or number[]) and
 * return an evaluable function.
 */

function asArray(v) {
  return v instanceof Float64Array ? v : Float64Array.from(v);
}

function validateX(x, n) {
  for (let i = 1; i < n; i++) {
    if (!(x[i] > x[i - 1])) throw new Error("x must be strictly increasing");
  }
}

/**
 * Not-a-knot cubic spline, second-derivative (moment) formulation.
 *
 * The not-a-knot conditions express the endpoint moments through the
 * first/last interior ones:
 *   M0     = (1 + h0/h1) M1 - (h0/h1) M2
 *   M[n-1] = (1 + h_{n-2}/h_{n-3}) M[n-2] - (h_{n-2}/h_{n-3}) M[n-3]
 * Substituting into the interior equations for i=1 and i=n-2 yields a
 * tridiagonal system for the n-2 unknowns M1..M[n-2], solved with the
 * Thomas algorithm. Requires n >= 4 (geometry.py only calls the cubic
 * branch for 4+ points; 3 points go to pchip, 2 to linear).
 */
export function notAKernelCubic(xs, ys) {
  const x = asArray(xs);
  const y = asArray(ys);
  const n = x.length;
  if (n !== y.length) throw new Error("x and y must have equal length");
  if (n < 4) throw new Error("not-a-knot spline needs at least 4 points");
  validateX(x, n);

  const h = new Float64Array(n - 1);
  const delta = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }

  const u = n - 2; // unknowns unk[k] = M[k+1], k = 0..n-3
  const sub = new Float64Array(u);
  const diag = new Float64Array(u);
  const sup = new Float64Array(u);
  const rhs = new Float64Array(u);

  // First row (interior equation i=1 with M0 eliminated), scaled by h1:
  //   (h0+h1)(h0+2h1) M1 + (h1^2-h0^2) M2 = 6 h1 (delta1 - delta0)
  diag[0] = (h[0] + h[1]) * (h[0] + 2 * h[1]);
  sup[0] = h[1] * h[1] - h[0] * h[0];
  rhs[0] = 6 * h[1] * (delta[1] - delta[0]);

  // Middle rows (interior equations i=2..n-3, untouched): k = i-1
  for (let k = 1; k <= n - 4; k++) {
    sub[k] = h[k];
    diag[k] = 2 * (h[k] + h[k + 1]);
    sup[k] = h[k + 1];
    rhs[k] = 6 * (delta[k + 1] - delta[k]);
  }

  // Last row (interior equation i=n-2 with M[n-1] eliminated), scaled by
  // h[n-3]:  (h_{n-3}^2 - h_{n-2}^2) M[n-3]
  //          + (h_{n-2}+h_{n-3})(h_{n-2}+2h_{n-3}) M[n-2]
  //          = 6 h_{n-3} (delta[n-2] - delta[n-3])
  const L = n - 3; // k index of the last row (unknown M[n-2])
  sub[L] = h[n - 3] * h[n - 3] - h[n - 2] * h[n - 2];
  diag[L] = (h[n - 2] + h[n - 3]) * (h[n - 2] + 2 * h[n - 3]);
  rhs[L] = 6 * h[n - 3] * (delta[n - 2] - delta[n - 3]);

  // Thomas algorithm.
  for (let i = 1; i < u; i++) {
    if (Math.abs(diag[i - 1]) < 1e-300) throw new Error("singular spline system");
    const w = sub[i] / diag[i - 1];
    if (w !== 0) {
      diag[i] -= w * sup[i - 1];
      rhs[i] -= w * rhs[i - 1];
    }
  }
  const unk = new Float64Array(u);
  unk[u - 1] = rhs[u - 1] / diag[u - 1];
  for (let i = u - 2; i >= 0; i--) {
    unk[i] = (rhs[i] - sup[i] * unk[i + 1]) / diag[i];
  }

  // Full moment vector M[0..n-1].
  const M = new Float64Array(n);
  for (let k = 0; k < u; k++) M[k + 1] = unk[k];
  M[0] = (1 + h[0] / h[1]) * M[1] - (h[0] / h[1]) * M[2];
  M[n - 1] =
    (1 + h[n - 2] / h[n - 3]) * M[n - 2] - (h[n - 2] / h[n - 3]) * M[n - 3];

  return function evaluate(t) {
    let i;
    if (t <= x[0]) i = 0;
    else if (t >= x[n - 1]) i = n - 2;
    else {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (x[mid] <= t) lo = mid; else hi = mid;
      }
      i = lo;
    }
    const hi_ = h[i];
    const dx = t - x[i];
    const a = hi_ - dx;
    return (
      (M[i] * (a * a * a)) / (6 * hi_) +
      (M[i + 1] * (dx * dx * dx)) / (6 * hi_) +
      (y[i] / hi_ - (M[i] * hi_) / 6) * a +
      (y[i + 1] / hi_ - (M[i + 1] * hi_) / 6) * dx
    );
  };
}

/**
 * PCHIP (Fritsch–Butland shape-preserving piecewise cubic Hermite),
 * matching scipy's PchipInterpolator slope selection.
 */
export function pchip(xs, ys) {
  const x = asArray(xs);
  const y = asArray(ys);
  const n = x.length;
  if (n !== y.length) throw new Error("x and y must have equal length");
  if (n < 2) throw new Error("pchip needs at least 2 points");
  validateX(x, n);

  const h = new Float64Array(n - 1);
  const delta = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }

  const d = new Float64Array(n);
  // Interior: weighted harmonic mean, zero across extrema (scipy's
  // condition: sign mismatch or either segment slope zero — equivalent
  // to product <= 0).
  for (let i = 1; i < n - 1; i++) {
    const dPrev = delta[i - 1], dNext = delta[i];
    if (dPrev * dNext <= 0) {
      d[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      d[i] = (w1 + w2) / (w1 / dPrev + w2 / dNext);
    }
  }
  // Endpoints: scipy PchipInterpolator._edge_case — one-sided three-point
  // estimate, then: zero when sign(d) != sign(m0), else 3*m0 when the two
  // segment slopes have opposite signs and |d| > 3|m0|.
  const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
  function edgeCase(h0, h1, m0, m1) {
    const dv = ((2 * h0 + h1) * m0 - h0 * m1) / (h0 + h1);
    if (sgn(dv) !== sgn(m0)) return 0;
    if (sgn(m0) !== sgn(m1) && Math.abs(dv) > 3 * Math.abs(m0)) return 3 * m0;
    return dv;
  }
  if (n === 2) {
    d[0] = d[1] = delta[0];
  } else {
    d[0] = edgeCase(h[0], h[1], delta[0], delta[1]);
    d[n - 1] = edgeCase(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
  }

  return function evaluate(t) {
    let i;
    if (t <= x[0]) i = 0;
    else if (t >= x[n - 1]) i = n - 2;
    else {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (x[mid] <= t) lo = mid; else hi = mid;
      }
      i = lo;
    }
    const hi_ = h[i];
    const s = (t - x[i]) / hi_;
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    return h00 * y[i] + h10 * hi_ * d[i] + h01 * y[i + 1] + h11 * hi_ * d[i + 1];
  };
}

/** Clamped linear interpolation, matching np.interp. */
export function linear(xs, ys) {
  const x = asArray(xs);
  const y = asArray(ys);
  const n = x.length;
  if (n !== y.length) throw new Error("x and y must have equal length");
  if (n < 2) throw new Error("linear interpolation needs at least 2 points");

  return function evaluate(t) {
    if (t <= x[0]) return y[0];
    if (t >= x[n - 1]) return y[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x[mid] <= t) lo = mid; else hi = mid;
    }
    const frac = (t - x[lo]) / (x[lo + 1] - x[lo]);
    return y[lo] + frac * (y[lo + 1] - y[lo]);
  };
}