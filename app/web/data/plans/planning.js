// SVG planning overlays live in viewBox units. Pins, equipment and jobs are
// independent of the selected option and never enter its edit history.
window.IOSPlanning = (() => {
  'use strict';
  const {units,distance,position,arc,area}=window.IOSPlanGeometry;
  const svg=(tag,attrs={})=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    return el;
  };
  const names={pin:'Pin',edit:'Edit',line:'Line',arc:'Arc',polygon:'Polygon',circle:'Reach circle'};
  const icons={
    pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0 M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
    edit:'M4 3l16 10-7 1-3 7Z',
    line:'M6 18 18 6 M2 17h4v4H2Z M18 3h4v4h-4Z',
    arc:'M4 16a8 10 0 0 1 16 0M2 16h4v4H2Z M18 16h4v4h-4Z',
    polygon:'M12 2 22 10 18 21H6L2 10Z',
    circle:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 12 18 6M10 12h4M12 10v4',
    undo:'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
    redo:'M15 5l6 6-6 6M21 11H10a6 6 0 0 0-6 6v2',
    new:'M5 12h14M12 5v14',
    visible:'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    hidden:'M3 3l18 18M2 12Q5 7 8 7M12 5Q17 5 22 12L19 16M2 12Q8 21 16 18'
  };
  const palette={line:'#0865d8',arc:'#8c42c7',polygon:'#078568',circle:'#da5614'};
  const counts={line:2,arc:3,circle:2};
  const copy=data=>JSON.parse(JSON.stringify(data));
  const xy=p=>p.x+','+p.y;
  const valid=shape=>{
    const p=shape.points;
    if(shape.type==='polygon')return p.length>=3 && area(p)>.01;
    if(shape.type==='arc')return p.length===3 && !!arc(p);
    return p.length===2 && distance(...p)>.01;
  };
  function icon(key) {
    const el=svg('svg',{viewBox:'0 0 24 24',width:17,height:17,'aria-hidden':true});
    el.append(svg('path',{d:icons[key],fill:'none',stroke:'currentColor','stroke-width':1.9,
      'stroke-linecap':'round','stroke-linejoin':'round'}));
    return el;
  }
  function measurement({type,points:p}) {
    if(p.length<2)return '';
    const metres=n=>(n/units).toFixed(1)+' m';
    if(type==='polygon' && p.length>=3)return (area(p)/(units*units)).toFixed(1)+' m²';
    if(type==='circle')return 'R '+metres(distance(...p));
    if(type==='arc' && p.length===3){
      const curve=arc(p);
      return curve ? 'Arc '+metres(curve.length)+' · R '+metres(curve.radius) : '';
    }
    return metres(distance(...p));
  }
  function geometry({type,points:p}){
    if(type==='circle')return svg('circle',{cx:p[0].x,cy:p[0].y,r:distance(...p)});
    if(type==='arc' && p.length===3){
      const curve=arc(p);
      if(curve)return svg('path',{d:'M'+xy(p[0])+' A'+curve.radius+' '+curve.radius+
        ' 0 '+Number(curve.large)+' '+Number(curve.sweep)+' '+xy(p[2])});
    }
    return svg(type==='polygon' && p.length>=3?'polygon':'polyline',{points:p.map(xy).join(' ')});
  }
  function paint(group,shape,scale,{preview=false,handles=false,interactive=false}={}){
    const {type,points:p,colour,label}=shape;
    if(p.length>=2){
      const figure=geometry(shape);
      figure.setAttribute('stroke',colour);
      figure.setAttribute('stroke-width',2.5*scale);
      figure.setAttribute('stroke-linejoin','round');
      figure.setAttribute('stroke-linecap','round');
      figure.setAttribute('fill',type==='polygon'||type==='circle'?colour:'none');
      figure.setAttribute('fill-opacity',type==='circle'?0.105:0.19);
      if(preview)figure.setAttribute('stroke-dasharray',6*scale+' '+4*scale);
      group.append(figure);
      if(type==='circle'){
        group.append(svg('line',{x1:p[0].x,y1:p[0].y,x2:p[1].x,y2:p[1].y,stroke:colour,
          'stroke-width':1.6*scale,'stroke-dasharray':4*scale+' '+3*scale}),
          svg('circle',{cx:p[0].x,cy:p[0].y,r:3.5*scale,fill:colour}));
      }
      if(interactive){
        const hit=figure.cloneNode();
        hit.setAttribute('stroke-width',14*scale);hit.setAttribute('opacity',0);
        hit.classList.add('plan-hit');group.append(hit);
      }
      const text=[label,measurement(shape)].filter(Boolean).join(' · ');
      if(text){
        const anchor=type==='arc' && p.length===3?p[1]:type==='circle'?p[0]:
          {x:p.reduce((n,a)=>n+a.x,0)/p.length,y:p.reduce((n,a)=>n+a.y,0)/p.length};
        const tag=svg('text',{x:anchor.x,y:anchor.y-10*scale,'font-size':12*scale,'font-weight':700,
          'font-family':'Segoe UI, sans-serif','text-anchor':'middle',fill:colour,stroke:'white',
          'stroke-width':4*scale,'stroke-linejoin':'round','paint-order':'stroke'});
        tag.textContent=text;group.append(tag);
      }
    }
    if(handles || preview)p.forEach((v,i)=>{
      const handle=svg('circle',{cx:v.x,cy:v.y,r:scale*(handles?5:3.5),stroke:colour,'stroke-width':2*scale,fill:'white'});
      if(handles){handle.dataset.handle=i;handle.classList.add('plan-grip');}
      group.append(handle);
    });
  }

  function mount({outer,stage,view,hint,layer,getPin}) {
    const normalHint=hint.textContent;
    view.before(document.getElementById('planning-tools').content.cloneNode(true));
    const find=key=>outer.querySelector(key);
    const action=name=>find('[data-action="'+name+'"]');
    const edit=find('.plan-edit'),tools=find('.plan-tools'),options=find('.plan-options select');
    const instructions=find('.plan-instruction'),metric=find('.plan-metric'),alert=find('.plan-alert');
    const colour=find('[type=color]'),label=find('.plan-label'),form=find('.plan-radius'),radius=form.querySelector('input');
    const dialog=find('.plan-dialog'),optionName=dialog.querySelector('input');
    const overlay=svg('svg',{class:'plan-overlay',preserveAspectRatio:'none','aria-hidden':'true'});
    const saved=svg('g'),live=svg('g');
    overlay.append(saved,live);layer.before(overlay);
    const readout=document.createElement('span');
    readout.className='plan-position';hint.after(readout);
    const download=document.getElementById('download-svg');
    const buttons={};
    for(const [key,name] of Object.entries(names)){
      const b=document.createElement('button');b.type='button';
      b.append(icon(key),name);b.addEventListener('click',()=>setMode(key));
      tools.append(b);buttons[key]=b;
    }
    for(const key of ['undo','redo','new'])action(key).append(icon(key));
    let section,book,key,mode='pin',draft=[],selected=-1,drag=null,visible=true,dialogAction;
    let undo=[],redo=[],error='',volatile=false;
    const session=new Map();
    const current=()=>book.options[book.active];
    const shapes=()=>current().shapes;
    const chosen=()=>shapes()[selected];
    const scale=()=>section.width/(stage.getBoundingClientRect().width || section.width);
    const report=msg=>{error=msg;alert.textContent=error || (volatile?'Browser storage unavailable. Export your SVG before leaving.':'');};
    function store(){
      session.set(key,book);
      try { localStorage.setItem(key,JSON.stringify(book));volatile=false; }
      catch { volatile=true; }
      report('');
    }
    function load(){
      if(session.has(key))return session.get(key);
      try {
        const data=JSON.parse(localStorage.getItem(key));
        if(data?.options?.[data.active] && data.options.every(o=>typeof o.name==='string' && Array.isArray(o.shapes)
          && o.shapes.every(s=>Object.hasOwn(palette,s.type) && /^#[0-9a-f]{6}$/i.test(s.colour)
            && Array.isArray(s.points) && s.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)) && valid(s))))return data;
      } catch { volatile=true; }
      return {active:0,options:[{name:'Option 1',shapes:[]}]};
    }
    function snapshot(before=copy(shapes())){
      undo.push(before);if(undo.length>60)undo.shift();
      redo=[];
    }
    function history(back){
      if(drag)return;
      if(draft.length){
        if(back)draft.pop();
        render();return;
      }
      const from=back?undo:redo,to=back?redo:undo;
      if(!from.length)return;
      to.push(copy(shapes()));current().shapes=from.pop();
      store();setMode('edit');
    }
    function switchOption(index){
      book.active=index;undo=[];redo=[];visible=true;
      store();setMode('pin');
    }
    function optionMenu(){
      options.replaceChildren();
      book.options.forEach((o,i)=>options.add(new Option(o.name,i)));
      const more=document.createElement('optgroup');more.label='Options on this browser';
      for(const [id,title] of [['copy','Duplicate option…'],['rename','Rename option…'],['remove','Delete option…']]){
        const row=new Option(title,id);row.disabled=id==='remove' && book.options.length===1;
        more.append(row);
      }
      options.append(more);options.value=String(book.active);
    }
    function ask(which){
      dialogAction=which;
      const remove=which==='remove';
      dialog.querySelector('h2').textContent={new:'New option',copy:'Duplicate option',rename:'Rename option',remove:'Delete option?'}[which];
      optionName.disabled=remove;optionName.parentElement.hidden=remove;
      optionName.value=which==='new'?'Option '+(book.options.length+1):current().name+(which==='copy'?' copy':'');
      optionName.setCustomValidity('');
      dialog.querySelector('p').textContent=remove?'Delete “'+current().name+'” and all its shapes on this drawing?':
        'Saved in this browser on '+section.label+'. Use Download SVG to share a copy.';
      dialog.querySelector('[type=submit]').textContent=remove?'Delete':which==='rename'?'Save':'Create';
      dialog.showModal();if(!remove)optionName.select();
    }
    dialog.querySelector('[type=button]').onclick=()=>dialog.close();
    optionName.oninput=()=>optionName.setCustomValidity('');
    dialog.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      const name=optionName.value.trim();
      if(dialogAction!=='remove' && (!name || book.options.some((o,i)=>
        (dialogAction!=='rename'||i!==book.active)&&o.name.toLowerCase()===name.toLowerCase()))){
        optionName.setCustomValidity('Enter a unique option name.');optionName.reportValidity();return;
      }
      if(dialogAction==='remove'){book.options.splice(book.active,1);switchOption(0);}
      else if(dialogAction==='rename'){current().name=name;store();optionMenu();}
      else {
        book.options.push({name,shapes:dialogAction==='copy'?copy(shapes()):[]});
        switchOption(book.options.length-1);
      }
      dialog.close();
    };
    options.onchange=()=>{
      const value=options.value;
      if(/^\d+$/.test(value))switchOption(Number(value));
      else {options.value=String(book.active);ask(value);}
    };
    action('use-pin').onclick=()=>{
      const pin=getPin();
      if(pin)click(pin,{detail:1});
    };
    action('new').onclick=()=>ask('new');
    action('visible').onclick=()=>{visible=!visible;setMode('pin');};
    action('undo').onclick=()=>history(true);
    action('redo').onclick=()=>history(false);
    action('cancel').onclick=()=>setMode('pin');
    function remove(){
      if(!chosen())return;
      snapshot();shapes().splice(selected,1);store();setMode('edit');
    }
    action('delete').onclick=remove;
    function setMode(next,index=-1){
      draft=[];selected=index;mode=next;
      if(mode!=='pin')visible=true;
      colour.value=chosen()?.colour || palette[mode] || palette.line;
      label.value=chosen()?.label || '';
      radius.value='';
      readout.textContent='';report('');render();
    }
    function redraw(){
      if(!section)return;
      saved.replaceChildren();live.replaceChildren();
      if(!visible)return;
      const factor=scale();
      saved.classList.toggle('plan-compact',stage.clientWidth<600);
      shapes().forEach((shape,i)=>{
        const group=svg('g',{'data-shape':i,class:i===selected?'plan-active':''});
        paint(group,shape,factor,{interactive:mode==='edit',handles:i===selected});
        saved.append(group);
      });
      if(selected>=0 && saved.children[selected])saved.append(saved.children[selected]);
      preview();
    }
    function preview(point){
      live.replaceChildren();
      if(!draft.length)return;
      const points=point?[...draft,point]:draft;
      const shape={type:mode,points,colour:colour.value};
      paint(live,shape,scale(),{preview:true});
      metric.textContent=measurement(shape);
    }
    function render(){
      const item=chosen(),drawing=mode!=='pin',circle=mode==='circle'||item?.type==='circle';
      outer.classList.toggle('is-planning',drawing);
      stage.setAttribute('aria-label',drawing?'Planning drawing. '+names[mode]:'Drawing. Click to place a pin or use Enter and arrow keys.');
      for(const [k,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(mode===k));
      optionMenu();
      const eye=action('visible');
      eye.replaceChildren(icon(visible?'visible':'hidden'));
      eye.title=visible?'Hide drawings':'Show drawings';eye.setAttribute('aria-label',eye.title);
      action('undo').disabled=!draft.length&&!undo.length;
      action('redo').disabled=!!draft.length||!redo.length;
      action('delete').hidden=!item;
      action('use-pin').hidden=!getPin()||!Object.hasOwn(palette,mode)||!!draft.length;
      action('cancel').textContent=mode==='edit'?'Done':'Cancel';
      action('finish').hidden=mode!=='polygon';
      action('finish').disabled=draft.length<3;
      edit.hidden=!drawing;
      colour.parentElement.hidden=mode==='edit'&&!item;
      label.hidden=!item;
      form.hidden=!circle;
      form.querySelector('button').disabled=!item&&!draft.length;
      if(item && circle)radius.value=Number((distance(...item.points)/units).toFixed(2));
      metric.textContent=item?measurement(item):'';
      instructions.textContent={
        edit:item?names[item.type]:'Select a shape to move it or edit its points.',
        line:draft.length?'Pick the end point.':'Pick the start point.',
        polygon:draft.length?'Add corners. Tap the first point or finish.':'Pick the first corner.',
        arc:['Pick the start of the arc.','Pick a point on the curve.','Pick the end of the arc.'][draft.length],
        circle:draft.length?'Pick the edge or enter a radius.':'Pick the centre. Set a radius or tap the edge.'
      }[mode]||'';
      hint.textContent=drawing?'Drag to pan · Esc to exit · Saved in this browser':normalHint;
      restPosition();
      download.title=visible&&shapes().length?'Download this option with measurements':'Download original SVG';
      redraw();
    }
    function finish(points=draft){
      const shape={type:mode,points,colour:colour.value,label:''};
      if(!valid(shape)){
        report(mode==='arc'?'The arc needs three points off a straight line. Choose a different endpoint.':
          'Choose distinct points that enclose an area or span a distance.');return;
      }
      snapshot();shapes().push(shape);store();setMode('edit',shapes().length-1);
    }
    action('finish').onclick=()=>finish();
    function click(p,event){
      if(mode==='pin')return false;
      if(mode==='edit'){
        if(!event.target.closest('[data-shape]')&&!event.target.closest('.plan-overlay'))setMode('edit');
        return true;
      }
      const point={x:p.x*section.width,y:p.y*section.height};
      if(mode==='polygon' && draft.length>=3 && (event.detail>1 || distance(draft[0],point)<9*scale())){
        finish();return true;
      }
      if(draft.length && distance(draft.at(-1),point)<.01)return true;
      report('');
      if(mode==='circle'&&!draft.length&&radius.value){
        if(!radius.reportValidity())return true;
        finish([point,{x:point.x+radius.valueAsNumber*units,y:point.y}]);
      }else if(draft.length+1===counts[mode])finish([...draft,point]);
      else {draft.push(point);render();}
      return true;
    }
    form.onsubmit=e=>{
      e.preventDefault();
      const item=chosen(),p=item?.points || draft;
      if(!p.length)return;
      const angle=item?Math.atan2(p[1].y-p[0].y,p[1].x-p[0].x):0;
      const r=radius.valueAsNumber*units;
      const edge={x:p[0].x+r*Math.cos(angle),y:p[0].y+r*Math.sin(angle)};
      if(!item)finish([p[0],edge]);
      else {snapshot();item.points[1]=edge;store();render();}
    };
    colour.onchange=()=>{
      if(chosen()){snapshot();chosen().colour=colour.value;store();}
      render();
    };
    label.onchange=()=>{
      if(chosen()){snapshot();chosen().label=label.value.trim();store();render();}
    };
    function restPosition(){
      const shape=chosen();
      const p=shape?.type==='circle'?shape.points[0]:draft.at(-1);
      readout.textContent=p?position(section,p):'';
    }
    function coords(event){
      const box=stage.getBoundingClientRect();
      return {x:(event.clientX-box.left)*section.width/box.width,y:(event.clientY-box.top)*section.height/box.height};
    }
    overlay.addEventListener('pointerdown',event=>{
      const hit=event.target.closest('[data-shape]');
      if(mode!=='edit'||!hit||event.button!==0||drag)return;
      event.stopPropagation();
      overlay.setPointerCapture(event.pointerId);
      const index=Number(hit.dataset.shape);
      drag={id:event.pointerId,from:coords(event),handle:event.target.dataset.handle,before:copy(shapes()),index};
      setMode('edit',index);
    });
    stage.addEventListener('pointermove',event=>{
      const p=coords(event);
      if(drag && event.pointerId===drag.id){
        const {from,handle,before,index}=drag;
        const orig=before[index],next=copy(orig);
        const dx=p.x-from.x,dy=p.y-from.y;
        if(handle===undefined || (orig.type==='circle'&&handle==='0')){
          next.points=orig.points.map(v=>({x:v.x+dx,y:v.y+dy}));
        }else next.points[Number(handle)]=p;
        if(!next.points.every((v,i)=> (orig.type==='circle' && i===1) ||
          (v.x>=0&&v.x<=section.width&&v.y>=0&&v.y<=section.height)) || !valid(next))return;
        shapes()[index]=next;
        metric.textContent=measurement(next);
        if(next.type==='circle')radius.value=Number((distance(...next.points)/units).toFixed(2));
        redraw();
      }else if(!event.buttons)preview(p);
      if(mode!=='pin')readout.textContent=position(section,p);
    });
    stage.addEventListener('pointerleave',()=>{restPosition();preview();});
    function endDrag(event){
      if(!drag||event.pointerId!==drag.id)return;
      if(event.type==='pointercancel')current().shapes=drag.before;
      else if(JSON.stringify(shapes())!==JSON.stringify(drag.before)){
        snapshot(drag.before);store();
      }
      drag=null;render();
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture'])overlay.addEventListener(type,endDrag);
    document.addEventListener('keydown',e=>{
      if(dialog.open||drag||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable]'))return;
      if(mode!=='pin'&&e.key==='Escape'){e.preventDefault();setMode('pin');}
      else if(mode==='polygon'&&draft.length>=3&&e.key==='Enter'&&!e.target.closest('button')){e.preventDefault();finish();}
      else if(chosen()&&['Delete','Backspace'].includes(e.key)){e.preventDefault();remove();}
      else if((e.ctrlKey||e.metaKey)&&outer.contains(e.target)&&['z','y'].includes(e.key.toLowerCase())){
        e.preventDefault();history(!e.shiftKey&&e.key.toLowerCase()==='z');
      }
    });
    download.addEventListener('click',async e=>{
      if(!visible||!shapes().length)return;
      e.preventDefault();
      const drawing=section,option=copy(current()),name=download.download.slice(0,-4);
      try{
        const response=await fetch(download.href);
        if(!response.ok)throw Error();
        const doc=new DOMParser().parseFromString(await response.text(),'image/svg+xml');
        if(doc.documentElement.localName!=='svg')throw Error();
        const group=svg('g',{id:'planning-option'});
        const title=svg('title');title.textContent=option.name+' · Planning estimates only';group.append(title);
        for(const shape of option.shapes)paint(group,shape,drawing.width/1400);
        doc.documentElement.append(group);
        const data=new XMLSerializer().serializeToString(doc);
        const url=URL.createObjectURL(new Blob([data],{type:'image/svg+xml'}));
        const link=document.createElement('a');
        link.href=url;link.download=name+'-'+option.name.replace(/[^\w-]+/g,'-')+'.svg';
        link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }catch{report('Could not export this option. Open Ship plans on the host and retry.');}
    });
    new ResizeObserver(redraw).observe(stage);
    function setSection(next){
      if(next.id===section?.id)return;
      section=next;
      overlay.setAttribute('viewBox','0 0 '+section.width+' '+section.height);
      key='inishmore:planning:v1:'+section.id;
      volatile=false;book=load();undo=[];redo=[];drag=null;visible=true;
      setMode('pin');
    }
    return {setSection,click,editing:()=>mode!=='pin',exit:()=>setMode('pin')};
  }
  return {mount};
})();
