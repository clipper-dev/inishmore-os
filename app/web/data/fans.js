(() => {
  'use strict';
  const plans = document.querySelector('.fan-plans');
  const picker = document.querySelector('#fan-picker');
  const zoom = document.querySelector('#fan-zoom');
  const fans = [...plans.querySelectorAll('.fan')];
  const current = () => fans.find(fan => fan.dataset.fan === picker.value);
  function select(fan) {
    for (const item of fans) item.setAttribute('aria-pressed', String(item === fan));
    picker.value = fan?.dataset.fan || '';
    const status = document.querySelector('#fan-selection');
    if (!fan) {
      status.textContent = 'Select a fan to identify its deck and side.';
      return;
    }
    const data = fan.dataset;
    status.textContent = data.fan + ' · Deck ' + data.deck + ' · ' + (data.side === 'PS' ? 'Port (PS)' : 'Starboard (STBD)');
    fan.scrollIntoView({block:'nearest',inline:'center'});
  }
  for (const fan of fans) {
    const activate = () => select(current() === fan ? null : fan);
    fan.addEventListener('click', activate);
    fan.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  }
  for (const fan of [...fans].sort((a,b) => a.dataset.fan.localeCompare(b.dataset.fan,'en',{numeric:true}))) {
    picker.add(new Option(fan.dataset.fan, fan.dataset.fan));
  }
  picker.onchange = () => select(current());
  zoom.onclick = () => {
    const large = plans.classList.toggle('enlarged');
    zoom.setAttribute('aria-pressed',String(large));
    zoom.textContent = large ? 'Fit plan' : 'Enlarge';
    select(current());
  };
  document.querySelector('#print-plan').onclick = () => window.print();
})();
