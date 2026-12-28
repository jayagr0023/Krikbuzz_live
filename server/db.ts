import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {mkdirSync} from 'node:fs';
export type Query=(sql:string,params?:any[])=>Promise<any[]>;
const ddl=`
CREATE TABLE IF NOT EXISTS users(id text PRIMARY KEY,email text UNIQUE NOT NULL,name text NOT NULL,password_hash text NOT NULL,role text NOT NULL CHECK(role IN ('fan','admin')),country_code text);
ALTER TABLE users ADD COLUMN IF NOT EXISTS country_code text;
CREATE TABLE IF NOT EXISTS favorites(user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,team_id text NOT NULL CHECK(team_id ~ '^team-[a-z0-9]+(-[a-z0-9]+)*$'),team_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,team_id));
CREATE INDEX IF NOT EXISTS favorites_team ON favorites(team_id,user_id);
CREATE TABLE IF NOT EXISTS matches(id text PRIMARY KEY,seq integer NOT NULL DEFAULT 0,score jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS balls(match_id text NOT NULL REFERENCES matches(id),seq integer NOT NULL,innings integer NOT NULL,over_no integer NOT NULL,event jsonb NOT NULL,PRIMARY KEY(match_id,seq));
CREATE INDEX IF NOT EXISTS balls_over ON balls(match_id,innings,over_no);
CREATE TABLE IF NOT EXISTS predictions(user_id text REFERENCES users(id),match_id text REFERENCES matches(id),innings integer NOT NULL,over_no integer NOT NULL,bucket text NOT NULL CHECK(bucket IN ('0-5','6-10','11+')),points integer,actual integer,PRIMARY KEY(user_id,match_id,innings,over_no));
CREATE INDEX IF NOT EXISTS pred_over ON predictions(match_id,innings,over_no);
CREATE TABLE IF NOT EXISTS chat(id text PRIMARY KEY,match_id text REFERENCES matches(id),user_id text REFERENCES users(id),text text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS chat_time ON chat(match_id,created_at);
CREATE INDEX IF NOT EXISTS chat_page ON chat(match_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS commentary(match_id text NOT NULL,seq integer NOT NULL,text text NOT NULL,source text NOT NULL,PRIMARY KEY(match_id,seq),FOREIGN KEY(match_id,seq) REFERENCES balls(match_id,seq));
CREATE TABLE IF NOT EXISTS gemini_quota_usage(window_type text NOT NULL CHECK(window_type IN ('minute','day')),window_key text NOT NULL,requests integer NOT NULL CHECK(requests>=0),PRIMARY KEY(window_type,window_key));
CREATE TABLE IF NOT EXISTS gemini_quota_state(id integer PRIMARY KEY CHECK(id=1),retry_until timestamptz NOT NULL);
INSERT INTO gemini_quota_state(id,retry_until) VALUES(1,'epoch') ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS outbox(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,event jsonb NOT NULL,published boolean NOT NULL DEFAULT false);
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS claim_token text;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS claimed_until timestamptz;
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(published,claimed_until,id);
CREATE TABLE IF NOT EXISTS summaries(match_id text NOT NULL,innings integer NOT NULL,highlights jsonb NOT NULL,PRIMARY KEY(match_id,innings));
ALTER TABLE summaries ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'fallback';
CREATE TABLE IF NOT EXISTS push_subscriptions(endpoint text PRIMARY KEY,user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,subscription jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS push_delivery(endpoint text NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,seq integer NOT NULL,PRIMARY KEY(endpoint,seq));
ALTER TABLE push_delivery ADD COLUMN IF NOT EXISTS match_id text NOT NULL DEFAULT 'demo';
ALTER TABLE push_delivery ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'wicket' CHECK(event_type IN ('wicket','result'));
ALTER TABLE push_delivery DROP CONSTRAINT IF EXISTS push_delivery_pkey;
ALTER TABLE push_delivery ADD CONSTRAINT push_delivery_pkey PRIMARY KEY(endpoint,match_id,event_type,seq);
`;
export async function openDb(){
if(process.env.DATABASE_URL){const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:10});const setup=await pool.connect();try{await setup.query("BEGIN");await setup.query("SELECT pg_advisory_xact_lock(812403)");await setup.query(ddl);await setup.query("COMMIT")}catch(e){await setup.query("ROLLBACK");throw e}finally{setup.release()}return {query:async(sql:string,params:any[]=[])=> (await pool.query(sql,params)).rows, tx:async<T>(fn:(q:Query)=>Promise<T>):Promise<T>=>{const c=await pool.connect();try{await c.query('BEGIN');const value=await fn(async(s,p=[])=> (await c.query(s,p)).rows);await c.query('COMMIT');return value}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},close:()=>pool.end()}}
mkdirSync('data',{recursive:true});const dataDir=process.env.PGLITE_PATH||'data/postgres';const db=new PGlite(dataDir);try{await db.exec(ddl)}catch(error){const detail=error instanceof Error?error.message:String(error);throw new Error(`Could not open or initialize embedded PGlite database at "${dataDir}". No automatic reset was performed. Inspect or restore this database, or set PGLITE_PATH to a different directory if a blank local database is acceptable. PGlite error: ${detail}`,{cause:error})}return {query:async(sql:string,params:any[]=[])=> (await db.query(sql,params)).rows as any[],tx:async<T>(fn:(q:Query)=>Promise<T>):Promise<T>=>db.transaction(async t=> fn(async(s,p=[])=> (await t.query(s,p)).rows as any[])),close:()=>db.close()}
}
