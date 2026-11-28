import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
export async function enqueueJob(scope:{organisationId:string;sellerId:string},key:string,kind:string,payload:unknown){
 const data=JSON.stringify(payload);
 const r=await pool.query(`INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)
 ON CONFLICT(organisation_id,seller_id,operation_key) DO UPDATE SET operation_key=excluded.operation_key
 WHERE provider_jobs.kind=excluded.kind AND provider_jobs.payload=excluded.payload RETURNING id,state`,[scope.organisationId,scope.sellerId,randomUUID(),key,kind,data]);
 if(!r.rowCount)throw new Error('job_idempotency_conflict');return r.rows[0];
}
export async function claimJob(kind:string){
 const lease=randomUUID();
 const r=await pool.query(`WITH candidate AS (SELECT organisation_id,seller_id,id FROM provider_jobs WHERE kind=$2 AND attempts<8 AND ((state='queued' AND available_at<=now()) OR (state='running' AND lease_until<=now())) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE provider_jobs j SET state='running',attempts=j.attempts+1,lease_token=$1,lease_until=now()+interval '5 minutes' FROM candidate c WHERE (j.organisation_id,j.seller_id,j.id)=(c.organisation_id,c.seller_id,c.id) RETURNING j.*`,[lease,kind]);return r.rows[0];
}
export async function finishJob(lease:string,success:boolean,errorCode='operation_failed'){
 const r=await pool.query(`UPDATE provider_jobs SET state=CASE WHEN $2 THEN 'succeeded' WHEN attempts>=8 THEN 'failed' ELSE 'queued' END,available_at=now()+interval '1 minute',lease_until=NULL,lease_token=NULL,last_error=CASE WHEN $2 THEN NULL ELSE $3 END WHERE lease_token=$1 AND state='running' AND lease_until>now()`,[lease,success,errorCode]);return r.rowCount===1;
}
