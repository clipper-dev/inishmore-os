// Printed callouts have their own coordinate space. Keep targets independent
// of pin visibility, directory filtering and the underlying planning canvas.
window.IOSFireWork = map => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const items=window.IOSFireSymbols;
  const tools=byId('fire-tools'), find=byId('fire-find'), highlight=byId('fire-highlight');
  const sheet=document.querySelector('#drawing .ship-sheet');
  const panel=document.querySelector('.equipment-work');
  const layer=document.createElement('div');
  layer.className='fire-targets';
  sheet.append(layer);
  const status=document.querySelector('.work-status');
  sheet.parentElement.before(tools,status);
  const targets=new Map();
  let active;
  function remember(code){
    if(location.protocol==='file:')return;
    const url=new URL(location.href);
    if(code){
      url.searchParams.set('section',map.sectionId);
      url.searchParams.set('plan','fire');
      url.searchParams.set('symbol',code);
    }
    else url.searchParams.delete('symbol');
    history.replaceState(null,'',url);
  }
  function clear(){
    if(!active)return;
    targets.get(active.code)?.setAttribute('aria-pressed','false');
    active=null;
    find.value='';
    remember(null);
    window.IOSEquipmentWork.select(null);
  }
  function open(code){
    const item=items.find(s=>s.code===code);
    if(!item){clear();return;}
    if(!map.fire)map.setFire(true);
    if(map.sectionId!==item.sectionId)map.select(item.sectionId);
    clear();
    map.focusSymbol(item);
    active=item;
    targets.get(code).setAttribute('aria-pressed','true');
    find.value=code;
    remember(code);
    const title=targets.get(code).getAttribute('aria-label');
    window.IOSEquipmentWork.select(item.key,title).then(()=>{
      if(active===item)panel.scrollIntoView({block:'nearest'});
    });
  }
  // The boats are drawn on two decks. Both outlines lead to the same
  // printed Deck 8 symbol, so there is only one equipment history.
  const boats={
    'deck-7':[
      ['lb6',395,388,350,112],['lb5',395,1630,350,112],
      ['lb4',4550,389,448,145],['lb3',4550,1633,448,145],
      ['lb2',5159,389,448,145],['lb1',5159,1633,448,145]
    ],
    'deck-8':[
      ['lb6',475,390,315,108],['lb5',475,1644,315,108],
      ['lb4',4600,391,440,145],['lb3',4600,1638,440,145],
      ['lb2',5190,391,440,145],['lb1',5190,1638,440,145],
      ['frc',5605,455,225,78],['rc',5605,1587,225,78]
    ]
  };
  function addTarget(item,bounds,width,height){
    const target=document.createElement('button');
    target.type='button';
    target.className='fire-target';
    target.dataset.workKey=item.key;
    target.tabIndex=-1; // The deck picker provides keyboard access.
    target.title=item.name+' · '+item.code;
    const {x,y}=bounds;
    Object.assign(target.style,{left:x/width*100+'%',top:y/height*100+'%',
      width:bounds.width/width*100+'%',height:bounds.height/height*100+'%'});
    target.onclick=()=>open(item.code);
    layer.append(target);
    return target;
  }
  function draw(){
    clear();
    targets.clear();
    layer.replaceChildren();
    tools.hidden=!map.fire;
    if(!map.fire){window.IOSWorkStatus.draw();return;}
    const [,,width,height]=window.IOSFireFrames[map.sectionId];
    for(const [boat,x,y,w,h] of boats[map.sectionId] || []){
      const item=items.find(s=>s.key==='lsa-'+boat);
      const target=addTarget(item,{x,y,width:w,height:h},width,height);
      target.title='Open '+item.name+' on Deck 8';
      target.setAttribute('aria-label',target.title);
      target.dataset.boat=boat;
    }
    const deck=items.filter(s=>s.sectionId===map.sectionId);
    find.replaceChildren(new Option('Find equipment · '+deck.length+' symbols',''));
    const groups=new Map();
    for(const item of deck.sort((a,b)=>a.name.localeCompare(b.name))){
      const {category,code}=item;
      if(!groups.has(category)){
        const group=document.createElement('optgroup');
        group.label=category;
        groups.set(category,group);
        find.append(group);
      }
      const target=addTarget(item,item,width,height);
      target.dataset.symbol=code;
      target.setAttribute('aria-label',target.title);
      target.setAttribute('aria-pressed','false');
      targets.set(code,target);
      groups.get(category).append(new Option(target.title,code));
    }
    window.IOSWorkStatus.draw();
  }
  find.onchange=()=>open(find.value);
  highlight.onclick=()=>{
    const enabled=layer.classList.toggle('highlight');
    highlight.setAttribute('aria-pressed',String(enabled));
    highlight.textContent=enabled?'Hide targets':'Show targets';
  };
  return {draw,open,clear,onDeck:code=>targets.has(code)};
};
