/* Límite de valle a partir de elevaciones abiertas SRTM / Mapzen Terrarium.
   Estimación topográfica: no determina derechos, cultivos ni superficie regada. */
((root)=>{
  "use strict";
  const SOURCE="Mapzen Terrain Tiles / SRTM (AWS Open Data)",ZOOM=13,SIZE=256;
  const VERSION="2.0";
  const tiles=new Map(), url="https://s3.amazonaws.com/elevation-tiles-prod/terrarium/";
  const geom=mp=>mp.length===1?{type:"Polygon",coordinates:mp[0]}:{type:"MultiPolygon",coordinates:mp};
  const abort=signal=>{if(signal?.aborted)throw new DOMException("Cancelado","AbortError");};
  const breathe=()=>new Promise(r=>setTimeout(r,0));
  function pixels(lon,lat){
    const m=SIZE*2**ZOOM;
    const y=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*m;
    return [(lon+180)/360*m-.5,y-.5];
  }
  const tileKey=(x,y)=>x+"/"+y;
  function tileExtent(bbox){
    const a=pixels(bbox[0],bbox[3]),b=pixels(bbox[2],bbox[1]),out=[];
    const x0=Math.floor(a[0]/SIZE),x1=Math.floor((b[0]+1)/SIZE);
    const y0=Math.floor(a[1]/SIZE),y1=Math.floor((b[1]+1)/SIZE);
    if((x1-x0+1)*(y1-y0+1)>80)throw Error("El relieve requiere demasiadas teselas. Divide el canal o reduce el alcance.");
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)out.push({x,y});
    return out;
  }
  async function loadTile(x,y,signal){
    const key=tileKey(x,y);if(tiles.has(key))return tiles.get(key);
    abort(signal);
    const response=await fetch(url+ZOOM+"/"+x+"/"+y+".png",{signal,mode:"cors"});
    if(!response.ok)throw Error("Servicio de relieve HTTP "+response.status+". Reintenta más tarde.");
    const blob=await response.blob();
    const image=await createImageBitmap(blob,{colorSpaceConversion:"none",premultiplyAlpha:"none"});
    try{
      if(image.width!==SIZE||image.height!==SIZE)throw Error("Tesela de elevación no válida.");
      const canvas=document.createElement("canvas");canvas.width=canvas.height=SIZE;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.drawImage(image,0,0);
      const data=ctx.getImageData(0,0,SIZE,SIZE).data, heights=new Float32Array(SIZE*SIZE);
      for(let i=0;i<heights.length;i++)heights[i]=data[4*i+3]===255?data[4*i]*256+data[4*i+1]+data[4*i+2]/256-32768:NaN;
      tiles.set(key,heights);while(tiles.size>100)tiles.delete(tiles.keys().next().value);
      return heights;
    }finally{image.close();}
  }
  async function createSampler(bbox,{signal,progress=()=>{},loader=loadTile}={}){
    const need=tileExtent(bbox),local=new Map();let cursor=0,done=0;
    progress("Descargando modelo de elevación · 0/"+need.length+" teselas…");
    const worker=async()=>{while(cursor<need.length){abort(signal);const {x,y}=need[cursor++];local.set(tileKey(x,y),await loader(x,y,signal));progress("Descargando modelo de elevación · "+(++done)+"/"+need.length+" teselas…");}};
    await Promise.all(Array.from({length:Math.min(6,need.length)},worker));
    function pixel(x,y){const tx=Math.floor(x/SIZE),ty=Math.floor(y/SIZE),a=local.get(tileKey(tx,ty));return a?.[(y-ty*SIZE)*SIZE+x-tx*SIZE]??NaN;}
    function elevation(lon,lat){
      const [x,y]=pixels(lon,lat),ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy;
      return (1-v)*((1-u)*pixel(ix,iy)+u*pixel(ix+1,iy))+v*((1-u)*pixel(ix,iy+1)+u*pixel(ix+1,iy+1));
    }
    return {elevation,count:need.length};
  }
  function scanMask(mp,x0,y0,step,nx,ny){
    const inside=new Uint8Array(nx*ny),edges=[];
    for(const p of mp)for(const ring of p)for(let k=1;k<ring.length;k++){
      const a=ring[k-1],b=ring[k];if(a[1]!==b[1])edges.push([a,b]);
    }
    for(let iy=0;iy<ny;iy++){
      const y=y0+(iy+.5)*step,xs=[];
      for(const [a,b] of edges)if((a[1]>y)!==(b[1]>y))xs.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      xs.sort((a,b)=>a-b);
      for(let i=0;i+1<xs.length;i+=2){
        const lo=Math.max(0,Math.ceil((xs[i]-x0)/step-.5)),hi=Math.min(nx-1,Math.floor((xs[i+1]-x0)/step-.5));
        if(hi>=lo)inside.fill(1,iy*nx+lo,iy*nx+hi+1);
      }
    }
    return inside;
  }
  // Fallback robusto: unir rectángulos de filas consecutivas, sin perder huecos.
  function runsToPolygons(mask,nx,ny,x0,y0,step,pc){
    let active=new Map(), rectangles=[];
    const rect=(a,b,k,l)=>[[[x0+a*step,y0+k*step],[x0+b*step,y0+k*step],[x0+b*step,y0+l*step],[x0+a*step,y0+l*step],[x0+a*step,y0+k*step]]];
    for(let k=0;k<=ny;k++){
      const next=new Map();
      if(k<ny)for(let i=0;i<nx;){
        if(!mask[k*nx+i]){i++;continue;}
        const a=i;while(i<nx&&mask[k*nx+i])i++;
        const id=a+"/"+i,prior=active.get(id);
        next.set(id,prior||{a,b:i,k});active.delete(id);
      }
      for(const r of active.values())rectangles.push([rect(r.a,r.b,r.k,k)]);
      active=next;
    }
    while(rectangles.length>1){
      const merged=[];
      for(let i=0;i<rectangles.length;i+=24)merged.push(pc.union(...rectangles.slice(i,i+24)));
      rectangles=merged;
    }
    return rectangles[0]||[];
  }
  function gridToPolygons(mask,nx,ny,x0,y0,step,j,G){
    const edges=[],q=(i,k)=>[x0+i*step,y0+k*step];
    const add=(a,b)=>edges.push([a,b]);
    const has=(x,y)=>x>=0&&x<nx&&y>=0&&y<ny&&mask[y*nx+x];
    for(let k=0;k<ny;k++)for(let i=0;i<nx;i++)if(has(i,k)){
      if(!has(i,k-1))add(q(i,k),q(i+1,k));
      if(!has(i+1,k))add(q(i+1,k),q(i+1,k+1));
      if(!has(i,k+1))add(q(i+1,k+1),q(i,k+1));
      if(!has(i-1,k))add(q(i,k+1),q(i,k));
    }
    if(!edges.length)throw Error("No se encontró área de valle conectada al canal.");
    if(edges.length>40000)throw Error("El relieve quedó demasiado fragmentado. Reduce el alcance o divide el trazado.");
    const read=new j.io.GeoJSONReader(),write=new j.io.GeoJSONWriter();
    const polygonizer=new j.operation.polygonize.Polygonizer();
    polygonizer.add(read.read({type:"MultiLineString",coordinates:edges}));
    const parts=polygonizer.getPolygons(),out=[];
    for(let it=parts.iterator();it.hasNext();){
      const p=it.next(),point=p.getInteriorPoint().getCoordinate();
      const i=Math.floor((point.x-x0)/step),k=Math.floor((point.y-y0)/step);
      if(has(i,k))out.push(...G.multi(write.write(p)));
    }
    if(!out.length)throw Error("No pudo vectorizarse el contorno de relieve.");
    return out;
  }
  async function generar(geometry,{lado="left",invertir=false,distancia=2500,pendiente=15,altura=15,continuidad="normal",detalle="auto"}={},opts={}){
    const {signal,progress=()=>{},samplerFactory=createSampler}=opts;
    const j=root.jsts,G=root.SuelosGeometria,C=root.SuelosCanal,pc=root.polygonClipping,proj=root.proj4;
    if(!j?.operation?.polygonize||!j?.index?.strtree||!C||!G||!pc||!proj)throw Error("No se cargaron las bibliotecas geométricas.");
    if(!Number.isFinite(distancia)||distancia<100||distancia>10000)throw Error("Alcance de búsqueda: entre 100 y 10.000 m.");
    if(!Number.isFinite(pendiente)||pendiente<2||pendiente>80)throw Error("Pendiente máxima: entre 2 y 80 %.");
    if(!Number.isFinite(altura)||altura<0||altura>200)throw Error("Altura máxima sobre el canal: entre 0 y 200 m.");
    if(!["estricto","normal"].includes(continuidad))throw Error("Selecciona un criterio de continuidad.");
    if(!["auto","30"].includes(detalle))throw Error("Selecciona una resolución de cálculo.");
    const normal=continuidad==="normal", wanted=lado==="left"?1:-1;
    abort(signal);
    const corridor=C.franja(geometry,{lado,invertir,ancho:distancia});
    const crs="+proj=utm +zone="+corridor.zone+" +south +datum=WGS84 +units=m +no_defs";
    const bbox=G.extension(corridor.geometry);
    const base=proj("EPSG:4326",crs,[(bbox[0]+bbox[2])/2,(bbox[1]+bbox[3])/2]);
    const project=c=>{const p=proj("EPSG:4326",crs,c.slice(0,2));return [p[0]-base[0],p[1]-base[1]];};
    const unproject=c=>proj(crs,"EPSG:4326",[c[0]+base[0],c[1]+base[1]]);
    const map=(mp,fn)=>mp.map(p=>p.map(r=>r.map(fn)));
    const mp=map(G.multi(corridor.geometry),project);
    let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
    for(const p of mp)for(const r of p)for(const q of r){xmin=Math.min(xmin,q[0]);ymin=Math.min(ymin,q[1]);xmax=Math.max(xmax,q[0]);ymax=Math.max(ymax,q[1]);}
    let grid;
    for(const step of (detalle==="30"?[30,45,60,90]:[20,30,45,60,90])){
      const x0=Math.floor(xmin/step)*step-step,y0=Math.floor(ymin/step)*step-step;
      const nx=Math.ceil((xmax-x0)/step)+1,ny=Math.ceil((ymax-y0)/step)+1;
      if(nx*ny<=220000){grid={step,x0,y0,nx,ny};break;}
    }
    if(!grid)throw Error("El corredor es demasiado extenso para el modelo. Analiza tramos más cortos.");
    const {step,x0,y0,nx,ny}=grid,N=nx*ny;
    const axis=C.lineas(corridor.eje).map(r=>r.map(project));
    // El índice espacial soporta trazados con miles de vértices.
    const {STRtree}=j.index.strtree,{Envelope}=j.geom,index=new STRtree(), profiles=[];
    for(const line of axis){
      const chain=[0], profile={line,chain,z:null};
      profiles.push(profile);
      for(let i=1;i<line.length;i++){
        const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy,len=Math.sqrt(l2);
        chain.push(chain.at(-1)+len);
        if(l2>1e-10)index.insert(new Envelope(a[0],b[0],a[1],b[1]),{a,dx,dy,l2,len,profile,at:chain[i-1]});
      }
    }
    function nearest(x,y){
      let best=null;
      // Aumentar la caja hasta tener garantía del segmento más cercano;
      // un empate exacto favorece el lado elegido, no el orden del KMZ.
      for(let r=step*2;;r=Math.min(r*2,distancia+step*4)){
        for(let it=index.query(new Envelope(x-r,x+r,y-r,y+r)).iterator();it.hasNext();){
          const s=it.next(),t=Math.max(0,Math.min(1,((x-s.a[0])*s.dx+(y-s.a[1])*s.dy)/s.l2));
          const qx=s.a[0]+t*s.dx,qy=s.a[1]+t*s.dy,d2=(x-qx)**2+(y-qy)**2;
          const signed=(s.dx*(y-qy)-s.dy*(x-qx))/s.len*wanted;
          if(!best||d2<best.d2-1e-8||(Math.abs(d2-best.d2)<=1e-8&&signed>best.signed))best={qx,qy,d2,signed,s,t};
        }
        if(best&&best.d2<=r*r)return best;
        if(r>=distancia+step*4)break;
      }
      return best;
    }
    const corners=[[x0-step*2,y0-step*2],[x0+(nx+2)*step,y0-step*2],[x0-step*2,y0+(ny+2)*step],[x0+(nx+2)*step,y0+(ny+2)*step]].map(unproject);
    for(const line of C.lineas(corridor.eje))for(const p of line)corners.push(p);
    const demBox=[Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1])),Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
    const sampler=await samplerFactory(demBox,{signal,progress});abort(signal);
    const elevation=(x,y)=>{const p=unproject([x,y]);return sampler.elevation(p[0],p[1]);};
    // Perfil de cota a intervalos regulares del canal, independiente de la
    // densidad de vértices del KMZ; mediana de tres muestras en modo normal.
    for(const profile of profiles){
      const {line,chain}=profile, length=chain.at(-1), count=Math.max(1,Math.ceil(length/step));
      profile.spacing=length/count;const raw=new Float32Array(count+1);let seg=1;
      for(let i=0;i<=count;i++){
        const at=i*profile.spacing;while(seg<chain.length-1&&chain[seg]<at)seg++;
        const d=chain[seg]-chain[seg-1],t=d?(at-chain[seg-1])/d:0,a=line[seg-1],b=line[seg];
        raw[i]=elevation(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t);
      }
      profile.z=raw.slice();
      if(normal)for(let i=1;i<count;i++){
        const z=[raw[i-1],raw[i],raw[i+1]];
        if(z.every(Number.isFinite))profile.z[i]=z.sort((a,b)=>a-b)[1];
      }
    }
    function canalHeight(h){
      const p=h.s.profile,at=(h.s.at+h.t*h.s.len)/p.spacing,i=Math.max(0,Math.min(p.z.length-2,Math.floor(at))),t=Math.max(0,Math.min(1,at-i));
      if(t<1e-8)return p.z[i];if(t>1-1e-8)return p.z[i+1];
      return p.z[i]*(1-t)+p.z[i+1]*t;
    }
    const stride=nx+2,z=new Float32Array((nx+2)*(ny+2));
    for(let k=-1;k<=ny;k++){
      abort(signal);
      for(let i=-1;i<=nx;i++)z[(k+1)*stride+i+1]=elevation(x0+(i+.5)*step,y0+(k+.5)*step);
      if(k%24===0){progress("Muestreando cotas · "+Math.max(0,k)+"/"+ny+" filas…");await breathe();}
    }
    const inside=scanMask(mp,x0,y0,step,nx,ny),eligible=new Uint8Array(N),chosen=new Uint8Array(N),repair=new Uint8Array(N),edge=new Uint8Array(N),queue=new Int32Array(N),distances=new Float32Array(N),centerZ=new Float32Array(N);
    let tail=0,head=0,missing=0,seedCount=0,validCount=0,wrongSide=0,steep=0,high=0,maxReach=0,nearLimit=0,filled=0,edgeCells=0;
    const maxGrade=normal?pendiente*1.35:pendiente*1.10;
    for(let k=0;k<ny;k++){
      abort(signal);
      for(let i=0;i<nx;i++){
        const idx=k*nx+i,x=x0+(i+.5)*step,y=y0+(k+.5)*step;
        // Las celdas externas nunca se usan para conectividad. Solo se admite
        // una hilera de contacto con el eje al vectorizar, después del modelado.
        if(!inside[idx]){
          let near=false;for(let dy=-1;dy<=1&&!near;dy++)for(let dx=-1;dx<=1;dx++)if(i+dx>=0&&i+dx<nx&&k+dy>=0&&k+dy<ny&&inside[(k+dy)*nx+i+dx]){near=true;break;}
          if(!near)continue;
        }
        const center=(k+1)*stride+i+1,zz=z[center];centerZ[idx]=zz;
        const n=[z[center-stride-1],z[center-stride],z[center-stride+1],z[center-1],zz,z[center+1],z[center+stride-1],z[center+stride],z[center+stride+1]];
        if(!n.every(Number.isFinite)){if(inside[idx])missing++;continue;}
        const h=nearest(x,y);if(!h)continue;
        const d=Math.sqrt(h.d2),near=d<=step*.95;
        if(!inside[idx]&&d>step*.9)continue;
        const canalZ=canalHeight(h);if(!Number.isFinite(canalZ)){if(inside[idx])missing++;continue;}
        if(inside[idx])validCount++;
        const dx=(n[2]+2*n[5]+n[8]-n[0]-2*n[3]-n[6])/(8*step);
        const dy=(n[6]+2*n[7]+n[8]-n[0]-2*n[1]-n[2])/(8*step);
        const slope=100*Math.hypot(dx,dy),height=zz-canalZ;
        // Aun dentro de la unión de franjas de canales sinuosos, no admitir
        // una celda al margen contrario de su eje más próximo.
        if(inside[idx]&&h.signed < -1e-5){wrongSide++;continue;}
        if(height>altura){if(inside[idx])high++;continue;}
        distances[idx]=d;
        const bankLimit=normal?Math.max(pendiente,Math.min(35,pendiente*1.6)):pendiente;
        if(!inside[idx]){if(slope<=bankLimit)edge[idx]=1;continue;}
        if(slope>(near?bankLimit:pendiente)){
          steep++;
          // En modo normal solo pequeños huecos INTERIORES y con cota válida
          // podrían repararse. Nunca se usa esa tolerancia para abrir pasos.
          if(normal&&slope<=pendiente*1.2)repair[idx]=1;
          continue;
        }
        eligible[idx]=1;
        if(near){chosen[idx]=1;queue[tail++]=idx;seedCount++;}
      }
      if(k%16===0){progress("Detectando laderas · "+k+"/"+ny+" filas…");await breathe();}
    }
    if(missing>0&&missing/(missing+validCount)>.01)throw Error("El modelo de elevación tiene zonas sin datos en el corredor. Reduce el tramo.");
    if(!seedCount)throw Error("No hay celdas conectadas al canal con estos criterios. Revisa el lado, la cota máxima o el trazado.");
    function neighbors(v,fn){
      const i=v%nx,k=Math.floor(v/nx);
      if(i>0)fn(v-1);if(i<nx-1)fn(v+1);if(k>0)fn(v-nx);if(k<ny-1)fn(v+nx);
    }
    // Conectividad de cuatro vecinos dentro de la franja: se comprueba
    // también el desnivel entre celdas, evitando saltos por crestas estrechas.
    while(head<tail){
      const v=queue[head++];
      neighbors(v,q=>{
        if(eligible[q]&&!chosen[q]&&Math.abs(centerZ[q]-centerZ[v])*100/step<=maxGrade){
          chosen[q]=1;queue[tail++]=q;
        }
      });
      if(head%14000===0){abort(signal);await breathe();}
    }
    // Rellenar exclusivamente agujeros diminutos rodeados por el valle:
    // 4 celdas máximo, cota válida y gradiente apenas sobre el umbral.
    // Las barreras que tocan terreno rechazado por altura/ladera se conservan.
    if(normal){
      const seen=new Uint8Array(N);
      for(let i=0;i<N;i++)if(repair[i]&&!chosen[i]&&!seen[i]){
        const group=[i];seen[i]=1;let enclosed=true;
        for(let at=0;at<group.length;at++){
          const v=group[at],x=v%nx,y=Math.floor(v/nx);
          if(x===0||x===nx-1||y===0||y===ny-1)enclosed=false;
          neighbors(v,q=>{
            if(chosen[q]){if(Math.abs(centerZ[q]-centerZ[v])*100/step>maxGrade)enclosed=false;return;}
            if(!repair[q]){enclosed=false;return;}
            if(!seen[q]){seen[q]=1;group.push(q);}
          });
        }
        if(enclosed&&group.length<=4)for(const v of group){chosen[v]=1;filled++;}
      }
    }
    for(let i=0;i<N;i++)if(chosen[i]){
      maxReach=Math.max(maxReach,distances[i]);
      if(distances[i]>=distancia-step*1.5)nearLimit++;
    }
    // Extender el raster una sola hilera hacia el eje exacto. Se toma una
    // instantánea para impedir que estas celdas unan dos componentes.
    const output=chosen.slice();
    for(let i=0;i<N;i++)if(edge[i]){
      let adj=false;neighbors(i,q=>{if(chosen[q]&&Math.abs(centerZ[q]-centerZ[i])*100/step<=maxGrade)adj=true;});
      if(adj){output[i]=1;edgeCells++;}
    }
    progress("Vectorizando y verificando el límite natural del valle…");await breathe();abort(signal);
    const count=tail+filled+edgeCells,expectedArea=count*step*step;
    let raw;
    try{
      raw=gridToPolygons(output,nx,ny,x0,y0,step,j,G);
      if(Math.abs(G.area(raw)-expectedArea)>.01)throw Error("Balance raster incompleto");
    }catch(e){raw=runsToPolygons(output,nx,ny,x0,y0,step,pc);}
    if(Math.abs(G.area(raw)-expectedArea)>.05)throw Error("No se pudo verificar el balance del contorno de relieve.");
    let clipped;
    // El resultado se intersecta con el corredor exacto en todos los casos.
    try{clipped=pc.intersection(raw,mp);}
    catch(e){
      const read=new j.io.GeoJSONReader(),write=new j.io.GeoJSONWriter();
      clipped=G.multi(write.write(read.read(geom(raw)).buffer(0).intersection(read.read(geom(mp)))));
    }
    const m2=G.area(clipped);
    if(!Number.isFinite(m2)||m2<.01)throw Error("El relieve no produjo una superficie medible del lado elegido.");
    if(m2>corridor.m2+Math.max(.1,corridor.m2*1e-7))throw Error("El límite automático excede el corredor de búsqueda.");
    return {...corridor,geometry:geom(map(clipped,unproject)),limite:corridor.geometry,m2,modo:"relieve",ancho:null,
      areaOriginal:corridor.m2,otherArea:Math.max(0,corridor.m2-m2),relieve:{version:VERSION,fuente:SOURCE,paso_m:step,distancia_max_m:distancia,pendiente_max_pct:pendiente,cota_max_sobre_canal_m:altura,continuidad,detalle,teselas:sampler.count??null,celdas:tail+filled,sin_datos:missing,
        celdas_ladera:steep,celdas_cota:high,celdas_lado_opuesto:wrongSide,celdas_reparadas:filled,celdas_borde:edgeCells,alcance_observado_m:maxReach,alcanza_limite:nearLimit>0,partes:clipped.length}};
  }
  root.SuelosRelieve={generar,createSampler,pixels,source:SOURCE};
})(window);
