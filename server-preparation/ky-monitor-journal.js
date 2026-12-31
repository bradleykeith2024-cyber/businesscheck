// Dedicated monitoring journal; no access to customer tables, payment
// mutation or raw provider observations. A claimed slot is never retried.
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const actorId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const slotAt=now=>now-now%3600;
const validSlot=v=>integer(v)&&v%3600===0;
const halfHour=1800;
const scanGrace=900;
const watchOpen=1200,watchGrace=1500;
const transport=new Set(['provider_reported_delivered','queued_unverified','delivery_failed','delivery_unverified']);
const scanStates=new Set(['clean','review','incomplete']);
async function all(stmt,max=2){
 const r=await stmt.all();
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>max)throw Error('Monitor journal unverified');
 return r.results;
}
async function change(stmt,match){
 const rows=await all(stmt,1);
 if(rows.length===0)return false;
 if(!match(rows[0]))throw Error('Monitor journal unverified');
 return true;
}
export async function openKyMonitorJournal(db,customerDb){
 if(!db||!customerDb||db===customerDb)throw Error('Separate monitoring journal required');
 const names=await all(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('accounts','checkout_attempts','payment_sandbox_environment')"),3);
 if(names.length)throw Error('Wrong monitoring journal');
 const marker=await all(db.prepare('SELECT id,purpose FROM ky_monitor_namespace'),1);
 if(marker.length!==1||marker[0].id!==1||marker[0].purpose!=='ky-commercial-monitor-journal-v1')throw Error('Wrong monitoring journal');
 return {
  async claim(now){
   if(!integer(now))throw Error('Invalid clock');
   const slot=slotAt(now);
   // A missed scan is not retroactively repaired by a late invocation.
   if(now>=slot+scanGrace)return null;
   const ok=await change(db.prepare("INSERT INTO ky_monitor_runs(slot,started_at,updated_at) VALUES(?,?,?) ON CONFLICT(slot) DO NOTHING RETURNING slot,scan_state,transport_state").bind(slot,now,now),r=>r.slot===slot&&r.scan_state==='pending'&&r.transport_state==='claimed');
   return ok?slot:null;
  },
  async scan(slot,coverage,now){
   if(!validSlot(slot)||!scanStates.has(coverage)||!integer(now)||now<slot||now>=slot+3600)return false;
   return change(db.prepare("UPDATE ky_monitor_runs SET scan_state=?,updated_at=?,transport_state=CASE WHEN ?='clean' THEN 'no_send' ELSE 'claimed' END WHERE slot=? AND scan_state='pending' AND transport_state='claimed' AND updated_at<=? RETURNING slot,scan_state,transport_state").bind(coverage,now,coverage,slot,now),r=>r.slot===slot&&r.scan_state===coverage&&r.transport_state===(coverage==='clean'?'no_send':'claimed'));
  },
  async sendClaim(slot,now){
   if(!validSlot(slot)||!integer(now)||now<slot||now>=slot+3600)return false;
   return change(db.prepare("UPDATE ky_monitor_runs SET transport_state='sending',updated_at=? WHERE slot=? AND scan_state IN ('review','incomplete') AND transport_state='claimed' AND updated_at<=? RETURNING slot,transport_state").bind(now,slot,now),r=>r.slot===slot&&r.transport_state==='sending');
  },
  async record(slot,state,now){
   if(!validSlot(slot)||!transport.has(state)||!integer(now)||now<slot||now>=slot+3600)return false;
   return change(db.prepare("UPDATE ky_monitor_runs SET transport_state=?,updated_at=? WHERE slot=? AND transport_state='sending' AND updated_at<=? RETURNING slot,transport_state").bind(state,now,slot,now),r=>r.slot===slot&&r.transport_state===state);
  },
  async acknowledge(slot,actor,now){
   if(!validSlot(slot)||!actorId(actor)||!integer(now)||slot>now)return false;
   // Human receipt is independent of provider status; no payment or
   // recovery approval. Preserve provider state and never replace an ack.
   return change(db.prepare("UPDATE ky_monitor_runs SET acknowledged_at=?,acknowledged_by=? WHERE slot=? AND acknowledged_at IS NULL AND updated_at<=? AND transport_state IN ('provider_reported_delivered','queued_unverified','delivery_unverified') RETURNING slot,acknowledged_at,acknowledged_by").bind(now,actor,slot,now),r=>r.slot===slot&&r.acknowledged_at===now&&r.acknowledged_by===actor);
  },
  async heartbeat(now,startSlot){
   // Read-only coverage inspection for an independent caller. Check every
   // matured half-hour since the reviewed baseline, not just the newest row.
   // A late/early watchdog record is not evidence of its scheduled execution.
   if(!integer(now)||now<watchGrace||!validSlot(startSlot)||startSlot>now)throw Error('Invalid heartbeat coverage start');
   const latest=now-watchGrace-(now-watchGrace)%halfHour;
   if(latest<startSlot)return {state:'heartbeat_not_due',paymentAllowed:false};
   const expectedCount=(latest-startSlot)/halfHour+1;
   const present=await all(db.prepare("SELECT COUNT(*) AS n FROM ky_monitor_watch WHERE slot>=? AND slot<=? AND checked_at>=slot+? AND checked_at<slot+?").bind(startSlot,latest,watchOpen,watchGrace),1);
   const escalation=await all(db.prepare("SELECT slot FROM ky_monitor_watch WHERE slot>=? AND slot<=? AND state='escalation_required' ORDER BY slot LIMIT 1").bind(startSlot,latest),1);
   const state=present.length===1&&present[0].n===expectedCount&&!escalation.length?'watch_coverage_verified':'escalation_required';
   return {state,paymentAllowed:false};
  },
  async watch(now,startSlot){
   if(!integer(now)||now<3600)throw Error('Invalid clock');
   const slot=slotAt(now),expected=now-slot>=scanGrace?slot:slot-3600;
   if(!validSlot(startSlot)||startSlot>expected)throw Error('Invalid monitoring coverage start');
   // Reject early or late calls without consuming this half-hour's record.
   const within=now%halfHour;
   if(within<watchOpen||within>=watchGrace)return {state:'watch_window_missed',paymentAllowed:false};
   // No scan by 15 minutes after the expected hour, stalled claims, failed
   // delivery, incomplete coverage or unacknowledged alerts stay actionable.
   // A single later clean scan never erases an earlier unresolved exception.
   const present=await all(db.prepare("SELECT COUNT(*) AS n FROM ky_monitor_runs WHERE slot>=? AND slot<=? AND started_at<slot+900").bind(startSlot,expected),1);
   const expectedCount=(expected-startSlot)/3600+1;
   const issue=await all(db.prepare(`SELECT slot FROM ky_monitor_runs WHERE
    (transport_state IN ('claimed','sending') AND updated_at<=?) OR
    (transport_state='delivery_failed') OR
    (scan_state='incomplete' AND transport_state NOT IN ('claimed','sending')) OR
    (transport_state IN ('provider_reported_delivered','queued_unverified','delivery_unverified') AND acknowledged_at IS NULL AND updated_at<=?)
    ORDER BY slot LIMIT 1`).bind(now-600,now-1800),1);
   const state=present.length!==1||present[0].n!==expectedCount||issue.length?'escalation_required':'healthy';
   const watchSlot=now-now%1800;
   // Store exactly one independent observation per half-hour. A duplicate
   // does not replace or downgrade the persisted result.
   const recorded=await change(db.prepare("INSERT INTO ky_monitor_watch(slot,checked_at,state) VALUES(?,?,?) ON CONFLICT(slot) DO NOTHING RETURNING slot,state").bind(watchSlot,now,state),r=>r.slot===watchSlot&&r.state===state);
   return {state:recorded?state:'watch_already_recorded',paymentAllowed:false};
  }
 };
}
