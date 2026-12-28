(() => {
  'use strict';
  const items=window.IOSFireSymbols;
  const row=(deck,parent)=>{
    const line=document.createElement('div'), label=document.createElement('strong');
    label.textContent='Deck '+deck;
    line.className='dr-row';
    const group=document.createElement('div');
    line.append(label,group);
    document.getElementById(parent).append(line);
    return group;
  };
  const selection=document.querySelector('.dr-selection');
  const controls=new Map();
  function select(code,reveal){
    if(!controls.has(code))return;
    for(const [id,b] of controls)b.setAttribute('aria-pressed',String(code===id));
    const b=controls.get(code);
    const params=new URLSearchParams({plan:'fire',section:b.dataset.deck,symbol:code});
    document.getElementById('dr-link').href='ship-plans.html?'+params;
    selection.hidden=false;
    history.replaceState({code},'');
    window.IOSEquipmentWork.select(b.dataset.workKey,b.title).then(()=>{
      if(reveal && history.state?.code===code)selection.scrollIntoView({block:'nearest'});
    });
  }
  function add(host,deck,item){
    const {code,section}=item;
    const b=document.createElement('button');
    b.type='button';
    const name=item.name.replace('Drenching ','');
    b.textContent=section || name[0].toUpperCase()+name.slice(1)+' · '+code;
    b.title='Deck '+deck+' · '+item.name+' · '+code;
    b.dataset.deck=item.sectionId;
    b.dataset.workKey=item.key;
    b.dataset.symbol=code;
    b.setAttribute('aria-label',b.title);
    b.setAttribute('aria-pressed','false');
    b.onclick=()=>select(code,true);
    controls.set(code,b);
    host.append(b);
  }
  for(const deck of [6,5,4,3]){
    const group=row(deck,'zones');
    group.className='dr-strip';
    const sections=items.filter(s=>s.sectionId==='deck-'+deck && s.section);
    sections.sort((a,b)=>b.section-a.section).forEach(item=>add(group,deck,item));
  }
  const types=['dr','dpump','d','dc'];
  for(const deck of [1,2,5,7]){
    const group=row(deck,'fittings');
    const fittings=items.filter(s=>s.sectionId==='deck-'+deck && !s.section && types.includes(s.type));
    fittings.sort((a,b)=>types.indexOf(a.type)-types.indexOf(b.type)).forEach(item=>add(group,deck,item));
  }
  window.IOSWorkStatus.draw();
  select(history.state?.code,false);
})();
