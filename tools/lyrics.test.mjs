import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { inspectTag, withLyrics } from "./lyrics.mjs";

const exec = fileURLToPath(new URL("./lyrics.mjs", import.meta.url));
const audio = Buffer.from([0xff, 0xfb, 0x90, 0x64, 9, 8, 7]);
const header = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 12]);
const original = Buffer.concat([header, Buffer.from("TCON"), Buffer.from([0, 0, 0, 2, 0, 0, 3, 65]), audio]);
function fixture(t, beforeA=original, beforeB=original, opts={}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "records-lyrics-test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const labels=["records","op-rec"];
  const mp3 = n => path.join(base,n,"assets","試作曲.mp3"), cat = n => path.join(base,n,"tracks.json");
  for (const n of labels) {
    fs.mkdirSync(path.dirname(mp3(n)),{recursive:true});
    fs.writeFileSync(mp3(n),n==="records"?beforeA:beforeB);
    fs.writeFileSync(cat(n),JSON.stringify([{id:"song",title:"試作曲",mp3:"assets/試作曲.mp3",...opts[n]}]));
  }
  return {base,mp3,cat,cmd:(...args)=>spawnSync(process.execPath,[exec,"--base",base,"--json",...args],{encoding:"utf8",windowsHide:true})};
}
test("dry run is read-only; applying one lyric populates both and preserves audio and tags", t => {
  const {base,mp3,cat,cmd}=fixture(t);
  const file = path.join(base,"lyrics.txt");fs.writeFileSync(file,"歌詞一行\r\n歌詞二行");
  const plan=cmd("--track","song","--lyrics",file);
  assert.equal(plan.status,1,plan.stdout+plan.stderr);assert.equal(JSON.parse(plan.stdout).changedFiles,4);
  assert.deepEqual(fs.readFileSync(mp3("records")),original);
  const apply=cmd("--track","song","--lyrics",file,"--apply");assert.equal(apply.status,0,apply.stdout+apply.stderr);
  for(const n of ["records","op-rec"]){
    const tag=inspectTag(fs.readFileSync(mp3(n)));
    assert.equal(tag.words,"歌詞一行\n歌詞二行");
    assert.deepEqual(tag.tail,audio);
    assert.deepEqual(tag.frames.find(f=>f.id==="TCON").raw,inspectTag(original).frames[0].raw);
    assert.equal(JSON.parse(fs.readFileSync(cat(n)))[0].lyrics,tag.words);
  }
  const check=cmd();assert.equal(check.status,0,check.stdout+check.stderr);assert.equal(JSON.parse(check.stdout).changedFiles,0);
});
test("existing embedded text is retained and used as the source", t => {
  const filled=withLyrics(original,"Original","eng");
  const {cmd,mp3,cat}=fixture(t,filled);
  const result=cmd("--apply");assert.equal(result.status,0,result.stdout+result.stderr);
  assert.deepEqual(fs.readFileSync(mp3("records")),filled);
  assert.equal(inspectTag(fs.readFileSync(mp3("op-rec"))).words,"Original");
  assert.equal(JSON.parse(fs.readFileSync(cat("records")))[0].lyrics,"Original");
});
test("existing catalog text repairs a dropped MP3 tag", t => {
  const {cmd,mp3,cat}=fixture(t,original,original,{records:{lyrics:"catalog words"}});
  const before=fs.readFileSync(cat("records"));
  assert.equal(cmd("--apply").status,0);
  assert.equal(inspectTag(fs.readFileSync(mp3("records"))).words,"catalog words");
  assert.deepEqual(fs.readFileSync(cat("records")),before);
});
test("conflicting lyrics block all writes", t => {
  const filled=withLyrics(original,"A","eng");
  const {cmd,mp3,cat}=fixture(t,filled,original,{records:{lyrics:"B"}});
  const before=fs.readFileSync(cat("op-rec"));
  const res=cmd("--apply");assert.equal(res.status,2,res.stderr);
  assert.match(res.stdout,/differ/);
  assert.deepEqual(fs.readFileSync(cat("op-rec")),before);
  assert.deepEqual(fs.readFileSync(mp3("op-rec")),original);
});
test("read error is not treated as empty", t => {
  const bad=Buffer.from(original);bad[5]=128;
  const {cmd,mp3}=fixture(t,bad,original,{records:{lyrics:"Words"}, "op-rec":{lyrics:"Words"}});
  const res=cmd("--apply");assert.equal(res.status,2);
  assert.match(res.stdout,/unsupported ID3/);
  assert.deepEqual(fs.readFileSync(mp3("op-rec")),original);
});
test("instrumental intent is explicit, persistent and does not add a tag", t => {
  const {cmd,mp3,cat}=fixture(t);
  assert.equal(cmd().status,2);
  const res=cmd("--track","song","--instrumental","--apply");assert.equal(res.status,0,res.stdout+res.stderr);
  assert.equal(JSON.parse(fs.readFileSync(cat("records")))[0].instrumental,true);
  assert.deepEqual(fs.readFileSync(mp3("op-rec")),original);
  assert.equal(cmd().status,0);
});
test("unregistered MP3s require catalog sync first", t => {
  const {cmd,mp3}=fixture(t);
  fs.writeFileSync(path.join(path.dirname(mp3("records")),"new.mp3"),original);
  const res=cmd();assert.equal(res.status,2);assert.match(res.stderr,/run sync-tracks/);
});
test("MP3 without ID3 can receive a new tag without touching audio", () => {
  const tagged=inspectTag(withLyrics(audio,"Words","eng"));
  assert.deepEqual(tagged.tail,audio);
  assert.equal(tagged.words,"Words");
});
test("do not transfer lyrics between different recordings with the same title",t=>{
  const filled=withLyrics(original,"Version A","eng");
  const other=Buffer.from(original);other[other.length-1]=0;
  const {cmd,mp3}=fixture(t,filled,other);
  const res=cmd("--apply"); assert.equal(res.status,2);
  assert.match(res.stdout,/no lyrics/);
  assert.deepEqual(fs.readFileSync(mp3("op-rec")),other);
});
