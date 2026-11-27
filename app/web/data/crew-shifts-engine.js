/* Four-shift crew changes. Uses the three daily working-hours columns of the ship's changeover workbook. */
(function (root, createEngine) {
  'use strict';
  const engine = createEngine();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  else root.CrewShiftEngine = engine;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const sections = ['Off signers', 'Changes', 'On signers', 'Officers and petty officers'];
  const duties = new Set(['day', 'night', 'home']);
  function pattern(hours, supported) {
    return Object.freeze({ hours: Object.freeze(hours), supported });
  }
  const patterns = Object.freeze({
    'night>day': pattern(['17:00-03:00', '13:00-20:00', ''], true),
    'day>home': pattern(['05:30-17:00', '03:00-13:00', ''], true),
    'home>night': pattern(['', '20:00-05:30', ''], true),
    'day>day': pattern(['05:30-17:30', '05:30-17:30', ''], true),
    'night>night': pattern(['17:30-05:30', '17:30-05:30', ''], true),
    'day>night': pattern(['', '', ''], false),
    'night>home': pattern(['', '', ''], false),
    'home>day': pattern(['', '', ''], false),
    'home>home': pattern(['', '', ''], true)
  });

  const clean = value => String(value == null ? '' : value).trim();
  const watch = value => clean(value).toLowerCase();
  function own(object, key) {
    return object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
  }
  function threeHours(hours) {
    return [0, 1, 2].map(i => clean(hours && hours[i]));
  }

  function seedCrew(groups, sourceLabel = 'Source worksheet') {
    const people = [];
    const byName = new Map();
    for (const [groupIndex, group] of (groups || []).entries()) {
      const officer = /officers/i.test(clean(group.name)) || groupIndex === 3;
      for (const [rowIndex, row] of (group.rows || []).entries()) {
        if (!Array.isArray(row)) continue;
        let position = clean(row[0]);
        let name = clean(row[1]);
        const details = [];
        // On the supplied officer rows, some names share a cell with the rank.
        const combined = officer && position.match(/^(C\/O|[1-4]\/O|QM)\s+(.+)$/i);
        if (combined) {
          position = combined[1];
          if (name) details.push(name);
          name = combined[2].trim();
        }
        if (!name) continue;
        if (position.toUpperCase() === 'AB') {
          const dutiesInName = name.match(/^(BM|Bosun)\s+(.+)$/i);
          if (dutiesInName) {
            details.push('Listed under AB.');
            position = dutiesInName[1];
            name = dutiesInName[2];
          }
        }
        if (/\s+NEW$/.test(name)) {
          details.push('Marked NEW.');
          name = name.replace(/\s+NEW$/, '');
        }
        const duty = [row[2], row[3]].map(clean).filter(Boolean).join(' · ');
        if (duty) details.push(duty + '.');
        const labels = ['Day before', 'Change day', 'Day after'];
        threeHours(row.slice(4)).forEach((value, index) => {
          if (value) details.push(labels[index] + ': ' + value + '.');
        });
        const person = {
          id: 'source-' + (groupIndex + 1) + '-' + (rowIndex + 1),
          name,
          position,
          shiftId: '',
          officer,
          note: clean(sourceLabel) + ' (' + clean(group.name) + '). ' + details.join(' ')
        };
        people.push(person);
        const key = position.toLocaleLowerCase() + '/' + name.toLocaleLowerCase();
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(person);
      }
    }
    for (const entries of byName.values()) {
      if (entries.length > 1) {
        for (const person of entries) {
          person.note += ' The worksheet has multiple rows with this rank and name. Verify identity before assigning a shift.';
        }
      }
    }
    return people;
  }

  function generate(options) {
    const { crew = [], shifts = [], assignments = {}, peopleOverrides = {} } = options || {};
    const customPatterns = options && options.patterns;
    const groups = sections.map(name => ({ name, rows: [], memberIds: [] }));
    const knownShifts = new Map(shifts.map(shift => [clean(shift.id), clean(shift.name)]));
    const invalidShifts = new Set();
    const needsPattern = new Set();
    let skipped = 0;
    let unassigned = 0;
    let officerHours = 0;
    let missingName = 0;

    for (const person of crew) {
      const override = own(peopleOverrides, person.id) || {};
      if (override.exclude) { skipped++; continue; }
      const shiftId = clean(person.shiftId);
      const hasShift = knownShifts.has(shiftId);
      if (!hasShift && !(duties.has(watch(override.from)) && duties.has(watch(override.to)))) {
        unassigned++;
        skipped++;
        continue;
      }
      const shift = (hasShift && own(assignments, shiftId)) || {};
      const from = watch(override.from || shift.from);
      const to = watch(override.to || shift.to);
      if (!duties.has(from) || !duties.has(to)) {
        invalidShifts.add(knownShifts.get(shiftId) || shiftId || 'individual assignment');
        skipped++;
        continue;
      }
      if (from === 'home' && to === 'home') { skipped++; continue; }
      if (!clean(person.name)) { missingName++; skipped++; continue; }

      const key = from + '>' + to;
      const template = own(customPatterns, key);
      const appointed = threeHours(Array.isArray(template) ? template : template && template.hours);
      let hours;
      if (Array.isArray(override.hours)) {
        hours = threeHours(override.hours);
      } else if (person.officer) {
        hours = ['', '', ''];
      } else if (Array.isArray(template) || (template && Array.isArray(template.hours))) {
        hours = appointed;
      } else {
        hours = threeHours(patterns[key].hours);
      }
      if (!hours.some(Boolean)) {
        if (person.officer) officerHours++;
        else needsPattern.add(from + ' → ' + to);
      }
      let groupIndex = 1;
      let action = (from === to ? 'NO CHANGE' : 'CHANGE');
      if (to === 'home') { groupIndex = 0; action = 'OFF'; }
      if (from === 'home') { groupIndex = 2; action = 'ON'; }
      if (person.officer) groupIndex = 3;
      const group = groups[groupIndex];
      group.rows.push([clean(person.position), clean(person.name),
        (to === 'home' ? from : to).toUpperCase(), action, ...hours]);
      group.memberIds.push(person.id);
    }
    const warnings = [];
    if (unassigned) warnings.push('Unassigned roster entries omitted: ' + unassigned + '.');
    if (invalidShifts.size) warnings.push('Set both duties for ' + [...invalidShifts].join(', ') + '. Affected entries were omitted.');
    if (missingName) warnings.push('Unnamed active entries omitted: ' + missingName + '.');
    if (needsPattern.size) warnings.push('Enter working hours for ' + [...needsPattern].join(', ') + '.');
    if (officerHours) warnings.push('Enter individual working hours for ' + officerHours + ' officer or petty officer ' + (officerHours === 1 ? 'entry.' : 'entries.'));
    return { groups, warnings, skipped, unassigned };
  }

  return Object.freeze({ seedCrew, patterns, generate });
});
