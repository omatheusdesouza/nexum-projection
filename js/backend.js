// Conexão com o Supabase: sessão, chamadas ao banco, arquivos e o PDF final.
// Substitui o servidor da versão anterior: as regras de acesso ficam nas funções do banco (supabase/instalar.sql).
import { createClient, PDFDocument, StandardFonts, rgb } from '../vendor/libs.mjs';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const configured = /^https?:\/\//.test(SUPABASE_URL) && !SUPABASE_KEY.startsWith('COLE_');
export const sb = configured
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false }, realtime: { params: { eventsPerSecond: 40 } } })
  : null;

const BUCKET = 'nexum';
const MAX_SIZE = 50 * 1024 * 1024;

// ---------- Sessão (guardada neste navegador) ----------
const KEY = 'nexum-sessao';
export const session = {
  get: () => localStorage.getItem(KEY),
  set: (t) => localStorage.setItem(KEY, t),
  clear: () => localStorage.removeItem(KEY),
};

/** Erro com o código do banco (NX401 = sessão encerrada, NX403 = sem permissão...). */
export class ApiError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** Chama uma função do banco. */
export async function rpc(fn, args = {}) {
  if (!sb) throw new ApiError('O site ainda não foi ligado ao Supabase (veja js/config.js).', 'NXCFG');
  let res;
  try {
    res = await sb.rpc(fn, args);
  } catch {
    throw new ApiError('Sem conexão com o servidor. Verifique a internet e tente de novo.', 'NXNET');
  }
  if (res.error) {
    const msg = res.error.message || '';
    if (/Failed to fetch|NetworkError|fetch failed/i.test(msg)) throw new ApiError('Sem conexão com o servidor. Verifique a internet e tente de novo.', 'NXNET');
    throw new ApiError(msg || 'Ocorreu um erro. Tente novamente.', res.error.code);
  }
  const d = res.data;
  if (d && typeof d === 'object' && !Array.isArray(d) && d.error && d.code) throw new ApiError(d.error, d.code);
  return d;
}

/** Leva para a tela de entrada quando a sessão acabou. */
export function goLogin() {
  session.clear();
  if (!/index\.html$|\/$/.test(location.pathname)) location.href = 'index.html';
}

// ---------- Arquivos (Supabase Storage, pasta pública com nomes sorteados) ----------
export const fileUrl = (path) => (path ? `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${String(path).split('/').map(encodeURIComponent).join('/')}` : '');

export async function removeFiles(paths) {
  if (!sb || !paths || !paths.length) return;
  try { await sb.storage.from(BUCKET).remove(paths); } catch { /* fica para a próxima limpeza */ }
}

const KINDS = { pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', mp4: 'video', webm: 'video', mov: 'video', m4v: 'video' };
const MIMES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4' };
const extOf = (name) => (String(name).match(/\.([a-z0-9]{2,5})$/i) || [])[1]?.toLowerCase() || '';

let pdfjs = null;
async function pdfPages(file) {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/build/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/build/pdf.worker.min.mjs', import.meta.url).href;
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = doc.numPages;
  doc.destroy();
  return n;
}

/** Confere os arquivos escolhidos antes de enviar. */
async function prepare(files) {
  const items = [];
  for (const f of files) {
    const ext = extOf(f.name);
    if (ext === 'ppt' || ext === 'pptx') {
      throw new ApiError(`"${f.name}" é PowerPoint. Nesta versão online, abra no PowerPoint, use "Arquivo › Exportar › PDF" e envie o PDF.`, 'NX400');
    }
    const kind = KINDS[ext];
    if (!kind) throw new ApiError(`O arquivo "${f.name}" não está num formato aceito (PDF, imagem ou vídeo MP4/WEBM/MOV).`, 'NX400');
    if (f.size > MAX_SIZE) throw new ApiError(`"${f.name}" passa do limite de 50 MB. Para vídeos maiores, use um link do YouTube ou do Vimeo.`, 'NX400');
    const item = { file: f, name: f.name, kind, mime: f.type || MIMES[ext], size: f.size, pages: 1 };
    if (kind === 'pdf') {
      try { item.pages = await pdfPages(f); } catch { throw new ApiError(`Não foi possível abrir "${f.name}". Ele pode estar protegido por senha ou corrompido.`, 'NX400'); }
      if (!item.pages) throw new ApiError(`"${f.name}" não tem páginas.`, 'NX400');
    }
    items.push(item);
  }
  return items;
}

/** Envia um arquivo ao Storage com progresso (onBytes recebe os bytes enviados). */
function putObject(path, file, mime, onBytes) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    xhr.setRequestHeader('apikey', SUPABASE_KEY);
    xhr.setRequestHeader('Authorization', `Bearer ${SUPABASE_KEY}`);
    xhr.setRequestHeader('Content-Type', mime || 'application/octet-stream');
    xhr.setRequestHeader('cache-control', 'max-age=31536000');
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onBytes(e.loaded); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(`Não foi possível enviar "${file.name}" (${xhr.status}).`, 'NX400')));
    xhr.onerror = () => reject(new ApiError('A conexão caiu durante o envio. Tente de novo.', 'NXNET'));
    xhr.send(file);
  });
}

/**
 * Envia arquivos: para um painel (panelId, placement) ou para o repositório (panelId = null).
 * onProgress recebe de 0 a 1.
 */
export async function uploadFiles({ panelId, library, placement, files, onProgress }) {
  const token = session.get();
  const items = await prepare(files);
  const tickets = await rpc('nx_upload_tickets', {
    p_token: token, p_panel: library ? null : panelId ?? null, p_files: items.map((i) => ({ name: i.name, size: i.size })), p_logo: false,
  });
  const total = items.reduce((n, i) => n + i.size, 0) || 1;
  const done = new Array(items.length).fill(0);
  for (let k = 0; k < items.length; k++) {
    items[k].path = tickets[k].path;
    await putObject(items[k].path, items[k].file, items[k].mime, (b) => {
      done[k] = b;
      if (onProgress) onProgress(done.reduce((a, x) => a + x, 0) / total);
    });
    done[k] = items[k].size;
  }
  if (onProgress) onProgress(1);
  const payload = items.map(({ name, path, mime, size, kind, pages }) => ({ name, path, mime, size, kind, pages }));
  if (library) return rpc('nx_library_add', { p_token: token, p_items: payload });
  return rpc('nx_panel_add_files', {
    p_token: token, p_panel: panelId ?? null, p_items: payload,
    p_mode: placement.mode || 'end', p_target: placement.target ?? null,
  });
}

/** Logo da tela de espera. */
export async function uploadLogo(file) {
  const ext = extOf(file.name);
  if (KINDS[ext] !== 'image') throw new ApiError('Envie o logo como imagem PNG, JPG, GIF ou WEBP.', 'NX400');
  if (file.size > 10 * 1024 * 1024) throw new ApiError('O logo pode ter no máximo 10 MB.', 'NX400');
  const token = session.get();
  const [t] = await rpc('nx_upload_tickets', { p_token: token, p_panel: null, p_files: [{ name: file.name, size: file.size }], p_logo: true });
  await putObject(t.path, file, file.type || MIMES[ext], () => {});
  const r = await rpc('nx_gestor_logo', { p_token: token, p_path: t.path });
  removeFiles(r.paths);
  return { logo: fileUrl(r.logo) };
}

// ---------- Apresentação final em PDF (montada no navegador) ----------

const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const safeText = (s) => [...String(s || '')].map((c) => (c.charCodeAt(0) < 256 || WIN_ANSI_EXTRA.has(c) ? c : '?')).join('');

function wrap(text, font, size, maxWidth) {
  const lines = [];
  for (const para of safeText(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const test = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) > maxWidth && line) { lines.push(line); line = word; } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

function infoPage(doc, fonts, title, lines) {
  const W = 960;
  const H = 540;
  const page = doc.addPage([W, H]);
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(0.08, 0.09, 0.12) });
  page.drawText(safeText(title), { x: 60, y: H - 120, size: 34, font: fonts.bold, color: rgb(1, 1, 1) });
  let y = H - 175;
  for (const raw of lines) {
    for (const line of wrap(raw, fonts.regular, 20, W - 120)) {
      page.drawText(line, { x: 60, y, size: 20, font: fonts.regular, color: rgb(0.78, 0.8, 0.85) });
      y -= 30;
    }
  }
}

/** Converte qualquer imagem (inclusive GIF e WEBP) em PNG pelo navegador. */
async function imageAsPng(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const out = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await out.arrayBuffer());
}

export async function exportPanelPdf(panelId) {
  const data = await rpc('nx_gestor_export_data', { p_token: session.get(), p_panel: panelId });
  const doc = await PDFDocument.create();
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const sources = new Map();
  const bytesOf = async (s) => new Uint8Array(await (await fetch(fileUrl(s.fileKey))).arrayBuffer());
  for (const s of data.slides) {
    try {
      if (s.type === 'pdf') {
        if (!sources.has(s.fileKey)) sources.set(s.fileKey, await PDFDocument.load(await bytesOf(s), { ignoreEncryption: true }));
        const [p] = await doc.copyPages(sources.get(s.fileKey), [s.page - 1]);
        doc.addPage(p);
      } else if (s.type === 'image') {
        let bytes = await bytesOf(s);
        let img;
        if (s.mime === 'image/jpeg') img = await doc.embedJpg(bytes);
        else { if (s.mime !== 'image/png') bytes = await imageAsPng(bytes, s.mime); img = await doc.embedPng(bytes); }
        const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
        const page = doc.addPage([img.width * scale, img.height * scale]);
        page.drawImage(img, { x: 0, y: 0, width: img.width * scale, height: img.height * scale });
      } else if (s.type === 'youtube') {
        infoPage(doc, fonts, 'Vídeo do YouTube', [`https://www.youtube.com/watch?v=${s.url}`]);
      } else if (s.type === 'vimeo') {
        const [id, hash] = String(s.url).split('?h=');
        infoPage(doc, fonts, 'Vídeo do Vimeo', [hash ? `https://vimeo.com/${id}/${hash}` : `https://vimeo.com/${id}`]);
      } else if (s.type === 'videourl') {
        infoPage(doc, fonts, 'Vídeo', [s.url]);
      } else if (s.type === 'video') {
        infoPage(doc, fonts, 'Vídeo', [`Arquivo: ${s.name || s.label || 'vídeo'}`, 'O vídeo foi exibido na apresentação, mas não pode ser incluído no PDF.']);
      }
    } catch {
      infoPage(doc, fonts, 'Slide não incluído', [`Não foi possível incluir este slide (${s.name || s.type}).`]);
    }
  }
  if (!data.slides.length) infoPage(doc, fonts, 'Apresentação vazia', ['Este painel não tem slides.']);
  const blob = new Blob([await doc.save()], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(data.name || 'apresentacao').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'apresentacao'}.pdf`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30e3);
}
