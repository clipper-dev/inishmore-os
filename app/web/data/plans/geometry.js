// OSK 220470.0109.01 (2022). Work in the untrimmed SVG coordinate system.
// The existing pins remain fractions of the original viewBox.
(function () {
  'use strict';
  const units = 3.2 * 72 / 25.4 * 1000 / 200; // SVG units per metre at 1:200
  // [Frame 13 X, centreline Y]. Fit to the numbered ticks on each sheet,
  // accounting for the individual crop offsets in scripts/export-plans.py.
  const decks = {
    'deck-1':[711.56,760.04], 'deck-2':[747.56,755.48], 'deck-3':[756.56,765.24],
    'deck-4':[810.56,769.91], 'deck-5':[773.14,976.87], 'deck-6':[-610.86,968.54],
    'deck-7':[-641.09,1007.78], 'deck-8':[-740.09,964.57], 'deck-9':[-1127.95,855.98],
    'deck-10':[-1118.95,850.21], 'deck-11':[-1702.95,846.97], 'double-bottom':[-546.44,718.8]
  };
  // The port elevation faces left. The bow view looks aft.
  const elevations = {
    'profile-starboard':{x13:741.05, direction:1, base:2110.30},
    'profile-port':{x13:7768.86, direction:-1, base:2151.98},
    'bow-view':{centre:1060.89, base:2110.30}
  };
  const heights = [1.8,5.9,9.4,12.24,15.2,18.2,21.3,24.5,27.7,30.55,33.4];
  const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
  const midLength = (199-13)*.825;
  function frame(m) {
    // The spacing callouts on the profiles change at frames 13 and 199.
    const spacing = m<0 || m>midLength ? .6 : .825;
    const origin = m>midLength ? 199 : 13;
    const delta = m>midLength ? m-midLength : m;
    const n = Math.round(delta/spacing);
    const number = origin+n;
    if (number < -12 || number > 229) return 'Outside frame scale';
    const offset = delta-n*spacing;
    return 'Frame '+number+(Math.abs(offset)<.05 ? '' :
      ' ('+Math.abs(offset).toFixed(1)+' m '+(offset>0?'fwd':'aft')+')');
  }
  function transverse(m) {
    return Math.abs(m)<.05 ? 'Centreline' : Math.abs(m).toFixed(1)+' m '+(m>0?'PS':'STBD')+' of CL';
  }
  function position(section,p) {
    const plan = decks[section.id];
    if (plan) return [section.label,frame((p.x-plan[0])/units),transverse((plan[1]-p.y)/units)].join(' · ');
    const view = elevations[section.id];
    if (!view) return section.label;
    const h = (view.base-p.y)/units;
    const index = heights.findLastIndex(level=>level<=h+.05);
    const level = index<0 ? 'Below Deck 1' : 'Deck '+(index+1);
    // Never infer transverse distance from a side elevation, or a frame from the bow.
    return [section.label,level,view.direction ? frame(view.direction*(p.x-view.x13)/units)
      : transverse((p.x-view.centre)/units)].join(' · ');
  }
  // Circle through start, a point on the desired arc, and end. The middle
  // point determines both sweep direction and whether the arc exceeds 180 deg.
  function arc([a,b,c]) {
    const u=b.x-a.x, v=b.y-a.y, x=c.x-a.x, y=c.y-a.y;
    const cross=u*y-v*x, ab=u*u+v*v, ac=x*x+y*y;
    if (Math.abs(cross)<1e-6) return null;
    const cx=(ab*y-ac*v)/(2*cross), cy=(ac*u-ab*x)/(2*cross);
    const radius=Math.hypot(cx,cy);
    const large=u*(u-x)+v*(v-y)>0;
    const angle=2*Math.asin(Math.min(1,Math.sqrt(ac)/(2*radius)));
    return {radius,large,sweep:cross>0,length:radius*(large?2*Math.PI-angle:angle)};
  }
  function area(pts) {
    let sum=0;
    pts.forEach((p,i)=>{
      const q=pts[(i+1)%pts.length];
      sum+=p.x*q.y-q.x*p.y;
    });
    return Math.abs(sum)/2;
  }
  const api={units,distance,position,arc,area};
  if(typeof module==='object' && module.exports)module.exports=api;
  if(typeof window!=='undefined')window.IOSPlanGeometry=api;
})();
