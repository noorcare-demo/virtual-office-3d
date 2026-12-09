import {
  state, esc, $, $$, byId, initials, STATUSES, AVAIL, STAGES, KINDS,
  isOwner, isClient, fmtDate, dayDiff, dueChip, statusLabel,
  openModal, closeModal, api, toast, todayISO,
} from './core.js';

const dateVal = (v) => (v ? String(v).slice(0, 10) : '');

function options(list, selected, emptyLabel) {
  const head = emptyLabel ? `<option value="">${esc(emptyLabel)}</option>` : '';
  return (
    head +
    list
      .map(
        (item) =>
          `<option value="${item[0]}" ${String(item[0]) === String(selected) ? 'selected' : ''}>${esc(item[1])}</option>`
      )
      .join('')
  );
}

/* ---------------- people ---------------- */
export function renderPeople() {
  const people = state.data.people;
  const cards = people
    .map((p) => {
      const open = state.data.tasks.filter((t) => t.owner_id === p.id && t.status !== 'done').length;
      const roles = (p.role_ids || []).map((id) => byId(state.data.departments, id)).filter(Boolean);
      return `<div class="card person-card" data-action="person" data-id="${p.id}">
        <div class="avatar" style="background:${esc(p.color)}">${esc(initials(p.name))}</div>
        <div style="flex:1">
          <div class="spread">
            <strong>${esc(p.name)}</strong>
            <span class="avail ${p.availability}">${AVAIL[p.availability] || ''}</span>
          </div>
          <div class="muted small">${esc(p.title || 'بدون مسمى')}</div>
          <div class="row" style="margin-top:6px;gap:6px">
            <span class="kind-tag ${p.kind}">${
              p.kind === 'employee' ? 'موظف بحساب' : p.kind === 'ai' ? 'مساعد ذكي' : 'شخصية تجريبية'
            }</span>
            ${roles.map((d) => `<span class="pill">${esc(d.name)}</span>`).join('')}
            <span class="pill">${open} مهمة مفتوحة</span>
          </div>
        </div>
      </div>`;
    })
    .join('');
  $('#view-people').innerHTML = `
    <div class="section-head">
      <div><h2>الفريق</h2><p class="muted small">اضغط على أي شخص لعرض مهامه وآخر تحديثاته.</p></div>
      ${isOwner() ? '<button class="btn primary" data-action="new-person">+ عضو فريق</button>' : ''}
    </div>
    <div class="grid cols-3">${cards || '<p class="muted">مفيش أعضاء لسه.</p>'}</div>`;
}

/* ---------------- leads ---------------- */
export function renderLeads() {
  if (!state.data.settings.enable_sales) {
    $('#view-leads').innerHTML = '<p class="muted">سجل العملاء المحتملين متوقف من الإعدادات.</p>';
    return;
  }
  const rows = state.data.leads
    .map((l) => {
      const diff = dayDiff(l.next_action_at);
      const when =
        diff === null
          ? '<span class="pill">بدون موعد</span>'
          : diff < 0
          ? `<span class="pill overdue">متأخر ${Math.abs(diff)} يوم</span>`
          : diff === 0
          ? '<span class="pill today">النهاردة</span>'
          : `<span class="pill">بعد ${diff} يوم</span>`;
      return `<tr>
        <td><strong>${esc(l.name)}</strong><div class="muted small">${esc(l.company || '')}</div></td>
        <td><span class="pill">${esc(STAGES[l.stage] || l.stage)}</span></td>
        <td>${l.last_contact ? fmtDate(l.last_contact) : '—'}</td>
        <td>${esc(l.next_action || '—')}</td>
        <td>${when}</td>
        <td>${esc(l.owner_name || '—')}</td>
        <td class="row" style="gap:6px">
          <button class="btn sm" data-action="edit-lead" data-id="${l.id}">تعديل</button>
          <button class="btn sm danger" data-action="delete-lead" data-id="${l.id}">حذف</button>
        </td>
      </tr>`;
    })
    .join('');
  $('#view-leads').innerHTML = `
    <div class="section-head">
      <div><h2>العملاء المحتملون</h2><p class="muted small">المرحلة، آخر تواصل، والإجراء التالي بموعده.</p></div>
      <button class="btn primary" data-action="new-lead">+ عميل محتمل</button>
    </div>
    <div class="card" style="overflow:auto">
      <table>
        <thead><tr><th>الاسم</th><th>المرحلة</th><th>آخر تواصل</th><th>الإجراء التالي</th><th>موعده</th><th>المسؤول</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="muted">مفيش عملاء محتملين.</td></tr>'}</tbody>
      </table>
    </div>`;
}

/* ---------------- settings ---------------- */
export function renderSettings() {
  if (!isOwner()) {
    $('#view-settings').innerHTML = '<p class="muted">الإعدادات للمالك فقط.</p>';
    return;
  }
  const s = state.data.settings;
  const goals = Array.isArray(s.goals) ? s.goals : [];
  const deptRows = state.data.departments
    .map(
      (d) => `<tr>
        <td><span class="dot" style="background:${esc(d.color)}"></span> ${esc(d.name)}</td>
        <td class="muted small">${d.is_room ? 'مساحة' : 'قسم'}</td>
        <td class="muted small">${state.data.people.filter((p) => p.dept_id === d.id).length} عضو</td>
        <td class="row" style="gap:6px">
          <button class="btn sm" data-action="edit-dept" data-id="${d.id}">تعديل</button>
          <button class="btn sm danger" data-action="delete-dept" data-id="${d.id}">حذف</button>
        </td>
      </tr>`
    )
    .join('');
  const peopleRows = state.data.people
    .map(
      (p) => `<tr>
        <td>${esc(p.name)}<div class="muted small">${esc(p.title)}</div></td>
        <td class="muted small">${(p.role_ids || []).map((id) => esc((byId(state.data.departments, id) || {}).name || '')).join(' · ')}</td>
        <td><span class="kind-tag ${p.kind}">${
          p.kind === 'employee' ? 'موظف بحساب' : p.kind === 'ai' ? 'مساعد ذكي' : 'شخصية تجريبية'
        }</span></td>
        <td class="row" style="gap:6px">
          <button class="btn sm" data-action="edit-person" data-id="${p.id}">تعديل</button>
          <button class="btn sm danger" data-action="delete-person" data-id="${p.id}">حذف</button>
        </td>
      </tr>`
    )
    .join('');
  const integrations = state.data.integrations
    .map(
      (i) => `<div class="spread" style="padding:8px 0;border-bottom:1px dashed var(--line)">
        <div><strong>${esc(i.name)}</strong><div class="muted small">${esc(i.note)}</div></div>
        <button class="btn sm" disabled title="غير مربوط — الربط يحتاج موافقة وبيانات الحساب">غير مربوط</button>
      </div>`
    )
    .join('');

  $('#view-settings').innerHTML = `
    <div class="section-head"><div><h2>الإعدادات</h2>
      <p class="muted small">كل التعديلات هنا بتتحفظ في قاعدة البيانات فورًا.</p></div></div>

    <div class="grid cols-2">
      <div class="card">
        <h3>بيانات النشاط</h3>
        <div class="form-grid">
          <label>اسم الشركة أو المشروع<input id="sf-company" value="${esc(s.company)}" /></label>
          <label>المجال والخدمات<input id="sf-sector" value="${esc(s.sector)}" /></label>
          <label>نوع المستخدمين
            <select id="sf-audience">
              ${options(
                [
                  ['solo', 'أنا وحدي'],
                  ['team', 'فريق'],
                  ['team_clients', 'فريق وعملاء'],
                ],
                s.audience
              )}
            </select>
          </label>
          <label>اللون الأساسي<input type="color" id="sf-primary" value="${esc(s.primary_color)}" /></label>
          <label>اللون الثاني<input type="color" id="sf-accent" value="${esc(s.accent_color)}" /></label>
          <label class="switch" style="align-self:end">
            <input type="checkbox" id="sf-sales" ${s.enable_sales ? 'checked' : ''} /> سجل العملاء المحتملين
          </label>
          <label class="switch" style="align-self:end">
            <input type="checkbox" id="sf-portal" ${s.enable_portal ? 'checked' : ''} /> بوابة العميل
          </label>
        </div>
        <h4 style="margin-top:14px">أهم ٣ أهداف للمقر</h4>
        <div class="grid" style="gap:8px">
          ${[0, 1, 2]
            .map(
              (i) =>
                `<input class="goal-input" placeholder="هدف ${i + 1}" value="${esc(goals[i] || '')}" />`
            )
            .join('')}
        </div>
        <button class="btn primary" data-action="save-settings" style="margin-top:12px">حفظ الإعدادات</button>
      </div>

      <div class="card">
        <h3>الصلاحيات</h3>
        <table>
          <thead><tr><th>الدور</th><th>يشوف</th><th>يعدّل</th></tr></thead>
          <tbody>
            <tr><td>المالك</td><td>كل المقر والمهام والإعدادات</td><td>كل حاجة</td></tr>
            <tr><td>عضو الفريق</td><td>مهامه ومهام قسمه وبطاقات الفريق</td><td>حالة مهامه والتسليم بين الأقسام</td></tr>
            <tr><td>العميل</td><td>مشروعه ومخرجاته المكتملة فقط</td><td>لا شيء (عرض فقط)</td></tr>
          </tbody>
        </table>
        <h4 style="margin-top:14px">حسابات الدخول</h4>
        <table><tbody>${(state.data.accounts || [])
          .map(
            (a) => `<tr><td>${esc(a.name)}</td><td class="muted small">${esc(a.email)}</td>
              <td><span class="pill">${a.role === 'owner' ? 'مالك' : a.role === 'member' ? 'فريق' : 'عميل'}</span></td></tr>`
          )
          .join('')}</tbody></table>
        <p class="muted small" style="margin-top:8px">باسوردات الحسابات التجريبية: owner1234 / member1234 / client1234. أي عضو جديد تقدر تعمله حساب من بطاقته.</p>
        <p class="muted small" style="margin-top:6px">الصلاحيات متطبّقة على السيرفر، مش مخفية في الشاشة بس.</p>
      </div>
    </div>

    <div class="card" style="margin-top:14px">
      <div class="spread"><h3>الأقسام والمساحات</h3>
        <button class="btn sm" data-action="new-dept">+ قسم</button></div>
      <table><tbody>${deptRows}</tbody></table>
    </div>

    <div class="card" style="margin-top:14px">
      <div class="spread"><h3>الفريق</h3>
        <button class="btn sm" data-action="new-person">+ عضو</button></div>
      <table><tbody>${peopleRows}</tbody></table>
    </div>

    <div class="card" style="margin-top:14px">
      <h3>التكاملات</h3>
      <p class="muted small">التكاملات غير المربوطة بتظهر معطّلة، ومفيش إرسال أو نشر من غير موافقة صريحة.</p>
      ${integrations}
    </div>

    <div class="card" style="margin-top:14px">
      <h3>البيانات التجريبية</h3>
      <p class="muted small">
        عندك ${state.data.demoCounts.tasks} مهمة و${state.data.demoCounts.people} شخص و${state.data.demoCounts.departments} قسم تجريبي.
        تقدر تحذفها كلها وتبدأ ببياناتك، أو ترجّعها تاني.
      </p>
      <div class="row">
        <button class="btn danger sm" data-action="delete-demo">احذف البيانات التجريبية</button>
        <button class="btn sm" data-action="reset-demo">رجّع البيانات التجريبية</button>
      </div>
    </div>`;
}

/* ---------------- client portal ---------------- */
export function renderPortal() {
  const projects = state.data.projects;
  if (!projects.length) {
    $('#view-portal').innerHTML = '<p class="muted">مفيش مشروع مرتبط بحسابك.</p>';
    return;
  }
  const blocks = projects
    .map((p) => {
      const tasks = state.data.tasks.filter((t) => t.project_id === p.id);
      const outputs = tasks.filter((t) => t.status === 'done');
      const active = tasks.filter((t) => t.status !== 'done');
      return `<div class="card" style="margin-bottom:14px">
        <h3>${esc(p.name)}</h3>
        <p class="muted small">${active.length} خطوة جارية · ${outputs.length} مخرج جاهز</p>
        <h4 style="margin-top:12px">المخرجات الجاهزة</h4>
        ${
          outputs.length
            ? outputs
                .map(
                  (t) => `<div class="card" style="box-shadow:none;margin-bottom:8px">
                    <strong>${esc(t.title)}</strong>
                    <div class="muted small">${esc(t.deliverable || 'بدون مخرج محدد')} · ${t.due_date ? fmtDate(t.due_date) : ''}</div>
                  </div>`
                )
                .join('')
            : '<p class="muted small">لسه مفيش مخرجات مكتملة.</p>'
        }
        <h4 style="margin-top:12px">الخطوات الجارية</h4>
        ${
          active.length
            ? active
                .map(
                  (t) =>
                    `<div class="spread" style="padding:6px 0;border-bottom:1px dashed var(--line)">
                      <span>${esc(t.title)}</span><span class="pill status-${t.status}">${statusLabel(t.status)}</span></div>`
                )
                .join('')
            : '<p class="muted small">مفيش خطوات جارية.</p>'
        }
      </div>`;
    })
    .join('');
  $('#view-portal').innerHTML = `
    <div class="section-head"><div><h2>بوابتي</h2>
      <p class="muted small">بتشوف مشروعك ومخرجاته فقط.</p></div></div>
    ${blocks}`;
}

/* ---------------- forms ---------------- */
export function personForm(person) {
  const p = person || {
    name: '',
    title: '',
    responsibilities: '',
    delivers_to: '',
    availability: 'available',
    kind: 'employee',
    color: '#3b6ea5',
    role_ids: [],
  };
  const roles = p.role_ids || [];
  openModal(`
    <div class="spread"><h2 style="margin:0">${person ? 'تعديل عضو' : 'عضو فريق جديد'}</h2>
      <button class="btn sm ghost" data-action="close-modal">✕</button></div>
    <div class="form-grid" style="margin-top:12px">
      <label>الاسم<input id="pf-name" value="${esc(p.name)}" /></label>
      <label>المسمى الوظيفي<input id="pf-title" value="${esc(p.title)}" /></label>
      <label class="full">الأقسام والأدوار (تقدر تختار أكثر من دور)
        <div id="pf-roles" class="row" style="gap:12px;margin-top:4px">
          ${state.data.departments
            .filter((d) => !d.is_room)
            .map(
              (d) => `<label class="switch"><input type="checkbox" value="${d.id}" ${
                roles.includes(d.id) ? 'checked' : ''
              } /> ${esc(d.name)}</label>`
            )
            .join('')}
        </div>
      </label>
      <label class="full">المسؤوليات<textarea id="pf-resp">${esc(p.responsibilities)}</textarea></label>
      <label>يسلّم لـ<input id="pf-delivers" value="${esc(p.delivers_to)}" /></label>
      <label>حالة التوفر
        <select id="pf-avail">${options(Object.entries(AVAIL), p.availability)}</select>
      </label>
      <label>نوع الشخصية
        <select id="pf-kind">${options(Object.entries(KINDS), p.kind)}</select>
      </label>
      <label>اللون<input type="color" id="pf-color" value="${esc(p.color)}" /></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-action="save-person" data-id="${person ? person.id : ''}">حفظ</button>
      <button class="btn" data-action="close-modal">إلغاء</button>
    </div>`);
}

export function taskForm(task, defaults = {}) {
  const t = task || {
    title: '',
    project_id: null,
    dept_id: null,
    owner_id: defaults.owner_id || null,
    due_date: todayISO(),
    status: 'new',
    deliverable: '',
    needs_decision: false,
    decision_note: '',
  };
  const ownerDept = t.owner_id ? (byId(state.data.people, t.owner_id) || {}).dept_id : null;
  openModal(`
    <div class="spread"><h2 style="margin:0">${task ? 'تعديل مهمة' : 'مهمة جديدة'}</h2>
      <button class="btn sm ghost" data-action="close-modal">✕</button></div>
    <div class="form-grid" style="margin-top:12px">
      <label class="full">عنوان المهمة<input id="tf-title" value="${esc(t.title)}" /></label>
      <label>المشروع
        <select id="tf-project">${options(
          state.data.projects.map((p) => [p.id, p.name]),
          t.project_id,
          'بدون مشروع'
        )}</select>
      </label>
      <label>القسم
        <select id="tf-dept">${options(
          state.data.departments.filter((d) => !d.is_room).map((d) => [d.id, d.name]),
          t.dept_id || ownerDept,
          'بدون قسم'
        )}</select>
      </label>
      <label>المسؤول عن التسليم
        <select id="tf-owner">${options(
          state.data.people.map((p) => [p.id, p.name + (p.title ? ' — ' + p.title : '')]),
          t.owner_id,
          'اختار مسؤول'
        )}</select>
      </label>
      <label>الموعد<input type="date" id="tf-due" value="${dateVal(t.due_date)}" /></label>
      <label>الحالة
        <select id="tf-status">${options(STATUSES.map((s) => [s.key, s.label]), t.status)}</select>
      </label>
      <label class="full">المخرج المطلوب<input id="tf-deliverable" value="${esc(t.deliverable)}" placeholder="مثال: عرض سعر PDF" /></label>
      <label class="switch full"><input type="checkbox" id="tf-decision" ${t.needs_decision ? 'checked' : ''} /> محتاجة قرار من المالك</label>
      <label class="full">ملاحظة القرار<input id="tf-decision-note" value="${esc(t.decision_note || '')}" /></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-action="save-task" data-id="${task ? task.id : ''}">حفظ</button>
      <button class="btn" data-action="close-modal">إلغاء</button>
    </div>`);
}

export function deptForm(dept) {
  const d = dept || { name: '', kind: 'custom', color: '#2f6f4f' };
  openModal(`
    <div class="spread"><h2 style="margin:0">${dept ? 'تعديل قسم' : 'قسم جديد'}</h2>
      <button class="btn sm ghost" data-action="close-modal">✕</button></div>
    <div class="form-grid" style="margin-top:12px">
      <label class="full">اسم القسم<input id="df-name" value="${esc(d.name)}" /></label>
      <label>النوع
        <select id="df-kind">${options(
          [
            ['management', 'إدارة'],
            ['operations', 'تشغيل'],
            ['production', 'إنتاج وتنفيذ'],
            ['marketing_sales', 'تسويق ومبيعات'],
            ['customer_service', 'خدمة عملاء'],
            ['meeting', 'غرفة اجتماعات'],
            ['reception', 'استقبال'],
            ['board', 'لوحة مهام'],
            ['custom', 'قسم مخصص'],
          ],
          d.kind
        )}</select>
      </label>
      <label>اللون<input type="color" id="df-color" value="${esc(d.color)}" /></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-action="save-dept" data-id="${dept ? dept.id : ''}">حفظ</button>
      <button class="btn" data-action="close-modal">إلغاء</button>
    </div>`);
}

export function leadForm(lead) {
  const l = lead || {
    name: '',
    company: '',
    stage: 'new',
    last_contact: todayISO(),
    next_action: '',
    next_action_at: todayISO(),
    owner_id: null,
  };
  openModal(`
    <div class="spread"><h2 style="margin:0">${lead ? 'تعديل عميل محتمل' : 'عميل محتمل جديد'}</h2>
      <button class="btn sm ghost" data-action="close-modal">✕</button></div>
    <div class="form-grid" style="margin-top:12px">
      <label>الاسم<input id="lf-name" value="${esc(l.name)}" /></label>
      <label>الشركة<input id="lf-company" value="${esc(l.company)}" /></label>
      <label>المرحلة
        <select id="lf-stage">${options(Object.entries(STAGES), l.stage)}</select>
      </label>
      <label>آخر تواصل<input type="date" id="lf-last" value="${dateVal(l.last_contact)}" /></label>
      <label class="full">الإجراء التالي<input id="lf-next" value="${esc(l.next_action)}" /></label>
      <label>موعد الإجراء<input type="date" id="lf-next-at" value="${dateVal(l.next_action_at)}" /></label>
      <label>المسؤول
        <select id="lf-owner">${options(
          state.data.people.map((p) => [p.id, p.name]),
          l.owner_id,
          'غير مسند'
        )}</select>
      </label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-action="save-lead" data-id="${lead ? lead.id : ''}">حفظ</button>
      <button class="btn" data-action="close-modal">إلغاء</button>
    </div>`);
}

export function accountForm(person) {
  openModal(`
    <div class="spread"><h2 style="margin:0">حساب دخول لـ ${esc(person.name)}</h2>
      <button class="btn sm ghost" data-action="close-modal">✕</button></div>
    <p class="muted small">الحساب ده بيدخل كعضو فريق: يشوف مهامه ومهام قسمه بس.</p>
    <div class="form-grid" style="margin-top:12px">
      <label class="full">البريد الإلكتروني<input id="ac-email" type="email" placeholder="name@company.com" /></label>
      <label class="full">كلمة المرور (8 حروف على الأقل)<input id="ac-password" type="text" /></label>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-action="save-account" data-id="${person.id}">إنشاء الحساب</button>
      <button class="btn" data-action="close-modal">إلغاء</button>
    </div>`);
}

/* handlers owned by this module */
document.addEventListener('click', (evt) => {
  const btn = evt.target.closest('[data-action="edit-lead"]');
  if (!btn) return;
  const lead = byId(state.data.leads, btn.dataset.id);
  if (lead) leadForm(lead);
});
