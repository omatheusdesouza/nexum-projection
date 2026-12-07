-- =====================================================================
-- NEXUM PROJECTION — instalação do banco de dados (Supabase)
-- Cole TUDO no "SQL Editor" do Supabase e clique em "Run".
-- Pode rodar de novo para atualizar: não apaga os dados.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- Utilidades ----------
create or replace function nx__now() returns bigint language sql volatile
as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

create or replace function nx__hex(n int) returns text language sql volatile set search_path = public, extensions
as $$ select encode(extensions.gen_random_bytes(n), 'hex') $$;

create or replace function nx__sha(t text) returns text language sql immutable set search_path = public, extensions
as $$ select encode(extensions.digest(coalesce(t, ''), 'sha256'), 'hex') $$;

-- ---------- Tabelas ----------
create table if not exists nx_settings (key text primary key, value text);

create table if not exists nx_panels (
  id bigint generated always as identity primary key,
  name text not null,
  active int not null default 1,
  valid_from bigint,
  valid_until bigint,
  live_slide_id bigint,
  live_mode text not null default 'slide',
  created_at bigint not null default nx__now(),
  duration_min int,
  timer_running int not null default 0,
  timer_elapsed bigint not null default 0,
  timer_started_at bigint,
  video_playing int not null default 0,
  video_position double precision not null default 0,
  video_updated_at bigint not null default 0,
  video_loop int not null default 0,
  break_until bigint,
  qr_url text,
  qr_label text,
  qr_size text,
  qr_links jsonb not null default '[]',
  music_on int not null default 0,
  music_style text not null default 'calma',
  music_volume double precision not null default 0.6,
  moment_id bigint,
  moment_started_at bigint,
  gvideo_id bigint,
  gvideo_playing int not null default 0,
  gvideo_position double precision not null default 0,
  gvideo_updated_at bigint not null default 0,
  gvideo_loop int not null default 0,
  tv_alert_id bigint,
  topic text not null default nx__hex(16)
);

create table if not exists nx_accounts (
  id bigint generated always as identity primary key,
  role text not null check (role in ('gestor', 'painel')),
  username text not null unique,
  pass_hash text not null,
  panel_id bigint references nx_panels(id) on delete cascade,
  created_at bigint not null default nx__now(),
  updated_at bigint not null default nx__now()
);

create table if not exists nx_sessions (
  token_hash text primary key,
  account_id bigint not null references nx_accounts(id) on delete cascade,
  created_at bigint not null,
  expires_at bigint not null
);

create table if not exists nx_screens (
  id bigint generated always as identity primary key,
  panel_id bigint not null references nx_panels(id) on delete cascade,
  name text not null,
  token text not null unique default nx__hex(18),
  aspect text not null default 'auto',
  fit text not null default 'contain',
  sound int not null default 1,
  kind text not null default 'projecao',
  layout text not null default 'split',
  show_notes int not null default 0,
  created_at bigint not null default nx__now()
);

create table if not exists nx_files (
  id bigint generated always as identity primary key,
  panel_id bigint not null references nx_panels(id) on delete cascade,
  original_name text,
  stored_name text not null,
  mime text,
  size bigint,
  kind text,
  created_at bigint not null default nx__now()
);

create table if not exists nx_slides (
  id bigint generated always as identity primary key,
  panel_id bigint not null references nx_panels(id) on delete cascade,
  file_id bigint,
  position double precision not null,
  type text not null,
  page int,
  url text,
  label text,
  notes text not null default '',
  created_at bigint not null default nx__now(),
  deleted_at bigint
);
create index if not exists nx_slides_panel on nx_slides(panel_id, position, id);

create table if not exists nx_library (
  id bigint generated always as identity primary key,
  kind text not null,
  label text not null,
  stored_name text,
  mime text,
  size bigint,
  pages int,
  link_type text,
  url text,
  notes_json jsonb,
  created_at bigint not null default nx__now()
);

create table if not exists nx_moments (
  id bigint generated always as identity primary key,
  panel_id bigint not null references nx_panels(id) on delete cascade,
  position int not null,
  kind text not null,
  title text not null,
  duration_min int not null,
  music int not null default 0
);

create table if not exists nx_messages (
  id bigint generated always as identity primary key,
  panel_id bigint not null references nx_panels(id) on delete cascade,
  text text not null,
  created_at bigint not null,
  read_at bigint
);

create table if not exists nx_logs (
  id bigint generated always as identity primary key,
  panel_id bigint,
  actor text not null,
  action text not null,
  detail text,
  created_at bigint not null
);

create table if not exists nx_login_attempts (key text primary key, fails int not null default 0, until bigint not null default 0);
create table if not exists nx_pair_codes (code_hash text primary key, account_id bigint not null references nx_accounts(id) on delete cascade, expires bigint not null);
create table if not exists nx_upload_tickets (path text primary key, expires bigint not null);
create table if not exists nx_delete_tickets (path text primary key, expires bigint not null);

-- Apresentação da organização (PDF, imagem ou vídeo do repositório na tela). Colunas novas: ok rodar de novo.
alter table nx_panels add column if not exists pres_id bigint;
alter table nx_panels add column if not exists pres_where text not null default 'cover';
alter table nx_panels add column if not exists pres_auto int not null default 1;
alter table nx_panels add column if not exists pres_interval int not null default 10;
alter table nx_panels add column if not exists pres_loop int not null default 1;
alter table nx_panels add column if not exists pres_page int not null default 0;
alter table nx_panels add column if not exists pres_started_at bigint;
alter table nx_panels add column if not exists pres_playing int not null default 1;
alter table nx_panels add column if not exists pres_position double precision not null default 0;
alter table nx_panels add column if not exists pres_updated_at bigint not null default 0;

-- Cursos de vários dias: datas do curso, dia encerrado e horário de cada momento.
alter table nx_panels add column if not exists course_days jsonb not null default '[]';
alter table nx_panels add column if not exists day_closed int;
alter table nx_moments add column if not exists day int not null default 1;
alter table nx_moments add column if not exists start_hm text;

-- Ninguém lê nem grava as tabelas diretamente: tudo passa pelas funções abaixo, que conferem o acesso.
do $$
declare t text;
begin
  foreach t in array array['nx_settings','nx_panels','nx_accounts','nx_sessions','nx_screens','nx_files','nx_slides','nx_library',
    'nx_moments','nx_messages','nx_logs','nx_login_attempts','nx_pair_codes','nx_upload_tickets','nx_delete_tickets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

insert into nx_settings (key, value) values ('gestor_topic', nx__hex(16)) on conflict (key) do nothing;

-- ---------- Arquivos (Supabase Storage) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('nexum', 'nexum', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

create or replace function nx_can_upload(p_name text) returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from nx_upload_tickets where path = p_name and expires > nx__now()) $$;

create or replace function nx_can_delete(p_name text) returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from nx_delete_tickets where path = p_name and expires > nx__now()) $$;

drop policy if exists "nexum le" on storage.objects;
drop policy if exists "nexum envia" on storage.objects;
drop policy if exists "nexum apaga" on storage.objects;
create policy "nexum le" on storage.objects for select to anon, authenticated using (bucket_id = 'nexum');
create policy "nexum envia" on storage.objects for insert to anon, authenticated with check (bucket_id = 'nexum' and public.nx_can_upload(name));
create policy "nexum apaga" on storage.objects for delete to anon, authenticated using (bucket_id = 'nexum' and public.nx_can_delete(name));

-- =====================================================================
-- Funções internas
-- =====================================================================

create or replace function nx__log(p_panel bigint, p_actor text, p_action text, p_detail text default null) returns void
language sql security definer set search_path = public
as $$ insert into nx_logs (panel_id, actor, action, detail, created_at) values (p_panel, p_actor, p_action, p_detail, nx__now()) $$;

-- Aviso em tempo real: as telas recebem só "mudou X" e buscam o estado de novo (com a própria permissão).
create or replace function nx__notify(p_panel bigint, p_kind text) returns void
language plpgsql security definer set search_path = public
as $$
declare t text; g text;
begin
  select topic into t from nx_panels where id = p_panel;
  select value into g from nx_settings where key = 'gestor_topic';
  begin
    if t is not null then perform realtime.send(jsonb_build_object('k', p_kind, 'p', p_panel), 'sync', 'nx-' || t, false); end if;
    if g is not null then perform realtime.send(jsonb_build_object('k', p_kind, 'p', p_panel), 'sync', 'nx-' || g, false); end if;
  exception when others then null; -- se o tempo real falhar, a ação continua valendo
  end;
end $$;

create or replace function nx__block_reason(p nx_panels) returns text
language plpgsql stable
as $$
begin
  if p.id is null then return 'painel-inexistente'; end if;
  if p.active = 0 then return 'painel-desativado'; end if;
  if p.valid_from is not null and nx__now() < p.valid_from then return 'fora-do-periodo'; end if;
  if p.valid_until is not null and nx__now() > p.valid_until then return 'fora-do-periodo'; end if;
  return null;
end $$;

create or replace function nx__auth(p_token text) returns nx_accounts
language plpgsql security definer set search_path = public
as $$
declare s nx_sessions; a nx_accounts; p nx_panels;
begin
  select * into s from nx_sessions where token_hash = nx__sha(p_token);
  if not found or s.expires_at < nx__now() then
    raise exception using errcode = 'NX401', message = 'Sua sessão terminou. Entre novamente.';
  end if;
  select * into a from nx_accounts where id = s.account_id;
  if a.role = 'painel' then
    select * into p from nx_panels where id = a.panel_id;
    if nx__block_reason(p) is not null then
      raise exception using errcode = 'NX401', message = 'Este painel não está liberado agora.';
    end if;
  end if;
  return a;
end $$;

create or replace function nx__gestor(p_token text) returns nx_accounts
language plpgsql security definer set search_path = public
as $$
declare a nx_accounts;
begin
  a := nx__auth(p_token);
  if a.role <> 'gestor' then raise exception using errcode = 'NX403', message = 'Acesso não permitido.'; end if;
  return a;
end $$;

-- Qual painel o pedido mexe: o professor, sempre o dele; o gestor, o painel indicado.
create or replace function nx__ctx(p_token text, p_panel bigint, out panel_id bigint, out actor text, out is_gestor boolean, out account_id bigint)
language plpgsql security definer set search_path = public
as $$
declare a nx_accounts;
begin
  a := nx__auth(p_token);
  account_id := a.id;
  if a.role = 'painel' then
    panel_id := a.panel_id; actor := 'Professor'; is_gestor := false;
  else
    if p_panel is null or not exists (select 1 from nx_panels where id = p_panel) then
      raise exception using errcode = 'NX404', message = 'painel-inexistente';
    end if;
    panel_id := p_panel; actor := 'Gestor'; is_gestor := true;
  end if;
end $$;

create or replace function nx__err(p_msg text, p_code text default 'NX400') returns void
language plpgsql
as $$ begin raise exception using errcode = p_code, message = p_msg; end $$;

create or replace function nx__fmt_dur(p_min int) returns text
language sql immutable
as $$ select case when p_min < 60 then p_min || ' min'
  when p_min % 60 = 0 then (p_min / 60) || 'h'
  else (p_min / 60) || 'h' || lpad((p_min % 60)::text, 2, '0') end $$;

-- ---------- Leitura ----------

create or replace function nx__slide_dto(s nx_slides, p_notes boolean) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', s.id, 'type', s.type, 'fileId', s.file_id,
    'fileKey', (select stored_name from nx_files where id = s.file_id),
    'page', s.page, 'url', s.url, 'label', s.label, 'position', s.position)
    || case when s.deleted_at is not null then '{"deleted": true}'::jsonb else '{}'::jsonb end
    || case when p_notes then jsonb_build_object('notes', s.notes) else '{}'::jsonb end
$$;

create or replace function nx__slides(p_panel bigint, p_notes boolean) returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(nx__slide_dto(s, p_notes) order by s.position, s.id), '[]'::jsonb)
  from nx_slides s where s.panel_id = p_panel and s.deleted_at is null
$$;

create or replace function nx__moment_dto(m nx_moments) returns jsonb
language sql immutable
as $$ select case when m.id is null then null else
  jsonb_build_object('id', m.id, 'kind', m.kind, 'title', m.title, 'durationMin', m.duration_min, 'music', m.music = 1,
    'day', m.day, 'start', m.start_hm) end $$;

create or replace function nx__moments(p_panel bigint) returns jsonb
language sql stable security definer set search_path = public
as $$ select coalesce(jsonb_agg(nx__moment_dto(m) order by m.position, m.id), '[]'::jsonb) from nx_moments m where m.panel_id = p_panel $$;

create or replace function nx__current_moment(p nx_panels) returns nx_moments
language plpgsql stable security definer set search_path = public
as $$
declare m nx_moments;
begin
  if p.moment_id is null then return m; end if;
  select * into m from nx_moments where id = p.moment_id and panel_id = p.id;
  return m;
end $$;

create or replace function nx__palestra_allowed(p nx_panels) returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare m nx_moments;
begin
  if p.moment_id is null then return true; end if;
  m := nx__current_moment(p);
  return m.id is null or m.kind = 'palestra';
end $$;

-- Fim previsto do momento: no dia marcado do curso vale o horário da programação (ex.: coffee até 10:00,
-- mesmo que tenha sido liberado atrasado); fora da data, conta a duração a partir de quando foi liberado.
create or replace function nx__moment_ends(p nx_panels, m nx_moments) returns bigint
language plpgsql stable as $$
declare d text;
begin
  if m.id is null then return null; end if;
  d := p.course_days ->> (m.day - 1);
  if m.start_hm ~ '^\d{2}:\d{2}$' and d ~ '^\d{4}-\d{2}-\d{2}$'
     and d::date = (to_timestamp(nx__now() / 1000.0) at time zone 'America/Sao_Paulo')::date then
    return (extract(epoch from ((d::date + m.start_hm::time) at time zone 'America/Sao_Paulo')) * 1000)::bigint + m.duration_min * 60000;
  end if;
  return coalesce(p.moment_started_at, nx__now()) + m.duration_min * 60000;
end $$;

create or replace function nx__moment_state(p nx_panels) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare m nx_moments; nxt nx_moments; idx int; total int;
begin
  m := nx__current_moment(p);
  if m.id is null then return null; end if;
  select count(*) into total from nx_moments where panel_id = p.id;
  select count(*) into idx from nx_moments where panel_id = p.id and (position, id) < (m.position, m.id);
  -- "A seguir" só olha o mesmo dia: depois do último momento do dia vem o encerramento.
  select * into nxt from nx_moments where panel_id = p.id and day = m.day and (position, id) > (m.position, m.id) order by position, id limit 1;
  return nx__moment_dto(m) || jsonb_build_object('startedAt', p.moment_started_at, 'endsAt', nx__moment_ends(p, m),
    'index', idx, 'total', total, 'next', nx__moment_dto(nxt));
end $$;

create or replace function nx__gvideo_state(p nx_panels) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare it nx_library;
begin
  if p.gvideo_id is null then return null; end if;
  select * into it from nx_library where id = p.gvideo_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'item', jsonb_build_object('id', it.id, 'kind', it.kind,
      'type', case when it.kind = 'link' then it.link_type else 'video' end,
      'url', case when it.kind = 'link' then it.url end,
      'fileKey', it.stored_name, 'label', it.label),
    'playing', p.gvideo_playing = 1, 'position', p.gvideo_position, 'updatedAt', p.gvideo_updated_at, 'loop', p.gvideo_loop = 1);
end $$;

-- Página atual da apresentação (no automático ela anda sozinha com o relógio).
create or replace function nx__pres_page(p nx_panels, p_pages int, p_now bigint) returns int
language plpgsql stable as $$
declare n int; k bigint;
begin
  n := greatest(coalesce(p_pages, 1), 1);
  k := p.pres_page;
  if p.pres_auto = 1 and p.pres_playing = 1 and p.pres_started_at is not null then
    k := k + floor((p_now - p.pres_started_at) / (greatest(p.pres_interval, 2) * 1000.0));
  end if;
  if p.pres_loop = 1 then return (k % n)::int; end if;
  return least(greatest(k, 0), n - 1)::int;
end $$;

create or replace function nx__pres_state(p nx_panels) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare it nx_library; typ text;
begin
  if p.pres_id is null then return null; end if;
  select * into it from nx_library where id = p.pres_id;
  if not found then return null; end if;
  typ := case when it.kind = 'link' then it.link_type else it.kind end;
  return jsonb_build_object(
    'item', jsonb_build_object('id', it.id, 'kind', it.kind, 'type', typ,
      'url', case when it.kind = 'link' then it.url end, 'fileKey', it.stored_name, 'label', it.label,
      'pages', case when it.kind = 'pdf' then greatest(coalesce(it.pages, 1), 1) else 1 end),
    'where', case when p.pres_where = 'standby' then 'standby' else 'cover' end,
    'auto', p.pres_auto = 1, 'interval', greatest(p.pres_interval, 2), 'loop', p.pres_loop = 1,
    'page', p.pres_page, 'startedAt', p.pres_started_at,
    'playing', p.pres_playing = 1, 'position', p.pres_position, 'updatedAt', p.pres_updated_at);
end $$;

create or replace function nx__live(p_panel bigint, p_notes boolean) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare p nx_panels; s nx_slides;
begin
  select * into p from nx_panels where id = p_panel;
  if not found then return jsonb_build_object('slideId', null, 'mode', 'slide', 'slide', null, 'video', null, 'serverNow', nx__now()); end if;
  if p.live_slide_id is not null then select * into s from nx_slides where id = p.live_slide_id and panel_id = p.id; end if;
  return jsonb_build_object(
    'slideId', s.id,
    'mode', p.live_mode,
    'slide', case when s.id is null then null else nx__slide_dto(s, p_notes) end,
    'video', jsonb_build_object('playing', p.video_playing = 1, 'position', p.video_position, 'updatedAt', p.video_updated_at, 'loop', p.video_loop = 1),
    'breakUntil', case when p.live_mode = 'break' then p.break_until end,
    'qr', case when p.qr_url is null then null else jsonb_build_object('url', p.qr_url, 'label', coalesce(p.qr_label, ''),
      'size', case when p.qr_size = 'big' then 'big' else 'normal' end) end,
    'music', jsonb_build_object('on', p.music_on = 1,
      'style', case when p.music_style in ('animada', 'cafe', 'calma') then p.music_style else 'calma' end, 'volume', p.music_volume),
    'moment', nx__moment_state(p),
    'gvideo', nx__gvideo_state(p),
    'pres', nx__pres_state(p),
    'courseDays', p.course_days, 'dayClosed', p.day_closed,
    'palestraAllowed', nx__palestra_allowed(p),
    'serverNow', nx__now());
end $$;

create or replace function nx__timer(p_panel bigint) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare p nx_panels; m nx_moments;
begin
  select * into p from nx_panels where id = p_panel;
  m := nx__current_moment(p);
  return jsonb_build_object(
    'running', p.timer_running = 1, 'elapsed', p.timer_elapsed, 'startedAt', p.timer_started_at,
    'durationMin', case when m.id is not null and m.kind = 'palestra' then m.duration_min else p.duration_min end,
    'started', p.timer_running = 1 or p.timer_elapsed > 0,
    'palestraAllowed', nx__palestra_allowed(p), 'serverNow', nx__now());
end $$;

create or replace function nx__screen_dto(s nx_screens, p_token boolean) returns jsonb
language sql immutable
as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'aspect', s.aspect, 'fit', s.fit,
    'sound', s.kind <> 'retorno' and s.sound <> 0,
    'kind', case when s.kind = 'retorno' then 'retorno' else 'projecao' end,
    'layout', case when s.layout = 'timer' then 'timer' else 'split' end,
    'notes', s.kind = 'retorno' and s.show_notes = 1)
    || case when p_token then jsonb_build_object('token', s.token) else '{}'::jsonb end
$$;

create or replace function nx__tv_alert(p nx_panels) returns jsonb
language sql stable security definer set search_path = public
as $$ select (select jsonb_build_object('id', m.id, 'text', m.text, 'createdAt', m.created_at)
              from nx_messages m where m.id = p.tv_alert_id and m.panel_id = p.id) $$;

create or replace function nx__message_dto(m nx_messages) returns jsonb
language sql immutable
as $$ select case when m.id is null then null else
  jsonb_build_object('id', m.id, 'panelId', m.panel_id, 'text', m.text, 'createdAt', m.created_at, 'readAt', m.read_at) end $$;

create or replace function nx__branding() returns jsonb
language sql stable security definer set search_path = public
as $$ select jsonb_build_object('logo', (select value from nx_settings where key = 'logo')) $$;

create or replace function nx__control_snapshot(p_panel bigint) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare p nx_panels;
begin
  select * into p from nx_panels where id = p_panel;
  return jsonb_build_object(
    'panel', jsonb_build_object('id', p.id, 'name', p.name),
    'screens', (select coalesce(jsonb_agg(nx__screen_dto(s, true) order by s.id), '[]'::jsonb) from nx_screens s where s.panel_id = p.id),
    'slides', nx__slides(p.id, true),
    'live', nx__live(p.id, true),
    'timer', nx__timer(p.id),
    'moments', nx__moments(p.id),
    'qrLinks', p.qr_links,
    'messages', (select coalesce(jsonb_agg(nx__message_dto(m) order by m.created_at), '[]'::jsonb)
                 from nx_messages m where m.panel_id = p.id and m.read_at is null),
    'tvAlert', nx__tv_alert(p),
    'ink', '[]'::jsonb,
    'branding', nx__branding(),
    'topic', 'nx-' || p.topic);
end $$;

create or replace function nx__describe(s nx_slides) returns text
language plpgsql stable security definer set search_path = public
as $$
declare n text;
begin
  select coalesce(original_name, s.label, '') into n from nx_files where id = s.file_id;
  n := coalesce(n, s.label, '');
  if s.type = 'pdf' then return 'Página ' || s.page || case when n <> '' then ' de "' || n || '"' else '' end; end if;
  if s.type = 'image' then return 'Imagem' || case when n <> '' then ' "' || n || '"' else '' end; end if;
  if s.type = 'video' then return 'Vídeo' || case when n <> '' then ' "' || n || '"' else '' end; end if;
  return case s.type when 'youtube' then 'Vídeo do YouTube' when 'vimeo' then 'Vídeo do Vimeo' when 'videourl' then 'Vídeo (link)' else 'Slide' end;
end $$;

-- ---------- Ordem dos slides ----------

create or replace function nx__renumber(p_panel bigint) returns void
language plpgsql security definer set search_path = public
as $$
declare r record; i int := 0;
begin
  for r in select id from nx_slides where panel_id = p_panel order by position, id loop
    i := i + 1;
    update nx_slides set position = i where id = r.id;
  end loop;
end $$;

create or replace function nx__positions_after(p_panel bigint, p_after bigint, p_count int, p_exclude bigint default 0)
returns double precision[]
language plpgsql security definer set search_path = public
as $$
declare a nx_slides; lo double precision; hi double precision; nxt double precision; res double precision[] := '{}'; i int;
begin
  if p_after is not null then
    select * into a from nx_slides where id = p_after;
    lo := a.position;
    select position into nxt from nx_slides
     where panel_id = p_panel and deleted_at is null and id <> coalesce(p_exclude, 0) and id <> a.id
       and (position > a.position or (position = a.position and id > a.id))
     order by position, id limit 1;
    hi := coalesce(nxt, lo + p_count + 1);
  else
    select position into nxt from nx_slides
     where panel_id = p_panel and deleted_at is null and id <> coalesce(p_exclude, 0) order by position, id limit 1;
    hi := coalesce(nxt, p_count + 1);
    lo := hi - p_count - 1;
  end if;
  if hi - lo < 1e-6 * (p_count + 1) then
    perform nx__renumber(p_panel);
    return nx__positions_after(p_panel, p_after, p_count, p_exclude);
  end if;
  for i in 1..p_count loop
    res := res || (lo + (hi - lo) * i / (p_count + 1));
  end loop;
  return res;
end $$;

create or replace function nx__get_slide(p_panel bigint, p_slide bigint, p_allow_deleted boolean) returns nx_slides
language plpgsql security definer set search_path = public
as $$
declare s nx_slides;
begin
  select * into s from nx_slides where id = p_slide and panel_id = p_panel;
  if not found or (s.deleted_at is not null and not p_allow_deleted) then
    raise exception using errcode = 'NX404', message = 'Esse slide não existe mais.';
  end if;
  return s;
end $$;

-- rows: [{ type, fileId, page, url, label, notes }]; mode: end | after | replace
create or replace function nx__insert_slides(p_panel bigint, p_rows jsonb, p_mode text, p_target bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare p nx_panels; target nx_slides; positions double precision[]; start double precision; n int; i int; r jsonb; ids jsonb := '[]'; new_id bigint;
begin
  n := jsonb_array_length(p_rows);
  if n = 0 then return ids; end if;
  select * into p from nx_panels where id = p_panel;
  if p_mode in ('after', 'replace') then
    if p_target is null then perform nx__err('Escolha o slide de referência.'); end if;
    target := nx__get_slide(p_panel, p_target, p.live_slide_id = p_target);
    positions := nx__positions_after(p_panel, target.id, n);
  else
    select coalesce(max(position), 0) + 1 into start from nx_slides where panel_id = p_panel;
    positions := array(select start + g from generate_series(0, n - 1) g);
  end if;
  for i in 0..n - 1 loop
    r := p_rows -> i;
    insert into nx_slides (panel_id, file_id, position, type, page, url, label, notes, created_at)
    values (p_panel, nullif(r ->> 'fileId', '')::bigint, positions[i + 1], r ->> 'type', nullif(r ->> 'page', '')::int,
            r ->> 'url', r ->> 'label', coalesce(r ->> 'notes', ''), nx__now())
    returning id into new_id;
    ids := ids || to_jsonb(new_id);
  end loop;
  if p_mode = 'replace' and target.deleted_at is null then
    update nx_slides set deleted_at = nx__now() where id = target.id;
  end if;
  perform nx__notify(p_panel, 'slides');
  return ids;
end $$;

-- ---------- Slide no ar ----------

create or replace function nx__leave_break(p nx_panels) returns void
language plpgsql security definer set search_path = public
as $$
declare m nx_moments;
begin
  if p.live_mode <> 'break' then return; end if;
  m := nx__current_moment(p);
  update nx_panels set break_until = null, music_on = case when m.id is not null and m.music = 1 then 1 else 0 end where id = p.id;
end $$;

create or replace function nx__set_live(p_panel bigint, p_slide bigint) returns void
language plpgsql security definer set search_path = public
as $$
declare p nx_panels;
begin
  if p_slide is not null then perform nx__get_slide(p_panel, p_slide, false); end if;
  select * into p from nx_panels where id = p_panel;
  perform nx__leave_break(p);
  update nx_panels set live_slide_id = p_slide, live_mode = 'slide', video_playing = 0, video_position = 0, video_updated_at = nx__now()
   where id = p_panel;
  perform nx__notify(p_panel, 'live');
end $$;

create or replace function nx__navigate(p_panel bigint, msg jsonb) returns void
language plpgsql security definer set search_path = public
as $$
declare p nx_panels; live nx_slides; target nx_slides; d text;
begin
  if msg ? 'slideId' and msg ->> 'slideId' is not null then
    perform nx__set_live(p_panel, (msg ->> 'slideId')::bigint);
    return;
  end if;
  if not exists (select 1 from nx_slides where panel_id = p_panel and deleted_at is null) then return; end if;
  select * into p from nx_panels where id = p_panel;
  if p.live_slide_id is not null then select * into live from nx_slides where id = p.live_slide_id; end if;
  d := coalesce(msg ->> 'dir', '1');
  if d = 'first' or (live.id is null and d not in ('last')) then
    select * into target from nx_slides where panel_id = p_panel and deleted_at is null order by position, id limit 1;
  elsif d = 'last' then
    select * into target from nx_slides where panel_id = p_panel and deleted_at is null order by position desc, id desc limit 1;
  elsif d::numeric > 0 then
    select * into target from nx_slides where panel_id = p_panel and deleted_at is null and id <> live.id
       and (position > live.position or (position = live.position and id > live.id)) order by position, id limit 1;
  else
    select * into target from nx_slides where panel_id = p_panel and deleted_at is null and id <> live.id
       and (position < live.position or (position = live.position and id < live.id)) order by position desc, id desc limit 1;
  end if;
  if target.id is null or target.id = live.id then return; end if;
  perform nx__set_live(p_panel, target.id);
end $$;

-- ---------- Comandos (professor e gestor) ----------

create or replace function nx__cmd(p_panel bigint, p_gestor boolean, p_actor text, ev text, msg jsonb) returns void
language plpgsql security definer set search_path = public
as $$
declare
  p nx_panels; s nx_slides; m nx_moments; it nx_library; target nx_moments;
  t bigint := nx__now(); cur double precision; playing boolean; pos double precision; tm double precision;
  n numeric; v text; url text; dir int; idx int; pages int;
begin
  select * into p from nx_panels where id = p_panel;

  if ev in ('timer', 'break', 'qr', 'music', 'moment', 'gvideo', 'pres', 'tvalert:clear') and not p_gestor then
    perform nx__err('Esta opção é controlada pela organização (gestor).', 'NX403');
  end if;

  if ev = 'nav' then
    perform nx__navigate(p_panel, msg);

  elsif ev = 'mode' then
    v := msg ->> 'mode';
    if v not in ('slide', 'black', 'logo') then perform nx__err('Modo de tela desconhecido.'); end if;
    if p.live_mode = v then return; end if;
    perform nx__leave_break(p);
    update nx_panels set live_mode = v where id = p_panel;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'share:start' then
    perform nx__leave_break(p);
    update nx_panels set live_mode = 'share' where id = p_panel;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'share:stop' then
    if p.live_mode = 'share' then
      update nx_panels set live_mode = 'slide' where id = p_panel;
      perform nx__notify(p_panel, 'live');
    end if;

  elsif ev = 'video' then
    if p.live_slide_id is not null then select * into s from nx_slides where id = p.live_slide_id; end if;
    if s.id is null or s.type not in ('video', 'youtube', 'vimeo', 'videourl') then perform nx__err('O slide no ar não é um vídeo.'); end if;
    playing := p.video_playing = 1;
    pos := p.video_position;
    cur := case when playing then pos + (t - coalesce(p.video_updated_at, t)) / 1000.0 else pos end;
    tm := case when msg ? 'time' and jsonb_typeof(msg -> 'time') = 'number' then greatest(0, (msg ->> 'time')::double precision) end;
    v := msg ->> 'action';
    if v = 'play' then playing := true; pos := coalesce(tm, cur);
    elsif v = 'pause' or v = 'ended' then playing := false; pos := coalesce(tm, cur);
    elsif v = 'seek' then pos := coalesce(tm, 0);
    elsif v = 'loop' then
      update nx_panels set video_loop = case when coalesce((msg ->> 'loop')::boolean, false) then 1 else 0 end where id = p_panel;
      pos := cur;
    else perform nx__err('Comando de vídeo desconhecido.'); end if;
    update nx_panels set video_playing = case when playing then 1 else 0 end, video_position = pos, video_updated_at = t where id = p_panel;
    perform nx__notify(p_panel, 'video');

  elsif ev = 'timer' then
    v := msg ->> 'action';
    if v = 'start' and p.timer_running = 0 then
      update nx_panels set timer_running = 1, timer_started_at = t where id = p_panel;
      perform nx__log(p_panel, 'Gestor', case when p.timer_elapsed > 0 then 'Cronômetro retomado' else 'Cronômetro da palestra iniciado' end);
    elsif v = 'pause' and p.timer_running = 1 then
      update nx_panels set timer_running = 0, timer_elapsed = p.timer_elapsed + (t - coalesce(p.timer_started_at, t)), timer_started_at = null where id = p_panel;
      perform nx__log(p_panel, 'Gestor', 'Cronômetro pausado');
    elsif v = 'reset' then
      update nx_panels set timer_running = 0, timer_elapsed = 0, timer_started_at = null where id = p_panel;
      perform nx__log(p_panel, 'Gestor', 'Cronômetro zerado');
    elsif v not in ('start', 'pause') or v is null then
      perform nx__err('Comando de cronômetro desconhecido.');
    end if;
    perform nx__notify(p_panel, 'timer');

  elsif ev = 'break' then
    if coalesce((msg ->> 'end')::boolean, false) then
      if p.live_mode <> 'break' then return; end if;
      perform nx__leave_break(p);
      update nx_panels set live_mode = 'slide' where id = p_panel;
    elsif msg ? 'add' and msg ->> 'add' is not null then
      n := (msg ->> 'add')::numeric;
      if p.live_mode <> 'break' or n < 1 or n > 120 then perform nx__err('Não há intervalo em andamento.'); end if;
      update nx_panels set break_until = greatest(coalesce(p.break_until, t), t) + (n * 60000)::bigint where id = p_panel;
    else
      n := nullif(msg ->> 'minutes', '')::numeric;
      if n is null or n < 1 or n > 240 then perform nx__err('Informe a duração do intervalo em minutos.'); end if;
      update nx_panels set live_mode = 'break', break_until = t + (n * 60000)::bigint,
        music_on = case when msg ->> 'music' = 'false' then 0 else 1 end where id = p_panel;
    end if;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'qr' then
    if coalesce((msg ->> 'clear')::boolean, false) then
      update nx_panels set qr_url = null, qr_label = null, qr_size = null where id = p_panel;
    elsif not (msg ? 'url') then
      update nx_panels set qr_size = case when msg ->> 'size' = 'big' then 'big' else 'normal' end where id = p_panel;
    else
      url := btrim(coalesce(msg ->> 'url', ''));
      if url !~* '^https?://\S+$' or length(url) > 500 then perform nx__err('Informe um link completo, começando com http:// ou https://.'); end if;
      update nx_panels set qr_url = url, qr_label = left(btrim(coalesce(msg ->> 'label', '')), 60),
        qr_size = case when msg ->> 'size' = 'big' then 'big' else 'normal' end where id = p_panel;
    end if;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'music' then
    v := coalesce(msg ->> 'style', p.music_style);
    if v not in ('animada', 'cafe', 'calma') then perform nx__err('Estilo de música desconhecido.'); end if;
    update nx_panels set
      music_on = case when msg ? 'on' then case when (msg ->> 'on')::boolean then 1 else 0 end else p.music_on end,
      music_style = v,
      music_volume = case when msg ? 'volume' then least(1, greatest(0.05, coalesce((msg ->> 'volume')::double precision, 0))) else p.music_volume end
     where id = p_panel;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'moment' and coalesce((msg ->> 'endDay')::boolean, false) then
    -- Encerra o dia: a sala para, o slide do professor fica guardado e a plateia vê a tela de espera.
    m := nx__current_moment(p);
    if m.id is null then perform nx__err('Nenhum dia da programação está em andamento.'); end if;
    update nx_panels set moment_id = null, moment_started_at = null, music_on = 0, day_closed = m.day,
      live_mode = case when live_mode in ('slide', 'break') then 'logo' else live_mode end, break_until = null,
      gvideo_id = null, gvideo_playing = 0
    where id = p_panel;
    if p.timer_running = 1 then
      update nx_panels set timer_running = 0, timer_elapsed = p.timer_elapsed + (t - coalesce(p.timer_started_at, t)), timer_started_at = null where id = p_panel;
    end if;
    perform nx__log(p_panel, 'Gestor', 'Dia ' || m.day || ' encerrado', 'O slide do professor fica guardado para continuar no dia seguinte.');
    perform nx__notify(p_panel, 'live');
    perform nx__notify(p_panel, 'timer');

  elsif ev = 'moment' then
    if coalesce((msg ->> 'end')::boolean, false) then
      null; -- sem momento: encerra a programação
    elsif msg ? 'day' and msg ->> 'day' is not null then
      select * into target from nx_moments where panel_id = p_panel and day = (msg ->> 'day')::int order by position, id limit 1;
      if target.id is null then perform nx__err('Esse dia não tem programação.'); end if;
    elsif msg ? 'id' and msg ->> 'id' is not null then
      select * into target from nx_moments where id = (msg ->> 'id')::bigint and panel_id = p_panel;
      if target.id is null then perform nx__err('Momento não encontrado.'); end if;
    else
      dir := case when coalesce((msg ->> 'dir')::numeric, 1) < 0 then -1 else 1 end;
      m := nx__current_moment(p);
      if dir > 0 then
        if m.id is null then
          -- Começar: o primeiro momento do dia seguinte ao último encerrado (ou do 1º dia).
          select * into target from nx_moments where panel_id = p_panel and day > coalesce(p.day_closed, 0) order by position, id limit 1;
          if target.id is null then select * into target from nx_moments where panel_id = p_panel order by position, id limit 1; end if;
          if target.id is null then perform nx__err('A programação está vazia.'); end if;
        else
          select * into target from nx_moments where panel_id = p_panel and day = m.day
            and (position, id) > (m.position, m.id) order by position, id limit 1;
          if target.id is null then
            if exists (select 1 from nx_moments where panel_id = p_panel and day > m.day) then
              perform nx__err('Este é o último momento do dia ' || m.day || '. Use "Encerrar o dia" e, no dia seguinte, "Começar".');
            end if;
            perform nx__err('Este já é o último momento da programação.');
          end if;
        end if;
      else
        if m.id is null then perform nx__err('Este já é o primeiro momento.'); end if;
        select * into target from nx_moments where panel_id = p_panel and day = m.day and (position, id) < (m.position, m.id) order by position desc, id desc limit 1;
        if target.id is null then perform nx__err('Este já é o primeiro momento.'); end if;
      end if;
    end if;
    if p.live_mode = 'break' then update nx_panels set live_mode = 'slide', break_until = null where id = p_panel; end if;
    update nx_panels set moment_id = target.id, moment_started_at = case when target.id is null then null else t end,
      music_on = case when target.id is not null and target.music = 1 then 1 else 0 end where id = p_panel;
    -- Dia seguinte: quando o curso volta, a projeção sai da tela de espera e mostra o slide onde parou.
    if target.id is null or target.kind = 'palestra' then
      update nx_panels set day_closed = null,
        live_mode = case when p.day_closed is not null and live_mode = 'logo' and target.id is not null then 'slide' else live_mode end
      where id = p_panel;
    end if;
    if target.id is not null and (target.kind = 'palestra' or p.moment_id is null) then
      update nx_panels set timer_running = 0, timer_elapsed = 0, timer_started_at = null where id = p_panel;
    elsif p.timer_running = 1 then
      update nx_panels set timer_running = 0, timer_elapsed = p.timer_elapsed + (t - coalesce(p.timer_started_at, t)), timer_started_at = null where id = p_panel;
    end if;
    perform nx__log(p_panel, 'Gestor', case when target.id is null then 'Programação encerrada' else 'Momento liberado' end, target.title);
    perform nx__notify(p_panel, 'live');
    perform nx__notify(p_panel, 'timer');

  elsif ev = 'gvideo' then
    v := msg ->> 'action';
    if v = 'play' then
      select * into it from nx_library where id = (msg ->> 'itemId')::bigint;
      if it.id is null or it.kind not in ('video', 'link') then perform nx__err('Escolha um vídeo do repositório.'); end if;
      update nx_panels set gvideo_id = it.id, gvideo_playing = 1, gvideo_position = 0, gvideo_updated_at = t,
        gvideo_loop = case when coalesce((msg ->> 'loop')::boolean, false) then 1 else 0 end where id = p_panel;
      perform nx__log(p_panel, 'Gestor', 'Vídeo do repositório exibido', it.label);
    else
      if p.gvideo_id is null then perform nx__err('Nenhum vídeo da organização está na tela.'); end if;
      cur := case when p.gvideo_playing = 1 then p.gvideo_position + (t - coalesce(p.gvideo_updated_at, t)) / 1000.0 else p.gvideo_position end;
      if v = 'stop' then update nx_panels set gvideo_id = null, gvideo_playing = 0, gvideo_position = 0 where id = p_panel;
      elsif v = 'pause' then update nx_panels set gvideo_playing = 0, gvideo_position = cur, gvideo_updated_at = t where id = p_panel;
      elsif v = 'resume' then update nx_panels set gvideo_playing = 1, gvideo_position = cur, gvideo_updated_at = t where id = p_panel;
      elsif v = 'seek' then update nx_panels set gvideo_position = greatest(0, coalesce((msg ->> 'time')::double precision, 0)), gvideo_updated_at = t where id = p_panel;
      elsif v = 'loop' then update nx_panels set gvideo_loop = case when coalesce((msg ->> 'loop')::boolean, false) then 1 else 0 end,
        gvideo_position = cur, gvideo_updated_at = t where id = p_panel;
      else perform nx__err('Comando de vídeo desconhecido.'); end if;
    end if;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'pres' then
    v := msg ->> 'action';
    if v = 'show' then
      select * into it from nx_library where id = (msg ->> 'itemId')::bigint;
      if it.id is null then perform nx__err('Escolha um conteúdo do repositório.'); end if;
      update nx_panels set pres_id = it.id, pres_page = 0, pres_started_at = t, pres_playing = 1, pres_position = 0, pres_updated_at = t,
        pres_where = case when msg ->> 'where' = 'standby' then 'standby' else 'cover' end,
        pres_auto = case when coalesce((msg ->> 'auto')::boolean, true) then 1 else 0 end,
        pres_interval = least(greatest(coalesce((msg ->> 'interval')::int, 10), 2), 3600),
        pres_loop = case when coalesce((msg ->> 'loop')::boolean, true) then 1 else 0 end
      where id = p_panel;
      perform nx__log(p_panel, 'Gestor', 'Apresentação colocada na tela', it.label);
    else
      if p.pres_id is null then perform nx__err('Nenhuma apresentação está na tela.'); end if;
      select * into it from nx_library where id = p.pres_id;
      pages := case when it.kind = 'pdf' then greatest(coalesce(it.pages, 1), 1) else 1 end;
      idx := nx__pres_page(p, pages, t);
      cur := case when p.pres_playing = 1 then p.pres_position + (t - coalesce(p.pres_updated_at, t)) / 1000.0 else p.pres_position end;
      if v = 'stop' then
        update nx_panels set pres_id = null, pres_playing = 0, pres_position = 0 where id = p_panel;
        perform nx__log(p_panel, 'Gestor', 'Apresentação tirada da tela', it.label);
      elsif v = 'page' then
        if msg ? 'page' then idx := (msg ->> 'page')::int; else idx := idx + coalesce((msg ->> 'dir')::int, 1); end if;
        if p.pres_loop = 1 then idx := ((idx % pages) + pages) % pages; else idx := least(greatest(idx, 0), pages - 1); end if;
        update nx_panels set pres_page = idx, pres_started_at = t where id = p_panel;
      elsif v = 'settings' then
        update nx_panels set pres_page = idx, pres_started_at = t, pres_playing = case when it.kind in ('pdf', 'image') then 1 else pres_playing end,
          pres_position = cur, pres_updated_at = t,
          pres_where = case when msg ? 'where' then case when msg ->> 'where' = 'standby' then 'standby' else 'cover' end else pres_where end,
          pres_auto = case when msg ? 'auto' then case when (msg ->> 'auto')::boolean then 1 else 0 end else pres_auto end,
          pres_interval = case when msg ? 'interval' then least(greatest((msg ->> 'interval')::int, 2), 3600) else pres_interval end,
          pres_loop = case when msg ? 'loop' then case when (msg ->> 'loop')::boolean then 1 else 0 end else pres_loop end
        where id = p_panel;
      elsif v = 'pause' then update nx_panels set pres_page = idx, pres_started_at = t, pres_playing = 0, pres_position = cur, pres_updated_at = t where id = p_panel;
      elsif v = 'resume' then update nx_panels set pres_page = idx, pres_started_at = t, pres_playing = 1, pres_position = cur, pres_updated_at = t where id = p_panel;
      elsif v = 'restart' then update nx_panels set pres_page = 0, pres_started_at = t, pres_playing = 1, pres_position = 0, pres_updated_at = t where id = p_panel;
      else perform nx__err('Comando de apresentação desconhecido.'); end if;
    end if;
    perform nx__notify(p_panel, 'live');

  elsif ev = 'tvalert:clear' then
    if p.tv_alert_id is not null then
      update nx_panels set tv_alert_id = null where id = p_panel;
      perform nx__log(p_panel, 'Gestor', 'Alerta tirado da TV de retorno');
      perform nx__notify(p_panel, 'tvalert');
    end if;

  elsif ev = 'message:read' then
    if p_gestor then return; end if; -- o gestor olhando o painel não "lê" no lugar do professor
    update nx_messages set read_at = nx__now() where id = (msg ->> 'id')::bigint and panel_id = p_panel and read_at is null
      returning text into v;
    if v is not null then perform nx__log(p_panel, 'Professor', 'Mensagem lida', v); end if;
    perform nx__notify(p_panel, 'message');

  else
    perform nx__err('Comando desconhecido.');
  end if;
end $$;

-- ---------- Arquivos ----------

create or replace function nx__file_in_use(p_path text) returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from nx_files where stored_name = p_path)
           or exists (select 1 from nx_library where stored_name = p_path)
           or exists (select 1 from nx_settings where key = 'logo' and value = p_path) $$;

-- Marca um arquivo para ser apagado do Storage (o navegador apaga em seguida).
create or replace function nx__release(p_path text) returns text
language plpgsql security definer set search_path = public
as $$
begin
  if p_path is null or nx__file_in_use(p_path) then return null; end if;
  insert into nx_delete_tickets (path, expires) values (p_path, nx__now() + 3600000)
  on conflict (path) do update set expires = excluded.expires;
  return p_path;
end $$;

create or replace function nx__purge_slide(p_slide bigint) returns text
language plpgsql security definer set search_path = public
as $$
declare s nx_slides; f nx_files; path text;
begin
  select * into s from nx_slides where id = p_slide;
  if s.id is null or s.deleted_at is null then perform nx__err('Esse slide não está na lixeira.', 'NX404'); end if;
  if exists (select 1 from nx_panels where id = s.panel_id and live_slide_id = s.id) then
    perform nx__err('Esse slide ainda está no projetor. Peça ao professor para trocar de slide antes de excluir de vez.', 'NX409');
  end if;
  delete from nx_slides where id = s.id;
  if s.file_id is not null and not exists (select 1 from nx_slides where file_id = s.file_id) then
    select * into f from nx_files where id = s.file_id;
    delete from nx_files where id = s.file_id;
    path := nx__release(f.stored_name);
  end if;
  return path;
end $$;

create or replace function nx__delete_all(p_panel bigint, p_purge boolean) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare removed int; purged int := 0; r record; paths jsonb := '[]'; path text;
begin
  update nx_slides set deleted_at = nx__now() where panel_id = p_panel and deleted_at is null;
  get diagnostics removed = row_count;
  perform nx__set_live(p_panel, null);
  perform nx__notify(p_panel, 'slides');
  if p_purge then
    for r in select id from nx_slides where panel_id = p_panel and deleted_at is not null loop
      path := nx__purge_slide(r.id);
      if path is not null then paths := paths || to_jsonb(path); end if;
      purged := purged + 1;
    end loop;
  end if;
  return jsonb_build_object('removed', removed, 'purged', purged, 'paths', paths);
end $$;

-- =====================================================================
-- Funções chamadas pelo site
-- =====================================================================

-- ---------- Acesso ----------

create or replace function nx_setup_status() returns jsonb
language sql stable security definer set search_path = public
as $$ select jsonb_build_object('needsSetup', not exists (select 1 from nx_accounts where role = 'gestor'), 'canSetupHere', false) $$;

create or replace function nx_login(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare a nx_accounts; p nx_panels; ip text; k1 text; k2 text; w bigint; t bigint := nx__now(); tok text; reason text;
begin
  ip := coalesce(split_part(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ',', 1), '?');
  k1 := 'u:' || ip || '|' || lower(coalesce(p_username, ''));
  k2 := 'ip:' || ip;
  select max(until) into w from nx_login_attempts where key in (k1, k2) and until > t;
  if w is not null then
    perform nx__err('Muitas tentativas erradas. Aguarde ' || ceil((w - t) / 60000.0) || ' minuto(s) e tente de novo.', 'NX429');
  end if;
  select * into a from nx_accounts where username = btrim(coalesce(p_username, ''));
  if a.id is null or a.pass_hash <> extensions.crypt(coalesce(p_password, ''), a.pass_hash) then
    insert into nx_login_attempts (key, fails, until) values (k1, 1, 0), (k2, 1, 0)
    on conflict (key) do update set
      fails = case when nx_login_attempts.until > 0 and nx_login_attempts.until <= t then 1 else nx_login_attempts.fails + 1 end,
      until = case
        when (case when nx_login_attempts.until > 0 and nx_login_attempts.until <= t then 1 else nx_login_attempts.fails + 1 end)
             >= case when nx_login_attempts.key like 'u:%' then 5 else 25 end
        then t + case when nx_login_attempts.key like 'u:%' then 300000 else 900000 end
        else 0 end;
    -- Devolve o erro (em vez de lançar) para a tentativa errada ficar registrada.
    return jsonb_build_object('error', 'Login ou senha incorretos.', 'code', 'NX401');
  end if;
  if a.role = 'painel' then
    select * into p from nx_panels where id = a.panel_id;
    reason := nx__block_reason(p);
    if reason = 'painel-desativado' then perform nx__err('Este painel está desativado. Fale com o gestor.', 'NX403'); end if;
    if reason is not null then perform nx__err('Este painel não está liberado neste horário. Fale com o gestor.', 'NX403'); end if;
    perform nx__log(p.id, 'Professor', 'Entrou no painel');
  end if;
  delete from nx_login_attempts where key = k1;
  delete from nx_sessions where expires_at < t;
  tok := nx__hex(32);
  insert into nx_sessions (token_hash, account_id, created_at, expires_at) values (nx__sha(tok), a.id, t, t + 7 * 86400000);
  return jsonb_build_object('token', tok, 'role', a.role, 'redirect', case when a.role = 'gestor' then 'gestor.html' else 'painel.html' end);
end $$;

create or replace function nx_logout(p_token text) returns jsonb
language sql security definer set search_path = public
as $$ delete from nx_sessions where token_hash = nx__sha(p_token); select '{"ok": true}'::jsonb $$;

create or replace function nx_me(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare a nx_accounts;
begin
  begin
    a := nx__auth(p_token);
  exception when others then
    return jsonb_build_object('account', null);
  end;
  return jsonb_build_object('account', jsonb_build_object('role', a.role, 'username', a.username, 'panelId', a.panel_id),
    'redirect', case when a.role = 'gestor' then 'gestor.html' else 'painel.html' end);
end $$;

create or replace function nx_pair_create(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare a nx_accounts; code text;
begin
  a := nx__auth(p_token);
  if a.role <> 'painel' then
    perform nx__err('O controle pelo celular é do professor. Entre no celular com o login do painel.', 'NX403');
  end if;
  delete from nx_pair_codes where expires < nx__now();
  code := nx__hex(18);
  insert into nx_pair_codes (code_hash, account_id, expires) values (nx__sha(code), a.id, nx__now() + 180000);
  return jsonb_build_object('code', code, 'expiresInSec', 180);
end $$;

create or replace function nx_pair_consume(p_code text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare pc nx_pair_codes; a nx_accounts; p nx_panels; tok text; t bigint := nx__now();
begin
  delete from nx_pair_codes where code_hash = nx__sha(p_code) returning * into pc;
  if pc.account_id is null or pc.expires < t then perform nx__err('Este código expirou. Gere um novo QR code no painel do professor.', 'NX401'); end if;
  select * into a from nx_accounts where id = pc.account_id;
  select * into p from nx_panels where id = a.panel_id;
  if nx__block_reason(p) is not null then perform nx__err('Este painel não está liberado agora.', 'NX401'); end if;
  tok := nx__hex(32);
  insert into nx_sessions (token_hash, account_id, created_at, expires_at) values (nx__sha(tok), a.id, t, t + 7 * 86400000);
  perform nx__log(p.id, 'Professor', 'Celular conectado como controle remoto');
  return jsonb_build_object('token', tok);
end $$;

-- ---------- Tempo real e telas ----------

-- Painel do professor (ou gestor preparando/controlando a sala).
create or replace function nx_panel_snapshot(p_token text, p_panel bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record;
begin
  select * into c from nx__ctx(p_token, p_panel);
  return nx__control_snapshot(c.panel_id) || jsonb_build_object('isGestor', c.is_gestor);
end $$;

create or replace function nx_panel_cmd(p_token text, p_panel bigint, p_event text, p_msg jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record;
begin
  select * into c from nx__ctx(p_token, p_panel);
  perform nx__cmd(c.panel_id, c.is_gestor, c.actor, p_event, coalesce(p_msg, '{}'::jsonb));
  return '{"ok": true}'::jsonb;
end $$;

-- Tela de projeção / TV de retorno (link sem senha). Espelho do gestor funciona fora do horário.
create or replace function nx_screen_snapshot(p_screen_token text, p_session text default null, p_mirror boolean default false) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens; p nx_panels; reason text; is_g boolean := false; dto jsonb; res jsonb;
begin
  select * into s from nx_screens where token = p_screen_token;
  if s.id is null then perform nx__err('link-invalido', 'NX404'); end if;
  select * into p from nx_panels where id = s.panel_id;
  reason := nx__block_reason(p);
  if p_mirror and p_session is not null then
    begin
      is_g := (nx__auth(p_session)).role = 'gestor';
    exception when others then is_g := false;
    end;
  end if;
  if reason is not null and not is_g then perform nx__err(reason, 'NX403'); end if;
  dto := nx__screen_dto(s, false);
  res := jsonb_build_object('panel', jsonb_build_object('id', p.id, 'name', p.name), 'screen', dto,
    'slides', nx__slides(p.id, s.kind = 'retorno' and s.show_notes = 1), 'live', nx__live(p.id, false),
    'ink', '[]'::jsonb, 'branding', nx__branding(), 'topic', 'nx-' || p.topic);
  if s.kind = 'retorno' then
    res := res || jsonb_build_object('timer', nx__timer(p.id), 'alert', nx__tv_alert(p));
  end if;
  return res;
end $$;

create or replace function nx_screen_gvideo_ended(p_screen_token text, p_item bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens; p nx_panels;
begin
  select * into s from nx_screens where token = p_screen_token;
  if s.id is null or s.kind = 'retorno' or s.sound = 0 then return '{"ok": false}'::jsonb; end if;
  select * into p from nx_panels where id = s.panel_id;
  if p.gvideo_id is null or p.gvideo_id <> p_item or p.gvideo_loop = 1 or p.gvideo_playing = 0 then return '{"ok": false}'::jsonb; end if;
  update nx_panels set gvideo_id = null, gvideo_playing = 0, gvideo_position = 0 where id = p.id;
  perform nx__notify(p.id, 'live');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_screen_pres_ended(p_screen_token text, p_item bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens; p nx_panels;
begin
  select * into s from nx_screens where token = p_screen_token;
  if s.id is null or s.kind = 'retorno' or s.sound = 0 then return '{"ok": false}'::jsonb; end if;
  select * into p from nx_panels where id = s.panel_id;
  if p.pres_id is null or p.pres_id <> p_item or p.pres_loop = 1 or p.pres_playing = 0 then return '{"ok": false}'::jsonb; end if;
  update nx_panels set pres_id = null, pres_playing = 0, pres_position = 0 where id = p.id;
  perform nx__notify(p.id, 'live');
  return '{"ok": true}'::jsonb;
end $$;

-- ---------- Slides (painel) ----------

-- Pede autorização para enviar arquivos ao Storage. p_panel nulo = repositório (só gestor). p_logo = logo.
create or replace function nx_upload_tickets(p_token text, p_panel bigint, p_files jsonb, p_logo boolean default false) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; a nx_accounts; f jsonb; ext text; prefix text; path text; res jsonb := '[]'; size bigint;
begin
  if p_logo or p_panel is null then
    a := nx__gestor(p_token);
    prefix := case when p_logo then 'geral/logo-' else 'biblioteca/' end;
  else
    select * into c from nx__ctx(p_token, p_panel);
    prefix := 'painel-' || c.panel_id || '/';
  end if;
  if jsonb_array_length(p_files) > 30 then perform nx__err('Envie no máximo 30 arquivos por vez.'); end if;
  for f in select * from jsonb_array_elements(p_files) loop
    ext := lower(substring(f ->> 'name' from '\.([A-Za-z0-9]{2,5})$'));
    size := coalesce((f ->> 'size')::bigint, 0);
    if ext is null or ext not in ('pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'm4v') then
      perform nx__err('O arquivo "' || (f ->> 'name') || '" não está num formato aceito.');
    end if;
    if size > 52428800 then
      perform nx__err('"' || (f ->> 'name') || '" passa do limite de 50 MB. Para vídeos maiores, use um link do YouTube ou do Vimeo.');
    end if;
    path := prefix || nx__hex(12) || '.' || ext;
    insert into nx_upload_tickets (path, expires) values (path, nx__now() + 3600000);
    res := res || jsonb_build_object('path', path);
  end loop;
  delete from nx_upload_tickets where expires < nx__now();
  return res;
end $$;

create or replace function nx__check_uploaded(p_path text) returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'nexum' and name = p_path) then
    perform nx__err('Um dos arquivos não chegou ao armazenamento. Tente enviar de novo.');
  end if;
  delete from nx_upload_tickets where path = p_path;
end $$;

-- items: [{ name, path, mime, size, kind ('pdf'|'image'|'video'), pages }]
create or replace function nx_panel_add_files(p_token text, p_panel bigint, p_items jsonb, p_mode text, p_target bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; it jsonb; fid bigint; rows jsonb := '[]'; pages int; i int; ids jsonb; names text := ''; verb text;
begin
  select * into c from nx__ctx(p_token, p_panel);
  if p_mode not in ('end', 'after', 'replace') then p_mode := 'end'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if it ->> 'kind' not in ('pdf', 'image', 'video') then perform nx__err('Formato de arquivo inválido.'); end if;
    if (it ->> 'path') not like 'painel-' || c.panel_id || '/%' then perform nx__err('Arquivo inválido.'); end if;
    perform nx__check_uploaded(it ->> 'path');
    insert into nx_files (panel_id, original_name, stored_name, mime, size, kind, created_at)
    values (c.panel_id, left(it ->> 'name', 200), it ->> 'path', it ->> 'mime', (it ->> 'size')::bigint, it ->> 'kind', nx__now())
    returning id into fid;
    if it ->> 'kind' = 'pdf' then
      pages := least(greatest(coalesce((it ->> 'pages')::int, 1), 1), 2000);
      for i in 1..pages loop
        rows := rows || jsonb_build_object('type', 'pdf', 'fileId', fid, 'page', i, 'notes', coalesce(it -> 'notes' ->> (i - 1), ''));
      end loop;
    elsif it ->> 'kind' = 'image' then
      rows := rows || jsonb_build_object('type', 'image', 'fileId', fid);
    else
      rows := rows || jsonb_build_object('type', 'video', 'fileId', fid, 'label', left(it ->> 'name', 120));
    end if;
    names := names || case when names = '' then '' else ', ' end || (it ->> 'name');
  end loop;
  ids := nx__insert_slides(c.panel_id, rows, p_mode, p_target);
  verb := case p_mode when 'replace' then 'Slide substituído por' when 'after' then 'Inserido depois do slide atual' else 'Arquivo enviado' end;
  perform nx__log(c.panel_id, c.actor, verb, names || ' (' || jsonb_array_length(ids) || ' slide' || case when jsonb_array_length(ids) > 1 then 's' else '' end || ')');
  if p_mode = 'replace' then perform nx__notify(c.panel_id, 'live'); end if;
  return jsonb_build_object('added', jsonb_array_length(ids), 'slideIds', ids);
end $$;

-- video: { type: youtube|vimeo|videourl, url, label } (o navegador já reconheceu o link)
create or replace function nx_panel_video_link(p_token text, p_panel bigint, p_video jsonb, p_mode text, p_target bigint, p_raw text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; ids jsonb;
begin
  select * into c from nx__ctx(p_token, p_panel);
  if p_video ->> 'type' not in ('youtube', 'vimeo', 'videourl') or coalesce(p_video ->> 'url', '') = '' then
    perform nx__err('Link não reconhecido. Use um link do YouTube, do Vimeo ou um link direto para um arquivo de vídeo (.mp4, .webm).');
  end if;
  ids := nx__insert_slides(c.panel_id, jsonb_build_array(jsonb_build_object('type', p_video ->> 'type',
    'url', left(p_video ->> 'url', 1000), 'label', left(coalesce(p_video ->> 'label', ''), 120))),
    case when p_mode in ('after', 'replace') then p_mode else 'end' end, p_target);
  perform nx__log(c.panel_id, c.actor, 'Vídeo por link adicionado', left(coalesce(p_raw, ''), 200));
  if p_mode = 'replace' then perform nx__notify(c.panel_id, 'live'); end if;
  return jsonb_build_object('added', 1, 'slideIds', ids);
end $$;

create or replace function nx_panel_notes(p_token text, p_panel bigint, p_slide bigint, p_notes text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; s nx_slides;
begin
  select * into c from nx__ctx(p_token, p_panel);
  s := nx__get_slide(c.panel_id, p_slide, true);
  update nx_slides set notes = left(coalesce(p_notes, ''), 20000) where id = s.id;
  perform nx__notify(c.panel_id, 'notes');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_panel_move(p_token text, p_panel bigint, p_slide bigint, p_after bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; s nx_slides; a nx_slides; pos double precision[];
begin
  select * into c from nx__ctx(p_token, p_panel);
  s := nx__get_slide(c.panel_id, p_slide, false);
  if p_after is not null then
    a := nx__get_slide(c.panel_id, p_after, false);
    if a.id = s.id then return '{"ok": true}'::jsonb; end if;
  end if;
  pos := nx__positions_after(c.panel_id, p_after, 1, s.id);
  update nx_slides set position = pos[1] where id = s.id;
  perform nx__notify(c.panel_id, 'slides');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_panel_delete_slide(p_token text, p_panel bigint, p_slide bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; s nx_slides;
begin
  select * into c from nx__ctx(p_token, p_panel);
  s := nx__get_slide(c.panel_id, p_slide, false);
  update nx_slides set deleted_at = nx__now() where id = s.id;
  perform nx__log(c.panel_id, c.actor, 'Slide enviado para a lixeira', nx__describe(s));
  perform nx__notify(c.panel_id, 'slides');
  if exists (select 1 from nx_panels where id = c.panel_id and live_slide_id = s.id) then perform nx__notify(c.panel_id, 'live'); end if;
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_panel_delete_all(p_token text, p_panel bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; r jsonb;
begin
  select * into c from nx__ctx(p_token, p_panel);
  r := nx__delete_all(c.panel_id, false);
  perform nx__log(c.panel_id, c.actor, 'Todos os slides enviados para a lixeira', (r ->> 'removed') || ' slide(s)');
  return r;
end $$;

-- ---------- Repositório (biblioteca da organização) ----------

create or replace function nx_library_list(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__auth(p_token);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'label', l.label, 'pages', l.pages,
    'linkType', l.link_type, 'linkName', case l.link_type when 'youtube' then 'YouTube' when 'vimeo' then 'Vimeo' when 'videourl' then 'Vídeo (link)' end,
    'url', case when l.kind = 'link' then l.url end, 'fileKey', l.stored_name, 'size', l.size, 'createdAt', l.created_at)
    order by l.created_at desc, l.id desc), '[]'::jsonb) from nx_library l);
end $$;

create or replace function nx_library_add(p_token text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare it jsonb; n int := 0; names text := '';
begin
  perform nx__gestor(p_token);
  for it in select * from jsonb_array_elements(p_items) loop
    if it ->> 'kind' not in ('pdf', 'image', 'video') or (it ->> 'path') not like 'biblioteca/%' then perform nx__err('Arquivo inválido.'); end if;
    perform nx__check_uploaded(it ->> 'path');
    insert into nx_library (kind, label, stored_name, mime, size, pages, created_at)
    values (it ->> 'kind', left(it ->> 'name', 120), it ->> 'path', it ->> 'mime', (it ->> 'size')::bigint,
            case when it ->> 'kind' = 'pdf' then least(greatest(coalesce((it ->> 'pages')::int, 1), 1), 2000) end, nx__now());
    n := n + 1;
    names := names || case when names = '' then '' else ', ' end || (it ->> 'name');
  end loop;
  perform nx__log(null, 'Gestor', 'Conteúdo adicionado à biblioteca', names);
  return jsonb_build_object('added', n);
end $$;

create or replace function nx_library_link(p_token text, p_video jsonb, p_label text, p_raw text) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  if p_video ->> 'type' not in ('youtube', 'vimeo', 'videourl') or coalesce(p_video ->> 'url', '') = '' then
    perform nx__err('Link não reconhecido. Use um link do YouTube, do Vimeo ou um link direto para um arquivo de vídeo (.mp4, .webm).');
  end if;
  insert into nx_library (kind, label, link_type, url, created_at)
  values ('link', coalesce(nullif(left(btrim(coalesce(p_label, '')), 120), ''), p_video ->> 'label', 'Vídeo'), p_video ->> 'type', left(p_video ->> 'url', 1000), nx__now());
  perform nx__log(null, 'Gestor', 'Vídeo por link adicionado à biblioteca', left(coalesce(p_raw, ''), 200));
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_library_rename(p_token text, p_id bigint, p_label text) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  if coalesce(btrim(p_label), '') = '' then perform nx__err('Dê um nome ao conteúdo.'); end if;
  update nx_library set label = left(btrim(p_label), 120) where id = p_id;
  if not found then perform nx__err('Esse conteúdo não está mais na biblioteca.', 'NX404'); end if;
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_library_delete(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare l nx_library; path text;
begin
  perform nx__gestor(p_token);
  delete from nx_library where id = p_id returning * into l;
  if l.id is null then perform nx__err('Esse conteúdo não está mais na biblioteca.', 'NX404'); end if;
  update nx_panels set gvideo_id = null, gvideo_playing = 0 where gvideo_id = l.id;
  update nx_panels set pres_id = null, pres_playing = 0 where pres_id = l.id;
  path := nx__release(l.stored_name);
  perform nx__log(null, 'Gestor', 'Conteúdo removido da biblioteca', l.label);
  return jsonb_build_object('ok', true, 'paths', case when path is null then '[]'::jsonb else jsonb_build_array(path) end);
end $$;

create or replace function nx_library_insert(p_token text, p_panel bigint, p_id bigint, p_mode text, p_target bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare c record; l nx_library; fid bigint; rows jsonb := '[]'; i int; ids jsonb;
begin
  select * into c from nx__ctx(p_token, p_panel);
  select * into l from nx_library where id = p_id;
  if l.id is null then perform nx__err('Esse conteúdo não está mais na biblioteca.', 'NX404'); end if;
  if l.kind = 'link' then
    rows := jsonb_build_array(jsonb_build_object('type', l.link_type, 'url', l.url, 'label', l.label));
  else
    insert into nx_files (panel_id, original_name, stored_name, mime, size, kind, created_at)
    values (c.panel_id, l.label, l.stored_name, l.mime, coalesce(l.size, 0), l.kind, nx__now()) returning id into fid;
    if l.kind = 'pdf' then
      for i in 1..coalesce(l.pages, 1) loop rows := rows || jsonb_build_object('type', 'pdf', 'fileId', fid, 'page', i); end loop;
    elsif l.kind = 'image' then rows := jsonb_build_array(jsonb_build_object('type', 'image', 'fileId', fid));
    else rows := jsonb_build_array(jsonb_build_object('type', 'video', 'fileId', fid, 'label', l.label));
    end if;
  end if;
  ids := nx__insert_slides(c.panel_id, rows, case when p_mode in ('after', 'replace') then p_mode else 'end' end, p_target);
  perform nx__log(c.panel_id, c.actor, 'Conteúdo da biblioteca adicionado', l.label);
  if p_mode = 'replace' then perform nx__notify(c.panel_id, 'live'); end if;
  return jsonb_build_object('added', jsonb_array_length(ids), 'slideIds', ids);
end $$;

-- ---------- Gestor ----------

create or replace function nx__panel_summary(p nx_panels) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'active', p.active = 1, 'blocked', nx__block_reason(p),
    'trashCount', (select count(*) from nx_slides where panel_id = p.id and deleted_at is not null),
    'validFrom', p.valid_from, 'validUntil', p.valid_until, 'durationMin', p.duration_min, 'qrLinks', p.qr_links,
    'courseDays', p.course_days, 'dayClosed', p.day_closed,
    'momentCount', (select count(*) from nx_moments where panel_id = p.id),
    'username', (select username from nx_accounts where panel_id = p.id and role = 'painel' limit 1),
    'slideCount', (select count(*) from nx_slides where panel_id = p.id and deleted_at is null),
    'live', jsonb_build_object('slideId', p.live_slide_id, 'mode', p.live_mode),
    'screens', (select coalesce(jsonb_agg(nx__screen_dto(s, true) order by s.id), '[]'::jsonb) from nx_screens s where s.panel_id = p.id))
$$;

create or replace function nx_gestor_info(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare a nx_accounts;
begin
  a := nx__gestor(p_token);
  return jsonb_build_object('username', a.username, 'lan', '[]'::jsonb);
end $$;

create or replace function nx_gestor_panels(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  return (select coalesce(jsonb_agg(nx__panel_summary(p) order by p.course_days ->> 0 nulls last, p.created_at, p.id), '[]'::jsonb) from nx_panels p);
end $$;

create or replace function nx__check_username(p_username text, p_except bigint) returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_username is null or p_username !~ '^[a-zA-Z0-9._-]{3,40}$' then
    perform nx__err('O login precisa ter de 3 a 40 caracteres, usando letras, números, ponto, hífen ou sublinhado (sem espaços nem acentos).');
  end if;
  if exists (select 1 from nx_accounts where username = p_username and id <> coalesce(p_except, 0)) then
    perform nx__err('Esse login já está em uso. Escolha outro.', 'NX409');
  end if;
end $$;

create or replace function nx__check_password(p_password text) returns void
language plpgsql
as $$
begin
  if p_password is null or length(p_password) < 8 then perform nx__err('A senha precisa ter pelo menos 8 caracteres.'); end if;
  if length(p_password) > 200 then perform nx__err('A senha é longa demais.'); end if;
end $$;

create or replace function nx_gestor_panel_create(p_token text, p_name text, p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare pid bigint; nm text; p nx_panels;
begin
  perform nx__gestor(p_token);
  nm := left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 80);
  if nm = '' then perform nx__err('Dê um nome ao painel.'); end if;
  perform nx__check_username(btrim(p_username), null);
  perform nx__check_password(p_password);
  insert into nx_panels (name) values (nm) returning id into pid;
  insert into nx_accounts (role, username, pass_hash, panel_id) values ('painel', btrim(p_username), extensions.crypt(p_password, extensions.gen_salt('bf', 10)), pid);
  insert into nx_screens (panel_id, name) values (pid, 'Tela principal');
  perform nx__log(pid, 'Gestor', 'Painel criado', nm);
  select * into p from nx_panels where id = pid;
  return nx__panel_summary(p);
end $$;

create or replace function nx_gestor_panel_update(p_token text, p_id bigint, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare p nx_panels; acc nx_accounts; nm text; v bigint; vf bigint; vu bigint; links jsonb := '[]'; l jsonb; lbl text; u text;
begin
  perform nx__gestor(p_token);
  select * into p from nx_panels where id = p_id;
  if p.id is null then perform nx__err('Painel não encontrado.', 'NX404'); end if;
  select * into acc from nx_accounts where panel_id = p.id and role = 'painel' limit 1;

  if p_patch ? 'name' then
    nm := left(regexp_replace(btrim(coalesce(p_patch ->> 'name', '')), '\s+', ' ', 'g'), 80);
    if nm = '' then perform nx__err('Dê um nome ao painel.'); end if;
    update nx_panels set name = nm where id = p.id;
    perform nx__log(p.id, 'Gestor', 'Painel renomeado', p.name || ' → ' || nm);
  end if;

  if p_patch ? 'username' and acc.id is not null then
    perform nx__check_username(btrim(p_patch ->> 'username'), acc.id);
    update nx_accounts set username = btrim(p_patch ->> 'username'), updated_at = nx__now() where id = acc.id;
    perform nx__log(p.id, 'Gestor', 'Login do painel alterado', btrim(p_patch ->> 'username'));
  end if;

  if p_patch ? 'qrLinks' then
    if jsonb_typeof(p_patch -> 'qrLinks') <> 'array' then perform nx__err('Lista de links inválida.'); end if;
    for l in select * from jsonb_array_elements(p_patch -> 'qrLinks') loop
      lbl := left(btrim(coalesce(l ->> 'label', '')), 60);
      u := btrim(coalesce(l ->> 'url', ''));
      if lbl = '' and u = '' then continue; end if;
      if lbl = '' then perform nx__err('Dê um nome a cada link (ex.: "Avaliação").'); end if;
      if u !~* '^https?://\S+$' or length(u) > 500 then perform nx__err('O link de "' || lbl || '" precisa começar com http:// ou https://.'); end if;
      links := links || jsonb_build_object('label', lbl, 'url', u);
    end loop;
    if jsonb_array_length(links) > 6 then perform nx__err('Cadastre no máximo 6 links.'); end if;
    update nx_panels set qr_links = links where id = p.id;
    perform nx__log(p.id, 'Gestor', 'Links do QR code atualizados', coalesce((select string_agg(x ->> 'label', ', ') from jsonb_array_elements(links) x), 'nenhum'));
    perform nx__notify(p.id, 'qrLinks');
  end if;

  if p_patch ? 'durationMin' then
    v := case when p_patch ->> 'durationMin' is null or p_patch ->> 'durationMin' = '' then null else (p_patch ->> 'durationMin')::numeric end;
    if v is not null and (v < 1 or v > 720) then perform nx__err('Informe a duração (de 1 minuto a 12 horas), ou deixe em branco para não usar.'); end if;
    update nx_panels set duration_min = v where id = p.id;
    perform nx__log(p.id, 'Gestor', 'Duração da palestra definida', case when v is null then 'sem duração' else nx__fmt_dur(v::int) end);
    perform nx__notify(p.id, 'timer');
  end if;

  if p_patch ? 'validFrom' or p_patch ? 'validUntil' then
    vf := case when p_patch ? 'validFrom' then nullif(p_patch ->> 'validFrom', '')::numeric::bigint else p.valid_from end;
    vu := case when p_patch ? 'validUntil' then nullif(p_patch ->> 'validUntil', '')::numeric::bigint else p.valid_until end;
    if vf is not null and vu is not null and vf >= vu then perform nx__err('O fim do período precisa ser depois do início.'); end if;
    update nx_panels set valid_from = vf, valid_until = vu where id = p.id;
    perform nx__log(p.id, 'Gestor', 'Período de acesso alterado',
      case when vf is null and vu is null then 'sem limite' else
        coalesce(to_char(to_timestamp(vf / 1000.0) at time zone 'America/Sao_Paulo', 'DD/MM/YY HH24:MI'), '—') || ' até ' ||
        coalesce(to_char(to_timestamp(vu / 1000.0) at time zone 'America/Sao_Paulo', 'DD/MM/YY HH24:MI'), '—') end);
    perform nx__notify(p.id, 'panel');
  end if;

  if p_patch ? 'courseDays' then
    if jsonb_typeof(p_patch -> 'courseDays') <> 'array' or jsonb_array_length(p_patch -> 'courseDays') > 10 then
      perform nx__err('Informe de 1 a 10 datas de curso.');
    end if;
    if exists (select 1 from jsonb_array_elements_text(p_patch -> 'courseDays') d where d !~ '^\d{4}-\d{2}-\d{2}$') then
      perform nx__err('Data de curso inválida.');
    end if;
    update nx_panels set course_days = (select coalesce(jsonb_agg(d order by d), '[]'::jsonb)
      from (select distinct d::date::text as d from jsonb_array_elements_text(p_patch -> 'courseDays') d) x) where id = p.id;
    perform nx__log(p.id, 'Gestor', 'Datas do curso definidas',
      coalesce((select string_agg(to_char(d::date, 'DD/MM/YYYY'), ', ' order by d) from jsonb_array_elements_text(p_patch -> 'courseDays') d), 'sem data'));
    perform nx__notify(p.id, 'panel');
    perform nx__notify(p.id, 'live');
  end if;

  if p_patch ? 'active' then
    update nx_panels set active = case when (p_patch ->> 'active')::boolean then 1 else 0 end where id = p.id;
    perform nx__log(p.id, 'Gestor', case when (p_patch ->> 'active')::boolean then 'Painel ativado' else 'Painel desativado' end);
    if not (p_patch ->> 'active')::boolean and acc.id is not null then delete from nx_sessions where account_id = acc.id; end if;
    perform nx__notify(p.id, 'panel');
  end if;

  if p_patch ? 'name' then perform nx__notify(p.id, 'panel'); end if;
  select * into p from nx_panels where id = p_id;
  return nx__panel_summary(p);
end $$;

-- Exclui a sala e tudo dela (slides, arquivos, telas, programação, mensagens, histórico). Não tem volta.
create or replace function nx_gestor_panel_delete(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare p nx_panels; r jsonb; paths jsonb := '[]'; fpaths text[]; fp text; path text;
begin
  perform nx__gestor(p_token);
  select * into p from nx_panels where id = p_id;
  if p.id is null then perform nx__err('Essa sala já foi excluída.', 'NX404'); end if;
  r := nx__delete_all(p.id, true);
  paths := coalesce(r -> 'paths', '[]'::jsonb);
  select array_agg(stored_name) into fpaths from nx_files where panel_id = p.id;
  delete from nx_logs where panel_id = p.id;
  delete from nx_panels where id = p.id;
  foreach fp in array coalesce(fpaths, array[]::text[]) loop
    path := nx__release(fp);
    if path is not null and not paths ? path then paths := paths || to_jsonb(path); end if;
  end loop;
  perform nx__log(null, 'Gestor', 'Sala excluída definitivamente', p.name);
  perform nx__notify(p.id, 'panel');
  return jsonb_build_object('ok', true, 'paths', paths);
end $$;

create or replace function nx_gestor_panel_password(p_token text, p_id bigint, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare acc nx_accounts;
begin
  perform nx__gestor(p_token);
  perform nx__check_password(p_password);
  select * into acc from nx_accounts where panel_id = p_id and role = 'painel' limit 1;
  if acc.id is null then perform nx__err('Login do painel não encontrado.', 'NX404'); end if;
  update nx_accounts set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = nx__now() where id = acc.id;
  delete from nx_sessions where account_id = acc.id;
  perform nx__log(p_id, 'Gestor', 'Senha do painel alterada');
  perform nx__notify(p_id, 'kick');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_gestor_my_password(p_token text, p_current text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare a nx_accounts;
begin
  a := nx__gestor(p_token);
  if a.pass_hash <> extensions.crypt(coalesce(p_current, ''), a.pass_hash) then perform nx__err('A senha atual está incorreta.'); end if;
  perform nx__check_password(p_password);
  update nx_accounts set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = nx__now() where id = a.id;
  delete from nx_sessions where account_id = a.id and token_hash <> nx__sha(p_token);
  perform nx__log(null, 'Gestor', 'Senha do gestor alterada');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_gestor_screen_save(p_token text, p_panel bigint, p_id bigint, p_body jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens; nm text; kind text; sid bigint;
begin
  perform nx__gestor(p_token);
  if p_id is null then
    if not exists (select 1 from nx_panels where id = p_panel) then perform nx__err('Painel não encontrado.', 'NX404'); end if;
    kind := case when p_body ->> 'kind' = 'retorno' then 'retorno' else 'projecao' end;
    nm := left(regexp_replace(btrim(coalesce(p_body ->> 'name', case when kind = 'retorno' then 'TV de retorno' else '' end)), '\s+', ' ', 'g'), 60);
    if nm = '' then perform nx__err('Dê um nome à tela (por exemplo, "Sala 2 – TV").'); end if;
    insert into nx_screens (panel_id, name, aspect, fit, sound, kind, layout, show_notes)
    values (p_panel, nm,
      case when p_body ->> 'aspect' in ('auto', '4:3', '16:10', '16:9') then p_body ->> 'aspect' else 'auto' end,
      case when p_body ->> 'fit' in ('contain', 'cover', 'fill') then p_body ->> 'fit' else 'contain' end,
      case when kind = 'retorno' then 0 when p_body ->> 'sound' in ('on', 'true', '1') then 1 else 0 end,
      kind, case when p_body ->> 'layout' = 'timer' then 'timer' else 'split' end,
      case when p_body ->> 'notes' in ('on', 'true', '1') then 1 else 0 end)
    returning id into sid;
    perform nx__log(p_panel, 'Gestor', case when kind = 'retorno' then 'TV de retorno criada' else 'Tela de projeção criada' end, nm);
    perform nx__notify(p_panel, 'screens');
    return jsonb_build_object('id', sid);
  end if;
  select * into s from nx_screens where id = p_id;
  if s.id is null then perform nx__err('Tela não encontrada.', 'NX404'); end if;
  if p_body ? 'name' then
    nm := left(regexp_replace(btrim(coalesce(p_body ->> 'name', '')), '\s+', ' ', 'g'), 60);
    if nm = '' then perform nx__err('Dê um nome à tela (por exemplo, "Sala 2 – TV").'); end if;
    update nx_screens set name = nm where id = s.id;
  end if;
  if p_body ? 'aspect' then
    if p_body ->> 'aspect' not in ('auto', '4:3', '16:10', '16:9') then perform nx__err('Formato de tela inválido.'); end if;
    update nx_screens set aspect = p_body ->> 'aspect' where id = s.id;
  end if;
  if p_body ? 'fit' then
    if p_body ->> 'fit' not in ('contain', 'cover', 'fill') then perform nx__err('Modo de encaixe inválido.'); end if;
    update nx_screens set fit = p_body ->> 'fit' where id = s.id;
  end if;
  if p_body ? 'sound' and s.kind <> 'retorno' then
    update nx_screens set sound = case when p_body ->> 'sound' in ('on', 'true', '1') then 1 else 0 end where id = s.id;
    perform nx__log(s.panel_id, 'Gestor', case when p_body ->> 'sound' in ('on', 'true', '1') then 'Som ligado na tela' else 'Som desligado na tela' end, s.name);
  end if;
  if p_body ? 'layout' then
    if p_body ->> 'layout' not in ('split', 'timer') then perform nx__err('Modelo de TV de retorno inválido.'); end if;
    update nx_screens set layout = p_body ->> 'layout' where id = s.id;
  end if;
  if p_body ? 'notes' then
    update nx_screens set show_notes = case when p_body ->> 'notes' in ('on', 'true', '1') then 1 else 0 end where id = s.id;
    perform nx__log(s.panel_id, 'Gestor', case when p_body ->> 'notes' in ('on', 'true', '1') then 'Anotações ligadas na TV de retorno' else 'Anotações desligadas na TV de retorno' end, s.name);
  end if;
  perform nx__notify(s.panel_id, 'screens');
  select * into s from nx_screens where id = p_id;
  return nx__screen_dto(s, true);
end $$;

create or replace function nx_gestor_screen_regenerate(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens; tok text := nx__hex(18);
begin
  perform nx__gestor(p_token);
  update nx_screens set token = tok where id = p_id returning * into s;
  if s.id is null then perform nx__err('Tela não encontrada.', 'NX404'); end if;
  perform nx__log(s.panel_id, 'Gestor', case when s.kind = 'retorno' then 'Novo link gerado para a TV de retorno' else 'Novo link gerado para a tela' end, s.name);
  perform nx__notify(s.panel_id, 'screens');
  return jsonb_build_object('token', tok);
end $$;

create or replace function nx_gestor_screen_delete(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_screens;
begin
  perform nx__gestor(p_token);
  select * into s from nx_screens where id = p_id;
  if s.id is null then perform nx__err('Tela não encontrada.', 'NX404'); end if;
  if s.kind <> 'retorno' and (select count(*) from nx_screens where panel_id = s.panel_id and kind <> 'retorno') <= 1 then
    perform nx__err('O painel precisa ter pelo menos uma tela de projeção.');
  end if;
  delete from nx_screens where id = s.id;
  perform nx__log(s.panel_id, 'Gestor', case when s.kind = 'retorno' then 'TV de retorno removida' else 'Tela de projeção removida' end, s.name);
  perform nx__notify(s.panel_id, 'screens');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_gestor_trash(p_token text, p_panel bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  return (select coalesce(jsonb_agg(nx__slide_dto(s, false) || jsonb_build_object('deletedAt', s.deleted_at, 'description', nx__describe(s))
    order by s.deleted_at desc), '[]'::jsonb) from nx_slides s where s.panel_id = p_panel and s.deleted_at is not null);
end $$;

create or replace function nx_gestor_slide_restore(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_slides;
begin
  perform nx__gestor(p_token);
  select * into s from nx_slides where id = p_id;
  if s.id is null or s.deleted_at is null then perform nx__err('Esse slide não está na lixeira.', 'NX404'); end if;
  update nx_slides set deleted_at = null where id = s.id;
  perform nx__log(s.panel_id, 'Gestor', 'Slide restaurado da lixeira', nx__describe(s));
  perform nx__notify(s.panel_id, 'slides');
  return '{"ok": true}'::jsonb;
end $$;

create or replace function nx_gestor_slide_purge(p_token text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s nx_slides; path text; d text;
begin
  perform nx__gestor(p_token);
  select * into s from nx_slides where id = p_id;
  d := nx__describe(s);
  path := nx__purge_slide(p_id);
  perform nx__log(s.panel_id, 'Gestor', 'Slide excluído definitivamente', d);
  return jsonb_build_object('ok', true, 'paths', case when path is null then '[]'::jsonb else jsonb_build_array(path) end);
end $$;

create or replace function nx_gestor_trash_empty(p_token text, p_panel bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r record; removed int := 0; skipped int := 0; path text; paths jsonb := '[]';
begin
  perform nx__gestor(p_token);
  for r in select id from nx_slides where panel_id = p_panel and deleted_at is not null loop
    begin
      path := nx__purge_slide(r.id);
      if path is not null then paths := paths || to_jsonb(path); end if;
      removed := removed + 1;
    exception when others then skipped := skipped + 1;
    end;
  end loop;
  perform nx__log(p_panel, 'Gestor', 'Lixeira esvaziada', removed || ' slide(s)');
  return jsonb_build_object('removed', removed, 'skipped', skipped, 'paths', paths);
end $$;

create or replace function nx_gestor_slides_clear(p_token text, p_panel bigint, p_purge boolean) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare ids bigint[]; i bigint; r jsonb; removed int := 0; purged int := 0; paths jsonb := '[]';
begin
  perform nx__gestor(p_token);
  ids := case when p_panel is null then array(select id from nx_panels order by id) else array[p_panel] end;
  foreach i in array ids loop
    r := nx__delete_all(i, p_purge);
    removed := removed + (r ->> 'removed')::int;
    purged := purged + (r ->> 'purged')::int;
    paths := paths || (r -> 'paths');
    perform nx__log(i, 'Gestor', case when p_purge then 'Todos os slides apagados de vez' else 'Todos os slides enviados para a lixeira' end,
      (r ->> 'removed') || ' slide(s)');
  end loop;
  return jsonb_build_object('removed', removed, 'purged', purged, 'panels', coalesce(array_length(ids, 1), 0), 'paths', paths);
end $$;

create or replace function nx_gestor_moments_set(p_token text, p_panel bigint, p_list jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare p nx_panels; cur nx_moments; m jsonb; i int := 0; kind text; title text; dur numeric; keep bigint; nid bigint; names text := ''; dday int; st text;
begin
  perform nx__gestor(p_token);
  select * into p from nx_panels where id = p_panel;
  if p.id is null then perform nx__err('Painel não encontrado.', 'NX404'); end if;
  if jsonb_typeof(p_list) <> 'array' or jsonb_array_length(p_list) > 120 then perform nx__err('Programação inválida (no máximo 120 momentos).'); end if;
  -- Confere tudo antes de gravar.
  for m in select * from jsonb_array_elements(p_list) loop
    i := i + 1;
    title := left(btrim(coalesce(m ->> 'title', '')), 60);
    dur := round(coalesce(nullif(m ->> 'durationMin', '')::numeric, 0));
    if title = '' then perform nx__err('Dê um nome ao momento ' || i || '.'); end if;
    if dur < 1 or dur > 720 then perform nx__err('A duração de "' || title || '" precisa ser de 1 minuto a 12 horas.'); end if;
    if coalesce(m ->> 'start', '') <> '' and (m ->> 'start') !~ '^([01]\d|2[0-3]):[0-5]\d$' then perform nx__err('Horário inválido em "' || title || '".'); end if;
  end loop;
  if jsonb_array_length(p_list) > 0 and (select max(coalesce((x ->> 'day')::int, 1)) from jsonb_array_elements(p_list) x) > 10 then
    perform nx__err('No máximo 10 dias de curso.');
  end if;
  cur := nx__current_moment(p);
  delete from nx_moments where panel_id = p.id;
  i := 0;
  -- Grava em ordem de dia (e, dentro do dia, na ordem enviada).
  for m in select x.v from jsonb_array_elements(p_list) with ordinality as x(v, ord)
           order by greatest(coalesce((x.v ->> 'day')::int, 1), 1), x.ord loop
    kind := case when m ->> 'kind' in ('checkin', 'palestra', 'coffee', 'almoco', 'pausa', 'outro') then m ->> 'kind' else 'outro' end;
    title := left(btrim(m ->> 'title'), 60);
    dur := round((m ->> 'durationMin')::numeric);
    dday := greatest(coalesce((m ->> 'day')::int, 1), 1);
    st := nullif(m ->> 'start', '');
    insert into nx_moments (panel_id, position, kind, title, duration_min, music, day, start_hm)
    values (p.id, i, kind, title, dur, case when coalesce((m ->> 'music')::boolean, false) then 1 else 0 end, dday, st) returning id into nid;
    if cur.id is not null and keep is null and cur.kind = kind and cur.title = title and cur.day = dday then keep := nid; end if;
    names := names || case when names = '' then '' else ' · ' end || 'D' || dday || ' ' || coalesce(st || ' ', '') || title;
    i := i + 1;
  end loop;
  update nx_panels set moment_id = keep where id = p.id;
  if cur.id is not null and keep is null then update nx_panels set moment_started_at = null where id = p.id; end if;
  perform nx__log(p.id, 'Gestor', 'Programação da sala atualizada', coalesce(nullif(names, ''), 'sem programação'));
  perform nx__notify(p.id, 'moments');
  perform nx__notify(p.id, 'live');
  perform nx__notify(p.id, 'timer');
  return nx__moments(p.id);
end $$;

create or replace function nx_gestor_logs(p_token text, p_panel text, p_before bigint, p_limit int) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare lim int := least(greatest(coalesce(p_limit, 100), 1), 500); rows jsonb; n int;
begin
  perform nx__gestor(p_token);
  select coalesce(jsonb_agg(x order by (x ->> 'id')::bigint desc), '[]'::jsonb) into rows from (
    select jsonb_build_object('id', l.id, 'panelId', l.panel_id, 'panelName', p.name, 'actor', l.actor, 'action', l.action,
      'detail', l.detail, 'at', l.created_at) x
    from nx_logs l left join nx_panels p on p.id = l.panel_id
    where (p_panel is null or p_panel = 'todos' or (p_panel = 'geral' and l.panel_id is null)
           or (p_panel ~ '^\d+$' and l.panel_id = p_panel::bigint))
      and (p_before is null or l.id < p_before)
    order by l.id desc limit lim + 1) q;
  n := jsonb_array_length(rows);
  return jsonb_build_object('items', case when n > lim then rows - lim else rows end, 'more', n > lim);
end $$;

create or replace function nx_gestor_messages_send(p_token text, p_text text, p_targets jsonb) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare txt text; ids bigint[]; i bigint; mid bigint;
begin
  perform nx__gestor(p_token);
  txt := left(regexp_replace(btrim(coalesce(p_text, '')), '\s+\n', E'\n', 'g'), 300);
  if txt = '' then perform nx__err('Escreva a mensagem.'); end if;
  if p_targets = '"all"'::jsonb then
    ids := array(select id from nx_panels where active = 1 order by id);
  else
    ids := array(select x::bigint from jsonb_array_elements_text(p_targets) x where exists (select 1 from nx_panels where id = x::bigint));
  end if;
  if coalesce(array_length(ids, 1), 0) = 0 then perform nx__err('Escolha para qual painel enviar.'); end if;
  foreach i in array ids loop
    insert into nx_messages (panel_id, text, created_at) values (i, txt, nx__now()) returning id into mid;
    update nx_panels set tv_alert_id = mid where id = i;
    perform nx__log(i, 'Gestor', 'Mensagem enviada ao palestrante', txt);
    perform nx__notify(i, 'message');
  end loop;
  return jsonb_build_object('sent', array_length(ids, 1));
end $$;

create or replace function nx_gestor_overview(p_token text) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  return jsonb_build_object('serverNow', nx__now(),
    'topic', 'nx-' || (select value from nx_settings where key = 'gestor_topic'),
    'panels', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'active', p.active = 1, 'validFrom', p.valid_from, 'validUntil', p.valid_until,
      'slideIds', (select coalesce(jsonb_agg(s.id order by s.position, s.id), '[]'::jsonb) from nx_slides s where s.panel_id = p.id and s.deleted_at is null),
      'live', nx__live(p.id, false), 'timer', nx__timer(p.id),
      'lastMessage', (select nx__message_dto(m) from nx_messages m where m.panel_id = p.id order by m.created_at desc, m.id desc limit 1),
      'tvAlert', nx__tv_alert(p),
      'screens', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind) order by s.id), '[]'::jsonb) from nx_screens s where s.panel_id = p.id),
      'topic', 'nx-' || p.topic) order by p.created_at, p.id), '[]'::jsonb) from nx_panels p));
end $$;

create or replace function nx_gestor_export_data(p_token text, p_panel bigint) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  perform nx__gestor(p_token);
  perform nx__log(p_panel, 'Gestor', 'Apresentação final baixada (PDF)');
  return jsonb_build_object('name', (select name from nx_panels where id = p_panel),
    'slides', (select coalesce(jsonb_agg(jsonb_build_object('type', s.type, 'page', s.page, 'url', s.url, 'label', s.label,
      'fileId', s.file_id, 'fileKey', f.stored_name, 'mime', f.mime, 'name', f.original_name) order by s.position, s.id), '[]'::jsonb)
      from nx_slides s left join nx_files f on f.id = s.file_id where s.panel_id = p_panel and s.deleted_at is null));
end $$;

create or replace function nx_branding() returns jsonb
language sql stable security definer set search_path = public
as $$ select nx__branding() $$;

create or replace function nx_gestor_logo(p_token text, p_path text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare old text; r record; paths jsonb := '[]';
begin
  perform nx__gestor(p_token);
  if p_path is not null then
    if p_path not like 'geral/logo-%' then perform nx__err('Arquivo inválido.'); end if;
    perform nx__check_uploaded(p_path);
  end if;
  select value into old from nx_settings where key = 'logo';
  if p_path is null then delete from nx_settings where key = 'logo';
  else insert into nx_settings (key, value) values ('logo', p_path) on conflict (key) do update set value = excluded.value;
  end if;
  if old is not null and old is distinct from p_path and nx__release(old) is not null then paths := jsonb_build_array(old); end if;
  perform nx__log(null, 'Gestor', case when p_path is null then 'Logo da tela de espera removido' else 'Logo da tela de espera alterado' end);
  for r in select id from nx_panels loop perform nx__notify(r.id, 'branding'); end loop;
  return nx__branding() || jsonb_build_object('paths', paths);
end $$;

-- ---------- Criar (ou trocar) o acesso do gestor: só pelo SQL Editor do Supabase ----------
create or replace function nx_criar_gestor(p_username text, p_password text) returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare a nx_accounts;
begin
  perform nx__check_password(p_password);
  select * into a from nx_accounts where role = 'gestor' limit 1;
  perform nx__check_username(btrim(p_username), a.id);
  if a.id is null then
    insert into nx_accounts (role, username, pass_hash) values ('gestor', btrim(p_username), extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
    perform nx__log(null, 'Sistema', 'Acesso do gestor criado');
  else
    update nx_accounts set username = btrim(p_username), pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = nx__now() where id = a.id;
    delete from nx_sessions where account_id = a.id;
    perform nx__log(null, 'Sistema', 'Acesso do gestor trocado');
  end if;
  return 'Pronto. Entre no site com o login "' || btrim(p_username) || '".';
end $$;

-- =====================================================================
-- Permissões: o site (chave pública) só chama as funções nx_ sem "__".
-- =====================================================================
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'nx%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like 'nx\_\_%' and f.proname <> 'nx_criar_gestor' then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    end if;
  end loop;
end $$;

-- As regras do Storage chamam estas duas funções em nome do site.
grant execute on function nx_can_upload(text) to anon, authenticated;
grant execute on function nx_can_delete(text) to anon, authenticated;

notify pgrst, 'reload schema';
select 'NEXUM PROJECTION instalado. Agora crie o gestor: select nx_criar_gestor(''seu.login'', ''sua senha'');' as resultado;
