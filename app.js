import {validateSlots, weekView} from './week.js';
let showPending = false;
let planSearch = '', planMode = 'all';
import { calculateGrades } from './grades.js';
import { planEligibility, reconcilePlan } from './planning.js';
import { courseHistory, readHistoryPdf } from './history-import.js';
import { validateProfile, nextSemesters } from './profile.js';
import { setupPage, sharedHome, sharedHistory } from './views.js?v=6';

const STORAGE_KEY = 'meu-percurso-publico-v2';
let PLAN_SEMESTERS = [];
const STATUS = { completed: 'Concluída', exempt: 'Dispensada', enrolled: 'Cursando', pending: 'Pendente', optional: 'Opção curricular' };
const VIEW_NAMES = { inicio:'Visão geral', notas:'Minhas notas', curso:'Meu curso', semestre: 'Meu semestre', matriz: 'Minha matriz', planejamento: 'Próximos semestres', historico:'Histórico', agenda:'Agenda', simular:'Simuladores', assistente:'Assistente',conta:'Conta',mais:'Mais',fluxo:'Fluxograma',gestao:'Coordenação' };
const app = document.querySelector('#app');
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const decimal = value => Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
let data;
let baseData,portal='';
let draftProfile = null;
let draftWarnings = [];
let importedHistory = false;
let importBusy = false;
let historySearch = '';
const openHistorySemesters = new Set();
let catalog;
let state;
let currentView;
let toastTimer;
let planAdjustments = [];

function emptyState() {
  return { version: 2, program:blankProgram(), profile: null, statuses: {}, assessments: {}, targets: {}, plan: {}, slots: [], extra: extras() };
}

function validateState(candidate) {
  if (!candidate || candidate.version !== 2) throw new Error('Este arquivo não é um backup compatível.');
  const result = emptyState();
  result.program=candidate.program===undefined?epProgram():safeProgram(candidate.program);
  const source=programData(result.program);
  const catalog=new Map([...source.courses,...source.extraCatalog].map(c=>[c.code,c]));
  result.extra=checkExtras(candidate.extra,catalog);
  result.profile = validateProfile(candidate.profile);
  const known=new Set([...catalog.keys(),...(result.profile?.history||[]).map(c=>c.code)]);
  result.excluded=[...new Set((candidate.excluded||[]).filter(k=>known.has(k)))];
  if(result.profile && result.profile.categories.length!==source.categories.length)throw Error('Requisitos incompatíveis com o curso.');
  result.slots = validateSlots(candidate.slots,catalog);
  for (const [code, status] of Object.entries(candidate.statuses || {})) {
    if (!catalog.has(code) || typeof status!=="string" || !Object.hasOwn(STATUS, status)) throw new Error('O backup contém uma situação de disciplina inválida.');
    result.statuses[code] = status;
  }
  for (const [code, rows] of Object.entries(candidate.assessments || {})) {
    if(!catalog.has(code))throw Error('Disciplina inexistente.');
    result.assessments[code]=validateRows(rows);
  }
  result.archive=validateArchive(candidate.archive);
  for (const [code, target] of Object.entries(candidate.targets || {})) {
    if (!catalog.has(code) || typeof target !== 'number' || !Number.isFinite(target) || target < 0 || target > 10) throw new Error('Meta inválida no backup.');
    result.targets[code] = target;
  }
  for (const [code, semester] of Object.entries(candidate.plan || {})) {
    if (!catalog.has(code) || typeof semester!=="string" || !/^20\d{2}\.[12]$/.test(semester)) throw new Error('Semestre inválido no backup.');
    result.plan[code] = semester;
  }
  return result;
}

function save() {
  repairPlan();
  if(preview)return;
  try {
    if(user) {syncState(); return;}
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    document.querySelector('#save-status').textContent = 'Salvo neste navegador';
  } catch {
    document.querySelector('#save-status').textContent = 'Salvamento indisponível · baixe um backup';
    toast('O navegador não conseguiu salvar. Baixe um backup para guardar as alterações.');
  }
}

function plannerContext() {
  return {
    courses: Object.fromEntries([...catalog.keys()].map(code => [code, effectiveCourse(code)])),
    prerequisites: data.prerequisites,
    plan: state.plan,
    currentSemester: data.currentSemester,
    currentEnrollments: new Set(currentCourses().map(course => course.code)),
  };
}

function repairPlan() {
  if(!Object.keys(state.plan).length)return false;
  const result = reconcilePlan(state.plan, plannerContext());
  state.plan = result.plan;
  planAdjustments = [...new Set([...planAdjustments, ...result.removed])];
  return result.removed.length > 0;
}

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.style.display = 'none'; }, 4500);
}

function effectiveCourse(code) {
  const course = catalog.get(code);
  return { ...course, status: state.statuses[code] || course.status || 'optional' };
}

function mandatoryCourses() {
  return data.courses.map(course => effectiveCourse(course.code));
}

function currentCourses() {
  return [...catalog.keys()].map(effectiveCourse).filter(course => course.status === 'enrolled' &&
    (state.statuses[course.code] === 'enrolled' || course.semester === data.currentSemester));
}

function pendingCourses() {
  return mandatoryCourses().filter(course => course.status === 'pending');
}

function pill(status) {
  return `<span class="pill ${escape(status)}">${escape(STATUS[status])}</span>`;
}

function pageHeading(title, description, action = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${labelProgram(state.program)}</div><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}

function courseCard(course, compact = false) {
  return `<button class="course-card ${course.status}" data-open-course="${escape(course.code)}"><div class="card-meta"><span>${escape(course.code)}</span><span>${trackLabel(course.period)}</span></div><h3>${escape(course.name)}</h3><div class="card-bottom">${compact ? pill(course.status) : `<span>${course.hours ? `${course.hours}h` : 'CH a conferir'} · ${escape(STATUS[course.status])}</span>`}<span class="arrow" aria-hidden="true">↗︎</span></div></button>`;
}

function requirements() {
  if(!data.categories.length)return '<p class="muted">Cadastre os requisitos de horas no perfil para acompanhar cada categoria.</p>'+link('perfil','Configurar requisitos');
  return data.categories.map(category => {
    const known = category.completed !== null;
    const progress = known ? Math.min(100, category.completed / category.required * 100) : 0;
    const description = known ? `${number(category.completed)} / ${category.required}h · faltam ${number(Math.max(0, category.required - category.completed))}h` : `Exigência ${category.required}h · preencha as horas cumpridas`;
    return `<div class="requirement"><div class="requirement-label"><span>${escape(category.name)}</span><span>${description}</span></div><div class="track"><div style="width:${progress}%"></div></div></div>`;
  }).join('');
}


function home() {
  const finished = mandatoryCourses().filter(course => ['completed', 'exempt'].includes(course.status)).length;
  return sharedHome({ data, state, pending: pendingCourses(), current: currentCourses(), finished,
    heading: pageHeading, card: courseCard, requirements, escape, number, decimal });
}


function assessmentsFor(code) {
  return state.assessments[code] || [{ name: 'Prova 1', grade: '', weight: 1 }, { name: 'Prova 2', grade: '', weight: 1 }];
}

function refreshWeek() {
  document.querySelector('#week').innerHTML = weekPanel(termSubjects());
}
function semesterView(){
 const courses=listMode==='report'?termSubjects():[];
 return pageHeading('Meu semestre','Horários e faltas de '+data.currentSemester+' · As notas finais ficam no histórico.', '<button class="button" id="select-courses">Ajustar semestre</button>')+
 '<div class="tabs">'+link('notas','Ver e lançar notas')+(!state.program.preset?'<button data-book="add" class="button">+ Matéria</button>':'')+'</div>'+
 (data.history.length?semesterReport():'')+
 '<div id="week">'+weekPanel(courses)+'</div>'+(!courses.length&&!data.history.length?'<div class="empty">Adicione uma matéria ou importe seu histórico.</div>':'');
}

function matrixView() {
  return `${pageHeading('Sua matriz, por inteiro.', 'Disciplinas cadastradas por período e situação.')}<div class="toolbar"><input id="matrix-search" type="search" placeholder="Buscar disciplina ou código" aria-label="Buscar na matriz"><select id="matrix-filter" aria-label="Filtrar situação"><option value="all">Todas as situações</option>${['pending', 'enrolled', 'completed', 'exempt'].map(status => `<option value="${status}">${STATUS[status]}</option>`).join('')}</select></div><div class="legend" style="color:#66745f;margin-bottom:20px">${['completed', 'exempt', 'enrolled', 'pending'].map(pill).join('')}</div><div class="matrix-scroll"><div class="matrix-board" id="matrix-board">${matrixColumns()}</div></div><p class="source-note">Clique em uma matéria para conferir os dados e ajustar a situação.</p>`;
}

function normalize(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function matrixColumns(search = '', filter = 'all') {
  const courses = mandatoryCourses().filter(course => normalize(course.name + course.code).includes(normalize(search)) && (filter === 'all' || course.status === filter));
  return [...new Set(courses.map(c=>c.period))].sort((a,b)=>(a||99)-(b||99)).map(period => {
    const periodCourses = courses.filter(course => course.period === period);
    if (!periodCourses.length) return '';
    const hasPending = periodCourses.some(course => ['pending', 'enrolled'].includes(course.status));
    return `<details class="matrix-column" ${search || filter !== 'all' || hasPending || period<=1 ? 'open' : ''}><summary>${trackLabel(period)} <span>${periodCourses.length} ${periodCourses.length===1?"disciplina":"disciplinas"}</span></summary><div class="matrix-period-cards">${periodCourses.map(course => courseCard(course, true)).join('')}</div></details>`;
  }).join('') || '<p class="empty">Nenhuma disciplina encontrada. Revise os filtros.</p>';
}

function prerequisiteMessage(course) {
  const prerequisites = data.prerequisites[course.code];
  if (!prerequisites) return 'Pré-requisitos a conferir na estrutura oficial.';
  if (!prerequisites.length) return 'Sem pré-requisitos indicados no fluxograma.';
  return `Pré-requisitos do fluxograma · ${prerequisites.map(code => {
    const prerequisite = effectiveCourse(code);
    return `${prerequisite.name} (${STATUS[prerequisite.status].toLowerCase()})`;
  }).join(', ')}.`;
}

function planItem(course) {
  const assigned = state.plan[course.code] || '';
  const context = plannerContext();
  const options = PLAN_SEMESTERS.map(semester => ({ semester, ...planEligibility(course.code, semester, context) }));
  const blocked = options.every(option => !option.allowed);
  const blockedCodes = options.find(option => !option.allowed)?.blockers || [];
  const conditional = assigned ? planEligibility(course.code, assigned, context).conditional : [];
  const explanation = blocked ? `Bloqueada. Conclua ou planeje antes ${blockedCodes.map(code => effectiveCourse(code).name).join(', ')}.` :
    conditional.length ? `Condicionada à aprovação anterior em ${conditional.map(code => effectiveCourse(code).name).join(', ')}.` : '';
  return `<article class="plan-item ${blocked ? 'plan-blocked' : ''}"><h3>${state.program.preset && course.code === 'TEP0042' ? 'TCC II - ' : ''}${escape(course.name)}</h3><small>${escape(course.code)} · ${course.hours}h</small><p>${escape(prerequisiteMessage(course))}</p>${explanation ? `<p class="plan-explanation">${escape(explanation)}</p>` : ''}<select data-plan="${course.code}" aria-label="Semestre planejado para ${escape(course.name)}" ${blocked ? 'disabled' : ''}><option value="">${blocked ? 'Pré-requisito pendente' : 'A organizar'}</option>${options.map(option => `<option value="${option.semester}" ${assigned === option.semester ? 'selected' : ''} ${option.allowed ? '' : 'disabled'}>${option.semester}${option.allowed ? (option.conditional.length ? ' · condicionada à aprovação' : '') : ' · bloqueado'}</option>`).join('')}</select></article>`;
}

function planView() {
  const pending = pendingCourses();
  const unassigned = pending.filter(course => !state.plan[course.code]);
  return `${pageHeading('Planejamento semestral', 'Organize suas disciplinas para os próximos semestres.', '<button class="button primary" id="print-plan">Imprimir ou salvar PDF</button>')}<div class="notice"><span aria-hidden="true">ⓘ</span><span>O planejamento considera a aprovação nas matérias que você cursa em ${escape(data.currentSemester)}. Elas liberam as dependentes a partir do semestre seguinte. As matérias planejadas também liberam suas dependentes em semestres posteriores, conforme o fluxograma. Todas essas previsões ficam condicionadas à aprovação. Confira a oferta de turmas no portal.</span></div>${planAdjustments.length ? `<div class="notice"><span>Voltaram para “A organizar” após conferir situações e pré-requisitos · ${planAdjustments.map(code => escape(effectiveCourse(code).name)).join(', ')}.</span></div>` : ''}<p class="plan-total">${pending.length-unassigned.length} de ${pending.length} pendentes alocadas · ${pending.reduce((n,c)=>n+(state.plan[c.code]?c.hours:0),0)}h planejadas</p><div class="plan-grid">${PLAN_SEMESTERS.map(semester => {
    const courses = pending.filter(course => state.plan[course.code] === semester);
    return `<section class="plan-column"><h2>${semester}</h2><p>${courses.length} ${courses.length===1?"disciplina":"disciplinas"} · ${courses.reduce((sum, course) => sum + course.hours, 0)}h planejadas</p>${courses.length ? courses.map(planItem).join('') : '<div class="empty">Escolha o semestre nas matérias abaixo.</div>'}</section>`;
  }).join('')}</div><section class="unassigned"><div class="section-head"><h2>A organizar <span id="plan-count" class="count">${unassigned.length}</span></h2></div>
    <div class="toolbar"><input type="search" id="plan-search" value="${escape(planSearch)}" aria-label="Buscar matéria a organizar" placeholder="Buscar disciplina ou código"><select id="plan-mode" aria-label="Filtrar por pré-requisito"><option value="all">Todas as pendentes</option><option value="available">Posso planejar</option><option value="blocked">Com bloqueio</option></select></div>
    <div class="cards">${unassigned.map(planItem).join('')}</div><p id="plan-empty" class="empty" hidden>Nenhuma matéria encontrada com esses filtros.</p></section>${!pending.length ? '<div class="empty">Seu acompanhamento está sem disciplinas pendentes.</div>' : ''}`;
}

function historyView() {
  return sharedHistory({ data, heading: pageHeading, rows: historyRows, number, decimal });
}

function showHistoryRecord(index) {
  const row = state.profile?.history[index];
  if (!row) return;
  const selected = row.status === 'exempt' ? (row.grade === null ? 'exempt-empty' : 'exempt-grade') : row.status;
  const options = [['completed', 'Aprovada com nota'], ['exempt-grade', 'Dispensada com nota'], ['exempt-empty', 'Dispensada sem nota'], ['enrolled', 'Cursando'], ['pending', 'Pendente / reprovada']];
  document.querySelector('#dialog-content').innerHTML = `<div class="dialog-head"><div><div class="eyebrow">${escape(row.code)} · ${escape(row.semester)}</div><h2 id="dialog-title">${escape(row.name)}</h2></div><button class="icon-button" data-close="course-dialog" aria-label="Fechar">×</button></div><form id="history-record-form" data-index="${index}" data-original="${escape(JSON.stringify(row))}" class="profile-form"><label>Situação<select name="status" id="history-record-status">${options.map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>Nota<input name="grade" type="number" min="0" max="10" step="0.01" value="${row.grade ?? ''}" ${selected === 'exempt-empty' ? 'disabled' : ''} ${['completed', 'exempt-grade'].includes(selected) ? 'required' : ''} placeholder="Sem nota"></label><div class="dialog-actions"><button class="button primary" type="submit">Salvar ajuste</button></div></form>`;
  document.querySelector('#course-dialog').showModal();
}


function historyRows(search = historySearch) {
  const semesters = [...new Set(data.history.map(row => row.semester))].sort();
  const groups = semesters.map((semester, index) => {
    const records = data.history.filter(row => row.semester === semester && normalize(row.name + row.code + row.semester).includes(normalize(search)));
    if (!records.length) return '';
    const open = !!search || openHistorySemesters.has(semester);
    return `<details class="history-period" data-history-semester="${semester}" ${open ? 'open' : ''}><summary><span>${semester==="Sem data"?"Sem período informado":semester}<small>${records.length} disciplinas</small></span><span class="period-chevron" aria-hidden="true">⌄</span></summary><div class="history-period-records">${open ? historyPeriodRows(semester, search) : ''}</div></details>`;
  }).join('');
  return groups || '<div class="empty">Nenhuma disciplina encontrada.</div>';
}

function historyPeriodRows(semester, search = historySearch) {
  return data.history.map((row, index) => ({ row, index }))
    .filter(({ row }) => row.semester === semester && normalize(row.name + row.code + row.semester).includes(normalize(search)))
    .map(({ row, index }) => {
      const situation = row.status === 'exempt' ? (row.grade === null ? 'Dispensada sem nota' : 'Dispensada com nota') : STATUS[row.status];
      return `<button class="history-record" data-edit-history="${index}"><span class="card-meta"><span>${escape(row.code)}</span><span>${row.hours}h</span></span><strong>${escape(row.name)}</strong><span class="history-record-result"><span class="pill ${row.status}">${escape(situation)}</span><span>${row.grade === null ? 'Sem nota' : `Nota ${decimal(row.grade)}`}</span></span><span class="history-edit-hint">Ajustar registro ↗︎</span></button>`;
    }).join('');
}

document.addEventListener('toggle', event => {
  const period = event.target;
  if (!period.matches?.('[data-history-semester]')) return;
  const semester = period.dataset.historySemester;
  if (!historySearch) {
    if (period.open) openHistorySemesters.add(semester);
    else openHistorySemesters.delete(semester);
  }
  if (period.open) period.querySelector('.history-period-records').innerHTML = historyPeriodRows(semester);
}, true);

function showNotes() {
  document.querySelector('#dialog-content').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">Conferir os dados</h2><button class="icon-button" data-close="course-dialog" aria-label="Fechar">×</button></div><p>As cargas por requisito e o CR seguem as informações que você conferiu no perfil. Compare o total geral com a soma das categorias do histórico.</p><p>Confira os requisitos de conclusão com a coordenação do curso.</p><div class="dialog-actions"><button class="button primary" data-open-profile>Revisar meu perfil</button></div>`;
  document.querySelector('#course-dialog').showModal();
}


function showCourse(code) {
  const course = effectiveCourse(code);
  const original = catalog.get(code);
  document.querySelector('#dialog-content').innerHTML = `<div class="dialog-head"><div><div class="eyebrow">${escape(code)} · ${trackLabel(course.period)}</div><h2 id="dialog-title">${escape(course.name)}</h2></div><button class="icon-button" data-close="course-dialog" aria-label="Fechar">×</button></div>${pill(course.status)}<div class="detail-grid"><div><small>Carga horária</small><strong>${course.hours ? `${course.hours}h` : 'A conferir'}</strong></div><div><small>Nota no histórico</small><strong>${course.grade === null || course.grade === undefined ? 'Sem nota registrada' : decimal(course.grade)}</strong></div><div><small>Matriz</small><strong>${escape(data.version)}</strong></div><div><small>Origem da carga horária</small><strong>${course.hoursSource === 'history' ? 'Histórico escolar' : course.hoursSource==='manual'?'Matriz cadastrada':course.hoursSource === 'flowchart' ? 'Fluxograma fornecido' : 'A conferir'}</strong></div></div><p class="muted">${escape(prerequisiteMessage(course))}</p><form id="status-form" data-code="${code}" class="detail-form"><label>Situação no acompanhamento<select name="status">${Object.entries(STATUS).filter(([status]) => status !== 'optional' || original.status === 'optional').map(([status, label]) => `<option value="${status}" ${course.status === status ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>Nota final<input name="final-grade" type="number" min="0" max="10" step="0.01" value="${course.grade ?? ''}" placeholder="Sem nota"></label><label>Carga horária<input name="course-hours" type="number" min="0" max="10000" step="1" value="${course.hours ?? ''}" placeholder="Horas"></label><button class="button primary" type="submit">Salvar situação</button></form><p class="source-note">Ajustes ficam salvos neste navegador. As cargas por requisito e o CR seguem os valores conferidos no perfil.</p>${course.curriculumId?`<a class="source-link" href="https://ensino.unirio.br/publico/ementario/curso/curriculo/disciplina?idDiscCurric=${course.curriculumId}" target="_blank" rel="noopener">Consultar ementa oficial ↗︎</a>`:''}${course.status === 'enrolled' ? '<div class="dialog-actions"><button class="button" data-go-grades>Ir para minhas notas ↗︎</button></div>' : ''}`;
  document.querySelector('#course-dialog').showModal();
}

function selectionRows(search = '') {
  const selected = new Set(tracked().map(course => course.code));
  return [...catalog.values()].filter(course => included(course.code)&&normalize(course.name + course.code).includes(normalize(search))).sort((a, b) => Number(selected.has(b.code)) - Number(selected.has(a.code)) || a.name.localeCompare(b.name, 'pt-BR')).map(course => `<label class="selection-row"><input type="checkbox" name="course" value="${course.code}" ${selected.has(course.code) ? 'checked' : ''}><span>${escape(course.name)}<small>${course.code} · ${trackLabel(course.period)}</small></span></label>`).join('');
}

function filterPlan() {
  let count = 0;
  document.querySelectorAll('.unassigned .plan-item').forEach(item=>{
    const blocked = item.classList.contains('plan-blocked');
    const course = catalog.get(item.querySelector('select').dataset.plan);
    item.hidden = !normalize(course.name+' '+course.code).includes(normalize(planSearch.trim())) ||
      (planMode !== 'all' && blocked !== (planMode === 'blocked'));
    if (!item.hidden) count++;
  });
  document.querySelector('#plan-count').textContent=count;
  document.querySelector('#plan-empty').hidden=count>0;
}
function render() {
  resetPicks();
  if (state.profile && repairPlan()) save();
  clearTimeout(toastTimer);document.querySelector("#toast").style.display="none";
  const view = location.hash.slice(1) || 'inicio';
  currentView = view === 'perfil' ? 'perfil' : Object.hasOwn(VIEW_NAMES, view) ? view : 'inicio';
  if(lastPage!==currentView){resetFilters();lastPage=currentView}
  document.querySelectorAll('[data-view]').forEach(link => {
    const active = link.dataset.view === currentView;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const extraLink=document.querySelector('[data-view=mais]');
  if(['historico','curso','planejamento','matriz','assistente','conta','gestao','simular','fluxo','perfil'].includes(currentView))extraLink.classList.add('active');
  document.body.classList.toggle('needs-setup', !state.profile);
  document.querySelector('#semester-tag').textContent = state.profile?.currentSemester || 'Perfil';
  if(preview&&['perfil','conta','gestao'].includes(currentView))leavePreview();
  document.body.classList.toggle('in-preview',preview);
  document.body.classList.toggle('onboarding',!state.profile&&currentView==='inicio');
  document.querySelector('#demo-note').hidden=!preview;
  document.querySelector('#semester-tag').textContent=data.currentSemester;
  if(preview)document.querySelector('#save-status').textContent='Exemplo interativo';
  else if(document.querySelector('#save-status').textContent==='Exemplo interativo')document.querySelector('#save-status').textContent=user?'Conta · '+user.name:'Neste navegador';
  if(!state.profile&&['inicio','notas','curso'].includes(currentView)){
    document.querySelector('#breadcrumb').textContent='Boas-vindas';app.innerHTML=startScreen();return;
  }
  if (currentView === 'perfil') {
    if (!draftProfile) draftProfile = state.profile ? structuredClone(state.profile) : newProfile();
    document.querySelector('#breadcrumb').textContent = state.profile ? 'Meu perfil' : 'Comece por aqui';
    app.innerHTML = setupPage({ profile: draftProfile, categories: programData(draftProgram||state.program).categories, warnings: draftWarnings, escape, hasProfile: !!state.profile });
    decorateSetup();editor();
    return;
  }
  const views = { inicio:()=>board(false),notas:()=>board(true),curso:home, semestre: semesterView, matriz: matrixView, planejamento: planView, historico: historyView, agenda:agendaPage, simular:simPage, assistente:helpPage, conta:accountPage, mais:morePage, fluxo:flowPage, gestao:adminPage };
  document.querySelector('#breadcrumb').textContent = VIEW_NAMES[currentView];
  if(!data.courses.length&&['matriz','fluxo','planejamento','semestre'].includes(currentView)){
    app.innerHTML=pageHeading(VIEW_NAMES[currentView],'Adicione as disciplinas do seu curso no perfil ou importe o histórico.',link('perfil','Configurar curso'));return;
  }
  app.innerHTML = views[currentView]();
  if(app.querySelectorAll?.("#bulk-line").length)redrawBulk();
  if(!state.program.complete&&['curso','matriz','planejamento','fluxo'].includes(currentView))app.querySelector('.page-heading').insertAdjacentHTML('afterend',programHint());
  decorate();
  if (currentView==='matriz' && showPending) {
    document.querySelector('#matrix-filter').value='pending';
    document.querySelector('#matrix-board').innerHTML=matrixColumns('','pending');
    showPending=false;
  }
  if (currentView === 'planejamento') {
    document.querySelector('#plan-mode').value = planMode;
    filterPlan();
  }
  if (currentView === 'historico') {
    const searchInput = document.querySelector('#history-search');
    if (searchInput) searchInput.value = historySearch;
  }
}

document.addEventListener('click', event => {
  if(event.target.closest('[data-pending]')) showPending=true;
  const button = event.target.closest('button');
  if (!button || !data) return;
  if (button.id === 'print-plan') window.print();
  if (button.hasAttribute('data-remove-slot')) {
    slotPool().splice(Number(button.dataset.removeSlot),1);
    save(); refreshWeek();
  }
  if (button.dataset.close) document.getElementById(button.dataset.close).close();
  if (button.dataset.openCourse) showCourse(button.dataset.openCourse);
  if (button.hasAttribute('data-edit-history')) showHistoryRecord(Number(button.dataset.editHistory));
  if (button.hasAttribute('data-show-notes')) showNotes();
  if (button.hasAttribute('data-go-grades')) {
    document.querySelector('#course-dialog').close();
    location.hash = 'notas';
  }
  if (button.id === 'select-courses') {
    document.querySelector('#selection-description').textContent = `Ajuste o acompanhamento de ${data.currentSemester}.`;
    document.querySelector('#selection-search').value = '';
    document.querySelector('#selection-list').innerHTML = selectionRows();
    document.querySelector('#selection-dialog').showModal();
  }
  if (button.id === 'backup' || button.hasAttribute('data-backup')) {
    if(preview)return toast('Os dados de demonstração não são salvos.');
    const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'meu-percurso-backup.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (button.id === 'import-backup') document.querySelector('#import-file').click();
});

document.addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'plan-search') { planSearch=input.value; filterPlan(); }
  if (input.id === 'plan-mode') { planMode=input.value; filterPlan(); }
  if (input.id === 'matrix-search') document.querySelector('#matrix-board').innerHTML = matrixColumns(input.value, document.querySelector('#matrix-filter').value);
  if (input.id === 'history-search') {
    historySearch = input.value;
    document.querySelector('#history-rows').innerHTML = historyRows();
  }
  if (input.id === 'selection-search') {
    const query = normalize(input.value);
    document.querySelectorAll('.selection-row').forEach(row => { row.hidden = !normalize(row.textContent).includes(query); row.style.display = row.hidden ? 'none' : ''; });
  }
});

document.addEventListener('change', async event => {
  const input = event.target;
  if (input.id === 'history-record-status') {
    const grade = input.form.elements.grade;
    grade.disabled = input.value === 'exempt-empty';
    grade.required = ['completed', 'exempt-grade'].includes(input.value);
    if (grade.disabled) grade.value = '';
  }
  if (input.id === 'matrix-filter') document.querySelector('#matrix-board').innerHTML = matrixColumns(document.querySelector('#matrix-search').value, input.value);
  if (input.dataset.plan) {
    if (input.value) {
      const eligibility = planEligibility(input.dataset.plan, input.value, plannerContext());
      if (!PLAN_SEMESTERS.includes(input.value) || !eligibility.allowed) {
        toast('Semestre bloqueado pelos pré-requisitos do fluxograma.');
        render();
        return;
      }
    }
    if (input.value) state.plan[input.dataset.plan] = input.value;
    else delete state.plan[input.dataset.plan];
    save(); render();
  }
  if (input.id === 'import-file' && input.files[0]) {
    if(preview){input.value='';return toast('Saia da demonstração para restaurar dados.');}
    try {
      if (input.files[0].size > 2_000_000) throw new Error('O arquivo excede o tamanho esperado de um backup.');
      const imported = validateState(JSON.parse(await input.files[0].text()));
      if(!confirm('Substituir os dados deste percurso pelo backup selecionado?')){input.value='';return;} state = imported; draftProgram=null;draftProfile=null; draftWarnings=[]; importedHistory=false; refreshData(); save(); render(); toast('Backup restaurado.');
    } catch (error) { toast(error.message); }
    input.value = '';
  }
});

document.addEventListener('submit', event => {
  if (event.target.id === 'slot-form') {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target));
    const slot = {...values,day:Number(values.day),term:data.currentSemester};
    try {
      const pool = slotPool();
      if (pool.some(row=>Object.keys(slot).every(k=>row[k]===slot[k]))) return toast('Esse horário já está na grade.');
      pool.push(validateSlots([...pool,slot],catalog).at(-1));
      save(); refreshWeek();
    } catch(error) { toast(error.message); }
    return;
  }
  if (event.target.id === 'history-record-form') {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const index = Number(form.dataset.index);
    const existing = state.profile?.history[index];
    if (!existing || JSON.stringify(existing) !== form.dataset.original) {
      toast('O registro foi atualizado. Abra a disciplina novamente para conferir.');
      return;
    }
    const values = new FormData(form);
    const chosen = String(values.get('status'));
    const status = chosen.startsWith('exempt-') ? 'exempt' : chosen;
    const grade = chosen === 'exempt-empty' || values.get('grade') === '' ? null : Number(values.get('grade'));
    const updated = structuredClone(state.profile);
    updated.history[index] = { ...existing, status, grade };
    try {
      state.profile = validateProfile(updated);
      delete state.statuses[existing.code];
      refreshData(); save();
      document.querySelector('#course-dialog').close();
      render(); toast('Registro ajustado.');
    } catch (error) { toast(error.message); }
  }
  if (event.target.id === 'status-form') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    const code = event.target.dataset.code;
    const values = new FormData(event.target);
    const status = values.get('status');
    const course = effectiveCourse(code);
    const grade = values.get('final-grade') === '' ? null : Number(values.get('final-grade'));
    const hours = values.get('course-hours') === '' ? course.hours : Number(values.get('course-hours'));
    state.statuses[code] = status;
    if (state.profile && ['completed', 'exempt'].includes(status) && hours !== null) {
      const index = state.profile.history.findLastIndex(row => row.code === code && row.semester===data.currentSemester);
      const record = { code, name: course.name, hours, grade,
        credits: index >= 0 ? state.profile.history[index].credits : 0, status,
        semester: index >= 0 ? state.profile.history[index].semester : data.currentSemester };
      if (index >= 0) state.profile.history[index] = record;
      else state.profile.history.push(record);
      refreshData();
    }
    save(); document.querySelector('#course-dialog').close(); render(); toast('Situação atualizada.');
  }
  if (event.target.id === 'selection-form') {
    event.preventDefault();
    const selected = new Set(new FormData(event.target).getAll('course'));
    const original=new Set(tracked().map(c=>c.code));
    for (const course of tracked()) {
      if (!selected.has(course.code)) state.statuses[course.code] = data.courses.some(item => item.code === course.code) ? 'pending' : 'optional';
    }
    for (const code of selected) if(!original.has(code))state.statuses[code]='enrolled';
    save(); document.querySelector('#selection-dialog').close(); render(); toast('Matérias do semestre atualizadas.');
  }
});

window.addEventListener('hashchange', () => { if (data) { render(); window.scrollTo({ top: 0 }); } });
window.addEventListener('storage', event => {
  if (user || preview || event.key !== STORAGE_KEY || !event.newValue || !data) return;
  try { state = validateState(JSON.parse(event.newValue)); draftProgram=null;draftProfile=null; refreshData(); render(); } catch { /* Keep the valid state already loaded. */ }
});

function newProfile() {
  const today = new Date();
  return {
    name: '', currentSemester: `${today.getFullYear()}.${today.getMonth() < 6 ? 1 : 2}`,
    officialCr: null, officialHours: null, history: [],
    categories: baseData.categories.map(category => ({ required: category.required, completed: null })),
  };
}

function refreshData() {
  if(!state.profile||lastProfile!==state.profile)importInfo=[];
  lastProfile=state.profile;
  baseData=programData(state.program);
  portal=state.program.preset?epPortal:'';
  document.querySelector('footer').innerHTML='<span>'+labelProgram(state.program)+'</span>'+portal;
  if(!baseData.courses.some(c=>c.code===selectedCode))selectedCode=baseData.courses[0]?.code||'';

  const profile = state.profile;
  const semester = profile?.currentSemester || newProfile().currentSemester;
  const records = courseHistory(profile?.history || [], semester);
  const applyRecord = course => {
    const record = records.get(course.code);
    return record ? { ...course, status: record.status, hours: record.hours, hoursSource: 'history', grade: record.grade, semester: record.semester } : { ...course };
  };
  data = {
    ...baseData, complete:state.program.complete,currentSemester: semester, history: profile?.history || [],
    officialCr: profile?.officialCr ?? null, officialHours: profile?.officialHours ?? null,
    categories: baseData.categories.map((category, index) => ({ ...category, ...profile?.categories[index] })),
    courses: baseData.courses.map(applyRecord), extraCatalog: baseData.extraCatalog.map(applyRecord),
  };
  catalog = new Map([...data.courses, ...data.extraCatalog].map(course => [course.code, course]));
  PLAN_SEMESTERS = nextSemesters(semester, state.plan);
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !baseData) return;
  if (button.id === 'open-profile' || button.hasAttribute('data-open-profile')) {
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    if(preview)leavePreview();
    draftProgram=structuredClone(state.program);
    draftProfile = state.profile ? structuredClone(state.profile) : newProfile();
    draftWarnings = [];
    importedHistory = false;
    if (location.hash === '#perfil') render();
    else location.hash = 'perfil';
  }
});

document.addEventListener('change', async event => {
  if (event.target.id !== 'history-pdf' || !event.target.files[0] || importBusy) return;
  const file = event.target.files[0];
  const form = document.querySelector('#profile-form');
  let pendingProgram;try{pendingProgram=readProgram()}catch(e){programError(e.message);event.target.value='';return}
  const values = new FormData(form);
  const nickname = String(values.get('name') || '').trim();
  importBusy = true;
  const status = document.querySelector('#pdf-status');
  status.textContent = 'Abrindo seu histórico…';
  const controls = [...form.elements];
  controls.forEach(control => { control.disabled = true; });
  event.target.disabled = true;
  try {
    const result = await readHistoryPdf(file, progress => { status.textContent = progress; });
    if(!form.isConnected)return;
    if(result.matchEP && !pendingProgram.title && !pendingProgram.rows?.length)pendingProgram=epProgram();
    if(pendingProgram.preset && !result.matchEP){
      if(!confirm('O PDF não confirma a matriz de Produção da UNIRIO 2018/1. Abrir como curso personalizado para revisão?'))return;
      pendingProgram=blankProgram();
    }
    if(!pendingProgram.preset){
     if((pendingProgram.title&&result.detected&&normalize(pendingProgram.title)!==normalize(result.detected))||(result.version&&pendingProgram.version&&result.version!==pendingProgram.version)||(result.school&&pendingProgram.school&&normalize(result.school)!==normalize(pendingProgram.school))){
      if(!confirm('O PDF indica outro curso, instituição ou matriz. Montar uma nova matriz para revisão?'))return;
      pendingProgram=blankProgram();
     }
     pendingProgram.title ||= result.detected;pendingProgram.school ||= result.school;pendingProgram.version ||= result.version;
     pendingProgram=historyMerge(pendingProgram,result.history);
     const req=result.requirement;
     if(req&&!pendingProgram.requirements.some(r=>normalize(r.name)===normalize(req.name)))pendingProgram.requirements.push({name:req.name,required:req.required});
    }
    draftProgram=safeProgram(pendingProgram);
    const target=programData(draftProgram);
    draftProfile = {
      name: nickname, currentSemester: result.currentSemester,
      officialCr: result.officialCr, officialHours: result.officialHours, history: result.history,
      categories: target.categories.map((category, index) => (result.requirement&&normalize(category.name)===normalize(result.requirement.name)?{required:category.required,completed:result.requirement.completed}:null) || (draftProgram.preset&&result.categories[index]) || { required: category.required, completed: null }),
    };
    const ids=new Set([...target.courses,...target.extraCatalog].map(c=>c.code));
    const recognized = result.history.filter(row => ids.has(row.code)).length;
    draftWarnings = [...result.warnings];
    const unknown = result.history.filter(row => !ids.has(row.code));
    if (unknown.length) draftWarnings.push('Alguns registros têm códigos fora do catálogo. Eles serão preservados no histórico. Equivalências precisam ser ajustadas manualmente na matriz.');
    importedHistory = true;
    // Only initialize an empty profile automatically. Replacing saved work needs review.
    if(!state.profile && draftProgram.title && !unknown.length && !result.warnings.some(t=>/linha incompleta|não foi importado/i.test(t))){
      const validated=validateProfile(draftProfile);
      const next=validateState({...emptyState(),program:draftProgram,profile:validated});
      status.textContent='Histórico integrado.';state=next;lastProfile=state.profile;importInfo=[...draftWarnings];draftProfile=draftProgram=null;draftWarnings=[];importedHistory=false;
      resetFilters();refreshData();save();location.hash='inicio';render();window.scrollTo(0,0);
      toast('Histórico integrado. Suas matérias já estão disponíveis.');return;
    }
    render();
    document.querySelector('#pdf-status').textContent = `${result.history.length} ${result.history.length===1?"registro lido":"registros lidos"}, ${recognized} com código no catálogo. Confirme e salve para continuar.`;
  } catch (error) {
    status.textContent = error.message || 'Não foi possível ler este PDF. Tente novamente ou preencha manualmente.';
    controls.forEach(control => { control.disabled = false; });
    event.target.disabled = false;
    event.target.value = '';
   } finally { importBusy = false;if(form.isConnected){controls.forEach(c=>c.disabled=false);event.target.disabled=false;event.target.value='';if(status.textContent.startsWith('Lendo'))status.textContent='Importação cancelada.'} }
});

document.addEventListener('submit', event => {
  if (event.target.id !== 'profile-form') return;
  event.preventDefault();
  if (importBusy) return;
  const form = event.target;
  if (!form.reportValidity()) return;
  const values = new FormData(form);
  let next;
  try {next=readProgram();if(!next.title)throw Error('Informe o nome do curso.');
   if(!next.preset&&form.querySelector('#bulk').value.trim())throw Error('Clique em Incluir linhas da tabela antes de salvar.');
  }catch(err){programError(err.message);return}
  if(!next.preset && !next.rows.length && form.querySelector('#certify').checked){programError('Cadastre pelo menos uma disciplina antes de confirmar a matriz.');return}
  const nextData=programData(next);
  const switching=!!state.profile&&(!!state.program.preset!==!!next.preset||normalize(state.program.title)!==normalize(next.title)||!!state.program.school&&normalize(state.program.school)!==normalize(next.school)||!!state.program.version&&state.program.version!==next.version);
  if(switching&&!confirm('Trocar o curso inicia outro percurso e substitui os dados anteriores. Baixe um backup antes de continuar. Confirmar troca?'))return;
  const reset=switching&&!importedHistory;
  if(reset&&!next.preset&&state.program.title&&next.rows.length&&state.program.rows?.length&&JSON.stringify(next.rows)===JSON.stringify(state.program.rows)){
    if(!confirm('A matriz ainda é igual à anterior. Manter essas disciplinas no novo curso? Cancele para limpar e editar a lista.'))return;
  }
  const optionalNumber = key => !values.get(key) ? null : Number(values.get(key));
  const profile = {
    name: String(values.get('name') || '').trim(), currentSemester: String(values.get('semester')),
    officialCr: reset?null:optionalNumber('cr'), officialHours: reset?null:optionalNumber('hours'),
    categories: nextData.categories.map((category,index)=>{
      const old=programData(draftProgram).categories.findIndex(r=>r.name===category.name);
      return {required:next.preset?(draftProfile.categories[old]?.required||category.required):category.required,completed:reset||old<0?null:optionalNumber('category-'+old)};
    }),
    history: reset?[]:draftProfile.history.map(row => ({ ...row })),
  };
  try {
    const validated = validateProfile(profile);
    if(switching){state=emptyState();planAdjustments=[]}
    if(!switching&&[...catalog.keys()].some(code=>!nextData.courses.some(c=>c.code===code)&&!nextData.extraCatalog.some(c=>c.code===code))&&!confirm('Remover disciplinas também apaga o histórico desses códigos, horários, avaliações, faltas e planos. Continuar?'))return;
    if(!switching&&state.profile&&state.profile.currentSemester!==validated.currentSemester)changeTerm(validated.currentSemester);
    trimState(nextData);
    if(!switching&&!importedHistory){
      const kept=new Set([...nextData.courses,...nextData.extraCatalog].map(c=>c.code));
      const removed=new Set([...catalog.keys()].filter(k=>!kept.has(k)));
      validated.history=validated.history.filter(r=>!removed.has(r.code));
      for(const term of Object.keys(state.archive||{}))state.archive[term]=state.archive[term].filter(c=>!removed.has(c.code));
    }
    const known=new Set([...nextData.courses,...nextData.extraCatalog,...validated.history].map(r=>r.code));
    state.excluded=(state.excluded||[]).filter(k=>known.has(k));
    state.program=next;draftProgram=null;
    state.profile = validated;
    if(importedHistory){
      lastProfile=state.profile;importInfo=[...draftWarnings];resetFilters();
      if(!switching)for(const row of validated.history)if(['completed','exempt','enrolled'].includes(row.status)||row.semester===validated.currentSemester)delete state.statuses[row.code];
    }
    openHistorySemesters.clear(); historySearch = '';
    draftProfile = null; draftWarnings = []; importedHistory = false;
    refreshData(); save();
    location.hash = 'inicio';
    render();
    toast('Seu percurso está pronto. Confira as matérias do semestre.');
  } catch (error) { toast(error.message); }
});

// O catálogo fica no backup. Uma matriz parcial descreve apenas matérias conhecidas.
let templateEP,draftProgram=null,courseDraft=false;
function blankProgram(){return {school:'',title:'',version:'',complete:false,rows:[],requirements:[]}}
const epProgram=()=>({rows:[],removed:[],preset:'ep',title:'Engenharia de Produção',school:'UNIRIO',version:'2018/1',complete:true});
const identity=p=>[p.school,p.title,p.version].map(v=>normalize(v||'').trim()).join('|');
const labelProgram=p=>[p.title,p.school,p.version].filter(Boolean).map(escape).join(' · ')||'Meu Percurso';
const codePattern=/^[A-Z0-9][A-Z0-9._/-]{0,31}$/;
function safeProgram(x){
 if(x?.preset==='ep'){
  const custom=safeProgram({...blankProgram(),rows:x.rows||[]});
  const ids=new Set([...templateEP.courses,...templateEP.extraCatalog].map(c=>c.code));
  return {...epProgram(),rows:custom.rows,removed:[...new Set((x.removed||[]).filter(k=>ids.has(k)))]};
 }
 const p=blankProgram();
 for(const k of ['title','school','version']){
  if(typeof x?.[k]!=='string'||x[k].length>160)throw Error('Confira os dados do curso.');
  p[k]=x[k].trim();
 }
 if(!Array.isArray(x.rows)||x.rows.length>500||!Array.isArray(x.requirements)||x.requirements.length>50)throw Error('Confira os limites de 500 disciplinas e 50 requisitos.');
 const map=new Map();
 for(const r of x.rows){
  if(typeof r.code!=='string'||!codePattern.test(r.code)||typeof r.name!=='string'||!r.name.trim()||r.name.length>300||!Number.isInteger(r.hours)||r.hours<0||r.hours>10000||!Number.isInteger(r.period)||r.period<0||r.period>50||!Array.isArray(r.deps)||r.deps.some(c=>typeof c!=='string'||!codePattern.test(c)))throw Error('Confira código, nome, horas e período de cada disciplina.');
  if(map.has(r.code))throw Error('Código repetido: '+r.code);
  map.set(r.code,[...new Set(r.deps)]);
  p.rows.push({code:r.code,name:r.name.trim(),period:r.period,hours:r.hours,deps:map.get(r.code)});
 }
 const done=new Set(),visiting=new Set();
 function walk(c){
  if(!map.has(c))throw Error('Pré-requisito fora da matriz: '+c);
  if(visiting.has(c))throw Error('Dependência circular em '+c+'. Revise os pré-requisitos.');
  if(done.has(c))return;
  visiting.add(c);map.get(c).forEach(walk);visiting.delete(c);done.add(c);
 }
 map.forEach((_,c)=>walk(c));
 for(const r of x.requirements){
  if(typeof r.name!=='string'||!r.name.trim()||r.name.length>100||!Number.isInteger(r.required)||r.required<1||r.required>20000)throw Error('Confira os requisitos de horas.');
  p.requirements.push({name:r.name,required:r.required});
 }
 p.complete=x.complete===true&&p.rows.length>0;
 if(p.complete&&p.rows.some(r=>!r.hours))throw Error('Preencha as horas de cada disciplina para confirmar a matriz completa.');
 return p;
}
function programData(p){
 if(p.preset){
  const hidden=new Set(p.removed||[]),overrides=new Map((p.rows||[]).map(r=>[r.code,r]));
  const ids=new Set([...templateEP.courses,...templateEP.extraCatalog].map(c=>c.code));
  const apply=rows=>rows.filter(c=>!hidden.has(c.code)).map(c=>({...c,...overrides.get(c.code)}));
  const extra=(p.rows||[]).filter(r=>!ids.has(r.code)).map(r=>({...r,status:'pending',grade:null,hoursSource:'manual'}));
  const courses=apply(templateEP.courses).concat(extra);
  const prerequisites=Object.fromEntries(courses.map(c=>[c.code,(templateEP.prerequisites[c.code]||[]).filter(k=>!hidden.has(k))]));
  return {...templateEP,courses,extraCatalog:apply(templateEP.extraCatalog),prerequisites};
 }
 return {course:p.title,version:p.version||'Personalizada',extraCatalog:[],categories:p.requirements.map(r=>({...r,completed:null})),prerequisites:Object.fromEntries(p.rows.map(r=>[r.code,r.deps])),courses:p.rows.map(r=>({...r,status:'pending',hoursSource:'manual',grade:null,semester:null}))};
}
function trackLabel(n){return n?n+'º período':'Sem período'}
function rowUI(r={}){
 return `<div class="subject-row">
 <label>Código<input data-col="code" maxlength="32" placeholder="MAT101" value="${escape(r.code)}"></label>
 <label>Disciplina<input data-col="name" maxlength="300" placeholder="Nome da disciplina" value="${escape(r.name)}"></label>
 <label>Horas<input type="number" min="0" max="10000" data-col="hours" value="${r.hours??''}" placeholder="60"></label>
 <label>Período<input type="number" min="1" max="50" data-col="period" value="${r.period||''}" placeholder="Opcional"></label>
 <label>Pré-requisitos<input data-col="deps" value="${escape((r.deps||[]).join(', '))}" placeholder="Códigos separados por vírgulas"></label>
 <button class="button" type="button" data-remove-subject>Remover</button></div>`;
}
function rowsRead(){
 return [...document.querySelectorAll('.subject-row')].map(row=>{
  const val=k=>row.querySelector('[data-col='+k+']').value.trim();
  return {code:val('code').toUpperCase(),name:val('name'),period:+val('period'),hours:+val('hours'),deps:val('deps').toUpperCase().split(/[,\s]+/).filter(Boolean)};
 }).filter(r=>r.code||r.name||r.period||r.hours||r.deps.length);
}
function historyMerge(p,history){
 if(p.preset)return p;
 const codes=new Set(p.rows.map(r=>r.code));
 for(const r of history){
  if(codes.has(r.code)){
   const existing=p.rows.find(x=>x.code===r.code);
   if(!existing.period&&r.period)existing.period=r.period;
   if(!existing.hours)existing.hours=r.hours;
   continue;
  }
  codes.add(r.code);p.rows.push({code:r.code,name:r.name,hours:r.hours,period:r.period||0,deps:[]});p.complete=false;
 }
 return p;
}
function readProgram(){
 if(app.querySelector('#program-type').value==='ep')return draftProgram?.preset?safeProgram(draftProgram):epProgram();
 const value=id=>app.querySelector('#'+id).value.trim();
 const requirements=value('hours-rules').split(/\r?\n/).filter(Boolean).map(line=>{
 const [name,h]=line.split(';');return {name:name.trim(),required:Number(h)};
 });
 return safeProgram({school:value('school'),title:value('degree'),version:value('edition'),complete:app.querySelector('#certify').checked,rows:rowsRead(),requirements});
}
function editor(){
 const p=draftProgram||=structuredClone(state.program);
 const custom=p.preset?blankProgram():p;
 const root=app.querySelector('#profile-form');
 root.querySelector('h2').insertAdjacentHTML('afterend',`<label>Como configurar o curso?
 <select id="program-type"><option value="custom">Meu curso · qualquer instituição</option><option value="ep" ${p.preset?'selected':''}>Engenharia de Produção · UNIRIO · 2018/1</option></select></label>
 <section class="degree-fields" ${p.preset?'hidden':''}>
 <label>Curso<input id="degree" maxlength="160" placeholder="Ex. Direito, Medicina, Ciências Contábeis" value="${escape(custom.title)}"></label>
 <div class="pair"><label>Instituição<input id="school" maxlength="160" placeholder="Nome ou sigla" value="${escape(custom.school)}"></label><label>Versão da matriz<input id="edition" maxlength="160" placeholder="Opcional" value="${escape(custom.version)}"></label></div>
 <details id="subjects" class="profile-options"><summary>Disciplinas da matriz · <span id="sub-count">${custom.rows.length}</span></summary><div class="profile-options-content">
 <p class="muted">Cadastre as matérias manualmente ou copie a tabela da faculdade. Na importação, linhas com o mesmo código atualizam o cadastro. Deixe o período vazio se ainda não souber. Use códigos únicos.</p>
 <div id="sub-rows">${custom.rows.map(rowUI).join('')}</div>
 <button type="button" class="button" id="new-sub">+ Adicionar disciplina</button>
 <label>Colar tabela ou importar CSV<textarea id="bulk" rows="3" placeholder="Código;Disciplina;Horas;Período;Pré-requisitos&#10;MAT101;Cálculo I;60;1;&#10;MAT102;Cálculo II;60;2;MAT101"></textarea></label>
 <input type="file" accept=".csv,.tsv,.txt" id="csv" aria-label="Carregar tabela da matriz">
 <button type="button" class="button" id="apply-table">Incluir linhas da tabela</button>
 <label>Requisitos de horas, um por linha<textarea id="hours-rules" rows="3" placeholder="Estágio;200&#10;Extensão;120">${escape(custom.requirements.map(x=>x.name+';'+x.required).join('\n'))}</textarea></label>
 <p class="muted">Após salvar, informe as horas já cumpridas em CR e carga horária.</p></div></details>
 <label class="selection-row"><input type="checkbox" id="certify" ${custom.complete?'checked':''}><span>Conferi a matriz completa, incluindo pré-requisitos e disciplinas pendentes.</span></label>
 </section><div id="degree-error" role="alert"></div>`);
 if(config.curricula?.length){
   root.querySelector('h2').insertAdjacentHTML('afterend',`<label>Matrizes da coordenação<select id="library-program"><option value="">Selecione para preencher o perfil</option>${config.curricula.map(c=>`<option value="${c.id}">${labelProgram(c.program)}</option>`).join('')}</select></label>`);
   root.querySelector('#library-program').onchange=e=>{
    const entry=config.curricula.find(c=>c.id===Number(e.target.value));
    if(!entry)return;
    if(!confirm('Carregar esta matriz? Alterações não salvas no formulário serão substituídas.')){e.target.value='';return}
    const next=safeProgram(entry.program);
    const name=root.querySelector('[name=name]').value;
    const semester=root.querySelector('[name=semester]').value;
    const keep=identity(next)===identity(p);
    if(!keep){draftProfile=newProfile();draftWarnings=[];importedHistory=false}
    draftProfile.name=name;draftProfile.currentSemester=semester;
    draftProfile.categories=next.requirements.map(r=>({required:r.required,completed:keep?draftProfile.categories[p.requirements.findIndex(t=>t.name===r.name)]?.completed??null:null}));
    draftProgram=next;render();
   };
 }
 const update=()=>{
  const ep=app.querySelector('#program-type').value==='ep';
  app.querySelector('.degree-fields').hidden=ep;
  app.querySelectorAll('.degree-fields input,.degree-fields textarea').forEach(el=>el.disabled=ep);
  app.querySelectorAll('.category-input').forEach(el=>el.hidden=ep!==!!p.preset);
 };
 app.querySelector('#program-type').onchange=update;update();
 const count=()=>{app.querySelector('#sub-count').textContent=rowsRead().length;app.querySelector('#certify').checked=false};
 root.querySelector('#sub-rows').oninput=count;
 root.querySelector('#new-sub').onclick=()=>{
  app.querySelector('#sub-rows').insertAdjacentHTML('beforeend',rowUI());
  app.querySelector('#sub-rows').lastElementChild.querySelector('input').focus();count();
 };
 root.querySelector('#sub-rows').onclick=e=>{if(e.target.hasAttribute('data-remove-subject')){e.target.closest('.subject-row').remove();count()}};
 root.querySelector('#csv').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  if(f.size>500000)return programError('A tabela deve ter até 500 KB.');
  app.querySelector('#bulk').value=await f.text();
 };
 root.querySelector('#apply-table').onclick=()=>{
  try{
   const bulk=app.querySelector('#bulk');
   const rows=new Map(rowsRead().map(r=>[r.code,r]));const seen=new Set();
   let changed=false;
   for(const line of bulk.value.trim().split(/\r?\n/)){
    if(!line.trim())continue;
    const [code,name,h,period,dep]=line.split(line.includes('\t')?'\t':';').map(x=>x.trim().replace(/^"|"$/g,''));
    if(normalize(code)==='codigo')continue;
    const id=code.toUpperCase();if(seen.has(id))throw Error('Código repetido na tabela: '+id);seen.add(id);
    if(!name||!h)throw Error('Use código, disciplina e horas separados por ponto e vírgula ou tabulação.');
    rows.set(id,{code:id,name,hours:Number(h),period:Number(period||0),deps:(dep||'').toUpperCase().split(/[,\s]+/).filter(Boolean)});changed=true;
   }
   if(!changed)throw Error('Cole uma tabela ou selecione um arquivo.');
   const checked=safeProgram({...blankProgram(),rows:[...rows.values()]});
   app.querySelector('#sub-rows').innerHTML=checked.rows.map(rowUI).join('');
   count();bulk.value='';programError('');toast('Tabela incluída. Revise as disciplinas e salve o perfil.');
  }catch(err){programError(err.message)}
 };
 if(draftProfile.history.length)root.querySelector('.import-summary').insertAdjacentHTML('beforeend',`<details><summary>Ver registros</summary>${draftProfile.history.map(r=>`<p>${r.semester} · ${escape(r.code)} · ${escape(r.name)} · ${r.hours}h · ${STATUS[r.status]} · Nota ${r.grade??'—'}</p>`).join('')}</details>`);
}
function programError(message){
 const out=app.querySelector('#degree-error');if(out){out.textContent=message;if(message)out.scrollIntoView({block:'center'})}
}
function programHint(){
 return '<div class="notice"><span>Matriz parcial. O histórico pode não incluir disciplinas futuras. Adicione o que falta e confirme a matriz para calcular a previsão de término.</span>'+link('perfil','Completar matriz')+'</div>';
}
function trimState(next){
 const ids=new Set([...next.courses,...next.extraCatalog].map(c=>c.code));
 for(const group of [state.statuses,state.plan,state.assessments,state.targets])for(const code of Object.keys(group))if(!ids.has(code))delete group[code];
 state.slots=state.slots.filter(r=>ids.has(r.code));state.extra.alt=state.extra.alt.filter(r=>ids.has(r.code));
 for(const k of Object.keys(state.extra.absence))if(!ids.has(k.slice(7)))delete state.extra.absence[k];
}

let user=null,server=false,config={},bulletins=[],reviews=[],selectedCode='TMT0001',showAlt=false;
const extras=()=>({events:[],absence:{},alt:[],useB:false,limit:6,budget:420});
const isoDay=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const validDay=s=>typeof s==='string' && /^20\d\d-\d\d-\d\d$/.test(s)&&isoDay(new Date(s+'T12:00'))===s;
function checkExtras(x=extras(),catalog){
 const out=extras();
 out.alt=validateSlots(x.alt,catalog);out.useB=x.useB===true;
 if(!Array.isArray(x.events)||x.events.length>2000)throw Error('Agenda inválida');
 for(const {day,label,kind,done} of x.events){
  if(!validDay(day)||typeof label!=='string'||label.length>150||typeof kind!=='string'||kind.length>25)throw Error('Evento inválido');
  out.events.push({day,label,kind,done:!!done});
 }
 for(const [key,a] of Object.entries(x.absence||{})){
  if(!/^20\d\d\.[12]-[A-Z0-9][A-Z0-9._/-]{0,31}$/.test(key)||!Array.isArray(a)||a.length!==3||a.some(n=>!Number.isInteger(n)||n<0||n>10000)||!a[0]||a[1]>a[0]||a[2]>100)throw Error('Frequência inválida');
  out.absence[key]=a;
 }
 if(Number.isInteger(x.limit)&&x.limit>0&&x.limit<=12)out.limit=x.limit;
 if(Number.isInteger(x.budget)&&x.budget>0&&x.budget<=10000)out.budget=x.budget;
 return out;
}
const epPortal='<a class="button" target="_blank" rel="noopener" href="https://www.unirio.br/portaldoaluno/">Portal da UNIRIO ↗︎</a>';
const link=(hash,label)=>`<a class="button" href="#${hash}">${label} ↗︎</a>`;
const button=(act,label,primary=false)=>`<button type="button" class="button ${primary?'primary':''}" data-do="${act}">${label}</button>`;
const field=(label,name,value,min=0,max=10000,step=1)=>`<label>${label}<input required type="number" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const panel=(title,content)=>`<section class="panel tool"><h2>${title}</h2>${content}</section>`;
const action=text=>`<button class="button primary" type="submit">${text}</button>`;
const itemName=c=>escape(effectiveCourse(c).name);
const slotPool=()=>state.extra.useB?state.extra.alt:state.slots;
const weekPanel=courses=>courses.length?`<div class="tabs">${button('a','Grade A',!state.extra.useB)}${button('b','Grade B',state.extra.useB)}${button('compare',showAlt?'Fechar comparação':'Comparar grades')}</div>
${weekView(courses,slotPool(),data.currentSemester,escape)}
${showAlt?panel(state.extra.useB?'Grade A':'Grade B',otherWeek(courses)):''}`:'';
function otherWeek(courses){
 const template=document.createElement('template');
 template.innerHTML=weekView(courses,state.extra.useB?state.slots:state.extra.alt,data.currentSemester,escape);
 const days=template.content.querySelector('.week-days');
 days.querySelectorAll('button').forEach(b=>b.remove());
 return days.children.length?days.outerHTML:'<p>Sem horários nesta alternativa.</p>';
}
function morePage(){
 return pageHeading('Mais recursos','Escolha uma ferramenta.')+'<div class="menu-grid">'+Object.entries(VIEW_NAMES).filter(([k])=>!['mais','inicio','gestao'].includes(k)).map(([k,v])=>link(k,v)).join('')+link('perfil','Perfil acadêmico')+(user?.admin?link('gestao','Coordenação'):'')+portal+'</div>';
}
function decorateSetup(){
 const title=app.querySelector('.page-heading');
 title.classList.add('welcome');
 title.insertAdjacentHTML('beforeend',art());
 if(!state.profile)app.querySelector('.intake').insertAdjacentHTML('beforeend','<div class="tabs">'+link('conta',user?'Minha conta':server?'Entrar na conta':'Modo local')+(state.program.title?link('matriz','Explorar matriz'):'')+'</div>');
}
function art(){
 return `<svg class="art" viewBox="0 0 450 200" aria-hidden="true"><circle cx="321" cy="78" r="49" fill="#ffcf83"/><path d="M0 200 128 91 206 146 310 56 450 162V200" fill="#88a8ff"/><path d="M30 200 208 70 360 200" fill="#5276ee"/><path d="M60 200 287 103 450 167V200" fill="#254ed7"/><path d="M330 200Q429 167 283 159T278 130Q338 118 291 103" fill="none" stroke="white" stroke-width="5" stroke-linecap="round"/><path d="M290 102V49l35 10-35 11" stroke="#15275c" stroke-width="3" fill="#ff916e"/><g fill="white" stroke="#2449c1" stroke-width="3"><circle cx="252" cy="159" r="7"/><circle cx="306" cy="119" r="6"/></g><path d="m153 44 5 6 8-6m10-16 5 6 8-6" fill="none" stroke="#375bd6" stroke-width="2"/></svg>`;
}
const weekdays=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
function courseKey(){return state.program.preset?'ep':identity(state.program)}
function offerings(admin=false) {
 if(!data.courses.length)return admin?panel('Oferta de turmas',link('perfil','Configurar matriz')):'';
 const list=(config.offers||[]).filter(o=>(o.program||'ep')===courseKey()&&catalog.has(o.code)&&(admin||o.term===data.currentSemester));
 if(!list.length&&!admin)return '';
 const form=admin?`<form class="stack" id="offer"><label>Disciplina<select name="code">${[...catalog.values()].map(c=>`<option value="${c.code}">${c.code} · ${escape(c.name)}</option>`).join('')}</select></label>
 <div class="pair"><label>Semestre<input name="term" value="${data.currentSemester}" required maxlength="6"></label><label>Turma e sala<input name="label" maxlength="60" required></label></div>
 <label>Dia<select name="day">${weekdays.map((d,i)=>`<option value="${i}">${d}</option>`).join('')}</select></label>
 <div class="pair"><label>Início<input type="time" name="start" required></label><label>Fim<input type="time" name="end" required></label></div>${action('Publicar horário')}</form>`:'<p>Adicione à grade ativa e marque a disciplina como cursando. Isso não efetua matrícula.</p>';
 return panel('Oferta de turmas',form+list.map(o=>`<div class="event"><div><small>${escape(o.term)} · ${escape(o.label)} · ${weekdays[o.day]} ${escape(o.start)}–${escape(o.end)}</small><b>${itemName(o.code)}</b></div>${admin?button('withdraw-'+o.id,'Retirar'):button('pick-'+o.id,'Adicionar à grade '+(state.extra.useB?'B':'A'))}</div>`).join(''));
}
function decorate(){
 if(currentView==='semestre' && user)app.querySelector('#week').insertAdjacentHTML('beforebegin','<div id="offers">'+offerings()+'</div>');

 if(currentView==='curso'){
  app.querySelector('.hero').insertAdjacentHTML('afterend',`<div class="shortcuts">${link('agenda','Agenda')}${link('simular','Prever formatura')}${link('fluxo','Pré-requisitos')}${link('assistente','Perguntar')}</div>`+upcoming());
 }
 if(currentView==='semestre')app.insertAdjacentHTML('beforeend','<div id="attendance">'+(listMode==='report'?absenceView():'')+'</div>');
 if(currentView==='matriz')app.querySelector('.page-heading').insertAdjacentHTML('beforeend','<div class="tabs">'+(state.program.preset?'':link('perfil','Editar disciplinas'))+link('fluxo','Ver fluxograma')+'</div>');
 if(currentView==='planejamento')app.querySelector('.plan-total').insertAdjacentHTML('afterend','<div class="tabs no-print">'+link('simular','Sugerir percurso')+button('share','Compartilhar plano')+'</div><div id="share-output" class="no-print"></div>');
 if(currentView==='simular')drawForecast();
}
function flowPage(){
 const c=effectiveCourse(selectedCode);
 const nodes=list=>list.map(code=>`<button class="node" data-flow="${code}"><small>${code} · ${trackLabel(effectiveCourse(code).period)}</small><b>${itemName(code)}</b>${pill(effectiveCourse(code).status)}</button>`).join('')||'<p class="muted">Nenhuma disciplina nessa etapa.</p>';
 return pageHeading('Fluxograma','Escolha uma disciplina ou toque em um bloco para seguir as conexões.',link('matriz','Matriz'))+
 `<label class="wide">Disciplina em foco<select id="focus-code">${mandatoryCourses().map(k=>`<option value="${k.code}" ${k.code===c.code?'selected':''}>${k.code} · ${escape(k.name)}</option>`).join('')}</select></label>
 <div class="flow">${panel('Pré-requisitos',nodes(data.prerequisites[c.code]))}<b>→</b>
 ${panel('Em foco',`<h3>${escape(c.name)}</h3>${pill(c.status)}<p>${c.hours}h · ${trackLabel(c.period)}</p><button class="button primary" data-open-course="${c.code}">Ver disciplina</button>`)}<b>→</b>
 ${panel('É requisito para',nodes(Object.keys(data.prerequisites).filter(k=>data.prerequisites[k].includes(c.code))))}</div><p class="muted">Uma disciplina à direita pode exigir outros pré-requisitos. Selecione-a para conferir.</p>`;
}
function absenceView(){
 const courses=termSubjects();
 if(!courses.length)return '';
 return panel('Controle de faltas','<p>Use a mesma unidade para o total previsto e as faltas. Confira o mínimo de presença com o professor. O percentual inicial é apenas um exemplo.</p>'+courses.map(c=>{
 const key=data.currentSemester+'-'+c.code;
 const [n,m,r]=state.extra.absence[key]||[c.hours||60,0,75];
 const left=Math.floor(n*(100-r)/100)-m;
 return `<form class="entry" data-abs="${key}"><strong>${escape(c.name)}</strong>${field('Total previsto','total',n,1)}${field('Faltas','missed',m)}${field('Mínimo (%)','pct',r,0,100)}${action('Registrar')}<output>${state.extra.absence[key]?(left<0?'Limite excedido em '+(-left):'Margem de faltas: '+left):'Informe os valores para calcular.'}</output></form>`;
 }).join(''));
}
function forecast(limit,hours=10000){
 const queue=pendingCourses().sort((a,b)=>a.period-b.period);
 const done=new Set(mandatoryCourses().filter(c=>['completed','exempt','enrolled'].includes(c.status)).map(c=>c.code));
 const terms={};let [y,t]=data.currentSemester.split('.').map(Number);
 for(let i=0;i<100&&queue.length;i++){
  if(t===2)y++;t=t===2?1:2;
  if(y>2099)break;
  const ready=[];let left=hours;
  for(const c of queue){
   if(ready.length>=limit)break;
   if(c.hours<=left&&data.prerequisites[c.code].every(code=>done.has(code))){ready.push(c);left-=c.hours}
  }
  if(!ready.length)break;
  const term=y+'.'+t;
  terms[term]=ready;
  for(const c of ready){queue.splice(queue.indexOf(c),1);done.add(c.code)}
 }
 return {terms,remaining:queue.length,last:Object.keys(terms).at(-1)||data.currentSemester};
}
function simPage(){
 return pageHeading('Simuladores','Explore cenários sem alterar as notas ou o plano salvo.',link('planejamento','Ver meu plano'))+
 '<div class="dual">'+panel('Previsão de formatura',`<p>Simule um novo percurso pela ordem da matriz, respeitando pré-requisitos. Considera aprovação nas matérias atuais e oferta em todos os semestres.</p><div class="pair">${field('Máximo de matérias','cap',state.extra.limit,1,12)}${field('Horas por semestre','budget',state.extra.budget,1,10000)}</div><div id="forecast"></div>`)+
 panel('Simulador de CR',`<p>Use créditos ou horas conforme o cálculo da sua faculdade. Mantenha a mesma unidade em todos os pesos.</p><form id="cr-form"><div class="pair">${field('CR atual','cr',data.officialCr??0,0,10,0.01)}${field('Peso já cursado','weight','',0,100000,0.01)}</div><div id="rows">${crRow()}</div><div class="tabs">${button('add-grade','+ Nota')}${action('Calcular CR')}</div><output id="cr-result"></output></form>`)+'</div>'+panel('Revisão dos requisitos',requirements()+'<p>Confira também estágio, TCC, extensão e optativas no histórico. A previsão cobre apenas as disciplinas da matriz.</p>');
}
function crRow(){return `<div class="pair">${field('Nota prevista','grade','',0,10,0.01)}${field('Peso','load','',0.01,10000,0.01)}${button('remove-grade','Remover')}</div>`}
function drawForecast(){
 if(!state.program.complete){app.querySelector('#forecast').innerHTML=programHint();app.querySelectorAll('[name=cap],[name=budget]').forEach(el=>el.disabled=true);return}
 const el=app.querySelector('[name=cap]'),box=app.querySelector('#forecast');
 const budget=app.querySelector('[name=budget]');
 if(!budget.checkValidity()){box.textContent='Confira o limite de horas.';return}
 if(!el.checkValidity()){box.textContent='Escolha de 1 a 12 matérias.';return}
 const f=forecast(+el.value,+budget.value);
 box.innerHTML=`<output>${f.remaining?'Há pendências sem previsão. Confira o limite de horas.':'Fim estimado das disciplinas · '+f.last}</output>${Object.entries(f.terms).map(([k,v])=>`<details><summary>${k} · ${v.length} disc. · ${v.reduce((a,c)=>a+c.hours,0)}h</summary>${v.map(c=>`<p>${escape(c.name)}</p>`).join('')}</details>`).join('')}${!f.remaining&&Object.keys(f.terms).length?button('apply','Usar este plano',true):''}`;
}
let month=new Date(),dayFilter='';
function allEvents(){
 return [...state.extra.events.map((e,index)=>({...e,index})),...bulletins,...datedExams()].sort((a,b)=>a.day.localeCompare(b.day));
}
function eventsHtml(list){
 return list.map(e=>`<div class="event ${e.done?'done':''}"><div><small>${e.day.split('-').reverse().join('/')} · ${escape(e.kind)}</small><b>${escape(e.label)}</b></div>${e.exam?'<button class="button" data-score="'+e.exam+'">Notas</button>':e.index==null?'':button('done-'+e.index,e.done?'Reabrir':'Concluir')+button('delete-'+e.index,'Excluir')}</div>`).join('')||'<p class="muted">Nenhum compromisso neste intervalo.</p>';
}
function upcoming(){const items=allEvents().filter(e=>!e.done&&e.day>=isoDay(new Date())).slice(0,3);return items.length?panel('Próximos prazos',eventsHtml(items)):''}
function dateFields(){return `<label>Data<input type="date" required min="2000-01-01" max="2099-12-31" name="day" value="${dayFilter||isoDay(new Date())}"></label><label>Tipo<select name="kind">${['Prova','Trabalho','Matrícula','Trancamento','Evento','Prazo'].map(s=>'<option>'+s+'</option>').join('')}</select></label><label>Descrição<input name="label" maxlength="150" placeholder="Ex. Prova de Cálculo" required></label>`}
function agendaPage(){
 const y=month.getFullYear(),m=month.getMonth(),items=allEvents().filter(e=>e.day.startsWith(isoDay(month).slice(0,7)));
 const dates=Array.from({length:new Date(y,m+1,0).getDate()},(_,i)=>{
 const day=isoDay(new Date(y,m,i+1));
 return `<button data-day="${day}" aria-label="${day}" class="${items.some(e=>e.day===day)?'dot':''} ${day===dayFilter?'chosen':''} ${day===isoDay(new Date())?'today':''}">${i+1}</button>`;
 });
 return pageHeading('Agenda acadêmica','Organize provas, entregas e prazos. Consulte as datas oficiais no portal.',portal)+
 '<div class="dual">'+panel(month.toLocaleDateString('pt-BR',{month:'long',year:'numeric'}),`<div class="tabs">${button('prev','‹ Anterior')}${button('today','Hoje')}${button('next','Próximo ›')}</div><div class="dates">${'DSTQQSS'.split('').map(s=>'<b>'+s+'</b>').join('')}${'<span></span>'.repeat(new Date(y,m,1).getDay())}${dates.join('')}</div>${dayFilter?button('month','Ver mês inteiro'):''}${eventsHtml(items.filter(e=>!dayFilter||dayFilter===e.day))}`)+panel('Novo compromisso',`<form class="stack" id="event-form">${dateFields()}${action('Adicionar à agenda')}</form>`)+'</div>';
}
function helpPage(){
 return pageHeading('Assistente acadêmico','Consulte seu percurso e os pré-requisitos da matriz.')+panel('Como posso ajudar?',`<div class="tabs">${['Quando termino?','O que posso cursar?','Próximos prazos','Minhas faltas'].map(x=>button('ask',x)).join('')}</div><form class="stack" id="ask-form"><label>Pergunta<input name="question" maxlength="450" required placeholder="Ex. O que preciso para cursar TMT0002?"></label>${user&&config.ai?'<label class="consent"><input type="checkbox" name="ai"> Usar IA da OpenAI para esta resposta. Envia a pergunta e a orientação local abaixo, que pode incluir dados acadêmicos. Evite informações pessoais.</label>':''}${action('Perguntar')}</form><p class="muted">A consulta local usa regras para interpretar perguntas sobre prazos, faltas, CR, disciplinas e formatura. Confira decisões de matrícula com a coordenação.</p><output id="answer" aria-live="polite"></output>`);
}
function advise(text){
 if(!state.program.complete&&/formatur|termin|formo|conclu/.test(normalize(text)))return 'Complete e confirme sua matriz no perfil para estimar o término.';
 const q=normalize(text.trim()),p=pendingCourses(),f=forecast(state.extra.limit,state.extra.budget);
 const c=mandatoryCourses().sort((a,b)=>b.name.length-a.name.length).find(c=>q.includes(normalize(c.code))||q.includes(normalize(c.name)));
 if(c&&c.status==='enrolled'&&/nota|media|preciso tirar/.test(q)){const g=gradeData(c);return c.name+' · Média: '+showMark(g.r.average)+' · '+needed(g.r,g.target)}
 if(c)return [c.name,STATUS[c.status],prerequisiteMessage(c),'É requisito para: '+(mandatoryCourses().filter(a=>data.prerequisites[a.code].includes(c.code)).map(a=>a.name).join(', ')||'nenhuma disciplina da matriz')].join('\n');
 if(/formatur|termin|formo|conclu/.test(q))return `Restam ${p.length} disciplinas pendentes. Com até ${state.extra.limit} matérias e ${state.extra.budget}h por semestre, a previsão da matriz é ${f.remaining?'incompleta':f.last}. Isso pressupõe aprovação e oferta regular. Verifique os requisitos de horas no simulador.`;
 if(/praz|agenda|prova|entrega/.test(q))return allEvents().filter(e=>!e.done&&e.day>=isoDay(new Date())).slice(0,5).map(e=>e.day.split('-').reverse().join('/')+' · '+e.label).join('\n')||'Sem próximos prazos cadastrados.';
 if(/faltas|frequencia/.test(q))return tracked().map(c=>{const a=state.extra.absence[data.currentSemester+'-'+c.code];return c.name+' · '+(a?a[1]+' falta(s), limite de '+Math.floor(a[0]*(100-a[2])/100):'sem registro')}).join('\n')||'Selecione as matérias na aba Semestre.';
 if(/\bcr\b|media|nota/.test(q))return 'CR informado: '+(data.officialCr??'não registrado')+'. Use Simuladores para prever seu CR ou Notas para calcular médias.';
 if(/cursar|materia|disciplin|disponive|liberad/.test(q)){
  const ctx=plannerContext();
  return 'Possibilidades para '+PLAN_SEMESTERS[0]+', considerando aprovação nas matérias atuais e sujeitas à oferta: '+(p.filter(c=>planEligibility(c.code,PLAN_SEMESTERS[0],ctx).allowed).map(c=>c.name).join(', ')||'nenhuma');
 }
 return 'Informe o código da disciplina para ver os pré-requisitos ou pergunte sobre formatura, faltas, CR e prazos.';
}
let dirty=false,sending=false,conflict=false;
async function api(path,body){
 if(preview&&body)throw Error('Saia da demonstração para usar sua conta.');
 const r=await fetch('/api/'+path,{cache:'no-store',headers:{'Content-Type':'application/json','X-Percurso':'1'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 if(!r.headers.get('content-type')?.includes('application/json'))throw Error('Servidor indisponível.');
 const res=await r.json();
 if(!r.ok)throw Error(res.error||'Não foi possível concluir.');
 return res;
}
async function sessionInfo(){
 if(!['http:','https:'].includes(location.protocol)||!document.querySelector('meta[name=campus-server]'))return;
 config=await api('session');server=true;user=config.user;bulletins=config.events;reviews=config.reviews;
 if(user)document.querySelector('#save-status').textContent='Conta · '+user.name;
}
async function syncState(){
 dirty=true;if(sending||conflict)return;
 const label=document.querySelector('#save-status');
 sending=true;label.textContent='Salvando…';
 try{
  while(dirty){
   dirty=false;
   const result=await api('sync',{revision:user.revision,snapshot:state,uid:user.id});
   user.revision=result.revision;
  }
  label.textContent='Salvo na conta';
 }catch(e){dirty=true;conflict=true;label.textContent='Não sincronizado · baixe backup';toast(e.message+' Baixe um backup antes de recarregar.')}
 finally{sending=false}
}
window.addEventListener('beforeunload',e=>{if(dirty||sending){e.preventDefault();e.returnValue=true}});
function accountPage(){
 const local=panel('Neste navegador','<p>O modo local funciona sem conta. Para transferir o percurso, baixe o backup, entre na conta de destino e restaure o arquivo em Histórico.</p><div class="tabs">'+button('backup','Baixar backup')+link('historico','Notas e restauração')+'</div>');
 const auth=server?panel('Acesso ao servidor',`${config.oidc?'<a class="button primary" href="/login">Entrar pela instituição</a>':''}${config.password?'<form class="stack" id="login-form"><label>Usuário<input name="name" autocomplete="username" required maxlength="60"></label><label>Senha<input name="password" type="password" autocomplete="current-password" required></label>'+action('Entrar')+'</form>':''}<p>Ao entrar, você verá apenas os dados salvos na conta. Os dados locais continuam separados.</p>`):panel('Acesso institucional','<p>Você está na edição local. Para usar contas, revisão de planos e avisos institucionais, abra a edição com servidor incluída no ZIP.</p>');
 return pageHeading('Minha conta','Gerencie o acesso e as cópias dos seus dados.')+(user?panel(escape(user.name),'<p>As alterações são salvas no servidor desta plataforma.</p><div class="tabs">'+(user.admin?link('gestao','Coordenação'):'')+link('perfil','Perfil')+button('logout','Sair')+'</div>')+reviewList():('<div class="dual">'+auth+local+'</div>'));
}
function reviewList(){
 return panel('Planos enviados',reviews.map(r=>`<article class="review"><b>${escape(r.name)} · ${escape(r.stamp)}</b><pre>${escape(r.plan)}</pre><p>${escape(r.comment||'Aguardando parecer')}</p>${user.admin?`<form class="stack" data-reply="${r.id}"><label>Parecer<textarea name="comment" required maxlength="1200">${escape(r.comment)}</textarea></label>${action('Enviar parecer')}</form>`:''}${r.mine?button('revoke-'+r.id,'Excluir envio'):''}</article>`).join('')||'<p>Nenhum plano enviado.</p>');
}
function adminCatalog(){
 const canPublish=state.program.complete&&!state.program.preset;
 return panel('Matrizes disponíveis',`<p>Cadastre e confira as disciplinas no perfil. Ao publicar, os alunos poderão escolher a matriz no perfil deles. Atualizações não alteram cópias já salvas.</p>${canPublish?button('catalog','Publicar matriz atual',true):link('perfil','Preparar matriz')}${(config.curricula||[]).map(c=>`<div class="event">${labelProgram(c.program)}${button('retire-'+c.id,'Retirar')}</div>`).join('')}`);
}
function adminPage(){
 if(!user?.admin)return pageHeading('Coordenação','Acesso reservado aos responsáveis cadastrados.',link('conta','Conta'));
 return pageHeading('Coordenação','Publique avisos e responda aos planos enviados pelos alunos.')+adminCatalog()+'<div class="dual">'+offerings(true)+panel('Calendário da turma','<form class="stack" id="publish">'+dateFields()+action('Publicar para a turma')+'</form>'+bulletins.map(e=>`<div class="event">${escape(e.day+' · '+e.label)}${button('unpublish-'+e.id,'Retirar')}</div>`).join(''))+reviewList()+'</div>';
}
function planText(){
 return PLAN_SEMESTERS.map(term=>{
 const group=pendingCourses().filter(c=>state.plan[c.code]===term);
 return group.length?term+' · '+group.reduce((a,c)=>a+c.hours,0)+'h\n'+group.map(c=>c.code+' '+c.name).join('\n'):'';
 }).filter(Boolean).join('\n\n');
}
async function reloadLists(){
 const next=await api('session');
 if(next.user?.id!==user?.id)throw Error('Conta alterada. Recarregue a página.');
 bulletins=next.events;reviews=next.reviews;config.offers=next.offers;config.curricula=next.curricula;render();
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||!data)return;
 const key=b.dataset.do;
 if(b.dataset.flow){selectedCode=b.dataset.flow;render();return}
 if(b.dataset.day){dayFilter=b.dataset.day;render();return}
 if(!key)return;
 try{
 const [cmd,id]=key.split('-');
 if(['done','delete'].includes(cmd)){
  if(cmd==='delete'){if(!confirm('Excluir este compromisso?'))return;state.extra.events.splice(+id,1)}
  else state.extra.events[id].done=!state.extra.events[id].done;
  save();render();return;
 }
 if(cmd==='pick'){
   const o=config.offers.find(t=>t.id===+id);
   const slot=validateSlots([o],catalog)[0];
   if(slotPool().some(r=>Object.keys(slot).every(k=>r[k]===slot[k])))return toast('Aula já registrada.');
   if(slotPool().length>=2000)return toast('Limite de horários atingido.');
   const c=effectiveCourse(o.code);
   if(c.status!=='enrolled'&&!confirm('Marcar '+c.name+' como cursando e atualizar o plano?'))return;
   state.statuses[o.code]='enrolled';slotPool().push(slot);save();render();toast('Horário incluído. Confira a grade.');return;
 }
 if(key==='catalog'){
  if(dirty||sending)return toast('Aguarde a sincronização antes de publicar.');
  if(confirm('Publicar os nomes, códigos, períodos, horas e pré-requisitos de '+state.program.title+' para as contas desta instituição? Isso atualiza a versão de mesmo nome.')){await api('catalog',{});await reloadLists();toast('Matriz publicada.')}
  return;
 }
 if(['retire','revoke','unpublish','withdraw'].includes(cmd)){
  if(confirm('Remover este registro compartilhado?')){await api(cmd,{id:+id});await reloadLists()}return;
 }
 switch(key){
 case 'backup': document.querySelector('#backup').click();break;
 case 'a':case 'b':state.extra.useB=key==='b';save();refreshWeek();if(document.querySelector('#offers'))document.querySelector('#offers').innerHTML=offerings();break;
 case 'compare':showAlt=!showAlt;refreshWeek();break;
 case 'month':case 'prev':case 'next':case 'today':
  dayFilter='';month=key==='today'?new Date():new Date(month.getFullYear(),month.getMonth()+(key==='prev'?-1:key==='next'?1:0),1);render();break;
 case 'add-grade':document.querySelector('#rows').insertAdjacentHTML('beforeend',crRow());break;
 case 'remove-grade':if(document.querySelectorAll('#rows .pair').length>1)b.closest('.pair').remove();else toast('Informe pelo menos uma nota.');break;
 case 'apply':{
  const limit=+app.querySelector('[name=cap]').value,budget=+app.querySelector('[name=budget]').value,f=forecast(limit,budget);
  if(f.remaining||!confirm('Substituir o planejamento salvo por esta simulação?'))break;
  state.extra.limit=limit;state.extra.budget=budget;state.plan={};
  for(const [term,courses] of Object.entries(f.terms))for(const c of courses)state.plan[c.code]=term;
  refreshData();save();location.hash='planejamento';break;
 }
 case 'share':{
  const text=planText();if(!text)return toast('Planeje pelo menos uma disciplina.');
  document.querySelector('#share-output').innerHTML=panel('Revisar antes de compartilhar','<pre>'+escape(text)+'</pre><div class="tabs">'+button('copy','Copiar texto')+(user?button('send','Enviar à coordenação',true):link('conta','Entrar para enviar'))+'</div>');break;
 }
 case 'copy':await navigator.clipboard.writeText(planText());toast('Plano copiado.');break;
 case 'send':if(confirm('Enviar este plano com o seu usuário para a coordenação?')){await api('share',{plan:[state.program.title,state.program.school,state.program.version].filter(Boolean).join(' · ')+'\n'+planText()});await reloadLists();location.hash='conta'}break;
 case 'logout':if(dirty||sending)return toast('Confira o salvamento antes de sair.');await api('logout',{});location.reload();break;
 case 'ask':app.querySelector('[name=question]').value=b.textContent;app.querySelector('#ask-form').requestSubmit();break;
 }
 }catch(err){toast(err.message)}
});
document.addEventListener('input',e=>{if(['cap','budget'].includes(e.target.name))drawForecast();if(e.target.id==='focus-code'){selectedCode=e.target.value;render()}});
document.addEventListener('submit',async e=>{
 const f=e.target;
 if(!f.matches('#offer,#cr-form,#event-form,#ask-form,#login-form,#publish,[data-abs],[data-reply]'))return;
 e.preventDefault();const fd=new FormData(f),v=Object.fromEntries(fd);
 try{
 if(f.dataset.abs){
 if(+v.missed>+v.total)return toast('As faltas ultrapassam o total previsto.');
 state.extra.absence[f.dataset.abs]=[+v.total,+v.missed,+v.pct];save();render();
 }else if(f.dataset.reply){await api('reply',{id:+f.dataset.reply,comment:v.comment});await reloadLists()}
 else if(f.id==='login-form'){await api('login',v);location.hash='inicio';location.reload()}
 else if(f.id==='offer'){await api('offer',{...v,program:courseKey(),day:+v.day});await reloadLists()}
 else if(f.id==='publish'){await api('publish',v);await reloadLists()}
 else if(f.id==='event-form'){
 if(!v.label.trim()||!validDay(v.day)||state.extra.events.length>=2000)return toast('Confira o compromisso e o limite de 2.000 eventos.');
 state.extra.events.push({...v,done:false});month=new Date(v.day+'T12:00');dayFilter='';save();render();
 }else if(f.id==='cr-form'){
 let total=+v.weight,sum=total*+v.cr;
 const loads=fd.getAll('load');fd.getAll('grade').forEach((g,i)=>{sum+=g*loads[i];total+=+loads[i]});
 app.querySelector('#cr-result').textContent='CR estimado · '+decimal(sum/total);
 }else{
 const answer=app.querySelector('#answer'),local=advise(v.question);
 answer.textContent=local;
 if(v.ai&&confirm('Enviar sua pergunta e este resumo à OpenAI?\n\n'+local)){const res=await api('ai',{question:v.question,context:local});answer.textContent=local+'\n\nIA · '+res.answer}
 }
 }catch(err){toast(err.message)}
});

// Boletim pessoal. O histórico oficial e as avaliações têm fontes independentes.
let preview=false, previewSource, bookFilter='all', bookQuery='', editing='', scratch=[],goal=7;
const sheet=document.querySelector('#score-dialog');
const chartColors=['#345ce6','#8356d9','#dd7838','#147b91','#cc4e73','#4964b7'];
function symbol(key,size=20){
 const paths={
  chart:'M4 20V12M10 20V5M16 20V9M22 20V3',
  check:'M4 12l5 5L20 6', flag:'M5 21V4q4-3 8 0t8 0v10q-4 3-8 0t-8 0',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2',
  book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  arrow:'M4 12h16m-6-6 6 6-6 6', pencil:'m4 16 12-12 4 4L8 20l-5 1zM14 6l4 4',
  plus:'M5 12h14M12 5v14',cross:'m6 6 12 12m0-12L6 18',calc:'M5 2h14v20H5ZM8 6h8v3H8ZM9 13h.1M15 13h.1M9 17h.1M15 17h.1',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  warn:'M12 3 2 21h20zM12 10v4m0 3v.2',calendar:'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 15h3m3 0h2',
  down:'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4',
  eye:'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'
 };
 return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
}
const isMarked=r=>r.grade!==''&&r.grade!=null;
const showMark=n=>n==null?'—':decimal(n);
const requiredMark=x=>Math.max(0,Math.ceil((x-1e-9)*100)/100);
const localDate=delta=>{const d=new Date();d.setDate(d.getDate()+delta);return isoDay(d)};
function enterPreview(){
 if(preview||state.profile)return;
 previewSource=state;
 state=emptyState();preview=true;
 state.profile=newProfile();state.profile.name='Alex';state.profile.categories=[];
 state.program={...blankProgram(),title:'Ciência da Computação',school:'Exemplo'};
 const samples=[
 ['MAT101','Cálculo I',5.5,2,1,'Prova 2'],
 ['INF204','Estruturas de Dados',8.5,4,2,'Projeto'],
 ['BDD120','Banco de Dados',9,8,3,'Trabalho prático'],
 ['MAT207','Álgebra Linear',6.5,11,1,'Prova 2'],
 ['INF121','Programação Web',9.5,17,2,'Projeto final']];
 for(const [code,name,grade,offset,weight,exam] of samples){
  state.program.rows.push({code,name,hours:60,period:2,deps:[]});
  state.statuses[code]='enrolled';
  state.assessments[code]=[{name:'Prova 1',weight:1,grade,date:localDate(-14)},{name:exam,weight,grade:'',date:localDate(offset)}];
 }
 refreshData();render();window.scrollTo(0,0);
}
function leavePreview(){
 if(!preview)return;
 preview=false;state=previewSource;previewSource=null;draftProgram=null;draftProfile=null;draftWarnings=[];importedHistory=false;
 bookQuery='';bookFilter='all';planAdjustments=[];refreshData();
}
function startScreen(){
 return `<section class="launch"><div class="intro"><div class="eyebrow">MEU PERCURSO &nbsp; / &nbsp; VIDA ACADÊMICA</div>
 <h1>Quanto falta para<br>atingir sua <em>meta?</em></h1>
 <p>Importe seu histórico para organizar matérias e notas automaticamente. Depois, simule resultados e acompanhe as próximas provas.</p>
 <div class="tabs"><a class="button primary" href="#perfil">Importar histórico PDF ${symbol('arrow',17)}</a><button class="button" data-book="preview">Ver demonstração</button></div>
 <a class="start-login" href="#conta">${server?'Entrar na conta':'Transferir meus dados'} ↗︎</a></div>
 <div class="sample"><div class="spread"><b>${symbol('calc')} Simulador rápido</b><span>Exemplo</span></div>
 <div class="sample-number"><span id="sample-n">8,5</span><small> / 10</small></div><div id="sample-caption">Nota necessária na segunda prova</div>
 <label>Nota da primeira prova <strong id="sample-grade">5,5</strong><input aria-label="Nota da primeira prova" id="sample-slider" type="range" min="0" max="10" step=".1" value="5.5"></label>
 <div class="spread"><small>Duas provas com pesos iguais</small><b>Meta 7,0</b></div></div></section>
 <section class="quick"><div><h2>Comece com uma matéria</h2><p>Você pode completar seu curso e importar o histórico depois.</p></div>
 <form id="fast-start"><label>Seu curso<input required name="program" maxlength="160" placeholder="Ex. Psicologia"></label><label>Primeira matéria<input required name="subject" maxlength="200" placeholder="Ex. Anatomia"></label><label>Semestre<input name="term" required pattern="20[0-9]{2}[.][12]" value="${data.currentSemester}"></label><button class="button primary">Lançar notas</button></form></section>
 <div class="start-options"><a href="#perfil">${symbol('book')} Configurar curso manualmente</a><button id="import-backup">${symbol('down')} Restaurar backup</button></div>`;
}
// A dated pending subject is available for tracking but is not proof of enrollment.
function tracked(){
 const active=currentCourses();
 for(const c of catalog.values()){
  if(c.status==='pending' && c.semester===data.currentSemester && c.grade==null && !state.statuses[c.code])active.push(c);
 }
 return active.filter(c=>included(c.code));
}
let subjectKey='',termKey='',lastPage='',importInfo=[],lastProfile;
function resetFilters(){
 resetPicks();listMode='report';
 subjectKey=termKey=bookQuery='';bookFilter='all';
}
function reportRows(){
 const items=tracked().map(c=>({...gradeData(c),term:data.currentSemester}));
 const active=new Set(items.map(g=>g.c.code));
 const past=data.history.map((c,index)=>({c,index,term:c.semester,status:c.status,rows:[],r:{average:c.grade}}))
 .filter(g=>included(g.c.code)&&!(active.has(g.c.code)&&g.term===data.currentSemester&&['pending','enrolled'].includes(g.status)&&g.c.grade==null))
 .sort((a,b)=>Number(a.term==='Sem data')-Number(b.term==='Sem data')||b.term.localeCompare(a.term)||a.c.name.localeCompare(b.c.name,'pt-BR'));
 return items.concat(past);
}
function matchesSubject(g){
 return (!subjectKey||subjectKey===g.c.code)&&(!termKey||g.term===termKey)
 &&normalize(g.c.name+' '+g.c.code).includes(normalize(bookQuery.trim()))
 &&(bookFilter==='all'||(bookFilter==='active'?g.index==null:bookFilter==='pending'?g.c.status==='pending':bookFilter==='new'?g.r.average==null:g.status===bookFilter));
}
function filterBar(items){
 const courses=[...new Map(items.map(g=>[g.c.code,g.c])).values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
 const opts=(arr,key)=>arr.map(([v,label])=>`<option value="${escape(v)}" ${key===v?'selected':''}>${escape(label)}</option>`).join('');
 return `<div class="report-filters">
 <input id="find-grade" type="search" aria-label="Buscar por nome ou código" placeholder="Nome ou código" value="${escape(bookQuery)}">
 <select id="by-subject" aria-label="Filtrar por matéria">${opts([['','Todas as matérias'],...courses.map(c=>[c.code,c.name+' · '+c.code])],subjectKey)}</select>
 <select id="by-term" aria-label="Filtrar por semestre">${opts([['','Todos os semestres'],...[...new Set(items.map(g=>g.term))].map(t=>[t,t])],termKey)}</select>
 <select id="filter-grade" aria-label="Filtrar por situação">${opts([['all','Todas as situações'],['active','Em acompanhamento'],['completed','Concluídas'],['exempt','Dispensadas'],['pending','Pendentes'],['attention','Abaixo da meta'],['good','Na meta ou acima'],['new','Sem nota']],bookFilter)}</select>
 <button type="button" class="button" data-book="clear">Limpar</button></div>`;
}
function reportList(items){
 const visible=items.filter(matchesSubject);
 const selected=visible.filter(g=>g.index==null),history=visible.filter(g=>g.index!=null);
 const groups=new Map();
 for(const g of history){
  if(!groups.has(g.term))groups.set(g.term,[]);
  groups.get(g.term).push(g);
 }
 const label='';
 if(!visible.length)return '<p class="empty">'+(items.length?'Nenhum resultado. Limpe os filtros para ver todas as matérias.':state.excluded?.length?'Abra Fora dos cálculos para incluir disciplinas.':'Adicione uma matéria ou importe seu histórico.')+'</p>';
 return label+(selected.length?`<h3 class="term-label">Acompanhamento · ${data.currentSemester}</h3>${selected.map((g,i)=>pickRow(g.c,scoreLine(g,i))).join('')}`:'')+
 [...groups].map(([term,rows])=>`<h3 class="term-label">${term==='Sem data'?'Sem período informado':term} · Histórico</h3>${rows.map(({c,index})=>pickRow(c,`<button type="button" class="official-line" data-edit-history="${index}"><span><b>${escape(c.name)}</b><small>${escape(c.code)} · ${c.hours} h</small></span>${pill(c.status)}<strong>${showMark(c.grade)}</strong></button>`)).join('')}`).join('');
}
function summaryCards(items){
 const graded=data.history.filter(g=>included(g.code)&&g.grade!=null&&g.status!=='exempt');
 const mean=graded.length?graded.reduce((v,g)=>v+g.grade,0)/graded.length:null;
 const latest=[...courseHistory(data.history.filter(c=>included(c.code)),data.currentSemester).values()];
 const count=status=>latest.filter(r=>r.status===status).length;
 return `<div class="kpis">${metric(state.excluded?.length?'Média selecionada':'Média do histórico',showMark(mean),'Média simples · '+graded.length+' com nota','chart','primary-kpi')}${metric('Concluídas',count('completed'),count('exempt')+' dispensadas à parte','flag')}${metric('Pendentes',count('pending'),'Na seleção','warn')}${metric('Acompanhamento',items.filter(g=>g.index==null).length,'Matérias de '+data.currentSemester,'check')}</div>`;
}
function termSubjects(){
 return tracked().filter(c=>matchesSubject({...gradeData(c),term:data.currentSemester}));
}
function semesterReport(){
 const items=reportRows();
 return `<section class="paper synced"><div class="spread"><h2>Minhas matérias</h2>${link('notas','Ver notas')}</div>${selectionPanel(items)}</section>`;
}
function updateReport(){
 const items=reportRows();
 resetPicks();clearWork();app.querySelector('#marks-list').innerHTML=reportList(items);redrawBulk();
 if(currentView==='semestre'){
  refreshWeek();
  app.querySelector('#attendance').innerHTML=absenceView();
 }else{
  const paper=app.querySelector('.print-grades');
  if(paper)paper.innerHTML=printScores(items.filter(matchesSubject));
 }
}
function printScores(items){
 return items.filter(g=>g.index==null).map(g=>`<h3>${escape(g.c.name)}</h3>${g.rows.map(r=>`<p>${escape(r.name)} · Peso ${number(r.weight)} · Nota ${showMark(isMarked(r)?r.grade:null)} · ${r.date||''}</p>`).join('')}`).join('');
}

function gradeData(c){
 const rows=assessmentsFor(c.code), target=state.targets[c.code]??7, r=calculateGrades(rows,target);
 const done=rows.filter(isMarked).length;
 const status=r.average===null?'new':r.average+1e-9<target?'attention':'good';
 return {c,rows,target,r,done,status};
}
function needed(r,t){
 if(r.final)return r.average+1e-9>=t?'Meta atingida':'Abaixo da meta';
 if(r.required>10+1e-9)return 'Meta fora de alcance';
 if(r.required<=1e-9)return 'Meta garantida pelos pesos';
 return 'Precisa de '+decimal(requiredMark(r.required))+(r.average==null?' de média':' no restante');
}
function datedExams(){
 return tracked().flatMap(c=>assessmentsFor(c.code).filter(r=>r.date).map(r=>({kind:'Avaliação',label:(r.name||'Avaliação')+' · '+c.name,day:r.date,exam:c.code,done:isMarked(r)})));
}
function metric(label,num,desc,icon,tone=''){
 return `<section class="kpi ${tone}"><div>${symbol(icon,18)} ${label}</div><b>${num}</b><small>${desc}</small></section>`;
}
function scoreLine({c,r,rows,done,status,target},i){
 const color=chartColors[i%chartColors.length];
 return `<button type="button" class="scoreline" data-score="${c.code}" style="--course:${color}" aria-label="Editar notas de ${escape(c.name)}">
 <span class="course-badge">${escape(c.name.trim().split(/\s+/).filter(n=>n.length>2).slice(0,2).map(x=>x[0]).join('').toUpperCase()||c.code.slice(0,2))}</span>
 <span class="subject-title"><b>${escape(c.name)}</b><small>${c.status==="pending"?"Pendente · ":""}${done} de ${rows.length} notas · Meta ${decimal(target)}</small></span>
 <span class="grade-track"><i style="width:${(r.average||0)*10}%"></i><u style="left:${target*10}%"></u></span>
 <b class="score-val">${showMark(r.average)}</b>
 <span class="score-note ${status}">${needed(r,target)}</span>${symbol('pencil',16)}</button>`;
}
function board(full=false){
 const items=reportRows(), synced=data.history.length>0, list=items.filter(g=>g.index==null), graded=list.filter(s=>s.done), n=graded.length;
 const mean=n?graded.reduce((a,b)=>a+b.r.average,0)/n:null;
 const below=list.filter(g=>g.status==='attention').length, done=list.reduce((a,g)=>a+g.done,0),total=list.reduce((a,g)=>a+g.rows.length,0);
 const next=allEvents().filter(e=>!e.done&&e.day>=localDate(0)).slice(0,4);
 const past=datedExams().filter(e=>!e.done&&e.day<localDate(0));
 const visible=items.filter(matchesSubject);
 const heading=full?'Minhas notas':state.profile?.name?'Olá, '+escape(state.profile.name)+'!':synced?'Meu percurso':'Meu semestre';
 const action='<button class="button primary" data-book="add">'+symbol('plus',18)+' Matéria</button>';
 const buttons='<div class="tabs">'+(catalog.size?'<button id="select-courses" class="button">Ajustar semestre</button>':'')+action+'</div>';
 const dates=next.map(e=>{
 const d=new Date(e.day+'T12:00');
 return `<button class="deadline" ${e.exam?'data-score="'+e.exam+'"':'data-book="agenda" data-date="'+e.day+'"'}>
 <span>${d.getDate()}<small>${d.toLocaleString('pt-BR',{month:'short'}).replace('.','')}</small></span><div><b>${escape(e.label)}</b><small>${e.day===localDate(0)?'Hoje':e.day===localDate(1)?'Amanhã':d.toLocaleString('pt-BR',{weekday:'long'})}</small></div></button>`;
 }).join('');

 const info=synced?`<div class="sync-info"><b>Histórico integrado</b> · ${data.history.length} registros${data.officialHours!=null?' · '+number(data.officialHours)+' h cumpridas':''}<a href="#historico">Revisar histórico →</a>${items.some(g=>g.index==null&&g.c.status==='pending')?'<p>As pendências com data deste semestre estão disponíveis para acompanhamento. Confira sua matrícula no portal da faculdade.</p>':''}${importInfo.length?'<details><summary>Detalhes da importação</summary>'+importInfo.map(t=>'<p>'+escape(t)+'</p>').join('')+'</details>':''}</div>`:'';
 return `<div class="booktop"><div><div class="eyebrow">${labelProgram(state.program)}</div><h1>${heading}</h1></div>${buttons}</div>
 ${info}${synced?summaryCards(items):`<div class="kpis">${metric('Média parcial',showMark(mean),n?n===1?'1 matéria com nota':'Média simples de '+n+' matérias':'Aguardando sua primeira nota','chart','primary-kpi')}${metric('Na meta ou acima',(n-below)+'<small> / '+list.length+'</small>',(list.length-n)+' sem notas lançadas','flag')}${metric('Abaixo da meta',below,below?'Confira a nota necessária':'Nenhuma média abaixo da meta','warn',below?'alert-kpi':'')}${metric('Notas lançadas',done+'<small> / '+total+'</small>',total-done===1?'1 avaliação sem nota':(total-done)+' avaliações sem nota','check')}</div>`}
 <div class="bookgrid ${full?'bookfull':''}"><section class="paper"><div class="spread"><h2>Disciplinas</h2>${full&&listMode==='report'?'<div class="tabs"><button data-book="csv" class="button">CSV ↓</button><button data-book="print" class="button">Imprimir / PDF</button></div>':'<a href="#notas">Ver notas →</a>'}</div>
 ${synced&&n?`<p class="partial-note">Média parcial de ${data.currentSemester} · <b>${showMark(mean)}</b> em ${n} ${n===1?"matéria":"matérias"} com avaliações lançadas</p>`:""}${selectionPanel(items)}
 <p class="key-note">${synced?'As notas finais vêm do histórico. O traço indica que não há nota informada. ':''}As avaliações do semestre têm média ponderada e meta pessoal.</p></section>
 ${full?'':`<aside><section class="paper"><div class="spread"><h2>Próximos prazos</h2><a href="#agenda" aria-label="Abrir agenda">${symbol('calendar')}</a></div>${dates||'<p class="muted">Defina uma data nas avaliações para vê-las aqui.</p>'}<a class="agenda-link" href="#agenda">Abrir agenda →</a></section>
 ${past.length?panel('Aguardando nota',past.map(e=>`<button class="button" data-score="${e.exam}">${escape(e.label)}</button>`).join('')):''}</aside>`}
 </div>
 ${full?'<div class="tabs">'+link('historico','Histórico e backups')+link('simular','Simular CR')+'</div>'+archives():`<div class="shortcuts">${link('semestre','Horários e faltas')}${link('curso','Progresso no curso')}${link('planejamento','Planejar semestre')}${link('simular','Simuladores')}</div>`}
 <section class="print-grades">${listMode==="report"?printScores(visible):""}</section>`;
}
function archives(){
 return Object.entries(state.archive||{}).filter(([,rows])=>rows.some(c=>included(c.code))).sort(([a],[b])=>b.localeCompare(a)).map(([term,subjects])=>`<details class="paper archive"><summary>Boletim de ${term}</summary>${subjects.filter(c=>included(c.code)).map(c=>`<h3>${escape(c.name)} · ${showMark(calculateGrades(c.rows,c.target).average)}</h3><p>${c.rows.map(r=>escape(r.name)+' · '+showMark(isMarked(r)?r.grade:null)+' (peso '+number(r.weight)+')').join(' / ')}</p>`).join('')}</details>`).join('');
}
function validateRows(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>100)throw Error('Quantidade de avaliações inválida.');
 return rows.map(r=>{
 const grade=isMarked(r)?Number(r.grade):'',weight=Number(r.weight);
 if(typeof r.name!=='string'||r.name.length>150||!Number.isFinite(weight)||weight<=0||weight>1e6||(grade!==''&&(!Number.isFinite(grade)||grade<0||grade>10))||(r.date&&!validDay(r.date)))throw Error('Dados de avaliação inválidos.');
 return {name:r.name,grade,weight,date:r.date||''};
 });
}
function validateArchive(input){
 const out={};
 for(const [term,courses] of Object.entries(input||{})){
 if(!/^20\d{2}\.[12]$/.test(term)||!Array.isArray(courses))throw Error('Boletim inválido.');
 out[term]=courses.map(c=>{
 if(typeof c.name!=='string'||!Number.isFinite(c.target)||c.target<0||c.target>10||typeof c.code!=='string'||!codePattern.test(c.code))throw Error('Boletim inválido.');
 return {name:c.name,code:c.code,rows:validateRows(c.rows),target:c.target,enrolled:c.enrolled!==false};
 });
 }
 return out;
}
function changeTerm(term){
 const list=[...catalog.values()].filter(c=>state.assessments[c.code]||effectiveCourse(c.code).status==='enrolled');
 state.archive??={};
 if(list.length)state.archive[data.currentSemester]=list.map(c=>({code:c.code,name:c.name,enrolled:effectiveCourse(c.code).status==='enrolled',rows:assessmentsFor(c.code),target:state.targets[c.code]??7}));
 state.assessments={};state.targets={};
 for(const code in state.statuses)if(state.statuses[code]==='enrolled')delete state.statuses[code];
 const restore=state.archive[term]||[];
 for(const c of restore)if(catalog.has(c.code)){
  state.assessments[c.code]=c.rows;state.targets[c.code]=c.target;
  if(c.enrolled!==false&&!['completed','exempt'].includes(state.statuses[c.code]))state.statuses[c.code]='enrolled';
 }
 delete state.archive[term];
}
function showDialog(title,content){
 sheet.innerHTML=`<div class="dialog-head"><h2 id="score-title">${escape(title)}</h2><button type="button" aria-label="Fechar" class="icon-button" data-book="close">${symbol('cross')}</button></div>${content}`;
 if(!sheet.open)sheet.showModal();
 sheet.scrollTop=0;
}
function included(code){return !state.excluded?.includes(code)}
function manageList(){
 const all=new Map(data.history.map(c=>[c.code,c]));
 for(const c of catalog.values())all.set(c.code,effectiveCourse(c.code));
 return [...all.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
}
const picked=new Set();
let listMode='report',pendingErase=null;
function resetPicks(){
 picked.clear();pendingErase=null;
}
function pickRow(c,body){
 return `<div class="pick-row"><label class="pick-hit"><input type="checkbox" data-pick="${escape(c.code)}" aria-label="Selecionar ${escape(c.name)} · ${escape(c.code)}" ${picked.has(c.code)?'checked':''}></label>${body}</div>`;
}
function otherSubjects(items){
 const present=new Set(items.map(g=>g.c.code));
 return manageList().filter(c=>listMode==='out'?!included(c.code):included(c.code)&&!present.has(c.code))
 .filter(c=>normalize(c.name+' '+c.code).includes(normalize(bookQuery.trim())));
}
function alternateList(items){
 const rows=otherSubjects(items);
 return rows.map(c=>pickRow(c,`<button type="button" class="official-line" data-edit-code="${escape(c.code)}"><span><b>${escape(c.name)}</b><small>${escape(c.code)} · ${c.hours||0} h</small></span>${pill(c.status)}<strong>${showMark(c.grade)}</strong></button>`)).join('')||'<p class="empty">Nenhuma matéria nesta lista.</p>';
}
function selectionPanel(items){
 const out=state.excluded?.length||0;
 const used=new Set(items.map(g=>g.c.code));
 const more=manageList().filter(c=>included(c.code)&&!used.has(c.code)).length;
 if(!out&&listMode==='out'||!more&&listMode==='more')listMode='report';
 const tabs=out||more?`<div class="pick-tabs">${[['report','Disciplinas'],...(out?[['out','Fora dos cálculos · '+out]]:[]),...(more?[['more','Outras da matriz · '+more]]:[])].map(([key,title])=>`<button type="button" data-mode="${key}" aria-pressed="${listMode===key}">${title}</button>`).join('')}</div>`:'';
 const controls=listMode==='report'?(items.length?filterBar(items):''):`<div class="report-filters"><input type="search" id="other-query" aria-label="Buscar por nome ou código" placeholder="Nome ou código" value="${escape(bookQuery)}"></div>`;
 return `${tabs}${controls}<div id="bulk-line"></div><div id="inline-work"></div><div id="marks-list">${listMode==='report'?reportList(items):alternateList(items)}</div>`;
}
function shownCodes(){
 return new Set(Array.from(app.querySelectorAll('[data-pick]'),el=>el.dataset.pick));
}
function redrawBulk(){
 const bar=app.querySelector('#bulk-line');if(!bar)return;
 const codes=shownCodes();
 for(const code of picked)if(!codes.has(code))picked.delete(code);
 const n=picked.size;
 for(const el of app.querySelectorAll('[data-pick]'))el.checked=picked.has(el.dataset.pick);
 const count=n?(n===1?'1 selecionada':n+' selecionadas'):(codes.size===1?'1 disciplina':codes.size+' disciplinas');
 const off=n?'':'disabled';
 const track=listMode!=='out'&&n&&Array.from(picked).every(k=>catalog.has(k)&&!['completed','exempt'].includes(effectiveCourse(k).status)&&!tracked().some(c=>c.code===k));
 bar.innerHTML=`<label class="pick-all"><input type="checkbox" id="pick-all" aria-label="Selecionar todas as disciplinas visíveis" ${codes.size?'':'disabled'}><span>Todas</span></label>
 <span role="status" class="pick-count">${count}</span>
 <div class="pick-actions">
 ${n===1?'<button type="button" data-bulk="edit">Editar</button>':''}
 ${track?'<button type="button" data-bulk="track">+ Semestre</button>':''}
 ${n?`<button type="button" data-bulk="include">${listMode==='out'?'Incluir nos cálculos':'Retirar dos cálculos'}</button>`:''}
 <button type="button" data-bulk="delete" class="trash" title="Excluir selecionadas" aria-label="Excluir disciplinas selecionadas" ${off}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14M10 10v7m4-7v7"/></svg>${n?'Excluir':''}</button></div>`;
 const all=bar.querySelector('#pick-all');
 all.checked=n>0&&n===codes.size;all.indeterminate=n>0&&n<codes.size;
}
function clearWork(){
 pendingErase=null;
 const box=app.querySelector('#inline-work');if(box)box.innerHTML='';
}
function inlineWork(title,content){
 const box=app.querySelector('#inline-work');
 box.innerHTML=`<section class="inline-box"><h3>${escape(title)}</h3>${content}</section>`;
 box.querySelector('input,button')?.focus({preventScroll:true});
 box.scrollIntoView({block:'nearest'});
}
function confirmGroup(){
 const rows=manageList().filter(c=>picked.has(c.code));
 if(!rows.length)return;
 pendingErase={codes:rows.map(c=>c.code),source:state};
 inlineWork(rows.length===1?'Excluir esta disciplina?':'Excluir estas '+rows.length+' disciplinas?',`<ul>${rows.map(c=>`<li>${escape(c.name)} · ${escape(c.code)}</li>`).join('')}</ul>
 <p>Esta ação apaga os registros desses códigos em todos os semestres, incluindo notas, faltas, horários, planos e vínculos de pré-requisito. O PDF original permanece intacto.</p>
 <div class="tabs"><button type="button" class="button" data-bulk="cancel">Cancelar</button><button type="button" class="button danger" data-bulk="erase">Excluir definitivamente</button></div>`);
}
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.id!=='pick-all'&&!t.hasAttribute('data-pick'))return;
 clearWork();
 const all=t.id==='pick-all';
 for(const code of all?shownCodes():[t.dataset.pick])t.checked?picked.add(code):picked.delete(code);
 redrawBulk();
 if(all)app.querySelector('#pick-all').focus({preventScroll:true});
});
document.addEventListener('input',e=>{
 if(e.target.id!=='other-query')return;
 bookQuery=e.target.value;resetPicks();clearWork();
 app.querySelector('#marks-list').innerHTML=alternateList(reportRows());redrawBulk();
});
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-bulk],[data-mode],[data-edit-code]');if(!b)return;
 if(b.dataset.mode){resetFilters();listMode=b.dataset.mode;render();return}
 if(b.dataset.editCode){clearWork();editSubject(manageList().find(c=>c.code===b.dataset.editCode));return}
 const cmd=b.dataset.bulk;
 if(cmd==='cancel'){clearWork();return}
 const ids=[...picked];
 if(!ids.length)return;
 if(cmd==='erase'){
  const batch=pendingErase;
  if(!batch||batch.source!==state||batch.codes.length!==ids.length||!batch.codes.every(k=>picked.has(k)))return;
  eraseSubjects(batch.codes);
  toast(ids.length===1?'Disciplina excluída.':ids.length+' disciplinas excluídas.');return;
 }
 clearWork();
 if(cmd==='delete')confirmGroup();
 if(cmd==='edit'&&ids.length===1)editSubject(manageList().find(c=>c.code===ids[0]));
 if(cmd==='include')changeIncluded(ids,listMode==='out');
 if(cmd==='track'){
  const statuses={...state.statuses};
  for(const k of ids)statuses[k]='enrolled';
  commitSubjects({...state,statuses});
 }
});

function commitSubjects(next){
 const clean=validateState(next);
 if(state.profile===next.profile)lastProfile=clean.profile;
 state=clean;draftProfile=draftProgram=null;importedHistory=false;draftWarnings=[];
 resetFilters();refreshData();save();render();
}
function changeIncluded(codes,on){
 const excluded=new Set(state.excluded||[]);
 for(const code of codes)on?excluded.delete(code):excluded.add(code);
 commitSubjects({...state,excluded:[...excluded]});
}
function editSubject(c){
 const records=state.profile.history.map((r,i)=>({...r,i})).filter(r=>r.code===c.code);
 inlineWork('Editar disciplina',`<form id="subject-edit" class="stack" data-id="${escape(c.code)}">
 <label>Nome da disciplina<input name="name" maxlength="300" required value="${escape(c.name)}"></label>
 <div class="pair"><label>Horas<input name="hours" type="number" min="0" max="10000" required value="${c.hours??0}"></label>
 <label>Período na matriz<input name="period" type="number" min="1" max="50" value="${c.period||''}" placeholder="Opcional"></label></div>
 <small>${escape(c.code)} · Nome e carga horária valem para todos os registros deste código.</small>
 ${records.map(r=>`<fieldset><legend>${r.semester}</legend><div class="pair"><label>Situação<select name="s${r.i}">${['completed','pending','enrolled','exempt'].map(k=>`<option value="${k}" ${k===r.status?'selected':''}>${STATUS[k]}</option>`).join('')}</select></label><label>Nota final<input type="number" min="0" max="10" step="0.01" name="g${r.i}" value="${r.grade??''}" placeholder="Sem nota"></label></div></fieldset>`).join('')}
 <output role="alert"></output><div class="tabs"><button type="button" class="button" data-bulk="cancel">Cancelar</button>${action('Salvar alterações')}</div></form>`);
}
function updateSubject(code,v){
 const next=structuredClone(state);
 const name=v.name.trim(),hours=Number(v.hours),period=Number(v.period||0);
 if(!name||!Number.isInteger(hours)||hours<0||hours>10000||!Number.isInteger(period)||period<0||period>50)throw Error('Confira o nome, as horas e o período.');
 let row=next.program.rows.find(c=>c.code===code);
 if(!row&&next.program.preset&&catalog.has(code)){
  row={code,deps:[]};next.program.rows.push(row);
 }
 if(row)Object.assign(row,{name,hours,period});
 if(!hours&&!next.program.preset)next.program.complete=false;
 next.profile.history.forEach((r,i)=>{
  if(r.code!==code)return;
  const grade=v['g'+i]===''?null:Number(v['g'+i]),status=v['s'+i];
  if(status!==r.status)delete next.statuses[code];
  Object.assign(r,{name,hours,grade,status});
 });
 for(const group of Object.values(next.archive||{}))for(const r of group)if(r.code===code)r.name=name;
 commitSubjects(next);
}
function eraseSubjects(codes){
 const next=structuredClone(state);
 for(const code of new Set(codes)){
 const p=next.program;
 p.rows=p.rows.filter(r=>r.code!==code);
 for(const r of p.rows)r.deps=r.deps.filter(k=>k!==code);
 if(p.preset){
  if([...templateEP.courses,...templateEP.extraCatalog].some(r=>r.code===code))p.removed.push(code);
 }else p.complete=false;
 next.profile.history=next.profile.history.filter(r=>r.code!==code);
 for(const key of ['statuses','targets','assessments','plan'])delete next[key][code];
 next.excluded=(next.excluded||[]).filter(k=>k!==code);
 next.slots=next.slots.filter(r=>r.code!==code);
 next.extra.alt=next.extra.alt.filter(r=>r.code!==code);
 for(const k of Object.keys(next.extra.absence))if(k.slice(7)===code)delete next.extra.absence[k];
 for(const [term,rows] of Object.entries(next.archive||{})){
  next.archive[term]=rows.filter(r=>r.code!==code);
  if(!next.archive[term].length)delete next.archive[term];
 }
 }
 commitSubjects(next);
}
document.addEventListener('submit',e=>{
 const f=e.target;if(f.id!=='subject-edit')return;
 e.preventDefault();
 try{updateSubject(f.dataset.id,Object.fromEntries(new FormData(f)));toast('Alterações salvas.')}
 catch(err){f.querySelector('output').textContent=err.message}
});
function showAdd(){
 const inline=!!app.querySelector('#inline-work');
 if(inline){resetPicks();redrawBulk()}
 (inline?inlineWork:showDialog)('Adicionar matéria',`<form id="add-course" class="stack"><label>Nome<input name="name" required maxlength="200" placeholder="Ex. Bioquímica"></label><div class="pair"><label>Código opcional<input name="code" maxlength="32" placeholder="Automático"></label><label>Horas opcionais<input name="hours" type="number" min="0" max="10000" placeholder="60"></label></div><p class="muted">A matéria entra no semestre atual. Ajuste o período e os pré-requisitos no perfil.</p><output id="add-error"></output><div class="tabs">${inline?'<button class="button" type="button" data-bulk="cancel">Cancelar</button>':''}${action('Adicionar matéria')}</div></form>`);
}
function scoreInputs(){
 return scratch.map((r,i)=>`<div class="testrow" data-index="${i}"><label>Avaliação<input data-part="name" required maxlength="150" value="${escape(r.name)}"></label><label>Nota<input data-part="grade" type="text" inputmode="decimal" value="${String(r.grade).replace('.',',')}" placeholder="—"></label><label>Peso<input data-part="weight" type="text" inputmode="decimal" required value="${String(r.weight).replace('.',',')}"></label><label>Data<input data-part="date" type="date" min="2000-01-01" max="2099-12-31" value="${r.date||''}"></label><button type="button" class="icon-button" data-drop="${i}" aria-label="Excluir avaliação ${i+1}" ${scratch.length===1?'disabled':''}>${symbol('cross',17)}</button></div>`).join('');
}
function openScore(code){
 editing=code;goal=state.targets[code]??7;scratch=structuredClone(assessmentsFor(code));
 showDialog(effectiveCourse(code).name,`<form id="score-form"><div class="spread"><span class="muted">${code} · ${data.currentSemester}</span><label class="goal">Meta pessoal<input type="text" inputmode="decimal" id="target-mark" required value="${String(goal).replace('.',',')}"></label></div>
 <div id="score-rows">${scoreInputs()}</div><button type="button" class="button" data-book="row">+ Avaliação</button>
 <p class="muted">Use pesos relativos. Para 40% e 60%, digite 4 e 6. Deixe em branco uma nota que ainda não saiu.</p>
 <div id="score-live" aria-live="polite"></div><div id="sandbox"><label>Simular a mesma nota nas restantes <b id="hypothesis"></b><input id="hypothetical" type="range" min="0" max="10" step="0.1" value="7"></label><p id="projection"></p></div>
 <div class="score-actions"><button type="button" class="button" data-book="close">Cancelar</button>${action('Salvar notas')}</div></form>`);
 updateScore();
}
function readNumber(el,low,high,optional=false){
 const text=el.value.trim(),value=Number(text.replace(',','.'));
 const valid=optional&&!text||(/^\d+(?:[.,]\d{1,2})?$/.test(text)&&value>=low&&value<=high);
 el.setCustomValidity(valid?'':'Use um número de '+String(low).replace('.',',')+' a '+high+' com até duas casas decimais.');
 return text?value:'';
}
function updateScore(){
 const form=sheet.querySelector('#score-form');if(!form)return false;
 scratch=[...form.querySelectorAll('.testrow')].map(row=>{
 const [name,grade,weight,date]=row.querySelectorAll('input');
 name.setCustomValidity(name.value.trim()?'':'Dê um nome à avaliação.');
 return {name:name.value.trim(),grade:readNumber(grade,0,10,true),weight:readNumber(weight,0.01,1000000),date:date.value};
 });
 goal=readNumber(form.querySelector('#target-mark'),0,10);
 const live=form.querySelector('#score-live'),sim=form.querySelector('#sandbox');
 if(!form.checkValidity()){live.textContent='Revise os campos destacados. Notas e metas vão de 0 a 10.';sim.hidden=true;return false}
 const r=calculateGrades(scratch,goal);
 live.innerHTML=`<div><small>Média atual</small><strong>${showMark(r.average)}</strong></div><div><small>Meta ${decimal(goal)}</small><b>${needed(r,goal)}</b></div>`;
 sim.hidden=r.final;
 const value=Number(form.querySelector('#hypothetical').value);
 form.querySelector('#hypothesis').textContent=decimal(value);
 const estimate=calculateGrades(scratch.map(a=>isMarked(a)?a:{...a,grade:value}),goal).average;
 form.querySelector('#projection').textContent='Média simulada de '+decimal(estimate)+' · '+(estimate+1e-9>=goal?'atinge a meta':'abaixo da meta')+'. A simulação não altera suas notas.';
 return true;
}
function exportBook(){
 const table=[['Semestre','Código','Disciplina','Avaliação','Data','Nota','Peso','Meta','Média parcial']];
 for(const g of reportRows().filter(matchesSubject)){
 const c=g.c;
 if(g.index!=null){table.push([g.term,c.code,c.name,STATUS[c.status],'',showMark(c.grade),'','','']);continue}
 for(const r of g.rows)table.push([data.currentSemester,c.code,c.name,r.name,r.date||'',isMarked(r)?decimal(r.grade):'',number(r.weight),decimal(g.target),showMark(g.r.average)]);
 }
 const csv=table.map(row=>row.map(cell=>'"'+String(cell).replace(/^\s*[=+@-]/,m=>"'"+m).replaceAll('"','""')+'"').join(';')).join('\r\n');
 const a=document.createElement('a');a.download='Notas-'+data.currentSemester+'.csv';a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-score],[data-book],[data-drop]');if(!b||!data)return;
 if(b.dataset.score){openScore(b.dataset.score);return}
 if(b.hasAttribute('data-drop')){
  if(scratch.length<=1)return;
  scratch.splice(+b.dataset.drop,1);sheet.querySelector('#score-rows').innerHTML=scoreInputs();updateScore();return;
 }
 switch(b.dataset.book){
 case 'clear': resetFilters();render();break;
 case 'preview': enterPreview(); break;
 case 'exit': leavePreview();location.hash='inicio';render();window.scrollTo(0,0);break;
 case 'add': showAdd();break;
 case 'close':sheet.close();break;
 case 'row':
  if(!updateScore()){sheet.querySelector('form').reportValidity();return}
  if(scratch.length>=100)return;
  scratch.push({name:'Avaliação '+(scratch.length+1),weight:1,grade:'',date:''});
  sheet.querySelector('#score-rows').innerHTML=scoreInputs();updateScore();sheet.querySelector('.testrow:last-child input').focus();break;
 case 'csv':exportBook();break;
 case 'print':window.print();break;
 case 'agenda':dayFilter=b.dataset.date;month=new Date(dayFilter+'T12:00');location.hash='agenda';break;
 }
});
document.addEventListener('input',e=>{
 const t=e.target;
 if(t.closest('#score-form'))updateScore();
 if(t.id==='sample-slider'){
 const grade=+t.value;
 app.querySelector('#sample-grade').textContent=decimal(grade);
 app.querySelector('#sample-n').textContent=decimal(14-grade);
 app.querySelector('#sample-caption').textContent=grade<4?'A meta exige mais de 10 na segunda prova.':'Nota necessária na segunda prova';
 }
 if(['find-grade','filter-grade','by-subject','by-term'].includes(t.id)){
 bookQuery=app.querySelector('#find-grade').value;bookFilter=app.querySelector('#filter-grade').value;
 subjectKey=app.querySelector('#by-subject').value;termKey=app.querySelector('#by-term').value;
 updateReport();
 }
});
document.addEventListener('submit',e=>{
 const f=e.target;if(!['score-form','fast-start','add-course'].includes(f.id))return;
 e.preventDefault();
 if(f.id==='score-form'){
 if(!updateScore())return;
 state.assessments[editing]=scratch;state.targets[editing]=goal;
 sheet.close();save();render();toast(preview?'Simulação atualizada.':'Notas atualizadas.');return;
 }
 const v=Object.fromEntries(new FormData(f));
 const fast=f.id==='fast-start';
 const name=(fast?v.subject:v.name).trim();
 const fail=msg=>{if(fast)toast(msg);else f.querySelector('#add-error').textContent=msg};
 if(!name||fast&&!v.program.trim())return fail('Preencha os nomes sem deixar campos em branco.');
 let i=1;while(manageList().some(c=>c.code==='MAT'+i)||state.program.removed?.includes('MAT'+i))i++;
 const code=v.code?.trim().toUpperCase()||'MAT'+i;
 if(!codePattern.test(code)||manageList().some(c=>c.code===code)||state.program.removed?.includes(code))return fail('Use um código único com letras e números.');
 if(fast){
  state.profile=newProfile();state.profile.currentSemester=v.term;
  state.program={...blankProgram(),title:v.program.trim()};
  draftProfile=null;draftProgram=null;
 }
 if(state.program.rows.length>=500)return fail('Limite de disciplinas atingido.');
 state.program.rows.push({name,code,hours:Number(v.hours||0),period:0,deps:[]});if(!state.program.preset)state.program.complete=false;
 state.statuses[code]='enrolled';draftProfile=draftProgram=null;resetFilters();refreshData();save();sheet.close();render();if(fast)openScore(code);else toast('Matéria adicionada.');
});

try {
  const response = await fetch('data.json');
  if (!response.ok) throw new Error('Falha ao carregar a matriz do curso.');
  templateEP = await response.json();
  state = emptyState();
  refreshData();
  await sessionInfo();
  try {
    const saved = user ? JSON.stringify(user.snapshot || emptyState()) : localStorage.getItem(STORAGE_KEY);
    if (saved) state = validateState(JSON.parse(saved));
  } catch { if(user){conflict=true;document.querySelector('#save-status').textContent='Falha ao ler os dados da conta';} toast('Não conseguimos carregar os dados salvos. Você pode restaurar seu backup.'); }
  refreshData();
  render();
} catch (error) {
  app.innerHTML = `<div class="empty"><h2>Não foi possível carregar o percurso.</h2><p>${escape(error.message)}</p><button class="button" id="retry">Tentar novamente</button></div>`;
  document.querySelector('#retry').addEventListener('click', () => location.reload());
}

