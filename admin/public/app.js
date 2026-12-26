const $=s=>document.querySelector(s)
const icon=name=>'<i data-lucide="'+name+'"></i>'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const pages={home:['Обзор','layout-dashboard'],map:['Карта','map'],sites:['Площадки','layers'],review:['На проверке','clipboard-check'],users:['Пользователи','users'],history:['История','history'],settings:['Настройки','settings']}
let state,sites=[],page='home',filter='',search='',map,pins,source,osm,addresses,town,picking=false,timer
const color=n=>n<0?'var(--gray)':n===100?'var(--r)':n>=75?'var(--a)':'var(--g)'
const pct=p=>p.missing?-2:p.id?Math.floor(p.fuel_count*100/p.total_capacity):-1
const dist=(a,b)=>Math.hypot((a.lat-b.lat)*111300,(a.lon-b.lon)*58400)
const cache=new Map()
function address(p){
  const key=p.lat+','+p.lon
  if(!cache.has(key)){
    let near=150,name=p.lat.toFixed(5)+', '+p.lon.toFixed(5)
    for(const a of addresses){
      const d=dist(p,a)
      if(d<near){near=d;name=a.name}
    }
    cache.set(key,name)
  }
  return cache.get(key)
}
function toast(text){
  clearTimeout(timer);$('#toast').textContent=text;$('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,4000)
}
async function api(route,data){
  const r=await fetch('/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
  if(r.status===401){source?.close();$('#app').hidden=true;$('#login').hidden=false}
  if(!r.ok)throw Error(({400:'Проверьте введённые данные',401:'Проверьте логин и пароль',409:'Данные изменились или запись уже существует. Обновите список.',429:'Повторите через минуту'})[r.status]||'Сервер недоступен')
  return r.status===204?null:r.json()
}
function initMap(){
  map=L.map('map',{zoomControl:false,zoomSnap:0.25,preferCanvas:true,minZoom:12,maxZoom:18,maxBounds:[[58.31,97.29],[58.46,97.67]],attributionControl:false})
  L.control.zoom({position:'topright'}).addTo(map)
  L.control.attribution({prefix:false}).addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>').addTo(map)
  const draw=(key,fillColor,color,weight=0)=>{
    for(const pts of town[key])if(pts.length>1)(fillColor?L.polygon:L.polyline)(pts,{fillColor,color,weight,fillOpacity:1,interactive:false}).addTo(map)
  }
  draw('green','#cce6bc');draw('blocks','#f4f0e7')
  L.polygon(town.river,{stroke:false,fillColor:'#95cef2',fillOpacity:1,interactive:false}).addTo(map)
  draw('islands','#cee6b7');draw('streets',null,'#fff',2.6);draw('roads',null,'#ebcd8b',5);draw('roads',null,'#fff8dc',3)
  const houses=L.polygon(town.houses,{stroke:false,fillColor:'#dcd8cb',fillOpacity:0.8,interactive:false})
  const labels=L.layerGroup().addTo(map)
  function annotate(){
    labels.clearLayers()
    if(map.getZoom()>=14)houses.addTo(map);else houses.remove()
    const occupied=[]
    for(const [lat,lon,title] of [[58.391,97.455,'Ангара'],[58.375,97.456,'Богучаны'],...town.labels]){
      const pt=map.latLngToContainerPoint([lat,lon])
      if(occupied.some(o=>Math.abs(o.x-pt.x)<125&&Math.abs(o.y-pt.y)<44))continue
      occupied.push(pt)
      labels.addLayer(L.marker([lat,lon],{interactive:false,keyboard:false,zIndexOffset:-2000,icon:L.divIcon({className:'place',iconSize:[135,20],html:esc(title)})}))
    }
  }
  map.on('zoomend',annotate)
  pins=L.layerGroup().addTo(map)
  map.on('click',e=>{if(picking){picking=false;$('#map').style.cursor='';edit(e.latlng.lat,e.latlng.lng)}})
}
function showMap(reset){
  if(!map){initMap();reset=true}
  map.invalidateSize()
  if(reset)map.fitBounds([[58.368,97.358],[58.399,97.52]],{padding:[15,15]})
  const paint=()=>{
    pins.clearLayers()
    const taken=[]
    for(const p of sites){
      const pos=[p.lat,p.lon],v=pct(p),size=v<0?25:38
      let xy=pos,pt=map.latLngToContainerPoint(pos)
      if(v>=0){
        const start=pt
        for(let i=0;i<12&&taken.some(t=>pt.distanceTo(t)<44);i++){
          const angle=i*Math.PI/3
          const radius=46*(1+Math.floor(i/6))
          pt=start.add([radius*Math.cos(angle),radius*Math.sin(angle)])
        }
        if(pt!==start){
          xy=map.containerPointToLatLng(pt)
          pins.addLayer(L.polyline([pos,xy],{color:'#31594e',weight:1.6,dashArray:'3 3',interactive:false}))
        }
      }
      if(v<0&&map.getZoom()<17&&taken.some(t=>pt.distanceTo(t)<size+6))continue
      taken.push(pt)
      const html='<div class="mark" style="--c:'+color(v)+'"><b>'+(v===-2?'×':v<0?'?':v+'%')+'</b></div>'
      L.marker(xy,{title:address(p),icon:L.divIcon({className:v<0?'unknown':'known',html,iconSize:[size,size],iconAnchor:[size/2,size]})}).addTo(pins).on('click',()=>edit(...xy,p))
    }
  }
  if(showMap.paint)map.off('zoomend',showMap.paint);showMap.paint=paint;map.on('zoomend',paint);paint()
}
function table(list,hist=false){
  if(!list.length)return '<p class="pad">Нет записей</p>'
  return '<div class="table"><table><thead><tr><th>Площадка</th><th>Ориентир</th><th>Полных баков</th><th>Заполненность</th><th>'+(hist?'Событие · время':'')+'</th></tr></thead><tbody>'+list.map(p=>{
    const v=pct(p)
    return '<tr '+(hist?'':'data-i="'+sites.indexOf(p)+'" tabindex="0"')+'><td>'+(p.id?'№ '+p.id:'OSM')+'</td><td>'+esc(address(p))+'</td><td>'+(v<0?'—':p.fuel_count+' из '+p.total_capacity)+'</td><td>'+(v<0?v===-2?'Отсутствует':'На проверке':'<span class="bar"><i style="--c:'+color(v)+';width:'+v+'%"></i></span>'+v+'%')+'</td><td>'+(hist?esc(p.action)+' · '+new Date(p.time).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'Изменить ›')+'</td></tr>'
  }).join('')+'</tbody></table></div>'
}
function rows(){
 const list=sites.filter(p=> (page!=='review'||!p.id)&&(!filter||({full:pct(p)===100,known:p.id&&!p.missing,review:!p.id,missing:p.missing})[filter])&&
 (address(p)+' №'+(p.id||p.osm)).toLowerCase().replaceAll('ё','е').includes(search.toLowerCase().replaceAll('ё','е')))
 $('#rows').innerHTML=table(list)
 $('#number').textContent=list.length+' из '+sites.length
}
function render(reset=false){
 const active=sites.filter(p=>p.id&&!p.missing),n=active.length,unknown=sites.filter(p=>!p.id).length
 const red=active.filter(p=>pct(p)===100).length,low=active.filter(p=>pct(p)<75).length
 $('h1').textContent=pages[page][0]
 $('nav').innerHTML=Object.entries(pages).slice(0,-1).filter(([id])=>id!=='users'||state.name==='admin').map(([id,[title,i]])=>'<button data-page="'+id+'">'+icon(i)+title+(id==='review'?'<small>'+unknown+'</small>':'')+'</button>').join('')
 document.querySelectorAll('aside [data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page))
 $('#user').textContent=state.name;$('#avatar').textContent=state.name[0].toUpperCase()
 $('#sync').innerHTML=icon('refresh-cw')+(state.online?'На связи':'Нет связи')
 $('#sync').title='Обновить данные'
 $('#add').disabled=!state.online
 const home=page==='home'
 $('#stats').hidden=!home;$('#chart').hidden=!home;$('#middle').hidden=!home&&page!=='map'
 $('#middle').classList.toggle('large',!home)
 $('#expand').innerHTML=icon(home?'maximize-2':'minimize-2')
 $('#expand').dataset.page=home?'map':'home'
 if(home){
 $('#stats').innerHTML=[['Всего площадок',sites.length,'layers','g',''],['Проверено',n,'circle-check','g','known'],['На проверке',unknown,'clock','a','review'],['Полные',red,'trash-2','r','full']].map(([title,num,i,c,f])=>'<button data-filter="'+f+'" style="--c:var(--'+c+')">'+icon(i)+'<span>'+title+'<b>'+num+'</b></span></button>').join('')
 const x=100*low/n,y=100*(n-red)/n
 $('#chart').innerHTML='<h2>Заполненность</h2><div class="ring" style="background:'+(n?'conic-gradient(var(--g) '+x+'%,var(--a) 0 '+y+'%,var(--r) 0)':'#edf2ef')+'"><div><b>'+n+'</b>проверено</div></div><div class="legend">'+['До 75%','75–99%','Полные'].map((s,i)=>'<div class="row"><span class="dot" style="--c:var(--'+['g','a','r'][i]+')"></span>'+s+'<b>'+[low,n-low-red,red][i]+'</b></div>').join('')+'</div>'
 }
 const d=$('#detail')
 if(home||page==='map')showMap(reset)
 if(home||page==='history')d.innerHTML='<section class="card"><div class="head"><h2>'+(home?'Последние изменения':'Журнал панели')+'</h2>'+(home?'<button data-page="history">Вся история →</button>':'')+'</div>'+table(home?state.history.slice(0,4):state.history,true)+'</section>'
 else if(page==='sites'||page==='review'){
   if(reset||!$('#rows')){
    d.innerHTML='<section class="card"><div class="filters"><input id="search" placeholder="Ориентир или номер площадки"><select id="filter"><option value="">Все статусы</option><option value="known">Проверено</option><option value="full">Полные</option><option value="review">На проверке</option><option value="missing">Отсутствуют</option></select><span id="number"></span></div><div id="rows"></div></section>'
    $('#filter').hidden=page==='review';$('#filter').value=filter
    $('#filter').onchange=e=>{filter=e.target.value;rows()}
    $('#search').oninput=e=>{search=e.target.value;rows()}
   }
   rows()
 }else if(page==='map') d.innerHTML='<p>Нажмите на метку для редактирования. Адреса обозначают ближайший дом.</p>'
 else if(reset||!$('#account'))account()
 lucide.createIcons()
}
function account(){
 const manage=page==='users'
 $('#detail').innerHTML='<section class="card pad settings"><h2>'+(manage?'Администраторы сайта':'Смена пароля')+'</h2>'+(manage?'<p>Управление аккаунтами доступно только admin. Остальные могут редактировать площадки.</p>'+state.users.map(u=>'<div class="row">'+esc(u)+(u!==state.name&&u!=='admin'?'<button data-remove="'+esc(u)+'">Отозвать доступ</button>':'')+'</div>').join(''):'<p>Текущий логин — '+esc(state.name)+'</p>')+'<form id="account">'+(manage?'<label>Новый логин<input name="name" required minlength="3" maxlength="32"></label>':'')+'<label>Новый пароль<input required name="key" type="password" autocomplete="new-password" minlength="12" placeholder="Не менее 12 символов"></label><button class="primary">'+(manage?'Добавить администратора':'Изменить пароль')+'</button></form></section>'
 $('#account').onsubmit=async e=>{
  e.preventDefault()
  const data=Object.fromEntries(new FormData(e.target))
  if(!manage)data.name=state.name
  if(manage&&state.users.includes(data.name))return toast('Логин уже занят')
  try{await api('account',data);await refresh();account();toast('Сохранено')}catch(err){toast(err.message)}
 }
}
function edit(lat,lon,p={}){
 const f=$('#site')
 $('#site h2').textContent=p.id?'Площадка № '+p.id:p.osm?'Проверка площадки':'Новая площадка'
 $('#fields').innerHTML='<p>Ориентир · '+esc(address({lat,lon}))+'</p><p>'+lat.toFixed(6)+', '+lon.toFixed(6)+'</p><label>Всего баков<input type="number" name="capacity" min="1" max="2147483647" required value="'+(p.total_capacity||'')+'"></label><label>Полных баков<input name="full" type="number" min="0" required value="'+(p.total_capacity?p.fuel_count:'')+'" '+(p.total_capacity?'readonly':'')+'></label>'+(p.total_capacity?'<p>Заполненность меняется на месте в приложении.</p>':'')+(p.id||p.osm?'<label><input type="checkbox" name="missing" '+(p.missing?'checked':'')+'> Площадка отсутствует</label>':'')
 const {capacity,full,missing}=f.elements
 function toggle(){capacity.disabled=full.disabled=!!missing?.checked}
 if(missing)missing.onchange=toggle
 toggle()
 $('#site .error').textContent=''
 f.onsubmit=async e=>{
  e.preventDefault()
  const absent=!!missing?.checked
  const body={lat,lon,id:p.id,revision:p.revision||0,total_capacity:absent?p.total_capacity||0:+capacity.value,fuel_count:absent?p.fuel_count||0:+full.value,missing:absent}
  if(body.fuel_count>body.total_capacity){$('#site .error').textContent='Полных баков больше, чем всего';return}
  $('#site .primary').disabled=true
  try{await api('site',body);$('dialog').close();await refresh();toast('Площадка сохранена на риге')}
  catch(err){$('#site .error').textContent=err.message}
  finally{$('#site .primary').disabled=false}
 }
 $('dialog').showModal()
}
function go(id,f=''){
 picking=false;$('#map').style.cursor=''
 page=id;filter=f;search='';render(true);window.scrollTo(0,0)
}
document.onclick=async e=>{
 const b=e.target.closest('button,tr[data-i]')
 if(!b)return
 const d=b.dataset
 if(d.page)go(d.page)
 if('filter'in d)go('sites',d.filter)
 if(d.i){const p=sites[d.i];edit(p.lat,p.lon,p)}
 if(d.remove&&confirm('Отозвать доступ у '+d.remove+'?')){
   try{await api('account',{name:d.remove,remove:true});await refresh();account()}catch(err){toast(err.message)}
 }
}
document.onkeydown=e=>{
 if(e.key==='Enter'&&e.target.matches('tr[data-i]'))e.target.click()
 if(e.key==='Escape'&&picking)go('map')
}
$('#add').onclick=()=>{go('map');picking=true;$('#map').style.cursor='crosshair';toast('Укажите место на карте · Esc для отмены')}
$('#close').onclick=()=>$('dialog').close()
$('#logout').onclick=async()=>{await api('logout',{});location.reload()}
$('#sync').onclick=()=>refresh(true).catch(e=>toast(e.message))
async function refresh(force=false){
 state=await api('state'+(force?'?refresh=1':''))
 sites=[...state.points,...osm.filter(p=>!state.points.some(q=>dist(p,q)<1))]
 render()
}
async function start(){
 await api('state')
 const get=async path=>(await fetch(path)).json()
 town=await get('town.json')
 osm=(await get('boguchany.geojson')).features.map(f=>({lat:f.geometry.coordinates[1],lon:f.geometry.coordinates[0],osm:f.properties.osm}))
 addresses=(await (await fetch('addresses.tsv')).text()).trim().split('\n').slice(1).map(line=>{
   const [lat,lon,name]=line.split('\t');return {lat:+lat,lon:+lon,name}
 })
 $('#login').hidden=true;$('#app').hidden=false
 await refresh()
 source=new EventSource('/api/events')
 source.onmessage=()=>refresh().catch(e=>toast(e.message))
 source.onerror=()=>{if(source.readyState===EventSource.CLOSED)refresh().catch(()=>{})}
 source.onopen=()=>refresh().catch(e=>toast(e.message))
}
$('#login').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',Object.fromEntries(new FormData(e.target)));e.target.reset();await start()}
 catch(err){$('#login .error').textContent=err.message}
}
lucide.createIcons()
start().catch(err=>{if($('#login').hidden)toast(err.message)})
