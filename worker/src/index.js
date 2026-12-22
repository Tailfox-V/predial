// Intermediario mínimo entre la web y el visor de mapas del SII.
// El SII no envía cabeceras CORS, así que el navegador no puede leer su API directamente.
// Expone consultas de lectura y una imagen local de deslindes con validación estricta;
// no es un proxy abierto. En /mcp expone las mismas consultas como servidor MCP para asistentes de IA (con clave).
import { manejarMcp } from "./mcp.js";

const SII = "https://www4.sii.cl/mapasui/services/data/mapasFacadeService/";
const NS = "cl.sii.sdi.lob.bbrr.mapas.data.api.interfaces.MapasFacadeService/";
const SII_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
  "Referer": "https://www4.sii.cl/mapasui/index.html",
  "Origin": "https://www4.sii.cl",
  "Content-Type": "application/json;charset=UTF-8",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "es-CL,es;q=0.9",
};
const LAYER_RE = /^sii:BR_CART_[A-Z0-9_]+_WMS$/;

function cors(origin, env) {
  const permitidos = (env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim());
  const ok = permitidos.includes("*") || permitidos.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? (permitidos.includes("*") ? "*" : origin) : "null",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(body, status, headers, cache = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache ? `public, max-age=${cache}` : "no-store",
    },
  });
}

async function sii(endpoint, data) {
  const body = {
    data,
    metaData: {
      namespace: NS + endpoint,
      conversationId: "UNAUTHENTICATED-CALL",
      transactionId: `web-${Date.now()}`,
    },
  };
  // El SII a veces responde 504 tras ~10 s: se corta a los 7 s y se reintenta. Si nunca contesta bien,
  // se lanza error (502 sin caché) para no confundir una caída del SII con "no hay predio aquí".
  let respondio = false;
  for (let intento = 0; intento < 3; intento++) {
    let r;
    try {
      r = await fetch(SII + endpoint, { method: "POST", headers: SII_HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(7000) });
    } catch { continue; }
    if (r.ok) {
      respondio = true;
      // El SII mezcla UTF-8 y Latin-1 según el servicio: decodificar con respaldo para no romper tildes y "m²".
      const bytes = await r.arrayBuffer();
      let texto;
      try { texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { texto = new TextDecoder("windows-1252").decode(bytes); }
      const j = JSON.parse(texto);
      if (j && j.data) return j.data;
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  if (!respondio) throw new Error("sii");
  return null;
}

const entero = (v, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const real = (v, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

async function predioPorPunto(p) {
  const cod = entero(p.get("cod"), 1000, 99999);
  const lat = real(p.get("lat"), -56.5, -17);
  const lon = real(p.get("lon"), -110, -66);
  const layer = p.get("layer") || "";
  if (!cod || lat === null || lon === null || !LAYER_RE.test(layer)) return { error: "parámetros inválidos", status: 400 };
  // Ventana local de ~100 m centrada en el clic: con el bbox de toda la comuna el SII devuelve roles vecinos.
  const d = 0.0005;
  const d0 = await sii("getFeatureInfo", {
    clickInfo: {
      x: 400, y: 300,
      southwestx: lat - d, southwesty: lon - d,
      northeastx: lat + d, northeasty: lon + d,
      width: 800, height: 600, layer,
      servicios: [{ comuna: cod, layer, style: "PREDIOS_WMS_V0", eac: 0, eacano: 0 }],
    },
  });
  if (!d0 || d0.existePredio === -1 || !d0.manzana) return { vacio: true };
  return { predio: d0 };
}

async function predioPorRol(p) {
  const cod = entero(p.get("cod"), 1000, 99999);
  const manzana = entero(p.get("manzana"), 0, 999999);
  const predio = entero(p.get("predio"), 0, 999999);
  if (!cod || manzana === null || predio === null) return { error: "parámetros inválidos", status: 400 };
  const d = await sii("getPredioNacional", { predio: { comuna: cod, manzana, predio }, servicios: [] });
  const item = Array.isArray(d) ? d[0] : d;
  if (!item || !item.ubicacionX) return { vacio: true };
  return { predio: item };
}

// Búsqueda por dirección (la misma del visor del SII). El SII compara de forma aproximada:
// devuelve todas las unidades del número (deptos, oficinas, bodegas…) y la web ordena las exactas primero.
const CALLE_RE = /^[A-Z0-9Ñ .'-]{2,60}$/;
const MAX_RESULTADOS = 400;
async function prediosPorDireccion(p) {
  const cod = entero(p.get("cod"), 1000, 99999);
  const calle = (p.get("calle") || "").trim().toUpperCase();
  const numero = (p.get("numero") || "").trim();
  const detalle = entero(p.get("detalle") || "0", 0, 12);
  const unidad = (p.get("unidad") || "").trim().toUpperCase();
  if (!cod || !CALLE_RE.test(calle) || !/^\d{1,6}$/.test(numero) || detalle === null || !/^[A-Z0-9-]{0,10}$/.test(unidad)) {
    return { error: "parámetros inválidos", status: 400 };
  }
  const d = await sii("getPrediosDireccion", {
    rolDireccion: { comuna: cod, nombreComuna: "", calle, numeroCalleStr: numero, detalle, numeroDetalleStr: unidad, lugar: "" },
    servicios: [],
  });
  if (!Array.isArray(d)) return { resultados: [], total: 0 };
  const resultados = d.slice(0, MAX_RESULTADOS).map((x) => ({
    rol: x.rol, manzana: x.manzana, predio: x.predio,
    direccion: String(x.direccion || "").trim(), destino: x.destinoDescripcion || "",
  }));
  return { resultados, total: d.length, vacio: !d.length };
}

async function imagenDeslindes(p, h) {
  const lat = real(p.get("lat"), -56.5, -17);
  const lon = real(p.get("lon"), -110, -66);
  const layer = p.get("layer") || "";
  const radios = [0.001, 0.004, 0.016, 0.064, 0.256];
  const nivel = entero(p.get("nivel") ?? "-1", 0, radios.length - 1);
  if (lat === null || lon === null || nivel === null || !LAYER_RE.test(layer)) {
    return json({ error: "parámetros inválidos" }, 400, h);
  }
  const dy = radios[nivel], dx = dy / Math.cos(lat * Math.PI / 180);
  const bbox = [lon - dx, lat - dy, lon + dx, lat + dy];
  const q = new URLSearchParams({ service: "WMS", request: "GetMap", version: "1.1.1",
    layers: layer, styles: "polygon", srs: "EPSG:4326", bbox: bbox.join(","),
    width: "768", height: "768", format: "image/png", transparent: "true" });
  try {
    const r = await fetch("https://www4.sii.cl/mapasui/services/ui/wmsProxyService/call?" + q, {
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw new Error("wms");
    const bytes = await r.arrayBuffer();
    const firma = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
    if (firma.join(",") !== "137,80,78,71,13,10,26,10") throw new Error("png");
    return new Response(bytes, { headers: { ...h, "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" } });
  } catch {
    return json({ error: "No se pudo cargar la imagen del SII" }, 502, h);
  }
}

// Lectura restringida del DEM Copernicus GLO-30; no acepta URLs arbitrarias.
// Las teselas COG se leen por bloques, sin descargar archivos enteros.
const RELIEVE_RE = /^\/relieve\/copernicus\/S(\d{2})\/W(\d{3})\.tif$/;
const RELIEVE_CORS = {
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
};
async function relieveCopernicus(req, match, h) {
  const lat = Number(match[1]), lon = Number(match[2]);
  if (lat < 17 || lat > 57 || lon < 66 || lon > 111) return json({error:"Tesela fuera de Chile"},400,h);
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get("Range") || "");
  if (!range) return json({error:"Se requiere un rango de bytes"},400,h);
  const start=Number(range[1]),end=Number(range[2]);
  if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<start||end-start+1>4*1024*1024||end>150*1024*1024)
    return json({error:"Rango de relieve inválido"},416,h);
  const name="Copernicus_DSM_COG_10_S"+match[1]+"_00_W"+match[2]+"_00_DEM";
  try {
    const r=await fetch("https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/"+name+"/"+name+".tif",{
      headers:{Range:"bytes="+start+"-"+end},signal:AbortSignal.timeout(20000)
    });
    if (r.status!==206) return json({error:"Tesela de elevación no disponible"},r.status===404?404:502,h);
    const cr=r.headers.get("Content-Range"),len=Number(r.headers.get("Content-Length"));
    if(!cr||!Number.isFinite(len)||len<1||len>end-start+1)return json({error:"Bloque DEM inválido"},502,h);
    return new Response(r.body,{status:206,headers:{...h,"Content-Type":"image/tiff","Content-Range":cr,
      "Content-Length":String(len),"Accept-Ranges":"bytes","Cache-Control":"public, max-age=604800"}});
  } catch { return json({error:"No respondió el DEM Copernicus"},502,h); }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.replace(/\/+$/, "") === "/mcp") {
      return manejarMcp(req, env, { punto: predioPorPunto, rol: predioPorRol, direccion: prediosPorDireccion });
    }
    const h = cors(req.headers.get("Origin") || "", env);
    const dem = RELIEVE_RE.exec(url.pathname);
    if(dem){
      Object.assign(h,RELIEVE_CORS);
      if(req.method==="OPTIONS")return new Response(null,{status:204,headers:h});
      if(req.method!=="GET")return json({error:"método no permitido"},405,h);
      return relieveCopernicus(req,dem,h);
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    if (req.method !== "GET") return json({ error: "método no permitido" }, 405, h);

    const ruta = url.pathname.replace(/\/+$/, "");
    if (ruta === "" || ruta === "/salud") return json({ ok: true }, 200, h);
    if (ruta === "/deslindes") return imagenDeslindes(url.searchParams, h);
    const fn = { "/predio": predioPorPunto, "/rol": predioPorRol, "/direccion": prediosPorDireccion }[ruta];
    if (!fn) return json({ error: "ruta desconocida" }, 404, h);

    // Caché en el borde de Cloudflare: el mismo predio consultado dos veces no vuelve a ir al SII.
    const cache = caches.default;
    const clave = new Request(url.toString(), { method: "GET" });
    const guardado = await cache.match(clave);
    if (guardado) {
      const r = new Response(guardado.body, guardado);
      Object.entries(h).forEach(([k, v]) => r.headers.set(k, v));
      return r;
    }

    try {
      const res = await fn(url.searchParams);
      if (res.error) return json({ error: res.error }, res.status || 400, h);
      const resp = json(res, 200, h, res.vacio ? 300 : 86400);
      ctx.waitUntil(cache.put(clave, resp.clone()));
      return resp;
    } catch (e) {
      return json({ error: "el SII no respondió" }, 502, h);
    }
  },
};
