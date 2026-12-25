#!/usr/bin/env python3
"""Measure real Chromium IndexedDB + WebCrypto implementation in isolated local dev entry."""
import argparse,json
from playwright.sync_api import sync_playwright
a=argparse.ArgumentParser();a.add_argument("--chromium",required=True);a.add_argument("--output",required=True);args=a.parse_args()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=args.chromium,headless=True,args=["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1"])
 c=b.new_context();page=c.new_page();page.goto("http://127.0.0.1:4179/__vault_bench.html");page.wait_for_function("Boolean(window.__vaultModule)",timeout=30000);page.wait_for_timeout(700)
 report=page.evaluate("""async () => {
  const { IndexedDBAttemptVault, getVaultCryptoKey } = window.__vaultModule;
  sessionStorage.setItem('trstprep_user_profile',JSON.stringify({id:'fixture-vault'}));
  const v=new IndexedDBAttemptVault(); await v.init();
  if(!v.db)throw Error('No real IndexedDB database');
  const key=await getVaultCryptoKey('fixture-vault',v.db);
  const getRaw = (id)=>new Promise((res,rej)=>{let r=v.db.transaction('answers').objectStore('answers').get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const q=(xs,f)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*f)-1];
  const cases=[];
  for(const n of [100,500]) {
    const id='bench-attempt-'+n;
    await v.saveAttempt({attemptId:id,testId:'fixture-test',userId:'fixture-vault',status:'active',sectionTimers:{General:123}});
    const times=[];
    for(let i=0;i<n;i++){const t=performance.now();await v.saveAnswer({attemptId:id,questionId:'q'+i,selectedOption:i%4,timeSpentSeconds:i%17,markedForReview:i%7===0});times.push(performance.now()-t)}
    const t=performance.now();const answers=await v.getAnswersForAttempt(id);const answersMs=performance.now()-t;
    const t2=performance.now();const pending=await v.getPendingMutations(id);const pendingMs=performance.now()-t2;
    const raw=await getRaw(id+'_q0');const ans=await v.getAnswer(id,'q13');
    const encrypted=raw?._encryptedData && raw.selectedOption===undefined;
    const ivTyped=raw?._encryptedData?.iv instanceof Uint8Array;
    if(answers.length!==n||pending.length!==n||ans.selectedOption!==1||ans.timeSpentSeconds!==13||!encrypted||!ivTyped||key.extractable)throw Error('Vault correctness failed');
    cases.push({n,saveSamplesMs:times,p50:q(times,.5),p95:q(times,.95),answersMs,pendingMs,answers:answers.length,pending:pending.length,encrypted:Boolean(encrypted),ivTyped});
  }
  const t3=performance.now();const cleared=await v.clearAttempt('bench-attempt-100');const clearMs=performance.now()-t3;
  const retained=(await v.getAnswersForAttempt('bench-attempt-500')).length;
  const removed=(await v.getAnswersForAttempt('bench-attempt-100')).length;
  if(!cleared||retained!==500||removed!==0||(await v.getPendingMutations('bench-attempt-100')).length!==0)throw Error('Cross-attempt isolation failed');
  return {cases,clearMs,retained,removed,keyExtractable:key.extractable,realIndexedDB:true};
 }""")
 page.reload(); page.wait_for_function("Boolean(window.__vaultModule)"); persisted=page.evaluate("""async()=>{const {IndexedDBAttemptVault}=window.__vaultModule;const v=new IndexedDBAttemptVault();await v.init();const a=await v.getAnswer('bench-attempt-500','q13');return {selectedOption:a?.selectedOption,timeSpentSeconds:a?.timeSpentSeconds,pending:(await v.getPendingMutations('bench-attempt-500')).length};}""")
 assert persisted=={"selectedOption":1,"timeSpentSeconds":13,"pending":500},persisted
 report["reload"]=persisted;open(args.output,"w").write(json.dumps(report,indent=2))
 c.close();b.close();print("PASS real IndexedDB encryption, typed IV, reload, pending index, per-attempt isolation")
