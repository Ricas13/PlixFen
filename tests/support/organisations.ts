type Q=(sql:string,args?:unknown[])=>Promise<unknown>;
// Deletes a test's organisations. A running worker records daily usage for every organisation and can do so at any moment, so clearing the usage and
// then deleting the organisation would race with it. Locking the organisation first makes the worker wait (one at a time, so the two cannot deadlock).
// Any other leftover still fails the test.
export async function removeOrganisations(q:Q,ids:string[]){
 for(const id of ids){
  if(!/^[0-9a-f-]{36}$/.test(id))throw Error('not an id');
  await q(`DO $$BEGIN PERFORM 1 FROM organisations WHERE id='${id}' FOR UPDATE;DELETE FROM platform_usage_daily WHERE organisation_id='${id}';DELETE FROM organisations WHERE id='${id}';END$$`);
 }
}
