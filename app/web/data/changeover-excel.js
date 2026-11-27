/* Read a local crew-change .xlsx. Uses the onboard planner's OOXML reader conventions. */
window.CrewExcel = (() => {
  "use strict";
  const elements=(parent,name)=>Array.from(parent.getElementsByTagNameNS("*",name));
  const cellText=c=>c ? c.value.trim() : "";
  const daysInMs=86400000;
  async function readXml(zip, path) {
    const entry = zip.file(path);
    if (!entry) throw new Error("The workbook is missing a required Excel component (" + path + ").");
    const content = await entry.async("string");
    const doc = new DOMParser().parseFromString(content, "application/xml");
    if (elements(doc, "parsererror").length) throw new Error("Excel data could not be read from " + path + ".");
    return doc;
  }

  function filePath(base, target) {
    if (!target || /^(?:[a-z]+:|\/\/)/i.test(target)) {
      throw new Error("The worksheet must be stored inside the workbook.");
    }
    const segments = target.startsWith("/") ? [] : base.split("/").slice(0, -1);
    for (const part of target.split("/")) {
      if (part === "..") segments.pop();
      else if (part && part !== ".") segments.push(part);
    }
    return segments.join("/");
  }

  function richText(node) {
    if (!node) return "";
    return elements(node, "t").filter(t => t.parentNode.localName !== "rPh")
      .map(t => t.textContent).join("");
  }

  function readRow(row, sharedStrings) {
    const cells = new Map();
    for (const c of elements(row, "c")) {
      const ref = c.getAttribute("r") || "";
      const col = ref.match(/^[A-Z]+/i)?.[0].toUpperCase();
      if (!col) continue;
      const type = c.getAttribute("t") || "n";
      const raw = elements(c, "v")[0]?.textContent || "";
      let value = raw;
      if (type === "s") value = raw ? sharedStrings[Number(raw)] || "" : "";
      if (type === "inlineStr") value = richText(elements(c, "is")[0]);
      cells.set(col, { value, type, ref, formula:elements(c,"f").length>0 });
    }
    return cells;
  }

  function isoDate(year, month, day) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    return d.toISOString().slice(0, 10);
  }

  function dateValue(cell, date1904) {
    const s = cellText(cell);
    if (!s || ["e", "b"].includes(cell.type)) return null;
    if (cell.type === "n" && /^\d+(\.\d+)?$/.test(s)) {
      const serial = Math.floor(Number(s));
      if (serial < (date1904 ? 0 : 1) || serial > 2958465 || (!date1904 && serial === 60)) return null;
      const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
      const date = new Date(epoch + serial * daysInMs);
      return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
    }
    // Excel's ISO cells may include a time. UK written dates are day first.
    let match = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(s);
    if (match) return isoDate(+match[1], +match[2], +match[3]);
    match = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(s);
    if (match) return isoDate(+match[4], +match[3], +match[1]);
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    match = /^(\d{1,2})[\s-]+([a-z]{3,9})[\s,-]+(\d{4})$/i.exec(s);
    if (match) {
      const month = months.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
      if (month) return isoDate(+match[3], month, +match[1]);
    }
    return null;
  }

  const format = value => value.trim().toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
  const groups = ["Off signers","Changes","On signers","Officers and petty officers"];
  const sections = new Map(groups.map((g,i)=>[format(g),i]));
  sections.set("OFF SIGNERS",0); sections.set("ON SIGNERS",2);
  sections.set("OFFSIGNERS",0); sections.set("ONSIGNERS",2);
  sections.set("OFFICERS PETTY OFFICERS",3);
  const columnIndex = letters => [...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
  function column(number) {
    let result="";
    while (number>0){number--;result=String.fromCharCode(65+number%26)+result;number=Math.floor(number/26);}
    return result;
  }
  function readCell(c, clock=false) {
    if (!c) return "";
    if (c.type==="e" || (c.formula && !cellText(c))) throw new Error("Check cell "+c.ref+" in Excel, recalculate the workbook and save it before importing.");
    if (clock && c.type==="n" && cellText(c) && Number(c.value)>=0 && Number(c.value)<1) {
      const minutes=Math.round(Number(c.value)*1440)%1440;
      return String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0");
    }
    return cellText(c);
  }
  function locateHeader(rows) {
    for (const [index,row] of rows.entries()) {
      const map=new Map(Array.from(row,([col,c])=>[format(cellText(c)),col]));
      const cols=[map.get("POSITION"),map.get("NAME"),map.get("DAY NIGHT"),map.get("SIGN ON OFF")];
      if (cols.every(Boolean)) return {index,cols};
    }
  }
  function parseTemplate(rows, header, date1904, fileName) {
    const head=rows[header.index], fixed=header.cols;
    const start=Math.max(...fixed.map(columnIndex))+1;
    const dateColumns=[start,start+1,start+2].map(column);
    const calendar=dateColumns.map(col=>dateValue(head.get(col),date1904));
    if(calendar.some(d=>!d) || !(calendar[0]<calendar[1] && calendar[1]<calendar[2]))
      throw new Error("The roster header must contain three valid dates in chronological order. Check the dates in Excel and save the workbook.");
    if(dateValue(head.get(column(start+3)),date1904))
      throw new Error("This workbook has a fourth dated column. This tool supports three dated working-hours columns.");
    const sourceDate=calendar[1];
    const offsets=calendar.map(d=>(Date.parse(d+"T12:00:00Z")-Date.parse(sourceDate+"T12:00:00Z"))/daysInMs);
    const intro=rows.slice(0,header.index).flatMap(row=>Array.from(row.values(),cellText)).filter(Boolean);
    const sourceHeading=intro.find(v=>/\b(?:CREW\s*CHANGE(?:OVER)?|CHANGEOVER)\b/i.test(v)) || intro[0] || "";
    const withoutDate=sourceHeading.replace(/\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[.\/-]\d{1,2}(?:[.\/-]\d{2,4})?)\b/g,"").trim().replace(/[\s·–—-]+$/,"").trim();
    const title=!withoutDate||/^crew\s*change$/i.test(withoutDate)?"Crew change":withoutDate;
    const shiftLine=which=> {
      const re=new RegExp("^"+which+"\\s+shift\\s*[:–-]?\\s*","i");
      const raw=intro.find(v=>re.test(v));
      return raw?raw.replace(re,"").trim():"";
    };
    const watchLine=intro.find(v=>!/^\s*(?:day|night)\s+shift/i.test(v) && /(?:^|[-–—\s])(?:DAY|NIGHT)\s*$/i.test(v));
    const watch=watchLine?.match(/(DAY|NIGHT)\s*$/i)?.[1].toUpperCase()||"";
    const parsed=groups.map(name=>({name,rows:[]})), found=new Set();
    const rosterCols=[...fixed,...dateColumns];
    let section=null;
    for(const row of rows.slice(header.index+1)) {
      const filled=rosterCols.map(col=>row.get(col)).filter(c=>cellText(c)||c?.formula);
      if(!filled.length) continue;
      const nextSection=filled.length===1 ? sections.get(format(cellText(filled[0]))) : undefined;
      if(nextSection!==undefined) {
        if(found.has(nextSection))throw new Error("The crew-change sheet has more than one "+groups[nextSection]+" section.");
        found.add(nextSection);section=nextSection;continue;
      }
      if(section===null) throw new Error("The crew rows must follow a named section such as OFF SIGNERS.");
      const values=rosterCols.map((col,i)=>readCell(row.get(col),i>=4));
      for (const i of [2,3]) {
        const v=values[i].toUpperCase();
        if(["DAY","NIGHT","OFF","ON","NO CHANGE","CHANGE"].includes(v)) values[i]=v;
      }
      parsed[section].rows.push(values);
    }
    if(found.size!==groups.length)throw new Error("The crew-change worksheet is missing a section: "+groups.filter((_,i)=>!found.has(i)).join(", ")+".");
    return {title,date:sourceDate,watch,dayHours:shiftLine("day"),nightHours:shiftLine("night"),source:fileName,sourceDate,sourceHeading,offsets,groups:parsed};
  }
  async function read(file) {
    if(!/\.xlsx$/i.test(file.name||""))throw new Error("Choose an Excel .xlsx copy of the crew-change roster.");
    let zip;
    try{zip=await JSZip.loadAsync(await file.arrayBuffer());}
    catch{throw new Error("This .xlsx file could not be opened. Open it in Excel and save an unencrypted .xlsx copy.");}
    const book="xl/workbook.xml";
    const [workbook,rels]=await Promise.all([readXml(zip,book),readXml(zip,"xl/_rels/workbook.xml.rels")]);
    const epoch=["1","true"].includes(elements(workbook,"workbookPr")[0]?.getAttribute("date1904"));
    const links=elements(rels,"Relationship");
    const locate=rel=>filePath(book,rel?.getAttribute("Target"));
    const sharedRel=links.find(r=>(r.getAttribute("Type")||"").endsWith("/sharedStrings"));
    const shared=sharedRel ? elements(await readXml(zip,locate(sharedRel)),"si").map(richText) : [];
    const sheets=elements(workbook,"sheet");
    const active=Number(elements(workbook,"workbookView")[0]?.getAttribute("activeTab")||0);
    let match;
    for(const [i,s] of sheets.entries()) {
      const relationId=Array.from(s.attributes).find(a=>a.localName==="id")?.value;
      const rel=links.find(r=>r.getAttribute("Id")===relationId);
      if(!rel || !(rel.getAttribute("Type")||"").endsWith("/worksheet"))continue;
      const xml=await readXml(zip,locate(rel));
      const rows=elements(xml,"row").map(r=>readRow(r,shared));
      const header=locateHeader(rows);
      if(!header)continue;
      if(i===active)return parseTemplate(rows,header,epoch,file.name);
      if(match) match.ambiguous=true;
      else match={rows,header};
    }
    if(match?.ambiguous)throw new Error("More than one sheet has the crew roster layout. Select the intended worksheet in Excel, save the workbook and try again.");
    if(match)return parseTemplate(match.rows,match.header,epoch,file.name);
    throw new Error("No crew-change worksheet was found. The template needs Position, Name, Day/Night and Sign on/off headers.");
  }
  return {read};
})();
