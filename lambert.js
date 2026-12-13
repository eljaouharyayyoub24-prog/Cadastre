/* Conversion WGS84 <-> Merchich / Lambert Maroc (EPSG:26191 Nord, EPSG:26192 Sud)
   Projection conique conforme de Lambert 1SP (méthode EPSG 9801) sur l'ellipsoïde Clarke 1880 (IGN),
   changement de datum par translation 3 paramètres (towgs84 = 31, 146, 47 m).
   Précision du changement de datum : quelques mètres. Usage de navigation uniquement. */
(function (g) {
  const D = Math.PI / 180;
  const CLK = { a: 6378249.2, b: 6356515.0 };
  const WGS = { a: 6378137.0, f: 1 / 298.257223563 };
  CLK.e2 = 1 - (CLK.b * CLK.b) / (CLK.a * CLK.a);
  WGS.e2 = WGS.f * (2 - WGS.f);
  const T = [31, 146, 47]; // Merchich -> WGS84

  const ZONES = {
    26191: { name: 'Lambert Nord Maroc (EPSG:26191)', lat0: 33.3, lon0: -5.4, k0: 0.999625769, fe: 500000, fn: 300000 },
    26192: { name: 'Lambert Sud Maroc (EPSG:26192)', lat0: 29.7, lon0: -5.4, k0: 0.999615596, fe: 500000, fn: 300000 }
  };

  function geo2cart(lat, lon, h, el) {
    const sl = Math.sin(lat), N = el.a / Math.sqrt(1 - el.e2 * sl * sl);
    return [(N + h) * Math.cos(lat) * Math.cos(lon), (N + h) * Math.cos(lat) * Math.sin(lon), (N * (1 - el.e2) + h) * sl];
  }
  function cart2geo(x, y, z, el) {
    const p = Math.hypot(x, y), lon = Math.atan2(y, x);
    let lat = Math.atan2(z, p * (1 - el.e2)), h = 0;
    for (let i = 0; i < 10; i++) {
      const sl = Math.sin(lat), N = el.a / Math.sqrt(1 - el.e2 * sl * sl);
      h = p / Math.cos(lat) - N;
      lat = Math.atan2(z, p * (1 - el.e2 * N / (N + h)));
    }
    return [lat, lon, h];
  }
  // WGS84 (degrés) -> Merchich (radians)
  function wgs2mer(lon, lat) {
    const c = geo2cart(lat * D, lon * D, 0, WGS);
    const r = cart2geo(c[0] - T[0], c[1] - T[1], c[2] - T[2], CLK);
    return [r[0], r[1]];
  }
  // Merchich (radians) -> WGS84 (degrés)
  function mer2wgs(lat, lon) {
    const c = geo2cart(lat, lon, 0, CLK);
    const r = cart2geo(c[0] + T[0], c[1] + T[1], c[2] + T[2], WGS);
    return [r[1] / D, r[0] / D];
  }

  function make(code) {
    const z = ZONES[code];
    const a = CLK.a, e = Math.sqrt(CLK.e2);
    const p0 = z.lat0 * D, l0 = z.lon0 * D;
    const tf = p => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2);
    const m0 = Math.cos(p0) / Math.sqrt(1 - CLK.e2 * Math.sin(p0) ** 2);
    const n = Math.sin(p0), t0 = tf(p0);
    const F = m0 / (n * Math.pow(t0, n));
    const r0 = a * F * Math.pow(t0, n) * z.k0;
    return {
      code, name: z.name,
      // WGS84 lon/lat (deg) -> [X, Y] Lambert (m)
      fwd(lon, lat) {
        const m = wgs2mer(lon, lat);
        const r = a * F * Math.pow(tf(m[0]), n) * z.k0, th = n * (m[1] - l0);
        return [z.fe + r * Math.sin(th), z.fn + r0 - r * Math.cos(th)];
      },
      // [X, Y] Lambert (m) -> [lon, lat] WGS84 (deg)
      inv(x, y) {
        const dx = x - z.fe, dy = r0 - (y - z.fn);
        const r = Math.sign(n) * Math.hypot(dx, dy);
        const t = Math.pow(r / (a * z.k0 * F), 1 / n);
        const th = Math.atan2(dx, dy);
        let p = Math.PI / 2 - 2 * Math.atan(t);
        for (let i = 0; i < 12; i++) {
          const es = e * Math.sin(p);
          p = Math.PI / 2 - 2 * Math.atan(t * Math.pow((1 - es) / (1 + es), e / 2));
        }
        return mer2wgs(p, th / n + l0);
      }
    };
  }
  g.Lambert = { ZONES, make };
})(typeof self !== 'undefined' ? self : globalThis);
