/* Referencias independientes para delimitar áreas de riego.
   Cobertura categórica (no es aptitud agrícola ni prueba de riego):
   Sentinel-2 10m LULC 2025, Impact Observatory, Microsoft y Esri.
   Cauces: Red de drenajes DGA, 2012, vía IDE SMA (ejes, no riberas levantadas). */
((root)=>{
  "use strict";
  const COVER="Sentinel-2 10m LULC 2025 · Impact Observatory, Microsoft y Esri";
  const HYDRO="Red de drenajes DGA (2012) · IDE SMA";
  const COVER_URL="https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer/exportImage";
  const HYDRO_URL="https://ideserver.sma.gob.cl/arcgis/rest/services/IDE/Recursos_hidricos_glaciares/MapServer/2/query";
  const abort=s=>{if(s?.aborted)throw new DOMException("Cancelado","AbortError");};
  async function get(url,signal){
    abort(signal);
    const local=new AbortController(), relay=()=>local.abort(), timer=setTimeout(relay,45000);
    signal?.addEventListener("abort",relay,{once:true});
    try{
      const response=await fetch(url,{mode:"cors",signal:local.signal});
      if(!response.ok)throw Error("HTTP "+response.status);
      // Consumir el cuerpo antes de detener el temporizador.
      return await response.arrayBuffer();
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",relay);}
  }
  async function coverage(bbox,{signal,progress=()=>{},getBytes=get,open}={}){
    if(!open&&!root.GeoTIFF?.fromArrayBuffer)throw Error("No se cargó GeoTIFF.js.");
    open??=(bytes=>root.GeoTIFF.fromArrayBuffer(bytes));
    const [w,s,e,n]=bbox, cos=Math.cos((n+s)*Math.PI/360);
    const widthM=(e-w)*111320*cos,heightM=(n-s)*111320;
    const pixel=Math.max(10,Math.sqrt(widthM*heightM/2500000));
    if(pixel>25)throw Error("Área demasiado extensa para la cobertura satelital. Divide el canal en tramos.");
    const width=Math.max(1,Math.ceil(widthM/pixel)),height=Math.max(1,Math.ceil(heightM/pixel));
    const nx=Math.ceil(width/1300),ny=Math.ceil(height/1300);
    if(nx*ny>16)throw Error("Divide el canal para consultar la cobertura satelital.");
    const tiles=[], pending=[];
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      pending.push({x,y,bounds:[w+(e-w)*x/nx,s+(n-s)*y/ny,w+(e-w)*(x+1)/nx,s+(n-s)*(y+1)/ny],
        width:Math.ceil(width/nx),height:Math.ceil(height/ny)});
    }
    let next=0,done=0;
    const workers=Array.from({length:Math.min(3,pending.length)},async()=>{
      while(next<pending.length){
        abort(signal);const t=pending[next++];
        const params=new URLSearchParams({bbox:t.bounds.join(","),bboxSR:"4326",imageSR:"4326",
          size:t.width+","+t.height,format:"tiff",pixelType:"U8",interpolation:"RSP_NearestNeighbor",
          renderingRule:'{"rasterFunction":"None"}',
          mosaicRule:'{"mosaicMethod":"esriMosaicAttribute","where":"Year = 2025","sortField":"Year","sortValue":"2025","ascending":true,"mosaicOperation":"MT_FIRST"}',
          adjustAspectRatio:"false",f:"image"});
        const bytes=await getBytes(COVER_URL+"?"+params,signal);abort(signal);
        if(bytes.byteLength<8||bytes.byteLength>24*1024*1024)throw Error("Cobertura satelital inválida.");
        const tif=await open(bytes);
        try{
          const image=await tif.getImage(),b=image.getBoundingBox(),W=image.getWidth(),H=image.getHeight();
          if(W!==t.width||H!==t.height||image.getSamplesPerPixel()!==1||b.some((a,i)=>Math.abs(a-t.bounds[i])>.00015))
            throw Error("La cobertura satelital no coincide con la extensión solicitada.");
          const data=await image.readRasters({samples:[0],interleave:true,signal});
          if(data.length!==W*H)throw Error("Cobertura satelital incompleta.");
          tiles[t.y*nx+t.x]={b,W,H,data};
        }finally{await tif.close?.();}
        progress("Cobertura satelital 2025 · "+(++done)+"/"+pending.length+" ventanas…");
      }
    });
    await Promise.all(workers);
    function classAt(lon,lat){
      if(lon<w||lon>e||lat<s||lat>n)return 0;
      const x=Math.min(nx-1,Math.max(0,Math.floor((lon-w)/(e-w)*nx))),y=Math.min(ny-1,Math.max(0,Math.floor((lat-s)/(n-s)*ny))),t=tiles[y*nx+x];
      if(!t)return 0;
      const i=Math.floor((lon-t.b[0])/(t.b[2]-t.b[0])*t.W),j=Math.floor((t.b[3]-lat)/(t.b[3]-t.b[1])*t.H);
      if(i<0||i>=t.W||j<0||j>=t.H)return 0;
      const v=t.data[j*t.W+i];return [1,2,4,5,7,8,9,10,11].includes(v)?v:0;
    }
    return {classAt,pixelM:pixel};
  }
  async function hydrography(bbox,{signal,getBytes=get}={}){
    const params=new URLSearchParams({geometry:bbox.join(","),geometryType:"esriGeometryEnvelope",inSR:"4326",outSR:"4326",
      spatialRel:"esriSpatialRelIntersects",where:"TIPO = 'Río'",outFields:"NOMBRE,TIPO",returnGeometry:"true",f:"json"});
    const bytes=await getBytes(HYDRO_URL+"?"+params,signal);
    if(bytes.byteLength>16*1024*1024)throw Error("Demasiados cauces. Divide el canal.");
    const j=JSON.parse(new TextDecoder().decode(bytes));
    if(j.error||!Array.isArray(j.features)||j.exceededTransferLimit)throw Error("La DGA no devolvió una red de ríos completa.");
    const rivers=[];
    for(const f of j.features){
      const type=String(f.attributes?.TIPO||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
      if(type!=="rio")continue; // excluye canales, esteros y quebradas; no son barreras universales
      const paths=(f.geometry?.paths||[]).filter(p=>p.length>1&&p.every(c=>Number.isFinite(c[0])&&Number.isFinite(c[1])));
      for(const path of paths)rivers.push({name:String(f.attributes?.NOMBRE||"Río"),coordinates:path.map(c=>c.slice(0,2))});
    }
    return rivers;
  }
  async function load(bbox,opts={}){
    const {progress=()=>{}}=opts;
    progress("Consultando ríos DGA y cobertura de cultivos Sentinel-2 2025…");
    const [c,rivers]=await Promise.all([
      coverage(bbox,opts).catch(e=>{abort(opts.signal);throw Error("No se pudo leer Sentinel-2 2025: "+e.message+". Puedes utilizar Pie de monte sin cobertura.");}),
      hydrography(bbox,opts).catch(e=>{abort(opts.signal);throw Error("No se pudo leer la red DGA: "+e.message+". Puedes utilizar Pie de monte sin hidrografía.");})
    ]);
    return {...c,rivers,coverSource:COVER,hydroSource:HYDRO};
  }
  root.SuelosRiego={load,coverage,hydrography,coverSource:COVER,hydroSource:HYDRO};
})(window);
