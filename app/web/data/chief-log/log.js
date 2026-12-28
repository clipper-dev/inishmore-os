(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const types = {todo:"To-do", job:"Planned job"};
  const priorities = {low:"Low", normal:"Normal", high:"High", urgent:"Urgent"};
  const progress = {planned:"Planned", "in-progress":"In progress", blocked:"Blocked", done:"Done"};
  const progressFilters = {unfinished:"All unfinished", ...progress};
  const weight = {urgent:4, high:3, normal:2, low:1};
  const fields = {date:"edate", type:"etype", tabId:"etab", title:"etitleinput", notes:"enotes", extraDescription:"edescription", priority:"epriority", progress:"eprogress"};
  const complexKeys=["checklist","equipmentId","locationId","planPin"];
  const filterIds=["ftype","fpriority","fprogress","fequipment","flocation"];
  const MAX_FILE = 25 * 1024 * 1024;
  const pageSize = 60;
  const state = {ship:{equipment:[],locations:[]},books:[],bookId:null,tabId:null,entries:[],loadedKey:"",stale:false,loading:true,serial:0,limit:pageSize};
  let assignment=null, view="entries";
  const expandedChecks=new Set();
  const pendingProgress=new Set();
  let dateMode = "day", draft = null, org = null, busy = false, orgBusy = false;
  let unfinishedShortcut=false, undoProgress=null, bookOptions="", tabOptions="";
  const book = () => state.books.find(b => b.id === state.bookId);
  const tabName = id => book()?.tabs.find(t => t.id === id)?.name || "Tab";
  const scopeKey = () => state.bookId + "/" + state.tabId;
  const dataReady = () => state.loadedKey === scopeKey() && Boolean(book());
  const today = () => {
    const d = new Date();
    return [String(d.getFullYear()).padStart(4,"0"),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  };
  const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && value.slice(0,4)!=="0000" &&
    Number.isFinite(Date.parse(value+"T12:00:00Z")) && new Date(value+"T12:00:00Z").toISOString().slice(0,10)===value;
  const dayLabel = value => validDay(value) ? new Intl.DateTimeFormat("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(value+"T12:00:00Z")) : value;
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns,"svg"), use = document.createElementNS(ns,"use");
    use.setAttribute("href","#i-"+name);svg.setAttribute("aria-hidden","true");svg.append(use);return svg;
  }
  function button(text, handler, cls) {
    const node = el("button",text,cls);node.type = "button";node.addEventListener("click",handler);return node;
  }
  function option(value,label) { const opt = el("option",label);opt.value = String(value);return opt; }
  function options(control, labels, empty) {
    const opts = Object.entries(labels).map(([v,n]) => option(v,n));
    if (empty) opts.unshift(option("",empty));control.replaceChildren(...opts);
  }
  function alertText(id, text) {
    const notice=$(id);
    notice.textContent=text;notice.hidden=!text;
    if(text)notice.scrollIntoView({block:"nearest"});
  }
  function announce(text, undo=null) {
    undoProgress=undo;
    $("feedback").classList.toggle("visible",Boolean(text));
    $("msg").textContent=text;
    $("undo-progress").hidden=!undo;
    $("undo-progress").disabled=false;
    $("dismiss-feedback").hidden=!text;
  }
  function network(text) { $("network").hidden = !text;$("netmsg").textContent = text || ""; }
  function freshKey() {
    const bytes = new Uint8Array(20);crypto.getRandomValues(bytes);
    return Array.from(bytes,n=>n.toString(16).padStart(2,"0")).join("");
  }
  class RequestError extends Error {
    constructor(message,status,current) {super(message);this.status=status;this.current=current;}
  }
  async function request(path, {method="GET",json,body,headers={}}={}) {
    let res;
    try {
      res=await fetch(path,{method,headers:{Accept:"application/json",...(json===undefined?{}:{"Content-Type":"application/json"}),...headers},body:json===undefined?body:JSON.stringify(json),cache:"no-store"});
    } catch { throw new RequestError("Could not reach the Inishmore OS server. Check the onboard connection and try again.",0); }
    if(res.status===204) return null;
    let data;
    try {data=await res.json();} catch { throw new RequestError("The log server returned an unreadable response. Check that this PC is opening the Node server address.",res.status); }
    if(!res.ok) throw new RequestError(typeof data.error==="string"?data.error:"The server could not complete this request.",res.status,data.current);
    return data;
  }
  function saveSelection() {try{localStorage.setItem("inishmore-chief-log-view:"+location.pathname,JSON.stringify([state.bookId,state.tabId]));}catch{}}
  function restoreSelection() {
    try {const pair=JSON.parse(localStorage.getItem("inishmore-chief-log-view:"+location.pathname));if(Array.isArray(pair)) [state.bookId,state.tabId]=pair;} catch{}
  }

  function showScopes() {
    const b=book();
    const books=JSON.stringify(state.books.map(x=>[x.id,x.name]));
    if(books!==bookOptions){
      $("book").replaceChildren(...state.books.map(x=>option(x.id,x.name)));
      bookOptions=books;
    }
    if(b){$("book").value=String(b.id);$("book").title=b.name;}
    for(const id of ["book","tabplus","add","configure"]) $(id).disabled=!b;
    const scopes=b ? b.tabs.map(t=>[t.id,t.name]) : [];
    if(scopes.length>1)scopes.unshift(["all","All tabs"]);
    const tabs=JSON.stringify(scopes);
    // Quiet refreshes keep existing controls so keyboard focus and tab scroll stay put.
    if(tabs!==tabOptions){
      const nodes=scopes.map(([id,label])=>{
        const node=button(label,()=>{
          if(state.tabId===id) return;
          state.tabId=id;setScopeView();saveSelection();state.limit=pageSize;showScopes();refreshEntries();
        },"tab");
        node.dataset.tab=String(id);node.title=label;return node;
      });
      $("tabs").replaceChildren(...nodes);
      tabOptions=tabs;
    }
    for(const node of $("tabs").children)node.setAttribute("aria-pressed",String(node.dataset.tab===String(state.tabId)));
    $("scope-title").textContent=!b?"Log entries":state.tabId==="all"?b.name:tabName(state.tabId);
    $("search").placeholder=state.tabId==="all"?"Search this workbook":"Search this tab";
  }
  function pickValidScope() {
    if(!book()) state.bookId=state.books[0]?.id??null;
    const b=book();
    if(!b){ state.tabId=null;return; }
    if(state.tabId==="all" && b.tabs.length>1) return;
    if(!b.tabs.some(t=>t.id===state.tabId)) state.tabId=b.tabs[0]?.id??"all";
  }
  async function refreshEntries({catalog=false,quiet=false}={}) {
    const serial=++state.serial;
    if(!quiet || !dataReady()){state.loading=true;render();}
    try {
      if(location.protocol==="file:") throw new Error("Open Inishmore OS using the onboard Node server address to access the shared log.");
      if(catalog || !state.books.length) {
        const [catalogData,shipData]=await Promise.allSettled([request("/api/workbooks"),request("/api/ship/catalog")]);
        if(catalogData.status!=="fulfilled")throw catalogData.reason;
        const {workbooks}=catalogData.value;
        if(serial!==state.serial)return;
        if(!Array.isArray(workbooks))throw new Error("The server returned an invalid workbook list.");
        if(shipData.status==="fulfilled")updateShip(shipData.value);
        const oldKey=scopeKey(),first=!state.books.length;
        state.books=workbooks;pickValidScope();
        if(first || oldKey!==scopeKey())setScopeView();
        showScopes();
      }
      if(!book())throw new Error("This server has no log workbook. Reopen the log after the server has been configured.");
      const key=scopeKey(), qs=state.tabId==="all"?"workbookId="+state.bookId:"tabId="+state.tabId;
      const {entries}=await request("/api/entries?"+qs);
      if(serial!==state.serial || key!==scopeKey())return;
      if(!Array.isArray(entries))throw new Error("The server returned an invalid entry list.");
      state.entries=entries;state.loadedKey=key;state.loading=false;state.stale=false;network("");render();
    } catch(err) {
      if(serial!==state.serial)return;
      state.loading=false;state.stale=true;
      network(err.message+(dataReady()?" Showing the last loaded entries.":""));render();
    }
  }
  function setMode(mode, {unfinished=false}={}) {
    if(unfinished || unfinishedShortcut)$("fprogress").value=unfinished?"unfinished":"";
    unfinishedShortcut=unfinished;
    dateMode=mode;state.limit=pageSize;render();
  }
  function setDay(value) {if(validDay(value)){$("day").value=value;setMode("day");}}
  function changeDay(by) {
    const value=$("day").value || today(),d=new Date(value+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+by);
    if(d.getUTCFullYear()>=1 && d.getUTCFullYear()<=9999)setDay(d.toISOString().slice(0,10));
  }
  function setPanel(trigger, panel, open) {
    $(panel).hidden=!open;
    $(trigger).setAttribute("aria-expanded",String(open));
  }
  function showPreset(mode) {
    setPanel("date-toggle","date-controls",false);
    if(mode==="today")setDay(today());
    else setMode("all",{unfinished:mode==="unfinished"});
  }
  const fold=text=>String(text??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  function matches() {
    if(!dataReady())return [];
    const terms=fold($("search").value).trim().split(/\s+/).filter(Boolean);
    const type=$("ftype").value,prio=$("fpriority").value,prog=$("fprogress").value;
    const filtered=state.entries.filter(e=>{
      if(dateMode==="day" && e.date!==$("day").value || type && e.type!==type || prio && e.priority!==prio) return false;
      if(prog==="unfinished" ? e.progress==="done" : prog && e.progress!==prog)return false;
      if(dateMode==="range" && (e.date<$("fromdate").value || e.date>$("todate").value))return false;
      if($("fequipment").value && String(e.equipmentId)!==$("fequipment").value)return false;
      if($("flocation").value && String(e.locationId)!==$("flocation").value)return false;
      if(!terms.length)return true;
      const refs=describe(e);
      const hay=fold([e.title,e.notes,e.extraDescription,...(e.checklist||[]).map(s=>s.text),refs.equipmentName,refs.locationName,refs.pinLabel,e.date,types[e.type],priorities[e.priority],progress[e.progress],tabName(e.tabId),...(e.attachments||[]).map(a=>a.name)].join(" "));
      return terms.every(t=>hay.includes(t));
    });
    return filtered.sort((a,b)=>b.date.localeCompare(a.date) || (weight[b.priority]||0)-(weight[a.priority]||0) || b.id-a.id);
  }
  function printScope() {
    const parts=[dateMode==="day"?dayLabel($("day").value):dateMode==="range"?dayLabel($("fromdate").value)+" – "+dayLabel($("todate").value):"All dates"];
    if($("ftype").value)parts.push(types[$("ftype").value]);
    if($("fpriority").value)parts.push(priorities[$("fpriority").value]+" priority");
    if($("fprogress").value)parts.push(progressFilters[$("fprogress").value]);
    if($("search").value.trim())parts.push('Search “'+$("search").value.trim()+'”');
    if($("fequipment").value)parts.push(describe({equipmentId:Number($("fequipment").value)}).equipmentName);
    if($("flocation").value)parts.push(describe({locationId:Number($("flocation").value)}).locationName);
    if(state.stale)parts.push("Last loaded copy");
    return parts;
  }
  function printView() {
    const parts=printScope();
    const hidden=($("result").getAttribute?.("data-column-hidden") || "").split(" ").filter(Boolean);
    return {hidden,workbook:book()?.name||"",tab:state.tabId==="all"?"All tabs":tabName(state.tabId),scope:parts.join(" · "),entries:matches().map(e=>({...e,...describe(e),tabName:tabName(e.tabId)}))};
  }
  function updateStats(rows) {
    const area=$("statistics");
    area.replaceChildren();
    const grid=el("div",null,"stat-grid"), breakdown=el("div",null,"stat-breakdowns");
    let steps=0,checked=0;
    for(const entry of rows) for(const item of entry.checklist||[]) {steps++;checked+=item.done?1:0;}
    const completed=rows.filter(e=>e.progress==="done").length;
    for(const [value,label] of [[rows.length,"Entries"],[rows.length-completed,"Unfinished"],[completed,"Completed"],[checked+" / "+steps,"Checklist steps done"]]){
      const tile=el("div",null,"stat-tile");tile.append(el("strong",String(value)),el("small",label));grid.append(tile);
    }
    for(const [title,key,labels] of [["By progress","progress",progress],["By priority","priority",priorities],["By entry type","type",types]]){
      const section=el("section"),list=el("dl");section.append(el("h3",title),list);
      for(const [value,label] of Object.entries(labels)){
        const row=el("div");row.append(el("dt",label),el("dd",String(rows.filter(e=>e[key]===value).length)));list.append(row);
      }
      breakdown.append(section);
    }
    area.append(grid,breakdown,el("p",printScope().join(" · "),"stat-scope"));
  }
  function selectView(next,persist=true) {
    view=next;
    if(persist && book())try{localStorage.setItem("inishmore-log-view:"+scopeKey(),view);}catch{}
    render();
  }
  function setScopeView() {
    let next="entries";
    try{if(localStorage.getItem("inishmore-log-view:"+scopeKey())==="statistics")next="statistics";}catch{}
    view=next;
  }
  function describe(entry) {
    const gear=state.ship.equipment.find(r=>r.id===entry.equipmentId);
    const place=state.ship.locations.find(r=>r.id===entry.locationId);
    const equipmentPlace=gear?.locationId ? state.ship.locations.find(r=>r.id===gear.locationId) : null;
    const located=place || equipmentPlace;
    const hasPoint=loc => loc?.sectionId && Number.isFinite(loc.x) && Number.isFinite(loc.y);
    const override=hasPoint(place) && place.id!==gear?.locationId ? place : null;
    const pin=entry.planPin || override || gear?.planPin || (hasPoint(place)?place:hasPoint(equipmentPlace)?equipmentPlace:null);
    const name=sectionId => (window.IOSPlanSections||[]).find(s=>s.id===sectionId)?.label || sectionId;
    const pinLabel=pin?(window.IOSShipPicker?.pointLabel(pin) || name(pin.sectionId)):"";
    return {equipmentName:gear?.name || (entry.equipmentId?"Equipment #"+entry.equipmentId:""),
      locationName:located?.name || (entry.locationId?"Location #"+entry.locationId:""),pinLabel,effectivePin:pin};
  }
  function planLink(pin) {
    const url=new URL("ship-plans.html",location.href);
    for(const k of ["section","x","y"])url.searchParams.set(k,k==="section"?pin.sectionId:pin[k]);
    return url.href;
  }
  function updateShip(catalog) {
    if(!Array.isArray(catalog?.equipment)||!Array.isArray(catalog?.locations))return;
    state.ship=catalog;
    for(const [id,list,heading] of [["fequipment","equipment","All equipment"],["flocation","locations","All locations"]]){
      const node=$(id),old=node.value,items=[...catalog[list]].sort((a,b)=>a.name.localeCompare(b.name));
      node.replaceChildren(option("",heading),...items.map(e=>option(e.id,e.name)));
      node.value=items.some(e=>String(e.id)===old)?old:"";
    }
  }
  function selectionFallback(entry){
    return {equipmentId:entry?.equipmentId??null,locationId:entry?.locationId??null,planPin:entry?.planPin??null};
  }
  function checkFields(steps) {
    return (steps||[]).filter(s=>s.text.trim()).map(s=>({id:s.id,text:s.text.trim(),done:Boolean(s.done)}));
  }
  function showChecklist() {
    const out=$("steps");out.replaceChildren();
    for(const item of draft.steps) {
      const row=el("div",null,"job-step-row"+(item.done?" done":""));
      const tick=el("input");tick.type="checkbox";tick.checked=item.done;
      tick.setAttribute("aria-label","Complete "+(item.text||"checklist step"));
      const input=el("input");input.type="text";input.maxLength=1000;input.value=item.text;input.placeholder="Checklist step";
      input.setAttribute("aria-label","Checklist step "+(draft.steps.indexOf(item)+1));
      tick.addEventListener("change",()=>{item.done=tick.checked;row.classList.toggle("done",tick.checked);});
      input.addEventListener("input",()=>{item.text=input.value;tick.setAttribute("aria-label","Complete "+(input.value||"checklist step"));updateJobSummary();});
      input.addEventListener("keydown",event=>{
        if(event.key==="Enter" && !event.isComposing){
          event.preventDefault();
          if(input.value.trim())addStep(item.id);
        }
      });
      const remove=button("×",()=>{
        const index=draft.steps.indexOf(item);
        draft.steps.splice(index,1);showChecklist();
        (out.children[index]?.querySelector("input[type=text]")||$("add-step")).focus();
      },"text-btn");
      remove.setAttribute("aria-label","Remove checklist step "+(draft.steps.indexOf(item)+1));
      row.append(tick,input,remove);out.append(row);
    }
    updateJobSummary();
  }
  function addStep(afterId) {
    if(!draft||busy)return;
    if(draft.steps.length>=400){alertText("eerror","This entry can contain up to 400 checklist steps.");return;}
    const step={id:freshKey(),text:"",done:false};
    const index=afterId ? draft.steps.findIndex(s=>s.id===afterId)+1 : draft.steps.length;
    draft.steps.splice(index,0,step);showChecklist();$("steps").children[index]?.querySelector("input[type=text]")?.focus();
  }
  async function toggleStep(entry,item,control) {
    const selected=control.checked;
    control.disabled=true;
    const checklist=entry.checklist.map(row=>row.id===item.id?{...row,done:selected}:row);
    try{
      await request("/api/entries/"+entry.id,{method:"PATCH",json:{revision:entry.revision,checklist}});
      announce("Checklist saved.");await refreshEntries({quiet:true});
    }catch(err){
      control.checked=item.done;announce(err.status===409?"This job changed on another workstation. Review its latest checklist before ticking the step.":err.message);
      if(err.status===409)await refreshEntries({quiet:true});
    }finally{control.disabled=false;}
  }
  async function changeProgress(entry,next,control,{canUndo=false}={}) {
    if(pendingProgress.has(entry.id))return;
    const focused=document.activeElement===control;
    const scope=scopeKey();
    control.disabled=true;
    pendingProgress.add(entry.id);
    let saved;
    try{
      const response=await request("/api/entries/"+entry.id,{method:"PATCH",json:{revision:entry.revision,progress:next}});
      saved=response.entry;
      await refreshEntries({quiet:true});
    }catch(err){
      if(err.status===409){
        announce(err.current?"This entry changed on another workstation. Review the latest version before updating it.":err.message);
        await refreshEntries({catalog:!err.current,quiet:true});
      }else{
        announce(err.message,undoProgress);
      }
      return;
    }finally{
      pendingProgress.delete(entry.id);control.disabled=false;
      const replacement=$("result").querySelector(`[data-entry="${entry.id}"] .mark-done`);
      if(replacement)replacement.disabled=false;
    }
    announce(canUndo ? "Marked done: "+saved.title : "Progress restored: "+saved.title,canUndo?{entry:saved,previous:entry.progress}:null);
    if(focused && scope===scopeKey() && (document.activeElement===document.body || document.activeElement===control)){
      const rowAction=$("result").querySelector(`[data-entry="${saved.id}"] .mark-done`);
      (canUndo?$("undo-progress"):rowAction || $("dismiss-feedback")).focus();
    }
  }
  function card(e) {
    const r=el("article",null,"record"), detail=el("div"), title=button(e.title,()=>openEntry(e),"record-title");
    r.dataset.entry=String(e.id);title.title="Open entry";detail.append(title);
    const sub=el("div",null,"record-sub");
    function addMeta(key,...content) {
      const bit=el("span",null,"log-meta-bit");
      bit.setAttribute("data-col",key);
      bit.append(...content);
      sub.append(bit);
    }
    addMeta("type",el("span",types[e.type]||e.type));
    if(state.tabId==="all")addMeta("tab",el("span",tabName(e.tabId)));
    const n=(e.attachments||[]).length;
    if(n)addMeta("files",icon("clip"),el("span",n+(n===1?" file":" files")));
    detail.append(sub);
    if(e.notes){const notes=el("p",e.notes,"record-notes");notes.setAttribute("data-col","notes");detail.append(notes);}
    if(e.extraDescription){const extra=el("p",e.extraDescription,"record-extra");extra.setAttribute("data-col","description");detail.append(extra);}
    const refs=describe(e),links=el("div",null,"record-links");
    for(const [field,label,col] of [["equipmentName","Equipment","equipment"],["locationName","Location","location"]])if(refs[field]){
      const span=el("span",refs[field]);span.title=label;span.setAttribute("data-col",col);links.append(span);
    }
    if(refs.effectivePin){const a=el("a",refs.pinLabel);a.href=planLink(refs.effectivePin);a.title="View job pin on the general arrangement";a.setAttribute("data-col","location");links.append(a);}
    if(links.children.length) detail.append(links);
    const steps=e.checklist||[];
    if(steps.length) {
      const list=el("details",null,"card-steps");
      list.setAttribute("data-col","checklist");list.open=expandedChecks.has(e.id);
      list.addEventListener("toggle",()=>{if(list.isConnected){if(list.open)expandedChecks.add(e.id);else expandedChecks.delete(e.id);}});
      list.append(el("summary","Checklist · "+steps.filter(s=>s.done).length+" of "+steps.length+" done"));
      for(const item of steps){
        const label=el("label",null,"compact-step"),tick=el("input");tick.type="checkbox";tick.checked=item.done;
        tick.addEventListener("change",()=>toggleStep(e,item,tick));label.append(tick,el("span",item.text));list.append(label);
      }detail.append(list);
    }
    const actions=el("div",null,"record-actions"),status=el("div",null,"states");
    const prio=el("span",priorities[e.priority]||e.priority,"pill priority-"+e.priority),prog=el("span",progress[e.progress]||e.progress,"pill progress-"+e.progress);
    prio.title="Priority";prog.title="Progress";prio.setAttribute("aria-label",prio.textContent+" priority");
    prio.setAttribute("data-col","priority");prog.setAttribute("data-col","progress");status.append(prio,prog);actions.append(status);
    if(e.progress!=="done"){
      const done=button("Mark done",()=>changeProgress(e,"done",done,{canUndo:true}),"mark-done");
      done.prepend(icon("check"));done.setAttribute("aria-label","Mark done: "+e.title);done.setAttribute("data-col","progress");
      done.disabled=pendingProgress.has(e.id);actions.append(done);
    }
    r.append(detail,actions);return r;
  }
  function render() {
    const ready=dataReady(),rows=matches(), box=$("result");box.setAttribute("aria-busy",String(state.loading));
    const stats=view==="statistics" && ready;
    $("statistics").hidden=!stats;box.hidden=stats;
    $("entries-view").setAttribute("aria-pressed",String(!stats));$("stats-view").setAttribute("aria-pressed",String(stats));
    $("stats-view").disabled=!ready;
    if(stats)updateStats(rows);
    const unfinished=dateMode==="all" && $("fprogress").value==="unfinished";
    $("today").setAttribute("aria-pressed",String(dateMode==="day" && $("day").value===today()));
    $("unfinished").setAttribute("aria-pressed",String(unfinishedShortcut));
    $("allmode").setAttribute("aria-pressed",String(dateMode==="all" && !unfinishedShortcut));
    $("daymode").setAttribute("aria-pressed",String(dateMode==="day"));
    $("rangemode").setAttribute("aria-pressed",String(dateMode==="range"));
    $("datepick").hidden=dateMode!=="day";$("range-picker").hidden=dateMode!=="range";
    const active=filterIds.filter(id=>$(id).value && (id!=="fprogress" || !unfinishedShortcut)).length;
    $("filtercount").hidden=!active;$("filtercount").textContent=String(active);
    $("print").disabled=!ready || !rows.length;$("entrycount").textContent=ready?rows.length+(rows.length===1?" entry":" entries"):"";
    $("listhead").textContent=unfinished?"Unfinished work":printScope()[0];
    box.replaceChildren();
    if(stats)return;
    if(!ready){box.append(el("p",state.loading?"Loading the log…":"The shared log could not be loaded.","empty"));return;}
    if(!rows.length){
      const searched=$("search").value.trim()||active;
      const area=el("div",null,"empty"),text=searched?"No entries match your search or filters.":unfinished?"No unfinished entries.":dateMode==="day"?"No entries for this day.":"No entries in this view.";
      area.append(el("p",text));
      const actions=el("div",null,"empty-actions");
      if(searched)actions.append(button("Clear search and filters",()=>resetFilters(),"text-btn"));
      else actions.append(button("New entry",()=>openEntry(),"primary"));
      if(dateMode!=="all" || unfinishedShortcut)actions.append(button("Show all dates",()=>showPreset("all"),"text-btn"));
      area.append(actions);
      box.append(area);return;
    }
    const fragment=document.createDocumentFragment();
    let last="",section;
    for(const e of rows.slice(0,state.limit)) {
      if(e.date!==last){section=el("div",null,"day-section");if(dateMode!=="day"){const head=el("h3",null,"day-title");head.append(icon("calendar"),el("span",dayLabel(e.date)));section.append(head);}fragment.append(section);last=e.date;}
      section.append(card(e));
    }
    if(rows.length>state.limit)fragment.append(button("Show more entries ("+(rows.length-state.limit)+" remaining)",()=>{state.limit+=pageSize;render();},"text-btn"));
    box.append(fragment);
  }
  function resetFilters(clearSearch=true) {
    for(const id of filterIds)if(id!=="fprogress" || !unfinishedShortcut)$(id).value="";
    if(clearSearch)$("search").value="";
    state.limit=pageSize;render();
  }
  function getFields() {
    const basic=Object.fromEntries(Object.entries(fields).map(([k,id])=>{
      const v=$(id).value;return [k,k==="tabId"?Number(v):k==="title"?v.trim():v];
    }));
    return {...basic,checklist:checkFields(draft.steps),...(assignment?.getValue() || draft.assignment)};
  }
  function normalized(data) {
    return {...data,extraDescription:data?.extraDescription||"",checklist:checkFields(data?.checklist),...selectionFallback(data)};
  }
  function equal(a,b) {return a===b || JSON.stringify(a)===JSON.stringify(b);}
  function diff(base, current) {
    const original=normalized(base);
    return Object.fromEntries([...Object.keys(fields),...complexKeys].filter(k=>!equal(current[k],original[k])).map(k=>[k,current[k]]));
  }
  function fillFields(data) {
    for(const [key,id] of Object.entries(fields))$(id).value=String(data[key]??"");
    draft.steps=checkFields(data.checklist);showChecklist();draft.assignment=selectionFallback(data);
    assignment?.setValue(draft.assignment);
    updateSettingsSummary();updateReferenceSummary();
  }
  function updateSettingsSummary() {
    if(!draft)return;
    const date=$("edate").value, tab=$("etab").selectedOptions[0]?.textContent;
    $("ecrumb").textContent=[draft.bookName,tab,date && dayLabel(date)].filter(Boolean).join(" · ");
    const priority=$("epriority").value;
    $("settings-summary").textContent=[types[$("etype").value],progress[$("eprogress").value],priority!=="normal" && priorities[priority]].filter(Boolean).join(" · ");
  }
  function updateJobSummary() {
    const count=checkFields(draft?.steps).length;
    $("job-summary").textContent=[$("edescription").value.trim() && "Description",count && count+(count===1?" step":" steps")].filter(Boolean).join(" · ");
  }
  function updateReferenceSummary() {
    if(!draft)return;
    const refs=describe(assignment?.getValue() || draft.assignment);
    $("reference-summary").textContent=[refs.equipmentName,refs.locationName,refs.effectivePin && "Plan pin"].filter(Boolean).join(" · ");
  }
  function draftTabs(b) {return b.tabs.map(t=>option(t.id,t.name));}
  function defaultFields() {return {date:dateMode==="day" && validDay($("day").value)?$("day").value:today(),type:"todo",tabId:state.tabId==="all"?book().tabs[0].id:state.tabId,title:"",notes:"",priority:"normal",progress:"planned"};}
  function openEntry(entry=null,defaults={}) {
    const b=book();if(!b?.tabs.length)return;
    const initial=entry||{...defaultFields(),...defaults};
    draft={bookId:b.id,bookName:b.name,base:entry,initial:{...initial},queued:[],removed:new Set(),attachments:[...(entry?.attachments||[])],key:freshKey(),creation:null,conflict:null};
    for(const id of ["entry-settings","entry-details","entry-references","entry-files"])$(id).open=false;
    $("etab").replaceChildren(...draftTabs(b));fillFields(initial);$("etitle").textContent=entry?"Edit entry":"New entry";
    $("conflict").hidden=true;$("savehint").textContent="";alertText("eerror","");lockEditor(false);drawFiles();
    $("editor").showModal();$("etitleinput").focus();
  }
  function lockEditor(flag) {
    busy=flag;
    for(const id of [...Object.values(fields),"files","choose","ex","ecancel","applymine","reloadentry"]) $(id).disabled=flag;
    $("step-fields").disabled=flag;
    assignment?.setDisabled?.(flag);
    $("delete-entry").hidden=!draft?.base;
    $("delete-entry").disabled=flag || Boolean(draft?.conflict);
    $("esave").disabled=flag || Boolean(draft?.conflict);
    $("esave").textContent=flag?"Saving…":"Save entry";
    $("entryform").setAttribute("aria-busy",String(flag));
  }
  function isDirty() {
    if(!draft)return false;
    return Boolean(draft.queued.length || draft.removed.size || Object.keys(diff(draft.base||draft.initial,getFields())).length || draft.creation&&!draft.base);
  }
  function finishEditor() {
    if(draft)for(const q of draft.queued)if(q.thumb)URL.revokeObjectURL(q.thumb);
    draft=null;$("editor").close();lockEditor(false);refreshEntries({quiet:true});
  }
  function cancelEditor() {
    if(busy||!draft)return;
    if(isDirty() && !window.confirm("Close this entry and discard the edits and queued attachments still in the form?"))return;
    finishEditor();
  }
  const prettySize = bytes => bytes<1024?bytes+" B":bytes<1048576?Math.ceil(bytes/1024)+" KiB":(bytes/1048576).toFixed(1)+" MiB";
  function addFiles(list) {
    if(!draft||busy)return;
    const oversize=[];
    for(const file of list) {
      if(file.size>MAX_FILE){oversize.push(file.name+" exceeds 25 MiB");continue;}
      const thumb=["image/jpeg","image/png","image/gif","image/webp"].includes(file.type)?URL.createObjectURL(file):null;
      draft.queued.push({file,key:freshKey(),thumb,error:"",uploading:false});
    }
    $("files").value="";alertText("eerror",oversize.length?oversize.join("\n"):"");drawFiles();
  }
  function drawFiles() {
    const ul=$("filelist");ul.replaceChildren();if(!draft)return;
    const count=draft.attachments.length-draft.removed.size+draft.queued.length;
    $("attachment-summary").textContent=count?count+(count===1?" file":" files"):"";
    function tile(url,target,label) {
      const t=el(target?"a":"span",null,"file-tile");
      if(target){t.href=target;t.target="_blank";t.rel="noopener";t.title="View "+label;t.setAttribute("aria-label",t.title);}
      if(url){const img=el("img");img.alt="";img.src=url;img.loading="lazy";img.decoding="async";img.addEventListener("error",()=>t.replaceChildren(icon("clip")),{once:true});t.append(img);}
      else t.append(icon("clip"));return t;
    }
    for(const a of draft.attachments) {
      const marked=draft.removed.has(a.id),row=el("li",null,marked?"removed":""),copy=el("div",null,"file-copy");
      const url="/api/attachments/"+encodeURIComponent(a.id),preview=a.isImage?url+"/preview":null;
      const link=el("a",a.name);link.href=url;link.download=a.name;
      copy.append(link,el("small",prettySize(a.size)+(marked?" · removal queued":"")));
      const change=button(marked?"Undo":"Remove",()=>{if(draft.removed.has(a.id))draft.removed.delete(a.id);else draft.removed.add(a.id);drawFiles();},"text-btn");
      change.disabled=busy;row.append(tile(preview,preview,a.name),copy,change);ul.append(row);
    }
    for(const q of draft.queued) {
      const row=el("li"),copy=el("div",null,"file-copy");
      copy.append(el("strong",q.file.name),el("small",prettySize(q.file.size)+" · "+(q.error|| (q.uploading?"Uploading…":"Ready to upload"))));
      const remove=button("Remove",()=>{if(q.thumb)URL.revokeObjectURL(q.thumb);draft.queued=draft.queued.filter(x=>x!==q);drawFiles();},"text-btn");
      remove.disabled=busy;row.append(tile(q.thumb,null,q.file.name),copy,remove);ul.append(row);
    }
  }
  function conflictInfo(current) {
    draft.conflict=current;$("conflict").hidden=false;$("esave").disabled=true;const out=$("currentversion");out.replaceChildren();
    const tab=tabName(current.tabId);
    const links=describe(current);
    for(const s of [current.title,dayLabel(current.date)+" · "+tab+" · "+types[current.type]+" · "+priorities[current.priority]+" · "+progress[current.progress],current.notes||"No notes",current.extraDescription,links.equipmentName,links.locationName,links.pinLabel,...(current.checklist||[]).map(row=>(row.done?"[x] ":"[ ] ")+row.text)].filter(Boolean))out.append(el("p",s,"version"));
    for(const file of current.attachments||[])out.append(el("p","Attachment · "+file.name,"version"));
    $("conflict").scrollIntoView({block:"nearest"});
  }
  function adoptBase(entry,updateFields) {
    draft.base=entry;draft.initial={...entry};draft.attachments=[...(entry.attachments||[])];
    draft.removed=new Set([...draft.removed].filter(id=>draft.attachments.some(a=>a.id===id)));
    if(updateFields)fillFields(entry);
    $("etitle").textContent="Edit entry";draft.conflict=null;$("conflict").hidden=true;
  }
  async function deleteEntry() {
    if(!draft?.base || busy || draft.conflict)return;
    const {id,title,revision}=draft.base;
    const attachmentIds=draft.attachments.map(file=>file.id).sort((a,b)=>a-b);
    if(!window.confirm('Delete “'+title+'” from the shared log?\n\nThis permanently removes the task, checklist, attachments and job pin for everyone. Unsaved changes will also be lost.'))return;
    lockEditor(true);
    $("esave").textContent="Save entry";
    $("savehint").textContent="Deleting…";
    alertText("eerror","");
    try {
      await request("/api/entries/"+id,{method:"DELETE",json:{revision,attachmentIds}});
      expandedChecks.delete(id);
      state.entries=state.entries.filter(entry=>entry.id!==id);
      finishEditor();
      render();
      announce("Task deleted.");
    } catch(err) {
      if(err.status===409 && err.current)conflictInfo(err.current);
      alertText("eerror",err.message);
    } finally {
      lockEditor(false);
      $("savehint").textContent="";
    }
  }
  async function sendEntry(event) {
    event?.preventDefault();
    if(!draft || busy || draft.conflict || !$("entryform").reportValidity())return;
    const desired=getFields();
    if(!desired.title || !validDay(desired.date)){alertText("eerror","Enter a title and a valid log date.");return;}
    lockEditor(true);drawFiles();alertText("eerror","");$("savehint").textContent="Saving entry…";
    try {
      if(!draft.base){
        draft.creation ||= {...desired};
        const saved=await request("/api/entries",{method:"POST",json:draft.creation,headers:{"Idempotency-Key":draft.key}});
        // A previous response may have been lost. Replay that request, then apply
        // any changes made while disconnected to the existing record.
        const delta=diff(draft.creation,desired),savedFields=normalized(saved.entry);
        Object.assign(desired,Object.fromEntries([...Object.keys(fields),...complexKeys].map(k=>[k,savedFields[k]])),delta);
        adoptBase(saved.entry,false);fillFields(desired);
      }
      const changed=diff(draft.base,desired);
      if(Object.keys(changed).length) {
        try {
          const res=await request("/api/entries/"+draft.base.id,{method:"PATCH",json:{revision:draft.base.revision,...changed}});
          adoptBase(res.entry,true);
        } catch(err) {
          if(err.status!==409 || !err.current)throw err;
          const current=err.current.entry || err.current;
          const savedFields=normalized(current);
          if(Object.keys(changed).every(k=>equal(savedFields[k],changed[k])))adoptBase(current,true);
          else {conflictInfo(current);return;}
        }
      }
      const failed=[];
      for(const q of [...draft.queued]){
        q.error="";q.uploading=true;$("savehint").textContent="Uploading "+q.file.name+"…";drawFiles();
        try {
          const url="/api/entries/"+draft.base.id+"/attachments?name="+encodeURIComponent(q.file.name);
          const a=await request(url,{method:"POST",body:q.file,headers:{"Content-Type":"application/octet-stream","Idempotency-Key":q.key}});
          if(!draft.attachments.some(item=>item.id===a.id))draft.attachments.push(a);
          draft.queued=draft.queued.filter(item=>item!==q);if(q.thumb)URL.revokeObjectURL(q.thumb);
        } catch(err) {q.error=err.message;failed.push(q.file.name);}
        q.uploading=false;drawFiles();
      }
      if(failed.length){
        alertText("eerror","The entry is saved. "+failed.length+(failed.length===1?" attachment still needs":" attachments still need")+" uploading. Save again to retry, or remove the queued files.");return;
      }
      for(const id of [...draft.removed]){
        $("savehint").textContent="Removing attachment…";
        try {await request("/api/attachments/"+encodeURIComponent(id),{method:"DELETE"});}
        catch(err){if(err.status!==404)throw err;}
        draft.removed.delete(id);draft.attachments=draft.attachments.filter(a=>a.id!==id);
      }
      const savedId=draft.base.id,changedView=state.tabId!=="all"&&state.tabId!==desired.tabId || dateMode==="day" && $("day").value!==desired.date;
      finishEditor();announce("Entry saved."+ (changedView?" Open its tab and date to see it.":""));
      if(savedId && !changedView) window.setTimeout(()=>{if($("msg").textContent==="Entry saved.")announce("");},6000);
    } catch(err) {
      if(!draft.base && [400,404,413,422].includes(err.status)){draft.creation=null;draft.key=freshKey();}
      alertText("eerror",err.message);
    }
    finally{lockEditor(false);if(draft){$("savehint").textContent="";drawFiles();}}
  }
  $("reloadentry").addEventListener("click",()=>{
    if(!draft?.conflict)return;adoptBase(draft.conflict,true);lockEditor(false);drawFiles();alertText("eerror","");
  });
  $("applymine").addEventListener("click",()=>{
    if(!draft?.conflict)return;
    const edits=diff(draft.base,getFields()),current=draft.conflict;
    if(edits.checklist){
      // Keep independent edits made on another PC. A saved conflict review
      // applies this officer's changed fields only, including individual steps.
      const before=new Map((draft.base.checklist||[]).map(step=>[step.id,step]));
      const mine=new Map(edits.checklist.map(step=>[step.id,step]));
      const combined=[];
      for(const saved of current.checklist||[]){
        const old=before.get(saved.id), local=mine.get(saved.id);
        if(!old || local){
          combined.push(old && local ? {id:saved.id,text:old.text===local.text?saved.text:local.text,
            done:old.done===local.done?saved.done:local.done} : saved);
        }
        mine.delete(saved.id);
      }
      for(const [id,local] of mine) if(!before.has(id) || !equal(before.get(id),local))combined.push(local);
      edits.checklist=combined;
    }
    adoptBase(current,true);fillFields({...current,...edits});lockEditor(false);drawFiles();sendEntry();
  });

  const orgActions={newbook:"New workbook",renamebook:"Rename workbook",newtab:"Add tab",renametab:"Rename tab"};
  function openOrg(action,{bookId=state.bookId,tabId=state.tabId,previous="",revision}={}) {
    if(!book())return;
    org={action,bookId,tabId,revision,key:freshKey(),pending:null};
    $("otitle").textContent=orgActions[action];$("oname").value=previous;
    $("osave").textContent=action.startsWith("new")?"Create":"Save";alertText("oerror","");
    $("organizer").showModal();$("oname").focus();$("oname").select();
  }
  function closeOrg() {if(!orgBusy){org=null;$("organizer").close();}}
  function lockOrg(flag) {orgBusy=flag;for(const id of ["ox","ocancel","osave","oname"])$(id).disabled=flag;}
  async function saveOrg(event) {
    event.preventDefault();if(!org||orgBusy)return;
    const name=$("oname").value.trim();if(!name){alertText("oerror","Enter a name.");return;}
    lockOrg(true);alertText("oerror","");
    try {
      const {action,bookId,tabId,revision}=org,creating=action.startsWith("new");
      const urls={newbook:"/api/workbooks",newtab:"/api/workbooks/"+bookId+"/tabs",renamebook:"/api/workbooks/"+bookId,renametab:"/api/tabs/"+tabId};
      if(creating && org.pending && org.pending!==name) {org.key=freshKey();}
      org.pending=name;
      const saved=await request(urls[action],{method:creating?"POST":"PATCH",json:creating?{name}:{name,revision},headers:creating?{"Idempotency-Key":org.key}:{}});
      if(action==="newbook"){state.bookId=saved.workbook.id;state.tabId=saved.workbook.tabs?.[0]?.id??null;}
      if(action==="newtab"){state.bookId=bookId;state.tabId=saved.tab.id;}
      if(creating){saveSelection();resetFilters();}
      $("organizer").close();org=null;
      await Promise.all([refreshEntries({catalog:true,quiet:!creating}),workspaceManager?.reload(action==="newbook"?saved.workbook.id:bookId)]);
      announce(name+" saved.");
    }catch(err){
      alertText("oerror",err.message);
      if(err.status===409){refreshEntries({catalog:true,quiet:true});workspaceManager?.reload();}
    }
    finally{lockOrg(false);}
  }
  const workspaceManager=window.ChiefLogWorkspaces?.bind({request,bookId:()=>state.bookId,onOrganise:openOrg,onSaved:()=>refreshEntries({catalog:true,quiet:true})});
  $("configure").addEventListener("click",()=>workspaceManager?.open());
  assignment=window.IOSShipPicker?.mount($("entry-assignment"),{onChange:updateReferenceSummary});
  if(!assignment)$("entry-assignment").textContent="The plan tools could not load. Reopen the log from the ship's server to set equipment and locations.";
  window.addEventListener("shipcatalogchange",event=>{updateShip(event.detail);updateReferenceSummary();render();});
  $("add-step").addEventListener("click",()=>addStep());
  for(const id of ["edate","etab","etype","epriority","eprogress"])$(id).addEventListener("change",updateSettingsSummary);
  $("edate").addEventListener("invalid",()=>{$("entry-settings").open=true;});
  $("edescription").addEventListener("input",updateJobSummary);
  $("entries-view").addEventListener("click",()=>selectView("entries"));
  $("stats-view").addEventListener("click",()=>selectView("statistics"));
  $("fromdate").value=today();$("todate").value=today();
  $("rangemode").addEventListener("click",()=>setMode("range"));
  for(const id of ["fromdate","todate"])$(id).addEventListener("change",()=>{
    if(!validDay($(id).value))$(id).value=today();
    if($("fromdate").value>$("todate").value)$(id==="fromdate"?"todate":"fromdate").value=$(id).value;
    setMode("range");
  });
  options($("etype"),types);options($("epriority"),priorities);options($("eprogress"),progress);
  options($("ftype"),types,"All types");options($("fpriority"),priorities,"All priorities");options($("fprogress"),progressFilters,"All progress");
  $("etitleinput").maxLength=240;$("enotes").maxLength=40000;$("oname").maxLength=100;
  $("day").value=today();restoreSelection();
  $("book").addEventListener("change",()=>{
    state.bookId=Number($("book").value);state.tabId=null;pickValidScope();setScopeView();saveSelection();showScopes();state.limit=pageSize;refreshEntries();
  });
  $("tabplus").addEventListener("click",()=>openOrg("newtab"));
  document.addEventListener("click",e=>{if(!$("log-options").contains(e.target) && !e.target.closest("dialog"))$("log-options").open=false;});
  document.addEventListener("keydown",e=>{if(e.key==="Escape" && $("log-options").open && !document.querySelector("dialog[open]")){$("log-options").open=false;$("log-options").querySelector("summary").focus();}});
  $("orgform").addEventListener("submit",saveOrg);$("ox").addEventListener("click",closeOrg);$("ocancel").addEventListener("click",closeOrg);
  $("organizer").addEventListener("cancel",e=>{e.preventDefault();closeOrg();});
  $("refresh").addEventListener("click",()=>{
    $("log-options").open=false;$("log-options").querySelector("summary").focus();refreshEntries({catalog:true});
  });
  $("retry").addEventListener("click",()=>refreshEntries({catalog:true}));
  $("daymode").addEventListener("click",()=>setMode("day"));$("allmode").addEventListener("click",()=>showPreset("all"));
  $("date-toggle").addEventListener("click",()=>setPanel("date-toggle","date-controls",$("date-controls").hidden));
  $("unfinished").addEventListener("click",()=>showPreset("unfinished"));
  $("day").addEventListener("change",()=>{if(!validDay($("day").value))$("day").value=today();setMode("day");});
  $("today").addEventListener("click",()=>showPreset("today"));$("prev").addEventListener("click",()=>changeDay(-1));$("next").addEventListener("click",()=>changeDay(1));
  $("filtertoggle").addEventListener("click",()=>setPanel("filtertoggle","filterbar",$("filterbar").hidden));
  $("clearfilters").addEventListener("click",()=>resetFilters(false));
  for(const id of filterIds)$(id).addEventListener("change",()=>{if(id==="fprogress")unfinishedShortcut=false;state.limit=pageSize;render();});
  $("search").addEventListener("input",()=>{state.limit=pageSize;render();});
  $("add").addEventListener("click",()=>openEntry());
  $("undo-progress").addEventListener("click",()=>{if(undoProgress)changeProgress(undoProgress.entry,undoProgress.previous,$("undo-progress"));});
  $("dismiss-feedback").addEventListener("click",()=>{announce("");$("add").focus({preventScroll:true});});
  $("delete-entry").addEventListener("click",deleteEntry);
  $("entryform").addEventListener("submit",sendEntry);
  for(const id of ["ecancel","ex"])$(id).addEventListener("click",cancelEditor);
  $("editor").addEventListener("cancel",e=>{e.preventDefault();cancelEditor();});
  $("choose").addEventListener("click",()=>$("files").click());$("files").addEventListener("change",e=>addFiles(e.target.files));
  for(const name of ["dragenter","dragover","drop"])document.addEventListener(name,event=>{
    if(!Array.from(event.dataTransfer?.types||[]).includes("Files"))return;
    event.preventDefault();
    const area=$("drop"), section=$("entry-files");
    if(!draft || busy || !section.contains(event.target)){area.classList.remove("drag");event.dataTransfer.dropEffect="none";return;}
    section.open=true;
    event.dataTransfer.dropEffect="copy";
    area.classList.toggle("drag",name!=="drop");if(name==="drop")addFiles(event.dataTransfer.files);
  });
  $("drop").addEventListener("dragleave",event=>{if(!$("drop").contains(event.relatedTarget))$("drop").classList.remove("drag");});
  document.addEventListener("dragend",()=>$("drop").classList.remove("drag"));
  $("print").addEventListener("click",async()=>{
    try{
      if(!window.ChiefLogPrint)throw new Error("The print files could not be loaded. Check the data folder on the server.");
      await window.ChiefLogPrint.open(printView());
    }catch(err){announce(err.message||"Could not prepare the print view.");}
  });
  window.ChiefLogPrint?.bind(printView);
  window.addEventListener("beforeunload",e=>{if(isDirty() || busy){e.preventDefault();e.returnValue="";}});
  const autoRefresh=()=>{if(location.protocol!=="file:" && !document.hidden && !draft && !org && !state.loading && !document.querySelector("dialog[open]"))refreshEntries({catalog:true,quiet:true});};
  document.addEventListener("visibilitychange",autoRefresh);window.addEventListener("focus",autoRefresh);window.setInterval(autoRefresh,45000);
  async function start() {
    await refreshEntries({catalog:true});
    if(!location.search)return;
    const query=new URLSearchParams(location.search);
    if(query.get('newJob')==='1' && dataReady()){
      const equipment=state.ship.equipment.find(e=>e.id===Number(query.get('equipmentId')));
      const place=state.ship.locations.find(l=>l.id===Number(query.get('locationId')));
      const pin=query.has('x') && query.has('y') && window.IOSShipPicker?.point({
        sectionId:query.get('sectionId'),x:Number(query.get('x')),y:Number(query.get('y'))
      });
      if(!equipment && !place && !pin){announce('The selected plan item is unavailable. Refresh Ship plans.');return;}
      if(!book().tabs.length){announce('Create a tab for the new job first.');return;}
      openEntry(null,{type:'job',date:today(),equipmentId:equipment?.id ?? null,
        locationId:place?.id ?? equipment?.locationId ?? null,planPin:pin || null});
      history.replaceState(null,'',location.pathname);
      return;
    }
    const raw=query.get("entry");
    if(!raw||!/^\d+$/.test(raw))return;
    try {
      const {entry}=await request("/api/entries/"+raw);
      const target=state.books.find(b=>b.tabs.some(t=>t.id===entry.tabId));
      if(!target){announce("This job is in an archived workbook or tab. Restore it in Manage workbooks to edit it.");return;}
      state.bookId=target.id;state.tabId=entry.tabId;saveSelection();view="entries";setDay(entry.date);showScopes();
      await refreshEntries();if(dataReady())openEntry(entry);
    }catch(err){announce(err.message);}
  }
  start();
})();
