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
  let consulta = null;

  function mostrar(abierto) {
    panel.hidden = !abierto;
    $("#btnPlano").classList.toggle("activo", abierto);
    $("#btnPlano").setAttribute("aria-pressed", String(abierto));
    if (!abierto) {
      consulta?.abort();
      consulta = null;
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
      return trazo.anillos.map((a) => a.map(([x, y]) => [
        lon + (2 * x / TAM - 1) * dx, lat + (1 - 2 * y / TAM) * dy,
      ]).reverse());
    }
    throw new Error("No se encontró un deslinde cerrado completo para este predio.");
  }

  function actualizar() {
    const total = [...predios.values()].reduce((s, p) => s + p.area, 0);
    $("#prediosPlano").innerHTML = [...predios].map(([id, p]) => `<li>
      <span><b>${esc(p.rol)}</b> · ${esc(p.comuna)}<small>${areaTexto(p.area)}</small></span>
      <button type="button" data-quitar="${esc(id)}" aria-label="Quitar rol ${esc(p.rol)}">×</button>
      </li>`).join("");
    $("#superficiePlano").textContent = predios.size ? `Suma referencial · ${areaTexto(total)}` : "";
    for (const id of ["svgPlano", "gisPlano", "limpiarPlano"]) $(`#${id}`).disabled = !predios.size;
  }

  function quitar(id) {
    predios.get(id).capa.remove();
    predios.delete(id);
    actualizar();
  }

  async function seleccionarPredio({ lat, lng }) {
    if (consulta) return;
    if (!api) {
      tituloEstado.textContent = "Configura el intermediario del visor para consultar el SII.";
      return;
    }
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
        const coordinates = await detectar(+lat.toFixed(7), +lng.toFixed(7), c.layer, ctrl.signal);
        if (ctrl.signal.aborted) return;
        const geometry = { type: "Polygon", coordinates };
        const area = superficie(coordinates);
        if (!Number.isFinite(area) || area <= 0) throw new Error("No se pudo estimar la superficie.");
        const capa = L.geoJSON(geometry, { interactive: false, style: {
          color: "#c8ff3c", weight: 2, fillOpacity: 0.22,
        } }).addTo(mapa);
        predios.set(id, { rol, comuna: c.nombre, cod: c.cod, area, geometry, capa, punto: [lng, lat] });
        actualizar();
        tituloEstado.textContent = `Rol ${rol} agregado. Pulsa otro predio para sumarlo.`;
        return;
      }
      tituloEstado.textContent = "El SII no devolvió un rol en ese punto.";
    } catch (error) {
      if (!ctrl.signal.aborted) tituloEstado.textContent = error.message.startsWith("http-")
        ? "La consulta al SII falló. Vuelve a intentarlo." : error.message;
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
        superficie_referencial_m2: Math.round(p.area * 10) / 10, fuente: "Cartografía WMS del SII",
      },
    }));
    descargar("geojson", "application/geo+json", JSON.stringify({ type: "FeatureCollection", features }, null, 2));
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
    const filas = lista.map((p, i) => `<text x="782" y="${145 + i * 22}" font-size="12">${i + 1}. ${esc(p.rol)} · ${esc(p.comuna)}</text>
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
        <text x="32" y="757" font-size="13">Fuente: cartografía WMS del SII · Contornos y superficies estimados a partir de la imagen.</text>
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
  $("#svgPlano").addEventListener("click", exportarPlano);
  $("#gisPlano").addEventListener("click", exportarGeoJSON);
  window.PlanoPredial = {
    seleccionar(latlng) {
      if (panel.hidden) return false;
      seleccionarPredio(latlng);
      return true;
    },
  };
})();
