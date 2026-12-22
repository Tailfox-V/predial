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
  /* Corte topológico de un área candidata por el eje real: sin distancia fija,
     sin extrapolar extremos ni extender artificialmente el área de riego. */
  function recortar(geom,limite,{lado="left",invertir=false}={}){
    const j=root.jsts, G=root.SuelosGeometria, pc=root.polygonClipping, proj=root.proj4;
    if(!j?.operation?.polygonize||!j?.index?.strtree||!pc||!proj)throw Error("No se cargaron las bibliotecas de corte. Recarga la página.");
    if(!["left","right"].includes(lado))throw Error("Selecciona un lado del canal.");
    const box=G.extension(limite), input=lineas(geom);
    if(!input.length)throw Error("Selecciona un eje de canal.");
    if(box[2]-box[0]>3||box[3]-box[1]>2)throw Error("Divide el área en contornos UTM locales.");
    const zone=Math.max(1,Math.min(60,Math.floor(((box[0]+box[2])/2+180)/6)+1));
    const epsg=32700+zone, crs="+proj=utm +zone="+zone+" +south +datum=WGS84 +units=m +no_defs";
    const base=proj("EPSG:4326",crs,[(box[0]+box[2])/2,(box[1]+box[3])/2]);
    function project(c){
      if(!Array.isArray(c)||!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180||c[1]>0||c[1]<-80)throw Error("Se requieren coordenadas WGS84 del hemisferio sur.");
      const q=proj("EPSG:4326",crs,c.slice(0,2));if(!q.every(Number.isFinite))throw Error("Vértice no proyectable a UTM.");
      return [q[0]-base[0],q[1]-base[1]];
    }
    const unproject=q=>proj(crs,"EPSG:4326",[q[0]+base[0],q[1]+base[1]]);
    const mapCoords=(mp,fn)=>mp.map(p=>p.map(r=>r.map(fn)));
    const geometry=mp=>mp.length===1?{type:"Polygon",coordinates:mp[0]}:{type:"MultiPolygon",coordinates:mp};
    const subject=pc.union(mapCoords(G.multi(limite),project)), areaOriginal=G.area(subject);
    if(areaOriginal<.01)throw Error("El límite no tiene superficie medible.");
    const read=new j.io.GeoJSONReader(),write=new j.io.GeoJSONWriter(),mask=read.read(geometry(subject));
    const {STRtree}=j.index.strtree, {Envelope}=j.geom, index=new STRtree();
    const paths=[],projected=[],partes=[];let longitud=0,vertices=0;
    const envelope=(a,b,t=0)=>new Envelope(Math.min(a[0],b[0])-t,Math.max(a[0],b[0])+t,Math.min(a[1],b[1])-t,Math.max(a[1],b[1])+t);
    for(const raw of input){
      const p=[];for(const c of raw){const q=project(c);if(!p.length||Math.hypot(q[0]-p.at(-1)[0],q[1]-p.at(-1)[1])>1e-6)p.push(q);}
      vertices+=p.length;if(vertices>30000)throw Error("Divide el KMZ en tramos de menos de 30.000 vértices.");
      if(p.length<2)continue;if(invertir)p.reverse();
      const route=p.map(unproject);paths.push(route);projected.push(p);partes.push({inicio:route[0],fin:route.at(-1)});
      for(let i=1;i<p.length;i++){
        const a=p[i-1],b=p[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);longitud+=len;
        index.insert(envelope(a,b),{a,b,dx,dy,len});
      }
    }
    if(!projected.length)throw Error("El canal no tiene longitud.");
    const axis=read.read({type:"MultiLineString",coordinates:projected});
    // Comprobar contacto con el contorno antes de nodificar todas las aristas juntas.
    const clipped=mask.intersection(axis);
    const cutLength=clipped.getLength();
    if(cutLength<.01)throw Error("El canal no atraviesa ni bordea el contorno elegido.");
    const edges=read.read({type:"MultiLineString",coordinates:subject.flatMap(p=>p)});
    const polygonizer=new j.operation.polygonize.Polygonizer();
    polygonizer.add(edges.union(axis));
    const faces=polygonizer.getPolygons(), dangles=polygonizer.getDangles(), cuts=polygonizer.getCutEdges();
    const lengthOf=list=>{let sum=0;for(let it=list.iterator();it.hasNext();)sum+=it.next().intersection(mask).getLength();return sum;};
    if(polygonizer.getInvalidRingLines().size()>0||lengthOf(dangles)+lengthOf(cuts)>.05)throw Error("El canal no divide completamente el contorno. Haz que los extremos crucen sus bordes o ajusta el límite; no se prolongará el eje automáticamente.");
    // Identificar el lado exacto desde las aristas compartidas por una cara y el
    // eje dirigido. No se usa el centroide ni la dirección norte del mapa.
    const signed=r=>{let a=0;for(let k=1;k<r.length;k++)a+=r[k-1][0]*r[k][1]-r[k][0]*r[k-1][1];return a/2;};
    const tolerance=1e-4, wanted=lado==="left"?1:-1, keep=[];
    let allArea=0,otherArea=0,without=0,ambiguous=0,retained=0;
    for(let it=faces.iterator();it.hasNext();){
      const face=it.next();if(!mask.covers(face.getInteriorPoint()))continue;
      const p=G.multi(write.write(face))[0],m2=G.area([p]);if(m2<=1e-8)continue;allArea+=m2;
      const signs=new Set();
      for(let ri=0;ri<p.length;ri++){
        const ring=p[ri],interior=(signed(ring)>=0?1:-1)*(ri===0?1:-1);
        for(let k=1;k<ring.length;k++){
          const a=ring[k-1],b=ring[k],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);if(len<1e-6)continue;
          const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];
          for(let hits=index.query(envelope(mid,mid,tolerance)).iterator();hits.hasNext();){
            const seg=hits.next();const along=((mid[0]-seg.a[0])*seg.dx+(mid[1]-seg.a[1])*seg.dy)/seg.len;
            const dist=Math.abs((mid[0]-seg.a[0])*seg.dy-(mid[1]-seg.a[1])*seg.dx)/seg.len;
            if(along < -tolerance||along>seg.len+tolerance||dist>tolerance)continue;
            if(Math.abs(dx*seg.dy-dy*seg.dx)/(len*seg.len)>1e-5)continue;
            signs.add(interior*(dx*seg.dx+dy*seg.dy>0?1:-1));
          }
        }
      }
      if(!signs.size){without+=m2;continue;}
      if(signs.size>1){ambiguous+=m2;continue;}
      if(signs.has(wanted)){keep.push([p]);retained++;}else otherArea+=m2;
    }
    if(Math.abs(allArea-areaOriginal)>Math.max(.02,areaOriginal*1e-7))throw Error("El corte no cierra el balance de superficie. Revisa el contorno y el canal.");
    if(ambiguous>.01)throw Error("Hay superficies que limitan con ambos lados del eje. Selecciona un canal por vez o corrige el sentido de los tramos.");
    if(!keep.length)throw Error("No se encontró área en ese lado. Cambia izquierda/derecha o revisa el límite.");
    let united=[];for(let i=0;i<keep.length;i+=30)united=pc.union(...(united.length?[united]:[]),...keep.slice(i,i+30));
    const m2=G.area(united);
    if(m2<.01||Math.abs(m2+otherArea+without+ambiguous-areaOriginal)>Math.max(.02,areaOriginal*1e-7))throw Error("El balance final del corte no es válido.");
    return {geometry:geometry(mapCoords(united,unproject)),limite,eje:{type:"MultiLineString",coordinates:paths},partes,longitud,m2,lado,invertir,zone,epsg,modo:"area",areaOriginal,otherArea,without,retained,cutLength};
  }
  root.SuelosCanal={lineas,franja,recortar};
})(window);

