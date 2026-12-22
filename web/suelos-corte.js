/* Cortador de polígonos por capacidad de uso de suelo CIREN. */
(() => {
  "use strict";
  const P=window.Predial, S=window.SuelosCiren, G=window.SuelosGeometria;
  if(!P||!S||!G)return;
  const {mapa,$}=P, panel=$("#corteSuelos"), abrirBtn=$("#btnCorteSuelos"),
    origen=$("#corteOrigen"), region=$("#corteRegion"), estado=$("#corteEstado"),
    calcular=$("#corteCalcular"), cancelar=$("#corteCancelar"), resultado=$("#corteResultado"),
    mostrar=$("#corteMostrar"), guardar=$("#corteGuardar"), geojson=$("#corteGeoJSON");
  const colors=new Map([...S.clases,["Sin clase","#9e9e9e"],["Solape de clases","#fa4bff"],["Sin cobertura","#c1c1c1"]]);
  const fmt=new Intl.NumberFormat("es-CL",{minimumFractionDigits:4,maximumFractionDigits:4});
  const pct=new Intl.NumberFormat("es-CL",{minimumFractionDigits:2,maximumFractionDigits:2});
  let sources=[], job=null, res=null, selected=new Set(), preview=null;
  const say=t=>estado.textContent=t;
  function opt(select,value,label) {
    const o=document.createElement("option");o.value=value;o.textContent=label;select.append(o);
  }
  opt(region,"all","Todas las capas regionales disponibles");
  S.regiones.forEach(([n,y],id)=>opt(region,String(id),n+" · "+y));
  function current(){return sources.find(s=>s.id===origen.value);}
  const signature=s=>s?JSON.stringify(s.f.geometry):null;
  function busy(si){calcular.disabled=si||!current();cancelar.hidden=!si;origen.disabled=si;region.disabled=si;}
  function clearPreview(){if(preview){mapa.removeLayer(preview);preview=null;}}
  function reset(){
    if(job){job.controller.abort();job=null;}
    clearPreview();res=null;selected.clear();resultado.hidden=true;busy(false);
  }
  function refresh(){
    const old=origen.value;
    sources=[...(window.TrabajoUTM?.poligonos()||[]).map(s=>({...s,tipo:"UTM"})),
      ...(window.PlanoPredial?.poligonos()||[]).map(s=>({...s,tipo:"Plano"})),
      ...(window.CapaPredial?.poligonos()||[]).map(s=>({...s,tipo:"Archivo"}))]
      .filter(s=>G.multi(s.f?.geometry).length);
    origen.replaceChildren();
    if(!sources.length)opt(origen,"","No hay polígonos terminados");
    else {
      for(const s of sources)opt(origen,s.id,s.tipo+" · "+(s.nombre||s.f.properties?.name||"Polígono"));
      if(sources.some(s=>s.id===old))origen.value=old;
    }
    if((res||job)&&(current()?.id!==(res||job).sourceId||signature(current())!==(res||job).signature)){
      reset();say("El contorno de origen cambió. Vuelve a calcular.");
    } else if(!res&&!job) say(sources.length?"Selecciona el polígono y pulsa Intersectar.":"Dibuja y termina un polígono UTM, selecciona un predio o importa un archivo.");
    busy(Boolean(job));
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
  origen.onchange=()=>{reset();say("Polígono seleccionado. Pulsa Intersectar.");};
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
  calcular.onclick=async()=>{
    if(job)return;
    const source=current();if(!source)return;
    if(!window.polygonClipping||!window.proj4){say("No se cargaron las bibliotecas geométricas. Recarga la página.");return;}
    reset();
    const controller=new AbortController(), activeJob={controller,sourceId:source.id,signature:signature(source)};
    job=activeJob;busy(true);
    const timer=setTimeout(()=>controller.abort(),120000);
    const regionValue=region.value, ids=regionValue==="all"?S.regiones.map((_,i)=>i):[Number(regionValue)];
    const nombre=source.nombre||source.f.properties?.name||"Polígono";
    try{
      const g=JSON.parse(JSON.stringify(source.f.geometry)), bbox=G.extension(g);
      if(bbox[2]-bbox[0]>3||bbox[3]-bbox[1]>2)throw Error("Divide el polígono en contornos de menor extensión.");
      say("Buscando polígonos originales de CIREN…");
      const fs=await query(ids,bbox,controller,activeJob);
      if(job!==activeJob||controller.signal.aborted)return;
      say("Intersectando geometrías y calculando áreas UTM…");
      // Permitir que el mensaje se pinte antes de la operación geométrica.
      await new Promise(r=>setTimeout(r,0));
      if(job!==activeJob||controller.signal.aborted)return;
      const data=G.analizar(g,fs,{nombre});
      if(job!==activeJob)return;
      data.rows.forEach(row=>row.feature.properties.color_ciren=colors.get(row.clase));
      res={...data,nombre,sourceId:activeJob.sourceId,signature:activeJob.signature,
        cobertura:regionValue==="all"?"Todas las capas regionales":S.regiones[+regionValue].join(" · ")};
      selected=new Set(res.rows.map(r=>r.clase));mostrar.checked=true;
      renderResult();
      say("Intersección terminada · "+fs.length+" polígonos fuente consultados.");
    }catch(e){
      controller.abort();
      if(job===activeJob)say(e.name==="AbortError"?"La consulta superó el tiempo de espera. Reduce el contorno o selecciona una región.":"No se pudo calcular: "+e.message);
    }finally{
      clearTimeout(timer);
      if(job===activeJob){job=null;busy(false);}
    }
  };
  function chosen(){return res?res.rows.filter(r=>selected.has(r.clase)):[];}
  function updateSelection(){
    if(!res)return;
    const list=chosen(), area=list.reduce((s,r)=>s+r.ha,0);
    $("#corteSeleccion").textContent="Selección: "+fmt.format(area)+" ha · "+pct.format(area/(res.total/10000)*100)+"%";
    guardar.disabled=geojson.disabled=!list.length;
    clearPreview();
    if(mostrar.checked&&list.length){
      preview=L.geoJSON({type:"FeatureCollection",features:list.map(r=>r.feature)},{interactive:false,style:f=>{
        const col=f.properties.color_ciren;return {color:col,weight:2,fillColor:col,fillOpacity:.62,dashArray:f.properties.clase_suelo==="Sin cobertura"?"5 5":undefined};
      }}).addTo(mapa);
    }
  }
  function renderResult(){
    resultado.hidden=false;
    const covered=res.rows.filter(r=>r.clase!=="Sin cobertura").reduce((s,r)=>s+r.ha,0);
    $("#corteTotal").textContent="Área original: "+fmt.format(res.total/10000)+" ha · Cobertura CIREN: "+fmt.format(covered)+" ha · UTM "+res.zone+"S (EPSG:"+res.epsg+") · "+res.cobertura;
    const tbody=$("#corteTabla tbody");tbody.replaceChildren();
    for(const row of res.rows){
      const tr=document.createElement("tr"), cell=document.createElement("td"), label=document.createElement("label"),
        check=document.createElement("input"), swatch=document.createElement("i");
      check.type="checkbox";check.checked=selected.has(row.clase);check.setAttribute("aria-label","Conservar "+row.clase);
      check.onchange=()=>{if(check.checked)selected.add(row.clase);else selected.delete(row.clase);updateSelection();};
      swatch.style.backgroundColor=colors.get(row.clase);
      label.append(check,swatch,["I","II","III","IV","V","VI","VII","VIII"].includes(row.clase)?"Clase "+row.clase:row.clase);
      cell.append(label);tr.append(cell);
      for(const val of [fmt.format(row.ha),pct.format(row.pct)+"%"]){const td=document.createElement("td");td.textContent=val;tr.append(td);}
      tbody.append(tr);
    }
    updateSelection();
    // Encuadrar la geometría sin interferir con el contorno ni sus coordenadas.
    const b=L.geoJSON(current().f).getBounds();
    if(b.isValid()&&!mapa.getBounds().contains(b))mapa.fitBounds(b,{...P.paddingVista(),maxZoom:18});
  }
  mostrar.onchange=updateSelection;
  function download(name,data,type){
    const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement("a");
    a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  const filename=()=>res.nombre.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/gi,"-").replace(/^-|-$/g,"").toLowerCase()||"poligono";
  geojson.onclick=()=>{
    if(!res||!chosen().length)return;
    download("recortes-suelos-"+filename()+".geojson",JSON.stringify({type:"FeatureCollection",features:chosen().map(r=>r.feature),
      area_original_ha:res.total/10000,epsg_calculo:res.epsg,fuente:"CIREN / IDE MINAGRI",cobertura:res.cobertura}),"application/geo+json");
  };
  $("#corteCSV").onclick=()=>{
    if(!res)return;
    const num=n=>n.toFixed(6).replace(".",",");
    const q=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
    const lines=[["Polígono","Clase suelo","Área ha","Porcentaje","Selección","EPSG cálculo","Edición CIREN"],
      ...res.rows.map(r=>[res.nombre,r.clase,num(r.ha),num(r.pct),selected.has(r.clase)?"Sí":"No",res.epsg,r.feature.properties.edicion_ciren]),
      [res.nombre,"TOTAL",num(res.total/10000),num(100),"",res.epsg,res.cobertura]];
    download("superficies-suelos-"+filename()+".csv","\uFEFF"+lines.map(r=>r.map(q).join(";")).join("\r\n"),"text/csv;charset=utf-8");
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
