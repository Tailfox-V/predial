/* Franja unilateral de un eje de canal, con orientación explícita en UTM. */
((root)=>{
  "use strict";
  function lineas(g){
    if(!g)return [];
    if(g.type==="LineString")return [g.coordinates];
    if(g.type==="MultiLineString")return g.coordinates;
    if(g.type==="GeometryCollection")return g.geometries.flatMap(lineas);
    return [];
  }
  function franja(geom,{lado="left",ancho=100,invertir=false}={}){
    if(!root.jsts?.operation?.buffer||!root.proj4||!root.polygonClipping)throw Error("La biblioteca de franjas laterales no está disponible. Recarga la página.");
    if(!["left","right"].includes(lado)||!Number.isFinite(ancho)||ancho<1||ancho>20000)throw Error("Indica un ancho entre 1 y 20.000 m.");
    const input=lineas(geom);
    if(!input.length)throw Error("Selecciona una línea de canal.");
    let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity,vertices=0;
    for(const line of input)for(const c of line){
      if(!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180||c[1]>0||c[1]<-80)throw Error("La línea debe estar en coordenadas WGS84, hemisferio sur.");
      w=Math.min(w,c[0]);s=Math.min(s,c[1]);e=Math.max(e,c[0]);n=Math.max(n,c[1]);vertices++;
    }
    if(vertices<2||e-w>3||n-s>2)throw Error("El trazado no es válido o es demasiado extenso. Divídelo en tramos locales.");
    if(vertices>30000)throw Error("El trazado supera 30.000 vértices. Divide el KMZ en tramos.");
    const zone=Math.max(1,Math.min(60,Math.floor(((w+e)/2+180)/6)+1));
    const crs="+proj=utm +zone="+zone+" +south +datum=WGS84 +units=m +no_defs",epsg=32700+zone;
    const project=c=>root.proj4("EPSG:4326",crs,c.slice(0,2));
    const unproject=c=>root.proj4(crs,"EPSG:4326",c);
    const read=new root.jsts.io.GeoJSONReader(),write=new root.jsts.io.GeoJSONWriter();
    const {BufferOp,BufferParameters}=root.jsts.operation.buffer;
    const parameters=new BufferParameters();
    parameters.setSingleSided(true);parameters.setQuadrantSegments(16);
    parameters.setJoinStyle(BufferParameters.JOIN_ROUND);
    // Desactivar simplificación de la curva si está disponible, respetando el eje.
    parameters.setSimplifyFactor?.(0);
    const distance=lado==="left"?ancho:-ancho, partes=[], paths=[], bufferList=[];
    let longitud=0;
    for(const rawLine of input){
      const clean=[];
      for(const raw of rawLine){
        const c=raw.slice(0,2), q=project(c);
        if(!q.every(Number.isFinite))throw Error("Hay coordenadas fuera de UTM.");
        const prior=clean.at(-1);
        if(!prior||Math.hypot(q[0]-prior.q[0],q[1]-prior.q[1])>1e-6)clean.push({c,q});
      }
      if(clean.length<2)continue;
      if(invertir)clean.reverse();
      const line=clean.map(x=>x.q), route=clean.map(x=>x.c);
      for(let i=1;i<line.length;i++)longitud+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
      const result=BufferOp.bufferOp(read.read({type:"LineString",coordinates:line}),distance,parameters);
      if(!result||result.isEmpty())throw Error("No se pudo generar la franja lateral de un tramo.");
      const gj=write.write(result), mp=gj.type==="Polygon"?[gj.coordinates]:gj.type==="MultiPolygon"?gj.coordinates:[];
      if(!mp.length)throw Error("La franja resultante no es poligonal.");
      bufferList.push(mp);paths.push(route);partes.push({inicio:route[0],fin:route.at(-1)});
    }
    if(!bufferList.length||longitud<.01)throw Error("La línea no tiene longitud.");
    // Unir franjas de varios tramos para evitar duplicar hectáreas.
    let unido=[];
    for(let i=0;i<bufferList.length;i+=30)unido=root.polygonClipping.union(...(unido.length?[unido]:[]),...bufferList.slice(i,i+30));
    const m2=root.SuelosGeometria.area(unido);
    if(!Number.isFinite(m2)||m2<=0)throw Error("La franja no tiene superficie válida.");
    const coords=unido.map(p=>p.map(r=>r.map(unproject)));
    return {geometry:coords.length===1?{type:"Polygon",coordinates:coords[0]}:{type:"MultiPolygon",coordinates:coords},
      eje:{type:"MultiLineString",coordinates:paths},partes,longitud,m2,ancho,lado,invertir,zone,epsg};
  }
  root.SuelosCanal={lineas,franja};
})(window);
