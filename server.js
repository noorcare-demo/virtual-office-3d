'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { pool, q, initDb, verifyPassword, hashPassword, resetDemo } = require('./db');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '10m' }));

const COOKIE = 'voffice';
const DAY = 24 * 60 * 60 * 1000;

function cookies(req) {
  const out = {};
  String(req.headers.cookie || '')
    .split(';')
    .forEach((part) => {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
  return out;
}

async function attachUser(req, res, next) {
  try {
    const token = cookies(req)[COOKIE];
    if (token) {
      const { rows } = await q(
        `SELECT u.id, u.name, u.email, u.role, u.person_id, u.client_id
           FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1`,
        [token]
      );
      if (rows[0]) req.user = rows[0];
    }
    next();
  } catch (err) {
    next(err);
  }
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  next();
}

function requireOwner(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  if (req.user.role !== 'owner') return res.status(403).json({ error: 'forbidden' });
  next();
}

app.use(attachUser);

// ---------- auth ----------
app.post('/api/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const { rows } = await q('SELECT * FROM users WHERE lower(email) = $1', [email]);
    const user = rows[0];
    if (!user || !verifyPassword(password, user.pass_hash)) {
      return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    await q('INSERT INTO sessions (token, user_id) VALUES ($1,$2)', [token, user.id]);
    res.setHeader(
      'Set-Cookie',
      `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor((30 * DAY) / 1000)}`
    );
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/logout', async (req, res) => {
  const token = cookies(req)[COOKIE];
  if (token) await q('DELETE FROM sessions WHERE token = $1', [token]);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/me', requireUser, (req, res) => res.json({ user: req.user }));

// ---------- bootstrap ----------
async function myDeptIds(user) {
  if (user.role !== 'member' || !user.person_id) return [];
  const { rows } = await q('SELECT dept_id FROM person_roles WHERE person_id = $1', [user.person_id]);
  const direct = await q('SELECT dept_id FROM people WHERE id = $1 AND dept_id IS NOT NULL', [user.person_id]);
  const ids = new Set(rows.map((r) => r.dept_id));
  direct.rows.forEach((r) => ids.add(r.dept_id));
  return [...ids];
}

app.get('/api/bootstrap', requireUser, async (req, res, next) => {
  try {
    const u = req.user;
    const settings = (await q('SELECT * FROM settings WHERE id = 1')).rows[0];
    const departments = (await q('SELECT * FROM departments ORDER BY sort, id')).rows;
    const people = (
      await q(`SELECT p.*, COALESCE(json_agg(pr.dept_id) FILTER (WHERE pr.dept_id IS NOT NULL), '[]') AS role_ids,
                      EXISTS (SELECT 1 FROM users u WHERE u.person_id = p.id) AS has_account
                 FROM people p LEFT JOIN person_roles pr ON pr.person_id = p.id
                GROUP BY p.id ORDER BY p.id`)
    ).rows;
    const projects = (await q('SELECT * FROM projects ORDER BY id')).rows;
    const clients = (await q('SELECT * FROM clients ORDER BY id')).rows;
    const integrations = (await q('SELECT * FROM integrations ORDER BY key')).rows;
    const accounts =
      u.role === 'owner'
        ? (await q('SELECT id, name, email, role, person_id, client_id FROM users ORDER BY id')).rows
        : [];
    const tasks = (
      await q(`SELECT t.*, p.name AS project_name, p.client_id AS client_id, c.name AS client_name,
                      d.name AS dept_name, d.color AS dept_color, o.name AS owner_name, o.kind AS owner_kind,
                      o.availability AS owner_availability
                 FROM tasks t
                 LEFT JOIN projects p ON p.id = t.project_id
                 LEFT JOIN clients c ON c.id = p.client_id
                 LEFT JOIN departments d ON d.id = t.dept_id
                 LEFT JOIN people o ON o.id = t.owner_id
                ORDER BY t.due_date NULLS LAST, t.id`)
    ).rows;
    const handoffs = (
      await q(`SELECT h.*, fd.name AS from_dept_name, td.name AS to_dept_name,
                      bp.name AS by_person_name, no.name AS next_owner_name
                 FROM handoffs h
                 LEFT JOIN departments fd ON fd.id = h.from_dept_id
                 LEFT JOIN departments td ON td.id = h.to_dept_id
                 LEFT JOIN people bp ON bp.id = h.by_person_id
                 LEFT JOIN people no ON no.id = h.next_owner_id
                ORDER BY h.created_at DESC`)
    ).rows;
    const logs = (
      await q(`SELECT * FROM task_log ORDER BY created_at DESC LIMIT 300`)
    ).rows;
    let leads = (
      await q(`SELECT l.*, o.name AS owner_name FROM leads l LEFT JOIN people o ON o.id = l.owner_id ORDER BY l.next_action_at NULLS LAST`)
    ).rows;

    const myDepts = await myDeptIds(u);
    let visibleTasks = tasks;
    if (u.role === 'member') {
      visibleTasks = tasks.filter(
        (t) => t.owner_id === u.person_id || myDepts.includes(t.dept_id)
      );
    } else if (u.role === 'client') {
      visibleTasks = tasks.filter((t) => t.client_id === u.client_id);
    }
    const visibleIds = new Set(visibleTasks.map((t) => t.id));

    if (u.role === 'client' && !settings.enable_portal) {
      return res.status(403).json({ error: 'بوابة العميل غير مفعّلة' });
    }
    if (u.role === 'client') {
      // العميل يشوف مشروعه ومخرجاته فقط: مفيش بيانات فريق أو أقسام أو تكاملات
      return res.json({
        user: u,
        settings: { company: settings.company, sector: settings.sector, primary_color: settings.primary_color, accent_color: settings.accent_color, enable_sales: false, enable_portal: settings.enable_portal, goals: settings.goals, lang: settings.lang, audience: settings.audience, layout: settings.layout },
        departments: [],
        people: [],
        projects: projects.filter((p) => p.client_id === u.client_id),
        clients: [],
        integrations: [],
        tasks: visibleTasks,
        handoffs: [],
        logs: [],
        leads: [],
        myDeptIds: [],
        demoCounts: { tasks: 0, people: 0, departments: 0 },
      });
    }
    if (u.role !== 'owner' && !settings.enable_sales) leads = [];

    res.json({
      user: u,
      settings,
      departments,
      people,
      projects:
        u.role === 'client' ? projects.filter((p) => p.client_id === u.client_id) : projects,
      clients: u.role === 'client' ? [] : clients,
      integrations,
      tasks: visibleTasks,
      handoffs: handoffs.filter((h) => visibleIds.has(h.task_id)),
      logs: logs.filter((l) => visibleIds.has(l.task_id)),
      leads,
      accounts,
      myDeptIds: myDepts,
      demoCounts: {
        tasks: tasks.filter((t) => t.is_demo).length,
        people: people.filter((p) => p.is_demo).length,
        departments: departments.filter((d) => d.is_demo).length,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- settings ----------
app.patch('/api/settings', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const allowed = [
      'company',
      'sector',
      'audience',
      'primary_color',
      'accent_color',
      'layout',
      'lang',
    ];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const k of allowed) {
      if (b[k] !== undefined) {
        sets.push(`${k} = $${i++}`);
        vals.push(b[k]);
      }
    }
    if (b.goals !== undefined) {
      sets.push(`goals = $${i++}::jsonb`);
      vals.push(JSON.stringify(b.goals));
    }
    if (b.enable_sales !== undefined) {
      sets.push(`enable_sales = $${i++}`);
      vals.push(!!b.enable_sales);
    }
    if (b.enable_portal !== undefined) {
      sets.push(`enable_portal = $${i++}`);
      vals.push(!!b.enable_portal);
    }
    if (!sets.length) return res.json({ ok: true });
    sets.push('updated_at = now()');
    const { rows } = await q(`UPDATE settings SET ${sets.join(', ')} WHERE id = 1 RETURNING *`, vals);
    res.json({ settings: rows[0] });
  } catch (err) {
    next(err);
  }
});

// ---------- departments ----------
app.post('/api/departments', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const { rows } = await q(
      `INSERT INTO departments (name, kind, color, x, z, w, d, is_room, is_demo, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,(SELECT COALESCE(max(sort),0)+1 FROM departments)) RETURNING *`,
      [
        String(b.name || 'قسم جديد').slice(0, 80),
        b.kind || 'custom',
        b.color || '#2f6f4f',
        Number(b.x ?? 0),
        Number(b.z ?? 0),
        Number(b.w ?? 4.5),
        Number(b.d ?? 4.5),
        !!b.is_room,
      ]
    );
    res.json({ department: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/departments/:id', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = ['name', 'kind', 'color', 'x', 'z', 'w', 'd', 'sort'];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const f of fields) {
      if (b[f] !== undefined) {
        sets.push(`${f} = $${i++}`);
        vals.push(b[f]);
      }
    }
    if (!sets.length) return res.json({ ok: true });
    vals.push(req.params.id);
    const { rows } = await q(
      `UPDATE departments SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
      vals
    );
    res.json({ department: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/departments/:id', requireOwner, async (req, res, next) => {
  try {
    const used = await q('SELECT count(*)::int AS n FROM tasks WHERE dept_id = $1', [req.params.id]);
    if (used.rows[0].n > 0)
      return res.status(409).json({ error: 'القسم مرتبط بمهام. انقل المهام لقسم آخر الأول.' });
    await q('DELETE FROM departments WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- people ----------
app.post('/api/people', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const roles = Array.isArray(b.role_ids) ? b.role_ids.filter(Boolean) : [];
    const primary = b.dept_id || roles[0] || null;
    const { rows } = await q(
      `INSERT INTO people (name, title, dept_id, responsibilities, delivers_to, availability, kind, x, z, color, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false) RETURNING *`,
      [
        String(b.name || 'عضو جديد').slice(0, 80),
        String(b.title || '').slice(0, 120),
        primary,
        String(b.responsibilities || '').slice(0, 600),
        String(b.delivers_to || '').slice(0, 200),
        b.availability || 'available',
        ['demo', 'employee', 'ai'].includes(b.kind) ? b.kind : 'employee',
        b.x ?? null,
        b.z ?? null,
        b.color || '#3b6ea5',
      ]
    );
    const person = rows[0];
    for (const d of new Set([primary, ...roles].filter(Boolean))) {
      await q('INSERT INTO person_roles (person_id, dept_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
        person.id,
        d,
      ]);
    }
    res.json({ person });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/people/:id', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = ['name', 'title', 'dept_id', 'responsibilities', 'delivers_to', 'availability', 'x', 'z', 'color', 'kind'];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const f of fields) {
      if (b[f] !== undefined) {
        sets.push(`${f} = $${i++}`);
        vals.push(b[f]);
      }
    }
    if (sets.length) {
      sets.push('updated_at = now()');
      vals.push(req.params.id);
      await q(`UPDATE people SET ${sets.join(', ')} WHERE id = $${i}`, vals);
    }
    if (Array.isArray(b.role_ids)) {
      await q('DELETE FROM person_roles WHERE person_id = $1', [req.params.id]);
      for (const d of new Set([b.dept_id, ...b.role_ids].filter(Boolean))) {
        await q('INSERT INTO person_roles (person_id, dept_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
          req.params.id,
          d,
        ]);
      }
    }
    const { rows } = await q('SELECT * FROM people WHERE id = $1', [req.params.id]);
    res.json({ person: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.post('/api/people/:id/account', requireOwner, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'اكتب بريد إلكتروني صحيح' });
    if (password.length < 8) return res.status(400).json({ error: 'كلمة المرور 8 حروف على الأقل' });
    const person = (await q('SELECT * FROM people WHERE id = $1', [req.params.id])).rows[0];
    if (!person) return res.status(404).json({ error: 'العضو مش موجود' });
    const exists = await q('SELECT 1 FROM users WHERE lower(email) = $1', [email]);
    if (exists.rows.length) return res.status(409).json({ error: 'البريد ده مستخدم بالفعل' });
    const { rows } = await q(
      `INSERT INTO users (name, email, role, person_id, client_id, pass_hash, is_demo)
       VALUES ($1,$2,'member',$3,NULL,$4,false) RETURNING id, name, email, role, person_id`,
      [person.name, email, person.id, hashPassword(password)]
    );
    res.json({ account: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/people/:id', requireOwner, async (req, res, next) => {
  try {
    const used = await q('SELECT count(*)::int AS n FROM tasks WHERE owner_id = $1', [req.params.id]);
    if (used.rows[0].n > 0)
      return res.status(409).json({ error: 'على هذا الشخص مهام مسندة. أسند المهام لشخص آخر الأول.' });
    await q('DELETE FROM people WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- projects & clients ----------
app.post('/api/projects', requireOwner, async (req, res, next) => {
  try {
    const { rows } = await q(
      'INSERT INTO projects (name, client_id, is_demo) VALUES ($1,$2,false) RETURNING *',
      [String(req.body.name || 'مشروع جديد').slice(0, 120), req.body.client_id || null]
    );
    res.json({ project: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.post('/api/clients', requireOwner, async (req, res, next) => {
  try {
    const { rows } = await q(
      'INSERT INTO clients (name, contact, is_demo) VALUES ($1,$2,false) RETURNING *',
      [String(req.body.name || 'عميل جديد').slice(0, 120), String(req.body.contact || '').slice(0, 120)]
    );
    res.json({ client: rows[0] });
  } catch (err) {
    next(err);
  }
});

// ---------- tasks ----------
function canTouchTask(user, task, myDepts) {
  if (user.role === 'owner') return true;
  if (user.role !== 'member') return false;
  return task.owner_id === user.person_id || (task.dept_id && myDepts.includes(task.dept_id));
}

async function getTask(id) {
  const { rows } = await q('SELECT * FROM tasks WHERE id = $1', [id]);
  return rows[0];
}

app.post('/api/tasks', requireUser, async (req, res, next) => {
  try {
    const b = req.body || {};
    const myDepts = await myDeptIds(req.user);
    if (req.user.role === 'client') return res.status(403).json({ error: 'forbidden' });
    let deptId = b.dept_id || null;
    if (req.user.role === 'member') {
      deptId = deptId || myDepts[0] || null;
      if (deptId && !myDepts.includes(deptId))
        return res.status(403).json({ error: 'تقدر تضيف مهام في قسمك فقط' });
    }
    const { rows } = await q(
      `INSERT INTO tasks (title, project_id, dept_id, owner_id, due_date, status, deliverable, needs_decision, decision_note, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false) RETURNING *`,
      [
        String(b.title || 'مهمة جديدة').slice(0, 200),
        b.project_id || null,
        deptId,
        b.owner_id || null,
        b.due_date || null,
        ['new', 'in_progress', 'review', 'done'].includes(b.status) ? b.status : 'new',
        String(b.deliverable || '').slice(0, 300),
        !!b.needs_decision,
        String(b.decision_note || '').slice(0, 300),
      ]
    );
    await q('INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,$2,$3,$4)', [
      rows[0].id,
      'created',
      req.user.name,
      'أُنشئت المهمة',
    ]);
    res.json({ task: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/tasks/:id', requireUser, async (req, res, next) => {
  try {
    const task = await getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'not found' });
    const myDepts = await myDeptIds(req.user);
    if (!canTouchTask(req.user, task, myDepts)) return res.status(403).json({ error: 'forbidden' });
    const b = req.body || {};
    const fields = ['title', 'project_id', 'dept_id', 'owner_id', 'due_date', 'deliverable', 'needs_decision', 'decision_note'];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const f of fields) {
      if (b[f] === undefined) continue;
      if (req.user.role === 'member' && !['due_date', 'deliverable', 'needs_decision', 'decision_note'].includes(f))
        continue;
      sets.push(`${f} = $${i++}`);
      vals.push(b[f]);
    }
    if (sets.length) {
      sets.push('updated_at = now()');
      vals.push(req.params.id);
      await q(`UPDATE tasks SET ${sets.join(', ')} WHERE id = $${i}`, vals);
      await q('INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,$2,$3,$4)', [
        req.params.id,
        'updated',
        req.user.name,
        'تحديث بيانات المهمة',
      ]);
    }
    res.json({ task: await getTask(req.params.id) });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/tasks/:id', requireOwner, async (req, res, next) => {
  try {
    await q('DELETE FROM tasks WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const STATUS_LABEL = { new: 'جديدة', in_progress: 'قيد التنفيذ', review: 'بانتظار المراجعة', done: 'مكتملة' };

app.post('/api/tasks/:id/status', requireUser, async (req, res, next) => {
  try {
    const task = await getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'not found' });
    const myDepts = await myDeptIds(req.user);
    if (!canTouchTask(req.user, task, myDepts)) return res.status(403).json({ error: 'forbidden' });
    const status = String(req.body.status || '');
    if (!STATUS_LABEL[status]) return res.status(400).json({ error: 'حالة غير معروفة' });
    await q('UPDATE tasks SET status = $1, updated_at = now() WHERE id = $2', [status, task.id]);
    await q('INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,$2,$3,$4)', [
      task.id,
      'status',
      req.user.name,
      `الحالة: ${STATUS_LABEL[task.status]} ← ${STATUS_LABEL[status]}`,
    ]);
    res.json({ task: await getTask(task.id) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/tasks/:id/handoff', requireUser, async (req, res, next) => {
  try {
    const task = await getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'not found' });
    const myDepts = await myDeptIds(req.user);
    if (!canTouchTask(req.user, task, myDepts)) return res.status(403).json({ error: 'forbidden' });
    const b = req.body || {};
    const toDept = b.to_dept_id || null;
    if (!toDept) return res.status(400).json({ error: 'اختر القسم اللي هيستلم' });
    const delivered = String(b.delivered || '').slice(0, 500);
    if (!delivered.trim()) return res.status(400).json({ error: 'اكتب إيه اللي اتسلّم' });
    const nextOwner = b.next_owner_id || null;
    await q(
      `INSERT INTO handoffs (task_id, from_dept_id, to_dept_id, by_person_id, delivered, next_owner_id, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [task.id, task.dept_id, toDept, req.user.person_id || null, delivered, nextOwner, String(b.note || '').slice(0, 300)]
    );
    await q('UPDATE tasks SET dept_id = $1, owner_id = COALESCE($2, owner_id), updated_at = now() WHERE id = $3', [
      toDept,
      nextOwner,
      task.id,
    ]);
    await q('INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,$2,$3,$4)', [
      task.id,
      'handoff',
      req.user.name,
      `تسليم للقسم الجديد: ${delivered}`,
    ]);
    res.json({ task: await getTask(task.id) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/tasks/:id/decision', requireUser, async (req, res, next) => {
  try {
    const task = await getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'not found' });
    const myDepts = await myDeptIds(req.user);
    if (!canTouchTask(req.user, task, myDepts)) return res.status(403).json({ error: 'forbidden' });
    const needs = !!req.body.needs_decision;
    await q('UPDATE tasks SET needs_decision = $1, decision_note = $2, updated_at = now() WHERE id = $3', [
      needs,
      String(req.body.decision_note || '').slice(0, 300),
      task.id,
    ]);
    await q('INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,$2,$3,$4)', [
      task.id,
      'decision',
      req.user.name,
      needs ? 'تحتاج قرار المالك' : 'اتخذ القرار واتقفلت',
    ]);
    res.json({ task: await getTask(task.id) });
  } catch (err) {
    next(err);
  }
});

// ---------- leads ----------
app.post('/api/leads', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const { rows } = await q(
      `INSERT INTO leads (name, company, stage, last_contact, next_action, next_action_at, owner_id, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,false) RETURNING *`,
      [
        String(b.name || 'عميل محتمل').slice(0, 120),
        String(b.company || '').slice(0, 120),
        b.stage || 'new',
        b.last_contact || null,
        String(b.next_action || '').slice(0, 200),
        b.next_action_at || null,
        b.owner_id || null,
      ]
    );
    res.json({ lead: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/leads/:id', requireOwner, async (req, res, next) => {
  try {
    const b = req.body || {};
    const fields = ['name', 'company', 'stage', 'last_contact', 'next_action', 'next_action_at', 'owner_id'];
    const sets = [];
    const vals = [];
    let i = 1;
    for (const f of fields) {
      if (b[f] !== undefined) {
        sets.push(`${f} = $${i++}`);
        vals.push(b[f]);
      }
    }
    if (!sets.length) return res.json({ ok: true });
    vals.push(req.params.id);
    const { rows } = await q(`UPDATE leads SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, vals);
    res.json({ lead: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/leads/:id', requireOwner, async (req, res, next) => {
  try {
    await q('DELETE FROM leads WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- demo data ----------
app.delete('/api/demo-data', requireOwner, async (req, res, next) => {
  try {
    await q('DELETE FROM tasks WHERE is_demo = true');
    await q('DELETE FROM leads WHERE is_demo = true');
    await q('DELETE FROM people WHERE is_demo = true');
    await q('DELETE FROM projects WHERE is_demo = true');
    await q('DELETE FROM clients WHERE is_demo = true');
    await q('DELETE FROM departments WHERE is_demo = true');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/demo-data/reset', requireOwner, async (req, res, next) => {
  try {
    await resetDemo();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', async (req, res, next) => {
  try {
    const r = await q('SELECT count(*)::int AS n FROM tasks');
    res.json({ ok: true, tasks: r.rows[0].n });
  } catch (err) {
    res.status(500).json({ ok: false, error: 'db' });
  }
});

// SPA fallback
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

const PORT = process.env.PORT || 3000;

initDb()
  .then((info) => {
    app.listen(PORT, () => {
      console.log(`virtual office listening on ${PORT} (seeded: ${info.seeded})`);
    });
  })
  .catch((err) => {
    console.error('startup failed', err);
    process.exit(1);
  });
