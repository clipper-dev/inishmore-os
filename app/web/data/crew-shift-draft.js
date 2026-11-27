/* Keep one-off hours, extra joiners and deleted entries when rebuilding the same changeover. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CrewShiftDraft = api;
})(globalThis, function () {
  'use strict';
  const isId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
  const isRow = row => Array.isArray(row) && row.length === 7 && row.every(v => typeof v === 'string');
  function validOrigins(group, count) {
    return Array.isArray(group.memberIds) && group.memberIds.length === count &&
      group.memberIds.every(id => id === null || isId(id));
  }
  function valid(data, groups) {
    if (!data || typeof data.date !== 'string' || !Array.isArray(data.base) ||
        !Array.isArray(data.omitted) || !data.omitted.every(isId) ||
        !Array.isArray(data.warnings) || !data.warnings.every(s => typeof s === 'string')) return false;
    return data.base.every(pair => Array.isArray(pair) && pair.length === 2 && isId(pair[0]) && isRow(pair[1])) &&
      groups.every(g => validOrigins(g,g.rows.length));
  }
  function assemble(report, result, date) {
    const prior = report.date === date && report.generation?.date === date &&
      valid(report.generation, report.groups) ? report.generation : null;
    const omitted = new Set(prior?.omitted || []);
    const warnings = [...result.warnings];
    const base = [];
    const overrides = new Map();
    const extras = result.groups.map(() => []);
    if (prior) {
      const original = new Map(prior.base);
      report.groups.forEach((group,index) => group.rows.forEach((row,n) => {
        const id = group.memberIds[n];
        if (id === null) {
          extras[index].push({id:null,row:[...row]});
        } else if (original.has(id)) {
          const changes = row.map((v,i) => v === original.get(id)[i] ? null : v);
          if (changes.some(v => v !== null)) overrides.set(id,{changes,row,index,original:original.get(id)});
        }
      }));
    }
    const groups = result.groups.map(group => {
      const next = {name:group.name,rows:[],memberIds:[]};
      group.rows.forEach((row,i) => {
        const id = group.memberIds[i];
        if (omitted.has(id)) return;
        base.push([id,[...row]]);
        const entry = overrides.get(id);
        next.rows.push(row.map((v,n) => entry?.changes[n] ?? v));
        next.memberIds.push(id);
        overrides.delete(id);
      });
      return next;
    });
    // A changed movement can take a previously edited person off the plan. Preserve
    // their edited row as a one-off entry and call it out for review.
    for (const [id,{row,index,original}] of overrides) {
      base.push([id,[...original]]);
      extras[index].push({id,row:[...row]});
      warnings.push('Review ' + (row[1] || row[0]) + '. Their individually edited row was kept as an extra because they are outside the revised shift movements.');
    }
    groups.forEach((group,i) => extras[i].forEach(({id,row}) => {
      group.rows.push(row);
      group.memberIds.push(id);
    }));
    return {
      ...report, date, offsets:[-1,0,1], source:'', sourceDate:'', sourceHeading:'', groups,
      generation:{date,base,omitted:[...omitted],warnings}
    };
  }
  return {valid,validOrigins,assemble};
});
