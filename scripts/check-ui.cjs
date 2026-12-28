// Developer check. The installed app does not need Playwright.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../app/server');

async function check() {
  const app = createApp({dbPath: ':memory:'});
  let browser;
  try {
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(response.url());
    });
    await page.goto(origin);
    const photo = page.locator('.vessel img');
    await photo.evaluate(img => img.decode());
    assert.equal(await photo.getAttribute('src'), 'data/isle-of-inishmore.png');
    await page.getByRole('button', {name:'Onboard access'}).click();
    assert.match(await page.locator('#onboard-access').innerText(), /No onboard address/);
    const address = 'http://192.0.2.10:3000/';
    await page.route('**/api/updates', async route => {
      const response = await route.fetch();
      await route.fulfill({response, json:{...await response.json(), lan:[address]}});
    });
    await page.reload();
    await page.getByRole('button', {name:'Onboard access'}).click();
    const [shortcut] = await Promise.all([page.waitForEvent('download'),page.locator('#onboard-access a').click()]);
    assert.equal(shortcut.suggestedFilename(), 'Open Inishmore OS.url');
    assert.equal(require('node:fs').readFileSync(await shortcut.path(),'utf8'), '[InternetShortcut]\r\nURL='+address+'\r\n');
    await page.unroute('**/api/updates');
    await page.reload();
    const nav = page.locator('#os-navigation');
    const toggle = page.locator('.os-toggle');
    const tools = await page.locator('.tool').evaluateAll(links => links.map(a => a.href));
    const pages = await nav.locator('a').evaluateAll(links => links.map(a => a.href));
    assert.ok(tools.length > 0);
    assert.deepEqual(pages.slice(1), tools);
    await toggle.click();
    await page.reload();
    assert.equal(await nav.isVisible(), false, 'Desktop preference should survive reload');
    await toggle.click();

    async function checkPinned(selector) {
      await page.evaluate(() => window.scrollTo(0, 350));
      assert.ok(await page.evaluate(() => window.scrollY > 200), 'Page should scroll');
      const bar = page.locator(selector);
      const rect = await bar.boundingBox();
      assert.equal(rect.y, 0, selector + ' should remain pinned on ' + page.url());
      assert.ok(await bar.evaluate(el => {
        const {left, width, height} = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, height / 2));
      }), selector + ' should stay above the page');
    }

    for (const url of pages) {
      await page.goto(url);
      await page.waitForSelector('.os-status[data-state=connected]');
      assert.equal(await nav.locator('[aria-current=page]').count(), 1, url);
      assert.equal(await page.locator('#app-main h1').count(), 1, url);
      // Exercise scrolling even on tools with an empty register.
      await page.addStyleTag({content: '@media screen { #app-main { min-height:200vh } }'});
      await toggle.click();
      await checkPinned('.app-shell');
      await toggle.click();
      for (const width of [1440, 1150, 820, 390, 320]) {
        await page.setViewportSize({width, height: 900});
        await page.waitForFunction(w => document.body.classList.contains('os-sidebar') === (w >= 1150), width);
        assert.equal(await nav.isVisible(), width >= 1150, url);
        await checkPinned(width >= 1150 ? '.os-toolbar' : '.app-shell');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, url);
      }
      await toggle.focus();
      await page.keyboard.press('Enter');
      assert.ok(await nav.isVisible());
      await page.keyboard.press('Tab');
      assert.ok(await nav.locator('a:focus').count());
      await page.keyboard.press('Escape');
      assert.ok(await toggle.evaluate(button => document.activeElement === button));
      assert.equal(await nav.isVisible(), false);
      await page.setViewportSize({width: 1440, height: 900});
      await nav.waitFor({state: 'visible'});
      await page.emulateMedia({media: 'print'});
      assert.equal(await page.locator('.app-shell').isVisible(), false, url);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).paddingLeft), '0px', url);
      await page.emulateMedia({media: 'screen'});
      console.log('Checked', new URL(url).pathname);
    }
    async function checkWork(name,symbol) {
      const pane=page.locator('.equipment-work'),editor=page.locator('.work-editor');
      await pane.getByText('Add note').click();
      await editor.locator('textarea').fill(name+' note');
      await editor.getByText('Save notes').click();
      await pane.getByText(name+' note').waitFor();
      await page.locator(symbol+' .work-note').waitFor();
      await pane.getByText('New job').click();
      await editor.locator('[type=text]').fill(name+' test');
      await editor.locator('[type=submit]').click();
      await page.locator(symbol+' .work-job').waitFor();
      await pane.locator('a').getByText(name+' test').click();
      await page.locator('#editor[open]').waitFor();
      assert.equal(await page.locator('#etitleinput').inputValue(),name+' test');
      await page.locator('#etitleinput').fill(name+' updated');
      await page.locator('#esave').click();
      await page.locator('#editor').waitFor({state:'hidden'});
      await page.goBack();
      await pane.getByText(name+' updated').waitFor();
      await page.locator(symbol+' .work-job').waitFor();
      await page.locator(symbol+' .work-note').waitFor();
      assert.equal(await page.locator(symbol).getAttribute('aria-pressed'),'true');
    }
    await page.goto(origin+'/data/car-deck-fans.html');
    assert.equal(await page.locator('.fan').count(),17);
    await page.locator('#fan-picker').selectOption('E27?');
    assert.match(await page.locator('#fan-selection').innerText(),/E27[?] .*Deck 3 .*Port/);
    await page.locator('#fan-zoom').click();
    await page.locator('[data-fan="S40"]').press('Enter');
    assert.match(await page.locator('#fan-selection').innerText(),/S40 .*Deck 5 .*Starboard/);

    await checkWork('S40','[data-fan="S40"]');
    await page.goto(origin+'/data/mooring.html');
    await page.waitForSelector('.position-row');
    const drums=page.locator('#winches [data-station]');
    assert.equal(await drums.count(),10);
    await page.locator('#winches [data-station="8"]').click();
    const detail=page.locator('#position-detail');
    assert.match(await detail.innerText(),/Red .*PS/);
    await checkWork('Red drum','#winches [data-station="8"]');
    await detail.getByText('Add rope').click();
    assert.equal(await page.locator('#r-stationId').inputValue(),'8');
    await page.locator('#r-name').fill('Browser test rope');
    await page.locator('#save-rope').click();
    await page.locator('#history-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('#winches [data-station="8"].assigned').waitFor();
    await page.locator('#go-register').click();
    await page.locator('#rope-table [data-col="station"] button').click();
    assert.match(await detail.innerText(),/Browser test rope/);
    assert.equal(await page.locator('#winches [data-station][aria-pressed=true]').getAttribute('data-station'),'8');

    await detail.getByText('Edit rope').click();
    await page.locator('#r-status').selectOption('spare');
    await page.locator('#save-rope').click();
    await page.locator('#history-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#winches [data-station="5"]').click();
    await detail.locator('select').selectOption({index:1});
    await detail.getByText('Assign rope').click();
    assert.equal(await page.locator('#r-stationId').inputValue(),'5');
    assert.equal(await page.locator('#r-status').inputValue(),'in-service');
    await page.locator('#save-rope').click();
    await page.locator('#history-dialog').waitFor();
    const register=await (await page.request.get(origin+'/api/mooring')).json();
    assert.deepEqual(register.ropes.map(r=>r.stationId),['5']);

    await page.goto(origin+'/data/chief-log.html');
    await page.locator('#add').click();
    const remove=page.locator('#delete-entry');
    assert.equal(await remove.isVisible(),false);
    await page.locator('#etitleinput').fill('Browser test task');
    await page.locator('#esave').click();
    const task=page.locator('.record-title',{hasText:'Browser test task'});
    await task.click();
    page.once('dialog',dialog=>dialog.dismiss());
    await remove.click();
    assert.ok(await remove.isVisible());
    page.once('dialog',dialog=>dialog.accept());
    await remove.click();
    await task.waitFor({state:'detached'});
    await page.reload();
    await page.locator('#add:enabled').waitFor();
    assert.equal(await task.count(),0);
    console.log('Checked fan locator, winch assignment, rope register and task deletion');

    // Exercise the real map, including the pin-to-shape workflow and SVG download.
    await page.goto(origin+'/data/ship-plans.html?section=deck-7&x=0.4124&y=0.45');
    const map=page.locator('.ship-stage');
    const clickAt=async(x,y)=>{
      const box=await map.boundingBox();
      await page.mouse.click(box.x+x*box.width,box.y+y*box.height);
    };
    const mode=name=>page.locator('.plan-tools').getByRole('button',{name,exact:true}).click();
    const action=name=>page.locator('[data-action="'+name+'"]').click();
    const shapes=page.locator('[data-shape]');
    const selection=await page.locator('#selected-point').innerText();
    assert.match(selection,/Deck 7 .*Frame 100 .*PS of CL/);
    assert.doesNotMatch(selection,/%/);
    await mode('Reach circle');
    await action('use-pin');
    await page.locator('.plan-radius input').fill('12');
    await page.locator('.plan-radius button').click();
    assert.equal(await page.locator('.plan-metric').textContent(),'R 12.0 m');
    await mode('Line');await clickAt(.2,.3);await clickAt(.3,.4);
    await mode('Arc');await clickAt(.4,.6);await clickAt(.5,.3);await clickAt(.6,.65);
    await mode('Polygon');await clickAt(.6,.3);await clickAt(.75,.35);await clickAt(.7,.6);await action('finish');
    assert.equal(await shapes.count(),4);
    await action('undo');assert.equal(await shapes.count(),3);
    await action('redo');assert.equal(await shapes.count(),4);
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download-svg').click()]);
    const svg=require('node:fs').readFileSync(await download.path(),'utf8');
    assert.match(svg,/id="planning-option"/);
    assert.match(svg,/R 12.0 m/);
    await page.reload();await shapes.first().waitFor();
    assert.equal(await shapes.count(),4);
    await page.locator('[data-section="deck-5"]').click();
    assert.equal(await shapes.count(),0);
    await page.locator('[data-section="deck-7"]').click();
    assert.equal(await shapes.count(),4);
    await page.locator('#show-fire').click();
    assert.equal(await shapes.count(),4);
    assert.match(await page.locator('#source-pdf').getAttribute('href'),/fire-control.pdf/);
    const [fire]=await Promise.all([page.waitForEvent('download'),page.locator('#download-svg').click()]);
    const traced=require('node:fs').readFileSync(await fire.path(),'utf8');
    assert.match(traced,/id="fire-control"/);
    assert.match(traced,/id="planning-option"/);
    for(let i=1;i<=11;i++){
      await page.locator('[data-section="deck-'+i+'"]').click();
      const img=page.locator('.ship-sheet img');
      await img.evaluate(el=>el.decode());
      assert.equal(await img.getAttribute('src'),'plans/assets/fire-'+i+'.svg');
      const missed=await page.locator('.fire-target').evaluateAll(targets=>{
        if(!targets.length)return ['empty deck'];
        return targets.filter(target=>{
          const b=target.getBoundingClientRect();
          return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)!==target;
        }).map(t=>t.dataset.symbol);
      });
      assert.deepEqual(missed,[]);
    }
    await page.locator('#show-ga').click();
    assert.equal(await page.locator('.ship-sheet img').getAttribute('src'),'plans/assets/deck-11.svg');
    assert.equal(await page.locator('.fire-target').count(),0);
    await page.goto(origin+'/data/ship-plans.html?section=deck-7');
    await page.locator('#search').fill('D7-091');
    await page.getByText('View symbol',{exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('plan'),'fire');
    await page.reload();
    await page.locator('.equipment-work').getByText('Lifebuoy with light · D7-091').waitFor();
    await page.goto(origin+'/data/ship-plans.html?section=deck-7&plan=fire');
    await page.locator('[data-boat="lb2"]').click();
    await page.locator('.equipment-work').getByText('Lifeboat 2 · D8-087').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('section'),'deck-8');
    await page.locator('[data-section="deck-7"]').click();
    await page.locator('#fire-highlight').click();
    await page.locator('[data-symbol="D7-091"]').click();
    await checkWork('Lifebuoy','[data-symbol="D7-091"]');
    await page.setViewportSize({width:390,height:844});
    await page.locator('#fire-find').selectOption('D7-093');
    await checkWork('Hose box','[data-symbol="D7-093"]');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.locator('[data-section="deck-8"]').click();
    assert.equal(await page.locator('.equipment-work').isVisible(),false);
    assert.equal(new URL(page.url()).searchParams.has('symbol'),false);
    await page.goto(origin+'/data/drencher.html');
    assert.equal(await page.locator('#zones button').count(),26);
    assert.equal(await page.locator('#fittings button').count(),10);
    await page.locator('[data-symbol="D5-055"]').click();
    await checkWork('Drencher','[data-symbol="D5-055"]');
    await page.locator('#dr-link').click();
    await page.locator('[data-symbol="D5-055"] .work-job').waitFor();
    await page.locator('.equipment-work').getByText('Drencher updated').waitFor();
    await page.locator('[data-section="deck-4"]').click();
    await page.locator('[data-section="deck-5"]').click();
    await page.locator('.work-index summary').click();
    await page.locator('.work-jump').filter({hasText:'D5-055'}).click();
    await page.locator('.equipment-work').getByText('Drencher note').waitFor();
    console.log('Checked fire plan targets, desktop and mobile notes and log jobs');
    console.log('Checked position, drawing tools, history, SVG export and option persistence');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    app.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
