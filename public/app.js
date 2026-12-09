import {
  STATUSES, AVAIL, state, $, $$, esc, api, toast, openModal, closeModal,
  todayISO, fmtDate, dayDiff, dueChip, byId, initials, statusLabel,
  deptName, personName, visibleTasks, isOwner, isMember, isClient,
} from './core.js';
import { mountOffice, updateOffice, unmountOffice, zoomBy, resetCamera, focusAt } from './office3d.js';
import {
  renderPeople, renderLeads, renderSettings, renderPortal,
  personForm, taskForm, deptForm, leadForm, accountForm,
} from './views.js';

/* ---------------- boot ---------------- */
async function boot() {
  try {
    const data = await api('/bootstrap');
    state.data = data;
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    render();
  } catch (err) {
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    if (err.status && err.status !== 401) showLoginError(err.message);
    const company = await fetch('/api/health').catch(() => null);
    void company;
  }
}

function showLoginError(msg) {
  const box = $('#login-error');
  box.textContent = msg;
  box.classList.remove('hidden');
}

async function refresh(keepDrawer = true) {
  const openId = state.drawer && { ...state.drawer };
  const data = await api('/bootstrap');
  state.data = data;
  render();
  if (keepDrawer && openId) {
    if (openId.kind === 'person' && byId(state.data.people, openId.id)) openPerson(openId.id);
    else if (openId.kind === 'task' && byId(state.data.tasks, openId.id)) openTask(openId.id);
    else if (openId.kind === 'department' && byId(state.data.departments, openId.id)) openDepartment(openId.id);
  }
}

/* ---------------- tabs & shell ---------------- */
function tabsFor(role, data) {
  const list = [];
  if (role === 'client') {
    list.push(['portal', 'بوابتي']);
    return list;
  }
  list.push(['office', 'المقر']);
  list.push(['today', 'لوحة اليوم']);
  list.push(['tasks', 'المهام']);
  list.push(['people', 'الفريق']);
  if (data.settings.enable_sales) list.push(['leads', 'العملاء المحتملون']);
  if (role === 'owner') list.push(['settings', 'الإعدادات']);
  return list;
}

function renderShell() {
  const { data } = state;
  const user = data.user;
  $('#company-name').textContent = data.settings.company || 'المقر الافتراضي';
  $('#company-sub').textContent = data.settings.sector || 'مقر افتراضي';
  document.title = `${data.settings.company || 'المقر الافتراضي'} — إدارة الفريق والمهام`;

  const roleLabel = { owner: 'مالك', member: 'فريق', client: 'عميل' }[user.role] || user.role;
  $('#user-chip').innerHTML = `
    <span class="role-tag">${esc(roleLabel)}</span>
    <span>${esc(user.name)}</span>
    <button class="btn sm ghost" data-action="logout">خروج</button>`;

  const tabs = tabsFor(user.role, data);
  const counts = todayCounts();
  $('#tabs').innerHTML = tabs
    .map(([key, label]) => {
      const badge = key === 'today' && counts.total > 0 ? `<span class="badge">${counts.total}</span>` : '';
      return `<button class="tab ${state.view === key ? 'active' : ''}" data-view="${key}">${label}${badge}</button>`;
    })
    .join('');
}

function setView(view) {
  const allowed = tabsFor(state.data.user.role, state.data).map((t) => t[0]);
  if (!allowed.includes(view)) view = allowed[0];
  state.view = view;
  $$('.view').forEach((v) => v.classList.add('hidden'));
  const target = view === 'office' && state.mode === '2d' ? 'view-map' : 'view-' + view;
  $('#' + target).classList.remove('hidden');
  renderShell();
  renderView();
}

function render() {
  if (!state.data) return;
  renderShell();
  const allowed = tabsFor(state.data.user.role, state.data).map((t) => t[0]);
  if (!allowed.includes(state.view)) state.view = allowed[0];
  setView(state.view);
}

function renderView() {
  if (state.view === 'office') return renderOffice();
  if (state.view === 'today') return renderToday();
  if (state.view === 'tasks') return renderTasks();
  if (state.view === 'people') return renderPeople();
  if (state.view === 'leads') return renderLeads();
  if (state.view === 'settings') return renderSettings();
  if (state.view === 'portal') return renderPortal();
}

/* ---------------- today counts ---------------- */
function todayCounts() {
  const tasks = visibleTasks();
  const t = todayISO();
  const overdue = tasks.filter((x) => x.status !== 'done' && x.due_date && String(x.due_date).slice(0, 10) < t);
  const today = tasks.filter((x) => x.status !== 'done' && x.due_date && String(x.due_date).slice(0, 10) === t);
  const decisions = tasks.filter((x) => x.needs_decision && x.status !== 'done');
  return { overdue, today, decisions, total: overdue.length + today.length + decisions.length };
}

/* ---------------- office (3D + map) ---------------- */
function renderOffice() {
  if (state.mode === '2d') return renderMap();
  const canvas = $('#scene');
  const handlers = {
    onPick: (hit) => {
      if (hit.kind === 'person') openPerson(hit.id);
      else openDepartment(hit.id);
    },
  };
  if (!state.mounted3d) {
    mountOffice(canvas, state.data, handlers);
    state.mounted3d = true;
  } else {
    updateOffice(state.data);
  }
  $('#btn-toggle-mode').textContent = '2D';
  renderLegend();
  renderQuickNav();
  renderOfficeToday();
}

function renderLegend() {
  $('#legend').innerHTML = STATUSES.map(
    (s) => `<span><i class="dot" style="background:${statusColor(s.key)}"></i>${s.label}</span>`
  ).join('');
}

function statusColor(key) {
  return { new: '#46525c', in_progress: '#2c5d8f', review: '#b7791f', done: '#26663f' }[key] || '#46525c';
}

function renderQuickNav() {
  const depts = state.data.departments;
  $('#quick-nav').innerHTML = depts
    .map(
      (d) => `<button data-action="focus-dept" data-id="${d.id}">
        <span>${esc(d.name)}</span>
        <span class="pill">${d.is_room ? 'مساحة' : countDeptTasks(d.id) + ' مهمة'}</span>
      </button>`
    )
    .join('');
}

function countDeptTasks(id) {
  return visibleTasks().filter((t) => t.dept_id === id && t.status !== 'done').length;
}

function renderOfficeToday() {
  const c = todayCounts();
  const items = [
    ['متأخرة', c.overdue.length, 'overdue'],
    ['مستحقة النهاردة', c.today.length, 'today'],
    ['بانتظار قرارك', c.decisions.length, ''],
  ];
  $('#office-today').innerHTML =
    items
      .map(
        ([label, n, cls]) =>
          `<div class="line"><span>${label}</span><span class="pill ${cls}">${n}</span></div>`
      )
      .join('') +
    `<button class="btn sm" data-view="today" style="margin-top:8px">افتح لوحة اليوم</button>`;
}

function renderMap() {
  const depts = state.data.departments;
  const people = state.data.people;
  if (!depts.length) {
    $('#map-canvas').innerHTML = '<p class="muted">مفيش أقسام لسه. ضيف قسم من الإعدادات.</p>';
    return;
  }
  const pad = 3;
  const minX = Math.min(...depts.map((d) => d.x - d.w / 2)) - pad;
  const maxX = Math.max(...depts.map((d) => d.x + d.w / 2)) + pad;
  const minY = Math.min(...depts.map((d) => d.z - d.d / 2)) - pad;
  const maxY = Math.max(...depts.map((d) => d.z + d.d / 2)) + pad;
  const rooms = depts
    .map((d) => {
      const x = d.x - d.w / 2;
      const y = d.z - d.d / 2;
      const members = people.filter((p) => p.dept_id === d.id);
      const avatars = members
        .map((p, i) => {
          const ax = x + 0.7 + (i % 3) * 0.9;
          const ay = y + d.d - 0.9 - Math.floor(i / 3) * 0.9;
          return `<g class="avatar-g" data-action="person" data-id="${p.id}" style="cursor:pointer">
            <circle cx="${ax}" cy="${ay}" r="0.32" fill="${esc(p.color)}" stroke="#fff" stroke-width="0.06"/>
            <text x="${ax}" y="${ay + 0.11}" text-anchor="middle" font-size="0.26" fill="#fff">${esc(initials(p.name))}</text>
          </g>`;
        })
        .join('');
      return `<g class="room-g" data-dept="${d.id}" data-action="dept" data-id="${d.id}" style="cursor:${isOwner() ? 'grab' : 'pointer'}">
        <rect x="${x}" y="${y}" width="${d.w}" height="${d.d}" rx="0.35"
              fill="${esc(d.color)}22" stroke="${esc(d.color)}" stroke-width="0.07"/>
        <text class="room-label" x="${x + d.w / 2}" y="${y + 0.55}" text-anchor="middle">${esc(d.name)}</text>
        ${avatars}
      </g>`;
    })
    .join('');
  $('#map-canvas').innerHTML = `
    <svg id="map-svg" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}" preserveAspectRatio="xMidYMid meet">
      <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" fill="#faf9f5" rx="0.6"/>
      ${rooms}
    </svg>`;
  $('#map-note').textContent = isOwner()
    ? 'تقدر تسحب القسم بالماوس لتغيير مكانه، والتغيير بيتحفظ في قاعدة البيانات.'
    : 'اضغط على قسم أو شخص لعرض التفاصيل.';
  $('#map-list').innerHTML = depts
    .map(
      (d) => `<button data-action="focus-dept" data-id="${d.id}">
        <span>${esc(d.name)}</span><span class="pill">${countDeptTasks(d.id)}</span></button>`
    )
    .join('');
  bindMapDrag();
}

function bindMapDrag() {
  const svg = $('#map-svg');
  if (!svg || !isOwner()) return;
  let drag = null;
  const toWorld = (evt) => {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };
  svg.addEventListener('pointerdown', (evt) => {
    const g = evt.target.closest('.room-g');
    if (!g) return;
    const dept = byId(state.data.departments, g.dataset.dept);
    if (!dept) return;
    drag = { dept, g, start: toWorld(evt), moved: 0, origX: dept.x, origZ: dept.z };
    svg.setPointerCapture(evt.pointerId);
  });
  svg.addEventListener('pointermove', (evt) => {
    if (!drag) return;
    const p = toWorld(evt);
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
    const rect = drag.g.querySelector('rect');
    const nx = drag.origX + dx;
    const ny = drag.origZ + dy;
    drag.g.setAttribute('transform', `translate(${nx - drag.origX} ${ny - drag.origZ})`);
    drag.next = { x: Math.round(nx * 10) / 10, z: Math.round(ny * 10) / 10 };
    void rect;
  });
  const finish = async () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved < 0.25 || !d.next) {
      d.g.removeAttribute('transform');
      return;
    }
    try {
      await api('/departments/' + d.dept.id, 'PATCH', d.next);
      toast('اتحفظ مكان القسم');
      await refresh();
    } catch (err) {
      d.g.removeAttribute('transform');
      toast(err.message, true);
    }
  };
  svg.addEventListener('pointerup', finish);
  svg.addEventListener('pointercancel', finish);
}

/* ---------------- today ---------------- */
function renderToday() {
  const c = todayCounts();
  const card = (t) => `
    <div class="task-card" data-action="task" data-id="${t.id}">
      <div class="t">${esc(t.title)}</div>
      <div class="meta">
        ${dueChip(t)}
        <span class="pill status-${t.status}">${statusLabel(t.status)}</span>
        <span>${esc(t.owner_name || 'غير مسند')}</span>
      </div>
    </div>`;
  const col = (title, list, empty, cls) => `
    <div class="today-col">
      <h3>${title}<span class="pill ${cls}">${list.length}</span></h3>
      ${list.length ? list.map(card).join('') : `<p class="muted small">${empty}</p>`}
    </div>`;
  $('#view-today').innerHTML = `
    <div class="section-head">
      <div>
        <h2>لوحة اليوم</h2>
        <p class="muted small">${new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </div>
      <button class="btn primary" data-action="new-task">+ مهمة جديدة</button>
    </div>
    <div class="today-grid">
      ${col('متأخرة', c.overdue, 'مفيش حاجة متأخرة.', 'overdue')}
      ${col('مستحقة النهاردة', c.today, 'مفيش مهام مستحقة النهاردة.', 'today')}
      ${col('بانتظار قرارك', c.decisions, 'مفيش قرارات معلّقة.', '')}
    </div>`;
}

/* ---------------- tasks board ---------------- */
function renderTasks() {
  const tasks = visibleTasks();
  const cols = STATUSES.map((s) => {
    const list = tasks.filter((t) => t.status === s.key);
    return `<div class="column">
      <h4><span>${s.label}</span><span class="pill">${list.length}</span></h4>
      ${list
        .map(
          (t) => `<div class="task-card" data-action="task" data-id="${t.id}">
            <div class="t">${esc(t.title)}</div>
            <div class="meta">
              ${dueChip(t)}
              ${t.project_name ? `<span class="pill">${esc(t.project_name)}</span>` : ''}
              <span>${esc(t.owner_name || 'غير مسند')}</span>
            </div>
          </div>`
        )
        .join('')}
    </div>`;
  }).join('');
  $('#view-tasks').innerHTML = `
    <div class="section-head">
      <div><h2>المهام</h2><p class="muted small">اسحب الشغل بين الحالات من كارت المهمة.</p></div>
      <button class="btn primary" data-action="new-task">+ مهمة جديدة</button>
    </div>
    <div class="board">${cols}</div>`;
}

/* ---------------- drawers ---------------- */
function closeDrawer() {
  state.drawer = null;
  $('#drawer').classList.add('hidden');
  $('#drawer').innerHTML = '';
}

function showDrawer(html) {
  $('#drawer').innerHTML = `<button class="btn sm close" data-action="close-drawer">✕</button>${html}`;
  $('#drawer').classList.remove('hidden');
}

function openPerson(id) {
  const p = byId(state.data.people, id);
  if (!p) return;
  state.drawer = { kind: 'person', id };
  const roles = (p.role_ids || []).map((d) => deptName(d));
  const tasks = visibleTasks().filter((t) => t.owner_id === p.id);
  const logs = state.data.logs.filter((l) => tasks.some((t) => t.id === l.task_id)).slice(0, 6);
  showDrawer(`
    <div class="row" style="align-items:flex-start">
      <div class="avatar" style="background:${esc(p.color)}">${esc(initials(p.name))}</div>
      <div>
        <h2 style="margin:0">${esc(p.name)}</h2>
        <div class="muted small">${esc(p.title || 'بدون مسمى')}</div>
        <div class="row" style="margin-top:6px">
          <span class="avail ${p.availability}">${AVAIL[p.availability] || p.availability}</span>
          <span class="kind-tag ${p.kind}">${
            p.kind === 'employee' ? 'موظف بحساب' : p.kind === 'ai' ? 'مساعد ذكي' : 'شخصية تجريبية'
          }</span>
        </div>
      </div>
    </div>
    <dl class="kv">
      <dt>الأقسام</dt><dd>${roles.length ? roles.map(esc).join(' · ') : 'بدون قسم'}</dd>
      <dt>المسؤوليات</dt><dd>${esc(p.responsibilities || '—')}</dd>
      <dt>يسلّم لـ</dt><dd>${esc(p.delivers_to || '—')}</dd>
      <dt>آخر تحديث</dt><dd>${new Date(p.updated_at).toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</dd>
    </dl>
    <h3 style="margin-top:14px">المهام الحالية (${tasks.filter((t) => t.status !== 'done').length})</h3>
    <div>${tasks.length ? tasks.map(taskLine).join('') : '<p class="muted small">مفيش مهام مسندة.</p>'}</div>
    <h3 style="margin-top:14px">آخر التحديثات</h3>
    <div class="timeline">${
      logs.length
        ? logs
            .map(
              (l) => `<div class="item"><div>${esc(l.detail)}</div>
                <div class="when">${esc(l.actor)} · ${new Date(l.created_at).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>`
            )
            .join('')
        : '<p class="muted small">مفيش تحديثات.</p>'
    }</div>
    ${
      isOwner()
        ? `<div class="row" style="margin-top:16px">
            <button class="btn primary sm" data-action="new-task" data-owner="${p.id}">أسند مهمة</button>
            <button class="btn sm" data-action="edit-person" data-id="${p.id}">تعديل البيانات</button>
            ${
              p.has_account
                ? '<span class="pill">عليه حساب دخول</span>'
                : `<button class="btn sm" data-action="create-account" data-id="${p.id}">إنشاء حساب دخول</button>`
            }
            <select data-action="set-avail" data-id="${p.id}" style="width:auto">
              ${Object.entries(AVAIL)
                .map(([k, v]) => `<option value="${k}" ${p.availability === k ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </div>`
        : ''
    }
  `);
}

function taskLine(t) {
  return `<div class="task-card" data-action="task" data-id="${t.id}" style="padding:8px 10px">
    <div class="t" style="font-size:13px">${esc(t.title)}</div>
    <div class="meta">${dueChip(t)}<span class="pill status-${t.status}">${statusLabel(t.status)}</span></div>
  </div>`;
}

function openDepartment(id) {
  const d = byId(state.data.departments, id);
  if (!d) return;
  state.drawer = { kind: 'department', id };
  const members = state.data.people.filter((p) => (p.role_ids || []).includes(d.id) || p.dept_id === d.id);
  const tasks = visibleTasks().filter((t) => t.dept_id === d.id);
  showDrawer(`
    <h2 style="margin:0 0 4px">${esc(d.name)}</h2>
    <p class="muted small">${d.is_room ? 'مساحة في المقر' : 'قسم'}</p>
    <h3 style="margin-top:14px">الفريق (${members.length})</h3>
    ${members
      .map(
        (p) => `<div class="row" style="margin-bottom:6px;cursor:pointer" data-action="person" data-id="${p.id}">
          <div class="avatar" style="background:${esc(p.color)};width:30px;height:30px;font-size:12px">${esc(initials(p.name))}</div>
          <div><div>${esc(p.name)}</div><div class="muted small">${esc(p.title)}</div></div>
        </div>`
      )
      .join('') || '<p class="muted small">مفيش أعضاء في القسم ده.</p>'}
    <h3 style="margin-top:14px">المهام (${tasks.length})</h3>
    ${tasks.map(taskLine).join('') || '<p class="muted small">مفيش مهام على القسم.</p>'}
  `);
}

function openTask(id) {
  const t = byId(state.data.tasks, id);
  if (!t) return;
  state.drawer = { kind: 'task', id };
  const handoffs = state.data.handoffs.filter((h) => h.task_id === t.id);
  const logs = state.data.logs.filter((l) => l.task_id === t.id);
  const canEdit = isOwner() || isMember();
  showDrawer(`
    <h2 style="margin:0 0 6px">${esc(t.title)}</h2>
    <div class="row">${dueChip(t)}<span class="pill status-${t.status}">${statusLabel(t.status)}</span>
      ${t.needs_decision ? '<span class="pill today">بانتظار قرار المالك</span>' : ''}</div>
    <dl class="kv">
      <dt>المشروع</dt><dd>${esc(t.project_name || '—')}</dd>
      <dt>القسم</dt><dd>${esc(t.dept_name || '—')}</dd>
      <dt>المسؤول</dt><dd>${esc(t.owner_name || 'غير مسند')}</dd>
      <dt>المخرج المطلوب</dt><dd>${esc(t.deliverable || '—')}</dd>
      <dt>الموعد</dt><dd>${fmtDate(t.due_date)}</dd>
      ${t.decision_note ? `<dt>ملاحظة القرار</dt><dd>${esc(t.decision_note)}</dd>` : ''}
    </dl>
    ${
      canEdit
        ? `<h3 style="margin-top:12px">تغيير الحالة</h3>
           <div class="row">
             ${STATUSES.map(
               (s) =>
                 `<button class="btn sm ${t.status === s.key ? 'primary' : ''}" data-action="set-status" data-id="${t.id}" data-status="${s.key}">${s.label}</button>`
             ).join('')}
           </div>`
        : ''
    }
    ${
      canEdit
        ? `<div class="handoff-box">
            <h3 style="margin-top:0">تسليم لقسم تاني</h3>
            <p class="muted small">بنحفظ مين سلّم، إيه اللي اتسلّم، ومين عليه الخطوة الجاية.</p>
            <div class="form-grid">
              <label>القسم المستلم
                <select id="ho-dept">
                  ${state.data.departments
                    .filter((d) => !d.is_room && d.id !== t.dept_id)
                    .map((d) => `<option value="${d.id}">${esc(d.name)}</option>`)
                    .join('')}
                </select>
              </label>
              <label>المسؤول الجاي
                <select id="ho-owner"><option value="">— اختياري —</option>
                  ${state.data.people
                    .map((p) => `<option value="${p.id}">${esc(p.name)}</option>`)
                    .join('')}
                </select>
              </label>
              <label class="full">إيه اللي اتسلّم؟
                <input id="ho-delivered" placeholder="مثال: أمر تشغيل بالكميات وتاريخ التسليم" />
              </label>
              <label class="full">ملاحظة
                <input id="ho-note" placeholder="اختياري" />
              </label>
            </div>
            <button class="btn primary sm" data-action="handoff" data-id="${t.id}" style="margin-top:8px">سجّل التسليم</button>
          </div>
          <div class="row" style="margin-top:10px">
            <button class="btn sm" data-action="toggle-decision" data-id="${t.id}" data-on="${t.needs_decision ? '0' : '1'}">
              ${t.needs_decision ? 'اتخذ القرار واقفلها' : 'محتاجة قرار مني'}
            </button>
            <button class="btn sm" data-action="edit-task" data-id="${t.id}">تعديل</button>
            ${isOwner() ? `<button class="btn sm danger" data-action="delete-task" data-id="${t.id}">حذف</button>` : ''}
          </div>`
        : ''
    }
    <h3 style="margin-top:16px">سجل التسليم</h3>
    <div class="timeline">${
      handoffs.length
        ? handoffs
            .map(
              (h) => `<div class="item"><div>${esc(h.by_person_name || '—')} سلّم لـ ${esc(h.to_dept_name || '—')}</div>
              <div>${esc(h.delivered)}</div>
              <div class="when">الخطوة الجاية: ${esc(h.next_owner_name || 'غير محدد')} · ${new Date(h.created_at).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>`
            )
            .join('')
        : '<p class="muted small">مفيش تسليمات مسجّلة.</p>'
    }</div>
    <h3 style="margin-top:16px">آخر التحديثات</h3>
    <div class="timeline">${logs
      .map(
        (l) => `<div class="item"><div>${esc(l.detail)}</div>
          <div class="when">${esc(l.actor)} · ${new Date(l.created_at).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>`
      )
      .join('')}</div>
  `);
}

/* ---------------- events ---------------- */
document.addEventListener('click', async (evt) => {
  const viewBtn = evt.target.closest('[data-view]');
  if (viewBtn) {
    setView(viewBtn.dataset.view);
    return;
  }
  const target = evt.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  try {
    if (action === 'logout') {
      await api('/logout', 'POST', {});
      location.reload();
    } else if (action === 'close-drawer') {
      closeDrawer();
    } else if (action === 'close-modal') {
      closeModal();
    } else if (action === 'person') {
      openPerson(id);
    } else if (action === 'dept') {
      openDepartment(id);
    } else if (action === 'focus-dept') {
      const d = byId(state.data.departments, id);
      if (d && state.mode === '3d') focusAt(d.x, d.z);
      openDepartment(id);
    } else if (action === 'task') {
      openTask(id);
    } else if (action === 'new-task') {
      taskForm(null, target.dataset.owner ? { owner_id: target.dataset.owner } : {});
    } else if (action === 'edit-task') {
      taskForm(byId(state.data.tasks, id));
    } else if (action === 'edit-person') {
      personForm(byId(state.data.people, id));
    } else if (action === 'new-person') {
      personForm(null);
    } else if (action === 'new-dept') {
      deptForm(null);
    } else if (action === 'edit-dept') {
      deptForm(byId(state.data.departments, id));
    } else if (action === 'create-account') {
      accountForm(byId(state.data.people, id));
    } else if (action === 'save-account') {
      await saveAccount(id);
    } else if (action === 'new-lead') {
      leadForm(null);
    } else if (action === 'set-status') {
      await api(`/tasks/${id}/status`, 'POST', { status: target.dataset.status });
      toast('اتحدّثت حالة المهمة');
      await refresh();
    } else if (action === 'handoff') {
      const to_dept_id = Number($('#ho-dept').value) || null;
      const delivered = $('#ho-delivered').value.trim();
      const next_owner_id = Number($('#ho-owner').value) || null;
      const note = $('#ho-note').value.trim();
      if (!delivered) return toast('اكتب إيه اللي اتسلّم', true);
      await api(`/tasks/${id}/handoff`, 'POST', { to_dept_id, delivered, next_owner_id, note });
      toast('اتسجل التسليم وانتقلت المهمة');
      await refresh();
    } else if (action === 'toggle-decision') {
      const on = target.dataset.on === '1';
      await api(`/tasks/${id}/decision`, 'POST', {
        needs_decision: on,
        decision_note: on ? 'محتاجة قرار المالك' : '',
      });
      toast(on ? 'اتعلّمت إنها محتاجة قرارك' : 'اتقفل القرار');
      await refresh();
    } else if (action === 'delete-task') {
      if (!confirm('تحذف المهمة نهائيًا؟')) return;
      await api('/tasks/' + id, 'DELETE');
      closeDrawer();
      toast('اتحذفت المهمة');
      await refresh();
    } else if (action === 'delete-person') {
      if (!confirm('تحذف عضو الفريق؟')) return;
      await api('/people/' + id, 'DELETE');
      toast('اتحذف العضو');
      await refresh();
    } else if (action === 'delete-dept') {
      if (!confirm('تحذف القسم؟')) return;
      await api('/departments/' + id, 'DELETE');
      toast('اتحذف القسم');
      await refresh();
    } else if (action === 'delete-lead') {
      await api('/leads/' + id, 'DELETE');
      toast('اتحذف العميل المحتمل');
      await refresh();
    } else if (action === 'save-person') {
      await savePerson(id);
    } else if (action === 'save-task') {
      await saveTask(id);
    } else if (action === 'save-dept') {
      await saveDept(id);
    } else if (action === 'save-lead') {
      await saveLead(id);
    } else if (action === 'save-settings') {
      await saveSettings();
    } else if (action === 'toggle-3d') {
      state.mode = state.mode === '3d' ? '2d' : '3d';
      if (state.mode === '2d') unmountOffice();
      state.mounted3d = false;
      setView('office');
    } else if (action === 'delete-demo') {
      if (!confirm('هيتم حذف كل البيانات التجريبية (الأقسام والأشخاص والمهام والعملاء). متأكد؟')) return;
      await api('/demo-data', 'DELETE');
      toast('اتحذفت البيانات التجريبية');
      await refresh();
    } else if (action === 'reset-demo') {
      await api('/demo-data/reset', 'POST', {});
      toast('رجعت البيانات التجريبية');
      await refresh();
    }
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('change', async (evt) => {
  const sel = evt.target.closest('[data-action="set-avail"]');
  if (!sel) return;
  try {
    await api('/people/' + sel.dataset.id, 'PATCH', { availability: sel.value });
    toast('اتحدّثت حالة التوفر');
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('keydown', (evt) => {
  if (evt.key === 'Escape') {
    closeModal();
    closeDrawer();
  }
});

/* ---------------- form saves (used by views.js) ---------------- */
async function savePerson(id) {
  const roleIds = $$('#pf-roles input:checked').map((i) => Number(i.value));
  const body = {
    name: $('#pf-name').value.trim(),
    title: $('#pf-title').value.trim(),
    dept_id: roleIds[0] || null,
    role_ids: roleIds,
    responsibilities: $('#pf-resp').value.trim(),
    delivers_to: $('#pf-delivers').value.trim(),
    availability: $('#pf-avail').value,
    kind: $('#pf-kind').value,
    color: $('#pf-color').value,
  };
  if (!body.name) return toast('اكتب اسم العضو', true);
  if (id) await api('/people/' + id, 'PATCH', body);
  else await api('/people', 'POST', body);
  closeModal();
  toast(id ? 'اتحدّثت بيانات العضو' : 'اتضاف عضو الفريق');
  await refresh();
}

async function saveTask(id) {
  const body = {
    title: $('#tf-title').value.trim(),
    project_id: Number($('#tf-project').value) || null,
    dept_id: Number($('#tf-dept').value) || null,
    owner_id: Number($('#tf-owner').value) || null,
    due_date: $('#tf-due').value || null,
    status: $('#tf-status').value,
    deliverable: $('#tf-deliverable').value.trim(),
    needs_decision: $('#tf-decision').checked,
    decision_note: $('#tf-decision').checked ? $('#tf-decision-note').value.trim() : '',
  };
  if (!body.title) return toast('اكتب عنوان المهمة', true);
  if (!body.owner_id) return toast('اختار مسؤول واحد عن التسليم', true);
  if (id) await api('/tasks/' + id, 'PATCH', body);
  else await api('/tasks', 'POST', body);
  closeModal();
  toast(id ? 'اتحدّثت المهمة' : 'اتضافت المهمة');
  await refresh();
}

async function saveDept(id) {
  const body = {
    name: $('#df-name').value.trim(),
    kind: $('#df-kind').value,
    color: $('#df-color').value,
  };
  if (!body.name) return toast('اكتب اسم القسم', true);
  if (id) await api('/departments/' + id, 'PATCH', body);
  else await api('/departments', 'POST', body);
  closeModal();
  toast(id ? 'اتحدّث القسم' : 'اتضاف القسم');
  await refresh();
}

async function saveLead(id) {
  const body = {
    name: $('#lf-name').value.trim(),
    company: $('#lf-company').value.trim(),
    stage: $('#lf-stage').value,
    last_contact: $('#lf-last').value || null,
    next_action: $('#lf-next').value.trim(),
    next_action_at: $('#lf-next-at').value || null,
    owner_id: Number($('#lf-owner').value) || null,
  };
  if (!body.name) return toast('اكتب اسم العميل', true);
  if (id) await api('/leads/' + id, 'PATCH', body);
  else await api('/leads', 'POST', body);
  closeModal();
  toast(id ? 'اتحدّث العميل المحتمل' : 'اتضاف العميل المحتمل');
  await refresh();
}

async function saveAccount(id) {
  const email = $('#ac-email').value.trim();
  const password = $('#ac-password').value;
  if (!email) return toast('اكتب البريد الإلكتروني', true);
  await api(`/people/${id}/account`, 'POST', { email, password });
  closeModal();
  toast('اتعمل حساب الدخول للعضو');
  await refresh();
}

async function saveSettings() {  const goals = $$('.goal-input').map((i) => i.value.trim()).filter(Boolean);
  await api('/settings', 'PATCH', {
    company: $('#sf-company').value.trim(),
    sector: $('#sf-sector').value.trim(),
    audience: $('#sf-audience').value,
    goals,
    primary_color: $('#sf-primary').value,
    accent_color: $('#sf-accent').value,
    enable_sales: $('#sf-sales').checked,
    enable_portal: $('#sf-portal').checked,
  });
  document.documentElement.style.setProperty('--primary', $('#sf-primary').value);
  toast('اتحفظت الإعدادات');
  await refresh();
}

/* ---------------- login screen ---------------- */
$('#login-form').addEventListener('submit', async (evt) => {
  evt.preventDefault();
  $('#login-error').classList.add('hidden');
  try {
    await api('/login', 'POST', {
      email: $('#login-email').value,
      password: $('#login-password').value,
    });
    await boot();
  } catch (err) {
    showLoginError(err.message);
  }
});

$$('.chip-btn[data-demo]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [email, password] = btn.dataset.demo.split('|');
    $('#login-email').value = email;
    $('#login-password').value = password;
    $('#login-form').requestSubmit();
  });
});

$('#btn-reset-cam')?.addEventListener('click', () => resetCamera());
$('#btn-zoom-in')?.addEventListener('click', () => zoomBy(-4));
$('#btn-zoom-out')?.addEventListener('click', () => zoomBy(4));
$('#btn-toggle-mode')?.addEventListener('click', () => {
  state.mode = state.mode === '3d' ? '2d' : '3d';
  if (state.mode === '2d') unmountOffice();
  state.mounted3d = false;
  setView('office');
});

window.addEventListener('resize', () => {
  if (state.view === 'office' && state.mode === '3d' && state.mounted3d) updateOffice(state.data);
});

boot();
