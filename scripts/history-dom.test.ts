import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

await test('real DOM observes late detail roots, reused rows and scrolling with click attribution', async (t) => {
  mkdirSync(resolve('build'), { recursive: true });
  const buildDirectory = realpathSync(resolve('build'));
  const directory = mkdtempSync(join(buildDirectory, 'history-dom-'));
  assert.equal(dirname(realpathSync(directory)), buildDirectory);
  assert.ok(basename(directory).startsWith('history-dom-'));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const hook = stripTypeScriptTypes(
    readFileSync(resolve('src/renderer/src/hooks/useHistoryCollection.ts'), 'utf8'),
  )
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export function useHistoryCollection', 'function useHistoryCollection');
  const bootstrap = `
    window.events = [];
    const state = {currentPage:'playlists', scrollKey:1, searchQuery:'', activeOverlay:null, activePlaylistDetail:{id:1}};
    const useNavigationStore = {getState:()=>state, subscribe:()=>()=>{}};
    const getCurrentPlaylistDetail = state => state.activePlaylistDetail;
    const useLibraryStore = {getState:()=>({playlist:[],queueContext:null}),subscribe:()=>()=>{}};
    const usePlayerStore = {getState:()=>({playbackSessionId:0,metadata:null}),subscribe:()=>()=>{}};
    const searchOrigin=()=>null;
    const setHistoryContext=()=>{};
    const activityRecorder=()=>Promise.resolve((type,data,id)=>{window.events.push({type,data,id});return Promise.resolve();});
    const useEffect=fn=>{window.stopHistory=fn();};
    ${hook}
    useHistoryCollection();
  `;
  writeFileSync(
    join(directory, 'index.html'),
    `<html><body><div id="lyrics" data-lyrics-panel></div><script>${bootstrap}</script></body></html>`,
  );
  const scenario = `async () => {
    const until = async fn => {const deadline=Date.now()+4000;while(!fn()){if(Date.now()>deadline)throw Error('Timed out: '+fn);await new Promise(r=>setTimeout(r,25));}};
    if(document.visibilityState !== 'visible') throw Error('Test document is hidden');
    const root=document.createElement('div');root.setAttribute('data-history-root','');root.style.cssText='width:240px;height:120px;overflow:auto';document.body.append(root);
    window.dispatchEvent(new Event('cerise:history-roots'));
    await new Promise(r=>setTimeout(r,50));
    const row=document.createElement('div');row.style.height='40px';row.textContent='late row';row.setAttribute('data-history-target','song:late');root.append(row);
    await until(()=>events.some(e=>e.type==='exposure'&&e.data.target==='song:late'&&e.data.phase==='start'));
    row.click();
    await until(()=>events.some(e=>e.type==='operation'&&e.data.method==='content.click'));
    const start=events.find(e=>e.type==='exposure'&&e.data.target==='song:late'&&e.data.phase==='start');
    const click=events.find(e=>e.type==='operation'&&e.data.method==='content.click');
    if(click.data.exposure_id!==start.data.exposure_id)throw Error('Missing click attribution');
    row.setAttribute('data-history-target','song:reused');
    await until(()=>events.some(e=>e.type==='exposure'&&e.data.target==='song:reused'&&e.data.phase==='start'));
    const spacer=document.createElement('div');spacer.style.height='2000px';root.append(spacer);
    const later=document.createElement('div');later.style.height='40px';later.textContent='later';later.setAttribute('data-history-target','song:scrolled');root.append(later);
    await new Promise(r=>setTimeout(r,100));
    if(events.some(e=>e.type==='exposure'&&e.data.target==='song:scrolled'))throw Error('Offscreen row was exposed');
    root.scrollTop=root.scrollHeight;
    await until(()=>events.some(e=>e.type==='exposure'&&e.data.target==='song:scrolled'&&e.data.phase==='start'));
    stopHistory();return 'history-dom-ok';
  }`;
  writeFileSync(
    join(directory, 'main.cjs'),
    `const {app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(directory)});app.setPath('sessionData',${JSON.stringify(directory)});app.setPath('crashDumps',${JSON.stringify(directory)});app.setAppLogsPath(${JSON.stringify(directory)});app.disableHardwareAcceleration();app.whenReady().then(async()=>{const window=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});await window.loadFile(${JSON.stringify(join(directory, 'index.html'))});const result=await window.webContents.executeJavaScript('('+${JSON.stringify(scenario)}+')()');console.log(result);app.exit(0);}).catch(error=>{console.error(error);app.exit(1);});`,
  );
  const environment = { ...process.env };
  delete environment['ELECTRON_RUN_AS_NODE'];
  const result = await promisify(execFile)(
    resolve('node_modules/electron/dist/electron.exe'),
    [join(directory, 'main.cjs')],
    { env: environment, windowsHide: true, timeout: 20000 },
  );
  assert.match(result.stdout, /history-dom-ok/);
});
