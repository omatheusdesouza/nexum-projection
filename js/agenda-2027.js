// Agenda de Cursos e Eventos 2027 (Excelência Educação).
// O gestor importa uma vez: cada item vira uma sala com datas e programação padrão.
// Depois tudo continua editável (nome, datas, login, senha e programação).
import { api, h, toast, openModal } from './ui.js';

export const AGENDA_2027 = [
  // Grandes eventos (3 dias)
  { name: 'CONTRIB – Congresso de Fiscalização e Arrecadação Tributária Municipal', who: 'Grande evento', login: 'contrib-2027', days: ['2027-03-17', '2027-03-18', '2027-03-19'] },
  { name: 'Seminário Estatais – Excelência nas Contratações das Estatais', who: 'Grande evento · Brasília/DF', login: 'estatais-2027', days: ['2027-05-05', '2027-05-06', '2027-05-07'] },
  { name: 'CONEX – Congresso de Excelência em Contratações Públicas', who: 'Grande evento', login: 'conex-2027', days: ['2027-08-25', '2027-08-26', '2027-08-27'] },
  { name: 'Seminário de Obras Públicas – Contratação de Obras e Serviços de Engenharia', who: 'Grande evento', login: 'seminario-obras-2027', days: ['2027-11-10', '2027-11-11', '2027-11-12'] },
  // Cursos (Goiânia/GO)
  { name: 'Masterclass: Licitações Eletrônicas e Inovações do SICX para Empresários', who: 'Saulo David', login: 'fev-sicx', days: ['2027-02-01', '2027-02-02'] },
  { name: 'Oficina: PCA e Centralização das Compras no Âmbito Municipal', who: 'Deyse Lucidy', login: 'fev-pca', days: ['2027-02-18', '2027-02-19'] },
  { name: 'Instrução da Fase Preparatória das Contratações com Inteligência Artificial', who: 'Abimael Torcate', login: 'fev-fase-preparatoria', days: ['2027-02-25', '2027-02-26'] },
  { name: 'Masterclass: Impactos da Reforma Tributária nas Contratações Públicas', who: 'Lindineide e Karine Machado', login: 'mar-reforma-tributaria', days: ['2027-03-08', '2027-03-09', '2027-03-10'] },
  { name: 'Masterclass: Contratações Diretas', who: 'Ícaro Bitar', login: 'mar-contratacoes-diretas', days: ['2027-03-11', '2027-03-12'] },
  { name: 'Novas Contratações Eletrônicas: Credenciamento, Marketplace e SICX', who: 'Evaldo Ramos', login: 'abr-credenciamento', days: ['2027-04-01', '2027-04-02'] },
  { name: 'Evento: Conselhos de Classe', who: 'Saulo David e Rafael', login: 'abr-conselhos', days: ['2027-04-05', '2027-04-06'] },
  { name: 'Imersão: Regulamentação da Lei nº 14.133/2021', who: 'Vitor Amorim', login: 'abr-regulamentacao', days: ['2027-04-28', '2027-04-29'] },
  { name: 'Excelência na Contratação de Obras Públicas e Serviços de Engenharia', who: 'Rafael Jardim', login: 'mai-obras', days: ['2027-05-10', '2027-05-11'] },
  { name: 'Masterclass: Formação e Atualização de Pregoeiros e Equipes com IA', who: 'Nádia Dal Agnol', login: 'mai-pregoeiros', days: ['2027-05-20', '2027-05-21'] },
  { name: 'Gestão e Fiscalização de Contratos com Ênfase na Aplicação de Sanções', who: 'Vivi Mafissoni', login: 'jun-sancoes', days: ['2027-06-17', '2027-06-18'] },
  { name: 'Acessibilidade Aplicada', who: 'Eduardo Ronchetti', login: 'jul-acessibilidade', days: ['2027-07-08', '2027-07-09'] },
  { name: 'Pesquisa de Preços nas Contratações Públicas', who: 'Abimael Torcate', login: 'set-pesquisa-precos', days: ['2027-09-16', '2027-09-17'] },
  { name: 'Assessoria Jurídica nas Contratações Públicas com Inteligência Artificial', who: 'Luiz Cláudio Chaves', login: 'set-assessoria-juridica', days: ['2027-09-29', '2027-09-30', '2027-10-01'] },
  { name: 'Masterclass 360°: Formação de Pregoeiro, Equipe de Apoio + Contratação Direta', who: 'Saulo David', login: 'out-masterclass-360', days: ['2027-10-14', '2027-10-15'] },
  { name: 'Gestão e Fiscalização de Contratos com Ferramentas de Inteligência Artificial', who: 'Gustavo Tato', login: 'nov-fiscalizacao-ia', days: ['2027-11-25', '2027-11-26'] },
  { name: 'Reforma Tributária nas Contratações Públicas: Fase Preparatória e Contrato', who: 'Evaldo Ramos', login: 'dez-reforma-tributaria', days: ['2027-12-02', '2027-12-03'] },
].sort((a, b) => a.days[0].localeCompare(b.days[0]));

/** Programação padrão de um dia: check-in 07:30, curso 08:00, coffees, almoço 12–13 e fim às 17:00. */
function dayMoments(day) {
  const rows = [
    ['checkin', 'Check-in', '07:30', 30, true],
    ['palestra', 'Curso', '08:00', 90, false],
    ['coffee', 'Coffee break', '09:30', 30, true],
    ['palestra', 'Curso', '10:00', 120, false],
    ['almoco', 'Almoço', '12:00', 60, true],
    ['palestra', 'Curso', '13:00', 150, false],
    ['coffee', 'Coffee da tarde', '15:30', 30, true],
    ['palestra', 'Curso', '16:00', 60, false],
  ];
  return rows.map(([kind, title, start, durationMin, music]) => ({ day, kind, title, start, durationMin, music }));
}

/** Senha provisória forte; o gestor define a senha real em "Trocar senha" antes do curso. */
function tempPassword() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return 'Nx-' + Array.from(a, (b) => 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 54]).join('');
}

const fmt = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

/** Itens da agenda que ainda não têm sala (mesmo login ou mesmo nome com a mesma 1ª data). */
export function missingFromAgenda(panels) {
  return AGENDA_2027.filter((it) => !panels.some((p) =>
    p.username === it.login || (p.name === it.name && (p.courseDays || [])[0] === it.days[0])));
}

export function importAgendaDialog(panels, onDone) {
  const missing = missingFromAgenda(panels);
  const status = h('span', { class: 'muted' });
  const go = h('button', { class: 'btn btn-primary', type: 'button', text: 'Criar salas' });
  const m = openModal({ title: 'Importar agenda 2027', wide: true, footer: missing.length ? [status, go] : [] });
  const body = m.body;
  if (!missing.length) {
    body.append(h('p', { text: 'Todas as salas da agenda 2027 já foram criadas.' }));
    return;
  }
  const checks = missing.map((it) => {
    const cb = h('input', { type: 'checkbox', checked: true });
    const row = h('label', { class: 'agenda-row' }, cb,
      h('span', { class: 'agenda-date', text: it.days.map(fmt).join(', ') }),
      h('span', { class: 'agenda-name' }, h('strong', { text: it.name }), h('small', { text: `${it.who} · login: ${it.login}` })));
    return { it, cb, row };
  });
  body.append(
    h('p', { text: `Cria ${missing.length} sala(s) com as datas da agenda e a programação padrão (check-in 07:30, almoço 12h–13h, término 17h). Depois você pode mudar tudo: nome, datas, login e programação.` }),
    h('p', { class: 'muted', text: 'Cada sala recebe uma senha provisória. Antes do curso, use "Trocar senha" no menu ⋮ da sala para definir a senha do professor.' }),
    h('div', { class: 'agenda-list' }, ...checks.map((c) => c.row)));
  go.addEventListener('click', async () => {
    const chosen = checks.filter((c) => c.cb.checked);
    if (!chosen.length) { toast('Marque pelo menos um curso.', 'error'); return; }
    go.disabled = true;
    let done = 0; const fails = [];
    for (const { it } of chosen) {
      status.textContent = `Criando ${done + 1} de ${chosen.length}…`;
      try {
        const p = await api('/api/gestor/panels', { method: 'POST', body: { name: it.name, username: it.login, password: tempPassword() } });
        await api(`/api/gestor/panels/${p.id}`, { method: 'PATCH', body: { courseDays: it.days } });
        await api(`/api/gestor/panels/${p.id}/moments`, { method: 'PUT', body: { moments: it.days.flatMap((_, i) => dayMoments(i + 1)) } });
        done++;
      } catch (err) {
        fails.push(`${it.name}: ${err.message}`);
      }
    }
    m.close();
    if (fails.length) toast(`${done} sala(s) criada(s). Não deu certo: ${fails.join(' · ')}`, 'error');
    else toast(`${done} sala(s) criada(s) com as datas da agenda.`, 'ok');
    onDone();
  });
}
