const assert=require('node:assert/strict'), fs=require('fs'), vm=require('vm'), path=require('path');
// Pruebas reproducibles sin red ni cartografía real: usar las bibliotecas UMD
// de las mismas versiones que web/index.html, guardadas en PREDIAL_TEST_LIBS:
// jsts.js, proj4.js y polygon-clipping.js.
// PREDIAL_TEST_LIBS=/ruta/a/libs node tests/relieve-regresion.cjs
const root=path.resolve(__dirname,'..'),folder=process.env.PREDIAL_TEST_LIBS;
if(!folder)throw Error('Define PREDIAL_TEST_LIBS con las 3 bibliotecas UMD del visor.');
global.window=global;global.jsts=require(folder+'/jsts.js');global.proj4=require(folder+'/proj4.js');global.polygonClipping=require(folder+'/polygon-clipping.js');
for(const f of ['suelos-geometria','suelos-canal','suelos-riego','suelos-relieve'])vm.runInThisContext(fs.readFileSync(root+'/web/'+f+'.js','utf8'),{filename:f});
const v2=SuelosRelieve;
const crs='+proj=utm +zone=19 +south +datum=WGS84 +units=m +no_defs', origin=[318000,6839250];
const ll=(x,y)=>proj4(crs,'EPSG:4326',[origin[0]+x,origin[1]+y]);
const xy=(lon,lat)=>{const a=proj4('EPSG:4326',crs,[lon,lat]);return [a[0]-origin[0],a[1]-origin[1]]};
const line=(pts)=>({type:'LineString',coordinates:pts.map(p=>ll(...p))});
const canal=line([[0,0],[1000,0]]);
const factory=f=>async()=>({elevation:(lon,lat)=>f(...xy(lon,lat)),count:0});
async function run(name,f,settings={},g=canal,extra={}){
 const opts={distancia:1000,...settings};
 const r=await v2.generar(g,opts,{samplerFactory:factory(f),...extra});
 // area balance and exact corridor subset after roundtrip
 const result=SuelosGeometria.analizar(r.geometry,[],{zone:r.zone});
 assert(Math.abs(result.total-r.m2)<.1,name+' reprojected area');
 const mp=SuelosGeometria.multi(r.geometry).map(p=>p.map(a=>a.map(c=>xy(...c))));
 assert(new jsts.io.GeoJSONReader().read(r.geometry).isValid(),name+' valid polygon');
 console.log(name,JSON.stringify({ha:r.m2/1e4,grid:r.relieve.paso_m,parts:r.relieve.partes,limit:r.relieve.alcanza_limite,wrongSide:r.relieve.celdas_lado_opuesto,filled:r.relieve.celdas_reparadas,range:r.relieve.alcance_observado_m}));
 return {r,mp};
}
(async()=>{
 const hill=(x,y)=>100+Math.max(0,y-300)*.5+Math.max(0,-y-600)*.5;
 let a=await run('mountains left',hill);assert(a.r.m2>275000&&a.r.m2<325000);assert(!a.r.relieve.alcanza_limite);
 let b=await run('mountains right',hill,{lado:'right'});assert(b.r.m2>575000&&b.r.m2<625000);
 let rev=await run('reverse',hill,{lado:'right',invertir:true});assert(Math.abs(rev.r.m2-a.r.m2)<.1);
 let flat=await run('flat',()=>100);assert(Math.abs(flat.r.m2-1e6)<500);assert(flat.r.relieve.alcanza_limite);
 let ridge=await run('narrow ridge',(_,y)=>100+Math.max(0,25-Math.abs(y-320))*.8);assert(ridge.r.m2>250000&&ridge.r.m2<350000);
 let mesa=await run('high flat plateau',(_,y)=>100+Math.min(30,Math.max(0,y-200)*.5));assert(mesa.r.m2<240000);
 let bend=await run('curved line flat',()=>100,{},line([[0,0],[200,100],[400,40],[650,100],[1000,0]]));
 let hairpin=await run('hairpin',()=>100,{distancia:500},line([[0,0],[1000,0],[1000,200],[0,200]]));assert(hairpin.r.m2<220000);assert(hairpin.r.relieve.celdas_lado_opuesto>0);
 let multi={type:'MultiLineString',coordinates:[line([[0,0],[500,0]]).coordinates,line([[700,0],[1000,0]]).coordinates]};
 let m=await run('multipart gap',()=>100,{distancia:500},multi);assert(Math.abs(m.r.m2-400000)<10000);assert(m.r.relieve.partes>=2);
 let sparse=await run('longitudinal grade', (x,y)=>100+x*.02+Math.max(0,y-400)*.7);
 let dense=await run('densified grade', (x,y)=>100+x*.02+Math.max(0,y-400)*.7,{},line(Array.from({length:51},(_,i)=>[i*20,0])));assert(Math.abs(sparse.r.m2-dense.r.m2)<150);
 let strict=await run('strict',hill,{continuidad:'estricto'});assert(strict.r.relieve.celdas_reparadas===0);
 // Quebrada angosta de fondo plano: el método de pendiente individual
 // abre una lengua de 60m entre laderas. Pie de monte debe interrumpirla.
 const ravine=(x,y)=>100+Math.min(40,Math.max(0,y-300)*.8)*Math.min(1,Math.max(0,Math.abs(x-500)-30)/30);
 const ravineNormal=await run('ravine legacy',ravine,{continuidad:'normal'});
 const ravinePie=await run('ravine footslope',ravine,{continuidad:'pie',anchoValle:100});
 assert(ravineNormal.r.relieve.alcance_observado_m>800);
 assert(ravinePie.r.relieve.alcance_observado_m<500);
 assert(ravinePie.r.relieve.celdas_quebradas+ravinePie.r.relieve.celdas_filtro_anchura>0);
 const plateauPie=await run('footslope flat valley',()=>100,{continuidad:'pie'});
 assert(Math.abs(plateauPie.r.m2-1e6)<500);
 const reversedPie=await run('footslope reverse',ravine,{continuidad:'pie',lado:'right',invertir:true});
 assert(Math.abs(reversedPie.r.m2-ravinePie.r.m2)<.1);
 // Flat valley with crops on BOTH banks. DGA line must prevent
 // connection to the far bank even though it has extensive crops.
 const refs=(f,rivers=[])=>({riegoFactory:async()=>({classAt:(lon,lat)=>f(...xy(lon,lat)),rivers:rivers.map(r=>({name:"Río de prueba",coordinates:r.map(p=>ll(...p))})),coverSource:"test",hydroSource:"test",pixelM:10})});
 const river=[[[ -100,500],[1100,500]]], cover=(x,y)=>y>530?5:y>160&&y<350?5:7;
 const integrated=await run('river stops other bank',()=>100,{continuidad:'riego',margenRio:20,margenCultivo:100},canal,refs(cover,river));
 assert(integrated.r.m2>380000&&integrated.r.m2<480000);
 assert(integrated.r.relieve.celdas_rio>0&&integrated.r.relieve.celdas_cultivo>0);
 const yMax=a=>Math.max(...a.mp.flat(2).map(p=>p[1]));
 assert(yMax(integrated)<490);
 const farmland=await run('crop guides exterior only',()=>100,{continuidad:'riego',margenCultivo:100},canal,refs((x,y)=>y>100&&y<300?5:7));
 assert(farmland.r.m2>350000&&farmland.r.m2<435000);
 assert(farmland.r.relieve.celdas_recorte_cultivo>0);
 assert(farmland.r.m2>2*200000*.9,'non-crop interior preserved');
 const noCrops=await run('no crop evidence, no invented border',()=>100,{continuidad:'riego'},canal,refs(()=>7));
 assert(Math.abs(noCrops.r.m2-1e6)<500);
 const ignoreCrops=await run('optional crop guide disabled',()=>100,{continuidad:'riego',usarCultivos:false},canal,refs((x,y)=>y>100&&y<300?5:7));
 assert(Math.abs(ignoreCrops.r.m2-1e6)<500);
 const water=await run('water barrier is never filled',()=>100,{continuidad:'riego'},canal,refs((x,y)=>Math.abs(y-450)<30?1:5));
 assert(water.r.m2<450000&&water.r.relieve.celdas_agua>0);
 const reversed=await run('integrated reverse',()=>100,{continuidad:'riego',lado:'right',invertir:true,margenRio:20,margenCultivo:100},canal,refs(cover,river));
 assert(Math.abs(reversed.r.m2-integrated.r.m2)<.1);
 // A DGA line ending within the corridor is not bypassable on the section
 // where it separates the canal from the opposite bank.
 const partial=await run('river endpoint cannot be bypassed by transverse ray',()=>100,{continuidad:'riego',usarCultivos:false},canal,refs(()=>7,[[[100,400],[900,400]]]));
 const reader=new jsts.io.GeoJSONReader(),g=reader.read(partial.r.geometry);
 assert(!g.covers(reader.read({type:"Point",coordinates:ll(500,700)})));
 // A low flat terrace beyond a finite mountain ridge must not be included
 // by going around the ends of the ridge. This is distinct from a narrow ravine.
 const ridgeEnds=(x,y)=>100+Math.max(0,35-Math.abs(y-320)*.65)*Math.min(1,Math.max(0,Math.min(x-150,850-x)/60));
 const behind=await run('transverse ridge with open ends',ridgeEnds,{continuidad:'pie',anchoValle:80});
 const behindPolygon=reader.read(behind.r.geometry);
 assert(!behindPolygon.covers(reader.read({type:"Point",coordinates:ll(500,700)})));
 assert(behindPolygon.covers(reader.read({type:"Point",coordinates:ll(500,180)})));
 assert(behind.r.relieve.celdas_perfil_transversal>0);
 // A gentle transverse grade below the permitted local height retains the valley.
 const gentle=await run('gentle rising valley', (x,y)=>100+x*.015+y*.01,{continuidad:'pie'});
 assert(gentle.r.zone===19&&gentle.r.epsg===32719);
 assert(gentle.r.m2>980000);
 // End cuts on a straight line and lateral inversion must be exact in UTM.
 for(const p of gentle.mp.flat(2)){assert(p[0]>=-.01&&p[0]<=1000.01);assert(p[1]>=-.01);}
 const opposite=await run('transverse ridge reversed',ridgeEnds,{continuidad:'pie',anchoValle:80,lado:'right',invertir:true});
 assert(Math.abs(opposite.r.m2-behind.r.m2)<.1);
 // Water without a DGA centerline is still a transverse barrier.
 const partialWater=await run('isolated water cannot be bypassed',()=>100,{continuidad:'riego',usarCultivos:false},canal,refs((x,y)=>x>150&&x<850&&Math.abs(y-420)<40?1:7));
 assert(!reader.read(partialWater.r.geometry).covers(reader.read({type:"Point",coordinates:ll(500,700)})));
 await assert.rejects(v2.generar(canal,{}, {samplerFactory:factory(()=>NaN)}),/sin datos/);
 let aborted=new AbortController();aborted.abort();await assert.rejects(v2.generar(canal,{}, {signal:aborted.signal,samplerFactory:factory(()=>100)}),{name:'AbortError'});
 console.log('REGRESSION OK');
})().catch(e=>{console.error(e);process.exitCode=1});

