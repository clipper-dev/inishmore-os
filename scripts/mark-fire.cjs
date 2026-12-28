// Register the IMO artwork in each standalone SVG, including downloads.
// Use the same immutable callout bounds as the interactive map.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const plans=path.join(__dirname,'../app/web/data/plans');
const symbols=require(path.join(plans,'fire-symbols'));
const master=fs.readFileSync(path.join(__dirname,'imo-signs.svg'),'utf8');
const signs=new Map([...master.matchAll(/<symbol id="imo-(\w+)".*?<\/symbol>/g)].map(m=>[m[1],m[0]]));
// On the scanned sheet the rating often overlaps the cylinder. Set
// the vessel's own type and rating in the space occupied by both parts.
// Never use the sample media/capacities printed in the IMO tables.
const pumpTag={dr:'D',spr:'S',dpump:'D',spump:'S'};
const ratings={p:['P','6'],p2:['P','2'],co:['CO₂','5'],lw:['LW','9'],p25:['P','25 kg']};
const labelRight={
  'D2-009':25,'D2-063':25,'D3-005':41,'D3-071':40,'D5-002':26,
  'D7-049':40,'D7-052':50,'D8-001':23,'D8-004':22,'D8-040':24,
  'D8-085':21,'D8-086':29,'D9-031':40,'D9-045':44,'D10-037':15,
  'D11-016':45,'D11-017':45,'D11-044':49,'D11-057':21
};
function rated(item){
  const {type,code,height,width}=item;
  const [media,amount]=ratings[type];
  const right=labelRight[code] ?? ({p:37,p2:36,co:47,lw:44,p25:61})[type];
  const left=-width/2, iconWidth=type==='p25'?32:type==='co'?26:24;
  const textWidth=right-left-iconWidth;
  const top=-height/2-(type==='p' || type==='co'?10:2);
  const font=Math.min(19,textWidth*1.25, height*.35);
  const label=(value,y)=>'<text x="'+(left+iconWidth+textWidth/2)+'" y="'+y+'" text-anchor="middle" '+
    'font-family="Arial,sans-serif" font-weight="bold" font-size="'+font+'" fill="#192733" '+
    'textLength="'+Math.min(textWidth-1,value.length*font*.66)+'" lengthAdjust="spacingAndGlyphs">'+value+'</text>';
  return '<rect x="'+left+'" y="'+top+'" width="'+(right-left)+'" height="'+(height/2+2-top)+'" fill="white"/>'+
    '<use href="#imo-'+type+'" x="'+left+'" y="'+(-height/2)+'" width="'+iconWidth+'" height="'+height+'"/>'+
    label(media,-2)+label(amount,font);
}
let count=0;
for(let deck=1;deck<=11;deck++){
  const file=path.join(plans,'assets','fire-'+deck+'.svg');
  const source=fs.readFileSync(file,'utf8').split('\n<g id="imo-signs"')[0].replace(/\n<\/svg>\s*$/,'');
  const sheet=source.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const defs=new Set(), body=[];
  for(const item of symbols){
    if(item.sectionId!=='deck-'+deck || !signs.has(item.type))continue;
    const {type,code,x,y,width,height}=item;
    const rotation=code==='D7-010'?90:0;
    const tag=pumpTag[type];
    defs.add(signs.get(type));
    const box='x="'+(-width/2)+'" y="'+(-height/2)+'" width="'+width+'" height="'+height+'"';
    const graphic=ratings[type]?rated(item):
      '<rect '+box+' fill="white"/><use href="#imo-'+type+'" '+box+
      (rotation?' transform="rotate('+rotation+')"':'')+'/>'+
      (tag?'<text x="'+(width*.29)+'" y="'+(-height*.18)+'" font-size="'+(height*.32)+
        '" fill="#192733" font-family="Arial,sans-serif" font-weight="bold">'+tag+'</text>':'');
    body.push('<g data-symbol="'+code+'" transform="translate('+(x+sheet[0])+' '+(y+sheet[1])+')">'+graphic+'</g>');
    count++;
  }
  const lines=[source,'<g id="imo-signs">','<desc>Artwork adapted from IMO A.952(23) and A.1116(30). Refer to the approved plan for vessel markings.</desc>',
    '<defs>',...defs,'</defs>',...body,'</g>','</svg>',''];
  fs.writeFileSync(file+'.new',lines.join('\n'));
  fs.renameSync(file+'.new',file);
}
console.log(count+' IMO symbols on 11 decks');
