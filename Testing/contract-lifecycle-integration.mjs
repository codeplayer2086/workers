// Run with: node --import tsx Testing/contract-lifecycle-integration.mjs
// Creates isolated test worker copies; never changes existing worker records or settings.
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const {pool}=await import('../src/db/index.ts');
const {signSessionToken,hashPasswordAsync}=await import('../src/lib/server-auth.ts');
const {countdown}=await import('../src/lib/contract-lifecycle.ts');
const base=process.env.TEST_BASE_URL||'http://localhost:3000';
const fixtures=[];
let loginUserId=null;
let assertions=0;
const check=(condition,message)=>{assert.ok(condition,message);assertions++;};
try {
 const [actors]=await pool.query("SELECT id,role,token_version FROM users WHERE is_active=TRUE AND role IN ('ADMIN','EMPLOYEE','COMPANY_REPRESENTATIVE')");
 const admin=actors.find(a=>a.role==='ADMIN');const employee=actors.find(a=>a.role==='EMPLOYEE');const representative=actors.find(a=>a.role==='COMPANY_REPRESENTATIVE');
 assert.ok(admin&&employee&&representative,'Test needs existing active accounts for all three roles.');
 const headers=actor=>({'Authorization':`Bearer ${signSessionToken(actor.id,actor.role,actor.token_version)}`,'X-Requested-With':'portal','Content-Type':'application/json'});
 async function call(path,options={},actor=employee){const response=await fetch(base+path,{...options,headers:headers(actor)});const text=await response.text();return {status:response.status,data:text?JSON.parse(text):null};}
 async function detail(id,actor=employee){const r=await call(`/api/workers/${id}/lifecycle`,{},actor);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
 async function change(id,action,notes='test notes',extra={}){const d=await detail(id);return call(`/api/workers/${id}/lifecycle`,{method:'POST',body:JSON.stringify({action,notes,expectedVersion:d.lifecycle.version,requestId:crypto.randomUUID(),...extra})});}
 async function step(id,action,notes){const r=await change(id,action,notes);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
 const [templates]=await pool.query('SELECT id FROM workers LIMIT 1');assert.ok(templates.length,'At least one worker is needed as a test fixture template.');
 const [columns]=await pool.query('SHOW COLUMNS FROM workers');const names=columns.map(c=>c.Field);
 async function worker(){const suffix=crypto.randomUUID().slice(0,12);const id=`lifecycle_test_${suffix}`;const params=[];const expressions=names.map(name=>{if(['id','worker_code','passport_number','full_name_en','registered_by_id'].includes(name)){params.push(name==='id'?id:name==='registered_by_id'?employee.id:name==='full_name_en'?'LIFECYCLE TEST WORKER':`TEST_${suffix}`);return '?';}return `\`${name}\``;});params.push(templates[0].id);await pool.query(`INSERT INTO workers (${names.map(n=>`\`${n}\``).join(',')}) SELECT ${expressions.join(',')} FROM workers WHERE id=?`,params);fixtures.push(id);return id;}
 const settings=await call('/api/contracts/settings');check(settings.status===200,'settings readable');
 const successful=await worker();let d=await detail(successful);check(!d.lifecycle.contactedAt,'pending has no start');
 let state=await step(successful,'contact');check(Date.parse(state.countdownDeadline)-Date.parse(state.contactedAt)===settings.data.durationDays*86400000,'configured countdown starts');
 state=await step(successful,'success');check(state.status==='successful_contract'&&state.stoppedAt,'success stops countdown');check((await change(successful,'report_problem')).status===409,'terminal worker cannot report problem');
 const solved=await worker();const original=await step(solved,'contact');await step(solved,'report_problem','first problem');await step(solved,'add_note','investigation note');state=await step(solved,'solve','resolved');check(state.status==='contacted'&&state.countdownDeadline===original.countdownDeadline&&state.contactedAt===original.contactedAt&&!state.stoppedAt,'solved preserves original countdown');
 await step(solved,'report_problem','second problem');await step(solved,'solve','second solution');d=await detail(solved);check(d.problems.length===2&&d.problems.every(p=>p.decision==='solved'),'all previous problem records preserved');check(d.history.some(e=>e.action==='add_note'&&e.notes==='investigation note'),'investigation note retained');
 const returned=await worker();await step(returned,'contact');await step(returned,'report_problem','cannot resolve');state=await step(returned,'unsolved','return reason');check(state.status==='return'&&state.stoppedAt&&state.finalDecisionAt,'unsolved stops countdown and returns');
 const expired=await worker();await step(expired,'contact');await pool.query('UPDATE worker_lifecycle SET contacted_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 100 DAY),countdown_deadline=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 1 DAY) WHERE worker_id=?',[expired]);const before=(await detail(expired)).lifecycle;await step(expired,'report_problem','expired problem');check(countdown((await detail(expired)).lifecycle).expired,'countdown expires during problem');state=await step(expired,'solve','solved after expiration');check(state.countdownDeadline===before.countdownDeadline&&countdown(state).expired,'solving expired problem never restores time');
 const invalid=await worker();for(const action of ['report_problem','success','unsolved'])check((await change(invalid,action)).status===409,`invalid ${action} blocked`);
 await step(invalid,'contact');check((await change(invalid,'report_problem','   ')).status===400,'blank description rejected');
 check((await call(`/api/workers/${invalid}/lifecycle`,{},representative)).status===403,'representative cannot inspect internal lifecycle');
 check((await call(`/api/workers/${invalid}/lifecycle`,{method:'POST',body:JSON.stringify({action:'success',expectedVersion:1,requestId:crypto.randomUUID()})},representative)).status===403,'representative cannot transition');
 check((await call('/api/contracts/settings',{method:'PUT',body:JSON.stringify({durationDays:12})})).status===403,'employees cannot change duration');
 check((await call('/api/contracts/settings',{method:'PUT',body:JSON.stringify({durationDays:0})},admin)).status===400,'invalid duration rejected');
 const concurrency=await worker();const request={action:'contact',expectedVersion:0,requestId:crypto.randomUUID()};const post=()=>call(`/api/workers/${concurrency}/lifecycle`,{method:'POST',body:JSON.stringify(request)});const results=await Promise.all([post(),post()]);check(results.filter(r=>r.status===200).length===1&&results.filter(r=>r.status===409).length===1,'duplicate concurrent request applies once');
 const conflict=await detail(concurrency);const contested=await Promise.all(['success','report_problem'].map(action=>call(`/api/workers/${concurrency}/lifecycle`,{method:'POST',body:JSON.stringify({action,notes:'concurrent decision',expectedVersion:conflict.lifecycle.version,requestId:crypto.randomUUID()})})));check(contested.filter(r=>r.status===200).length===1&&contested.filter(r=>r.status===409).length===1,'conflicting transitions have one winner');
 const reopened=await detail(solved,admin);check(reopened.lifecycle.countdownDeadline===original.countdownDeadline&&reopened.problems.length===2,'fresh session preserves original deadline and problem history');
 for(const [id,status] of [[successful,'successful_contract'],[returned,'return'],[solved,'contacted'],[expired,'contacted']]){for(const section of ['contacted','problematic_contract','successful_contract','return']){const listing=await call(`/api/contracts?status=${section}&search=TEST_${id.replace('lifecycle_test_','')}`);check(listing.status===200,'list endpoint works');check(listing.data.workers.some(w=>w.id===id)===(section===status),'worker appears only in current section');}}
 const [audit]=await pool.query('SELECT COUNT(*) AS total FROM audit_logs WHERE entity_id=? AND action LIKE ?',[solved,'LIFECYCLE_%']);check(audit[0].total===6,'every action audited transactionally');
 // Verify persisted problem history survives real credential login, logout, and a new login.
 loginUserId=`usr_lifecycle_${crypto.randomUUID().slice(0,12)}`;
 const email=`${loginUserId}@example.invalid`; const password=crypto.randomBytes(24).toString('hex');
 await pool.query("INSERT INTO users (id,full_name,email,password_hash,role,is_active,token_version) VALUES (?,?,?,?,'EMPLOYEE',TRUE,0)",[loginUserId,'Lifecycle login test',email,await hashPasswordAsync(password)]);
 async function login(){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'portal'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return (await r.json()).token;}
 const firstLogin=await login();
 const readSession=async token=>{const r=await fetch(base+`/api/workers/${solved}/lifecycle`,{headers:{Authorization:`Bearer ${token}`}});assert.equal(r.status,200);return r.json();};
 const beforeLogout=await readSession(firstLogin);
 const logout=await fetch(base+'/api/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${firstLogin}`,'X-Requested-With':'portal'}});check(logout.status===200,'real logout succeeds');
 const secondLogin=await login(); const afterLogin=await readSession(secondLogin);
 check(afterLogin.lifecycle.countdownDeadline===beforeLogout.lifecycle.countdownDeadline&&afterLogin.problems.length===2,'real logout and credential login preserve deadline and problems');
 if(process.env.TEST_BROWSER==='true') {
  const current=await detail(invalid);
  const result=spawnSync('python3',['Testing/contract-lifecycle-browser.py'],{input:JSON.stringify({base,token:signSessionToken(employee.id,employee.role,employee.token_version),workerId:invalid,reference:`TEST_${invalid.replace('lifecycle_test_','')}`,deadline:current.lifecycle.countdownDeadline}),encoding:'utf8',timeout:120000});
  if(result.stdout)console.log(result.stdout.trim());
  assert.equal(result.status,0,result.stderr||String(result.error));
 }
 console.log(`PASS: ${assertions} assertions covering all seven lifecycle scenarios, live permissions, concurrency, history, and section membership.`);
} finally {
 for(const id of fixtures){await pool.query('DELETE FROM audit_logs WHERE entity_id=? AND action LIKE ?',[id,'LIFECYCLE_%']);await pool.query('DELETE FROM workers WHERE id=?',[id]);}
 if(loginUserId){await pool.query("DELETE FROM audit_logs WHERE actor_id=? OR (entity_type='User' AND entity_id=?)",[loginUserId,loginUserId]);await pool.query('DELETE FROM users WHERE id=?',[loginUserId]);}
 await pool.end();
}
