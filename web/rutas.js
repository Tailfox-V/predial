/* Planificador vial OSRM: solicitudes explícitas, geometrias de carretera y pasos. */
(() => {
  "use strict";
  const endpoint="https://routing.openstreetmap.de/routed-car/route/v1/driving/";
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const km=m=>(m/1000).toFixed(2)+" km";
  const dist=m=>m>=1000?km(m):Math.round(m)+" m";
  const time=s=>{if(s<60)return Math.round(s)+" s";const m=Math.round(s/60);return m>=60?Math.floor(m/60)+" h "+m%60+" min":m+" min";};
  const road=s=>[s.name,s.ref].filter((x,i,a)=>x&&a.indexOf(x)===i&&!(i&&a[0]?.includes(x))).join(" · ");
  const dirs={"left":"a la izquierda","right":"a la derecha","slight left":"ligeramente a la izquierda","slight right":"ligeramente a la derecha","sharp left":"pronunciadamente a la izquierda","sharp right":"pronunciadamente a la derecha","straight":"recto","uturn":"en U"};
  function instruction(s,leg,last){
    const m=s.maneuver||{}, d=dirs[m.modifier]||"",via=road(s), on=via?" por "+via:"";
    switch(m.type){
      case "depart":return (leg?"Continúa desde la parada "+leg:"Inicia el recorrido")+on;
      case "arrive":return last?"Llegada al destino":"Llegada a la parada "+(leg+1);
      case "roundabout":case "rotary":case "roundabout turn":return "Entra en la rotonda"+(m.exit?", toma la salida "+m.exit:"")+on;
      case "exit roundabout":case "exit rotary":return "Sal de la rotonda"+(m.exit?" por la salida "+m.exit:"")+on;
      case "fork":return "En la bifurcación, mantente "+(d||"en el camino indicado")+on;
      case "merge":return "Incorpórate "+d+on;
      case "on ramp":return "Toma el acceso "+d+on;
      case "off ramp":return "Toma la salida "+d+on;
      case "turn":case "end of road":return "Gira "+(d||"según el trazado")+on;
      case "new name":return "Continúa"+on;
      case "continue":case "notification":return "Continúa "+d+on;
      default:return "Sigue el trazado "+d+on;
    }
  }
  function steps(route){
    const out=[];let total=0,elapsed=0;
    route.legs.forEach((leg,i)=>leg.steps.forEach(s=>{
      const length=s.distance||0,seconds=s.duration||0;
      out.push({n:out.length+1,leg:i+1,instruction:instruction(s,i,i===route.legs.length-1),road:road(s),distance:length,duration:seconds,start:total,end:total+length,elapsed:elapsed+seconds,coord:s.maneuver?.location});
      total+=length;elapsed+=seconds;
    }));
    return out;
  }
  let ctx,points={a:null,b:null,via:[]},selection="a",route=null,request=null,lastRequest=0,opened=false,layer,markers,seq=0;
  const $=id=>document.getElementById(id);
  function say(s){$("rutaStatus").textContent=s;}
  function init(context){
    ctx=context;
    $("utmRoutePanel").innerHTML=`<header><strong>Ruta por carretera</strong></header>
      <p id="rutaStatus" role="status">Marca el origen A en el mapa.</p>
      <div class="utm-row"><button id="rutaA" aria-pressed="true">Origen A</button><button id="rutaB" aria-pressed="false">Destino B</button><button id="rutaVia" aria-pressed="false">+ Parada</button></div>
      <div id="rutaPoints"></div><div class="utm-row"><button id="rutaReverse">Invertir A/B</button><button id="rutaCalc" disabled>Calcular ruta</button><button id="rutaClear">Limpiar ruta</button></div>
      <div id="rutaResult" hidden><label for="rutaName">Nombre del recorrido</label><input id="rutaName" value="Ruta de acceso" maxlength="100"><div id="rutaSummary"></div>
      <div class="utm-row"><button id="rutaFit">Ver ruta completa</button><button id="rutaCsv">CSV itinerario</button><button id="rutaPrint">Imprimir itinerario</button></div>
      <div id="rutaSteps"></div></div>
      <p class="ruta-source">Direcciones estimadas: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM / FOSSGIS</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Corregir mapa</a>. Al calcular se envían las coordenadas al proveedor. No hay tráfico ni cierres en tiempo real.</p>`;
    layer=L.layerGroup().addTo(ctx.mapa);markers=L.layerGroup().addTo(ctx.mapa);
    for(const [id,key] of [["rutaA","a"],["rutaB","b"],["rutaVia","via"]])$(id).onclick=()=>choose(key);
    $("rutaReverse").onclick=()=>{invalidate();[points.a,points.b]=[points.b,points.a];points.via.reverse();selection=points.a&&points.b?null:points.a?"b":"a";render();say("Puntos invertidos.");};
    $("rutaCalc").onclick=calculate;
    $("rutaClear").onclick=()=>{invalidate();points={a:null,b:null,via:[]};choose("a");render();};
    $("rutaFit").onclick=fit;
    $("rutaName").oninput=()=>ctx.changed?.();
    $("rutaCsv").onclick=csv;
    $("rutaPrint").onclick=print;
    render();
  }
  function active(on){if(!ctx)return;opened=on;$("utmRoutePanel").hidden=!on;render();if(on){if(!points.a)choose("a");else if(!points.b)choose("b");else if(!route)say("Calcula la ruta o modifica sus puntos.");}}
  function choose(key){
    if(!opened)return;
    if(key==="via"&&points.via.length>=8)return say("Máximo ocho paradas intermedias.");
    selection=key;
    for(const [id,k] of [["rutaA","a"],["rutaB","b"],["rutaVia","via"]])$(id).setAttribute("aria-pressed",String(key===k));
    say("Marca "+(key==="a"?"el origen A":key==="b"?"el destino B":"la parada intermedia")+" en el mapa o introduce sus coordenadas UTM.");
  }
  function invalidate(){seq++;request?.abort();request=null;route=null;layer.clearLayers();$("rutaResult").hidden=true;ctx.changed?.();}
  function pick(c){
    if(!opened)return;
    if(!selection)return say("Selecciona Origen A, Destino B o + Parada para modificar el recorrido.");
    if(!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1])||c[1]>0||c[1]<-80||Math.abs(c[0])>180)return say("Coordenadas fuera del área UTM Sur.");
    const key=selection;invalidate();
    if(key==="via")points.via.push(c.slice());else points[key]=c.slice();
    selection=null;
    render();
    if(!points.a)choose("a");else if(!points.b)choose("b");else say("Puntos definidos. Pulsa Calcular ruta; puedes añadir paradas.");
  }
  function ordered(){return [points.a,...points.via,points.b].filter(Boolean);}
  function coord(c){try{const [e,n]=ctx.xy(c);return "E "+e.toFixed(2)+" · N "+n.toFixed(2);}catch{return "UTM no disponible";}}
  function render(){
    if(!ctx)return;
    markers.clearLayers();const list=$("rutaPoints");list.replaceChildren();
    const entries=[["A · Origen","a",points.a],...points.via.map((c,i)=>["Parada "+(i+1),i,c]),["B · Destino","b",points.b]];
    for(const [label,key,c] of entries){
      const row=document.createElement("div");row.className="ruta-point";const labelEl=document.createElement("span");labelEl.textContent=label+(c?" · "+coord(c):" · sin definir");row.append(labelEl);
      if(c){
        const del=document.createElement("button");del.textContent="×";del.title="Quitar "+label;del.onclick=()=>{invalidate();if(typeof key==="number")points.via.splice(key,1);else points[key]=null;render();say(label+" eliminado.");};row.append(del);
        const icon=L.divIcon({className:"ruta-marker "+(key==="a"?"a":key==="b"?"b":"via"),html:key==="a"?"A":key==="b"?"B":String(key+1),iconSize:[26,26],iconAnchor:[13,13]});
        const marker=L.marker([c[1],c[0]],{icon,draggable:opened,keyboard:opened,title:label,interactive:opened,bubblingMouseEvents:false}).addTo(markers);
        marker.on("dragend",()=>{const p=marker.getLatLng();invalidate();if(typeof key==="number")points.via[key]=[p.lng,p.lat];else points[key]=[p.lng,p.lat];render();say("Punto movido. Vuelve a calcular la ruta.");});
      }
      list.append(row);
    }
    for(const [id,key] of [["rutaA","a"],["rutaB","b"],["rutaVia","via"]])$(id).setAttribute("aria-pressed",String(selection===key));
    $("rutaCalc").disabled=!points.a||!points.b||Boolean(request);
    $("rutaReverse").disabled=!points.a||!points.b;
    if(route)renderResult();
  }
  async function calculate(){
    if(!points.a||!points.b||request)return;
    if(Date.now()-lastRequest<1000)return say("Espera un segundo antes de volver a calcular.");
    const coords=ordered();if(coords.some((p,i)=>i&&p[0]===coords[i-1][0]&&p[1]===coords[i-1][1]))return say("Hay puntos consecutivos iguales.");
    invalidate();selection=null;const token=seq;const ctrl=new AbortController();request=ctrl;lastRequest=Date.now();render();say("Calculando recorrido por la red vial…");
    const timer=setTimeout(()=>ctrl.abort(),30000);
    try{
      const query=coords.map(c=>c.map(x=>x.toFixed(6)).join(",")).join(";");
      const url=endpoint+query+"?overview=full&geometries=geojson&steps=true&alternatives=false";
      const res=await fetch(url,{signal:ctrl.signal});
      if(!res.ok)throw Error("Servicio de rutas no disponible (HTTP "+res.status+").");
      const data=await res.json();if(token!==seq)return;
      const r=data.routes?.[0];if(data.code!=="Ok"||!r?.geometry?.coordinates?.length||!r.legs?.length)throw Error("No se encontró una ruta transitable entre los puntos.");
      route={data:r,steps:steps(r),waypoints:data.waypoints||[],requested:coords};
      layer.clearLayers();
      const latlngs=r.geometry.coordinates.map(([x,y])=>[y,x]);
      L.polyline(latlngs,{color:"#102b42",weight:8,opacity:.95,interactive:false}).addTo(layer);
      L.polyline(latlngs,{color:"#36adff",weight:4.5,opacity:1,interactive:false,attribution:'Rutas: OSRM / FOSSGIS · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://www.openstreetmap.org/fixthemap">Corregir mapa</a>'}).addTo(layer);
      // Las uniones a puntos fuera de carretera son discontinuas, no forman parte del recorrido vial.
      route.waypoints.forEach((w,i)=>{if(w.distance>10&&coords[i]&&w.location)L.polyline([[coords[i][1],coords[i][0]],[w.location[1],w.location[0]]],{color:"#ffba53",weight:2,dashArray:"6 5",interactive:false}).addTo(layer);});
      renderResult();fit();ctx.changed?.();say("Ruta calculada. Consulta el itinerario hasta el destino.");
    }catch(e){if(token===seq)say(e.name==="AbortError"?"La solicitud se agotó. Intenta de nuevo.":e.message||"No se pudo calcular la ruta.");}
    finally{clearTimeout(timer);if(token===seq){request=null;render();}}
  }
  function fit(){if(route){const bounds=L.latLngBounds(route.data.geometry.coordinates.map(([x,y])=>[y,x]));ctx.mapa.fitBounds(bounds,{padding:[55,55],maxZoom:17});}}
  function renderResult(){
    if(!route)return;
    $("rutaResult").hidden=false;const r=route.data;const far=route.waypoints.filter(w=>w.distance>50);
    $("rutaSummary").textContent=km(r.distance)+" · "+time(r.duration)+" estimados · "+route.steps.length+" instrucciones"+(far.length?" · Aviso: "+far.length+" punto(s) a más de 50 m de la vía.":"");
    const list=$("rutaSteps");list.replaceChildren();
    for(const s of route.steps){
      const b=document.createElement("button");b.className="ruta-step";b.type="button";
      const t=document.createElement("strong");t.textContent=s.n+". "+s.instruction;
      const m=document.createElement("span");m.textContent=dist(s.distance)+" · "+time(s.duration)+" · km "+(s.start/1000).toFixed(3)+" → "+(s.end/1000).toFixed(3);
      b.append(t,m);b.onclick=()=>{if(s.coord)ctx.mapa.setView([s.coord[1],s.coord[0]],Math.max(16,ctx.mapa.getZoom()));};list.append(b);
    }
  }
  function routeName(){return $("rutaName").value.trim()||"Ruta de acceso";}
  function geometria(){
    if(!route)return [];
    const name=routeName(),r=route.data,fs=[{type:"Feature",properties:{name,source:"OSRM / FOSSGIS · © OpenStreetMap"},geometry:r.geometry}];
    const pts=route.waypoints.map(w=>w.location).filter(Boolean);
    pts.forEach((c,i)=>fs.push({type:"Feature",properties:{name:i===0?"Inicio · "+name:i===pts.length-1?"Destino · "+name:"Parada "+i+" · "+name},geometry:{type:"Point",coordinates:c}}));
    return fs;
  }
  function csv(){
    if(!route)return;const quote=x=>'"'+String(x??"").replaceAll('"','""')+'"';
    const rows=[["Paso","Tramo","Instrucción","Vía","Distancia_m","Tiempo_s","Km_inicio","Km_fin","Este_m","Norte_m","EPSG","Fuente"],...route.steps.map(s=>{const q=s.coord?ctx.xy(s.coord):["",""];return [s.n,s.leg,s.instruction,s.road,s.distance.toFixed(1),s.duration.toFixed(1),(s.start/1000).toFixed(3),(s.end/1000).toFixed(3),...q.map(v=>typeof v==="number"?v.toFixed(2):v),32700+ctx.zone(),"OSRM / FOSSGIS · © OpenStreetMap"];})];
    ctx.download("itinerario-vial.csv","\uFEFF"+rows.map(r=>r.map(quote).join(";")).join("\r\n"),"text/csv");
  }
  function print(){
    if(!route)return;const w=window.open("","_blank");if(!w)return say("Permite ventanas emergentes para imprimir.");
    const rows=route.steps.map(s=>'<tr><td>'+s.n+'</td><td>'+esc(s.instruction)+'</td><td>'+esc(s.road||"—")+'</td><td>'+dist(s.distance)+'</td><td>'+time(s.duration)+'</td><td>'+(s.end/1000).toFixed(3)+'</td><td>'+esc(s.coord?coord(s.coord):"—")+'</td></tr>').join("");
    w.document.write('<!doctype html><html lang="es"><meta charset="utf-8"><title>Itinerario vial</title><style>@page{size:A4 landscape;margin:12mm}body{font:12px Arial;color:#152332}h1{margin:0}table{border-collapse:collapse;width:100%;margin-top:14px}th,td{border:1px solid #b2bbc3;padding:6px;text-align:left}th{background:#e4edf4}tr{break-inside:avoid}thead{display:table-header-group}@media print{button{display:none}}</style><button onclick="print()">Imprimir / PDF</button><h1>'+esc(routeName())+'</h1><p>'+km(route.data.distance)+' · '+time(route.data.duration)+' estimados · WGS84 / UTM '+ctx.zone()+'S (EPSG:'+(32700+ctx.zone())+')</p><p>Itinerario referencial. No considera tráfico ni cierres en tiempo real. Verifica el estado de la vía antes de conducir.</p><table><thead><tr><th>Paso</th><th>Instrucción</th><th>Vía</th><th>Distancia</th><th>Tiempo</th><th>Km acumulado</th><th>UTM del giro</th></tr></thead><tbody>'+rows+'</tbody></table><p>Fuente: OSRM / FOSSGIS · © OpenStreetMap contributors.</p></html>');w.document.close();
  }
  window.RutasPredial={init,active,pick,geometria,refresh:render};
})();
