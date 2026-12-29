// Generate an atomic install script for the dedicated, empty Supabase staging database.
// Uses the actual migrator to generate every DDL + ledger statement. No credentials or data copied.
import { migrate, type Db } from '../src/db/client.ts';
const parts: string[] = [];
const db = {
  kind: 'pg',
  admin: { async query(sql: string) {
    if (sql.startsWith('create table if not exists schema_migrations')) parts.push(sql + ';');
    else if (sql !== 'select name from schema_migrations') throw new Error('unexpected migration statement');
    return [];
  }},
  async exec(sql: string) {
    if (!sql.startsWith('begin;\n') || !sql.endsWith('\ncommit;')) throw new Error('unexpected migration transaction');
    parts.push(sql.slice(7,-8));
  },
  async tx() { throw new Error('not a database connection'); },
  async close() {}
} as Db;
await migrate(db);
process.stdout.write(`-- Fido fresh dedicated synthetic Supabase staging target only.
select pg_advisory_xact_lock(7420020);
do $verify_empty$ begin
  if current_database() <> 'postgres' or current_user <> 'postgres' or to_regnamespace('auth') is null
    or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','v','m','S'))
    or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')
  then raise exception 'Fido bootstrap refused: target is not the verified empty Supabase application schema'; end if;
end $verify_empty$;
` + parts.join('\n') + '\n');
