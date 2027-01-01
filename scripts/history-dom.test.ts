import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'vite';

await test('real DOM records home exposures of late, reused and scrolled rows with click attribution', async (t) => {
  mkdirSync(resolve('build'), { recursive: true });
  const buildDirectory = realpathSync(resolve('build'));
  const directory = mkdtempSync(join(buildDirectory, 'history-dom-'));
  assert.equal(dirname(realpathSync(directory)), buildDirectory);
  assert.ok(basename(directory).startsWith('history-dom-'));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const entry = join(directory, 'scenario.js');
  writeFileSync(
    entry,
    `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useHistoryCollection } from '@/hooks/useHistoryCollection';
import { flushActivities } from '@/services/activityService';
import { useNavigationStore } from '@/store/useNavigationStore';

// The events as the native core receives them.
const events = [];
window.cerise = {local:{onEvent:()=>()=>{}, invoke:async(method,args)=>{
  if(method==='history.getSettings')return {enabled:true,epoch:'1:1'};
  if(method==='history.recordActivityBatch'){events.push(...args.events);return true;}
  throw Error('Unexpected '+method);
}}};
window.runScenario = async () => {
  const root = createRoot(document.getElementById('root'));
  const App = () => { useHistoryCollection(); return null; };
  useNavigationStore.setState({currentPage:'home'});
  flushSync(() => root.render(createElement(App)));
  const until = async fn => {const deadline=Date.now()+4000;while(!fn()){if(Date.now()>deadline)throw Error('Timed out: '+fn);await new Promise(r=>setTimeout(r,25));}};
  if(document.visibilityState !== 'visible') throw Error('Test document is hidden');
  const list=document.createElement('div');list.setAttribute('data-history-root','');list.style.cssText='width:240px;height:120px;overflow:auto';document.body.append(list);
  window.dispatchEvent(new Event('cerise:history-roots'));
  await new Promise(r=>setTimeout(r,50));
  const row=document.createElement('div');row.style.height='40px';row.textContent='late row';row.setAttribute('data-history-target','song:late');list.append(row);
  const exposed=target=>events.find(e=>e.type==='exposure'&&e.data.target===target);
  const clicked=target=>events.find(e=>e.type==='operation'&&e.data.method==='content.click'&&e.data.target===target&&e.data.exposure_id);
  await until(()=>{row.click();return clicked('song:late');});
  row.setAttribute('data-history-target','song:reused');
  await until(()=>exposed('song:late'));
  if(clicked('song:late').data.exposure_id!==exposed('song:late').data.exposure_id)throw Error('Missing click attribution');
  await until(()=>{row.click();return clicked('song:reused');});
  const spacer=document.createElement('div');spacer.style.height='2000px';list.append(spacer);
  const later=document.createElement('div');later.style.height='40px';later.textContent='later';later.setAttribute('data-history-target','song:scrolled');list.append(later);
  await new Promise(r=>setTimeout(r,100));
  later.click();
  await flushActivities();
  if(clicked('song:scrolled'))throw Error('Offscreen row was exposed');
  list.scrollTop=list.scrollHeight;
  await until(()=>{later.click();return clicked('song:scrolled');});
  await until(()=>exposed('song:reused'));
  useNavigationStore.setState({currentPage:'library'});
  const other=document.createElement('div');other.style.height='40px';other.textContent='other';other.setAttribute('data-history-target','song:other');list.append(other);
  list.scrollTop=list.scrollHeight;
  await new Promise(r=>setTimeout(r,200));
  root.unmount();
  await new Promise(r=>setTimeout(r,50));
  await flushActivities();
  if(!exposed('song:scrolled'))throw Error('The exposure of the page left behind was lost');
  if(exposed('song:other'))throw Error('A page recommendations never read was recorded');
  if(events.some(e=>e.type==='exposure'&&e.data.phase!=='end'))throw Error('Only finished exposures are recorded');
  return 'history-dom-ok';
};`,
  );
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name: 'HistoryTest' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  assert.ok(bundle && 'output' in bundle);
  const chunk = bundle.output.find((item) => item.type === 'chunk');
  assert.ok(chunk?.type === 'chunk');
  writeFileSync(entry, chunk.code);
  writeFileSync(
    join(directory, 'index.html'),
    '<html><head><meta charset="utf-8"></head><body><div id="lyrics" data-lyrics-panel></div><div id="root"></div><script src="scenario.js"></script></body></html>',
  );
  writeFileSync(
    join(directory, 'main.cjs'),
    `const {app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(directory)});app.setPath('sessionData',${JSON.stringify(directory)});app.setPath('crashDumps',${JSON.stringify(directory)});app.setAppLogsPath(${JSON.stringify(directory)});app.disableHardwareAcceleration();app.whenReady().then(async()=>{const window=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});window.webContents.on('console-message',event=>console.error(event.message));await window.loadFile(${JSON.stringify(join(directory, 'index.html'))});const result=await window.webContents.executeJavaScript('Promise.resolve().then(() => runScenario()).catch(error => error.stack)');console.log(result);app.exit(0);}).catch(error=>{console.error(error);app.exit(1);});`,
  );
  const environment = { ...process.env };
  delete environment['ELECTRON_RUN_AS_NODE'];
  const result = await promisify(execFile)(
    resolve('node_modules/electron/dist/electron.exe'),
    [join(directory, 'main.cjs')],
    { env: environment, windowsHide: true, timeout: 60000 },
  );
  assert.match(result.stdout, /history-dom-ok/, result.stdout + result.stderr);
});
