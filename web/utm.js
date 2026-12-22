/* Espacio de trabajo topográfico: WGS84 / UTM, sin consultas catastrales. */
(() => {
  "use strict";
  const P = window.Predial, { mapa, $ } = P;
  const dock = document.createElement("div");
  dock.id = "utmDock";
  dock.innerHTML = '<output id="utmRead">UTM 19S</output><button id="utmSii" aria-pressed="true">SII visible</button><button id="utmRol" aria-pressed="true">Consulta rol</button><button id="utmOpen" aria-pressed="false">Dibujo UTM</button>';
  const panel = document.createElement("aside");
  panel.id = "utmPanel"; panel.hidden = true;
  panel.innerHTML = `<header><strong>Trabajo topográfico UTM</strong><button id="utmClose" aria-label="Cerrar">×</button></header>
    <section><label for="utmZone">Sistema WGS84 (metros)</label><select id="utmZone"><option value="19">19 Sur · EPSG:32719</option><option value="18">18 Sur · EPSG:32718</option><option value="17">17 Sur · EPSG:32717</option><option value="12">12 Sur · EPSG:32712</option></select>
    <div class="utm-row"><button id="utmNav" aria-pressed="true">Navegar</button><button id="utmPoint">Punto</button><button id="utmLine">Línea</button><button id="utmPoly">Polígono</button><button id="utmRoute" aria-pressed="false">Ruta vial</button></div>
    <p id="utmStatus" role="status">Elige una herramienta de dibujo.</p>
    <label for="utmName">Nombre</label><input id="utmName" placeholder="PR1 / Contorno / Canal">
    <div class="utm-row"><input id="utmE" type="number" step="0.01" placeholder="Este (m)" aria-label="Este UTM"><input id="utmN" type="number" step="0.01" placeholder="Norte (m)" aria-label="Norte UTM"></div>
    <div class="utm-row"><button id="utmAdd">Agregar vértice UTM</button><button id="utmGo">Ir a coordenada</button></div>
    <div class="utm-row"><button id="utmUndo" disabled>Deshacer</button><button id="utmFinish" disabled>Terminar</button><button id="utmCancel">Cancelar</button></div></section>
    <section id="utmRoutePanel" hidden></section>
    <section id="utmEditor" hidden>
      <header><strong>Editar elemento</strong><button id="utmEditCancel" type="button">Cancelar</button></header>
      <p id="utmEditHint" role="status">Arrastra un vértice o selecciónalo en la lista.</p>
      <label for="utmEditName">Nombre</label><input id="utmEditName">
      <label for="utmEditVertex">Vértice seleccionado</label><select id="utmEditVertex"></select>
      <div class="utm-row"><input id="utmEditE" type="number" step="0.01" placeholder="Este (m)" aria-label="Este del vértice"><input id="utmEditN" type="number" step="0.01" placeholder="Norte (m)" aria-label="Norte del vértice"></div>
      <div class="utm-row"><button id="utmEditApply">Aplicar E/N</button><button id="utmEditInsert" aria-pressed="false">Insertar vértice</button><button id="utmEditRemove">Eliminar vértice</button></div>
      <p id="utmEditMeasure"></p><div class="utm-row"><button id="utmEditSave">Guardar cambios</button><button id="utmEditDelete">Eliminar elemento</button></div>
    </section>
    <section><label>Capas superpuestas (independientes del SII)</label><div class="utm-row"><button id="utmImport">Añadir KML/KMZ/GeoJSON</button><input id="utmFiles" type="file" multiple accept=".kml,.kmz,.geojson,.json" hidden></div>
    <details><summary>Añadir imagen con extensión UTM</summary><p>PNG/JPG orientado al norte, sin rotación. Indica las esquinas en el huso elegido.</p><input id="utmImage" type="file" accept="image/png,image/jpeg,image/webp"><div class="utm-row"><input id="utmMinE" type="number" placeholder="E mínimo"><input id="utmMinN" type="number" placeholder="N mínimo"><input id="utmMaxE" type="number" placeholder="E máximo"><input id="utmMaxN" type="number" placeholder="N máximo"></div><button id="utmImgAdd">Superponer imagen</button></details>
    <div id="utmLayers"></div></section>
    <section><label>Elementos dibujados</label><div id="utmObjects"></div><button id="utmCorteSuelos" type="button">Cortar por clase de suelo CIREN</button><div class="utm-row"><button id="utmCsv">CSV UTM</button><button id="utmDxf">DXF UTM</button><button id="utmKmz">KMZ + UTM</button><button id="utmPrint">Imprimir plano</button></div>
    <details id="utmPrintSettings"><summary>Configurar impresión cartográfica</summary>
      <label for="utmPrintTitle">Título del plano</label><input id="utmPrintTitle" value="Plano de ubicación" maxlength="100">
      <div class="utm-row"><label for="utmPrintPaper">Papel</label><select id="utmPrintPaper"><option value="A4">A4 horizontal</option><option value="A3">A3 horizontal</option></select></div>
      <div class="utm-row"><label for="utmPrintExtent">Extensión</label><select id="utmPrintExtent"><option value="elements">Ajustar a elementos</option><option value="view">Vista actual</option></select></div>
      <label><input type="checkbox" id="utmPrintSatellite" checked> Imagen satelital</label>
      <label><input type="checkbox" id="utmPrintGrid" checked> Coordenadas en marco UTM</label>
      <label for="utmPrintDetail">Recuadro de detalle (opcional)</label><select id="utmPrintDetail"><option value="-1">Sin detalle</option></select>
    </details></section>`;
  document.body.append(dock,panel);
  if (typeof proj4 !== "function") { $("#utmStatus").textContent = "No se pudo cargar la biblioteca de proyección UTM."; }
  const zone = () => +$("#utmZone").value;
  const crs = () => "+proj=utm +zone=" + zone() + " +south +datum=WGS84 +units=m +no_defs";
  const xy = c => proj4("EPSG:4326", crs(), c);
  const ll = c => proj4(crs(), "EPSG:4326", c);
  const say = text => { $("#utmStatus").textContent = text; };
  const fmt = n => n.toFixed(2);
  const features = [], overlays = [];
  const corteIds = new WeakMap(); let corteSeq = 0;
  function corteId(o){if(!corteIds.has(o))corteIds.set(o,++corteSeq);return corteIds.get(o);}
  function colorCorte(f){const color=f.properties?.color_ciren;return typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)?color:null;}
  let mode = "nav", vertices = [], edit = null;
  const draft = L.layerGroup().addTo(mapa);
  const editLayer = L.layerGroup().addTo(mapa);
  mapa.createPane("utmRaster").style.zIndex = 350;
  mapa.getPane("utmRaster").style.pointerEvents = "none";
  const style = {color:"#24d5ff",weight:2.5,fillOpacity:.14,interactive:false};
  const btn = (id, value) => $(id).setAttribute("aria-pressed", String(value));
  function show(open) { if (!open && !setMode("nav")) return; panel.hidden = !open; btn("#utmOpen",open); }
  function rol(on) { P.fijarConsultaRol(on); btn("#utmRol",on); $("#utmRol").textContent = on ? "Consulta rol" : "Rol desactivado"; }
  $("#utmSii").onclick = () => { const on = !P.estado.siiVisible; P.fijarSII(on); btn("#utmSii",on); $("#utmSii").textContent = on ? "SII visible" : "SII oculto"; };
  $("#utmRol").onclick = () => { if (!P.estado.consultaRol && (mode !== "nav" || edit) && !setMode("nav")) return; rol(!P.estado.consultaRol); };
  $("#utmOpen").onclick = () => { show(panel.hidden); if (!panel.hidden) rol(false); };
  $("#utmClose").onclick = () => show(false);
  function setMode(next) {
    if(edit && !confirm("¿Descartar la edición sin guardar?")) return false;
    if(edit) endEdit();
    if(vertices.length && !confirm("¿Descartar los vértices sin terminar?")) return false;
    vertices=[]; mode=next; draft.clearLayers();
    window.RutasPredial?.active(next==="route");
    if(next!=="nav") rol(false);
    document.body.classList.toggle("utm-drawing",next!=="nav");
    for(const [id,m] of [["#utmNav","nav"],["#utmPoint","point"],["#utmLine","line"],["#utmPoly","poly"],["#utmRoute","route"]]) btn(id,m===mode);
    updateDraft(); return true;
  }
  for(const [id,m] of [["#utmNav","nav"],["#utmPoint","point"],["#utmLine","line"],["#utmPoly","poly"],["#utmRoute","route"]]) $(id).onclick=()=>setMode(m);
  function updateDraft(){
    draft.clearLayers();
    const pts=vertices.map(([x,y])=>[y,x]);
    if(pts.length>1) (mode==="poly"&&pts.length>2?L.polygon(pts,style):L.polyline(pts,style)).addTo(draft);
    for(const p of pts)L.circleMarker(p,{...style,radius:4,fillOpacity:1}).addTo(draft);
    $("#utmUndo").disabled=!pts.length;
    $("#utmFinish").disabled=mode==="nav"||mode==="route"||pts.length<(mode==="poly"?3:mode==="line"?2:1);
    say(mode==="route"?"Selecciona origen, destino o parada; marca en el mapa o introduce E/N.":mode==="nav"?"Navegación libre. Activa Consulta rol si la necesitas.":mode==="point"?"Pulsa en el mapa o introduce E/N.":pts.length+" vértices · pulsa el mapa o agrega coordenadas UTM.");
  }
  function validInput(e,n){if(!Number.isFinite(e)||!Number.isFinite(n)||e<100000||e>900000||n<0||n>10000000) throw Error("Coordenadas UTM inválidas."); return ll([e,n]);}
  function coordInput(){if(!$("#utmE").value.trim()||!$("#utmN").value.trim())throw Error("Completa Este y Norte.");return validInput(+$("#utmE").value,+$("#utmN").value);}
  function add(c){if(mode==="route"){window.RutasPredial?.pick(c);return;}if(edit){say("Termina la edición activa primero.");return;}if(c[1]>0||c[1]<-80){say("Punto fuera de UTM Sur.");return;}if(mode==="nav") {say("Selecciona Punto, Línea o Polígono.");return;} if(vertices.some(v=>v[0]===c[0]&&v[1]===c[1]))return; vertices.push(c);if(mode==="point") finish();else updateDraft();}
  function geometryOf(type, pts) {
    return type==="point"?{type:"Point",coordinates:pts[0].slice()}:type==="line"?{type:"LineString",coordinates:pts.map(p=>p.slice())}:{type:"Polygon",coordinates:[[...pts.map(p=>p.slice()),pts[0].slice()]]};
  }
  function checkGeometry(type, pts) {
    if(pts.length<(type==="poly"?3:type==="line"?2:1)) return "No hay suficientes vértices.";
    if(pts.some(p=>!p.every(Number.isFinite)||p[1]>0||p[1]<-80))return "Vértice fuera de UTM Sur.";
    const q=pts.map(xy);
    if(q.some(p=>!p.every(Number.isFinite)))return "Coordenadas inválidas.";
    for(let i=0;i<q.length;i++)for(let j=i+1;j<q.length;j++)if((type==="poly"||j===i+1)&&Math.hypot(q[i][0]-q[j][0],q[i][1]-q[j][1])<0.001)return "Hay vértices repetidos.";
    if(type==="poly"){
      const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      for(let i=0;i<q.length;i++)for(let j=i+2;j<q.length;j++){if(i===0&&j===q.length-1)continue;const a=q[i],b=q[(i+1)%q.length],c=q[j],d=q[(j+1)%q.length];if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0&&Math.max(Math.min(a[0],b[0]),Math.min(c[0],d[0]))<=Math.min(Math.max(a[0],b[0]),Math.max(c[0],d[0]))&&Math.max(Math.min(a[1],b[1]),Math.min(c[1],d[1]))<=Math.min(Math.max(a[1],b[1]),Math.max(c[1],d[1])))return "El contorno tiene lados cruzados.";}
      if(area(q)<.01)return "El polígono no tiene superficie.";
    }
    return "";
  }
  function finish(){
    if(!vertices.length||mode==="nav"||mode==="line"&&vertices.length<2||mode==="poly"&&vertices.length<3)return;
    const error=checkGeometry(mode,vertices);if(error)return say(error);
    const geometry=geometryOf(mode,vertices);
    const f={type:"Feature",properties:{name:$("#utmName").value.trim()||"Elemento "+(features.length+1)},geometry};
    const o={f,layer:null};o.layer=editableVector(o).addTo(mapa); features.push(o);vertices=[];$("#utmName").value="";updateDraft();render();say(f.properties.name+" guardado.");
  }
  function vector(f){return L.geoJSON(f,{style,interactive:false,pointToLayer:(feature,p)=>{const marker=L.circleMarker(p,{...style,radius:5,fillOpacity:1});const label=feature.properties?.name||feature.properties?.nombre;if(label)marker.bindTooltip(P.esc(label),{permanent:true,direction:"top",opacity:.9});return marker;}});}
  function editableVector(o) {
    const layer=L.geoJSON(o.f,{style:{...style,...(colorCorte(o.f)?{color:colorCorte(o.f),fillColor:colorCorte(o.f),fillOpacity:.4}:{}),interactive:true},interactive:true,bubblingMouseEvents:true,pointToLayer:(feature,p)=>{
      const m=L.circleMarker(p,{...style,interactive:true,bubblingMouseEvents:true,radius:6,fillOpacity:1});
      if(feature.properties?.name)m.bindTooltip(P.esc(feature.properties.name),{permanent:true,direction:"top",opacity:.9});
      return m;
    }});
    layer.on("click",e=>{
      if(panel.hidden||mode!=="nav"||P.estado.consultaRol||edit)return;
      L.DomEvent.stopPropagation(e);startEdit(o);
    });
    return layer;
  }
  function deleteObject(o) {
    if(!confirm("¿Eliminar "+o.f.properties.name+"?"))return;
    if(edit?.o===o){editLayer.clearLayers();edit=null;$("#utmEditor").hidden=true;document.body.classList.remove("utm-editing");}
    o.layer.remove();features.splice(features.indexOf(o),1);render();say("Elemento eliminado.");
  }
  function startEdit(o) {
    if(edit?.o===o)return;
    if(!setMode("nav"))return;
    rol(false);
    const g=o.f.geometry, type=g.type==="Point"?"point":g.type==="LineString"?"line":"poly";
    const coords=type==="point"?[g.coordinates]:type==="line"?g.coordinates:g.coordinates[0].slice(0,-1);
    edit={o,type,pts:coords.map(p=>p.slice()),index:0,inserting:false,shape:null};
    o.layer.remove();
    $("#utmEditor").hidden=false;$("#utmEditName").value=o.f.properties.name;
    document.body.classList.add("utm-editing");
    drawEdit();render();
    $("#utmEditor").scrollIntoView?.({block:"nearest"});
    say("Edición activa · no se consultarán roles.");
  }
  function editHint(msg){$("#utmEditHint").textContent=msg;}
  function editGeometry(){return geometryOf(edit.type,edit.pts);}
  function syncEditFields() {
    const [e,n]=xy(edit.pts[edit.index]);
    $("#utmEditVertex").value=String(edit.index);
    $("#utmEditE").value=fmt(e);$("#utmEditN").value=fmt(n);
    $("#utmEditRemove").disabled=edit.pts.length<=(edit.type==="poly"?3:edit.type==="line"?2:1);
    $("#utmEditInsert").disabled=edit.type==="point";btn("#utmEditInsert",edit.inserting);
    $("#utmEditMeasure").textContent=measure({geometry:editGeometry()});
    const err=checkGeometry(edit.type,edit.pts);
    $("#utmEditSave").disabled=Boolean(err);
    editHint(err || (edit.inserting?"Pulsa en el mapa para insertar después del vértice seleccionado.":"Arrastra los cuadrados o modifica E/N y pulsa Aplicar."));
  }
  const editStyle={color:"#facc15",weight:3,fillOpacity:.18,interactive:false};
  function updateEditShape() {
    if(!edit.shape)return;
    const latLngs=edit.pts.map(([x,y])=>[y,x]);
    if(edit.type==="point")edit.shape.setLatLng(latLngs[0]);else edit.shape.setLatLngs(latLngs);
  }
  function drawEdit() {
    editLayer.clearLayers();
    const pts=edit.pts.map(([x,y])=>[y,x]);
    edit.shape=(edit.type==="point"?L.circleMarker(pts[0],{...editStyle,radius:7}):edit.type==="line"?L.polyline(pts,editStyle):L.polygon(pts,editStyle)).addTo(editLayer);
    const select=$("#utmEditVertex");select.replaceChildren();
    edit.pts.forEach((p,i)=>{
      const opt=document.createElement("option");opt.value=String(i);opt.textContent="Vértice "+(i+1);select.append(opt);
      const marker=L.marker([p[1],p[0]],{draggable:true,bubblingMouseEvents:false,keyboard:true,title:"Vértice "+(i+1),icon:L.divIcon({className:"utm-edit-handle"+(i===edit.index?" selected":""),html:String(i+1),iconSize:[22,22],iconAnchor:[11,11]})}).addTo(editLayer);
      marker.on("click",()=>{if(!edit)return;edit.index=i;edit.inserting=false;drawEdit();});
      marker.on("dragstart",()=>{edit.index=i;edit.inserting=false;syncEditFields();});
      marker.on("drag",()=>{const p=marker.getLatLng();edit.pts[i]=[p.lng,p.lat];updateEditShape();syncEditFields();});
      marker.on("dragend",()=>drawEdit());
    });
    syncEditFields();
  }
  function endEdit() {
    if(!edit)return;
    edit.o.layer.addTo(mapa);editLayer.clearLayers();edit=null;
    $("#utmEditor").hidden=true;document.body.classList.remove("utm-editing");render();
  }
  $("#utmEditVertex").onchange=()=>{if(edit){edit.index=+$("#utmEditVertex").value;edit.inserting=false;drawEdit();}};
  $("#utmEditApply").onclick=()=>{if(!edit)return;try{
    const e=$("#utmEditE").value,n=$("#utmEditN").value;if(!e.trim()||!n.trim())throw Error("Completa Este y Norte.");
    edit.pts[edit.index]=validInput(+e,+n);edit.inserting=false;drawEdit();
  }catch(e){editHint(e.message);}};
  $("#utmEditInsert").onclick=()=>{if(!edit||edit.type==="point")return;edit.inserting=!edit.inserting;syncEditFields();};
  $("#utmEditRemove").onclick=()=>{if(!edit||$("#utmEditRemove").disabled)return;edit.pts.splice(edit.index,1);edit.index=Math.min(edit.index,edit.pts.length-1);edit.inserting=false;drawEdit();};
  $("#utmEditCancel").onclick=()=>{endEdit();say("Edición cancelada.");};
  $("#utmEditSave").onclick=()=>{if(!edit)return;try{
    const error=checkGeometry(edit.type,edit.pts);if(error)throw Error(error);
    const o=edit.o;const newName=$("#utmEditName").value.trim()||o.f.properties.name;
    const properties={...o.f.properties,name:newName};
    if(properties.clase_suelo){properties.clase_suelo_original=properties.clase_suelo;delete properties.clase_suelo;delete properties.area_ha;delete properties.porcentaje;delete properties.color_ciren;properties.modificado_manual=true;}
    o.f={...o.f,properties,geometry:editGeometry()};
    o.layer.remove();o.layer=editableVector(o);endEdit();say(newName+" actualizado.");
  }catch(e){editHint(e.message);}};
  $("#utmEditDelete").onclick=()=>{if(edit)deleteObject(edit.o);};
  $("#utmUndo").onclick=()=>{vertices.pop();updateDraft();};
  $("#utmFinish").onclick=finish;
  $("#utmCancel").onclick=()=>setMode("nav");
  $("#utmAdd").onclick=()=>{try{const c=coordInput();add(c);if(mode!=="nav"&&!mapa.getBounds().contains([c[1],c[0]]))mapa.panTo([c[1],c[0]]);}catch(e){say(e.message);}};
  $("#utmGo").onclick=()=>{try{const [x,y]=coordInput();mapa.setView([y,x],Math.max(17,mapa.getZoom()));}catch(e){say(e.message);}};
  function read(c){try{if(c[1]>0||c[1]<-80){$("#utmRead").textContent="Fuera de UTM Sur";return;}const [e,n]=xy(c);$("#utmRead").textContent=zone()+"S · E "+fmt(e)+" · N "+fmt(n);}catch{}}
  mapa.on("mousemove",e=>read([e.latlng.lng,e.latlng.lat]));
  mapa.on("moveend",()=>{const c=mapa.getCenter();read([c.lng,c.lat]);});
  $("#utmZone").onchange=()=>{const c=mapa.getCenter();read([c.lng,c.lat]);if(edit)syncEditFields();window.RutasPredial?.refresh();render();};
  // Resultados del cortador: convertir partes simples en figuras editables y
  // conservar polígonos complejos con huecos como una capa vectorial sin pérdidas.
  function guardarRecortes(fs,nombre){
    if(edit||vertices.length||mode==="route")throw Error("Termina el dibujo, la ruta o la edición UTM antes de guardar.");
    const simples=[], complejos=[];
    for(const f of fs){
      const ps=f.geometry.type==="MultiPolygon"?f.geometry.coordinates:[f.geometry.coordinates];
      ps.forEach((coords,i)=>{
        const part={type:"Feature",properties:{...f.properties,name:f.properties.name+(ps.length>1?" · parte "+(i+1):"")},geometry:{type:"Polygon",coordinates:coords}};
        // El área de cada parte se volverá a calcular al medir; no copiar el total de la clase.
        delete part.properties.area_ha;delete part.properties.porcentaje;
        if(coords.length===1&&coords[0].length<=500)simples.push(part);else complejos.push(part);
      });
    }
    // Evitar que una división de miles de fragmentos sature la lista del editor.
    if(simples.length>100)complejos.push(...simples.splice(0));
    for(const f of simples){const o={f,layer:null};o.layer=editableVector(o).addTo(mapa);features.push(o);}
    if(complejos.length){
      const layer=L.geoJSON({type:"FeatureCollection",features:complejos},{interactive:false,style:f=>({color:colorCorte(f)||style.color,weight:1.5,fillOpacity:.4})}).addTo(mapa);
      overlays.push({name:"Recortes CIREN · "+nombre,layer,fs:complejos});
    }
    render();say("Recortes CIREN incorporados al trabajo UTM.");return {editables:simples.length,complejos:complejos.length};
  }
  function poligonos(){
    return [...features.map(o=>({id:"utm/"+corteId(o),nombre:o.f.properties?.name,f:o.f})),
      ...overlays.flatMap(o=>(o.fs||[]).map(f=>({id:"utm-capa/"+corteId(f),nombre:f.properties?.name||f.properties?.nombre||o.name,f})))];
  }
  $("#utmCorteSuelos").onclick=()=>window.CorteSuelos?.abrir();
  window.TrabajoUTM={poligonos,guardarRecortes,dibujando:()=>mode!=="nav"||Boolean(edit),clic(p){if(edit){if(edit.inserting){edit.pts.splice(edit.index+1,0,[p.lng,p.lat]);edit.index++;edit.inserting=false;drawEdit();}return true;}if(mode==="nav")return false;if(mode==="route"){window.RutasPredial?.pick([p.lng,p.lat]);return true;}try{add([p.lng,p.lat]);}catch(e){say(e.message);}return true;}};
  function area(r){const [x,y]=r[0];return Math.abs(r.reduce((s,a,i)=>{const b=r[(i+1)%r.length];return s+(a[0]-x)*(b[1]-y)-(b[0]-x)*(a[1]-y);},0))/2;}
  function pieces(g){if(!g)return [];const c=g.coordinates;switch(g.type){case"Point":return [{p:[c],type:"point"}];case"MultiPoint":return c.map(x=>({p:[x],type:"point"}));case"LineString":return [{p:c,type:"line"}];case"MultiLineString":return c.map(x=>({p:x,type:"line"}));case"Polygon":return c.map((x,i)=>({p:x,type:"poly",hole:i>0}));case"MultiPolygon":return c.flatMap(x=>pieces({type:"Polygon",coordinates:x}));case"GeometryCollection":return g.geometries.flatMap(pieces);default:return [];}}
  function measure(f){try{let a=0,l=0;for(const r of pieces(f.geometry)){const q=r.p.map(xy);if(r.type==="poly")a+=(r.hole?-1:1)*area(q);else if(r.type==="line")for(let i=1;i<q.length;i++)l+=Math.hypot(q[i][0]-q[i-1][0],q[i][1]-q[i-1][1]);else return "E "+fmt(q[0][0])+" N "+fmt(q[0][1]);}return a?fmt(a)+" m² / "+fmt(a/10000)+" ha":fmt(l)+" m";}catch{return "UTM no disponible";}}
  function render(){
    $("#utmObjects").replaceChildren();
    features.forEach(o=>{
      const row=document.createElement("div");row.className="utm-item";const label=document.createElement("span");label.textContent=o.f.properties.name+" · "+measure(o.f);
      const e=document.createElement("button");e.textContent="Editar";e.title="Editar "+o.f.properties.name;e.setAttribute("aria-pressed",String(edit?.o===o));e.onclick=()=>startEdit(o);
      const b=document.createElement("button");b.textContent="Eliminar";b.title="Eliminar "+o.f.properties.name;b.onclick=()=>deleteObject(o);
      row.append(label,e,b);$("#utmObjects").append(row);
    });
    $("#utmLayers").replaceChildren();
    overlays.forEach((o,i)=>{const row=document.createElement("div");row.className="utm-item";const c=document.createElement("input");c.type="checkbox";c.checked=mapa.hasLayer(o.layer);c.setAttribute("aria-label","Mostrar "+o.name);c.onchange=()=>c.checked?o.layer.addTo(mapa):o.layer.remove();const label=document.createElement("span");label.textContent=o.name;const opacity=document.createElement("input");opacity.type="range";opacity.min=0;opacity.max=1;opacity.step=.05;opacity.value=o.opacity??1;opacity.setAttribute("aria-label","Opacidad "+o.name);opacity.oninput=()=>{o.opacity=+opacity.value;if(o.layer.setOpacity)o.layer.setOpacity(o.opacity);else o.layer.setStyle({opacity:o.opacity,fillOpacity:o.opacity*.14});};const b=document.createElement("button");b.textContent="×";b.onclick=()=>{o.layer.remove();if(o.url)URL.revokeObjectURL(o.url);overlays.splice(i,1);render();};row.append(c,label,opacity,b);$("#utmLayers").append(row);});
    document.dispatchEvent(new Event("predial:poligonos"));
  }
  async function importFile(file){
    let gj;const ext=file.name.split(".").pop().toLowerCase();
    if(ext==="json"||ext==="geojson"){gj=JSON.parse(await file.text());if(gj.crs)throw Error("GeoJSON con CRS explícito: reproyecta primero a WGS84 (EPSG:4326).");}
    else {let t;if(ext==="kmz"){const z=await JSZip.loadAsync(file);const k=Object.values(z.files).find(x=>!x.dir&&/\.kml$/i.test(x.name));if(!k)throw Error("KMZ sin KML.");t=await k.async("text");}else t=await file.text();const xml=new DOMParser().parseFromString(t,"text/xml");if(xml.querySelector("parsererror"))throw Error("KML inválido.");gj=toGeoJSON.kml(xml);}
    const fs=gj.type==="FeatureCollection"?gj.features:gj.type==="Feature"?[gj]:[{type:"Feature",properties:{},geometry:gj}];
    const valid=fs.filter(f=>f.geometry&&pieces(f.geometry).length);
    if(!valid.length)throw Error("No hay geometrías vectoriales compatibles.");
    if(valid.some(f=>pieces(f.geometry).some(r=>r.p.some(c=>!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180||Math.abs(c[1])>90))))throw Error("El archivo debe usar longitud y latitud WGS84.");
    const layer=vector({type:"FeatureCollection",features:valid}).addTo(mapa);overlays.push({name:file.name,layer,fs:valid});const b=layer.getBounds();if(b.isValid())mapa.fitBounds(b,{maxZoom:18,padding:[50,50]});render();say(file.name+" agregado como capa.");
  }
  $("#utmImport").onclick=()=>$("#utmFiles").click();
  $("#utmFiles").onchange=async e=>{for(const f of e.target.files){try{await importFile(f);}catch(err){say(f.name+": "+err.message);}}e.target.value="";};
  $("#utmImgAdd").onclick=()=>{try{const f=$("#utmImage").files[0];if(!f)throw Error("Selecciona una imagen.");const inputs=["#utmMinE","#utmMinN","#utmMaxE","#utmMaxN"].map(x=>$(x).value);if(inputs.some(x=>!x.trim()))throw Error("Completa las cuatro coordenadas.");const [e,n,E,N]=inputs.map(Number);if(E<=e||N<=n)throw Error("La extensión UTM debe ser creciente.");const corners=[[e,n],[E,n],[e,N],[E,N]].map(c=>validInput(...c)).map(([x,y])=>[y,x]);const bounds=L.latLngBounds(corners);const url=URL.createObjectURL(f);const layer=L.imageOverlay(url,bounds,{pane:"utmRaster",interactive:false,opacity:.8}).addTo(mapa);overlays.push({name:f.name,layer,url,opacity:.8});mapa.fitBounds(bounds,{maxZoom:18});render();say("Imagen superpuesta (ajuste rectangular aproximado).");}catch(e){say(e.message);}};
  function all(){return [...features.map(o=>o.f),...(window.RutasPredial?.geometria()||[]),...overlays.filter(o=>o.fs&&mapa.hasLayer(o.layer)).flatMap(o=>o.fs),...(window.PlanoPredial?.geometria()||[])];}
  const name=f=>String(f.properties?.name||f.properties?.nombre||"Elemento");
  const csvCell=x=>'"'+String(x).replaceAll('"','""')+'"';
  function rows(fs){return [["Elemento","Tipo","Parte","Vértice","Este_m","Norte_m","EPSG"],...fs.flatMap(f=>pieces(f.geometry).flatMap((r,i)=>r.p.map((c,j)=>[name(f),r.type,i+1,j+1,...xy(c).map(fmt),32700+zone()])))].map(r=>r.map(csvCell).join(";")).join("\r\n");}
  function download(filename,data,mime){const url=URL.createObjectURL(new Blob([data],{type:mime}));const a=document.createElement("a");a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
  function withData(fn){return async()=>{try{if(edit)throw Error("Guarda o cancela la edición antes de exportar.");if(typeof proj4!=="function")throw Error("Biblioteca UTM no disponible.");const fs=all();if(!fs.length)throw Error("Agrega elementos vectoriales primero.");await fn(fs);}catch(e){say(e.message);}};}
  $("#utmCsv").onclick=withData(fs=>download("vertices-utm-"+zone()+"S.csv","\uFEFF"+rows(fs),"text/csv"));
  $("#utmDxf").onclick=withData(fs=>{const out=["0","SECTION","2","HEADER","9","$INSUNITS","70","6","0","ENDSEC","0","SECTION","2","ENTITIES"];for(const f of fs)for(const r of pieces(f.geometry)){const q=r.p.map(xy);if(r.type==="point"){out.push("0","POINT","8","UTM_"+zone()+"S","10",fmt(q[0][0]),"20",fmt(q[0][1]),"30","0");continue;}if(r.type==="poly"&&q.length>1&&q[0].every((v,i)=>v===q.at(-1)[i]))q.pop();out.push("0","POLYLINE","8","UTM_"+zone()+"S","66","1","70",r.type==="poly"?"1":"0","10","0","20","0","30","0");q.forEach(p=>out.push("0","VERTEX","8","UTM_"+zone()+"S","10",fmt(p[0]),"20",fmt(p[1]),"30","0"));out.push("0","SEQEND");}out.push("0","ENDSEC","0","EOF");download("contornos-EPSG"+(32700+zone())+".dxf",out.join("\n"),"application/dxf");});
  const esc=P.esc;
  function kml(g){const coords=p=>p.map(c=>c.slice(0,2).join(",")).join(" ");switch(g.type){case"Point":return "<Point><coordinates>"+coords([g.coordinates])+"</coordinates></Point>";case"LineString":return "<LineString><coordinates>"+coords(g.coordinates)+"</coordinates></LineString>";case"Polygon":return "<Polygon>"+g.coordinates.map((r,i)=>{const t=i?"innerBoundaryIs":"outerBoundaryIs";return "<"+t+"><LinearRing><coordinates>"+coords(r)+"</coordinates></LinearRing></"+t+">";}).join("")+"</Polygon>";case"GeometryCollection":return "<MultiGeometry>"+g.geometries.map(kml).join("")+"</MultiGeometry>";default:return "<MultiGeometry>"+g.coordinates.map(c=>kml({type:g.type.replace("Multi",""),coordinates:c})).join("")+"</MultiGeometry>";}}
  $("#utmKmz").onclick=withData(async fs=>{const z=new JSZip();z.file("doc.kml",'<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>'+fs.map(f=>"<Placemark><name>"+esc(name(f))+"</name>"+kml(f.geometry)+"</Placemark>").join("")+"</Document></kml>");z.file("vertices-utm.csv","\uFEFF"+rows(fs));download("plano-utm-"+zone()+"S.kmz",await z.generateAsync({type:"uint8array"}),"application/vnd.google-earth.kmz");});
  function printOptions(){
    const select=$("#utmPrintDetail"),previous=select.value;select.replaceChildren();
    const empty=document.createElement("option");empty.value="-1";empty.textContent="Sin detalle";select.append(empty);
    all().forEach((f,i)=>{const o=document.createElement("option");o.value=String(i);o.textContent=name(f);select.append(o);});
    select.value=[...select.options].some(o=>o.value===previous)?previous:"-1";
  }
  $("#utmPrintSettings").addEventListener("toggle",()=>{if($("#utmPrintSettings").open)printOptions();});
  $("#utmPrintDetail").addEventListener("focus",printOptions);
  $("#utmPrint").onclick=async()=>{
    try{
      if(edit)throw Error("Guarda o cancela la edición antes de imprimir.");
      if(typeof proj4!=="function"||!window.PredialPrint)throw Error("Impresión UTM no disponible.");
      const fs=all(),items=fs.map((f,i)=>({name:name(f),source:f.properties?.source,color:window.PredialPrint.colors[i%window.PredialPrint.colors.length],parts:pieces(f.geometry).map(r=>({...r,q:r.p.map(xy)}))})).filter(i=>i.parts.length);
      let view=null;
      if($("#utmPrintExtent").value==="view"||!items.length){
        const b=mapa.getBounds();view=[b.getNorthWest(),b.getNorthEast(),b.getSouthWest(),b.getSouthEast()].map(p=>xy([p.lng,p.lat]));
      }
      await window.PredialPrint.open({title:$("#utmPrintTitle").value.trim()||"Plano de ubicación",paper:$("#utmPrintPaper").value,epsg:32700+zone(),items,view,detailIndex:Number($("#utmPrintDetail").value),sat:$("#utmPrintSatellite").checked,grid:$("#utmPrintGrid").checked});
    }catch(e){say(e.message);}
  };
  window.RutasPredial?.init({mapa,xy,zone,download,changed:()=>{if($("#utmPrintSettings").open)printOptions();}});
  updateDraft();render();const c=mapa.getCenter();read([c.lng,c.lat]);
})();



