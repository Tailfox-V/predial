/* Cartographic print layout: satellite imagery requested in the exact UTM extent. */
(() => {
  "use strict";
  const W=1200,H=590, frame={x:54,y:26,w:1092,h:530};
  const colors=["#ff3434","#18e6ff","#a7ff38","#ffe139","#fda2ff","#ff9c43","#e9e9ff","#99f6bf"];
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt=n=>Number(n).toFixed(2);
  function extent(points,w,h,pad=.12,min=80){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const [x,y] of points){if(!Number.isFinite(x)||!Number.isFinite(y))continue;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
    if(!Number.isFinite(minX))throw Error("No hay una extensión UTM válida.");
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    let dx=Math.max(min,(maxX-minX)*(1+pad*2)),dy=Math.max(min,(maxY-minY)*(1+pad*2));
    if(dx/dy>w/h)dy=dx*h/w;else dx=dy*w/h;
    return {xmin:cx-dx/2,ymin:cy-dy/2,xmax:cx+dx/2,ymax:cy+dy/2};
  }
  const nice=(n,up=false)=>{const p=10**Math.floor(Math.log10(n));return p*(up?([1,2,5,10].find(x=>x*p>=n)||10):([5,2,1].find(x=>x*p<=n)||1));};
  function projector(b,r){return {x:x=>r.x+(x-b.xmin)/(b.xmax-b.xmin)*r.w,y:y=>r.y+(b.ymax-y)/(b.ymax-b.ymin)*r.h,s:r.w/(b.xmax-b.xmin)};}
  function exportUrl(b,epsg,w,h){
    const params=new URLSearchParams({bbox:[b.xmin,b.ymin,b.xmax,b.ymax].join(","),bboxSR:String(epsg),imageSR:String(epsg),size:w+","+h,format:"jpg",f:"image",transparent:"false",dpi:"150"});
    return "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?"+params;
  }
  async function satellite(b,epsg,w,h){
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),25000);
    try{
      const resp=await fetch(exportUrl(b,epsg,w,h),{signal:ctrl.signal});
      if(!resp.ok)throw Error("Servicio satelital HTTP "+resp.status);
      const blob=await resp.blob();if(!blob.type.startsWith("image/"))throw Error("El servicio no devolvió una imagen.");
      return await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});
    }finally{clearTimeout(timer);}
  }
  function graphicScale(s,x,y,maxWidth=185){
    const meters=nice(maxWidth/s),width=meters*s,segment=width/4;
    let bar="";for(let i=0;i<4;i++)bar+='<rect x="'+(x+i*segment)+'" y="'+y+'" width="'+segment+'" height="6" fill="'+(i%2?"white":"#172118")+'" stroke="#172118" stroke-width=".8"/>';
    return bar+'<text x="'+x+'" y="'+(y-5)+'" text-anchor="start">0</text><text x="'+(x+width/2)+'" y="'+(y-5)+'" text-anchor="middle">'+meters/2+'</text><text x="'+(x+width)+'" y="'+(y-5)+'" text-anchor="end">'+meters+' m</text>';
  }
  function geometryMarks(items,b,r,id,labels=true,satelliteMode=true){
    const p=projector(b,r),clip="clip"+id;
    let markup='<defs><clipPath id="'+clip+'"><rect x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'"/></clipPath></defs><g clip-path="url(#'+clip+')">';
    const labelPositions=[];
    for(const item of items){
      if(item.fill){
        const path=item.parts.filter(r=>r.type==="poly").map(r=>r.q.map(([x,y],i)=>(i?"L":"M")+p.x(x).toFixed(2)+" "+p.y(y).toFixed(2)).join(" ")+" Z").join(" ");
        if(path)markup+='<path d="'+path+'" fill="'+item.color+'" fill-opacity=".55" fill-rule="evenodd" stroke="'+item.color+'" stroke-width="1.1"/>';
      }
      for(const part of item.parts){
        if(item.fill&&part.type==="poly")continue;
        const coords=part.q.map(([x,y])=>[p.x(x),p.y(y)]);
        if(!coords.length)continue;
        const [x,y]=coords[0],points=coords.map(a=>a.map(v=>v.toFixed(2)).join(",")).join(" ");
        if(part.type==="point")markup+='<circle cx="'+x+'" cy="'+y+'" r="5.2" fill="'+item.color+'" stroke="#172118" stroke-width="1.5"/>';
        else {
          const tag=part.type==="poly"?"polygon":"polyline";
          markup+='<'+tag+' points="'+points+'" fill="none" stroke="#172118" stroke-width="4.8" stroke-linejoin="round" stroke-linecap="round"/><'+tag+' points="'+points+'" fill="none" stroke="'+item.color+'" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
        }
      }
      if(!labels)continue;
      const part=item.parts[0];if(!part?.q.length)continue;const mid=item.labelPoint||(part.type==="point"?part.q[0]:part.q[Math.floor((part.q.length-1)/2)]);
      let x=p.x(mid[0])+9,y=p.y(mid[1])-10;const label=item.name.length>42?item.name.slice(0,39)+"…":item.name;
      if(x<r.x+4||x>r.x+r.w-12||y<r.y+13||y>r.y+r.h-4)continue;
      const width=label.length*6.5+12;x=Math.min(x,r.x+r.w-width-4);
      for(let tries=0;tries<6&&labelPositions.some(v=>x<v.x+v.w&&x+width>v.x&&Math.abs(y-v.y)<15);tries++)y+=16;
      if(y>r.y+r.h-5)continue;labelPositions.push({x,y,w:width});
      markup+='<rect x="'+(x-3)+'" y="'+(y-12)+'" width="'+width+'" height="16" fill="#fff" fill-opacity=".91" stroke="'+item.color+'" stroke-width=".9"/><text x="'+x+'" y="'+y+'" font-size="11" font-weight="600" fill="#182013">'+esc(label)+'</text>';
    }
    return markup+"</g>";
  }
  function mapSvg({items,b,mainImage,detail,detailImage,epsg,grid=true}){
    const p=projector(b,frame),step=nice(Math.max((b.xmax-b.xmin)/7,(b.ymax-b.ymin)/5),true);
    let ticks="";
    if(grid){
      for(let x=Math.ceil(b.xmin/step)*step;x<=b.xmax;x+=step){const px=p.x(x);ticks+='<path d="M'+px+' '+frame.y+' v-5 M'+px+' '+(frame.y+frame.h)+' v5" stroke="#172118"/><text x="'+px+'" y="18" text-anchor="middle">'+Math.round(x)+'</text><text x="'+px+'" y="'+(frame.y+frame.h+16)+'" text-anchor="middle">'+Math.round(x)+'</text>';}
      for(let y=Math.ceil(b.ymin/step)*step;y<=b.ymax;y+=step){const py=p.y(y);ticks+='<path d="M'+frame.x+' '+py+' h-5 M'+(frame.x+frame.w)+' '+py+' h5" stroke="#172118"/><text x="42" y="'+py+'" transform="rotate(-90 42 '+py+')" text-anchor="middle">'+Math.round(y)+'</text><text x="1160" y="'+py+'" transform="rotate(90 1160 '+py+')" text-anchor="middle">'+Math.round(y)+'</text>';}
    }
    const bg=(r,image)=>'<rect x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'" fill="#f5f5ef"/>'+(image?'<image x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'" href="'+image+'" preserveAspectRatio="none"/>':"");
    let out='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+H+'" font-family="Arial,sans-serif" font-size="10" fill="#172118" aria-label="Plano UTM"><rect width="'+W+'" height="'+H+'" fill="white"/>'+bg(frame,mainImage)+geometryMarks(items,b,frame,"main")+ticks+'<rect x="'+frame.x+'" y="'+frame.y+'" width="'+frame.w+'" height="'+frame.h+'" stroke="#172118" stroke-width="1.5" fill="none"/>';
    if(detail){
      const ir={x:frame.x+frame.w-370,y:frame.y+15,w:350,h:225};
      const x1=p.x(detail.b.xmin),y1=p.y(detail.b.ymax),x2=p.x(detail.b.xmax),y2=p.y(detail.b.ymin);
      out+='<g clip-path="url(#clipmain)"><rect x="'+x1+'" y="'+y1+'" width="'+(x2-x1)+'" height="'+(y2-y1)+'" stroke="white" stroke-width="3.8" fill="none"/><rect x="'+x1+'" y="'+y1+'" width="'+(x2-x1)+'" height="'+(y2-y1)+'" stroke="#1c241c" stroke-width="1.5" fill="none"/><path d="M'+x1+' '+y1+' L'+ir.x+' '+(ir.y+ir.h)+' M'+x2+' '+y1+' L'+(ir.x+ir.w)+' '+(ir.y+ir.h)+'" stroke="#161f16" stroke-width="1.8" fill="none"/></g>';
      out+='<rect x="'+(ir.x-2)+'" y="'+(ir.y-2)+'" width="'+(ir.w+4)+'" height="'+(ir.h+4)+'" fill="#172118"/>'+bg(ir,detailImage)+geometryMarks(items,detail.b,ir,"detail",false)+'<rect x="'+ir.x+'" y="'+ir.y+'" width="'+ir.w+'" height="22" fill="#fff" fill-opacity=".91"/><text x="'+(ir.x+8)+'" y="'+(ir.y+15)+'" font-size="11" font-weight="bold">Detalle · '+esc(detail.name.slice(0,40))+'</text><rect x="'+(ir.x+9)+'" y="'+(ir.y+ir.h-28)+'" width="145" height="22" fill="#fff" fill-opacity=".92"/>'+graphicScale(projector(detail.b,ir).s,ir.x+15,ir.y+ir.h-10,125);
    }
    const northX=frame.x+22,northY=frame.y+18;
    out+='<g transform="translate('+northX+' '+northY+')"><rect x="-10" y="-3" width="46" height="62" rx="2" fill="#fff" fill-opacity=".9"/><text x="13" y="10" text-anchor="middle" font-size="13" font-weight="bold">N</text><path d="M13 16 L1 48 L13 40 L25 48 Z" fill="#172118"/><path d="M13 16 L13 40 L25 48 Z" fill="#fff" stroke="#172118"/></g>';
    if(mainImage)out+='<text x="'+(frame.x+frame.w-5)+'" y="'+(frame.y+frame.h-5)+'" text-anchor="end" fill="#fff" stroke="#222" stroke-width="2" paint-order="stroke" font-size="9">Imágenes: Esri, Maxar y colaboradores</text>';
    return out+"</svg>";
  }
  function physicalScale(width,meters){
    const x=3,y=6,seg=width/4;
    let bar="";for(let i=0;i<4;i++)bar+='<rect x="'+(x+i*seg)+'" y="'+y+'" width="'+seg+'" height="1.6" fill="'+(i%2?"white":"#172118")+'" stroke="#172118" stroke-width=".18"/>';
    return bar+'<text x="'+x+'" y="4">0</text><text x="'+(x+width/2)+'" y="4" text-anchor="middle">'+meters/2+'</text><text x="'+(x+width)+'" y="4" text-anchor="end">'+meters+' m</text>';
  }
  function footer(items,b,epsg,paper){
    const mm=paper==="A3"?400:277,den=(b.xmax-b.xmin)/(frame.w/W*mm/1000),scaleMeters=nice(den*.055),barMM=scaleMeters/den*1000;
    const legend=items.slice(0,10).map(i=>'<div class="legend-item"><span class="swatch" style="background:'+i.color+'"></span><span>'+esc(i.name)+'</span></div>').join("")+(items.length>10?'<small>Más elementos en el cuadro anexo.</small>':"");
    const points=[];
    for(const item of items){const part=item.parts[0];if(!part?.q.length)continue;points.push([item.name+(part.type==="line"?" · Inicio":part.type==="poly"?" · V1":""),part.q[0]]);if(part.type==="line"&&part.q.length>1)points.push([item.name+" · Término",part.q.at(-1)]);}
    return '<div class="footer-grid"><section><h2>Simbología</h2><div class="legend">'+(legend||'Sin elementos dibujados')+'</div></section><section><h2>Coordenadas WGS84 / UTM '+(epsg-32700)+'S</h2><table><thead><tr><th>Punto</th><th>Este (m)</th><th>Norte (m)</th></tr></thead><tbody>'+points.slice(0,4).map(([n,q])=>'<tr><td>'+esc(n)+'</td><td>'+fmt(q[0])+'</td><td>'+fmt(q[1])+'</td></tr>').join("")+'</tbody></table>'+(points.length>4?'<small>Ver cuadro de vértices anexo.</small>':"")+'</section><section><h2>Escala y orientación</h2><svg viewBox="0 0 70 11" width="70mm" style="max-width:100%" font-size="2.4" font-family="Arial">'+physicalScale(barMM,scaleMeters)+'</svg><div class="scale">1 : '+Math.round(den).toLocaleString("es-CL")+' (a tamaño 100%)</div><small>Norte de cuadrícula · EPSG:'+epsg+' · Metros</small></section></div>';
  }
  function footerRiego(items,b,epsg,paper,riego){
    const mm=paper==="A3"?400:277,den=(b.xmax-b.xmin)/(frame.w/W*mm/1000),scaleMeters=nice(den*.055),barMM=scaleMeters/den*1000;
    const ha=n=>Number(n).toLocaleString("es-CL",{minimumFractionDigits:2,maximumFractionDigits:4});
    const rows=riego.rows.map(r=>'<tr><td><span class="soil-chip" style="background:'+r.color+'"></span>'+esc(r.clase)+'</td><td>'+ha(r.ha)+'</td></tr>');
    const half=Math.ceil(rows.length/2),table=rs=>'<table><thead><tr><th>Clase</th><th>ha</th></tr></thead><tbody>'+rs.join("")+'</tbody></table>';
    const canal=items.find(i=>i.canal);const axis=canal?.parts?.[0]?.q,tail=canal?.parts?.at(-1)?.q;
    const coords=axis?.length?'<table><thead><tr><th>Canal</th><th>Este (m)</th><th>Norte (m)</th></tr></thead><tbody><tr><td>Inicio</td><td>'+fmt(axis[0][0])+'</td><td>'+fmt(axis[0][1])+'</td></tr><tr><td>Fin</td><td>'+fmt(tail.at(-1)[0])+'</td><td>'+fmt(tail.at(-1)[1])+'</td></tr></tbody></table>':"";
    return '<div class="footer-grid riego-footer"><section><h2>Clasificación de suelos CIREN</h2><div class="clases-grid">'+table(rows.slice(0,half))+(rows.length>1?table(rows.slice(half)):"")+'</div><div class="total-riego"><b>Superficie seleccionada: '+ha(riego.selected)+' ha</b><span>Superficie física total: '+ha(riego.total)+' ha</span><span>Subtotal clases I–IV (área total): '+ha(riego.regable)+' ha</span></div></section><section><h2>Simbología y coordenadas</h2>'+(canal?'<div class="legend-item"><span class="swatch" style="background:'+canal.color+'"></span>Canal · '+esc(riego.lado||"")+'</div>':"")+coords+'<small>WGS84 / UTM '+(epsg-32700)+'S · EPSG:'+epsg+'</small></section><section><h2>Escala y orientación</h2><svg viewBox="0 0 70 11" width="70mm" style="max-width:100%" font-size="2.4" font-family="Arial">'+physicalScale(barMM,scaleMeters)+'</svg><div class="scale">1 : '+Math.round(den).toLocaleString("es-CL")+' (al 100%)</div><small>Norte de cuadrícula · '+esc(riego.cobertura)+'</small></section></div>';
  }
  function documentHtml({title,paper,epsg,items,b,mainImage,detail,detailImage,warning,grid,riego}){
    const annex=!riego&&items.length?'<article class="annex"><h1>Cuadro de coordenadas UTM</h1><p>WGS84 / UTM '+(epsg-32700)+'S · EPSG:'+epsg+'</p><table><thead><tr><th>Elemento</th><th>Parte</th><th>Vértice</th><th>Este (m)</th><th>Norte (m)</th></tr></thead><tbody>'+items.map(i=>i.parts.map((r,k)=>r.q.map((q,j)=>'<tr><td>'+esc(i.name)+'</td><td>'+(k+1)+'</td><td>'+(j+1)+'</td><td>'+fmt(q[0])+'</td><td>'+fmt(q[1])+'</td></tr>').join("")).join("")).join("")+'</tbody></table></article>':"";
    return '<!doctype html><html lang="es"><meta charset="utf-8"><title>'+esc(title)+'</title><style>@page{size:'+paper+' landscape;margin:10mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#172118;background:#e3e5e0;margin:0;padding:16px}button{font:inherit;padding:10px 18px;background:#243b27;color:#fff;border:0;cursor:pointer;margin-right:10px}.toolbar{max-width:1100px;margin:0 auto 12px}.sheet,.annex{width:'+ (paper==="A3"?400:277)+'mm;margin:0 auto 18px;background:white;padding:0}h1{font-size:18px;margin:0 0 2mm;letter-spacing:.02em}header{display:flex;justify-content:space-between;align-items:end;padding:0 2px}header p{font-size:10px;margin:0 0 2mm}svg{display:block}.map{width:100%;height:auto}.footer-grid{display:grid;grid-template-columns:1fr 1.25fr 1fr;gap:4px;margin:0 4.5%;}.footer-grid section{background:#eaf4d9;border:1px solid #687b59;padding:7px;min-width:0}.footer-grid h2{font-size:12px;margin:0 0 5px}.legend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}.legend-item{display:flex;align-items:center;gap:5px;font-size:10px;overflow-wrap:anywhere}.swatch{width:18px;height:3px;flex-shrink:0;border:.2px solid #222}.scale{text-align:center;font-weight:bold}.footer-grid small{font-size:9px}table{border-collapse:collapse;width:100%;font-size:10px}td,th{padding:3px 4px;text-align:left;border-bottom:1px solid #b5c4a9;overflow-wrap:anywhere}.annex{padding:7mm}.annex table{font-size:12px}.annex td,.annex th{padding:5px;border:1px solid #b5c4a9}.note{font-size:9px;padding:3px 4.5%;margin:0;color:#4b5947}.clases-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}.soil-chip{display:inline-block;width:10px;height:10px;margin-right:5px;border:1px solid #777;vertical-align:middle}.total-riego{display:flex;flex-wrap:wrap;gap:2px 7px;font-size:10px;padding-top:4px}.riego-footer{grid-template-columns:1.65fr 1.15fr 1fr}.riego-footer td,.riego-footer th{padding:2px 3px}.warning{background:#fff2cf;color:#713f12;padding:8px;margin:0 0 8px} @media print{body{padding:0;background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}.toolbar{display:none}.sheet,.annex{margin:0;width:100%;box-shadow:none}.sheet{break-inside:avoid}.annex{break-before:page;padding:0}thead{display:table-header-group}tr{break-inside:avoid}}</style><div class="toolbar"><button onclick="window.print()">Imprimir / Guardar PDF</button> '+esc(paper)+' horizontal · Imprime a escala 100%.</div><article class="sheet">'+(warning?'<p class="warning">'+esc(warning)+'</p>':"")+'<header><h1>'+esc(title)+'</h1><p>WGS84 · UTM '+(epsg-32700)+'S · EPSG:'+epsg+'</p></header>'+mapSvg({items,b,mainImage,detail,detailImage,epsg,grid}).replace('<svg ','<svg class="map" ')+(riego?footerRiego(items,b,epsg,paper,riego):footer(items,b,epsg,paper))+'<p class="note">Plano referencial. '+(mainImage?'Fuente satelital: Esri World Imagery, Maxar y colaboradores. ':'')+''+(items.some(i=>i.source?.includes("OpenStreetMap"))?'Rutas: OSRM / FOSSGIS · © OpenStreetMap. ':'')+'Las coordenadas y mediciones están expresadas en metros UTM. '+(riego?'Superficie clasificada según CIREN. El subtotal I–IV no acredita superficie efectivamente regada.':'')+(riego?.terreno?' Límite estimado: '+esc(riego.terreno)+'.':'')+'</p></article>'+annex+'</html>';
  }
  async function open({title,paper,epsg,items,view,detailIndex,sat,grid,riego,focusPoints}){
    const popup=window.open("","_blank");if(!popup)throw Error("Permite las ventanas emergentes para imprimir.");
    popup.document.write('<!doctype html><html lang="es"><meta charset="utf-8"><title>Preparando plano</title><body style="font:16px Arial;padding:24px">Preparando plano cartográfico…'+(sat?" Cargando imágenes satelitales.":"")+'</body></html>');popup.document.close();
    try{
      const points=view?.length?view:focusPoints?.length?focusPoints:items.flatMap(i=>i.parts.flatMap(r=>r.q));const b=extent(points,frame.w,frame.h,view?.length?0:.14,100);
      const selected=items[detailIndex],detail=selected?{name:selected.name,b:extent(selected.parts.flatMap(r=>r.q),350,225,.22,65)}:null;
      let mainImage="",detailImage="",warning="";
      if(sat){
        const results=await Promise.allSettled([satellite(b,epsg,frame.w*2,frame.h*2),detail?satellite(detail.b,epsg,1050,675):Promise.resolve("")]);
        if(results[0].status==="fulfilled")mainImage=results[0].value;else warning="No se pudo cargar el fondo satelital. Se muestra un plano vectorial; vuelve a intentar para obtener la imagen.";
        if(results[1].status==="fulfilled")detailImage=results[1].value;else warning+=(warning?" ":"")+"No se pudo cargar la imagen del recuadro de detalle.";
      }
      const html=documentHtml({title,paper,epsg,items,b,mainImage,detail,detailImage,warning,grid,riego});
      popup.document.open();popup.document.write(html);popup.document.close();
    }catch(e){popup.document.open();popup.document.write('<p>'+esc(e.message)+'</p>');popup.document.close();throw e;}
  }
  window.PredialPrint={open,colors};
})();


