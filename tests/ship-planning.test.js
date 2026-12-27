'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {position,units,arc,area,distance}=require('../app/web/data/plans/geometry');
const sections=require('../app/web/data/plans/sections');
const locate=(id,x,y)=>position(sections.find(s=>s.id===id),{x,y});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);

test('registered CAD centreline ticks on all 11 decks and the double bottom',()=>{
  // Coordinates from vertical tick segments on the original OSK SVGs.
  for(const [id,x,y,frame] of [
    ['deck-1',711.67,760.04,13],['deck-2',747.67,755.48,13],
    ['deck-3',756.67,765.24,13],['deck-4',810.67,769.91,13],
    ['deck-5',773.33,976.87,13],['deck-6',100.11,968.54,32],
    ['deck-7',144.75,1007.78,34],['deck-8',606.78,964.57,49],
    ['deck-9',106.63,855.98,46],['deck-10',115.63,850.21,46],
    ['deck-11',93.04,846.97,61],['double-bottom',127.21,718.8,31]
  ]) {
    const text=locate(id,x,y);
    assert.ok(text.endsWith('Frame '+frame+' · Centreline'),text);
    assert.doesNotMatch(text,/%/);
  }
});
test('600 mm end spacing, 825 mm midship spacing and physical side of centreline',()=>{
  assert.equal(locate('deck-4',456.62,769.91),'Deck 4 · Frame 0 · Centreline');
  assert.match(locate('deck-4',456.62-6*.6*units,769.91),/Frame -6 ·/);
  assert.match(locate('deck-5',773.14+(186*.825+24*.6)*units,976.87),/Frame 223 ·/);
  assert.equal(locate('deck-7',-641.09+87*.825*units,1007.78-4.2*units),'Deck 7 · Frame 100 · 4.2 m PS of CL');
  assert.equal(locate('deck-7',-641.09+(87*.825-.3)*units,1007.78+6*units),'Deck 7 · Frame 100 (0.3 m aft) · 6.0 m STBD of CL');
});
test('opposite-facing profiles, and bow looking aft, omit unobservable axes',()=>{
  assert.equal(locate('profile-port',809.28,2151.98-21.3*units),'Port profile · Deck 7 · Frame 199');
  assert.equal(locate('profile-starboard',7700.69,2110.30-21.3*units),'Starboard profile · Deck 7 · Frame 199');
  assert.equal(locate('bow-view',1060.89+3*units,2110.30-12.24*units),'Bow view · Deck 4 · 3.0 m PS of CL');
});
test('metric length, concave polygons and major and minor circular arcs',()=>{
  const p=(x,y)=>({x:x*units,y:y*units});
  near(distance(p(0,0),p(3,4))/units,5);
  const corners=[p(0,0),p(4,0),p(4,2),p(1,2),p(1,4),p(0,4)];
  near(area(corners)/(units*units),10);
  near(area(corners.reverse())/(units*units),10);
  const major=arc([p(1,0),p(-1,0),p(0,1)]);
  assert.ok(major.large&&!major.sweep);
  near(major.radius,units);near(major.length/units,1.5*Math.PI);
  const minor=arc([p(1,0),p(Math.SQRT1_2,Math.SQRT1_2),p(0,1)]);
  assert.ok(!minor.large&&minor.sweep);
  near(minor.length/units,.5*Math.PI);
  assert.equal(arc([p(0,0),p(1,1),p(2,2)]),null);
});
