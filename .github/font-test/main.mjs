import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { app, BrowserWindow } from 'electron';
const css = readFileSync('src/renderer/src/index.css', 'utf8');
const fonts = css.match(/@font-face \{[^}]*\}/g).join('');
const sans = css.match(/--font-sans:[^;]*;/)[0];
const rules = css.slice(css.indexOf('/* Native text on macOS'), css.indexOf('/* The capsule is'));
const texts = [
  ['', 'Painting over shadows 0:55'],
  ['', '思念跟影子在傍晚一起被拉长'],
  ['data-kana', '今ならば意味も素直にわかるよ'],
  ['data-kana', '今 Painting 素直 0:55 说'],
];
const rows = [];
for (const size of [46, 28, 15])
  for (const weight of [400, 500, 700])
    for (const [mark, text] of texts) rows.push({ family: mark, weight, text, size });
const html = `<html data-mac lang="zh-CN"><meta charset=utf-8><style>:root{${sans}}${fonts}
body{margin:0;background:rgb(102,51,51);color:#fff;font-family:var(--font-sans);-webkit-font-smoothing:antialiased}${rules}
div{height:64px;display:flex;align-items:center;white-space:nowrap}small{width:260px;flex:none}p{margin:0}</style>
${rows
  .map(
    (r) =>
      `<div ${r.size > 20 ? 'data-lyrics-panel' : ''}><small>${r.weight} ${r.size}</small><p ${r.family} style="font-weight:${r.weight};font-size:${r.size}px">${r.text}</p></div>`,
  )
  .join('')}`;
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
