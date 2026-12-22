/* Capa de capacidad de uso de suelos: servicio público oficial CIREN/IDE MINAGRI.
   La visualización usa imágenes transparentes del MapServer; las consultas y la
   descarga usan los polígonos originales del mismo servicio, sin reprocesarlos. */
(() => {
  "use strict";
  const P = window.Predial;
  if (!P || !window.L) return;
  const { mapa, $, esc } = P;
  const URL_CIREN = "https://esri.ciren.cl/server/rest/services/IDEMINAGRI/SUELOS_AGROLOGICOS/MapServer";
  const regiones = [
    ["Atacama", 2023], ["Coquimbo", 2022], ["Valparaíso", 2025],
    ["Metropolitana", 2024], ["O'Higgins", 2023], ["Maule", 2011],
    ["Ñuble", 2014], ["Biobío", 2014], ["Araucanía", 2013],
    ["Los Ríos", 2017], ["Los Lagos", 2020], ["Aysén", 2019],
    ["Magallanes", 2023], ["Isla de Pascua", 2013]
  ];
  const clases = [
    ["I", "#006837"], ["II", "#67bd64"], ["III", "#d8ed8c"],
    ["IV", "#ffff33"], ["V", "#ffffbf"], ["VI", "#fcad62"],
    ["VII", "#f26d44"], ["VIII", "#de78b0"], ["N.C.", "#ffffff"]
  ];
  const boton = $("#btnSuelos"), panel = $("#suelosOpciones"), region = $("#suelosRegion"),
    opacidad = $("#suelosOpacidad"), consultar = $("#suelosConsulta"), descargar = $("#suelosExportar"),
    estado = $("#suelosEstado");
  if (!boton || !panel) return;
  const option = (label, value) => {
    const o = document.createElement("option"); o.value = value; o.textContent = label; region.append(o);
  };
  option("Todas las regiones disponibles", "all");
  regiones.forEach(([nombre, anio], id) => option(nombre + " · " + anio, String(id)));
  for (const [nombre, color] of clases) {
    const span = document.createElement("span"), i = document.createElement("i");
    i.style.backgroundColor = color; span.append(i, nombre); $("#suelosLeyenda").append(span);
  }
  let activa = false, capa = null, consulta = null, descarga = null, popup = null;
  const ids = () => region.value === "all" ? regiones.map((_, i) => i).join(",") : region.value;
  const decir = texto => { estado.textContent = texto; };
  const actualizarEstado = () => {
    if (!activa || descarga) return;
    descargar.disabled = region.value === "all";
    decir(mapa.getZoom() < 5 ? "Acércate para visualizar la capa de suelos."
      : region.value === "all" ? "Capa nacional. Elige una región para descargar sus polígonos."
      : "CIREN " + regiones[Number(region.value)][1] + " · La descarga incluye los polígonos completos que intersectan la vista.");
  };
  const CapaSuelos = L.TileLayer.extend({
    getTileUrl(t) {
      const ts = this.getTileSize(), nw = t.scaleBy(ts), se = nw.add(ts);
      const a = L.CRS.EPSG3857.project(this._map.unproject(nw, t.z));
      const b = L.CRS.EPSG3857.project(this._map.unproject(se, t.z));
      const params = new URLSearchParams({
        bbox: [a.x, b.y, b.x, a.y].join(","), bboxSR: "3857", imageSR: "3857",
        size: ts.x + "," + ts.y, layers: "show:" + this.options.ids, transparent: "true",
        format: "png32", f: "image"
      });
      return URL_CIREN + "/export?" + params;
    }
  });
  function cerrarConsulta() {
    consulta?.abort(); consulta = null;
    if (popup) { mapa.closePopup(popup); popup = null; }
  }
  function cancelarDescarga() {
    descarga?.abort(); descarga = null; descargar.disabled = region.value === "all";
  }
  function refrescarCapa() {
    cerrarConsulta(); cancelarDescarga();
    if (capa) { mapa.removeLayer(capa); capa = null; }
    if (activa) {
      capa = new CapaSuelos("", {
        ids: ids(), opacity: Number(opacidad.value) / 100, minZoom: 5, maxZoom: 20,
        zIndex: 3, updateWhenIdle: true, keepBuffer: 1, noWrap: true,
        attribution: '<a href="' + URL_CIREN + '" target="_blank" rel="noopener">Suelos: CIREN / IDE MINAGRI</a>'
      });
      capa.on("tileerror", () => {
        if (activa && !descarga) decir("No se pudo cargar parte de la cartografía CIREN. Intenta acercarte o mover el mapa.");
      });
      capa.addTo(mapa);
    }
    actualizarEstado();
  }
  boton.addEventListener("click", () => {
    activa = !activa;
    boton.setAttribute("aria-pressed", String(activa)); panel.hidden = !activa;
    if (!activa) consultar.checked = false;
    refrescarCapa();
  });
  region.addEventListener("change", refrescarCapa);
  opacidad.addEventListener("input", () => {
    $("#suelosPorcentaje").textContent = opacidad.value + "%";
    if (capa) capa.setOpacity(Number(opacidad.value) / 100);
  });
  consultar.addEventListener("change", () => {
    if (!consultar.checked) cerrarConsulta();
    actualizarEstado();
    if (consultar.checked) decir("Pulsa sobre un suelo. El dibujo UTM y el plano predial tienen prioridad.");
  });
  mapa.on("zoomend", actualizarEstado);

  async function json(endpoint, params, signal) {
    const response = await fetch(URL_CIREN + endpoint + "?" + new URLSearchParams(params), { signal });
    if (!response.ok) throw Error("HTTP " + response.status);
    const data = await response.json();
    if (data.error) throw Error(data.error.message || "Error en CIREN");
    return data;
  }
  function bounds() {
    const b = mapa.getBounds();
    return [Math.max(-180,b.getWest()), Math.max(-90,b.getSouth()),
      Math.min(180,b.getEast()), Math.min(90,b.getNorth())].join(",");
  }
  function claseDe(a) {
    const key = Object.keys(a || {}).find(k => k.toLowerCase() === "textcaus" || /capacidad de uso/i.test(k));
    return key ? a[key] : null;
  }
  function clic(p) {
    if (!activa || !consultar.checked) return false;
    cerrarConsulta();
    const c = new AbortController(); consulta = c;
    popup = L.popup().setLatLng(p).setContent("Consultando CIREN…").openOn(mapa);
    const size = mapa.getSize();
    const timer = setTimeout(() => c.abort(), 20000);
    json("/identify", {
      f: "json", geometry: p.lng + "," + p.lat, geometryType: "esriGeometryPoint",
      sr: "4326", layers: "all:" + ids(), tolerance: "0",
      mapExtent: bounds(), imageDisplay: size.x + "," + size.y + ",96",
      returnGeometry: "false", returnFieldName: "true"
    }, c.signal).then(data => {
      if (consulta !== c || !popup) return;
      const resultados = data.results || [];
      if (!resultados.length) popup.setContent("Sin polígonos de suelo CIREN en este punto.");
      else popup.setContent(resultados.map(r => {
        const reg = regiones[Number(r.layerId)];
        return "<div><strong>Capacidad de uso: " + esc(claseDe(r.attributes) || "No informada") +
          "</strong><br>" + esc(reg ? reg[0] + " · CIREN " + reg[1] : r.layerName) + "</div>";
      }).join("<hr>"));
    }).catch(e => {
      if (consulta === c && popup) popup.setContent(e.name === "AbortError" ? "La consulta CIREN superó el tiempo de espera." : "No se pudo consultar CIREN.");
    }).finally(() => { clearTimeout(timer); if (consulta === c) consulta = null; });
    return true;
  }
  // Consultas vectoriales por extensión, usadas por el cortador. Sin simplificación.
  async function obtenerPoligonos(id, extension, signal, progreso = () => {}) {
    if (!Number.isInteger(id) || !regiones[id]) throw Error("Región CIREN inválida.");
    const endpoint = "/" + id + "/query";
    const listado = await json(endpoint, { f: "json", where: "1=1", returnIdsOnly: "true",
      geometry: extension.join(","), geometryType: "esriGeometryEnvelope", inSR: "4326",
      spatialRel: "esriSpatialRelIntersects" }, signal);
    if (!Array.isArray(listado.objectIds) && listado.objectIds !== null) throw Error("Respuesta CIREN inesperada.");
    const ids = [...new Set(listado.objectIds || [])];
    if (ids.length > 2000) throw Error("El polígono abarca más de 2.000 zonas en " + regiones[id][0] + ". Reduce el contorno.");
    const features = [];
    for (let i = 0; i < ids.length; i += 60) {
      const lote = ids.slice(i,i+60); progreso(regiones[id][0],i,ids.length);
      const data = await json(endpoint, { f: "geojson", objectIds: lote.join(","), outFields: "*",
        returnGeometry: "true", outSR: "4326" }, signal);
      if (data.type !== "FeatureCollection" || !Array.isArray(data.features) ||
          data.exceededTransferLimit || data.features.length !== lote.length) throw Error("Respuesta vectorial CIREN incompleta.");
      for (const f of data.features) {
        if (!f.geometry || !["Polygon","MultiPolygon"].includes(f.geometry.type)) throw Error("Geometría CIREN incompleta o inválida.");
        features.push({ ...f, properties: { ...f.properties, clase_ciren: claseDe(f.properties),
          region_ciren: regiones[id][0], anio_ciren: regiones[id][1] } });
      }
    }
    return features;
  }
  window.SuelosCiren = { clic, obtenerPoligonos, regiones, clases, regionSeleccionada: () => region.value };

  // Exportación de polígonos originales (no una captura del mapa).
  descargar.addEventListener("click", async () => {
    if (!activa || region.value === "all" || descarga) return;
    if (mapa.getZoom() < 9) { decir("Acércate a la zona de interés antes de descargar."); return; }
    const id = Number(region.value), reg = regiones[id], c = new AbortController();
    const extension = bounds();
    descarga = c; descargar.disabled = true;
    const timer = setTimeout(() => c.abort(), 90000);
    const endpoint = "/" + id + "/query";
    try {
      decir("Consultando polígonos en la vista…");
      const listing = await json(endpoint, { f: "json", where: "1=1", returnIdsOnly: "true",
        geometry: extension, geometryType: "esriGeometryEnvelope", inSR: "4326",
        spatialRel: "esriSpatialRelIntersects" }, c.signal);
      const objetos = [...new Set(listing.objectIds || [])];
      if (!objetos.length) { decir("No hay polígonos CIREN en esta vista y región."); return; }
      if (objetos.length > 2000) { decir("Hay más de 2.000 polígonos. Acércate a una zona más pequeña."); return; }
      const features = [];
      for (let i = 0; i < objetos.length; i += 100) {
        const lote = objetos.slice(i, i + 100);
        decir("Descargando " + i + " de " + objetos.length + " polígonos…");
        const data = await json(endpoint, { f: "geojson", objectIds: lote.join(","),
          outFields: "*", returnGeometry: "true", outSR: "4326" }, c.signal);
        if (data.type !== "FeatureCollection" || !Array.isArray(data.features) ||
          data.exceededTransferLimit || data.features.length !== lote.length) throw Error("Respuesta vectorial incompleta.");
        features.push(...data.features);
      }
      if (descarga !== c || c.signal.aborted) return;
      const fc = { type: "FeatureCollection", features, source: URL_CIREN + "/" + id,
        region: reg[0], year: reg[1] };
      const url = URL.createObjectURL(new Blob([JSON.stringify(fc)], { type: "application/geo+json" }));
      const a = document.createElement("a"); a.href = url;
      a.download = "suelos-ciren-" + reg[0].normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/gi,"-").toLowerCase() + "-" + reg[1] + ".geojson";
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      decir("Descargados " + features.length + " polígonos · WGS84 (EPSG:4326).");
    } catch (e) {
      if (descarga === c) decir(e.name === "AbortError" ? "La descarga superó el tiempo de espera. Reduce el área de la vista." : "No se pudo descargar CIREN: " + e.message);
    } finally {
      clearTimeout(timer);
      if (descarga === c) { descarga = null; descargar.disabled = region.value === "all"; }
    }
  });
})();
