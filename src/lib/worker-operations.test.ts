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
  first.state={...first.state,status:'problematic_contract',contactedAt:'2026-01-01T00:00:00.000Z',flightDate:'2026-01-02',countdownDeadline:'2026-02-01T00:00:00.000Z'};
  const returned=await request('return');await decideApproval(returned,'admin',true,'Return approved');assert.equal(state.operations.current_placement_id,null);assert.equal(state.placements[0].state.status,'return');assert.equal(state.operations.published,false);
  const republish=await request('publish');await decideApproval(republish,'admin',true,'Ready again');const replace=await request('place','company2');await decideApproval(replace,'admin',true,'New placement');assert.equal(state.placements.length,2);assert.equal(state.placements[0].company_id,'company1');assert.equal(state.placements[1].company_id,'company2');assert.equal(state.placements[1].state.countdownDeadline,null);assert.equal(state.placements[0].state.countdownDeadline,'2026-02-01T00:00:00.000Z');
  state.placements[1].state={...state.placements[1].state,status:'flight',flightDate:'2026-01-02'};const success=await request('success');const before=JSON.stringify(state);failEvent=true;await assert.rejects(decideApproval(success,'admin',true,'Complete'),/Audit outage/);assert.equal(JSON.stringify(state),before);failEvent=false;await decideApproval(success,'admin',true,'Complete');assert.ok(state.operations.current_placement_id,'Successful worker stays allocated');
  const release=await request('release');await decideApproval(release,'admin',true,'Employment ended');assert.equal(state.operations.current_placement_id,null);assert.equal(state.placements[1].state.status,'successful_contract');assert.ok(state.events.some((e:any)=>e.actor==='admin'&&e.action==='APPROVAL_APPROVED'));
 }finally{globalThis._mysqlPool=oldPool;}
});

test('worker routes enforce role gates and archive workers without deleting their records',async()=>{
 const {installWorkerOperations}=await import('./worker-operations-routes');
 const {primeUserAuthCache,signSessionToken,invalidateUserAuthCache}=await import('./server-auth');
 const { pool } = await import('../db/index');
 const original=process.env.SESSION_SECRET;process.env.SESSION_SECRET='worker-workspace-role-test-0123456789abcdef0123456789';
 const routes=new Map<string,any[]>();const app:any={get:(p:string,...h:any[])=>routes.set('GET '+p,h),post:(p:string,...h:any[])=>routes.set('POST '+p,h),delete:(p:string,...h:any[])=>routes.set('DELETE '+p,h),use:(p:string,...h:any[])=>routes.set('USE '+p,h)};
 installWorkerOperations(app);
 async function invoke(key:string,role:string|null,body:any={},path='/',query={},method?:string){
  const actor:any={id:'test_'+role,fullName:'Staff',email:'staff@example.invalid',role,isActive:true,isSuperAdmin:false,companyId:role==='COMPANY'?'company1':null,tokenVersion:0};if(role)primeUserAuthCache(actor);
  const routeMethod = key.split(' ')[0];
  const req:any={headers:role?{authorization:`Bearer ${signSessionToken(actor.id,role as any,0)}`}:{},cookies:{},params:{id:'worker1'},query,path,method:method ?? (routeMethod==='USE'?'POST':routeMethod),body};
  const res:any={statusCode:200,body:null,status(c:number){this.statusCode=c;return this;},json(v:any){this.body=v;return this;},end(){}};
  for(const handler of routes.get(key)!){let next=false;await handler(req,res,(error:any)=>{assert.ifError(error);next=true;});if(!next)break;}return res;
 }
 const call = async (...args: Parameters<typeof invoke>) => (await invoke(...args)).statusCode;
 const originalGetConnection = pool.getConnection;
 try{
  assert.equal(await call('GET /api/worker-workspace',null),401);
  assert.equal(await call('GET /api/worker-workspace','COMPANY'),403);
  assert.equal(await call('POST /api/worker-workspace/:id/status','COMPANY',{}),403);
  assert.equal(await call('POST /api/worker-workspace/:id/status','EMPLOYEE',{action:'success'}),400);
  assert.equal(await call('POST /api/worker-workspace/:id/requests','COMPANY'),403);
  assert.equal(await call('USE /api','COMPANY',{},'/workers/w1/video'),403);
  const originalQuery = pool.query;
  const queries: string[] = [];
  pool.query = (async (sql: string, parameters: string[]) => {
    queries.push(sql);
    if (sql.includes('visible_profile')) {
      assert.ok(sql.includes('AND o.worker_id=?'));
      assert.deepEqual(parameters, ['company1', 'company1', 'worker1']);
      return [[], []];
    }
    assert.match(sql, /WHERE id=\? AND worker_id=\? AND company_id=\?/);
    assert.deepEqual(parameters, ['placement1', 'worker1', 'company1']);
    return [[], []];
  }) as unknown as typeof pool.query;
  try {
    assert.equal(await call('USE /api', 'COMPANY', {}, '/CANDIDATES/worker1/'), 404);
    assert.equal(await call('USE /api', 'COMPANY', {}, '/candidates/worker1', { placement: 'placement1' }), 404);
    assert.equal(queries.length, 2);
  } finally {
    pool.query = originalQuery;
  }
  const catalogProfiles = [
    { id: 'with-dob', dateOfBirth: new Date(Date.now() - 32.5 * 31_557_600_000).toISOString(), phoneNumber: 'private' },
    { id: 'no-dob', dateOfBirth: null },
    { id: 'invalid-dob', dateOfBirth: 'invalid' },
    { id: 'with-age', age: 37 },
  ];
  pool.query = (async (sql: string, parameters: unknown[]) => {
    if (sql.startsWith('SELECT o.approved_profile')) {
      assert.match(sql, /o\.archived=FALSE AND o\.published=TRUE AND o\.current_placement_id IS NULL/);
      assert.deepEqual(parameters, [25, 25]);
      return [catalogProfiles.map(profile => ({ approved_profile: JSON.stringify(profile) }))];
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM worker_operations')) return [[{ total: 29 }]];
    if (sql.includes('visible_profile')) {
      return [catalogProfiles.map(profile => ({ published: true, visible_profile: JSON.stringify(profile) }))];
    }
    assert.match(sql, /worker_lifecycle|SELECT p\.worker_id,p\.state/);
    return [[]];
  }) as unknown as typeof pool.query;
  try {
    const companyCatalog = (query: Record<string, string>) => invoke('USE /api', 'COMPANY', {}, '/candidates', query, 'GET');
    const paginated = await companyCatalog({ page: '2' });
    assert.equal(paginated.statusCode, 200);
    assert.equal(paginated.body.total, 29);
    assert.equal(paginated.body.page, 2);
    assert.deepEqual(paginated.body.candidates.map((worker: { age: number | null }) => worker.age), [32, null, null, 37]);
    assert.equal(paginated.body.candidates[0].phoneNumber, undefined);
    const unpaginated = await companyCatalog({});
    assert.deepEqual(unpaginated.body.map((worker: { age: number | null }) => worker.age), [32, null, null, 37]);
    const filtered = await companyCatalog({ minAge: '32', maxAge: '32' });
    assert.deepEqual(filtered.body.map((worker: { id: string }) => worker.id), ['with-dob']);
  } finally {
    pool.query = originalQuery;
  }
  assert.equal(await call('POST /api/worker-approvals/:id/decision','EMPLOYEE',{approve:true,notes:'Bypass'}),403);
  assert.equal(await call('POST /api/worker-workspace/:id/requests','EMPLOYEE',{}),410);
  for(const action of ['success','unsolved','assign_company'])assert.equal(await call('USE /api/workers/:id','EMPLOYEE',{action},'/lifecycle'),403);
  assert.equal(await call('USE /api/workers/:id','ADMIN',{status:'PUBLISHED'},'/status'),403);
  const deleteRoute = 'DELETE /api/worker-workspace/:id';
  assert.equal(await call(deleteRoute, null), 401);
  assert.equal(await call(deleteRoute, 'EMPLOYEE'), 403);
  assert.equal(await call(deleteRoute, 'COMPANY'), 403);
  assert.equal(await call('GET /api/worker-workspace', 'EMPLOYEE', {}, '/', { view: 'archived' }), 403);

  let workerExists = false;
  const operations = { archived: false, published: true, version: 2, current_placement_id: 'placement1' as string | null };
  const archiveActors: string[] = [];
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    async query(sql: string, params: string[]) {
      if (sql === 'SELECT * FROM workers WHERE id=? FOR UPDATE') return [workerExists ? [{ id: 'worker1' }] : []];
      if (sql === 'SELECT * FROM worker_operations WHERE worker_id=? FOR UPDATE') return [[operations]];
      if (sql.startsWith('UPDATE worker_operations SET archived=TRUE')) {
        assert.match(sql, /published=FALSE, version=version\+1/);
        assert.deepEqual(params, ['worker1']);
        Object.assign(operations, { archived: true, published: false, version: operations.version + 1 });
        return;
      }
      if (sql.startsWith('INSERT INTO worker_operation_events')) {
        assert.equal(params[1], 'worker1');
        assert.equal(params[4], 'WORKER_ARCHIVED');
        archiveActors.push(params[3]);
        return;
      }
      assert.fail(`Unexpected archive query: ${sql}`);
    },
  };
  pool.getConnection = async () => connection as Awaited<ReturnType<typeof originalGetConnection>>;
  assert.equal(await call(deleteRoute, 'ADMIN'), 404);
  workerExists = true;
  assert.equal(await call(deleteRoute, 'ADMIN'), 409);
  assert.equal(operations.archived, false);
  assert.deepEqual(archiveActors, []);
  operations.current_placement_id = null;
  assert.equal(await call(deleteRoute, 'ADMIN'), 204);
  assert.equal(await call(deleteRoute, 'ADMIN'), 204);
  assert.deepEqual(operations, { archived: true, published: false, version: 3, current_placement_id: null });
  assert.deepEqual(archiveActors, ['test_ADMIN']);
 }finally{pool.getConnection=originalGetConnection;invalidateUserAuthCache();if(original===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=original;}
});
