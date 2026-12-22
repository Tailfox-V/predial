/* Selección de recintos cerrados en la cartografía WMS del SII. */
(() => {
  "use strict";

  const { mapa, api, llamar, comunasEnPunto, esc, $ } = window.Predial;
  const RADIOS = [0.001, 0.004, 0.016, 0.064, 0.256];
  const TAM = 768;
  const MAX_PREDIOS = 24;
  const RAD = Math.PI / 180;
  const areaFmt = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
  const areaTexto = (m2) => m2 >= 10000 ? `${areaFmt.format(m2 / 10000)} ha` : `${areaFmt.format(m2)} m²`;
  const predios = new Map();
  const panel = $("#panelPlano");
  const tituloEstado = $("#estadoPlano");
  const instrucciones = "Acércate al mapa y pulsa dentro de los predios.";
  let consulta = null, generandoKmz = false;
  let manual = null, ultimoCandidato = null, numeroManual = 0;
  const estiloPlano = { color: "#c8ff3c", weight: 2, fillOpacity: 0.22 };
  const edicion = $("#edicionPlano");
  const dibujar = $("#dibujarPlano");

  function mostrar(abierto) {
    panel.hidden = !abierto;
    $("#btnPlano").classList.toggle("activo", abierto);
    $("#btnPlano").setAttribute("aria-pressed", String(abierto));
    if (!abierto) {
      consulta?.abort();
      consulta = null;
      salirDibujo();
    }
    tituloEstado.textContent = instrucciones;
  }

  // El estilo «polygon» del SII rellena los lotes de gris RGB 170 y dibuja
  // sus deslindes en negro. Una celda que sale del recorte requiere otra imagen.
  function trazarRecinto(rgba, ancho, alto) {
    const n = ancho * alto;
    const paso = ancho + 1;
    const visitado = new Uint8Array(n);
    const cola = new Int32Array(n);
    const libre = (i) => rgba[4 * i + 3] > 245 &&
      Math.abs(rgba[4 * i] - 170) <= 12 &&
      Math.abs(rgba[4 * i + 1] - 170) <= 12 &&
      Math.abs(rgba[4 * i + 2] - 170) <= 12;
    const inicio = Math.floor(alto / 2) * ancho + Math.floor(ancho / 2);
    if (!libre(inicio)) return { borde: true };
    let ultimo = 1;
    cola[0] = inicio;
    visitado[inicio] = 1;
    for (let k = 0; k < ultimo; k++) {
      const i = cola[k], x = i % ancho, y = Math.floor(i / ancho);
      if (!x || !y || x === ancho - 1 || y === alto - 1) return { cortado: true };
      for (const j of [i - 1, i + 1, i - ancho, i + ancho]) {
        if (!visitado[j] && libre(j)) {
          visitado[j] = 1;
          cola[ultimo++] = j;
        }
      }
    }
    if (ultimo < 9) return { borde: true };

    // Cada arista lleva el recinto a su derecha. Conserva los anillos interiores.
    const aristas = new Map();
    const agregar = (v, d) => aristas.set(v, (aristas.get(v) || 0) | (1 << d));
    for (let k = 0; k < ultimo; k++) {
      const i = cola[k], v = i + Math.floor(i / ancho);
      if (!visitado[i - ancho]) agregar(v, 0);
      if (!visitado[i + 1]) agregar(v + 1, 1);
      if (!visitado[i + ancho]) agregar(v + paso + 1, 2);
      if (!visitado[i - 1]) agregar(v + paso, 3);
    }
    const saltos = [1, paso, -1, -paso];
    const coord = (v) => [v % paso, Math.floor(v / paso)];
    const anillos = [];
    while (aristas.size) {
      const [primero, mascara] = aristas.entries().next().value;
      let v = primero, d = [0, 1, 2, 3].find((j) => mascara & (1 << j));
      const anillo = [coord(v)];
      do {
        const restantes = aristas.get(v) & ~(1 << d);
        if (restantes) aristas.set(v, restantes);
        else aristas.delete(v);
        v += saltos[d];
        const salidas = aristas.get(v);
        const siguiente = [(d + 1) % 4, d, (d + 3) % 4].find((j) => salidas & (1 << j));
        if (v === primero || siguiente !== d) anillo.push(coord(v));
        if (v === primero) break;
        if (siguiente === undefined) throw new Error("El deslinde no forma un recinto cerrado.");
        d = siguiente;
      } while (true);
      const area = anillo.slice(1).reduce((s, [x, y], i) => s + anillo[i][0] * y - x * anillo[i][1], 0);
      anillos.push({ anillo, area });
    }
    const exterior = anillos.filter((a) => a.area > 0);
    if (exterior.length !== 1) throw new Error("El deslinde no se pudo reconstruir.");
    return { anillos: [exterior[0], ...anillos.filter((a) => a.area < 0)].map((a) => a.anillo) };
  }

  function superficie(anillos) {
    const areaAnillo = (anillo) => Math.abs(anillo.slice(1).reduce((s, [lon, lat], i) => {
      const [lon0, lat0] = anillo[i];
      return s + (lon - lon0) * RAD * (Math.sin(lat * RAD) + Math.sin(lat0 * RAD));
    }, 0)) * 6371008.8 ** 2 / 2;
    return areaAnillo(anillos[0]) - anillos.slice(1).reduce((s, a) => s + areaAnillo(a), 0);
  }

  async function detectar(lat, lon, layer, signal) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = TAM;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    for (const [nivel, dy] of RADIOS.entries()) {
      const r = await fetch(`${api}/deslindes?${new URLSearchParams({ lat, lon, layer, nivel })}`, { signal });
      if (!r.ok) throw new Error("No se pudo cargar el deslinde del SII. Vuelve a intentarlo.");
      const imagen = await createImageBitmap(await r.blob());
      try {
        if (imagen.width !== TAM || imagen.height !== TAM) throw new Error("La imagen del SII tiene un tamaño inesperado.");
        ctx.clearRect(0, 0, TAM, TAM);
        ctx.drawImage(imagen, 0, 0);
      } finally {
        imagen.close();
      }
      const trazo = trazarRecinto(ctx.getImageData(0, 0, TAM, TAM).data, TAM, TAM);
      if (trazo.cortado) continue;
      if (trazo.borde) throw new Error("Pulsa más al interior del predio, lejos de la línea divisoria.");
      const dx = dy / Math.cos(lat * RAD);
      return simplificarDeslinde(trazo.anillos, [TAM / 2 + 0.5, TAM / 2 + 0.5]).map((a) => a.map(([x, y]) => [
        lon + (2 * x / TAM - 1) * dx, lat + (1 - 2 * y / TAM) * dy,
      ]).reverse());
    }
    throw new Error("No se encontró un deslinde cerrado completo para este predio.");
  }

  function actualizar() {
    const total = [...predios.values()].reduce((s, p) => s + p.area, 0);
    $("#prediosPlano").innerHTML = [...predios].map(([id, p]) => `<li>
      <span><b>${esc(p.nombre || p.rol)}</b>${p.comuna ? ` · ${esc(p.comuna)}` : ""}<small>${areaTexto(p.area)}</small></span>
      <button type="button" data-quitar="${esc(id)}" aria-label="Quitar ${esc(p.nombre || p.rol)}">×</button>
      </li>`).join("");
    $("#superficiePlano").textContent = predios.size ? `Suma referencial · ${areaTexto(total)}` : "";
    for (const id of ["svgPlano", "gisPlano", "limpiarPlano"]) $(`#${id}`).disabled = !predios.size;
    $("#kmzPlano").disabled = !predios.size || generandoKmz;
    document.dispatchEvent(new Event("predial:poligonos"));
  }

  function quitar(id) {
    predios.get(id).capa.remove();
    predios.delete(id);
    actualizar();
  }

  function salirDibujo() {
    manual?.vista.remove();
    manual = null;
    edicion.hidden = true;
    dibujar.setAttribute("aria-pressed", "false");
  }

  function empezarDibujo() {
    if (manual) return;
    if (predios.size >= MAX_PREDIOS) {
      tituloEstado.textContent = `El plano admite hasta ${MAX_PREDIOS} predios.`;
      return;
    }
    consulta?.abort();
    consulta = null;
    manual = { vertices: [], vista: L.layerGroup().addTo(mapa) };
    edicion.hidden = false;
    dibujar.setAttribute("aria-pressed", "true");
    $("#rolPlano").value = ultimoCandidato?.rol || "";
    pintarBorrador();
  }

  function pintarBorrador() {
    const { vertices, vista } = manual;
    vista.clearLayers();
    const puntos = vertices.map(([lon, lat]) => [lat, lon]);
    if (puntos.length >= 3) {
      L.polygon(puntos, { ...estiloPlano, interactive: false, dashArray: "5 4" }).addTo(vista);
    } else if (puntos.length === 2) {
      L.polyline(puntos, { ...estiloPlano, interactive: false }).addTo(vista);
    }
    for (const punto of puntos) {
      L.circleMarker(punto, { radius: 4, color: "#c8ff3c", fillOpacity: 1, interactive: false }).addTo(vista);
    }
    $("#cerrarContorno").disabled = puntos.length < 3;
    $("#deshacerPlano").disabled = !puntos.length;
    tituloEstado.textContent = puntos.length < 3
      ? "Pulsa las esquinas del predio en orden. Agrega al menos tres vértices."
      : `${puntos.length} vértices. Sigue marcando esquinas o pulsa Cerrar contorno.`;
  }

  function areaFirmada(anillo) {
    return anillo.slice(1).reduce((area, [x, y], i) =>
      area + anillo[i][0] * y - x * anillo[i][1], 0) / 2;
  }

  function contienePunto(anillo, [x, y]) {
    let dentro = false;
    for (let i = 1; i < anillo.length; i++) {
      const [ax, ay] = anillo[i - 1], [bx, by] = anillo[i];
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) dentro = !dentro;
    }
    return dentro;
  }

  function simplificarAnillo(anillo, tolerancia) {
    const fin = anillo.length - 1;
    const [x0, y0] = anillo[0];
    let opuesto = 1, maxDist = 0;
    // Divide el anillo cerrado en dos arcos para que el primer segmento no sea degenerado.
    for (let i = 1; i < fin; i++) {
      const [x, y] = anillo[i];
      const dist = (x - x0) ** 2 + (y - y0) ** 2;
      if (dist > maxDist) { maxDist = dist; opuesto = i; }
    }
    const conservar = new Set([0, opuesto, fin]);
    const tramos = [[0, opuesto], [opuesto, fin]];
    while (tramos.length) {
      const [a, b] = tramos.pop();
      const [x, y] = anillo[a], [bx, by] = anillo[b];
      const dx = bx - x, dy = by - y, largo2 = dx ** 2 + dy ** 2;
      let distanciaMaxima = tolerancia ** 2, quiebre = -1;
      for (let i = a + 1; i < b; i++) {
        const px = anillo[i][0] - x, py = anillo[i][1] - y;
        const t = largo2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / largo2)) : 0;
        const distancia = (px - t * dx) ** 2 + (py - t * dy) ** 2;
        if (distancia > distanciaMaxima) { distanciaMaxima = distancia; quiebre = i; }
      }
      if (quiebre >= 0) {
        conservar.add(quiebre);
        tramos.push([a, quiebre], [quiebre, b]);
      }
    }
    return anillo.filter((_, i) => conservar.has(i));
  }

  function simplificarDeslinde(anillos, punto) {
    const salida = anillos.slice();
    const areas = anillos.map(areaFirmada);
    const areaNeta = Math.abs(areas.reduce((a, b) => a + b, 0));
    let margen = areaNeta * 0.02;
    for (const [i, anillo] of anillos.entries()) {
      // Amplitud ligada al tamaño del recinto, con un máximo de dos píxeles de la imagen fuente.
      const tolerancia = Math.min(2, Math.max(0.8, Math.sqrt(Math.abs(areas[i])) / 40));
      for (const factor of [1, 0.7, 0.5]) {
        const simple = simplificarAnillo(anillo, tolerancia * factor);
        if (simple.length < 4 || simple.length >= anillo.length) continue;
        const area = areaFirmada(simple);
        const diferencia = Math.abs(area - areas[i]);
        if (Math.sign(area) !== Math.sign(areas[i]) ||
            diferencia > Math.min(margen, Math.abs(areas[i]) * 0.02) ||
            !anilloSimple(simple) || contienePunto(simple, punto) !== (i === 0)) continue;
        const finales = simple.slice(1);
        const alteraAnillos = salida.some((otro, j) => {
          if (j === i) return false;
          if (otro.slice(1).some((b, k) => finales.some((d, l) =>
            segmentosSeCruzan(otro[k], b, simple[l], d)))) return true;
          if (!i) return !contienePunto(simple, otro[0]);
          if (!j) return !contienePunto(otro, simple[0]);
          return contienePunto(simple, otro[0]) || contienePunto(otro, simple[0]);
        });
        if (alteraAnillos) continue;
        salida[i] = simple;
        margen -= diferencia;
        break;
      }
    }
    return salida;
  }

  function segmentosSeCruzan(a, b, c, d) {
    const giro = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    const solapan = (i) => Math.max(Math.min(a[i], b[i]), Math.min(c[i], d[i])) <=
      Math.min(Math.max(a[i], b[i]), Math.max(c[i], d[i]));
    return solapan(0) && solapan(1) &&
      giro(a, b, c) * giro(a, b, d) <= 0 && giro(c, d, a) * giro(c, d, b) <= 0;
  }

  function anilloSimple(anillo) {
    const n = anillo.length - 1;
    for (let i = 0; i < n; i++) {
      const a = anillo[i], b = anillo[i + 1];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const c = anillo[j], d = anillo[j + 1];
        if (segmentosSeCruzan(a, b, c, d)) return false;
      }
    }
    return true;
  }

  function guardarContorno() {
    if (!manual || manual.vertices.length < 3) return;
    const vertices = manual.vertices;
    const anillo = [...vertices, vertices[0]];
    const area = superficie([anillo]);
    if (!anilloSimple(anillo) || !Number.isFinite(area) || area < 0.1) {
      tituloEstado.textContent = "Marca las esquinas en orden y evita cruzar los lados. Puedes deshacer el último vértice.";
      return;
    }
    const [lon0, lat0] = vertices[0];
    const orientacion = vertices.reduce((s, [x, y], i) =>
      s + (x - lon0) * (anillo[i + 1][1] - lat0) - (y - lat0) * (anillo[i + 1][0] - lon0), 0);
    if (orientacion < 0) anillo.reverse();
    const rol = $("#rolPlano").value.trim();
    const comuna = comunasEnPunto(lat0, lon0)[0];
    const numero = ++numeroManual;
    const nombre = rol || `Contorno ${numero}`;
    const geometry = { type: "Polygon", coordinates: [anillo] };
    const capa = L.geoJSON(geometry, { interactive: false, style: { ...estiloPlano, dashArray: "5 4" } }).addTo(mapa);
    predios.set(`manual/${numero}`, {
      rol: rol || null, nombre, comuna: comuna?.nombre || "", cod: comuna?.cod ?? null, area, geometry, capa,
      punto: vertices[0], manual: true,
    });
    ultimoCandidato = null;
    salirDibujo();
    actualizar();
    tituloEstado.textContent = `${nombre} agregado al plano.`;
  }

  async function seleccionarPredio({ lat, lng }) {
    if (consulta) return;
    if (!api) {
      tituloEstado.textContent = "Configura el intermediario del visor para consultar el SII.";
      return;
    }
    ultimoCandidato = null;
    const ctrl = new AbortController();
    consulta = ctrl;
    tituloEstado.textContent = "Buscando el rol y su deslinde…";
    const punto = { lat: lat.toFixed(6), lon: lng.toFixed(6) };
    try {
      for (const c of comunasEnPunto(lat, lng)) {
        const { predio } = await llamar("/predio", { cod: c.cod, layer: c.layer, ...punto }, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        if (!predio) continue;
        const rol = predio.rol || `${predio.manzana}-${predio.predio}`;
        const id = `${c.cod}/${rol}`;
        if (predios.has(id)) {
          quitar(id);
          tituloEstado.textContent = `Rol ${rol} quitado del plano.`;
          return;
        }
        if (predios.size >= MAX_PREDIOS) throw new Error(`El plano admite hasta ${MAX_PREDIOS} predios.`);
        ultimoCandidato = { rol };
        const coordinates = await detectar(+lat.toFixed(7), +lng.toFixed(7), c.layer, ctrl.signal);
        if (ctrl.signal.aborted) return;
        const geometry = { type: "Polygon", coordinates };
        const area = superficie(coordinates);
        if (!Number.isFinite(area) || area <= 0) throw new Error("No se pudo estimar la superficie.");
        const capa = L.geoJSON(geometry, { interactive: false, style: {
          color: "#c8ff3c", weight: 2, fillOpacity: 0.22,
        } }).addTo(mapa);
        predios.set(id, { rol, comuna: c.nombre, cod: c.cod, area, geometry, capa, punto: [lng, lat] });
        ultimoCandidato = null;
        actualizar();
        tituloEstado.textContent = `Rol ${rol} agregado. Pulsa otro predio para sumarlo.`;
        return;
      }
      tituloEstado.textContent = "El SII no devolvió un rol en ese punto.";
    } catch (error) {
      if (!ctrl.signal.aborted) tituloEstado.textContent = error.message.startsWith("http-")
        ? "La consulta al SII falló. Vuelve a intentarlo." : error.message;
      if (!ctrl.signal.aborted) tituloEstado.textContent += " También puedes usar Dibujar contorno.";
    } finally {
      if (consulta === ctrl) consulta = null;
    }
  }

  function descargar(ext, mime, contenido) {
    const url = URL.createObjectURL(new Blob([contenido], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `plano-predial.${ext}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportarGeoJSON() {
    const features = [...predios.values()].map((p) => ({
      type: "Feature", geometry: p.geometry, properties: {
        rol: p.rol, comuna: p.comuna, codigo_comuna: p.cod,
        superficie_referencial_m2: Math.round(p.area * 10) / 10, fuente: p.manual ? "Trazado manual" : "Cartografía WMS del SII",
      },
    }));
    descargar("geojson", "application/geo+json", JSON.stringify({ type: "FeatureCollection", features }, null, 2));
  }

  // Transversa de Mercator para WGS84, con meridiano central de la zona UTM.
  function coordenadasUTM([lon, lat], zona, sur) {
    const a = 6378137;
    const f = 1 / 298.257223563;
    const e2 = f * (2 - f);
    const ep2 = e2 / (1 - e2);
    const phi = lat * RAD;
    const sen = Math.sin(phi), cos = Math.cos(phi);
    const n = a / Math.sqrt(1 - e2 * sen ** 2);
    const t = Math.tan(phi) ** 2, c = ep2 * cos ** 2;
    const d = (lon - (zona * 6 - 183)) * RAD * cos;
    const m = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
      - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
      + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi)
      - 35 * e2 ** 3 / 3072 * Math.sin(6 * phi));
    const este = 500000 + 0.9996 * n * (d + (1 - t + c) * d ** 3 / 6
      + (5 - 18 * t + t ** 2 + 72 * c - 58 * ep2) * d ** 5 / 120);
    const norte = (sur ? 10000000 : 0) + 0.9996 * (m + n * Math.tan(phi) * (d ** 2 / 2
      + (5 - t + 9 * c + 4 * c ** 2) * d ** 4 / 24
      + (61 - 58 * t + t ** 2 + 600 * c - 330 * ep2) * d ** 6 / 720));
    return [este, norte];
  }

  async function exportarKMZ() {
    if (!predios.size || generandoKmz) return;
    generandoKmz = true;
    actualizar();
    try {
      const filas = [["Predio", "Rol", "Comuna", "Anillo", "Vértice", "Este_m", "Norte_m", "Zona_UTM", "EPSG"]];
      const marcas = [...predios.values()].map((p, indice) => {
        const [lon, lat] = p.punto;
        const zona = Math.min(60, Math.floor((lon + 180) / 6) + 1);
        const sur = lat < 0, huso = `${zona}${sur ? "S" : "N"}`;
        const epsg = (sur ? 32700 : 32600) + zona;
        const nombre = p.nombre || p.rol;
        const anillos = p.geometry.coordinates.map((anillo, i) => {
          for (const [j, punto] of anillo.slice(0, -1).entries()) {
            const [este, norte] = coordenadasUTM(punto, zona, sur);
            filas.push([indice + 1, p.rol || "", p.comuna, i + 1, j + 1,
              este.toFixed(2), norte.toFixed(2), huso, epsg]);
          }
          const etiqueta = i ? "innerBoundaryIs" : "outerBoundaryIs";
          return `<${etiqueta}><LinearRing><coordinates>${anillo.map(([x, y]) => `${x},${y},0`).join(" ")}</coordinates></LinearRing></${etiqueta}>`;
        });
        const [este, norte] = coordenadasUTM(p.geometry.coordinates[0][0], zona, sur);
        return `<Placemark><name>${esc(nombre)}</name><styleUrl>#predio</styleUrl>
          <description>${esc(`${p.comuna || ""} · Superficie referencial: ${areaTexto(p.area)} · WGS 84 / UTM ${huso} (EPSG:${epsg}) · Primer vértice: E ${este.toFixed(2)} m, N ${norte.toFixed(2)} m · Todos los vértices: vertices-utm.csv dentro del KMZ.`)}</description>
          <Polygon>${anillos.join("")}</Polygon></Placemark>`;
      });
      const kml = `<?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Plano predial referencial</name>
        <Style id="predio"><LineStyle><color>ff47883c</color><width>2</width></LineStyle>
        <PolyStyle><color>5547883c</color></PolyStyle></Style>${marcas.join("")}</Document></kml>`;
      const csv = filas.map((fila) => fila.map((v) => {
        const texto = String(v);
        return /[",\r\n]/.test(texto) ? '"' + texto.replaceAll('"', '""') + '"' : texto;
      }).join(",")).join("\r\n");
      const zip = new JSZip();
      zip.file("doc.kml", kml);
      zip.file("vertices-utm.csv", "\uFEFF" + csv);
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
      descargar("kmz", "application/vnd.google-earth.kmz", bytes);
      tituloEstado.textContent = "KMZ exportado con la tabla de vértices UTM.";
    } catch {
      tituloEstado.textContent = "No se pudo exportar el KMZ. Vuelve a intentarlo.";
    } finally {
      generandoKmz = false;
      actualizar();
    }
  }

  function exportarPlano() {
    const lista = [...predios.values()];
    const ancho = 1122, alto = 794, margen = 32, mapaAncho = 722, mapaAlto = 638;
    const [lon0, lat0] = lista[0].punto;
    const metros = ([lon, lat]) => [
      (lon - lon0) * RAD * 6371008.8 * Math.cos(lat0 * RAD), (lat0 - lat) * RAD * 6371008.8,
    ];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of lista) for (const a of p.geometry.coordinates) for (const punto of a) {
      const [x, y] = metros(punto);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const escala = Math.min((mapaAncho - 72) / (x1 - x0), (mapaAlto - 92) / (y1 - y0));
    const proyectar = (p) => {
      const [x, y] = metros(p);
      return [margen + mapaAncho / 2 + (x - (x0 + x1) / 2) * escala,
        84 + mapaAlto / 2 + (y - (y0 + y1) / 2) * escala];
    };
    const formas = lista.map((p) => p.geometry.coordinates.map((a) =>
      "M" + a.map((pt) => proyectar(pt).map((v) => v.toFixed(2)).join(",")).join("L") + "Z").join(" "));
    const total = lista.reduce((s, p) => s + p.area, 0);
    const maxBarra = 155 / escala;
    const unidad = 10 ** Math.floor(Math.log10(maxBarra));
    const barra = ([5, 2, 1].find((v) => v * unidad <= maxBarra) || 1) * unidad;
    const deslindes = formas.map((d) => `<path d="${d}" fill="#bce7cf" fill-rule="evenodd" stroke="#256448" stroke-width="1.5"/>`).join("");
    const etiquetas = lista.map((p, i) => {
      const [x, y] = proyectar(p.punto);
      return `<g><circle cx="${x}" cy="${y}" r="10" fill="#194d37"/><text x="${x}" y="${y + 4}" text-anchor="middle" fill="white" font-size="10">${i + 1}</text></g>`;
    }).join("");
    const filas = lista.map((p, i) => `<text x="782" y="${145 + i * 22}" font-size="12">${i + 1}. ${esc(p.nombre || p.rol)}${p.comuna ? ` · ${esc(p.comuna)}` : ""}${p.manual ? " (manual)" : ""}</text>
      <text x="1088" y="${145 + i * 22}" text-anchor="end" font-size="12">${areaTexto(p.area)}</text>`).join("");
    descargar("svg", "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 ${ancho} ${alto}">
      <title>Plano predial referencial</title><rect width="100%" height="100%" fill="white"/>
      <g font-family="Arial, sans-serif" fill="#182d25">
        <text x="32" y="53" font-size="30" font-weight="700">Plano predial referencial</text>
        <rect x="${margen}" y="84" width="${mapaAncho}" height="${mapaAlto}" fill="#f6faf8" stroke="#9eafa6"/>
        ${deslindes}${etiquetas}
        <text x="720" y="116" text-anchor="middle" font-size="14">N</text><path d="M720 121l-7 18h14z" fill="#182d25"/>
        <path d="M53 686v6h${barra * escala}v-6" fill="none" stroke="#182d25" stroke-width="2"/>
        <text x="53" y="677" font-size="12">${areaFmt.format(barra)} m aprox.</text>
        <text x="782" y="110" font-size="17" font-weight="700">Predios seleccionados</text>${filas}
        <text x="782" y="703" font-size="16" font-weight="700">Suma referencial · ${areaTexto(total)}</text>
        <text x="32" y="757" font-size="13">Contornos y superficies referenciales · ${lista.some((p) => p.manual) ? "Incluye trazados manuales." : "Fuente: cartografía WMS del SII."}</text>
      </g></svg>`);
  }

  $("#btnPlano").addEventListener("click", () => mostrar(panel.hidden));
  $("#cerrarPlano").addEventListener("click", () => mostrar(false));
  $("#prediosPlano").addEventListener("click", (e) => {
    const boton = e.target.closest("[data-quitar]");
    if (boton) quitar(boton.dataset.quitar);
  });
  $("#limpiarPlano").addEventListener("click", () => {
    consulta?.abort();
    consulta = null;
    for (const p of predios.values()) p.capa.remove();
    predios.clear();
    actualizar();
    tituloEstado.textContent = instrucciones;
  });
  dibujar.addEventListener("click", empezarDibujo);
  $("#deshacerPlano").addEventListener("click", () => {
    manual.vertices.pop();
    pintarBorrador();
  });
  $("#cerrarContorno").addEventListener("click", guardarContorno);
  $("#cancelarContorno").addEventListener("click", () => {
    salirDibujo();
    tituloEstado.textContent = instrucciones;
  });
  $("#svgPlano").addEventListener("click", exportarPlano);
  $("#kmzPlano").addEventListener("click", exportarKMZ);
  $("#gisPlano").addEventListener("click", exportarGeoJSON);
  window.PlanoPredial = {
    cancelarConsulta() { consulta?.abort(); consulta = null; },
    poligonos() { return [...predios].map(([id,p]) => ({id:"plano/"+id,nombre:p.nombre||p.rol,f:{type:"Feature",properties:{name:p.nombre||p.rol},geometry:p.geometry}})); },
    geometria() { return [...predios.values()].map(p => ({type:"Feature", properties:{name:p.nombre || p.rol}, geometry:p.geometry})); },
    seleccionar(latlng, soloManual = false) {
      if (panel.hidden || (soloManual && !manual)) return false;
      if (manual) {
        const punto = [latlng.lng, latlng.lat];
        const repetido = manual.vertices.findIndex(([lon, lat]) => lon === punto[0] && lat === punto[1]);
        if (repetido === 0 && manual.vertices.length >= 3) guardarContorno();
        else if (repetido < 0) {
          manual.vertices.push(punto);
          pintarBorrador();
        }
      } else seleccionarPredio(latlng);
      return true;
    },
  };
})();

