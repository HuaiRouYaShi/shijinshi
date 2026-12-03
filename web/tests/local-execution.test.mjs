import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { executeLocal } from '../scripts/local-execution.mjs';

const response = () => Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function eventually(read, message) { for (let i=0;i<120;i++) { const value=await read(); if (value) return value; await delay(20); } assert.fail(message); }
async function fixture(t, script) {
  const folder=await mkdtemp(join(tmpdir(),'shijinshi-execution-test-')), pidfile=join(folder,'pid');
  let pid;
  t.after(async()=>{ if(pid) {try{process.kill(-pid,'SIGKILL')}catch{} } await rm(folder,{recursive:true,force:true}); });
  const readPid=async()=>{try{pid=Number(await readFile(pidfile,'utf8'));return pid}catch{return null}};
  return {folder,pidfile,script:`const fs=require('node:fs');${script};fs.writeFileSync(${JSON.stringify(pidfile)},String(process.pid));`,readPid};
}

test('disconnect force-stops a local executor that ignores SIGTERM and releases response listeners', async t => {
  const f=await fixture(t,"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)");
  const res=response();
  const execution=executeLocal(process.execPath,['-e',f.script],res,{cwd:f.folder,timeout:5000,terminateGraceMs:60});
  const rejected=assert.rejects(execution,/取消或超时/);
  const pid=await eventually(f.readPid,'executor started');res.destroyed=true;res.emit('close');
  await rejected;await eventually(()=>!alive(pid),'cancelled executor was reaped');assert.equal(res.listenerCount('close'),0);
});

test('timeout kills descendants even after their launcher exits and closes its own pipes', async t => {
  const f=await fixture(t,"process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000)");
  const childPid=join(f.folder,'child-pid');
  const child=`process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(${JSON.stringify(childPid)},String(process.pid));setInterval(()=>{},1000);`;
  const script=f.script+`require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});`;
  const res=response();
  const execution=executeLocal(process.execPath,['-e',script],res,{cwd:f.folder,timeout:800,terminateGraceMs:70});
  const rejected=assert.rejects(execution,/取消或超时/);
  await eventually(f.readPid,'launcher started');
  const pid=await eventually(async()=>{try{return Number(await readFile(childPid,'utf8'))}catch{return null}},'descendant started');
  t.after(()=>{try{process.kill(pid,'SIGKILL')}catch{}});
  await rejected;await eventually(()=>!alive(pid),'descendant was terminated after launcher exit');
});

test('an already disconnected request cannot start a process', async t => {
  const f=await fixture(t,'');const res=response();res.destroyed=true;
  await assert.rejects(executeLocal(process.execPath,['-e',f.script],res,{cwd:f.folder}),/取消或超时/);
  assert.equal(await f.readPid(),null);assert.equal(res.listenerCount('close'),0);
});

test('normal completion, stdin delivery and start failure clean up independently', async t => {
  const folder=await mkdtemp(join(tmpdir(),'shijinshi-execution-input-'));t.after(()=>rm(folder,{recursive:true,force:true}));
  const res=response();const path=join(folder,'input.json');
  assert.equal(await executeLocal(process.execPath,['-e',`process.stdin.pipe(require('node:fs').createWriteStream(${JSON.stringify(path)}))`],res,{cwd:folder,inputJSON:'{"synthetic":true}'}),0);
  assert.equal(await readFile(path,'utf8'),'{"synthetic":true}');assert.equal(res.listenerCount('close'),0);
  await assert.rejects(executeLocal(join(folder,'missing'),[],res,{cwd:folder}),/启动失败/);assert.equal(res.listenerCount('close'),0);
});
