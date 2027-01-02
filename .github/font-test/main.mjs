import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow } from 'electron';
const chinese = '思念跟影子在傍晚一起被拉长';
const japanese = '今ならば意味も素直にわかるよ';
const system =
  '/System/Library/PrivateFrameworks/FontServices.framework/Resources/Reserved/PingFangUI.ttc';
console.log('CHROMIUM file', existsSync(system));
const faces = {
  file: `url('${pathToFileURL(system)}')`,
  fileSC: `url('${pathToFileURL(system)}#PingFangSC-Semibold')`,
  kaku: "local('.HiraKakuInterface-W6')",
  w6: "local('HiraginoSans-W6')",
};
const rows = [];
const add = (family, weight, text, extra = '') => rows.push({ family, weight, text, extra });
for (const family of ['file', 'fileSC'])
  for (const weight of [400, 600, 700, 800]) add(family, weight, chinese);
for (const weight of [600, 700]) add("'PingFang SC'", weight, chinese);
for (const stroke of [0, 0.01, 0.015, 0.02, 0.025, 0.03])
  add("'PingFang SC'", 700, chinese, `letter-spacing:-.055em;-webkit-text-stroke:${stroke}em`);
for (const family of ['kaku', 'w6', "'Hiragino Sans'", 'file'])
  for (const weight of [600, 700, 800]) add(family, weight, japanese);
const html = `<meta charset=utf-8><style>${Object.entries(faces)
  .map(([name, src]) => `@font-face{font-family:${name};font-weight:100 900;src:${src}}`)
  .join('')}
body{margin:0;background:#fff;color:#000;-webkit-font-smoothing:antialiased}div{height:64px;display:flex;align-items:center;white-space:nowrap}small{width:252px;padding-left:8px;font:12px monospace;white-space:normal;flex:none}p{margin:0;font-size:46px}</style>
${rows.map((r) => `<div><small>${r.family.replaceAll("'", '')} ${r.weight} ${r.extra}</small><p style="font-family:${r.family},Courier;font-weight:${r.weight};${r.extra}">${r.text}</p></div>`).join('')}`;
app
  .whenReady()
  .then(async () => {
    writeFileSync('font-test.html', html);
    const window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: { offscreen: true },
    });
    window.webContents.on('console-message', ({ message }) => console.log('CHROMIUM', message));
    await window.loadFile(resolve('font-test.html'));
    console.log(
      'CHROMIUM',
      await window.webContents.executeJavaScript(
        "document.fonts.ready.then(() => JSON.stringify([...document.fonts].map((f) => f.family + ' ' + f.status)))",
      ),
    );
    const { debugger: cdp } = window.webContents;
    cdp.attach();
    const height = 64 * rows.length;
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 1000,
      height,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.sendCommand('DOM.enable');
    await cdp.sendCommand('CSS.enable');
    const { root } = await cdp.sendCommand('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.sendCommand('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: 'p',
    });
    for (const [index, nodeId] of nodeIds.entries()) {
      const { fonts } = await cdp.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
      const { family, weight } = rows[index];
      const names = fonts.map((f) => `${f.postScriptName} ${f.isCustomFont} ${f.glyphCount}`);
      console.log('CHROMIUM', index, family, weight, '|', names.join(' + '));
    }
    const { data } = await cdp.sendCommand('Page.captureScreenshot', { format: 'png' });
    writeFileSync('font-test-chromium.png', Buffer.from(data, 'base64'));
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
