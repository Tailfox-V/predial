/* Límite de valle a partir de Copernicus GLO-30 y SRTM / Mapzen Terrarium.
   Estimación topográfica: no determina derechos, cultivos ni superficie regada. */
((root)=>{
  "use strict";
  const SOURCE="Mapzen Terrain Tiles / SRTM (AWS Open Data)",ZOOM=13,SIZE=256;
  const VERSION="5.0", COP_SOURCE="Copernicus DEM GLO-30 (DSM, AWS Open Data, edición 2021)";
  const COP_CREDIT="produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.";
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
    return {elevation,count:need.length,source:SOURCE};
  }
  // Copernicus GLO-30: lee solo la ventana nativa de cada COG a través
  // del intermediario restringido. Nunca se mezclan dos DEM en un cálculo.
  async function createCopernicusSampler(bbox,{signal,progress=()=>{},open,api=root.Predial?.api}={}){
    if(!open){
      if(!api||!root.GeoTIFF?.fromUrl)throw Error("Copernicus no disponible en este visor");
      open=(south,west)=>root.GeoTIFF.fromUrl(api+"/relieve/copernicus/S"+String(-south).padStart(2,"0")+"/W"+String(-west).padStart(3,"0")+".tif",{blockSize:65536,cacheSize:64,maxRanges:0,allowFullFile:false},signal);
    }
    const cells=[],local=new Map(),pad=2/3600;
    for(let y=Math.floor(bbox[1]-pad);y<=Math.floor(bbox[3]+pad);y++)
      for(let x=Math.floor(bbox[0]-pad);x<=Math.floor(bbox[2]+pad);x++)cells.push({south:y,west:x});
    if(cells.length>9)throw Error("La extensión requiere demasiadas teselas Copernicus");
    let done=0;
    progress("Cargando elevación Copernicus GLO-30 · 0/"+cells.length+"…");
    for(const {south,west} of cells){
      abort(signal);
      const tiff=await open(south,west);
      try{
        const image=await tiff.getImage(),bounds=image.getBoundingBox(),width=image.getWidth(),height=image.getHeight();
        const dx=(bounds[2]-bounds[0])/width,dy=(bounds[3]-bounds[1])/height;
        if(!Number.isFinite(dx)||!Number.isFinite(dy)||dx<=0||dy<=0||width<1000||height<1000)throw Error("GeoTIFF DEM inválido");
        const left=Math.max(0,Math.floor((bbox[0]-bounds[0])/dx)-2),right=Math.min(width,Math.ceil((bbox[2]-bounds[0])/dx)+2);
        const top=Math.max(0,Math.floor((bounds[3]-bbox[3])/dy)-2),bottom=Math.min(height,Math.ceil((bounds[3]-bbox[1])/dy)+2);
        if(right>left&&bottom>top){
          const data=await image.readRasters({window:[left,top,right,bottom],samples:[0],interleave:true,signal});
          const nodata=image.getGDALNoData?.(),pixelOffset=image.pixelIsArea?.()===false?0:.5;
          local.set(west+"/"+south,{data,bounds,dx,dy,width,height,left,top,right,bottom,nodata,pixelOffset});
        }
      }finally{await tiff.close?.();}
      progress("Cargando elevación Copernicus GLO-30 · "+(++done)+"/"+cells.length+"…");
    }
    function elevation(lon,lat){
      const t=local.get(Math.floor(lon)+"/"+Math.floor(lat));if(!t)return NaN;
      // Respetar RasterPixelIsArea o RasterPixelIsPoint del GeoTIFF.
      const x=Math.max(0,Math.min(t.width-1,(lon-t.bounds[0])/t.dx-t.pixelOffset)),y=Math.max(0,Math.min(t.height-1,(t.bounds[3]-lat)/t.dy-t.pixelOffset));
      const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy;
      function at(a,b){
        a=Math.min(t.width-1,a);b=Math.min(t.height-1,b);
        if(a<t.left||a>=t.right||b<t.top||b>=t.bottom)return NaN;
        const n=t.data[(b-t.top)*(t.right-t.left)+a-t.left];
        return Number.isFinite(n)&&n!==t.nodata&&n>-1000&&n<10000?n:NaN;
      }
      return (1-v)*((1-u)*at(ix,iy)+u*at(ix+1,iy))+v*((1-u)*at(ix,iy+1)+u*at(ix+1,iy+1));
    }
    return {elevation,count:cells.length,source:COP_SOURCE,credit:COP_CREDIT};
  }
  async function autoSampler(bbox,{signal,progress=()=>{},fuente="auto"}={}){
    if(fuente!=="srtm"){
      try{return await createCopernicusSampler(bbox,{signal,progress});}
      catch(e){abort(signal);if(fuente==="copernicus")throw Error("No se pudo usar Copernicus GLO-30: "+e.message+". Puedes seleccionar SRTM.");progress("Copernicus no respondió; utilizando SRTM de respaldo…");}
    }
    const s=await createSampler(bbox,{signal,progress});
    return {...s,respaldo:fuente==="auto"};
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
  async function generar(geometry,{lado="left",invertir=false,distancia=2500,pendiente=15,altura=15,continuidad="normal",detalle="auto",anchoValle=100,fuente="auto",margenRio=20,margenCultivo=100,usarCultivos=true}={},opts={}){
    const {signal,progress=()=>{},samplerFactory=autoSampler,riegoFactory=root.SuelosRiego?.load}=opts;
    const j=root.jsts,G=root.SuelosGeometria,C=root.SuelosCanal,pc=root.polygonClipping,proj=root.proj4;
    if(!j?.operation?.polygonize||!j?.index?.strtree||!C||!G||!pc||!proj)throw Error("No se cargaron las bibliotecas geométricas.");
    if(!Number.isFinite(distancia)||distancia<100||distancia>10000)throw Error("Alcance de búsqueda: entre 100 y 10.000 m.");
    if(!Number.isFinite(pendiente)||pendiente<2||pendiente>80)throw Error("Pendiente máxima: entre 2 y 80 %.");
    if(!Number.isFinite(altura)||altura<0||altura>200)throw Error("Altura máxima sobre el canal: entre 0 y 200 m.");
    if(!["estricto","normal","pie","riego"].includes(continuidad))throw Error("Selecciona un criterio de continuidad.");
    if(!["auto","30"].includes(detalle))throw Error("Selecciona una resolución de cálculo.");
    if(!["auto","copernicus","srtm"].includes(fuente))throw Error("Fuente de elevación inválida.");
    if(!Number.isFinite(anchoValle)||anchoValle<40||anchoValle>300)throw Error("Anchura de valle: entre 40 y 300 m.");
    const integrado=continuidad==="riego";
    if(integrado&&(!riegoFactory||!Number.isFinite(margenRio)||margenRio<0||margenRio>150||!Number.isFinite(margenCultivo)||margenCultivo<0||margenCultivo>500))
      throw Error("Revisa las referencias de riego y los márgenes (río 0–150 m; cultivos 0–500 m).");
    const pie=continuidad==="pie"||integrado, normal=continuidad!=="estricto", wanted=lado==="left"?1:-1;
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
      const chain=[0], profile={id:profiles.length,line,chain,z:null};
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
          const s=it.next(),along=((x-s.a[0])*s.dx+(y-s.a[1])*s.dy)/s.l2,t=Math.max(0,Math.min(1,along));
          const qx=s.a[0]+t*s.dx,qy=s.a[1]+t*s.dy,d2=(x-qx)**2+(y-qy)**2;
          const signed=(s.dx*(y-qy)-s.dy*(x-qx))/s.len*wanted;
          if(!best||d2<best.d2-1e-8||(Math.abs(d2-best.d2)<=1e-8&&signed>best.signed))best={qx,qy,d2,signed,s,t,along};
        }
        if(best&&best.d2<=r*r)return best;
        if(r>=distancia+step*4)break;
      }
      return best;
    }
    const macroR=pie?Math.max(2,Math.round(Math.max(80,anchoValle*.8)/step)):1,pad=macroR+2;
    const corners=[[x0-step*pad,y0-step*pad],[x0+(nx+pad)*step,y0-step*pad],[x0-step*pad,y0+(ny+pad)*step],[x0+(nx+pad)*step,y0+(ny+pad)*step]].map(unproject);
    for(const line of C.lineas(corridor.eje))for(const p of line)corners.push(p);
    const demBox=[Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1])),Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
    const [sampler,reference]=await Promise.all([
      samplerFactory(demBox,{signal,progress,fuente}),
      integrado?riegoFactory(demBox,{signal,progress}):Promise.resolve(null)
    ]);abort(signal);
    // La red de ríos se aplica como barrera y como corte de visibilidad
    // respecto al eje: no se puede alcanzar la otra orilla rodeando un extremo.
    const riverIndex=integrado?new STRtree():null, riverNames=new Set();
    if(integrado)for(const river of reference.rivers){
      const path=river.coordinates.map(project);let used=false;
      for(let k=1;k<path.length;k++){
        const a=path[k-1],b=path[k],dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy;
        if(l2<1e-8)continue;
        if(Math.max(a[0],b[0])<xmin-250||Math.min(a[0],b[0])>xmax+250||Math.max(a[1],b[1])<ymin-250||Math.min(a[1],b[1])>ymax+250)continue;
        riverIndex.insert(new Envelope(a[0],b[0],a[1],b[1]),{a,b,dx,dy,l2});used=true;
      }
      if(used)riverNames.add(river.name);
    }
    function riverBlocked(x,y,h){
      // Expandir media diagonal evita que una diagonal o celda de malla
      // cree un puente sobre un cauce de anchura inferior al DEM.
      const margin=margenRio+step*Math.SQRT2/2;
      for(let it=riverIndex.query(new Envelope(x-margin,x+margin,y-margin,y+margin)).iterator();it.hasNext();){
        const s=it.next(),t=Math.max(0,Math.min(1,((x-s.a[0])*s.dx+(y-s.a[1])*s.dy)/s.l2));
        if(Math.hypot(x-s.a[0]-t*s.dx,y-s.a[1]-t*s.dy)<=margin)return true;
      }
      // Si el segmento de conexión perpendicular al eje cruza un río,
      // rechazar la celda aun cuando el ráster permita rodear la barrera.
      const ax=h.qx,ay=h.qy,dx=x-ax,dy=y-ay;
      for(let it=riverIndex.query(new Envelope(ax,x,ay,y)).iterator();it.hasNext();){
        const s=it.next(),det=dx*s.dy-dy*s.dx;
        if(Math.abs(det)<1e-9)continue;
        const qx=s.a[0]-ax,qy=s.a[1]-ay,t=(qx*s.dy-qy*s.dx)/det,u=(qx*dy-qy*dx)/det;
        if(t>=0&&t<=1&&u>=0&&u<=1)return true;
      }
      return false;
    }
    const elevation=(x,y)=>{const p=unproject([x,y]);return sampler.elevation(p[0],p[1]);};
    // Perfil de cota a intervalos regulares del canal, independiente de la
    // densidad de vértices del KMZ; mediana de tres muestras en modo normal.
    for(const profile of profiles){
      const {line,chain}=profile, length=chain.at(-1), count=Math.max(1,Math.ceil(length/step));
      profile.spacing=length/count;
      if(integrado){profile.crops=new Float32Array(Math.ceil(length/100)+1);profile.crops.fill(-1);profile.cropCount=new Uint16Array(profile.crops.length);}
      const raw=new Float32Array(count+1);let seg=1;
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
    const stride=nx+2*pad,z=new Float32Array(stride*(ny+2*pad));
    for(let k=-pad;k<ny+pad;k++){
      abort(signal);
      for(let i=-pad;i<nx+pad;i++)z[(k+pad)*stride+i+pad]=elevation(x0+(i+.5)*step,y0+(k+.5)*step);
      if(k%24===0){progress("Muestreando cotas · "+Math.max(0,k)+"/"+ny+" filas…");await breathe();}
    }
    const inside=scanMask(mp,x0,y0,step,nx,ny),eligible=new Uint8Array(N),chosen=new Uint8Array(N),repair=new Uint8Array(N),holeOK=new Uint8Array(N),edge=new Uint8Array(N),queue=new Int32Array(N),distances=new Float32Array(N),centerZ=new Float32Array(N);
    const hard=new Uint8Array(N),rayX=new Float32Array(N),rayY=new Float32Array(N),localHeight=new Float32Array(N);
    const cropMask=integrado?new Uint8Array(N):null, station=integrado?new Int32Array(N):null, profileIndex=integrado?new Int32Array(N):null, restored=integrado?new Uint8Array(N):null;
    let rioCells=0,aguaCells=0,coverMissing=0,coverCount=0,cropCells=0,cropTrim=0,cropStations=0,canalRestored=0;
    let tail=0,head=0,missing=0,seedCount=0,validCount=0,wrongSide=0,steep=0,high=0,maxReach=0,nearLimit=0,filled=0,edgeCells=0,macroRejected=0,ravines=0,filtered=0,transverseRejected=0,endRejected=0;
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
        const center=(k+pad)*stride+i+pad,zz=z[center];centerZ[idx]=zz;
        const n=[z[center-stride-1],z[center-stride],z[center-stride+1],z[center-1],zz,z[center+1],z[center+stride-1],z[center+stride],z[center+stride+1]];
        if(!n.every(Number.isFinite)){if(inside[idx]){missing++;hard[idx]=1;}continue;}
        const h=nearest(x,y);if(!h)continue;
        const d=Math.sqrt(h.d2),near=d<=step*.95;
        if(!inside[idx]&&d>step*.9)continue;
        const canalZ=canalHeight(h);if(!Number.isFinite(canalZ)){if(inside[idx]){missing++;hard[idx]=1;}continue;}
        if(inside[idx])validCount++;
        const dx=(n[2]+2*n[5]+n[8]-n[0]-2*n[3]-n[6])/(8*step);
        const dy=(n[6]+2*n[7]+n[8]-n[0]-2*n[1]-n[2])/(8*step);
        const slope=100*Math.hypot(dx,dy),height=zz-canalZ;
        // Aun dentro de la unión de franjas de canales sinuosos, no admitir
        // una celda al margen contrario de su eje más próximo.
        if(inside[idx]&&h.signed < -1e-5){wrongSide++;hard[idx]=1;continue;}
        // Los extremos de cada tramo tienen corte plano, no abanicos.
        if(inside[idx]&&((h.s.at===0&&h.along < -1e-7)||(h.s.at+h.s.len>=h.s.profile.chain.at(-1)-1e-6&&h.along>1+1e-7))){endRejected++;hard[idx]=1;continue;}
        if(height>altura){if(inside[idx]){high++;hard[idx]=1;}continue;}
        rayX[idx]=h.qx;rayY[idx]=h.qy;localHeight[idx]=canalZ;
        distances[idx]=d;
        if(integrado){
          const p=unproject([x,y]),centerClass=reference.classAt(...p);
          if(inside[idx]){coverCount++;if(!centerClass||centerClass===10)coverMissing++;}
          const classes=[centerClass,...[[step*.25,0],[-step*.25,0],[0,step*.25],[0,-step*.25]].map(([a,b])=>reference.classAt(...unproject([x+a,y+b])))];
          if(riverBlocked(x,y,h)){if(inside[idx]){rioCells++;hard[idx]=1;}continue;}
          if(classes.includes(1)){if(inside[idx]){aguaCells++;hard[idx]=1;}continue;}
          if(inside[idx]){
            cropMask[idx]=centerClass===5||classes.filter(c=>c===5).length>=2?1:0;
            const p=h.s.profile;
            profileIndex[idx]=p.id;
            station[idx]=Math.min(p.crops.length-1,Math.floor((h.s.at+h.t*h.s.len)/100));
          }
        }
        // Pie de monte multiescala. Una pendiente sostenida se distingue de
        // un pequeño desnivel; dos flancos elevados opuestos indican una
        // quebrada encajada, no una planicie. Se respeta la celda del canal.
        if(pie&&inside[idx]&&!near){
          const R=macroR,r=R*step, pairs=[[R,0],[0,R],[R,R],[R,-R]];
          let broad=0,incised=false;
          for(const [a,b] of pairs){
            const up=z[center+a+b*stride],down=z[center-a-b*stride],length=step*Math.hypot(a,b);
            if(!Number.isFinite(up)||!Number.isFinite(down))continue;
            broad=Math.max(broad,100*Math.abs(up-down)/(2*length));
            const wall=Math.max(8,pendiente*length/100*.8);
            if(up-zz>wall&&down-zz>wall)incised=true;
          }
          if(incised){ravines++;hard[idx]=1;continue;}
          // Gradiente firmado en dirección canal -> terreno, no pendiente
          // longitudinal del valle. Detecta el comienzo de la subida sostenida.
          const crossSlope=100*(dx*(x-h.qx)+dy*(y-h.qy))/Math.max(d,1e-6);
          if((crossSlope>pendiente*.55&&broad>pendiente*.95)||(slope>pendiente*.55&&broad>pendiente*1.15)){macroRejected++;hard[idx]=1;continue;}
        }

        const bankLimit=normal?Math.max(pendiente,Math.min(35,pendiente*1.6)):pendiente;
        if(!inside[idx]){if(slope<=bankLimit)edge[idx]=1;continue;}
        if(slope>(near?bankLimit:pendiente)){
          steep++;
          // En modo normal solo pequeños huecos INTERIORES y con cota válida
          // podrían repararse. Nunca se usa esa tolerancia para abrir pasos.
          if(normal&&slope<=pendiente*(pie?1.35:1.2)){repair[idx]=1;holeOK[idx]=1;}else hard[idx]=1;
          continue;
        }
        eligible[idx]=1;holeOK[idx]=1;
      }
      if(k%16===0){progress("Detectando laderas · "+k+"/"+ny+" filas…");await breathe();}
    }
    // Comprobar el perfil transversal continuo desde la cota local del eje.
    // El flood-fill por sí solo puede rodear una cresta y alcanzar una
    // terraza plana detrás de ella. Rechazar esa terraza antes de conectarla.
    if(pie){
      progress("Verificando perfiles transversales y cortes del canal…");
      for(let k=0;k<ny;k++){
        abort(signal);
        for(let i=0;i<nx;i++){
          const v=k*nx+i;if(!eligible[v]&&!repair[v])continue;
          const d=distances[v];if(d<=step*.95)continue;
          const x=x0+(i+.5)*step,y=y0+(k+.5)*step, ax=rayX[v],ay=rayY[v];
          const samples=Math.ceil(d/(step*.5));let blocked=false;
          for(let a=1;a<=samples;a++){
            const t=a/samples,px=ax+(x-ax)*t,py=ay+(y-ay)*t;
            const ix=Math.floor((px-x0)/step),iy=Math.floor((py-y0)/step);
            if(ix<0||ix>=nx||iy<0||iy>=ny){blocked=true;break;}
            const q=iy*nx+ix;
            const zz=z[(iy+pad)*stride+ix+pad];
            // No cerrar el contacto por la celda mixta sobre el eje.
            if(a*d/samples>step*.95){
              if(!inside[q]||hard[q]||!Number.isFinite(zz)||zz-localHeight[v]>altura){blocked=true;break;}
            }
          }
          if(blocked){eligible[v]=repair[v]=holeOK[v]=0;transverseRejected++;}
        }
        if(k%16===0)await breathe();
      }
    }
    for(let i=0;i<N;i++)if(eligible[i]&&distances[i]<=step*.95){chosen[i]=1;queue[tail++]=i;seedCount++;}
    if(missing>0&&missing/(missing+validCount)>.01)throw Error("El modelo de elevación tiene zonas sin datos en el corredor. Reduce el tramo.");
    if(integrado&&coverCount&&coverMissing/coverCount>.15)throw Error("La cobertura satelital tiene más del 15% de celdas sin datos o nubes. Prueba Pie de monte sin cobertura.");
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
        if(enclosed&&group.length<=(pie?Math.max(4,Math.floor(5000/(step*step))):4))for(const v of group){chosen[v]=1;filled++;if(integrado)restored[v]=1;}
      }
    }
    if(pie){
      progress("Separando planicie, pie de monte y quebradas estrechas…");await breathe();abort(signal);
      const old=chosen.slice(),clearance=new Float32Array(N),diag=Math.SQRT2;
      // Distancia al terreno rechazado dentro de la zona de análisis.
      // Fuera de la franja no es montaña: evita encoger el eje o los extremos.
      for(let i=0;i<N;i++)clearance[i]=inside[i]&&!old[i]?0:1e6;
      for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
        const i=y*nx+x; let d=clearance[i];
        if(x)d=Math.min(d,clearance[i-1]+1);
        if(y){d=Math.min(d,clearance[i-nx]+1);if(x)d=Math.min(d,clearance[i-nx-1]+diag);if(x+1<nx)d=Math.min(d,clearance[i-nx+1]+diag);}
        clearance[i]=d;
      }
      for(let y=ny-1;y>=0;y--)for(let x=nx-1;x>=0;x--){
        const i=y*nx+x;let d=clearance[i];
        if(x+1<nx)d=Math.min(d,clearance[i+1]+1);
        if(y+1<ny){d=Math.min(d,clearance[i+nx]+1);if(x)d=Math.min(d,clearance[i+nx-1]+diag);if(x+1<nx)d=Math.min(d,clearance[i+nx+1]+diag);}
        clearance[i]=d;
      }
      const radius=Math.max(1,anchoValle/(2*step)),core=new Uint8Array(N),seen=new Uint8Array(N);
      for(let i=0;i<N;i++)if(old[i]&&clearance[i]>=radius)core[i]=1;
      // Solo los núcleos amplios cercanos al canal son origen de expansión.
      // Así una garganta estrecha no comunica una planicie lejana artificialmente.
      const retained=new Uint8Array(N);let totalCore=0;
      for(let i=0;i<N;i++)if(core[i]&&!seen[i]){
        let qh=0,qt=1,contact=false;queue[0]=i;seen[i]=1;
        while(qh<qt){const v=queue[qh++];if(distances[v]<=(radius+1)*step)contact=true;
          neighbors(v,q=>{if(core[q]&&!seen[q]&&Math.abs(centerZ[q]-centerZ[v])*100/step<=maxGrade){seen[q]=1;queue[qt++]=q;}});
        }
        if(contact)for(let k=0;k<qt;k++){retained[queue[k]]=1;totalCore++;}
      }
      if(!totalCore&&!integrado)throw Error("No hay una planicie suficientemente ancha conectada al canal. Reduce la anchura mínima o prueba Valle continuo.");
      // Restaurar bordes solo dentro del terreno originalmente admitido;
      // una dilatación limitada por distancia no vuelve a crear las quebradas.
      const reach=new Int32Array(N);reach.fill(-1);let qh=0,qt=0;
      for(let i=0;i<N;i++)if(retained[i]){queue[qt++]=i;reach[i]=0;}
      const restore=Math.ceil(radius)+1;
      while(qh<qt){const v=queue[qh++];if(reach[v]>=restore)continue;
        neighbors(v,q=>{if(old[q]&&reach[q]<0&&Math.abs(centerZ[q]-centerZ[v])*100/step<=maxGrade){reach[q]=reach[v]+1;queue[qt++]=q;}});
      }
      tail=0;filled=0;
      for(let i=0;i<N;i++){
        // Mantener las celdas de contacto válidas del canal incluso si una
        // curva/entrada de quebrada no alcanza la anchura mínima del valle.
        const canalContact=integrado&&old[i]&&distances[i]<=step*.95;
        if(canalContact&&reach[i]<0)canalRestored++;
        chosen[i]=reach[i]>=0||canalContact?1:0;
        if(chosen[i]){tail++;if(repair[i])filled++;}else if(old[i])filtered++;
      }
      // Huecos interiores: una irregularidad pequeña en medio de una
      // planicie no es por sí sola una montaña. Conservar desniveles reales,
      // celdas sin datos, cotas no regables y cualquier abertura al exterior.
      const seenHoles=new Uint8Array(N),limit=Math.max(1,Math.floor(10000/(step*step)));
      for(let i=0;i<N;i++)if(inside[i]&&!chosen[i]&&!seenHoles[i]){
        let qh=0,qt=1,closed=true,ok=true,lo=Infinity,hi=-Infinity,edgeLo=Infinity,edgeHi=-Infinity;
        queue[0]=i;seenHoles[i]=1;
        while(qh<qt){
          const v=queue[qh++],x=v%nx,y=Math.floor(v/nx);
          if(!holeOK[v])ok=false;
          lo=Math.min(lo,centerZ[v]);hi=Math.max(hi,centerZ[v]);
          if(!x||x===nx-1||!y||y===ny-1)closed=false;
          neighbors(v,q=>{
            if(chosen[q]){edgeLo=Math.min(edgeLo,centerZ[q]);edgeHi=Math.max(edgeHi,centerZ[q]);return;}
            if(!inside[q]){closed=false;return;}
            if(!seenHoles[q]){seenHoles[q]=1;queue[qt++]=q;}
          });
        }
        if(closed&&ok&&qt<=limit&&Number.isFinite(edgeLo)&&hi<=edgeHi+5&&lo>=edgeLo-5&&hi-lo<=15){
          for(let k=0;k<qt;k++){chosen[queue[k]]=1;if(integrado)restored[queue[k]]=1;}
          filled+=qt;tail+=qt;
        }
      }
      filtered=0;for(let i=0;i<N;i++)if(old[i]&&!chosen[i])filtered++;
      // tail cuenta toda la selección incluida la reparación; el balance
      // posterior contabiliza las celdas reparadas solamente una vez.
      tail-=filled;
    }
    if(integrado){
      // Los cultivos orientan la frontera EXTERIOR. No se filtra por clase
      // de cobertura: las viviendas, caminos y suelos de clases VI–VIII
      // entre el canal y el cultivo más lejano permanecen en el área física.
      progress("Ajustando el borde al río y a la extensión agrícola…");await breathe();abort(signal);
      for(let i=0;i<N;i++)if(chosen[i]&&cropMask[i]){
        cropCells++;const p=profiles[profileIndex[i]],k=station[i];
        p.crops[k]=Math.max(p.crops[k],distances[i]);p.cropCount[k]=Math.min(65535,p.cropCount[k]+1);
      }
      if(usarCultivos){
        for(const p of profiles){
          p.cap=new Float32Array(p.crops.length);p.cap.fill(Infinity);
          for(let k=0;k<p.crops.length;k++){
            let max=-1,count=0;
            for(let a=Math.max(0,k-3);a<=Math.min(p.crops.length-1,k+3);a++){
              max=Math.max(max,p.crops[a]);count+=p.cropCount[a];
            }
            // Sin suficiente evidencia, prevalece el límite topográfico e
            // hidrográfico; nunca se inventa un límite agrícola en una ciudad.
            if(count>=3){p.cap[k]=Math.max(60,max+margenCultivo);cropStations++;}
          }
        }
        for(let i=0;i<N;i++)if(chosen[i]&&distances[i]>profiles[profileIndex[i]].cap[station[i]]){
          chosen[i]=0;cropTrim++;
        }
      }
      // El recorte exterior puede aislar fragmentos. Conservar únicamente los
      // que aún están conectados al canal y no restituir barreras de agua.
      const connected=new Uint8Array(N);let qh=0,qt=0;
      for(let i=0;i<N;i++)if(chosen[i]&&distances[i]<=step*.95){connected[i]=1;queue[qt++]=i;}
      while(qh<qt){const v=queue[qh++];neighbors(v,q=>{if(chosen[q]&&!connected[q]&&Math.abs(centerZ[q]-centerZ[v])*100/step<=maxGrade){connected[q]=1;queue[qt++]=q;}});}
      tail=0;filled=0;
      for(let i=0;i<N;i++){
        if(chosen[i]&&!connected[i]){chosen[i]=0;cropTrim++;}
        if(chosen[i]){if(restored[i])filled++;else tail++;}
      }
    }
    if(pie){
      // Quitar dientes aislados de una celda, sin mover el eje ni rellenar
      // terreno rechazado. La instantánea evita una erosión en cascada.
      const before=chosen.slice();
      for(let i=0;i<N;i++)if(before[i]&&distances[i]>step*1.5){
        let contacts=0;neighbors(i,q=>{if(before[q])contacts++;});
        if(contacts<2){chosen[i]=0;filtered++;}
      }
    }
    // Volver a comprobar conexión después de cualquier suavizado/reparación.
    const finalConnected=new Uint8Array(N);let fq=0,ft=0;
    for(let i=0;i<N;i++)if(chosen[i]&&eligible[i]&&distances[i]<=step*.95){finalConnected[i]=1;queue[ft++]=i;}
    while(fq<ft){const v=queue[fq++];neighbors(v,q=>{
      if(chosen[q]&&!finalConnected[q]&&Math.abs(centerZ[q]-centerZ[v])*100/step<=maxGrade){finalConnected[q]=1;queue[ft++]=q;}
    });}
    tail=0;filled=0;
    for(let i=0;i<N;i++){
      if(chosen[i]&&!finalConnected[i]){chosen[i]=0;filtered++;}
      if(chosen[i]){if(!eligible[i]||restored?.[i])filled++;else tail++;}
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
    // Generalización visual conservadora: no añade superficie y no cambia
    // el lado del canal. Solo se utiliza si el área cambia menos de 0,5%.
    let simplification=0;
    if(pie&&j.simplify?.TopologyPreservingSimplifier){
      try{
        const read=new j.io.GeoJSONReader(),write=new j.io.GeoJSONWriter();
        const simplified=G.multi(write.write(j.simplify.TopologyPreservingSimplifier.simplify(read.read(geom(raw)),step*.6)));
        const conservative=pc.intersection(raw,simplified);
        const removed=G.area(raw)-G.area(conservative);
        if(conservative.length&&removed>=0&&removed<=Math.max(.01,expectedArea*.005)){raw=conservative;simplification=removed;}
      }catch(e){/* no sustituir un contorno raster válido por uno inválido */}
    }
    // El resultado se intersecta con el corredor exacto en todos los casos.
    try{clipped=pc.intersection(raw,mp);}
    catch(e){
      const read=new j.io.GeoJSONReader(),write=new j.io.GeoJSONWriter();
      clipped=G.multi(write.write(read.read(geom(raw)).buffer(0).intersection(read.read(geom(mp)))));
    }
    // La vectorización puede dejar pequeños fragmentos al cortar una celda
    // contra una curva. Conservar solo polígonos con contacto con el eje
    // dentro de la tolerancia de media diagonal de la malla.
    const reader=new j.io.GeoJSONReader(),axisGeometry=reader.read({type:"MultiLineString",coordinates:axis});
    const closeToAxis=axisGeometry.buffer(step*.75);
    clipped=clipped.filter(p=>G.area([p])>.01&&closeToAxis.intersects(reader.read({type:"Polygon",coordinates:p})));
    // Los recortes con una superficie inferior a cuatro celdas no son
    // distinguibles con fiabilidad como sectores de planicie del DEM.
    // No eliminar el resultado completo cuando todo el tramo es pequeño.
    let fragmentsRemoved=0;
    if(pie&&clipped.some(p=>G.area([p])>=4*step*step)){
      const before=clipped.length;
      clipped=clipped.filter(p=>G.area([p])>=4*step*step-1e-5);
      fragmentsRemoved=before-clipped.length;
    }
    if(clipped.length&&!reader.read(geom(clipped)).isValid())throw Error("El contorno automático no es válido; reduce el tramo o el alcance.");
    const m2=G.area(clipped);
    if(!Number.isFinite(m2)||m2<.01)throw Error("El relieve no produjo una superficie medible del lado elegido.");
    if(m2>corridor.m2+Math.max(.1,corridor.m2*1e-7))throw Error("El límite automático excede el corredor de búsqueda.");
    return {...corridor,geometry:geom(map(clipped,unproject)),limite:corridor.geometry,m2,modo:"relieve",ancho:null,
      ...(integrado?{referenciasRiego:{type:"FeatureCollection",features:reference.rivers.map(r=>({type:"Feature",properties:{name:r.name},geometry:{type:"LineString",coordinates:r.coordinates}}))}}:{}),
      areaOriginal:corridor.m2,otherArea:Math.max(0,corridor.m2-m2),relieve:{version:VERSION,fuente:sampler.source||SOURCE,atribucion:sampler.credit||null,respaldo:Boolean(sampler.respaldo),paso_m:step,distancia_max_m:distancia,pendiente_max_pct:pendiente,cota_max_sobre_canal_m:altura,continuidad,detalle,teselas:sampler.count??null,celdas:tail+filled,sin_datos:missing,
        ancho_valle_m:pie?anchoValle:null,celdas_pie_monte:macroRejected,celdas_perfil_transversal:transverseRejected,celdas_extremos:endRejected,fragmentos_submalla_excluidos:fragmentsRemoved,celdas_quebradas:ravines,celdas_filtro_anchura:filtered,ajuste_contorno_m2:simplification,celdas_ladera:steep,celdas_cota:high,celdas_lado_opuesto:wrongSide,celdas_reparadas:filled,celdas_borde:edgeCells,alcance_observado_m:maxReach,alcanza_limite:nearLimit>0,partes:clipped.length,
        ...(integrado?{hidrografia_fuente:reference.hydroSource,cobertura_fuente:reference.coverSource,cobertura_malla_m:reference.pixelM,
          rios:[...riverNames],margen_rio_m:margenRio,margen_cultivo_m:margenCultivo,usar_cultivos:usarCultivos,
          celdas_rio:rioCells,celdas_agua:aguaCells,celdas_cultivo:cropCells,celdas_recorte_cultivo:cropTrim,
          estaciones_cultivo:cropStations,celdas_canal_recuperadas:canalRestored,celdas_cobertura_sin_datos:coverMissing}:{} )}};
  }
  root.SuelosRelieve={generar,createSampler,createCopernicusSampler,pixels,source:SOURCE};
})(window);

