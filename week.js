const days = ['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'];
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validateSlots(rows = [], catalog) {
  if (!Array.isArray(rows) || rows.length > 2000) throw Error('Limite de horários excedido.');
  return rows.map(({code,term,day,start,end}) => {
    if (!catalog.has(code) || !Number.isInteger(day) || !days[day] ||
        ![term,start,end].every(x => typeof x === 'string') || !/^20\d{2}\.[12]$/.test(term) ||
        !clock.test(start) || !clock.test(end) || end <= start) throw Error('Confira o horário. O fim deve ser depois do início.');
    return {code,term,day,start,end};
  });
}

export function weekView(courses,slots,term,escape) {
  if (!courses.length) return '';
  const names = new Map(courses.map(c => [c.code,c.name]));
  const rows = slots.map((r,id)=>({...r,id})).filter(r=>r.term===term && names.has(r.code))
    .sort((a,b)=>a.day-b.day || a.start.localeCompare(b.start));
  const list = days.map((day,i)=>{
    const group=rows.filter(r=>r.day===i);
    if (!group.length) return '';
    return `<section><h3>${day}</h3>${group.map(r=>{
      const clash=group.filter(other=>other!==r && r.start<other.end && other.start<r.end);
      return `<div class="slot"><div><strong>${r.start} – ${r.end}</strong><br>${escape(names.get(r.code))}
      ${clash.length ? `<p>Conflito com ${clash.map(c=>escape(c.code)+' às '+c.start).join(', ')}</p>` : ''}</div>
      <button type="button" class="icon-button" data-remove-slot="${r.id}" aria-label="Remover horário de ${escape(names.get(r.code))} às ${r.start}">×</button></div>`;
    }).join('')}</section>`;
  }).join('');
  return `<section class="panel week"><h2>Grade semanal</h2>
    <p class="muted">Adicione uma aula por dia e horário. Confira os horários no portal da sua instituição.</p>
    <form id="slot-form"><label>Disciplina<select name="code">${courses.map(c=>`<option value="${c.code}">${escape(c.name)}</option>`).join('')}</select></label>
    <label>Dia<select name="day">${days.map((d,i)=>`<option value="${i}">${d}</option>`).join('')}</select></label>
    <label>Início<input type="time" name="start" required></label><label>Fim<input type="time" name="end" required></label>
    <button class="button primary">Adicionar aula</button></form>
    <div class="week-days" aria-live="polite">${list}</div></section>`;
}
