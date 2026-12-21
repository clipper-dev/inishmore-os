// Development only. Render the same SVG sources used by the dashboard.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const uri = name => 'data:image/svg+xml;base64,' + fs.readFileSync(
  path.join(__dirname, '../app/web/data', name+'.svg')).toString('base64');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inishmore-assets-'));
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage();
    const icons = [];
    for (const width of [16,24,32,48,64,128]) {
      await page.setViewportSize({width,height:width});
      await page.setContent('<body style="margin:0"><img width="'+width+'" src="'+uri('mark')+'">');
      icons.push(path.join(tmp,width+'.png'));
      await page.screenshot({path:icons.at(-1),omitBackground:true});
    }
    execFileSync(process.env.MAGICK || 'magick', [...icons,path.join(__dirname,'Inishmore.ico')]);
    await page.setViewportSize({width:1320,height:328});
    await page.setContent('<body style="margin:0;background:#e5f2ff"><img style="float:right;width:77%;height:100%;mask-image:linear-gradient(to right,transparent,#000 22%)" src="'+uri('vessel')+'">');
    await page.screenshot({path:path.join(__dirname,'Vessel.png')});
  } finally {
    await browser.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(err => {console.error(err); process.exitCode = 1;});
