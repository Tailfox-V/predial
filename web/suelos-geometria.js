/* Intersección vectorial y área planimétrica en WGS84 / UTM. */
((root) => {
  "use strict";
  const CODIGOS=["I","II","III","IV","V","VI","VII","VIII","N.C.","Sin clase","Solape de clases","Sin cobertura"];
  function multi(g) {
    if (!g) return [];
    if (g.type==="Polygon") return [g.coordinates];
    if (g.type==="MultiPolygon") return g.coordinates;
    if (g.type==="GeometryCollection") return g.geometries.flatMap(multi);
    return [];
  }
  function extension(g) {
    const p=multi(g); if (!p.length) throw Error("El elemento no contiene polígonos.");
    let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity,n=0;
    for (const rings of p) for (const ring of rings) {
      if (ring.length<4) throw Error("Anillo de polígono incompleto.");
      for (const c of ring) {
        if (!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180||c[1]>0||c[1]<-80) throw Error("Se requieren coordenadas WGS84 en el hemisferio sur.");
        west=Math.min(west,c[0]); east=Math.max(east,c[0]); south=Math.min(south,c[1]); north=Math.max(north,c[1]); n++;
      }
    }
    if (n<4||east<=west||north<=south) throw Error("Polígono sin superficie.");
    return [west,south,east,north];
  }
  function ringArea(r) {
    if (r.length<3) return 0;
    const [x,y]=r[0]; let a=0;
    for(let i=0;i<r.length;i++){const c=r[i],d=r[(i+1)%r.length];a+=(c[0]-x)*(d[1]-y)-(d[0]-x)*(c[1]-y);}
    return Math.abs(a)/2;
  }
  function area(mp) { return mp.reduce((s,p)=>s+p.reduce((t,r,i)=>t+(i?-1:1)*ringArea(r),0),0); }
  function clase(value) {
    const t=String(value??"").trim().toUpperCase().replace(/^CLASE\s+/,"");
    if(CODIGOS.slice(0,8).includes(t))return t;
    if(/^N\.?\s*C\.?$/.test(t))return "N.C.";
    return "Sin clase";
  }
  function analizar(g,suelos,opciones={}){
    try{return analizarExacto(g,suelos,opciones,0);}
    catch(first){
      // Los servicios vectoriales pueden tener aristas casi coincidentes. Una
      // cuantización local de milímetros (como máximo un centímetro) evita
      // errores de cierre sin aplicar simplificaciones ni un buffer al área.
      if(!/Unable to|sweep|ring|segment|balance de superficies|TopologyException/i.test(first.message))throw first;
      let last=first;
      for(const precision of [.001,.01]){
        try{return analizarExacto(g,suelos,opciones,precision);}catch(e){last=e;}
      }
      // Conservar el error si no hay un balance geométrico verificable.
      throw Error("No se pudo cerrar el recorte incluso con precisión centimétrica. Revisa las geometrías. "+last.message);
    }
  }
  function analizarExacto(g, suelos, opciones={}, precision=0) {
    const pc=root.polygonClipping, proj=root.proj4;
    if(!pc||!proj)throw Error("No se pudieron cargar las bibliotecas de geometría. Recarga la página.");
    const bbox=extension(g);
    const zone=Number.isInteger(opciones.zone)&&opciones.zone>=1&&opciones.zone<=60?opciones.zone:Math.max(1,Math.min(60, Math.floor(((bbox[0]+bbox[2])/2+180)/6)+1));
    const epsg=32700+zone, crs="+proj=utm +zone="+zone+" +south +datum=WGS84 +units=m +no_defs";
    if(bbox[2]-bbox[0]>3||bbox[3]-bbox[1]>2)throw Error("El contorno es demasiado extenso para un cálculo UTM local. Divídelo en zonas más pequeñas.");
    // Mover el origen de cálculo cerca del polígono mejora la estabilidad numérica.
    const base=proj("EPSG:4326",crs,[(bbox[0]+bbox[2])/2,(bbox[1]+bbox[3])/2]);
    const project=coords=>{const q=proj("EPSG:4326",crs,coords.slice(0,2));if(!q.every(Number.isFinite))throw Error("Vértice no proyectable a UTM.");return [q[0]-base[0],q[1]-base[1]].map(v=>precision?Math.round(v/precision)*precision:v);};
    const unproject=q=>proj(crs,"EPSG:4326",[q[0]+base[0],q[1]+base[1]]);
    const mapCoords=(mp,fn)=>mp.map(p=>p.map(r=>r.map(fn)));
    const subject=pc.union(mapCoords(multi(g),project));
    const total=area(subject);
    if(!Number.isFinite(total)||total<.01)throw Error("El polígono no tiene superficie medible.");
    const groups=new Map(), sources=new Map();
    // Intersectar primero evita unir grandes superficies fuera del contorno.
    for(const f of suelos) {
      const polygons=multi(f.geometry);
      if(!polygons.length)throw Error("Geometría CIREN no poligonal.");
      const clipped=pc.intersection(subject,mapCoords(polygons,project));
      if(!clipped.length)continue;
      const c=clase(f.properties?.clase_ciren);
      if(!groups.has(c)){groups.set(c,[]);sources.set(c,new Set());}
      groups.get(c).push(clipped);
      const p=f.properties||{}; sources.get(c).add([p.region_ciren,p.anio_ciren].filter(Boolean).join(" "));
    }
    function unionMany(list) {
      // Agrupar en lotes evita superar el límite de argumentos del navegador.
      let out=[];
      for(let i=0;i<list.length;i+=40)out=pc.union(...(out.length?[out]:[]),...list.slice(i,i+40));
      return out;
    }
    const united=new Map();
    let covered=[],conflict=[];
    for(const [c,list] of groups) {
      const u=unionMany(list); united.set(c,u);
      if(covered.length) {
        const overlap=pc.intersection(covered,u);
        if(overlap.length)conflict=unionMany([conflict,overlap].filter(x=>x.length));
      }
      covered=unionMany([covered,u].filter(x=>x.length));
    }
    const pieces=new Map();
    for(const [c,u] of united)pieces.set(c,conflict.length?pc.difference(u,conflict):u);
    if(conflict.length)pieces.set("Solape de clases",conflict);
    const uncovered=covered.length?pc.difference(subject,covered):subject;
    if(uncovered.length)pieces.set("Sin cobertura",uncovered);
    const rows=[];
    for(const c of CODIGOS) {
      const mp=pieces.get(c)||[]; if(!mp.length)continue;
      const m2=area(mp); if(!Number.isFinite(m2)||m2<0)throw Error("Área de recorte inválida.");
      if(m2<=1e-5)continue;
      const ha=m2/10000, pct=m2/total*100;
      const source=c==="Solape de clases"?[...new Set([...sources.values()].flatMap(x=>[...x]))].join(" / "):[...(sources.get(c)||[])].join(" / ");
      const coord=mapCoords(mp,unproject);
      const feature={type:"Feature",properties:{name:(opciones.nombre||"Polígono")+" · "+c,
        clase_suelo:c,area_ha:ha,porcentaje:pct,epsg_calculo:epsg,fuente:"CIREN / IDE MINAGRI",edicion_ciren:source,ajuste_precision_m:precision},
        geometry:coord.length===1?{type:"Polygon",coordinates:coord[0]}:{type:"MultiPolygon",coordinates:coord}};
      rows.push({clase:c,m2,ha,pct,feature});
    }
    const sum=rows.reduce((s,r)=>s+r.m2,0);
    if(Math.abs(sum-total)>Math.max(.01,total*1e-7))throw Error("No pudo cerrarse el balance de superficies. Revisa la geometría.");
    return {total,epsg,zone,rows,bbox,precisionM:precision};
  }
  root.SuelosGeometria={multi,extension,analizar,area,clase};
})(window);

