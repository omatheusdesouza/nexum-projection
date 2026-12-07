// Recebe os mesmos pedidos que as telas faziam ao servidor ("/api/...") e os leva às funções do banco no Supabase.
import { rpc, session, removeFiles, fileUrl, uploadFiles } from './backend.js';

/** Reconhece links de vídeo: YouTube, Vimeo ou link direto para arquivo de vídeo. */
export function parseVideoLink(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  const host = u.hostname.replace(/^www\.|^m\./, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  const ytId = (id) => (/^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null);
  if (host === 'youtu.be') {
    const id = ytId(parts[0]);
    return id ? { type: 'youtube', url: id, label: 'Vídeo do YouTube' } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    let id = null;
    if (parts[0] === 'watch') id = ytId(u.searchParams.get('v'));
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = ytId(parts[1]);
    return id ? { type: 'youtube', url: id, label: 'Vídeo do YouTube' } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = parts.filter((p) => /^\d+$/.test(p))[0];
    if (!id) return null;
    const idx = parts.indexOf(id);
    const hash = u.searchParams.get('h') || (parts[idx + 1] && /^[0-9a-f]+$/i.test(parts[idx + 1]) ? parts[idx + 1] : null);
    return { type: 'vimeo', url: hash ? `${id}?h=${hash}` : id, label: 'Vídeo do Vimeo' };
  }
  if (/\.(mp4|webm|mov|m4v|ogv)$/i.test(u.pathname)) {
    const name = decodeURIComponent(parts[parts.length - 1] || 'vídeo');
    return { type: 'videourl', url: u.href, label: name.slice(0, 120) };
  }
  return null;
}

const LINK_ERROR = 'Link não reconhecido. Use um link do YouTube, do Vimeo ou um link direto para um arquivo de vídeo (.mp4, .webm).';
const num = (v) => (v == null || v === '' ? null : Number(v));
const withLogo = (b) => ({ ...b, logo: b.logo ? fileUrl(b.logo) : null });
const cleanup = (r) => { if (r && r.paths) removeFiles(r.paths); return r; };

/** Tabela de rotas: [método, padrão, função(params, corpo, consulta, painel)]. */
const ROUTES = [
  ['GET', /^\/api\/me$/, () => rpc('nx_me', { p_token: session.get() || '' })],
  ['GET', /^\/api\/setup-status$/, () => rpc('nx_setup_status')],
  ['POST', /^\/api\/login$/, async (_p, b) => {
    const r = await rpc('nx_login', { p_username: String(b.username || '').trim(), p_password: String(b.password || '') });
    session.set(r.token);
    return { role: r.role, redirect: r.redirect };
  }],
  ['POST', /^\/api\/logout$/, async () => { const t = session.get(); session.clear(); if (t) await rpc('nx_logout', { p_token: t }).catch(() => {}); return { ok: true }; }],

  // ---------- Gestor ----------
  ['GET', /^\/api\/gestor\/info$/, () => rpc('nx_gestor_info', { p_token: session.get() })],
  ['GET', /^\/api\/gestor\/panels$/, () => rpc('nx_gestor_panels', { p_token: session.get() })],
  ['POST', /^\/api\/gestor\/panels$/, (_p, b) => rpc('nx_gestor_panel_create', { p_token: session.get(), p_name: b.name, p_username: b.username, p_password: b.password })],
  ['PATCH', /^\/api\/gestor\/panels\/(\d+)$/, ([id], b) => rpc('nx_gestor_panel_update', { p_token: session.get(), p_id: Number(id), p_patch: b })],
  ['DELETE', /^\/api\/gestor\/panels\/(\d+)$/, async ([id]) => cleanup(await rpc('nx_gestor_panel_delete', { p_token: session.get(), p_id: Number(id) }))],
  ['POST', /^\/api\/gestor\/panels\/(\d+)\/password$/, ([id], b) => rpc('nx_gestor_panel_password', { p_token: session.get(), p_id: Number(id), p_password: b.password })],
  ['POST', /^\/api\/gestor\/panels\/(\d+)\/screens$/, ([id], b) => rpc('nx_gestor_screen_save', { p_token: session.get(), p_panel: Number(id), p_id: null, p_body: b })],
  ['PATCH', /^\/api\/gestor\/screens\/(\d+)$/, ([id], b) => rpc('nx_gestor_screen_save', { p_token: session.get(), p_panel: null, p_id: Number(id), p_body: b })],
  ['POST', /^\/api\/gestor\/screens\/(\d+)\/regenerate$/, ([id]) => rpc('nx_gestor_screen_regenerate', { p_token: session.get(), p_id: Number(id) })],
  ['DELETE', /^\/api\/gestor\/screens\/(\d+)$/, ([id]) => rpc('nx_gestor_screen_delete', { p_token: session.get(), p_id: Number(id) })],
  ['GET', /^\/api\/gestor\/panels\/(\d+)\/trash$/, ([id]) => rpc('nx_gestor_trash', { p_token: session.get(), p_panel: Number(id) })],
  ['POST', /^\/api\/gestor\/slides\/(\d+)\/restore$/, ([id]) => rpc('nx_gestor_slide_restore', { p_token: session.get(), p_id: Number(id) })],
  ['DELETE', /^\/api\/gestor\/slides\/(\d+)$/, async ([id]) => cleanup(await rpc('nx_gestor_slide_purge', { p_token: session.get(), p_id: Number(id) }))],
  ['DELETE', /^\/api\/gestor\/panels\/(\d+)\/trash$/, async ([id]) => cleanup(await rpc('nx_gestor_trash_empty', { p_token: session.get(), p_panel: Number(id) }))],
  ['GET', /^\/api\/gestor\/panels\/(\d+)\/moments$/, async ([id]) => (await rpc('nx_panel_snapshot', { p_token: session.get(), p_panel: Number(id) })).moments],
  ['PUT', /^\/api\/gestor\/panels\/(\d+)\/moments$/, ([id], b) => rpc('nx_gestor_moments_set', { p_token: session.get(), p_panel: Number(id), p_list: b.moments || [] })],
  ['GET', /^\/api\/(?:gestor|painel)\/library$/, () => rpc('nx_library_list', { p_token: session.get() })],
  ['POST', /^\/api\/gestor\/library\/link$/, (_p, b) => {
    const video = parseVideoLink(b.url);
    if (!video) throw new Error(LINK_ERROR);
    return rpc('nx_library_link', { p_token: session.get(), p_video: video, p_label: b.label || '', p_raw: String(b.url || '') });
  }],
  ['PATCH', /^\/api\/gestor\/library\/(\d+)$/, ([id], b) => rpc('nx_library_rename', { p_token: session.get(), p_id: Number(id), p_label: b.label })],
  ['DELETE', /^\/api\/gestor\/library\/(\d+)$/, async ([id]) => cleanup(await rpc('nx_library_delete', { p_token: session.get(), p_id: Number(id) }))],
  ['DELETE', /^\/api\/gestor\/panels\/(\d+)\/slides$/, async ([id], _b, q) => cleanup(await rpc('nx_gestor_slides_clear', { p_token: session.get(), p_panel: Number(id), p_purge: q.get('purge') === '1' }))],
  ['DELETE', /^\/api\/gestor\/slides$/, async (_p, _b, q) => cleanup(await rpc('nx_gestor_slides_clear', { p_token: session.get(), p_panel: null, p_purge: q.get('purge') === '1' }))],
  ['GET', /^\/api\/gestor\/logs$/, (_p, _b, q) => rpc('nx_gestor_logs', { p_token: session.get(), p_panel: q.get('panel') || 'todos', p_before: num(q.get('before')), p_limit: num(q.get('limit')) || 100 })],
  ['POST', /^\/api\/gestor\/messages$/, (_p, b) => rpc('nx_gestor_messages_send', { p_token: session.get(), p_text: b.text, p_targets: b.panelIds === 'all' ? 'all' : (b.panelIds || []) })],
  ['DELETE', /^\/api\/gestor\/panels\/(\d+)\/tv-alert$/, ([id]) => rpc('nx_panel_cmd', { p_token: session.get(), p_panel: Number(id), p_event: 'tvalert:clear', p_msg: {} })],
  ['POST', /^\/api\/gestor\/panels\/(\d+)\/timer$/, async ([id], b) => {
    await rpc('nx_panel_cmd', { p_token: session.get(), p_panel: Number(id), p_event: 'timer', p_msg: { action: String(b.action || '') } });
    return (await rpc('nx_panel_snapshot', { p_token: session.get(), p_panel: Number(id) })).timer;
  }],
  ['GET', /^\/api\/gestor\/branding$/, async () => withLogo(await rpc('nx_branding'))],
  ['DELETE', /^\/api\/gestor\/logo$/, async () => withLogo(cleanup(await rpc('nx_gestor_logo', { p_token: session.get(), p_path: null })))],
  ['POST', /^\/api\/gestor\/me\/password$/, (_p, b) => rpc('nx_gestor_my_password', { p_token: session.get(), p_current: b.current || '', p_password: b.password || '' })],

  // ---------- Painel (professor, ou gestor com o painel indicado) ----------
  ['DELETE', /^\/api\/painel\/slides$/, (_p, _b, _q, panel) => rpc('nx_panel_delete_all', { p_token: session.get(), p_panel: panel })],
  ['PATCH', /^\/api\/painel\/slides\/(\d+)$/, ([id], b, _q, panel) => rpc('nx_panel_notes', { p_token: session.get(), p_panel: panel, p_slide: Number(id), p_notes: b.notes ?? '' })],
  ['POST', /^\/api\/painel\/slides\/(\d+)\/move$/, ([id], b, _q, panel) => rpc('nx_panel_move', { p_token: session.get(), p_panel: panel, p_slide: Number(id), p_after: num(b.afterId) })],
  ['DELETE', /^\/api\/painel\/slides\/(\d+)$/, ([id], _b, _q, panel) => rpc('nx_panel_delete_slide', { p_token: session.get(), p_panel: panel, p_slide: Number(id) })],
  ['POST', /^\/api\/painel\/library\/(\d+)\/insert$/, ([id], b, _q, panel) => rpc('nx_library_insert', {
    p_token: session.get(), p_panel: panel, p_id: Number(id), p_mode: b.mode || 'end', p_target: num(b.target) })],
  ['POST', /^\/api\/painel\/video-link$/, (_p, b, _q, panel) => {
    const video = parseVideoLink(b.url);
    if (!video) throw new Error(LINK_ERROR);
    return rpc('nx_panel_video_link', { p_token: session.get(), p_panel: panel, p_video: video, p_mode: b.mode || 'end', p_target: num(b.target), p_raw: String(b.url) });
  }],
  ['POST', /^\/api\/painel\/pair$/, async () => {
    const r = await rpc('nx_pair_create', { p_token: session.get() });
    return { token: r.code, lan: [], expiresInSec: r.expiresInSec };
  }],
];

/** Atende um pedido no formato antigo ("GET /api/..."). */
export async function handle(method, path, body, headers = {}) {
  const url = new URL(path, location.href);
  const panel = headers['X-Painel'] ? Number(headers['X-Painel']) : null;
  for (const [m, re, fn] of ROUTES) {
    if (m !== method) continue;
    const match = url.pathname.replace(/^.*?(\/api\/)/, '/api/').match(re);
    if (match) return fn(match.slice(1), body || {}, url.searchParams, panel);
  }
  throw new Error('Endereço não encontrado.');
}

/** Envios de arquivos ("/api/painel/upload?mode=..&target=.." ou "/api/gestor/library"). */
export function upload(path, files, onProgress, headers = {}) {
  const url = new URL(path, location.href);
  const panel = headers['X-Painel'] ? Number(headers['X-Painel']) : null;
  if (/\/api\/gestor\/library$/.test(url.pathname)) return uploadFiles({ library: true, files, onProgress });
  return uploadFiles({
    panelId: panel, files, onProgress,
    placement: { mode: url.searchParams.get('mode') || 'end', target: num(url.searchParams.get('target')) },
  });
}
