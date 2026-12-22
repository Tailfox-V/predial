/* Cortador de polígonos por capacidad de uso de suelo CIREN. */
(() => {
  "use strict";
  const P=window.Predial, S=window.SuelosCiren, G=window.SuelosGeometria, C=window.SuelosCanal;
  if(!P||!S||!G||!C)return;
  const {mapa,$}=P, panel=$("#corteSuelos"), abrirBtn=$("#btnCorteSuelos"),
    origen=$("#corteOrigen"), region=$("#corteRegion"), estado=$("#corteEstado"),
    calcular=$("#corteCalcular"), cancelar=$("#corteCancelar"), resultado=$("#corteResultado"),
    mostrar=$("#corteMostrar"), guardar=$("#corteGuardar"), geojson=$("#corteGeoJSON");
  const colors=new Map([...S.clases,["Sin clase","#9e9e9e"],["Solape de clases","#fa4bff"],["Sin cobertura","#c1c1c1"]]);
  const coloresRiego=new Map([...colors,["I","#fa9bdf"],["II","#f8e89a"],["III","#38d9a7"],["IV","#e7ad39"],["V","#fece8c"],["VI","#d83ce9"],["VII","#65bcdc"],["VIII","#8f7a96"],["N.C.","#c8bd61"]]);
  const fmt=new Intl.NumberFormat("es-CL",{minimumFractionDigits:4,maximumFractionDigits:4});
  const pct=new Intl.NumberFormat("es-CL",{minimumFractionDigits:2,maximumFractionDigits:2});
  let sources=[], job=null, res=null, selected=new Set(), preview=null, guide=null, canalCache=null;
  const canalPanel=$("#corteCanal"), lado=$("#corteLado"), ancho=$("#corteAncho"), invertir=$("#corteInvertir"), mostrarGuia=$("#corteGuia");
  const modo=$("#corteModoCanal"), limite=$("#corteLimite"), etiquetas=$("#corteEtiquetas");
  const distancia=$("#corteRelieveDistancia"),pendiente=$("#corteRelievePendiente"),altura=$("#corteRelieveAltura"),
    generarRelieve=$("#corteGenerarRelieve"),guardarRelieve=$("#corteGuardarRelieve"),
    continuidad=$("#corteRelieveContinuidad"),detalle=$("#corteRelieveDetalle"),mostrarAlcance=$("#corteRelieveMostrarAlcance"),anchuraValle=$("#corteRelieveAnchura"),fuenteRelieve=$("#corteRelieveFuente");
  const margenRio=$("#corteRiegoMargenRio"),margenCultivo=$("#corteRiegoMargenCultivo"),usarCultivos=$("#corteRiegoCultivos"),mostrarRios=$("#corteRiegoMostrarRios");
  const fmtM=new Intl.NumberFormat("es-CL",{maximumFractionDigits:2});
  const say=t=>estado.textContent=t;
  function opt(select,value,label) {
    const o=document.createElement("option");o.value=value;o.textContent=label;select.append(o);
  }
  opt(region,"all","Todas las capas regionales disponibles");
  S.regiones.forEach(([n,y],id)=>opt(region,String(id),n+" · "+y));
  function current(){return sources.find(s=>s.id===origen.value);}
  function currentLimit(){return sources.find(s=>s.tipoGeom==="poligono"&&s.id===limite.value);}
  function requiereLimite(){return current()?.tipoGeom==="linea"&&modo.value==="area";}
  function limitSignature(){return requiereLimite()?currentLimit()?.id+"|"+signature(currentLimit()):null;}
  const signature=s=>s?JSON.stringify(s.f.geometry):null;
  function busy(si){calcular.disabled=si||!current()||(requiereLimite()&&!currentLimit());cancelar.hidden=!si;origen.disabled=si;region.disabled=si;lado.disabled=si;ancho.disabled=si;invertir.disabled=si;modo.disabled=si;limite.disabled=si;distancia.disabled=pendiente.disabled=altura.disabled=continuidad.disabled=detalle.disabled=anchuraValle.disabled=fuenteRelieve.disabled=margenRio.disabled=usarCultivos.disabled=si;margenCultivo.disabled=si||!usarCultivos.checked;generarRelieve.disabled=si||!current();guardarRelieve.disabled=si||!relieveGuardable();}
  function clearPreview(){if(preview){mapa.removeLayer(preview);preview=null;}}
  function reset(){
    if(job){job.controller.abort();job=null;}
    clearPreview();res=null;selected.clear();resultado.hidden=true;busy(false);
  }
  function clearGuide(){if(guide){mapa.removeLayer(guide);guide=null;}}
  function settingsCanal(){return {lado:lado.value,ancho:Number(ancho.value),invertir:invertir.checked,distancia:Number(distancia.value),pendiente:Number(pendiente.value),altura:Number(altura.value),continuidad:continuidad.value,detalle:detalle.value,anchoValle:Number(anchuraValle.value),fuente:fuenteRelieve.value,margenRio:Number(margenRio.value),margenCultivo:Number(margenCultivo.value),usarCultivos:usarCultivos.checked};}
  function keyCanal(source=current()){
    return source?.id+"|"+signature(source)+"|"+modo.value+"|"+limitSignature()+"|"+JSON.stringify(settingsCanal());
  }
  function relieveGuardable(){return modo.value==="relieve"&&current()?.tipoGeom==="linea"&&canalCache?.key===keyCanal()&&canalCache.data.modo==="relieve";}
  function canalActual(source=current()){
    if(source?.tipoGeom!=="linea")return null;
    const settings=settingsCanal();
    const area=modo.value==="area", boundary=area?currentLimit():null;
    if(area&&!boundary)throw Error("Dibuja o importa el límite exterior del área de riego.");
    const key=keyCanal(source);
    if(modo.value==="relieve"){if(canalCache?.key===key)return canalCache.data;throw Error("Pulsa Delimitar automáticamente el área o Intersectar para calcular el límite.");}
    if(canalCache?.key!==key)canalCache={key,data:area?C.recortar(source.f.geometry,boundary.f.geometry,settings):C.franja(source.f.geometry,settings)};
    return canalCache.data;
  }
  function syncCanal(){
    canalPanel.hidden=current()?.tipoGeom!=="linea";
    clearGuide();
    $("#corteLimiteWrap").hidden=modo.value!=="area";$("#corteAnchoWrap").hidden=modo.value!=="franja";$("#corteRelieveWrap").hidden=modo.value!=="relieve";
    $("#corteRelieveAnchuraWrap").hidden=!["pie","riego"].includes(continuidad.value);
    $("#corteRiegoReferencias").hidden=continuidad.value!=="riego";
    margenCultivo.disabled=Boolean(job)||!usarCultivos.checked;
    $("#corteCopernicusCredito").hidden=true;
    guardarRelieve.disabled=Boolean(job)||!relieveGuardable();
    if(canalPanel.hidden){canalCache=null;return;}
    try{
      const c=canalActual();
      $("#corteCopernicusCredito").hidden=!c.relieve?.atribucion;
      $("#corteCanalInfo").textContent="Longitud: "+fmtM.format(c.longitud)+" m · "+c.partes.length+" tramo(s) · "+(c.modo==="relieve"?(c.relieve.continuidad==="riego"?"Área integrada estimada: ":"Área estimada por relieve: "):c.modo==="area"?"Área conservada: ":"Franja: ")+fmt.format(c.m2/10000)+" ha · UTM "+c.zone+"S"+(c.modo==="area"?" · Límite original: "+fmt.format(c.areaOriginal/10000)+" ha · Lado descartado: "+fmt.format(c.otherArea/10000)+" ha"+(c.without>.01?" · No colindante: "+fmt.format(c.without/10000)+" ha":""):"")+(c.modo==="relieve"?" · Malla: "+c.relieve.paso_m+" m · Alcance: "+fmtM.format(c.relieve.distancia_max_m)+" m · Excluida del corredor: "+fmt.format(c.otherArea/10000)+" ha"+(c.relieve.sin_datos?" · "+c.relieve.sin_datos+" celdas sin datos excluidas":"")+
        " · "+c.relieve.partes+" parte(s) · "+c.relieve.celdas_reparadas+" celdas corregidas"+
        " · DEM: "+(c.relieve.fuente.includes("Copernicus")?"Copernicus GLO-30":"SRTM")+(c.relieve.respaldo?" (respaldo)":"")+
        (["pie","riego"].includes(c.relieve.continuidad)?" · Pie de monte: "+fmtM.format(c.relieve.ancho_valle_m)+" m · "+(c.relieve.celdas_pie_monte+c.relieve.celdas_quebradas+c.relieve.celdas_filtro_anchura+(c.relieve.celdas_perfil_transversal||0))+" celdas excluidas por relieve y continuidad transversal":"")+
        (c.relieve.continuidad==="riego"?" · Ríos DGA: "+(c.relieve.rios.join(", ")||"ninguno en corredor")+" · "+(c.relieve.celdas_rio+c.relieve.celdas_agua)+" celdas excluidas por agua/río · "+c.relieve.celdas_cultivo+" celdas de cultivos · "+(c.relieve.usar_cultivos?(c.relieve.estaciones_cultivo?c.relieve.celdas_recorte_cultivo+" celdas ajustadas por borde agrícola":"Sin evidencia agrícola suficiente: solo relieve y río"):"Guía agrícola desactivada"):"")+
        (c.relieve.alcanza_limite?" · ⚠ La superficie toca el alcance máximo; amplíalo si falta valle.":" · No alcanza el límite máximo."):"");
      $("#corteCentrarCanal").disabled=false;
      if(!mostrarGuia.checked)return;
      guide=L.layerGroup();
      if(c.limite&&(c.modo!=="relieve"||mostrarAlcance.checked))L.geoJSON(c.limite,{interactive:false,style:{color:"#f9da87",weight:2,fill:false,dashArray:"5 5"}}).addTo(guide);
      if(mostrarRios.checked&&c.referenciasRiego)L.geoJSON(c.referenciasRiego,{interactive:false,style:{color:"#368bff",weight:3,opacity:.85,dashArray:"8 4"}}).addTo(guide);
      L.geoJSON(c.geometry,{interactive:false,style:{color:"#62e4ff",weight:2,fillColor:"#62e4ff",fillOpacity:c.modo==="relieve"?.18:.12,...(c.modo==="relieve"?{}:{dashArray:"6 4"})}}).addTo(guide);
      L.geoJSON(c.eje,{interactive:false,style:{color:c.modo==="relieve"?"#ffffff":"#24d5ff",weight:c.modo==="relieve"?2:3,opacity:1,dashArray:"4 4"}}).addTo(guide);
      c.partes.slice(0,20).forEach((p,i)=>{
        for(const [key,txt,col] of [["inicio","Inicio","#49c96c"],["fin","Fin","#ff9c45"]]){
          const pos=p[key],suffix=canalCache.data.partes.length>1?" "+(i+1):"";
          L.circleMarker([pos[1],pos[0]],{interactive:false,radius:5,color:"#102321",weight:2,fillColor:col,fillOpacity:1})
            .bindTooltip(txt+suffix,{permanent:true,direction:"top",className:"canal-sentido-tooltip"}).addTo(guide);
        }
      });
      guide.addTo(mapa);
    }catch(e){$("#corteCanalInfo").textContent=e.message;$("#corteCentrarCanal").disabled=true;}
  }
  for(const control of [lado,ancho,invertir,modo,limite,distancia,pendiente,altura,continuidad,detalle,anchuraValle,fuenteRelieve,margenRio,margenCultivo,usarCultivos])control.onchange=()=>{reset();canalCache=null;syncCanal();say("Recorte modificado. Pulsa Intersectar o delimita nuevamente para recalcular.");};
  mostrarGuia.onchange=mostrarAlcance.onchange=mostrarRios.onchange=syncCanal;
  $("#corteCentrarCanal").onclick=()=>{try{const c=canalActual();if(!c)return;const b=L.geoJSON(c.geometry).getBounds();if(b.isValid())mapa.fitBounds(b,{...P.paddingVista(),maxZoom:18});}catch(e){say(e.message);}};
  function refresh(){
    const old=origen.value, oldLimit=limite.value;
    const raw=[...(window.TrabajoUTM?.poligonos()||[]).map(s=>({...s,tipo:"UTM"})),
      ...(window.PlanoPredial?.poligonos()||[]).map(s=>({...s,tipo:"Plano"})),
      ...(window.CapaPredial?.poligonos()||[]).map(s=>({...s,tipo:"Archivo"}))];
    sources=[];
    for(const item of raw){
      const g=item.f?.geometry, polys=G.multi(g), lines=C.lineas(g);
      if(polys.length)sources.push({...item,id:item.id+"#p",tipoGeom:"poligono",f:{...item.f,geometry:polys.length===1?{type:"Polygon",coordinates:polys[0]}:{type:"MultiPolygon",coordinates:polys}}});
      if(lines.length)sources.push({...item,id:item.id+"#l",tipoGeom:"linea",f:{...item.f,geometry:lines.length===1?{type:"LineString",coordinates:lines[0]}:{type:"MultiLineString",coordinates:lines}}});
    }
    const lineSources=sources.filter(s=>s.tipoGeom==="linea");
    if(lineSources.length>1)sources.unshift({id:"canal/todas",tipo:"Conjunto",tipoGeom:"linea",nombre:"Todas las líneas cargadas",f:{type:"Feature",properties:{},geometry:{type:"MultiLineString",coordinates:lineSources.flatMap(s=>C.lineas(s.f.geometry))}}});
    origen.replaceChildren();
    if(!sources.length)opt(origen,"","No hay polígonos ni líneas terminadas");
    else {
      for(const s of sources)opt(origen,s.id,s.tipo+" · "+(s.nombre||s.f.properties?.name||"Elemento")+" ("+(s.tipoGeom==="linea"?"canal":"polígono")+")");
      if(sources.some(s=>s.id===old))origen.value=old;
    }
    limite.replaceChildren();
    const polys=sources.filter(s=>s.tipoGeom==="poligono");
    if(!polys.length)opt(limite,"","Sin límite: dibuja o importa un polígono");
    for(const s of polys)opt(limite,s.id,s.tipo+" · "+(s.nombre||s.f.properties?.name||"Polígono"));
    if(polys.some(s=>s.id===oldLimit))limite.value=oldLimit;
    if((res||job)&&(current()?.id!==(res||job).sourceId||signature(current())!==(res||job).signature||limitSignature()!==(res||job).limitSignature)){
      reset();say("El contorno de origen cambió. Vuelve a calcular.");
    } else if(!res&&!job) say(sources.length?"Selecciona un polígono o un eje de canal y pulsa Intersectar.":"Dibuja un polígono o línea UTM, selecciona un predio o importa un KMZ/KML/GeoJSON.");
    busy(Boolean(job));syncCanal();
  }
  function abrir(){
    if(panel.hidden){
      panel.hidden=false;abrirBtn.setAttribute("aria-pressed","true");
      if(!res&&!job)region.value=S.regionSeleccionada();
    }
    if(document.body.classList.contains("panel-oculto"))$("#abrirPanel").click();
    refresh();panel.scrollIntoView?.({block:"nearest"});
  }
  abrirBtn.onclick=()=>{if(panel.hidden)abrir();else {panel.hidden=true;abrirBtn.setAttribute("aria-pressed","false");}};
  window.CorteSuelos={abrir};
  $("#corteActualizar").onclick=refresh;
  origen.onfocus=refresh;
  document.addEventListener("predial:poligonos",()=>{if(!panel.hidden||res||job)refresh();});
  origen.onchange=()=>{reset();canalCache=null;syncCanal();say(current()?.tipoGeom==="linea"?"Canal seleccionado. Elige el tipo de recorte, el límite o ancho y el lado.":"Polígono seleccionado. Pulsa Intersectar.");};
  region.onchange=()=>{reset();say("Cobertura cambiada. Pulsa Intersectar.");};
  cancelar.onclick=()=>{reset();say("Cálculo cancelado.");};

  async function query(idList,bbox,controller,activeJob) {
    const collected=[]; let index=0,done=0;
    // Limitar a tres solicitudes simultáneas para no sobrecargar al servidor.
    const work=async()=>{
      while(index<idList.length){
        const id=idList[index++];
        const fs=await S.obtenerPoligonos(id,bbox,controller.signal,(n,i,total)=>{
          if(job===activeJob)say("Leyendo "+n+" · "+i+"/"+total+" polígonos…");
        });
        collected.push(...fs);done++;
        if(job===activeJob)say("Capas consultadas: "+done+"/"+idList.length+" · "+collected.length+" polígonos.");
        if(collected.length>3000)throw Error("Se han encontrado demasiadas zonas. Divide el polígono.");
      }
    };
    await Promise.all(Array.from({length:Math.min(3,idList.length)},work));
    return collected;
  }
  async function obtenerCanal(source,activeJob){
    if(source.tipoGeom!=="linea")return null;
    if(modo.value!=="relieve")return canalActual(source);
    const key=keyCanal(source);if(canalCache?.key===key)return canalCache.data;
    if(!window.SuelosRelieve)throw Error("No se cargó el módulo de relieve. Recarga la página.");
    const data=await window.SuelosRelieve.generar(source.f.geometry,settingsCanal(),{signal:activeJob.controller.signal,progress:t=>{if(job===activeJob)say(t);}});
    if(job!==activeJob||activeJob.controller.signal.aborted)throw new DOMException("Cancelado","AbortError");
    canalCache={key,data};syncCanal();return data;
  }
  async function ejecutar(soloRelieve=false){
    if(job)return;
    const source=current();if(!source)return;
    if(!window.polygonClipping||!window.proj4){say("No se cargaron las bibliotecas geométricas. Recarga la página.");return;}
    reset();
    const controller=new AbortController(), activeJob={controller,sourceId:source.id,signature:signature(source),limitSignature:limitSignature()};
    job=activeJob;busy(true);
    const timer=setTimeout(()=>controller.abort(),modo.value==="relieve"?180000:120000);
    const regionValue=region.value, ids=regionValue==="all"?S.regiones.map((_,i)=>i):[Number(regionValue)];
    const nombre=source.nombre||source.f.properties?.name||"Polígono";
    try{
      const canal=await obtenerCanal(source,activeJob);
      if(job!==activeJob||controller.signal.aborted)return;
      if(soloRelieve){
        if(canal?.modo!=="relieve")throw Error("Selecciona Área de riego automática · delimitación territorial.");
        const b=L.geoJSON(canal.geometry).getBounds();if(b.isValid())mapa.fitBounds(b,{...P.paddingVista(),maxZoom:18});
        say((canal.relieve.continuidad==="riego"?"Límite integrado estimado: ":"Límite topográfico estimado: ")+fmt.format(canal.m2/10000)+" ha. Revisa el contorno y pulsa Intersectar o guárdalo para ajustar.");
        return;
      }
      const g=JSON.parse(JSON.stringify(canal?canal.geometry:source.f.geometry)), bbox=G.extension(g);
      if(bbox[2]-bbox[0]>3||bbox[3]-bbox[1]>2)throw Error("Divide el polígono en contornos de menor extensión.");
      say("Buscando polígonos originales de CIREN…");
      const fs=await query(ids,bbox,controller,activeJob);
      if(job!==activeJob||controller.signal.aborted)return;
      say("Intersectando geometrías y calculando áreas UTM…");
      // Permitir que el mensaje se pinte antes de la operación geométrica.
      await new Promise(r=>setTimeout(r,0));
      if(job!==activeJob||controller.signal.aborted)return;
      const data=G.analizar(g,fs,{nombre,zone:canal?.zone});
      if(job!==activeJob)return;
      const metaCanal=canal?{canal_modo:canal.modo==="relieve"?"Área de riego automática · relieve":canal.modo==="area"?"Área de riego":"Franja lateral",canal_lado:canal.lado==="left"?"Izquierda":"Derecha",canal_ancho_m:canal.ancho??null,canal_sentido_invertido:canal.invertir,canal_longitud_m:canal.longitud,canal_tramos:canal.partes.length,
        ...(canal.modo==="area"?{limite_nombre:currentLimit()?.nombre||"Límite",limite_area_ha:canal.areaOriginal/10000,lado_descartado_ha:canal.otherArea/10000,no_colindante_ha:canal.without/10000}:{} ),...(canal.modo==="relieve"?{limite_nombre:canal.relieve.continuidad==="riego"?"Relieve + río + cultivos":"Relieve estimado",limite_area_ha:canal.areaOriginal/10000,lado_descartado_ha:canal.otherArea/10000,relieve_fuente:canal.relieve.fuente,relieve_atribucion:canal.relieve.atribucion,relieve_paso_m:canal.relieve.paso_m,relieve_distancia_max_m:canal.relieve.distancia_max_m,relieve_pendiente_max_pct:canal.relieve.pendiente_max_pct,relieve_altura_max_m:canal.relieve.cota_max_sobre_canal_m,relieve_celdas_sin_datos:canal.relieve.sin_datos,relieve_version:canal.relieve.version,relieve_continuidad:canal.relieve.continuidad,relieve_celdas_reparadas:canal.relieve.celdas_reparadas,relieve_celdas_ladera:canal.relieve.celdas_ladera,relieve_celdas_cota:canal.relieve.celdas_cota,relieve_alcanza_limite:canal.relieve.alcanza_limite,relieve_partes:canal.relieve.partes,relieve_anchura_valle_m:canal.relieve.ancho_valle_m,relieve_celdas_pie_monte:canal.relieve.celdas_pie_monte,relieve_celdas_quebradas:canal.relieve.celdas_quebradas,relieve_celdas_filtro_anchura:canal.relieve.celdas_filtro_anchura,relieve_respaldo:canal.relieve.respaldo,relieve_ajuste_contorno_m2:canal.relieve.ajuste_contorno_m2,
        ...(canal.relieve.continuidad==="riego"?{riego_fuente_hidrografia:canal.relieve.hidrografia_fuente,riego_fuente_cobertura:canal.relieve.cobertura_fuente,riego_rios:canal.relieve.rios.join(" / "),riego_margen_rio_m:canal.relieve.margen_rio_m,riego_margen_cultivo_m:canal.relieve.margen_cultivo_m,riego_usar_cultivos:canal.relieve.usar_cultivos,riego_celdas_rio:canal.relieve.celdas_rio,riego_celdas_agua:canal.relieve.celdas_agua,riego_celdas_cultivo:canal.relieve.celdas_cultivo,riego_celdas_recorte_cultivo:canal.relieve.celdas_recorte_cultivo,riego_estaciones_cultivo:canal.relieve.estaciones_cultivo}:{} )}:{} )}:null;
      data.rows.forEach(row=>{row.feature.properties.color_ciren=(["area","relieve"].includes(canal?.modo)?coloresRiego:colors).get(row.clase);if(metaCanal)Object.assign(row.feature.properties,metaCanal);});
      res={...data,nombre,canal:metaCanal,geometriaAnalizada:g,sourceId:activeJob.sourceId,signature:activeJob.signature,limitSignature:activeJob.limitSignature,
        ejeCanal:canal?.eje,cobertura:regionValue==="all"?"Todas las capas regionales":S.regiones[+regionValue].join(" · ")};
      selected=new Set(res.rows.map(r=>r.clase));mostrar.checked=true;
      renderResult();
      say("Intersección terminada · "+fs.length+" polígonos fuente consultados."+(data.precisionM?" Ajuste de precisión UTM: "+data.precisionM+" m.":""));
    }catch(e){
      controller.abort();
      if(job===activeJob)say(e.name==="AbortError"?"La consulta superó el tiempo de espera. Reduce el contorno o selecciona una región.":"No se pudo calcular: "+e.message);
    }finally{
      clearTimeout(timer);
      if(job===activeJob){job=null;busy(false);}
    }
  }
  calcular.onclick=()=>ejecutar(false);
  generarRelieve.onclick=()=>ejecutar(true);
  guardarRelieve.onclick=()=>{
    if(!relieveGuardable())return;
    try{
      const c=canalCache.data,nombre=(current()?.nombre||"Canal")+" · límite por relieve";
      const f={type:"Feature",properties:{name:nombre,color_ciren:"#7fd9af",fuente_relieve:c.relieve.fuente,resolucion_m:c.relieve.paso_m,relieve:c.relieve},geometry:c.geometry};
      const counts=window.TrabajoUTM.guardarRecortes([JSON.parse(JSON.stringify(f))],nombre);
      say("Límite guardado: "+counts.editables+" polígonos editables"+(counts.complejos?" y "+counts.complejos+" partes complejas como capa vectorial":"")+". Selecciona el polígono guardado para clasificarlo o editar las partes simples.");
    }catch(e){say(e.message);}
  };
  function chosen(){return res?res.rows.filter(r=>selected.has(r.clase)):[];}
  function updateSelection(){
    if(!res)return;
    const list=chosen(), area=list.reduce((s,r)=>s+r.ha,0);
    $("#corteSeleccion").textContent="Selección: "+fmt.format(area)+" ha · "+pct.format(area/(res.total/10000)*100)+"%"+(res.canal?.canal_modo?.startsWith("Área de riego")?" · Clases I–IV seleccionadas: "+fmt.format(list.filter(r=>["I","II","III","IV"].includes(r.clase)).reduce((s,r)=>s+r.ha,0))+" ha":"");
    guardar.disabled=geojson.disabled=$("#corteImprimir").disabled=!list.length;
    clearPreview();
    if(mostrar.checked&&list.length){
      preview=L.layerGroup();
      L.geoJSON({type:"FeatureCollection",features:list.map(r=>r.feature)},{interactive:false,style:f=>{
        const col=f.properties.color_ciren;return {color:col,weight:2,fillColor:col,fillOpacity:.62,dashArray:f.properties.clase_suelo==="Sin cobertura"?"5 5":undefined};
      }}).addTo(preview);
      if(etiquetas.checked){
        try{
          const reader=new window.jsts.io.GeoJSONReader(),writer=new window.jsts.io.GeoJSONWriter();
          for(const r of list){
            const parts=G.multi(r.feature.geometry).sort((a,b)=>G.area([b])-G.area([a]));
            if(!parts.length)continue;
            const point=writer.write(reader.read({type:"Polygon",coordinates:parts[0]}).getInteriorPoint()).coordinates;
            if(point?.length>=2)L.circleMarker([point[1],point[0]],{interactive:false,radius:0,opacity:0,fillOpacity:0})
              .bindTooltip(r.clase+" · "+fmt.format(r.ha)+" ha",{permanent:true,direction:"center",className:"corte-suelo-tooltip",opacity:1}).addTo(preview);
          }
        }catch(e){console.warn("Etiquetas de suelo",e);}
      }
      preview.addTo(mapa);
    }
  }
  function renderResult(){
    resultado.hidden=false;
    const covered=res.rows.filter(r=>r.clase!=="Sin cobertura").reduce((s,r)=>s+r.ha,0);
    const area=res.canal?.canal_modo?.startsWith("Área de riego"),relieve=res.canal?.canal_modo?.includes("relieve");
    $("#corteTotal").textContent=(res.canal?(relieve?(res.canal.relieve_continuidad==="riego"?"Área integrada estimada · Lado ":"Área estimada por relieve · Lado "):area?"Área de riego · Lado ":"Franja ")+res.canal.canal_lado.toLowerCase()+(relieve?" · Alcance máx.: "+fmtM.format(res.canal.relieve_distancia_max_m)+" m · Malla: "+res.canal.relieve_paso_m+" m":area?" · Límite: "+fmt.format(res.canal.limite_area_ha)+" ha":" · "+fmtM.format(res.canal.canal_ancho_m)+" m de ancho")+" · Canal: "+fmtM.format(res.canal.canal_longitud_m)+" m · Área conservada: ":"Área original: ")+fmt.format(res.total/10000)+" ha · Cobertura CIREN: "+fmt.format(covered)+" ha · UTM "+res.zone+"S (EPSG:"+res.epsg+") · "+res.cobertura;
    const summary=$("#corteSuperficies");
    summary.hidden=!area;
    if(area)summary.textContent="Superficie física total: "+fmt.format(res.total/10000)+" ha · Clases I–IV CIREN: "+fmt.format(res.rows.filter(r=>["I","II","III","IV"].includes(r.clase)).reduce((a,r)=>a+r.ha,0))+" ha (potencial según capacidad de uso; no acredita riego efectivo ni SMR hidráulica).";
    const tbody=$("#corteTabla tbody");tbody.replaceChildren();
    for(const row of res.rows){
      const tr=document.createElement("tr"), cell=document.createElement("td"), label=document.createElement("label"),
        check=document.createElement("input"), swatch=document.createElement("i");
      check.type="checkbox";check.checked=selected.has(row.clase);check.setAttribute("aria-label","Conservar "+row.clase);
      check.onchange=()=>{if(check.checked)selected.add(row.clase);else selected.delete(row.clase);updateSelection();};
      swatch.style.backgroundColor=row.feature.properties.color_ciren;
      label.append(check,swatch,["I","II","III","IV","V","VI","VII","VIII"].includes(row.clase)?"Clase "+row.clase:row.clase);
      cell.append(label);tr.append(cell);
      for(const val of [fmt.format(row.ha),pct.format(row.pct)+"%"]){const td=document.createElement("td");td.textContent=val;tr.append(td);}
      tbody.append(tr);
    }
    updateSelection();
    // Encuadrar la geometría sin interferir con el contorno ni sus coordenadas.
    const b=L.geoJSON(res.geometriaAnalizada).getBounds();
    if(b.isValid()&&!mapa.getBounds().contains(b))mapa.fitBounds(b,{...P.paddingVista(),maxZoom:18});
  }
  mostrar.onchange=updateSelection;etiquetas.onchange=updateSelection;
  function download(name,data,type){
    const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement("a");
    a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  const filename=()=>res.nombre.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/gi,"-").replace(/^-|-$/g,"").toLowerCase()||"poligono";
  geojson.onclick=()=>{
    if(!res||!chosen().length)return;
    download("recortes-suelos-"+filename()+".geojson",JSON.stringify({type:"FeatureCollection",features:chosen().map(r=>r.feature),
      area_original_ha:res.total/10000,...(res.canal?{analisis_canal:res.canal}:{}),epsg_calculo:res.epsg,ajuste_precision_m:res.precisionM,fuente:"CIREN / IDE MINAGRI",cobertura:res.cobertura}),"application/geo+json");
  };
  $("#corteCSV").onclick=()=>{
    if(!res)return;
    const num=n=>n.toFixed(6).replace(".",",");
    const q=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
    const canalCols=res.canal?[res.canal.canal_modo,res.canal.canal_lado,res.canal.canal_ancho_m===null?"":num(res.canal.canal_ancho_m),num(res.canal.canal_longitud_m),res.canal.canal_sentido_invertido?"Sí":"No",res.canal.canal_tramos,res.canal.limite_nombre??"",res.canal.limite_area_ha===undefined?"":num(res.canal.limite_area_ha),res.canal.lado_descartado_ha===undefined?"":num(res.canal.lado_descartado_ha),res.canal.no_colindante_ha===undefined?"":num(res.canal.no_colindante_ha),res.canal.relieve_fuente??"",res.canal.relieve_paso_m??"",res.canal.relieve_distancia_max_m??"",res.canal.relieve_pendiente_max_pct??"",res.canal.relieve_altura_max_m??"",res.canal.relieve_celdas_sin_datos??"",res.canal.relieve_version??"",res.canal.relieve_continuidad??"",res.canal.relieve_celdas_reparadas??"",res.canal.relieve_celdas_ladera??"",res.canal.relieve_celdas_cota??"",res.canal.relieve_alcanza_limite===undefined?"":res.canal.relieve_alcanza_limite?"Sí":"No",res.canal.relieve_partes??"",res.canal.relieve_anchura_valle_m??"",res.canal.relieve_celdas_pie_monte??"",res.canal.relieve_celdas_quebradas??"",res.canal.relieve_celdas_filtro_anchura??"",res.canal.relieve_respaldo===undefined?"":res.canal.relieve_respaldo?"Sí":"No",res.canal.relieve_ajuste_contorno_m2??"",res.canal.relieve_atribucion??"",res.canal.riego_fuente_hidrografia??"",res.canal.riego_fuente_cobertura??"",res.canal.riego_rios??"",res.canal.riego_margen_rio_m??"",res.canal.riego_margen_cultivo_m??"",res.canal.riego_usar_cultivos===undefined?"":res.canal.riego_usar_cultivos?"Sí":"No",res.canal.riego_celdas_rio??"",res.canal.riego_celdas_agua??"",res.canal.riego_celdas_cultivo??"",res.canal.riego_celdas_recorte_cultivo??"",res.canal.riego_estaciones_cultivo??""]:[];
    const lines=[["Elemento","Clase suelo","Área ha","Porcentaje","Selección","EPSG cálculo","Edición CIREN","Ajuste precisión UTM m",...(res.canal?["Modo canal","Lado","Ancho lateral m","Longitud eje m","Sentido invertido","Tramos","Límite","Área límite ha","Lado descartado ha","No colindante ha","Fuente relieve","Malla relieve m","Alcance relieve m","Pendiente máxima %","Altura máxima sobre eje m","Celdas sin datos","Versión relieve","Criterio continuidad","Celdas reparadas","Celdas ladera","Celdas cota","Toca alcance","Partes límite","Anchura valle m","Celdas pie de monte","Celdas quebradas","Celdas filtro anchura","DEM de respaldo","Ajuste contorno m²","Atribución DEM","Hidrografía","Cobertura agrícola","Ríos","Margen río m","Margen cultivo m","Guía cultivos","Celdas río","Celdas agua","Celdas cultivo","Celdas excluidas por borde agrícola","Estaciones con evidencia agrícola"]:[])],
      ...res.rows.map(r=>[res.nombre,r.clase,num(r.ha),num(r.pct),selected.has(r.clase)?"Sí":"No",res.epsg,r.feature.properties.edicion_ciren,num(res.precisionM),...canalCols]),
      [res.nombre,"TOTAL",num(res.total/10000),num(100),"",res.epsg,res.cobertura,num(res.precisionM),...canalCols]];
    download("superficies-suelos-"+filename()+".csv","\uFEFF"+lines.map(r=>r.map(q).join(";")).join("\r\n"),"text/csv;charset=utf-8");
  };
  $("#corteImprimir").onclick=async()=>{
    if(!res||!chosen().length)return;
    try{
      const list=chosen(),crs="+proj=utm +zone="+res.zone+" +south +datum=WGS84 +units=m +no_defs",xy=c=>window.proj4("EPSG:4326",crs,c.slice(0,2));
      const reader=new window.jsts.io.GeoJSONReader(),writer=new window.jsts.io.GeoJSONWriter();
      const items=list.map(r=>{
        const polys=G.multi(r.feature.geometry),largest=[...polys].sort((a,b)=>G.area([b])-G.area([a]))[0];
        const labelPoint=xy(writer.write(reader.read({type:"Polygon",coordinates:largest}).getInteriorPoint()).coordinates);
        return {name:r.clase,color:r.feature.properties.color_ciren,fill:true,labelPoint,parts:polys.flatMap(p=>p.map((ring,i)=>({type:"poly",hole:i>0,q:ring.map(xy)})))};
      });
      const focusPoints=items.flatMap(i=>i.parts.flatMap(p=>p.q));
      if(res.ejeCanal)items.push({name:"Canal",color:"#1269ff",canal:true,parts:C.lineas(res.ejeCanal).map(l=>({type:"line",q:l.map(xy)}))});
      await window.PredialPrint.open({title:"Área de riego · "+res.nombre,paper:$("#utmPrintPaper").value||"A4",epsg:res.epsg,items,focusPoints,detailIndex:-1,sat:true,grid:true,riego:{
        rows:list.map(r=>({clase:r.clase,ha:r.ha,color:r.feature.properties.color_ciren})),
        selected:list.reduce((s,r)=>s+r.ha,0),total:res.total/10000,regable:res.rows.filter(r=>["I","II","III","IV"].includes(r.clase)).reduce((s,r)=>s+r.ha,0),
        lado:res.canal?.canal_lado,cobertura:res.cobertura,terreno:res.canal?.relieve_fuente?res.canal.relieve_fuente+" · Malla "+res.canal.relieve_paso_m+" m · Pendiente "+res.canal.relieve_pendiente_max_pct+" % · Altura "+res.canal.relieve_altura_max_m+" m · Alcance "+res.canal.relieve_distancia_max_m+" m · "+(res.canal.relieve_continuidad==="riego"?"Relieve + ríos + cultivos · "+res.canal.riego_fuente_hidrografia+" · "+res.canal.riego_fuente_cobertura+" · Margen río "+res.canal.riego_margen_rio_m+" m · Guía agrícola "+(res.canal.riego_usar_cultivos?"sí (margen "+res.canal.riego_margen_cultivo_m+" m)":"no"):res.canal.relieve_continuidad==="pie"?"Pie de monte "+res.canal.relieve_anchura_valle_m+" m":res.canal.relieve_continuidad==="estricto"?"Estricto":"Valle continuo")+(res.canal.relieve_alcanza_limite?" · Toca alcance máximo":"")+(res.canal.relieve_atribucion?" · "+res.canal.relieve_atribucion:""):null}});
    }catch(e){say("No se pudo preparar el plano: "+e.message);}
  };
  guardar.onclick=()=>{
    if(!res||!chosen().length)return;
    try {
      const list=chosen().map(r=>JSON.parse(JSON.stringify(r.feature)));
      const counts=window.TrabajoUTM.guardarRecortes(list,res.nombre);
      mostrar.checked=false;updateSelection();
      say("Guardados "+counts.editables+" polígonos editables"+(counts.complejos?" y "+counts.complejos+" partes preservadas como capa vectorial (con huecos, extensas o numerosas).":".")+" El original continúa intacto.");
    } catch(e){say(e.message);}
  };
  refresh();
})();


