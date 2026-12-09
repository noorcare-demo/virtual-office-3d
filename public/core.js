export const STATUSES = [
  { key: 'new', label: 'جديدة' },
  { key: 'in_progress', label: 'قيد التنفيذ' },
  { key: 'review', label: 'بانتظار المراجعة' },
  { key: 'done', label: 'مكتملة' },
];

export const AVAIL = { available: 'متاح', busy: 'مشغول', away: 'غير موجود' };
export const AVAIL_ORDER = ['available', 'busy', 'away'];

export const STAGES = {
  new: 'جديد',
  qualified: 'مؤهل',
  proposal: 'عرض سعر',
  negotiation: 'تفاوض',
  won: 'تم البيع',
  lost: 'خسارة',
};

export const KINDS = { employee: 'موظف بحساب', demo: 'شخصية تجريبية', ai: 'مساعد ذكي' };

export const state = {
  data: null,
  view: 'office',
  mode: window.innerWidth < 900 ? '2d' : '3d',
  drawer: null,
  mounted3d: false,
};

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

export async function api(path, method = 'GET', body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    json = null;
  }
  if (!res.ok) {
    const err = new Error((json && json.error) || 'تعذّر تنفيذ الطلب');
    err.status = res.status;
    throw err;
  }
  return json;
}

let toastTimer = null;
export function toast(message, isError = false) {
  const box = $('#toast');
  box.textContent = message;
  box.className = 'toast' + (isError ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hidden'), 2600);
}

export function openModal(html) {
  $('#modal-card').innerHTML = html;
  $('#modal').classList.remove('hidden');
}

export function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal-card').innerHTML = '';
}

export function todayISO() {
  return new Date().toLocaleDateString('en-CA');
}

export function fmtDate(value) {
  if (!value) return 'بدون موعد';
  const d = new Date(String(value).slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return 'بدون موعد';
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
}

export function dayDiff(value) {
  if (!value) return null;
  const d = new Date(String(value).slice(0, 10) + 'T00:00:00');
  const t = new Date(todayISO() + 'T00:00:00');
  return Math.round((d - t) / 86400000);
}

export function dueChip(task) {
  const diff = dayDiff(task.due_date);
  if (task.status === 'done') return `<span class="pill status-done">مكتملة</span>`;
  if (diff === null) return `<span class="pill">بدون موعد</span>`;
  if (diff < 0) return `<span class="pill overdue">متأخرة ${Math.abs(diff)} يوم</span>`;
  if (diff === 0) return `<span class="pill today">النهاردة</span>`;
  return `<span class="pill">بعد ${diff} يوم</span>`;
}

export function byId(list, id) {
  return (list || []).find((x) => String(x.id) === String(id));
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return (parts[0] || '?').slice(0, 1) + (parts[1] ? parts[1].slice(0, 1) : '');
}

export function statusLabel(key) {
  const s = STATUSES.find((x) => x.key === key);
  return s ? s.label : key;
}

export function deptName(id) {
  const d = byId(state.data.departments, id);
  return d ? d.name : 'بدون قسم';
}

export function personName(id) {
  const p = byId(state.data.people, id);
  return p ? p.name : 'غير مسند';
}

export function visibleTasks() {
  return state.data.tasks || [];
}

export function isOwner() {
  return state.data && state.data.user.role === 'owner';
}

export function isMember() {
  return state.data && state.data.user.role === 'member';
}

export function isClient() {
  return state.data && state.data.user.role === 'client';
}
