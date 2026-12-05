// Testa o pedido de localização por link num PostgreSQL isolado (PGlite). Sem acesso à produção.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.profiles (id uuid primary key, name text not null default '');
insert into public.profiles values ('${A}', 'Flávio'), ('${B}', 'Outra pessoa');
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261205000001_pedido_localizacao.sql', import.meta.url), 'utf8'))

let n = 0
const one = async (sql, params) => (await db.query(sql, params)).rows[0]
async function rejects(promise, code) { await assert.rejects(promise, (e) => e.code === code); n++ }
const as = (uid) => db.exec(uid ? `set test.uid = '${uid}'` : 'reset test.uid')
const skipWait = () => db.exec(`update public.location_requests set updated_at = now() - interval '1 minute' where updated_at is not null`)

// Sem login não cria; com login cria (1 a 24 h).
await rejects(db.query(`select public.create_location_request('Tia', 4)`), 'P0001')
await as(A)
await rejects(db.query(`select public.create_location_request('Tia', 25)`), '22023')
const { t } = await one(`select public.create_location_request('  Tia Ana  ', 4) as t`)
assert.match(t, /^[0-9a-f]{64}$/); n++
await as(null)

// Página pública mostra quem pediu, sem posição e sem o apelido privado.
let pub = await one('select * from public.get_location_request($1)', [t])
assert.deepEqual({ ...pub, expires_at: undefined }, { requester_name: 'Flávio', expires_at: undefined, stopped: false, responder_name: null, sharing: false }); n++
assert.equal((await db.query('select * from public.get_location_request($1)', ['x'.repeat(64)])).rows.length, 0); n++

// Link errado ou posição inválida são recusados.
await rejects(db.query(`select public.submit_location_request($1, 'Ana', -22, -49)`, ['x'.repeat(64)]), '28000')
await rejects(db.query(`select public.submit_location_request($1, 'Ana', 95, -49)`, [t]), '22023')

// A pessoa aceita e envia: grava nome, consentimento e posição.
assert.equal((await one(`select public.submit_location_request($1, ' Ana ', -22.1, -49.2, 12) as r`, [t])).r, 'ok'); n++
let row = await one(`select responder_name, lat, lng, accuracy, consented_at is not null as ok from public.location_requests`)
assert.deepEqual(row, { responder_name: 'Ana', lat: -22.1, lng: -49.2, accuracy: 12, ok: true }); n++
assert.equal((await one('select * from public.get_location_request($1)', [t])).sharing, true); n++

// Envio repetido em menos de 5 s é ignorado; depois disso atualiza.
assert.equal((await one(`select public.submit_location_request($1, '', -22.2, -49.2) as r`, [t])).r, 'ignorado'); n++
await skipWait()
assert.equal((await one(`select public.submit_location_request($1, '', -22.2, -49.2) as r`, [t])).r, 'ok'); n++
assert.equal((await one(`select responder_name, lat from public.location_requests`)).lat, -22.2); n++
assert.equal((await one(`select responder_name from public.location_requests`)).responder_name, 'Ana', 'nome vazio não apaga o anterior'); n++

// Só o dono lê (RLS); outra pessoa logada não vê nada.
await db.exec(`grant select, delete on public.location_requests to authenticated; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated`)
await db.exec(`set role authenticated`)
await as(B)
assert.equal((await one('select count(*)::int as c from public.location_requests')).c, 0); n++
await as(A)
assert.equal((await one('select count(*)::int as c from public.location_requests')).c, 1); n++
await rejects(db.query(`update public.location_requests set lat = 0`), '42501')
await db.exec(`reset role`)
await as(null)

// Parar: nenhuma posição nova é aceita.
await db.query('select public.stop_location_request($1)', [t])
await skipWait()
assert.equal((await one(`select public.submit_location_request($1, '', -23, -49) as r`, [t])).r, 'parado'); n++
assert.equal((await one(`select lat from public.location_requests`)).lat, -22.2); n++
pub = await one('select * from public.get_location_request($1)', [t])
assert.equal(pub.stopped, true); assert.equal(pub.sharing, false); n++

// Vencido: some da página pública e não aceita envio.
await db.exec(`update public.location_requests set stopped_at = null, created_at = now() - interval '5 hours', expires_at = now() - interval '1 hour'`)
assert.equal((await db.query('select * from public.get_location_request($1)', [t])).rows.length, 0); n++
await rejects(db.query(`select public.submit_location_request($1, '', -22, -49)`, [t]), '28000')

// Não aceita validade acima de 24 h nem mesmo direto no banco.
await rejects(db.exec(`insert into public.location_requests (id, owner_id, expires_at) values ('${'y'.repeat(64)}', '${A}', now() + interval '25 hours')`), '23514')

console.log(`${n} asserções do pedido de localização passaram em PostgreSQL isolado (PGlite). Sem acesso à produção.`)
await db.close()
