import { writeFileSync } from 'node:fs';
import { app, BrowserWindow } from 'electron';
const chinese = '思念跟影子在傍晚一起被拉长';
const japanese = '今ならば 意味も素直にわかるよ';
const stack =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei', system-ui, sans-serif";
const rows = [];
const add = (lang, family, weight, text, extra = '') =>
  rows.push({ lang, family, weight, text, extra });
const english = 'Dakishimeru Hanabira 0:55';
for (const weight of [400, 500, 600, 700, 800, 900]) {
  add('zh-CN', stack, weight, chinese);
  add('zh-CN', 'system-ui', weight, chinese);
  add('zh-CN', "-apple-system, 'PingFang SC'", weight, chinese);
  add('ja', stack, weight, japanese);
  add('zh-CN', "-apple-system, 'Hiragino Sans', sans-serif", weight, japanese);
}
for (const family of [
  '.PingFang SC',
  '.PingFangSC-Bold',
  '.PingFangUITextSC-Bold',
  '.PingFang UI Text SC',
  '.PingFangUIDisplaySC-Bold',
  'PingFangSC-Semibold',
  'Hiragino Sans GB',
  'face-dot',
  'face-ui',
  'face-display',
  'face-semibold',
])
  add('zh-CN', `'${family}'`, 700, chinese);
for (const family of ['.PingFang SC', '.PingFang UI Text SC', '.PingFang UI Display SC'])
  add('zh-CN', `'${family}'`, 800, chinese);
for (const stroke of [0.01, 0.015, 0.02, 0.03])
  add(
    'zh-CN',
    "-apple-system, 'PingFang SC'",
    700,
    chinese,
    `-webkit-text-stroke:${stroke}em currentColor;paint-order:stroke fill`,
  );
for (const size of [11, 13, 15, 24, 46])
  for (const weight of [400, 500, 600, 700, 800])
    for (const family of [stack, 'system-ui', "'SF Pro Display'", "'SF Pro Text'"].slice(
      0,
      size === 13 ? 4 : 1,
    ))
      add('en', family, weight, english, `font-size:${size}px`);
const face = (name, local) => `@font-face{font-family:'${name}';src:local('${local}')}`;
const html = `<meta charset=utf-8><style>${face('face-dot', '.PingFangSC-Bold')}${face('face-ui', '.PingFangUITextSC-Bold')}${face('face-display', '.PingFangUIDisplaySC-Bold')}${face('face-semibold', 'PingFangSC-Semibold')}
body{margin:0;background:#fff;color:#000}div{height:64px;display:flex;align-items:center;white-space:nowrap}small{width:252px;padding-left:8px;font:12px monospace;white-space:normal;flex:none;overflow:hidden}p{margin:0;font-size:46px}</style>
${rows.map((r) => `<div><small>${r.lang} ${r.weight} ${r.family.slice(0, 60)} ${r.extra.slice(0, 32)}</small><p lang="${r.lang}" style="font-family:${r.family.replaceAll('"', '')};font-weight:${r.weight};${r.extra}">${r.text}</p></div>`).join('')}`;
app.commandLine.appendSwitch('force-device-scale-factor', '2');
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 64 * rows.length,
      useContentSize: true,
      enableLargerThanScreen: true,
      webPreferences: { offscreen: true },
    });
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const { debugger: cdp } = window.webContents;
    cdp.attach();
    await cdp.sendCommand('DOM.enable');
    await cdp.sendCommand('CSS.enable');
    const widths = await window.webContents.executeJavaScript(
      "[...document.querySelectorAll('p')].map((p) => p.getBoundingClientRect().width.toFixed(2))",
    );
    const { root } = await cdp.sendCommand('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.sendCommand('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: 'p',
    });
    for (const [index, nodeId] of nodeIds.entries()) {
      const { fonts } = await cdp.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
      const r = rows[index];
      console.log(
        'CHROMIUM',
        index,
        widths[index],
        r.lang,
        r.weight,
        r.family.slice(0, 45),
        r.extra.slice(0, 30),
        '|',
        fonts.map((f) => `${f.postScriptName} (${f.familyName}) ${f.glyphCount}`).join(' + '),
      );
    }
    const { data } = await cdp.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 1000, height: 64 * rows.length, scale: 1 },
    });
    writeFileSync('font-test-chromium.png', Buffer.from(data, 'base64'));
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
