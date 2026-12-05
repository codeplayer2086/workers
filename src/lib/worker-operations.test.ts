import test from 'node:test';
import assert from 'node:assert/strict';
import {companyCanRead,companySafeProfile,workerCoreMissing} from './worker-operations-policy';
import {assertWorkerDatabaseTarget} from './worker-database-target';

test('company visibility isolates drafts, archives and other allocations',()=>{
 for(const published of [false,true])for(const archived of [false,true]){
  assert.equal(companyCanRead({published,archived,currentCompanyId:'other'},'mine'),false);
  assert.equal(companyCanRead({published,archived,currentCompanyId:null},'mine'),published&&!archived);
 }
 assert.equal(companyCanRead({published:false,archived:false,currentCompanyId:'mine'},'mine'),true);
 assert.equal(companyCanRead({published:true,archived:false,currentCompanyId:null},null),false);
 const safe=companySafeProfile({fullNameEn:'Worker',phoneNumber:'private',addressEn:'private',registeredById:'staff',updatedById:'staff',notesEn:'private',notesAr:'private'});
 assert.equal(safe.phoneNumber,undefined);assert.equal(safe.addressEn,undefined);assert.equal(safe.notesEn,null);assert.equal(safe.fullNameEn,'Worker');
});
test('publication uses core fields and photos without requiring compliance scans',()=>{
 const profile={fullNameEn:'Worker',dateOfBirth:'1995-01-01',gender:'FEMALE',nationality:'Bangladeshi',religion:'MUSLIM',maritalStatus:'SINGLE',passportNumber:'P12345',occupationCode:'HOUSEMAID',facePhotoPath:'face',fullBodyPhotoPath:'body'};
 assert.deepEqual(workerCoreMissing(profile),[]);assert.ok(workerCoreMissing({...profile,facePhotoPath:null}).includes('Face photo'));
 assert.ok(workerCoreMissing({...profile,dateOfBirth:'invalid'}).includes('Valid date of birth'));
 assert.ok(workerCoreMissing({...profile,passportIssueDate:'2026-01-01',passportExpiryDate:'2025-01-01'}).includes('Passport expiry after issue date'));
});
test('database guard rejects unconfirmed and non-Namecheap production targets before queries',()=>{
 const env={MYSQL_HOST:'localhost',MYSQL_DATABASE:'emedkrvo_workers',MYSQL_USER:'test',MYSQL_PASSWORD:'test',WORKER_DEPLOYMENT_TARGET:'namecheap',WORKER_DATABASE_NAME:'emedkrvo_workers'};
 assert.doesNotThrow(()=>assertWorkerDatabaseTarget(env));
 for(const change of [{MYSQL_HOST:'external.example'}, {MYSQL_DATABASE:'other_db'}, {WORKER_DATABASE_NAME:'emedkrvo_other'}, {WORKER_DEPLOYMENT_TARGET:''}])assert.throws(()=>assertWorkerDatabaseTarget({...env,...change}));
});

test('local test database requires its exact name, loopback port and explicit confirmation',()=>{
 const env={MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'13307',MYSQL_DATABASE:'workers_portal_local_test',MYSQL_USER:'workers_local_test',MYSQL_PASSWORD:'test',WORKER_DEPLOYMENT_TARGET:'local-test',WORKER_DATABASE_NAME:'workers_portal_local_test'};
 assert.doesNotThrow(()=>assertWorkerDatabaseTarget(env));
 for(const change of [{MYSQL_HOST:'199.188.206.66'},{MYSQL_HOST:'external.example'},{MYSQL_PORT:'13306'},{MYSQL_PORT:'3306'},{MYSQL_DATABASE:'emedkrvo_workers_portal'},{WORKER_DATABASE_NAME:''},{WORKER_DEPLOYMENT_TARGET:'namecheap'},{DATABASE_URL:'mysql://test:test@external.example:13307/workers_portal_local_test'}])assert.throws(()=>assertWorkerDatabaseTarget({...env,...change}));
});

test('approval transactions preserve approved revisions, repeat placements, actor history and rollback',async()=>{
 let state:any={worker:{id:'w1',worker_code:'W1',full_name_en:'Original Worker',date_of_birth:'1995-01-01',gender:'FEMALE',nationality:'Bangladeshi',religion:'MUSLIM',marital_status:'SINGLE',passport_number:'P12345',occupation_code:'HOUSEMAID',face_photo_path:'face',full_body_photo_path:'full',registered_by_id:'employee',created_at:new Date(),status:'DRAFT'},operations:{worker_id:'w1',version:0,published:false,archived:false,approved_profile:null,current_placement_id:null},approvals:[],placements:[],events:[]};let backup:any;let failEvent=false;
 const conn:any={beginTransaction:async()=>{backup=structuredClone(state);},commit:async()=>{},rollback:async()=>{state=backup;},release:()=>{},query:async(sql:string,p:any[]=[])=>{
  if(sql.startsWith('SELECT * FROM workers'))return [[state.worker]];
  if(sql.startsWith('SELECT * FROM worker_operations'))return [[state.operations]];
  if(sql.startsWith('SELECT * FROM worker_approvals'))return [state.approvals.filter((a:any)=>a.id===p[0])];
  if(sql.startsWith('SELECT id FROM worker_approvals'))return [state.approvals.filter((a:any)=>a.worker_id===p[0]&&a.kind===p[1]&&a.status==='pending')];
  if(sql.startsWith('SELECT * FROM companies'))return [[{id:p[0],name_en:'Company '+p[0],is_active:true}]];
  if(sql.startsWith('SELECT * FROM company_cv_templates'))return [[]];
  if(sql.startsWith('SELECT state FROM worker_placements'))return [state.placements.filter((a:any)=>a.id===p[0]).map((a:any)=>({state:a.state}))];
  if(sql.startsWith('INSERT INTO worker_lifecycle'))return [{}];
  if(sql.startsWith('SELECT * FROM worker_placements'))return [state.placements.filter((a:any)=>a.id===p[0])];
  if(sql.startsWith('INSERT INTO worker_approvals')){state.approvals.push({id:p[0],worker_id:p[1],placement_id:p[2],kind:p[3],expected_version:p[4],payload:JSON.parse(p[5]),requested_by:p[6],status:'pending'});return [{}];}
  if(sql.startsWith('INSERT INTO worker_placements')){state.placements.push({id:p[0],worker_id:p[1],company_id:p[2],profile:JSON.parse(p[3]),state:JSON.parse(p[4]),placed_by:p[5]});return [{}];}
  if(sql.startsWith('INSERT INTO worker_operation_events')){if(failEvent)throw new Error('Audit outage');state.events.push({id:p[0],worker:p[1],placement:p[2],actor:p[3],action:p[4],details:JSON.parse(p[5])});return [{}];}
  if(sql.startsWith('UPDATE worker_approvals')){Object.assign(state.approvals.find((a:any)=>a.id===p[3]),{status:p[0],decided_by:p[1],decision_notes:p[2]});return [{}];}
  if(sql.startsWith('UPDATE worker_placements')){const placement=state.placements.find((a:any)=>a.id===p[4]);placement.state=JSON.parse(p[0]);if(p[1]){placement.ended_at='ended';placement.end_reason=p[3];}return [{}];}
  if(sql.startsWith('UPDATE worker_operations')){if(sql.includes('version=version+1'))state.operations.version++;if(sql.includes('approved_profile=?')){state.operations.published=true;state.operations.approved_profile=JSON.parse(p[0]);}if(sql.includes('current_placement_id=?')){state.operations.current_placement_id=p[0];state.operations.published=false;}if(sql.includes('current_placement_id=NULL')){state.operations.current_placement_id=null;state.operations.published=false;}if(sql.includes('archived=TRUE')){state.operations.archived=true;state.operations.published=false;}return [{}];}
  if(sql.startsWith('UPDATE workers'))return [{}];
  throw new Error('Unhandled test query: '+sql);
 }};
 const oldPool=globalThis._mysqlPool;globalThis._mysqlPool={getConnection:async()=>conn} as any;
 try{
  const {requestApproval,decideApproval}=await import('./worker-operations-service');
  async function request(kind:any,companyId?:string){const input={requestId:crypto.randomUUID(),kind,companyId,expectedVersion:state.operations.version,notes:'Reviewed reason'};await requestApproval('w1','employee',input);return input.requestId;}
  const publish=await request('publish');assert.equal(state.operations.published,false);await decideApproval(publish,'admin',true,'Ready');assert.equal(state.operations.approved_profile.fullNameEn,'Original Worker');
  state.worker.full_name_en='Unapproved Change';state.operations.version++;assert.equal(state.operations.approved_profile.fullNameEn,'Original Worker');
  const stale=await request('publish');state.operations.version++;await assert.rejects(decideApproval(stale,'admin',true,'Approve'),/changed/);await decideApproval(stale,'admin',false,'Resubmit');
  const slipped=await request('publish');state.worker.full_name_en='Concurrent edit';await assert.rejects(decideApproval(slipped,'admin',true,'Approve'),/profile or video changed/);await decideApproval(slipped,'admin',false,'Review changed fields');
  const place=await request('place','company1');await decideApproval(place,'admin',true,'Placed');const first=state.placements[0];assert.equal(first.profile.fullNameEn,'Original Worker');assert.equal(first.state.status,'pending_contact');
  first.state={...first.state,status:'problematic_contract',contactedAt:'2026-01-01T00:00:00.000Z',countdownDeadline:'2026-02-01T00:00:00.000Z'};
  const returned=await request('return');await decideApproval(returned,'admin',true,'Return approved');assert.equal(state.operations.current_placement_id,null);assert.equal(state.placements[0].state.status,'return');assert.equal(state.operations.published,false);
  const republish=await request('publish');await decideApproval(republish,'admin',true,'Ready again');const replace=await request('place','company2');await decideApproval(replace,'admin',true,'New placement');assert.equal(state.placements.length,2);assert.equal(state.placements[0].company_id,'company1');assert.equal(state.placements[1].company_id,'company2');assert.equal(state.placements[1].state.countdownDeadline,null);assert.equal(state.placements[0].state.countdownDeadline,'2026-02-01T00:00:00.000Z');
  state.placements[1].state={...state.placements[1].state,status:'contacted'};const success=await request('success');const before=JSON.stringify(state);failEvent=true;await assert.rejects(decideApproval(success,'admin',true,'Complete'),/Audit outage/);assert.equal(JSON.stringify(state),before);failEvent=false;await decideApproval(success,'admin',true,'Complete');assert.ok(state.operations.current_placement_id,'Successful worker stays allocated');
  const release=await request('release');await decideApproval(release,'admin',true,'Employment ended');assert.equal(state.operations.current_placement_id,null);assert.equal(state.placements[1].state.status,'successful_contract');assert.ok(state.events.some((e:any)=>e.actor==='admin'&&e.action==='APPROVAL_APPROVED'));
 }finally{globalThis._mysqlPool=oldPool;}
});

test('HTTP role gates deny company management and employee approval bypasses before storage',async()=>{
 const {installWorkerOperations}=await import('./worker-operations-routes');
 const {primeUserAuthCache,signSessionToken,invalidateUserAuthCache}=await import('./server-auth');
 const original=process.env.SESSION_SECRET;process.env.SESSION_SECRET='worker-workspace-role-test-0123456789abcdef0123456789';
 const routes=new Map<string,any[]>();const app:any={get:(p:string,...h:any[])=>routes.set('GET '+p,h),post:(p:string,...h:any[])=>routes.set('POST '+p,h),delete:(p:string,...h:any[])=>routes.set('DELETE '+p,h),use:(p:string,...h:any[])=>routes.set('USE '+p,h)};
 installWorkerOperations(app);
 async function call(key:string,role:string|null,body:any={},path='/'){
  const actor:any={id:'test_'+role,fullName:'Staff',email:'staff@example.invalid',role,isActive:true,isSuperAdmin:false,companyId:role==='COMPANY'?'company1':null,tokenVersion:0};if(role)primeUserAuthCache(actor);
  const req:any={headers:role?{authorization:`Bearer ${signSessionToken(actor.id,role as any,0)}`}:{},cookies:{},params:{id:'worker1'},query:{},path,method:'POST',body};
  const res:any={statusCode:200,body:null,status(c:number){this.statusCode=c;return this;},json(v:any){this.body=v;return this;}};
  for(const handler of routes.get(key)!){let next=false;await handler(req,res,(error:any)=>{assert.ifError(error);next=true;});if(!next)break;}return res.statusCode;
 }
 try{
  assert.equal(await call('GET /api/worker-workspace',null),401);
  assert.equal(await call('GET /api/worker-workspace','COMPANY'),403);
  assert.equal(await call('POST /api/worker-workspace/:id/status','COMPANY',{}),403);
  assert.equal(await call('POST /api/worker-workspace/:id/status','EMPLOYEE',{action:'success'}),400);
  assert.equal(await call('POST /api/worker-workspace/:id/requests','COMPANY'),403);
  assert.equal(await call('USE /api','COMPANY',{},'/workers/w1/video'),403);
  assert.equal(await call('POST /api/worker-approvals/:id/decision','EMPLOYEE',{approve:true,notes:'Bypass'}),403);
  assert.equal(await call('POST /api/worker-workspace/:id/requests','EMPLOYEE',{}),410);
  for(const action of ['success','unsolved','assign_company'])assert.equal(await call('USE /api/workers/:id','EMPLOYEE',{action},'/lifecycle'),403);
  assert.equal(await call('USE /api/workers/:id','ADMIN',{status:'PUBLISHED'},'/status'),403);
 }finally{invalidateUserAuthCache();if(original===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=original;}
});
