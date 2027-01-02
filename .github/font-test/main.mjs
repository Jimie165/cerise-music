import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { app, BrowserWindow } from 'electron';
const texts = {
  en: ['-apple-system', 'Painting over shadows 0:55'],
  zh: ['zh', '思念跟影子在傍晚一起被拉长'],
  ja: ['ja', '今ならば意味も素直にわかるよ'],
};
const face = (name, weight, font, adjust) =>
  `@font-face{font-family:${name};font-weight:${weight};src:local('${font}');size-adjust:${adjust}%}`;
const faces = [
  face('zh', 400, 'PingFangSC-Regular', 95),
  face('zh', 500, 'PingFangSC-Medium', 95),
  face('zh', '600 900', 'PingFangSC-Semibold', 95),
  face('ja', 400, 'HiraginoSans-W4', 92.34),
  face('ja', 500, 'HiraginoSans-W5', 92.34),
  face('ja', '600 900', 'HiraginoSans-W6', 92.34),
];
const modes = {
  antialiased: '-webkit-font-smoothing:antialiased',
  auto: '',
  'auto layer': 'will-change:transform,opacity;opacity:.999',
  'auto stroke': '-webkit-text-stroke:.005em',
  'auto stroke2': '-webkit-text-stroke:.01em',
  canvas: 'canvas',
  'canvas antialiased': 'canvas;-webkit-font-smoothing:antialiased',
  offscreen: 'offscreen',
};
const rows = [];
for (const [size, weight] of [
  [46, 700],
  [46, 500],
  [20, 700],
  [15, 400],
])
  for (const mode of Object.keys(modes))
    for (const language of Object.keys(texts)) {
      const [family, text] = texts[language];
      rows.push({ family, weight, text, size, mode });
    }
const html = `<meta charset=utf-8><style>${faces.join('')}
body{margin:0;background:rgb(102,51,51);color:#fff}div{height:64px;display:flex;align-items:center;white-space:nowrap}small{width:252px;padding-left:8px;font:12px monospace;flex:none}p{margin:0}canvas{width:740px;height:64px}</style>
${rows
  .map((r) => {
    const style = modes[r.mode];
    const label = `<small>${r.family} ${r.weight} ${r.size} ${r.mode}</small>`;
    return /^(canvas|offscreen)/.test(style)
      ? `<div>${label}<canvas width=1480 height=128 style="${style.split(';')[1] ?? ''}" data-kind=${style.slice(0, 6)} data-font="${r.weight} ${r.size * 2}px ${r.family}">${r.text}</canvas></div>`
      : `<div>${label}<p style="font-family:${r.family};font-weight:${r.weight};font-size:${r.size}px;${style}">${r.text}</p></div>`;
  })
  .join('')}<script>document.fonts.ready.then(() => {
  for (const canvas of document.querySelectorAll('canvas')) {
    const target = canvas.dataset.kind === 'offscr' ? new OffscreenCanvas(1480, 128) : canvas;
    const context = target.getContext('2d');
    context.font = canvas.dataset.font;
    context.fillStyle = '#fff';
    context.fillText(canvas.textContent, 0, 96);
    if (target !== canvas) canvas.getContext('2d').drawImage(target, 0, 0);
  }
})</script>`;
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
