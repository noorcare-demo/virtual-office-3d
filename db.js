'use strict';
const crypto = require('crypto');
const pg = require('pg');
const { Pool } = pg;
pg.types.setTypeParser(1082, (v) => v);

const url = process.env.DATABASE_URL || '';
const isLocal = !url || /localhost|127\.0\.0\.1/.test(url);
const pool = new Pool({
  connectionString: url,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: 5,
});

const q = (text, params) => pool.query(text, params);

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${h}`;
}

function verifyPassword(pw, stored) {
  try {
    const [alg, salt, h] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const c = crypto.scryptSync(pw, salt, 64);
    const b = Buffer.from(h, 'hex');
    return c.length === b.length && crypto.timingSafeEqual(c, b);
  } catch (e) {
    return false;
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  id integer PRIMARY KEY DEFAULT 1,
  company text NOT NULL DEFAULT 'شركة تجريبية',
  sector text NOT NULL DEFAULT '',
  audience text NOT NULL DEFAULT 'team',
  goals jsonb NOT NULL DEFAULT '[]'::jsonb,
  lang text NOT NULL DEFAULT 'ar',
  primary_color text NOT NULL DEFAULT '#2f6f4f',
  accent_color text NOT NULL DEFAULT '#c9a227',
  enable_sales boolean NOT NULL DEFAULT true,
  enable_portal boolean NOT NULL DEFAULT true,
  layout text NOT NULL DEFAULT 'open',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
  id serial PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'custom',
  color text NOT NULL DEFAULT '#2f6f4f',
  x real NOT NULL DEFAULT 0,
  z real NOT NULL DEFAULT 0,
  w real NOT NULL DEFAULT 4.5,
  d real NOT NULL DEFAULT 4.5,
  is_room boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS people (
  id serial PRIMARY KEY,
  name text NOT NULL,
  title text NOT NULL DEFAULT '',
  dept_id integer REFERENCES departments(id) ON DELETE SET NULL,
  responsibilities text NOT NULL DEFAULT '',
  delivers_to text NOT NULL DEFAULT '',
  availability text NOT NULL DEFAULT 'available',
  kind text NOT NULL DEFAULT 'demo',
  user_id integer,
  x real,
  z real,
  color text NOT NULL DEFAULT '#3b6ea5',
  is_demo boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS person_roles (
  person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  dept_id integer NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, dept_id)
);

CREATE TABLE IF NOT EXISTS clients (
  id serial PRIMARY KEY,
  name text NOT NULL,
  contact text NOT NULL DEFAULT '',
  is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS projects (
  id serial PRIMARY KEY,
  name text NOT NULL,
  client_id integer REFERENCES clients(id) ON DELETE SET NULL,
  is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS tasks (
  id serial PRIMARY KEY,
  title text NOT NULL,
  project_id integer REFERENCES projects(id) ON DELETE SET NULL,
  dept_id integer REFERENCES departments(id) ON DELETE SET NULL,
  owner_id integer REFERENCES people(id) ON DELETE SET NULL,
  due_date date,
  status text NOT NULL DEFAULT 'new',
  deliverable text NOT NULL DEFAULT '',
  needs_decision boolean NOT NULL DEFAULT false,
  decision_note text NOT NULL DEFAULT '',
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS handoffs (
  id serial PRIMARY KEY,
  task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_dept_id integer,
  to_dept_id integer,
  by_person_id integer,
  delivered text NOT NULL DEFAULT '',
  next_owner_id integer,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_log (
  id serial PRIMARY KEY,
  task_id integer NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'update',
  actor text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS leads (
  id serial PRIMARY KEY,
  name text NOT NULL,
  company text NOT NULL DEFAULT '',
  stage text NOT NULL DEFAULT 'new',
  last_contact date,
  next_action text NOT NULL DEFAULT '',
  next_action_at date,
  owner_id integer REFERENCES people(id) ON DELETE SET NULL,
  is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'member',
  person_id integer REFERENCES people(id) ON DELETE SET NULL,
  client_id integer REFERENCES clients(id) ON DELETE SET NULL,
  pass_hash text NOT NULL,
  is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS sessions (
  token text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integrations (
  key text PRIMARY KEY,
  name text NOT NULL,
  connected boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT ''
);
`;

async function ensureBase() {
  const s = await q('SELECT count(*)::int AS n FROM settings');
  if (s.rows[0].n === 0) {
    await q(
      `INSERT INTO settings (id, company, sector, audience, goals, lang, enable_sales, enable_portal)
       VALUES (1, $1, $2, $3, $4::jsonb, 'ar', true, true)`,
      [
        'شركة تجريبية',
        'خدمات وتوريد',
        'team_clients',
        JSON.stringify(['متابعة التسليم', 'تنظيم الفريق', 'إدارة المبيعات']),
      ]
    );
  }
  const u = await q('SELECT count(*)::int AS n FROM users');
  if (u.rows[0].n === 0) {
    const baseUsers = [
      ['أسماء (المالك)', 'owner@office.local', 'owner', null, null, 'owner1234'],
      ['خالد منصور', 'member@office.local', 'member', null, null, 'member1234'],
      ['شركة النخبة', 'client@office.local', 'client', null, null, 'client1234'],
    ];
    for (const x of baseUsers) {
      await q(
        `INSERT INTO users (name, email, role, person_id, client_id, pass_hash, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,true)`,
        [x[0], x[1], x[2], x[3], x[4], hashPassword(x[5])]
      );
    }
  }
  const integrations = [
    ['whatsapp', 'واتساب الأعمال', 'إرسال تحديثات المهام للفريق عبر واتساب'],
    ['email', 'البريد الإلكتروني', 'إرسال ملخص يومي وتقارير للعملاء'],
    ['calendar', 'التقويم', 'مزامنة المواعيد والاجتماعات مع التقويم'],
    ['crm', 'نظام إدارة العملاء', 'مزامنة العملاء المحتملين ثنائي الاتجاه'],
    ['files', 'التخزين السحابي', 'حفظ المخرجات وملفات التسليم'],
    ['ai', 'المساعد الذكي', 'مساعد يقرأ المهام ويقترح خطوات، يعمل فقط بعد الربط'],
  ];
  for (const i of integrations) {
    await q(
      'INSERT INTO integrations (key, name, connected, note) VALUES ($1,$2,false,$3) ON CONFLICT (key) DO NOTHING',
      [i[0], i[1], i[2]]
    );
  }
}

async function seedDemoData() {

  const depts = [
    ['الاستقبال', 'reception', '#6b7280', -8, -5, 5, 4, true],
    ['غرفة الاجتماعات', 'meeting', '#7c5cbf', 4, -5, 8, 4, true],
    ['الإدارة', 'management', '#2f6f4f', -8, 2, 4.5, 5, false],
    ['التشغيل', 'operations', '#3b6ea5', -2.5, 2, 4.5, 5, false],
    ['الإنتاج والتنفيذ', 'production', '#b5542f', 3, 2, 4.5, 5, false],
    ['التسويق والمبيعات', 'marketing_sales', '#a3417a', -8, 9, 5, 4, false],
    ['خدمة العملاء', 'customer_service', '#1f7a7a', -1, 9, 5, 4, false],
    ['لوحة المهام', 'board', '#4b5563', 5, 9, 5, 4, true],
  ];
  const deptIds = {};
  for (let i = 0; i < depts.length; i++) {
    const [name, kind, color, x, z, w, d, isRoom] = depts[i];
    const r = await q(
      `INSERT INTO departments (name, kind, color, x, z, w, d, is_room, is_demo, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) RETURNING id`,
      [name, kind, color, x, z, w, d, isRoom, i]
    );
    deptIds[kind] = r.rows[0].id;
  }

  const people = [
    ['سارة عبد الرحمن', 'مديرة المكتب', 'management', 'متابعة أهداف المقر وتوزيع الأولويات الأسبوعية، اعتماد القرارات', 'الإدارة العليا', 'available', '#2f6f4f', -8.6, 1.2],
    ['خالد منصور', 'مسؤول التشغيل', 'operations', 'جدولة التسليمات، متابعة الموردين، تقرير الأداء الأسبوعي', 'الإدارة', 'busy', '#3b6ea5', -3.1, 1.4],
    ['مريم فؤاد', 'مسؤولة الإنتاج والتنفيذ', 'production', 'تنفيذ الطلبيات، الجودة، محاضر التسليم', 'التشغيل', 'available', '#b5542f', 2.4, 1.2],
    ['عمر الشريف', 'مسؤول المبيعات', 'marketing_sales', 'عروض الأسعار، متابعة العملاء المحتملين، خطة المحتوى', 'الإدارة', 'away', '#a3417a', -8.5, 8.2],
    ['هدى سالم', 'مسؤولة خدمة العملاء', 'customer_service', 'الرد على العملاء، دليل الخدمة، متابعة الشكاوى', 'التشغيل', 'available', '#1f7a7a', -1.5, 8.2],
  ];
  const personIds = {};
  for (const p of people) {
    const r = await q(
      `INSERT INTO people (name, title, dept_id, responsibilities, delivers_to, availability, kind, color, x, z, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,'demo',$7,$8,$9,true) RETURNING id`,
      [p[0], p[1], deptIds[p[2]], p[3], p[4], p[5], p[6], p[7], p[8]]
    );
    personIds[p[0]] = r.rows[0].id;
    await q('INSERT INTO person_roles (person_id, dept_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
      r.rows[0].id,
      deptIds[p[2]],
    ]);
  }

  const c1 = (await q(`INSERT INTO clients (name, contact, is_demo) VALUES ($1,$2,true) RETURNING id`, [
    'شركة النخبة',
    'م. فهد العتيبي',
  ])).rows[0].id;
  const c2 = (await q(`INSERT INTO clients (name, contact, is_demo) VALUES ($1,$2,true) RETURNING id`, [
    'مؤسسة الأفق',
    'أ. لمياء حسن',
  ])).rows[0].id;

  const p1 = (await q(`INSERT INTO projects (name, client_id, is_demo) VALUES ($1,$2,true) RETURNING id`, [
    'حملة إطلاق المنتج',
    c1,
  ])).rows[0].id;
  const p2 = (await q(`INSERT INTO projects (name, client_id, is_demo) VALUES ($1,$2,true) RETURNING id`, [
    'تجهيز طلبية الرياض',
    c2,
  ])).rows[0].id;

  const tasks = [
    ['تجهيز عرض سعر لعميل النخبة', p1, 'marketing_sales', 'عمر الشريف', 0, 'in_progress', 'ملف عرض السعر PDF', true, 'بانتظار قرار الخصم (١٠٪) قبل الإرسال'],
    ['تسليم أول دفعة من طلبية الرياض', p2, 'production', 'مريم فؤاد', -3, 'in_progress', 'محضر تسليم موقّع', false, ''],
    ['مراجعة عقد الصيانة السنوي', p2, 'management', 'سارة عبد الرحمن', 0, 'review', 'نسخة موقعة من العقد', false, ''],
    ['خطة محتوى ديسمبر', p1, 'marketing_sales', 'عمر الشريف', 5, 'new', 'تقويم محتوى معتمد', false, ''],
    ['تحديث دليل خدمة العملاء', null, 'customer_service', 'هدى سالم', 2, 'new', 'دليل محدّث', false, ''],
    ['تقرير أداء التشغيل الأسبوعي', null, 'operations', 'خالد منصور', -1, 'in_progress', 'تقرير PDF', false, ''],
    ['تسوية فاتورة المورد', null, 'operations', 'خالد منصور', -6, 'done', 'إشعار تسوية', false, ''],
    ['تدريب الفريق على النظام الجديد', null, 'management', 'سارة عبد الرحمن', 9, 'new', 'مادة تدريبية وجلسة', false, ''],
  ];
  const taskIds = [];
  for (const t of tasks) {
    const r = await q(
      `INSERT INTO tasks (title, project_id, dept_id, owner_id, due_date, status, deliverable, needs_decision, decision_note, is_demo)
       VALUES ($1,$2,$3,$4, CURRENT_DATE + ($5::int), $6, $7, $8, $9, true) RETURNING id`,
      [t[0], t[1], deptIds[t[2]], personIds[t[3]], t[4], t[5], t[6], t[7], t[8]]
    );
    taskIds.push(r.rows[0].id);
    await q(`INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,'created',$2,$3)`, [
      r.rows[0].id,
      'بيانات تجريبية',
      'مهمة تجريبية أُنشئت مع المقر',
    ]);
  }

  await q(
    `INSERT INTO handoffs (task_id, from_dept_id, to_dept_id, by_person_id, delivered, next_owner_id, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      taskIds[1],
      deptIds.operations,
      deptIds.production,
      personIds['خالد منصور'],
      'أمر تشغيل بالكميات وتاريخ التسليم',
      personIds['مريم فؤاد'],
      'التنفيذ عند الإنتاج، والمتابعة مع العميل عند التشغيل',
    ]
  );
  await q(`INSERT INTO task_log (task_id, kind, actor, detail) VALUES ($1,'handoff',$2,$3)`, [
    taskIds[1],
    'خالد منصور',
    'سلّم المهمة إلى الإنتاج والتنفيذ: أمر تشغيل بالكميات وتاريخ التسليم',
  ]);

  const leads = [
    ['شركة النخبة', 'شركة النخبة', 'proposal', -2, 'متابعة العرض المرسل', 1],
    ['مؤسسة الأفق', 'مؤسسة الأفق', 'negotiation', -1, 'إرسال العقد للمراجعة', 0],
    ['مصنع الرياض', 'مصنع الرياض', 'new', -5, 'مكالمة تعريفية', 3],
    ['شركة البناء الحديث', 'شركة البناء الحديث', 'qualified', -7, 'تحديد موعد اجتماع', 4],
  ];
  for (const l of leads) {
    await q(
      `INSERT INTO leads (name, company, stage, last_contact, next_action, next_action_at, owner_id, is_demo)
       VALUES ($1,$2,$3, CURRENT_DATE + ($4::int), $5, CURRENT_DATE + ($6::int), $7, true)`,
      [l[0], l[1], l[2], l[3], l[4], l[5], personIds['عمر الشريف']]
    );
  }

  // اربط حسابات الدخول التجريبية بالأشخاص والعملاء
  await q(`UPDATE users SET person_id = $1 WHERE email = 'member@office.local'`, [personIds['خالد منصور']]);
  await q(`UPDATE users SET client_id = $1 WHERE email = 'client@office.local'`, [c1]);
}

async function resetDemo() {
  await q('DELETE FROM tasks WHERE is_demo = true');
  await q('DELETE FROM leads WHERE is_demo = true');
  await q('DELETE FROM people WHERE is_demo = true');
  await q('DELETE FROM projects WHERE is_demo = true');
  await q('DELETE FROM clients WHERE is_demo = true');
  await q('DELETE FROM departments WHERE is_demo = true');
  await seedDemoData();
}

async function initDb() {
  await q(SCHEMA);
  await ensureBase();
  const d = await q('SELECT count(*)::int AS n FROM departments');
  let seeded = false;
  if (d.rows[0].n === 0) {
    await seedDemoData();
    seeded = true;
  }
  return { seeded };
}

module.exports = { pool, q, initDb, hashPassword, verifyPassword, resetDemo, seedDemoData };
