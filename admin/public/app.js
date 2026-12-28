const $=s=>document.querySelector(s)
const icon=name=>'<i data-lucide="'+name+'"></i>'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const pages={home:['Обзор','layout-dashboard'],map:['Карта','map'],dispatch:['Вывоз','truck'],sites:['Площадки','layers'],review:['На проверке','clipboard-check'],trust:['Доверие','shield-check'],residents:['Жители','users'],users:['Администраторы','user-cog'],history:['История','history'],settings:['Настройки','settings']}
let state,sites=[],page='home',filter='',search='',map,pins,source,osm,addresses,town,picking=false,timer
let beta=location.search==='?beta'
const color=n=>n<0?'var(--gray)':n===100?'var(--r)':n>=75?'var(--orange)':n>=50?'var(--yellow)':'var(--g)'
const pct=p=>p.missing?-2:p.id&&p.full_count!=null?Math.floor(p.full_count*100/p.total_capacity):-1
const siteStatus=p=>p.missing?'Площадка отсутствует':!p.id?'На проверке':
  ({high:'Подтверждено жителями',pending:'Одна отметка',conflict:'Отметки расходятся',
  partial:'Частичный вывоз',collected:'Вывоз подтверждён',stale:'Данные устарели'})[p.confidence]||'Заполненность неизвестна'
const badgeIcon={
 high:'<path d="m4 12 5 5 11-11"/>',
 conflict:'<path d="M12 7v6m0 4v.2"/><path d="M12 2 1 21h22Z"/>',
 collected:'<path d="M2 5h12v12H2zM14 9h4l4 5v3h-8"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="19" r="2"/>',
 stale:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
}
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
  if(beta && !['login','logout'].includes(route)){
    if(data)throw Error('Бета-тест доступен только для просмотра')
    route='beta/'+route.replace(/^residents/,'admin/trust/residents')
  }
  const r=await fetch('/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
  if(r.status===401){clearInterval(window.betaTimer);document.querySelectorAll('dialog[open]').forEach(d=>d.close());source?.close();$('#app').hidden=true;$('#login').hidden=false}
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
  if(!map){
    initMap()
    reset=true
    const key=document.createElement('div')
    key.className='map-key'
    key.innerHTML='<span>✓ Подтверждено</span><span>◌ Одна отметка</span><span>⚠ Расхождение</span><span>◷ Устарело</span><span>🚛 Вывоз</span><span>? Нет данных</span><span>× Отсутствует</span>'
    $('#map').after(key)
  }
  map.invalidateSize()
  if(reset)map.fitBounds([[58.368,97.358],[58.399,97.52]],{padding:[15,15]})
  const paint=()=>{
    pins.clearLayers()
    const taken=[]
    for(const p of sites){
      const pos=[p.lat,p.lon],v=pct(p),size=v<0&&!p.id?25:44
      let xy=pos,pt=map.latLngToContainerPoint(pos)
      if(p.id){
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
      if(!p.id&&map.getZoom()<17&&taken.some(t=>pt.distanceTo(t)<size+6))continue
      taken.push(pt)
      const status=p.missing?'missing':p.confidence
      const fill=status==='stale'?-1:v
      const badge=Object.hasOwn(badgeIcon,status)?`<span class="pin-sign ${status}"><svg viewBox="0 0 24 24">${badgeIcon[status]}</svg></span>`:''
      const outline=status==='pending'?'pending':status==='high'?'high':''
      const html=`<div class="mark ${outline}" style="--c:${color(fill)};--text:${fill>=50&&fill<100?'#352408':'white'}"><b>${v===-2?'×':v<0?'?':v+'%'}</b></div>${badge}`
      const title=[address(p),v>=0?v+'%':'',siteStatus(p)].filter(Boolean).join(' · ')
      L.marker(xy,{title,alt:title,icon:L.divIcon({className:size===25?'unknown':'known',html,iconSize:[size,size],iconAnchor:[size/2,size]})}).addTo(pins).on('click',()=>edit(...xy,p))
    }
  }
  if(showMap.paint)map.off('zoomend',showMap.paint);showMap.paint=paint;map.on('zoomend',paint);paint()
}
function table(list,hist=false){
  if(!list.length)return '<p class="pad">Нет записей</p>'
  return '<div class="table"><table><thead><tr><th>Площадка</th><th>Ориентир</th><th>Полных баков</th><th>Заполненность</th><th>'+(hist?'Событие · время':'')+'</th></tr></thead><tbody>'+list.map(p=>{
    const v=pct(p)
    return '<tr '+(hist?'':'data-i="'+sites.indexOf(p)+'" tabindex="0"')+'><td>'+(p.id?'№ '+p.id:'OSM')+'</td><td>'+esc(address(p))+'</td><td>'+(v<0?'—':p.full_count+' из '+p.total_capacity)+'</td><td>'+(v<0?v===-2?'Отсутствует':p.confidence==='stale'?'Данные устарели':p.id?'Нет данных':'На проверке':'<span class="bar"><i style="--c:'+color(v)+';width:'+v+'%"></i></span>'+v+'%')+'</td><td>'+(hist?esc(p.action)+' · '+new Date(p.time).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):beta?'Просмотр':'Изменить ›')+'</td></tr>'
  }).join('')+'</tbody></table></div>'
}
function rows(){
 const list=sites.filter(p=> (page!=='review'||!p.id)&&(!filter||({full:pct(p)===100,known:p.id&&!p.missing,review:!p.id,missing:p.missing})[filter])&&
 (address(p)+' №'+(p.id||p.osm)).toLowerCase().replaceAll('ё','е').includes(search.toLowerCase().replaceAll('ё','е')))
 $('#rows').innerHTML=table(list)
 $('#number').textContent=list.length+' из '+sites.length
}
let refreshFailed=false
function dispatchPanel(active){
 if(refreshFailed || (!beta && (!state.online || source?.readyState!==EventSource.OPEN)))
   return '<section class="card pad">Нет связи. Рекомендации появятся после синхронизации.</section>'
 if(!active.length)return '<section class="card pad">Пока нет проверенных площадок для вывоза.</section>'
 const groups=new Map(Object.entries({
   route:'Включить в рейс',consider:'Рассмотреть вывоз',clarify:'Уточнить',
   refresh:'Запросить обновление',recheck:'Проверить заново',space:'Есть свободные баки'
 }).map(([key,title])=>[key,{title,points:[]}]))
 const status={partial:'Частичный вывоз',collected:'Полный вывоз подтверждён',pending:'Одна отметка',conflict:'Отметки расходятся',stale:'Данные устарели'}
 for(const p of active){
   const group=groups.get(p.dispatch)??groups.get('recheck')
   group.points.push(p)
 }
 function row(p){
   const time=p.updatedAt?new Date(p.updatedAt).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'—'
   const issue={access:'Нет подъезда',damage:'Повреждение бака',truck:'Поломка машины',other:'Другая причина'}[p.collection_issue]
   const detail=issue?'Вывоз не выполнен · '+issue:p.confidence==='high'?'Совпавших отметок: '+p.support:
     p.updatedAt?status[p.confidence]:p.data_source==='legacy'?'Старые данные':p.data_source==='manual'?'Внесено вручную':'Нет отметок'
   return `<tr><td>№ ${p.id}</td><td>${esc(address(p))}</td><td>${p.full_count??'—'} из ${p.total_capacity}</td>
     <td>${time}</td><td>${esc(detail)}${Number.isFinite(p.freshnessPercent)?' · Свежесть: '+p.freshnessPercent+'%':''}</td></tr>`
 }
 const sections=[...groups.values()].map(({title,points},index)=>{
   if(!points.length)return ''
   points.sort((a,b)=>b.full_count/b.total_capacity-a.full_count/a.total_capacity || b.updatedAt-a.updatedAt || a.id-b.id)
   return `<tbody><tr><th colspan="5" scope="rowgroup" ${index===0?'data-priority':''}>${title} · ${points.length}</th></tr>
     ${points.map(row).join('')}</tbody>`
 })
 return `<section class="card dispatch"><div class="head"><h2>К вывозу · ${groups.get('route').points.length}</h2>
   <span>В рейс рекомендуются полные площадки с подтверждёнными данными и свежестью от 75%</span></div>
   <div class="table"><table><thead><tr><th>Площадка</th><th>Ориентир</th><th>Полных баков</th>
   <th>Последняя отметка</th><th>Достоверность</th></tr></thead>${sections.join('')}</table></div></section>`
}
function render(reset=false){
 if(['trust','residents','users'].includes(page)&&state.name!=='admin')page='home'
 const active=sites.filter(p=>p.id&&!p.missing),n=active.length,unknown=sites.filter(p=>!p.id).length
 const red=active.filter(p=>pct(p)===100).length,low=active.filter(p=>pct(p)>=0&&pct(p)<50).length,mid=active.filter(p=>pct(p)>=50&&pct(p)<75).length,measured=active.filter(p=>pct(p)>=0).length
 if(!$('#database')){
   const select=document.createElement('select')
   select.id='database'
   select.setAttribute('aria-label','База данных')
   select.innerHTML='<option value="main">Основная база</option><option value="beta">Бета-тест · просмотр</option>'
   select.onchange=()=>location.assign(select.value==='beta'?'/?beta':'/')
   $('#sync').before(select)
 }
 $('#database').hidden=!state.betaAvailable
 $('#database').value=beta?'beta':'main'
 $('#add').hidden=beta
 $('[data-page="settings"]').hidden=beta
 $('h1').textContent=pages[page][0]
 $('nav').innerHTML=Object.entries(pages).slice(0,-1).filter(([id])=>!beta||!['users','trust'].includes(id)).filter(([id])=>!['users','trust','residents'].includes(id)||state.name==='admin').map(([id,[title,i]])=>'<button data-page="'+id+'">'+icon(i)+title+(id==='review'?'<small>'+unknown+'</small>':'')+'</button>').join('')
 document.querySelectorAll('aside [data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page))
 $('#user').textContent=state.name;$('#avatar').textContent=state.name[0].toUpperCase()
 const synced=state.last?new Date(state.last).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):''
 const connected=state.online&&!refreshFailed&&(!source||source.readyState===EventSource.OPEN)
 $('#sync').innerHTML=icon('refresh-cw')+(beta?'Обновить':connected?'На связи':'Нет связи')+(synced?' · '+synced:'')
 $('#sync').title='Обновить данные'
 $('#add').disabled=!state.online
 const home=page==='home'
 $('#stats').hidden=!home;$('#chart').hidden=!home;$('#middle').hidden=!home&&page!=='map'
 $('#middle').classList.toggle('large',!home)
 $('#expand').innerHTML=icon(home?'maximize-2':'minimize-2')
 $('#expand').dataset.page=home?'map':'home'
 if(home){
 $('#stats').innerHTML=[['Всего площадок',sites.length,'layers','g',''],['Проверено',n,'circle-check','g','known'],['На проверке',unknown,'clock','a','review'],['Полные',red,'trash-2','r','full']].map(([title,num,i,c,f])=>'<button data-filter="'+f+'" style="--c:var(--'+c+')">'+icon(i)+'<span>'+title+'<b>'+num+'</b></span></button>').join('')
 const x=100*low/(measured||1),z=100*(low+mid)/(measured||1),y=100*(measured-red)/(measured||1)
 $('#chart').innerHTML='<h2>Заполненность</h2><div class="ring" style="background:'+(measured?'conic-gradient(var(--g) '+x+'%,var(--yellow) 0 '+z+'%,var(--orange) 0 '+y+'%,var(--r) 0)':'#edf2ef')+'"><div><b>'+measured+'</b>с данными</div></div><div class="legend">'+['0–49%','50–74%','75–99%','Полные'].map((s,i)=>'<div class="row"><span class="dot" style="--c:var(--'+['g','yellow','orange','r'][i]+')"></span>'+s+'<b>'+[low,mid,measured-low-mid-red,red][i]+'</b></div>').join('')+'</div>'
 }
 const d=$('#detail')
 if(home||page==='map')showMap(reset)
 if(home||page==='history')d.innerHTML='<section class="card"><div class="head"><h2>'+(beta?'Отметки жителей':home?'Последние изменения':'Журнал панели')+'</h2>'+(home?'<button data-page="history">Вся история →</button>':'')+'</div>'+table(home?state.history.slice(0,4):state.history,true)+'</section>'
 else if(page==='dispatch')d.innerHTML=dispatchPanel(active)
 else if(page==='sites'||page==='review'){
   if(reset||!$('#rows')){
    d.innerHTML='<section class="card"><div class="filters"><input id="search" placeholder="Ориентир или номер площадки"><select id="filter"><option value="">Все статусы</option><option value="known">Проверено</option><option value="full">Полные</option><option value="review">На проверке</option><option value="missing">Отсутствуют</option></select><span id="number"></span></div><div id="rows"></div></section>'
    $('#filter').hidden=page==='review';$('#filter').value=filter
    $('#filter').onchange=e=>{filter=e.target.value;rows()}
    $('#search').oninput=e=>{search=e.target.value;rows()}
   }
   rows()
 }else if(page==='map') d.innerHTML='<p>'+(beta?'Тестовая карта доступна только для просмотра.':'Нажмите на метку для редактирования.')+' Адреса обозначают ближайший дом.</p>'
 else if(page==='residents')residentsPanel(d,reset)
 else if(page==='trust')trustPanel(d,reset)
 else if(reset||!$('#account'))account()
 lucide.createIcons()
}
async function agingSettings(){
 const section=document.createElement('section')
 section.className='card pad settings'
 section.innerHTML='<h2>Устаревание данных</h2><p>Загрузка…</p>'
 $('#detail').append(section)
 try{
   const {steps}=await api('aging')
   section.innerHTML=`<h2>Устаревание данных</h2>
     <p>Укажите возраст отметки в минутах от момента отправки и долю исходного веса. После последней границы отметка останется только в истории.</p>
     <form><div class="aging-grid"><b>До, минут</b><b>Вес, %</b>`+
     steps.map(([minutes,weight],i)=>`
       <input aria-label="Граница ${i+1}, минут" type="number" required min="1" max="10080" value="${Number(minutes)}">
       <input aria-label="Вес ${i+1}, процентов" type="number" required min="1" max="100" value="${Number(weight)}">`).join('')+
     `</div><p>После первого интервала житель может повторить ту же отметку. Изменения применяются и к уже полученным данным.</p>
      <button class="primary">Сохранить интервалы</button></form>`
   section.querySelector('form').onsubmit=async e=>{
     e.preventDefault()
     const inputs=section.querySelectorAll('input')
     const next=steps.map((_,i)=>[inputs[2*i].valueAsNumber,inputs[2*i+1].valueAsNumber])
     if(next.some(([m,w],i)=>i&&(m<=next[i-1][0]||w>next[i-1][1])))
       return toast('Границы должны расти, а вес не должен увеличиваться')
     const button=section.querySelector('button')
     button.disabled=true
     try{
       await api('aging',{steps:next})
       toast('Интервалы сохранены')
       await refresh()
     }catch(err){toast(err.message)}
     finally{button.disabled=false}
   }
 }catch(err){section.querySelector('p').textContent=err.message}
}
function account(){
 const manage=page==='users'
 $('#detail').innerHTML='<section class="card pad settings"><h2>'+(manage?'Администраторы сайта':'Смена пароля')+'</h2>'+(manage?'<p>Управление аккаунтами доступно только admin. Остальные могут редактировать площадки.</p>'+state.users.map(u=>'<div class="row">'+esc(u)+(u!==state.name&&u!=='admin'?'<button data-remove="'+esc(u)+'">Отозвать доступ</button>':'')+'</div>').join(''):'<p>Текущий логин — '+esc(state.name)+'</p>')+'<form id="account">'+(manage?'<label>Новый логин<input name="name" required minlength="3" maxlength="32"></label>':'')+'<label>Новый пароль<input required name="key" type="password" autocomplete="new-password" minlength="12" placeholder="Не менее 12 символов"></label><button class="primary">'+(manage?'Добавить администратора':'Изменить пароль')+'</button></form></section>'
 if(!manage&&!beta&&state.name==='admin')agingSettings()
 $('#account').onsubmit=async e=>{
  e.preventDefault()
  const data=Object.fromEntries(new FormData(e.target))
  if(!manage)data.name=state.name
  if(manage&&state.users.includes(data.name))return toast('Логин уже занят')
  try{await api('account',data);await refresh();account();toast('Сохранено')}catch(err){toast(err.message)}
 }
}
function edit(lat,lon,p={}){
 if(beta)return toast(address({lat,lon})+' · Только просмотр')
 const f=$('#site')
 $('#site h2').textContent=p.id?'Площадка № '+p.id:p.osm?'Проверка площадки':'Новая площадка'
 $('#fields').innerHTML='<p>Ориентир · '+esc(address({lat,lon}))+'</p><p>'+lat.toFixed(6)+', '+lon.toFixed(6)+'</p><label>Всего баков<input type="number" name="capacity" min="1" max="2147483647" required value="'+(p.total_capacity||'')+'"></label><label>Полных баков<input name="full" type="number" min="0" placeholder="Неизвестно" value="'+(p.full_count??'')+'" '+(p.total_capacity?'readonly':'')+'></label>'+(p.total_capacity?'<p>Заполненность меняется на месте в приложении.</p>':'')+(p.id||p.osm?'<label><input type="checkbox" name="missing" '+(p.missing?'checked':'')+'> Площадка отсутствует</label>':'')
 if(p.id&&!p.missing){
   const value=pct(p)
   const panel=document.createElement('div')
   panel.className='site-summary'
   const ago=p.updatedAt?new Date(p.updatedAt).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):''
   panel.innerHTML=`<b>${value>=0?p.full_count+' из '+p.total_capacity+' · '+value+'%':'Баков: '+p.total_capacity}</b>
    <div class="site-bar"><i style="width:${Math.max(value,0)}%;background:${color(value)}"></i></div>
    <strong>${siteStatus(p)}</strong>${p.support?' · Поддержали: '+p.support:''}${ago?' · '+esc(ago):''}`
   $('#fields').prepend(panel)
   const info=document.createElement('p')
   const last=p.last_collection_at?new Date(p.last_collection_at).toLocaleString('ru-RU'):'нет данных'
   info.textContent='Последний вывоз: '+last+' · Наблюдений: '+(p.report_count??0)
   $('#fields').append(info)
   if(state.name==='admin'){
     const label=document.createElement('label')
     label.textContent='Полных баков до вывоза по данным водителя'
     const count=document.createElement('input')
     count.type='number'
     count.min='0'
     count.max=String(p.total_capacity)
     count.placeholder='Не сообщено · без начисления доверия'
     label.append(count)
     $('#fields').append(label)
     const button=document.createElement('button')
     button.type='button'
     button.textContent='Зафиксировать полный вывоз'
     button.onclick=async()=>{
       if(!count.reportValidity())return
       const before_count=count.value===''?null:count.valueAsNumber
       const detail=before_count===null?'Без начисления доверия.':'До вывоза полных баков: '+before_count+'. Совпавшие отметки получат до 3 баллов доверия.'
       if(!confirm('Водитель подтвердил полный вывоз с площадки №'+p.id+'? '+detail+' Начнётся новый цикл, заполненность станет 0 из '+p.total_capacity+'.'))return
       button.disabled=true
       try{
         await api('collection',{id:p.id,revision:p.revision??0,before_count})
         $('dialog').close()
         await refresh()
         toast('Полный вывоз зарегистрирован')
       }catch(err){$('#site .error').textContent=err.message}
       finally{button.disabled=false}
     }
     $('#fields').append(button)
   }
 }
 const {capacity,full,missing}=f.elements
 function toggle(){capacity.disabled=full.disabled=!!missing?.checked}
 if(missing)missing.onchange=toggle
 toggle()
 $('#site .error').textContent=''
 f.onsubmit=async e=>{
  e.preventDefault()
  const absent=!!missing?.checked
  const body={lat,lon,id:p.id,revision:p.revision||0,total_capacity:absent?p.total_capacity||0:+capacity.value,full_count:absent?p.full_count??null:full.value===''?null:+full.value,missing:absent}
  if(body.full_count>body.total_capacity){$('#site .error').textContent='Полных баков больше, чем всего';return}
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
$('#logout').onclick=async()=>{await api('logout',{});location.assign('/')}
$('#sync').onclick=()=>refresh(true).catch(e=>toast(e.message))
let readVersion=0
function showState(){
 for(const p of [...state.points,...(state.history||[])])
   if(!Object.hasOwn(p,'full_count'))p.full_count=p.fuel_count
 sites=[...state.points,...osm.filter(p=>!state.points.some(q=>dist(p,q)<1))]
 render()
}
async function refresh(force=false){
 const version=++readVersion
 try{
   const next=await api('state'+(force?'?refresh=1':''))
   if(version!==readVersion)return
   state=next
   refreshFailed=false
 }catch(error){
   if(version!==readVersion)return
   refreshFailed=true
   if(state)render()
   throw error
 }
 showState()
}
async function apiMainState(){
 const r=await fetch('/api/state')
 if(r.status===401){$('#login').hidden=false;throw Error('Войдите в панель')}
 if(!r.ok)throw Error('Панель недоступна')
 return r.json()
}
async function start(){
 if(!beta)await api('state')
 if(beta){
   const main=await apiMainState()
   if(!main.betaAvailable){location.replace('/');return}
   page='residents'
 }
 const get=async path=>(await fetch(path)).json()
 town=await get('town.json')
 osm=(await get('boguchany.geojson')).features.map(f=>({lat:f.geometry.coordinates[1],lon:f.geometry.coordinates[0],osm:f.properties.osm}))
 addresses=(await (await fetch('addresses.tsv')).text()).trim().split('\n').slice(1).map(line=>{
   const [lat,lon,name]=line.split('\t');return {lat:+lat,lon:+lon,name}
 })
 $('#login').hidden=true;$('#app').hidden=false
 await refresh()
 if(beta){
   clearInterval(window.betaTimer)
   window.betaTimer=setInterval(()=>refresh().catch(e=>toast(e.message)),15000)
   return
 }
 source=new EventSource('/api/events')
 source.onmessage=event=>{
   if(event.data!=='sync'){
     const update=JSON.parse(event.data)
     if(update.sequence===state.sequence+1 && state.online&&!refreshFailed){
       readVersion++
       const index=state.points.findIndex(p=>p.id===update.point.id)
       if(index<0)state.points.push(update.point)
       else state.points[index]=update.point
       state.history=[...update.records,...state.history].slice(0,1000)
       state.sequence=update.sequence
       state.last=update.last
       showState()
       return
     }
   }
   refresh().catch(e=>toast(e.message))
 }
 source.onerror=()=>{
   render()
   if(source.readyState===EventSource.CLOSED)refresh().catch(()=>{})
 }
 source.onopen=()=>refresh().catch(e=>toast(e.message))
}
$('#login').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',Object.fromEntries(new FormData(e.target)));e.target.reset();await start()}
 catch(err){$('#login .error').textContent=err.message}
}
lucide.createIcons()
start().catch(err=>{if($('#login').hidden)toast(err.message)})

function trustPanel(root,reset){
 if(state.name!=='admin'){go('home');return}
 if(!reset && $('#trust-list')){ $('#trust-list').reload();return }
 root.innerHTML=`<section class="card"><div class="filters trust-tools">
  <select aria-label="Раздел доверия" id="trust-tab">
   <option value="pending">Без решения</option><option value="all">Все отметки</option>
   <option value="issues">Проблемы площадок</option><option value="flags">Подозрительная активность</option><option value="events">Изменения доверия</option>
  </select><input type="search" maxlength="254" aria-label="Поиск по отметкам" placeholder="Почта, имя или № площадки" id="trust-search">
 </div><div id="trust-list"></div>
 <div class="filters"><button id="prev">← Назад</button><span id="range"></span><button id="next">Далее →</button></div></section>`
 const list=$('#trust-list'),tab=$('#trust-tab'),query=$('#trust-search')
 const labels={damage:'Повреждены баки',overflow:'Мусор вокруг площадки',access:'Нет подъезда',
  position:'Неверное место на карте',capacity:'Неверное количество баков',missing:'Площадка отсутствует',
  manual:'Корректировка администратором',staff:'Подтверждено сотрудником',false_report:'Ложная отметка',abuse:'Систематический обман',
  verified:'Подтверждение почты',peer:'Совпадение отметок',driver:'Подтверждено водителем до вывоза',rate:'Более 6 отметок в минуту'}
 const amounts={staff:'+5',false_report:'−5',abuse:'−20'}
 let offset=0,seq=0,wait
 async function load(){
  const ticket=++seq
  try{
   const {rows,more}=await api('trust?'+new URLSearchParams({tab:tab.value,q:query.value,offset}))
   if(ticket!==seq||!list.isConnected)return
   if(!rows.length&&offset){offset-=25;return load()}
   $('#prev').disabled=!offset
   $('#next').disabled=!more
   $('#range').textContent=rows.length?(offset+1)+'–'+(offset+rows.length):'0'
   const reports=['pending','all'].includes(tab.value)
   const heads=['Дата и время','Житель','Доверие','Площадка',...(reports?['Полных баков','Решение']:['Событие'])]
   list.innerHTML=rows.length?'<div class="table"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody></tbody></table></div>':'<p class="pad">Записей нет</p>'
   for(const r of rows){
    const tr=list.querySelector('tbody').insertRow()
    const cell=value=>{const td=tr.insertCell();td.textContent=value;return td}
    cell(new Date(r.time).toLocaleString('ru-RU'))
    const person=cell(r.name||'Участник')
    const email=document.createElement('small')
    email.textContent=r.email
    person.append(email)
    cell(r.trust+' / 100')
    cell(r.site?'№ '+r.site:'—')
    if(!reports){
      cell((labels[r.reason]||r.reason)+(r.delta==null?'':' · '+(r.delta>0?'+':'')+r.delta)+(r.report?' · Отметка №'+r.report:''))
      continue
    }
    const reportCell=cell((r.beforeCount??'?')+' → '+r.afterCount)
    if(r.weight!=null){
      const base=document.createElement('small')
      base.textContent='Исходный вес ×'+r.weight.toLocaleString('ru-RU')
      reportCell.append(base)
    }
    const action=cell(r.verdict?labels[r.verdict]:'')
    if(r.verdict)continue
    const btn=document.createElement('button')
    btn.className='primary'
    btn.textContent='Проверить'
    action.append(btn)
    btn.onclick=()=>{
      const dialog=document.createElement('dialog')
      dialog.innerHTML=`<form class="pad"><h2>Отметка №${r.id}</h2>
       <p>${esc(r.email)} · Доверие ${r.trust}/100</p>
       <p>Площадка №${r.site} · Полных баков ${r.beforeCount??'?'} → ${r.afterCount}</p>
       <p>${new Date(r.time).toLocaleString('ru-RU')}</p>
       <label>Решение<select required><option value="">Выберите решение</option>${Object.keys(amounts).map(k=>'<option value="'+k+'">'+labels[k]+' ('+amounts[k]+')</option>').join('')}</select></label>
       <p>Решение нельзя изменить. Для штрафа нужны доказательства. Расхождения в показаниях недостаточно.</p>
       <div class="row"><button type="button">Отмена</button><button class="primary">Применить решение</button></div></form>`
      document.body.append(dialog)
      dialog.onclose=()=>dialog.remove()
      dialog.querySelector('button').onclick=()=>dialog.close()
      dialog.querySelector('form').onsubmit=async e=>{
       e.preventDefault()
       const decision=dialog.querySelector('select').value
       dialog.querySelector('.primary').disabled=true
       try{
         await api('trust',{id:r.id,decision})
         toast('Решение сохранено')
       }catch(err){toast(err.message)}
       finally{dialog.close();load()}
      }
      dialog.showModal()
    }
   }
  }catch(err){if(ticket===seq&&list.isConnected)list.textContent=err.message}
 }
 list.reload=load
 tab.onchange=()=>{offset=0;load()}
 query.oninput=()=>{clearTimeout(wait);offset=0;wait=setTimeout(load,250)}
 $('#next').onclick=()=>{offset+=25;load()}
 $('#prev').onclick=()=>{offset=Math.max(0,offset-25);load()}
 load()
}

function residentsPanel(root,reset){
 if(!reset && root.refreshResidents && $('#residents')){root.refreshResidents();return}
 const faces=['🌱','🌲','🦊','🐻','🦉','🌍']
 const roles={resident:'Житель',driver:'Водитель',dispatcher:'Диспетчер',admin:'Администратор'}
 const labels={role:'Смена роли',block:'Блокировка',unblock:'Разблокировка',revoke:'Завершение всех сеансов',adjust:'Корректировка доверия',
  manual:'Ручная корректировка',peer:'Совпадение отметок',driver:'Подтверждено водителем до вывоза',verified:'Подтверждение почты',staff:'Подтверждено сотрудником',
  false_report:'Ложная отметка',abuse:'Систематический обман'}
 const date=t=>t?new Date(t).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'Нет данных'
 const until=t=>t===-1?'Бессрочно':t?'До '+date(t):'Доступ открыт'
 const blocked=u=>u.blocked===-1||u.blocked>now
 const status=u=>blocked(u)?until(u.blocked):'Доступ открыт'
 const face=u=>faces[u.avatar]+' '+esc(u.name||'Участник')
 const day=86400000
 const metrics=[['Всего жителей',()=>true],['Активны за сутки',u=>u.seen>now-day],['Новые за неделю',u=>u.registered>now-7*day],['Заблокированы',blocked]]
 let users=[],now,uid='',tab='reports',offset=0,seq=0
 root.innerHTML=`<div id="residents">
 <div class="resident-stats"></div><section class="card" id="directory">
 <div class="filters trust-tools">
 <input type="search" placeholder="Имя или почта" aria-label="Поиск жителей">
 <select aria-label="Статус" id="resident-state"><option value="">Все жители</option><option value="open">Доступ открыт</option><option value="blocked">Заблокированы</option><option value="active">Активны за сутки</option><option value="verified">Почта подтверждена</option></select>
 <select id="resident-sort" aria-label="Сортировка"><option value="seen">Последняя активность</option><option value="registered">Сначала новые</option><option value="trust">По доверию ↓</option><option value="low">По доверию ↑</option><option value="rating">По рейтингу</option><option value="total">По отметкам</option><option value="name">По имени</option></select>
 <button id="audit">Журнал действий</button></div><div id="people"></div></section>
 <section class="card pad" id="resident-card" hidden></section><p id="resident-error" role="alert"></p></div>`
 const el=$('#residents'),directory=$('#directory'),card=$('#resident-card'),stats=$('.resident-stats')
 const query=$('#directory input'),filter=$('#resident-state'),sort=$('#resident-sort'),error=$('#resident-error')
 const table=(heads,rows)=>rows.length?'<div class="table"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(s=>'<td>'+s+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p class="pad">Записей нет</p>'
 function list(){
  const q=query.value.trim().toLowerCase()
  const check={open:u=>!blocked(u),blocked,active:metrics[1][1],verified:u=>u.verified}
  const found=users.filter(u=>(!filter.value||check[filter.value](u))&&(u.name+' '+u.email).toLowerCase().includes(q))
  const key=sort.value
  found.sort((a,b)=>key==='name'?a.name.localeCompare(b.name,'ru'):key==='low'?a.trust-b.trust:b[key]-a[key])
  $('#people').innerHTML=table(['Пользователь','Роль','Доверие','Рейтинг','Отметок','Последняя активность','Доступ'],found.map(u=>[
   '<button data-person="'+u.uid+'">'+face(u)+'</button><small>'+esc(u.email)+'</small>',
   roles[u.role],u.trust+' / 100',u.rating,u.total,date(u.seen),'<span class="'+(blocked(u)?'restricted':'available')+'">'+status(u)+'</span>']))
 }
 query.oninput=filter.onchange=sort.onchange=list
 $('#audit').onclick=()=>open('','audit')
 function open(id,section){
  uid=id;tab=section;offset=0;load()
 }
 function history(r){
  if(tab==='reports')return [date(r.time),'№ '+r.site,(r.beforeCount??'?')+' → '+r.afterCount,r.score,labels[r.verdict]||'Без решения']
  if(tab==='events')return [date(r.time),labels[r.reason]||esc(r.reason),r.site?'№ '+r.site:'—',(r.delta>0?'+':'')+r.delta]
  const change=r.action==='role'?roles[r.previous]+' → '+roles[r.result]:r.action==='block'||r.action==='unblock'?until(r.result):r.result==null?'—':r.previous+' → '+r.result
  return [date(r.time),esc(r.actor),esc(r.email),labels[r.action]+(r.report?' №'+r.report:''),change,
    '<span class="audit-note">'+esc(r.report?labels[r.reason]:r.reason)+'</span>']
 }
 function detail({user:u,rows,more}){
  const heads={reports:['Время','Площадка','Полных баков','Рейтинг','Решение'],events:['Время','Основание','Площадка','Баллы'],audit:['Время','Автор','Житель','Действие','Результат','Основание']}
  const tabs={reports:'Отметки',events:'Доверие',audit:'Журнал действий'}
  card.innerHTML='<button data-back>← Все жители</button>'+(u?`
    <h2>${face(u)}</h2><p>Роль · <b>${roles[u.role]}</b></p><p>${esc(u.email)} · ${u.verified?'Почта подтверждена':'Почта не подтверждена'} · ${status(u)}</p>
    <p>Регистрация — ${date(u.registered)} · Последняя активность — ${date(u.seen)}</p>
    <p>Доверие <b>${u.trust}/100</b> · Рейтинг <b>${u.rating}</b> · Отметок <b>${u.total}</b> · Подтверждено сотрудником <b>${u.confirmed}</b> · Отклонено <b>${u.rejected}</b></p>
    <div class="row"><button data-action="role">Изменить роль</button><button data-action="adjust">Изменить доверие</button><button data-action="revoke">Завершить сеансы</button>
    ${blocked(u)?'<button data-action="unblock">Разблокировать</button>':'<button class="restricted" data-action="block">Заблокировать</button>'}</div>
    <div class="row">${Object.entries(tabs).map(([k,v])=>'<button data-tab="'+k+'" class="'+(tab===k?'primary':'')+'">'+v+'</button>').join('')}</div>`:'<h2>Журнал действий с жителями</h2>')+
    table(heads[tab],rows.map(history))+
    '<div class="row"><button data-step="-25" '+(!offset?'disabled':'')+'>← Назад</button>Страница '+(offset/25+1)+'<button data-step="25" '+(!more?'disabled':'')+'>Далее →</button></div>'
  card.querySelectorAll('[data-action]').forEach(b=>{if(beta)b.remove();else b.onclick=()=>manage(u,b.dataset.action)})
 }
 function manage(u,action){
  const dialog=document.createElement('dialog')
  dialog.innerHTML=`<form><h2>${labels[action]}</h2><p>${esc(u.email)}</p>
   ${action==='role'?'<label>Новая роль<select name="role" required><option value="">Выберите роль</option>'+Object.entries(roles).filter(([k])=>k!==u.role).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><p>Все сеансы завершатся. Администратор получит доступ к данным и правам пользователей через API. Вход в веб-панель отдельный.</p>':''}
   ${action==='block'?'<label>Срок<select name="days"><option value="1">1 день</option><option value="7">7 дней</option><option value="30">30 дней</option><option value="-1">Бессрочно</option></select></label><p>Все сеансы будут завершены.</p>':''}
   ${action==='adjust'?'<label>Изменение в баллах (сейчас '+u.trust+')<input required type="number" name="delta" min="'+(-u.trust)+'" max="'+(100-u.trust)+'" placeholder="Например, −5 или 3"></label>':''}
   <label>Причина<input name="reason" required maxlength="400" pattern=".*\\S.*" autocomplete="off"></label>
   <p role="alert" class="error"></p><div class="row"><button type="button">Отмена</button><button class="primary">Подтвердить</button></div></form>`
  document.body.append(dialog)
  dialog.onclose=()=>dialog.remove()
  dialog.querySelector('button').onclick=()=>dialog.close()
  dialog.querySelector('form').onsubmit=async e=>{
   e.preventDefault()
   const data=Object.fromEntries(new FormData(e.target))
   const save=dialog.querySelector('.primary')
   save.disabled=true
   try{
    await api('residents',{uid:u.uid,version:u.version,action,role:data.role,reason:data.reason,days:Number(data.days),delta:Number(data.delta)})
    dialog.close();toast('Изменения сохранены');load()
   }catch(err){dialog.querySelector('.error').textContent=err.message;save.disabled=false}
  }
  dialog.showModal()
 }
 el.onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  if(d.person)open(d.person,'reports')
  if('back' in d)open('','reports')
  if(d.tab)open(uid,d.tab)
  if(d.step){offset+=Number(d.step);load()}
 }
 async function load(){
  const ticket=++seq
  const showCard=!!uid||tab==='audit'
  error.textContent=''
  try{
   const data=await api('residents'+(showCard?'?'+new URLSearchParams({uid,tab,offset}):''))
   if(!el.isConnected||ticket!==seq)return
   now=data.now
   directory.hidden=stats.hidden=showCard
   card.hidden=!showCard
   if(showCard)detail(data)
   else{
    users=data.users
    stats.innerHTML=metrics.map(([title,test])=>'<div class="card pad">'+title+'<strong>'+users.filter(test).length+'</strong></div>').join('')
    list()
   }
  }catch(err){if(ticket===seq)error.textContent=err.message}
 }
 root.refreshResidents=load
 load()
}
