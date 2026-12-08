import crypto from 'node:crypto';

const newId = () => `toolu_mock_${crypto.randomBytes(6).toString('hex')}`;
const use = (name, input) => ({ type: 'tool_use', id: newId(), name, input });
const text = (t) => ({ type: 'text', text: t });
const reply = (content, stop_reason = 'tool_use') => ({ stop_reason, content });
const done = (t) => reply([text(t)], 'end_turn');

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const CUSTOMER_WORDS = /customer|client|profile|عميل|زبون|ملف/i;
const STATUS_WORDS = /\b(?:pay|pays|paid|paying)\b|payment|unpaid|owe|problem|issue|trouble|remind|status|دفع|يدفع|مدفوع|مشكلة|مشاكل|ذكر|تذكير|حالة/i;
const REMIND_WORDS = /remind|send|email|mail|ذكر|تذكير|ارسل|أرسل|بريد|ايميل/i;
const STRONG_WORKFLOW = /delay|late|overdue|apolog|متأخر|اعتذار/i;
const GENERIC_WORKFLOW = /discount|email|payment|paid|order|خصم|طلب|دفع|بريد|ايميل/i;
// "Who hasn't paid?", "List all unpaid orders", "Which VIP customers owe us money?"
const OVERVIEW_WORDS =
  /\b(?:who|which|list|all|every|everyone)\b[^?]*\b(?:unpaid|not paid|hasn'?t paid|haven'?t paid|didn'?t pay|did not pay|owe|owes|outstanding)\b|\bunpaid (?:orders|customers|invoices)\b|(?:من|مين|أي|جميع|كل|قائمة)[^؟]*(?:لم يدفع|ما دفع|غير المدفوع|لم يدفعوا|متأخرات)/i;
const MAX_REMINDER_BATCH = 5;
const REMINDABLE = new Set(['pending', 'failed', 'none']);

const STOP_WORDS = new Set([
  // English
  'show', 'me', 'find', 'get', 'look', 'lookup', 'up', 'search', 'for', 'about', 'the', 'a', 'an',
  'of', 'customer', 'customers', 'client', 'profile', 'info', 'information', 'details', 'please',
  'who', 'is', 'was', 'are', 'tell', 'give', 'vip', 'what', 'whats', 's', 'did', 'does', 'do', 'didn',
  'doesn', 'hasn', 'isn', 't', 'pay', 'pays', 'paid', 'paying', 'payment', 'payments', 'unpaid', 'not',
  'yet', 'have', 'has', 'had', 'any', 'problem', 'problems', 'issue', 'issues', 'trouble', 'he', 'she',
  'they', 'his', 'her', 'their', 'send', 'email', 'mail', 'reminder', 'remind', 'to', 'and', 'if',
  'order', 'orders', 'status', 'check', 'can', 'you', 'with', 'on', 'in',
  // Arabic
  'عن', 'لي', 'ابحث', 'أظهر', 'اعرض', 'اعطني', 'أعطني', 'معلومات', 'ملف', 'العميل', 'عميل', 'الزبون',
  'زبون', 'من', 'هو', 'هي', 'بيانات', 'تفاصيل', 'هل', 'دفع', 'يدفع', 'دفعت', 'مدفوع', 'مشكلة', 'مشاكل',
  'عنده', 'عندو', 'لديه', 'أي', 'اي', 'ايميل', 'بريد', 'ارسل', 'أرسل', 'تذكير', 'حالة', 'طلبات', 'طلب',
  'ما', 'لم', 'لا', 'بعد', 'الى', 'إلى', 'الدفع',
  // Words of the "who hasn't paid?" style questions
  'which', 'list', 'all', 'every', 'everyone', 'owe', 'owes', 'haven', 'outstanding', 'invoices', 'customers',
  'them', 'reminders', 'غير', 'المدفوعة', 'المدفوع', 'المدفوعين', 'جميع', 'كل', 'قائمة', 'مين', 'العملاء',
  'عملاء', 'الطلبات', 'الطلب', 'المدفوعات', 'لهم', 'تذكيرات', 'يدفعوا', 'يدفعون',
]);

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}

// Pairs every tool_use in the conversation with its tool_result (if any).
function collectCalls(messages) {
  const calls = [];
  const byId = new Map();
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_use') {
        const call = { id: b.id, name: b.name, input: b.input, result: null, isError: false };
        calls.push(call);
        byId.set(b.id, call);
      } else if (b.type === 'tool_result') {
        const call = byId.get(b.tool_use_id);
        if (call) {
          call.result = parseJson(b.content);
          call.isError = Boolean(b.is_error);
        }
      }
    }
  }
  return calls;
}

function extractSearchTerm(prompt) {
  const email = prompt.match(EMAIL_RE);
  if (email) return email[0];
  return prompt
    .split(/[\s,.;:!?؟،"'()]+/)
    .filter((w) => w && !STOP_WORDS.has(w.toLowerCase()))
    .join(' ')
    .trim();
}

// Questions about company rules (knowledge base) and about earlier runs (memory).
const KNOWLEDGE_WORDS = /\b(?:polic(?:y|ies)|handbook|guidelines?|procedures?|knowledge base|playbook)\b|سياسة|سياسات|دليل|إجراءات/i;
const MEMORY_WORDS = /\b(?:last time|previously|earlier runs?|past runs?|what did we do|remember|recall)\b|تذكر|سابقا|سابقاً|المرة الماضية/i;

// Stock questions and report/export requests.
const INVENTORY_WORDS = /\b(?:stock|inventory|low stock|out of stock|reorder)\b|مخزون|المخزون/i;
const REPORT_WORDS = /\b(?:report|export|csv|excel|spreadsheet)\b|تقرير|تصدير/i;
const REPORT_KINDS = [['unpaid', /unpaid|not paid|غير مدفوع/i], ['inventory', /stock|inventory|مخزون/i], ['customers', /customers?|عملاء/i], ['tickets', /tickets?|تذاكر/i], ['tasks', /tasks?|مهام/i], ['orders', /orders?|طلبات/i]];

// "Send the event order.escalated to the system crm-demo" (optional: "about order <id>", "for customer Karim")
const SEND_EVENT = /\bsend\b[^]*?\bevent\s+([a-z][a-z0-9_.]{2,59})\b[^]*?\b(?:to|into)\s+(?:the\s+)?(?:system\s+)?([a-z0-9][a-z0-9_-]{1,39})\s*[.!]?\s*$/i;

function detectIntent(prompt, hasHours) {
  const sendEvent = prompt.match(SEND_EVENT);
  if (sendEvent) return { type: 'send_system', event: sendEvent[1].toLowerCase(), system: sendEvent[2].toLowerCase(), orderId: prompt.match(UUID_RE)?.[0] ?? null };
  const strong = hasHours || STRONG_WORKFLOW.test(prompt);
  const uuid = prompt.match(UUID_RE)?.[0] ?? null;

  // A specific id was given
  if (uuid && !strong) {
    return CUSTOMER_WORDS.test(prompt) ? { type: 'profile', id: uuid } : { type: 'payment', id: uuid };
  }
  // Delayed orders: apologies for paid orders, payment reminders for unpaid ones
  if (strong) return { type: 'workflow' };
  if (KNOWLEDGE_WORDS.test(prompt)) return { type: 'knowledge' };
  if (MEMORY_WORDS.test(prompt)) return { type: 'memory' };
  if (REPORT_WORDS.test(prompt)) return { type: 'report', report: (REPORT_KINDS.find(([, re]) => re.test(prompt)) ?? ['orders'])[0] };
  if (INVENTORY_WORDS.test(prompt)) return { type: 'inventory' };

  const term = extractSearchTerm(prompt);
  const hasTerm = term.length >= 2;

  // A question about unpaid orders of everybody (no customer name in it)
  if (!hasTerm && OVERVIEW_WORDS.test(prompt)) {
    return { type: 'unpaid_overview', vip: /\bvip\b|مميز/i.test(prompt), remind: REMIND_WORDS.test(prompt) };
  }

  // "Did Karim pay?", "Does Karim have any problem?", "Send a payment reminder to Karim"
  if (hasTerm && STATUS_WORDS.test(prompt)) {
    return { type: 'customer_status', term, remind: REMIND_WORDS.test(prompt) };
  }
  // "Show customer Karim"
  if (CUSTOMER_WORDS.test(prompt)) return { type: 'customer', term };

  if (GENERIC_WORKFLOW.test(prompt)) return { type: 'workflow' };
  return { type: 'unknown' };
}

// Describes a profile using whatever simple fields the tool returned.
function describeProfile(p) {
  return Object.entries(p ?? {})
    .filter(([k, v]) => k !== 'id' && ['string', 'number', 'boolean'].includes(typeof v))
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
}


// ---- Planner and Analysis agents (multi-agent runs) -----------------------------------------
const PLAN_TEXT = {
  research_workflow: ['Find orders delayed more than {h} hours and check whether each one is paid', 'ابحث عن الطلبات المتأخرة أكثر من {h} ساعة وتحقق من دفع كل طلب'],
  research_unpaid: ['List the unpaid orders{vip}', 'اعرض الطلبات غير المدفوعة{vip}'],
  research_customer: ['Find the customer "{term}" and load their orders and payments', 'ابحث عن العميل "{term}" وحمّل طلباته ومدفوعاته'],
  research_profile: ['Load the customer profile', 'حمّل ملف العميل'],
  research_payment: ['Check the payment status of the order', 'تحقق من حالة دفع الطلب'],
  research_unknown: ['Understand the request', 'افهم الطلب'],
  research_knowledge: ['Search the knowledge base for the answer', 'ابحث في قاعدة المعرفة عن الإجابة'],
  research_memory: ['Look in long-term memory for earlier runs and notes', 'ابحث في الذاكرة طويلة المدى عن تشغيلات وملاحظات سابقة'],
  research_inventory: ['Check which products are low or out of stock', 'تحقق من المنتجات المنخفضة أو النافدة من المخزون'],
  research_report: ['Build the requested report and prepare the download', 'أنشئ التقرير المطلوب وجهّز رابط التنزيل'],
  analysis_workflow: ['Split paid orders (apology) from unpaid orders (payment reminder)', 'افصل الطلبات المدفوعة (اعتذار) عن غير المدفوعة (تذكير بالدفع)'],
  analysis_unpaid: ['Pick the oldest unpaid orders to remind', 'اختر أقدم الطلبات غير المدفوعة للتذكير'],
  analysis_customer: ['Find which orders are not paid', 'حدد الطلبات غير المدفوعة'],
  exec_workflow: ['Draft apology emails{disc} and payment reminders, then request approval to send', 'جهّز رسائل الاعتذار{disc} وتذكيرات الدفع، ثم اطلب الموافقة على الإرسال'],
  exec_remind: ['Draft payment reminders and request approval to send them', 'جهّز تذكيرات الدفع واطلب الموافقة على إرسالها'],
  review: ['Check the result against what was really done', 'تحقق من النتيجة مقارنة بما تم فعلًا'],
};

function planFor(prompt) {
  const isArabic = /[؀-ۿ]/.test(prompt);
  const hoursMatch = prompt.match(/(\d+)\s*(?:hours?|hrs?|ساعة|ساعات)/i);
  const hours = hoursMatch ? Number(hoursMatch[1]) : 48;
  const intent = detectIntent(prompt, Boolean(hoursMatch));
  const T = (key, vars = {}) => {
    let t = PLAN_TEXT[key][isArabic ? 1 : 0];
    for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{${k}}`, v);
    return t;
  };
  const steps = [];
  let requiresExecution = false;
  if (intent.type === 'workflow') {
    const disc = /discount|خصم|%/i.test(prompt) ? (isArabic ? ' مع خصم لعملاء VIP' : ' with a VIP discount') : '';
    steps.push({ agent: 'research', task: T('research_workflow', { h: hours }) });
    steps.push({ agent: 'analysis', task: T('analysis_workflow') });
    steps.push({ agent: 'execution', task: T('exec_workflow', { disc }) });
    requiresExecution = true;
  } else if (intent.type === 'unpaid_overview') {
    steps.push({ agent: 'research', task: T('research_unpaid', { vip: intent.vip ? ' (VIP)' : '' }) });
    if (intent.remind) {
      steps.push({ agent: 'analysis', task: T('analysis_unpaid') });
      steps.push({ agent: 'execution', task: T('exec_remind') });
      requiresExecution = true;
    }
  } else if (intent.type === 'customer_status' || intent.type === 'customer') {
    steps.push({ agent: 'research', task: T('research_customer', { term: intent.term ?? '' }) });
    if (intent.type === 'customer_status' && intent.remind) {
      steps.push({ agent: 'analysis', task: T('analysis_customer') });
      steps.push({ agent: 'execution', task: T('exec_remind') });
      requiresExecution = true;
    }
  } else if (intent.type === 'knowledge') {
    steps.push({ agent: 'research', task: T('research_knowledge') });
  } else if (intent.type === 'memory') {
    steps.push({ agent: 'research', task: T('research_memory') });
  } else if (intent.type === 'send_system') {
    steps.push({ agent: 'execution', task: `Send the event ${intent.event} to ${intent.system}` });
    requiresExecution = true;
  } else if (intent.type === 'inventory') {
    steps.push({ agent: 'research', task: T('research_inventory') });
  } else if (intent.type === 'report') {
    steps.push({ agent: 'research', task: T('research_report') });
  } else if (intent.type === 'profile') {
    steps.push({ agent: 'research', task: T('research_profile') });
  } else if (intent.type === 'payment') {
    steps.push({ agent: 'research', task: T('research_payment') });
  } else {
    steps.push({ agent: 'research', task: T('research_unknown') });
  }
  steps.push({ agent: 'reviewer', task: T('review') });
  const goal = prompt.length > 160 ? `${prompt.slice(0, 157)}...` : prompt;
  return { goal, requiresExecution, steps };
}

function analysisFor(content) {
  const request = content.match(/Operator request:\n([\s\S]*?)\n\nPlan goal:/)?.[1] ?? '';
  const isArabic = /[؀-ۿ]/.test(request);
  const L = (en, ar) => (isArabic ? ar : en);
  let calls = [];
  try {
    calls = JSON.parse(content.split('Research data (JSON):\n')[1] ?? '[]');
  } catch {
    calls = [];
  }
  const res = (c) => (typeof c.result === 'string' ? parseJson(c.result) : (c.result ?? {}));
  const of = (name) => calls.filter((c) => c.tool === name);
  const lines = [];

  const delayed = of('get_delayed_orders')[0];
  if (delayed) lines.push(L(`${res(delayed).total ?? 0} delayed orders were found.`, `وُجد ${res(delayed).total ?? 0} طلبًا متأخرًا.`));

  const checks = of('check_payment_status').map(res).filter((r) => r.paymentStatus);
  if (checks.length) {
    const paid = checks.filter((r) => r.paymentStatus === 'paid').length;
    const unpaid = checks.filter((r) => REMINDABLE.has(r.paymentStatus)).length;
    const other = checks.length - paid - unpaid;
    lines.push(L(`${checks.length} payments checked: ${paid} paid, ${unpaid} not paid${other ? `, ${other} refunded or cancelled` : ''}.`,
      `فُحصت ${checks.length} دفعات: ${paid} مدفوعة، ${unpaid} غير مدفوعة${other ? `، ${other} مستردة أو ملغاة` : ''}.`));
    if (paid) lines.push(L('Paid delayed orders should get an apology email.', 'الطلبات المدفوعة المتأخرة تستحق رسالة اعتذار.'));
    if (unpaid) lines.push(L('Unpaid orders should get a payment reminder, not an apology.', 'الطلبات غير المدفوعة تحتاج تذكيرًا بالدفع، لا اعتذارًا.'));
    if (other) lines.push(L('Refunded or cancelled orders need no email.', 'الطلبات المستردة أو الملغاة لا تحتاج أي رسالة.'));
  }

  const unpaidList = of('get_unpaid_orders')[0];
  if (unpaidList) {
    const r = res(unpaidList);
    lines.push(L(`${r.total ?? 0} unpaid orders from ${r.customerCount ?? 0} customers, ${Number(r.totalAmount ?? 0).toFixed(2)} in total.`,
      `${r.total ?? 0} طلبًا غير مدفوع من ${r.customerCount ?? 0} عميلًا، بإجمالي ${Number(r.totalAmount ?? 0).toFixed(2)}.`));
    if ((r.total ?? 0) > MAX_REMINDER_BATCH) lines.push(L(`Only the ${MAX_REMINDER_BATCH} oldest will be reminded in this run.`, `سيتم تذكير أقدم ${MAX_REMINDER_BATCH} فقط في هذه التشغيلة.`));
  }

  const found = of('find_customers')[0];
  if (found) {
    const n = res(found).customers?.length ?? 0;
    lines.push(L(`${n} matching customer(s) found.`, `وُجد ${n} عميل مطابق.`));
    if (n > 1) lines.push(L('More than one match: the exact name or email decides who is contacted.', 'أكثر من نتيجة: الاسم أو البريد المطابق تمامًا هو الذي يحدد من يتم التواصل معه.'));
  }
  const orders = of('get_customer_orders')[0];
  if (orders) {
    const sum = res(orders).summary ?? {};
    lines.push(L(`The customer has ${sum.total ?? 0} orders: ${sum.paid ?? 0} paid, ${sum.unpaid ?? 0} not paid.`,
      `لدى العميل ${sum.total ?? 0} طلبات: ${sum.paid ?? 0} مدفوعة، ${sum.unpaid ?? 0} غير مدفوعة.`));
  }

  const failed = calls.filter((c) => typeof c.result === 'string' && c.result.includes('"error"')).length;
  if (failed) lines.push(L(`${failed} lookup(s) failed and were left out.`, `فشل ${failed} استعلام وتم استبعاده.`));
  if (lines.length === 0) lines.push(L('No data needs action.', 'لا توجد بيانات تحتاج إلى إجراء.'));
  return lines.map((l) => `- ${l}`).join('\n');
}


// Answers a reviewer's question about one pending action, from the context the server sends.
function followupFor(content) {
  const q = (content.match(/QUESTION:\s*([\s\S]*?)\n\nCONTEXT/) ?? [])[1] ?? '';
  let ctx = {};
  try {
    ctx = JSON.parse(content.slice(content.indexOf('{', content.indexOf('CONTEXT'))));
  } catch {
    /* no context */
  }
  const ar = /[؀-ۿ]/.test(q);
  const L = (en, a) => (ar ? a : en);
  const f = ctx.facts ?? {};
  const conf = ctx.confidence ?? {};
  const out = [];
  const o = f.order;
  if (/pa(id|y)|payment|money|owe|دفع|مدفوع|مال/i.test(q) && o) {
    out.push(L(`The payment record for order ${String(o.id).slice(0, 8)} says "${o.payment ?? 'none'}" (order total ${o.total}).`,
      `سجل الدفع للطلب ${String(o.id).slice(0, 8)} يقول "${o.payment ?? 'none'}" (قيمة الطلب ${o.total}).`));
  }
  if (/late|delay|when|how long|old|متأخر|تأخير|متى|كم/i.test(q) && o) {
    out.push(L(`The order was placed ${Math.floor((f.hours ?? 0) / 24)} days ago and its status is "${o.status}".`,
      `تم الطلب منذ ${Math.floor((f.hours ?? 0) / 24)} يوم وحالته "${o.status}".`));
  }
  if (/before|again|history|already|previous|سابق|قبل|مرة/i.test(q)) {
    if (f.sentBefore !== undefined) out.push(L(`Emails of this kind sent to this customer before: ${f.sentBefore}.`, `رسائل من هذا النوع أُرسلت لهذا العميل سابقًا: ${f.sentBefore}.`));
    if (f.before !== undefined) out.push(L(`Discounts this customer already received: ${f.before}.`, `خصومات حصل عليها هذا العميل سابقًا: ${f.before}.`));
  }
  if (/discount|percent|%|خصم/i.test(q) && f.percent !== undefined) {
    out.push(L(`The request is ${f.percent}% for ${f.name} (${f.tier}); they have ${f.late} delayed order(s).`,
      `الطلب خصم ${f.percent}% للعميل ${f.name} (${f.tier})، ولديه ${f.late} طلب متأخر.`));
  }
  if (/vip|tier|مميز/i.test(q) && f.tier) out.push(L(`Customer tier: ${f.tier}.`, `فئة العميل: ${f.tier}.`));
  if (/sure|confiden|why|reason|risk|متأكد|ثقة|لماذا|سبب|خطر/i.test(q) || out.length === 0) {
    const top = (conf.factors ?? []).filter((x) => x.key !== 'base').map((x) => `${x.key} (${x.delta > 0 ? '+' : ''}${x.delta})`).join(', ');
    out.push(L(`Confidence is ${conf.score}/100, from these checks: ${top}.`, `الثقة ${conf.score}/100، بناءً على هذه الفحوص: ${top}.`));
  }
  if (out.length === 1 && !/sure|confiden|why|reason|risk|متأكد|ثقة|لماذا|سبب|خطر/i.test(q) && /Confidence|الثقة/.test(out[0])) {
    out.unshift(L('The records I have do not answer that directly.', 'السجلات المتوفرة لا تجيب عن هذا مباشرة.'));
  }
  out.push(L('The decision is yours.', 'القرار لك.'));
  return out.join(' ');
}

export const mockProvider = {
  name: 'mock',

  async createMessage({ system, messages }) {
    const prompt = typeof messages[0]?.content === 'string' ? messages[0].content : '';
    if (system?.startsWith('ROLE: Planner Agent')) return done(JSON.stringify(planFor(prompt)));
    if (system?.startsWith('ROLE: Analysis Agent')) return done(analysisFor(prompt));
    if (system?.startsWith('ROLE: Analysis Follow-up')) return done(followupFor(prompt));
    const isArabic = /[؀-ۿ]/.test(prompt);
    const L = (en, ar) => (isArabic ? ar : en);

    const hoursMatch = prompt.match(/(\d+)\s*(?:hours?|hrs?|ساعة|ساعات)/i);
    const hours = hoursMatch ? Math.min(Math.max(Number(hoursMatch[1]), 1), 8760) : 48;
    const wantsDiscount = /discount|خصم|%/i.test(prompt);

    const calls = collectCalls(messages);
    const named = (name) => calls.filter((c) => c.name === name);
    const intent = detectIntent(prompt, Boolean(hoursMatch));

    // ---- Not something this demo agent can do ----
    if (intent.type === 'unknown') {
      return done(
        L(
          "I didn't understand that request. In demo mode I can: look up a customer (\"Show customer Karim\"), " +
            'answer payment questions ("Did Karim pay?"), send a payment reminder ("Send a payment reminder to Karim"), ' +
            'or check delayed orders, verify payments and draft apology and reminder emails.',
          'لم أفهم هذا الطلب. في الوضع التجريبي أستطيع: البحث عن عميل ("اعرض العميل Karim")، ' +
            'والإجابة عن أسئلة الدفع ("هل دفع Karim؟")، وإرسال تذكير بالدفع، ' +
            'أو فحص الطلبات المتأخرة والتحقق من الدفع وتجهيز رسائل الاعتذار والتذكير.',
        ),
      );
    }

    // ---- Send one event to an outside system: ask for it, then wait for a person ----
    if (intent.type === 'send_system') {
      // Nothing to look up: the research agent hands over to the execution agent straight away.
      if (system?.startsWith('ROLE: Research Agent')) return done(L('Nothing to look up. Handing over to the execution agent.', 'لا شيء للبحث عنه. أسلّم المهمة لوكيل التنفيذ.'));
      const sent = named('send_to_system');
      if (sent.length === 0) {
        return reply([
          text(L(`Preparing the event "${intent.event}" for ${intent.system}. Sending needs human approval.`, `أجهّز الحدث "${intent.event}" للنظام ${intent.system}. الإرسال يحتاج موافقة بشرية.`)),
          use('send_to_system', {
            system: intent.system,
            event: intent.event,
            data: { ...(intent.orderId ? { orderId: intent.orderId } : {}), source: 'workflow-agent' },
            reason: 'Requested by the user',
          }),
        ]);
      }
      const r = sent[0];
      if (r.isError) return done(L(`I could not send the event: ${r.error ?? 'the request was refused'}.`, `تعذّر إرسال الحدث: ${r.error ?? 'تم رفض الطلب'}.`));
      if (r.result?.status === 'pending_approval') return done(L('The request is waiting for a person to approve it.', 'الطلب بانتظار موافقة شخص.'));
      return done(L(`Sent "${intent.event}" to ${intent.system}.`, `تم إرسال "${intent.event}" إلى ${intent.system}.`));
    }

    // ---- Company rules: search the knowledge base and answer only from what is found ----
    if (intent.type === 'knowledge') {
      const s = named('search_knowledge')[0];
      if (!s) {
        return reply([
          text(L('Searching the knowledge base.', 'أبحث في قاعدة المعرفة.')),
          use('search_knowledge', { query: prompt.slice(0, 300), limit: 4 }),
        ]);
      }
      const found = s.result?.results ?? [];
      if (s.isError) return done(L('I could not search the knowledge base.', 'تعذر البحث في قاعدة المعرفة.'));
      if (found.length === 0) {
        return done(L('I found nothing in the knowledge base about that, so I will not guess.', 'لم أجد شيئًا عن هذا في قاعدة المعرفة، لذلك لن أخمّن.'));
      }
      const top = found.slice(0, 2);
      const quote = (r) => `"${String(r.text).replace(/\s+/g, ' ').slice(0, 260)}"`;
      const titles = [...new Set(top.map((r) => r.document))].join('؛ ');
      return done(
        L(`From the knowledge base:\n${top.map((r) => `- ${r.document}: ${quote(r)}`).join('\n')}\nSources: ${titles.replaceAll('؛', ';')}.`,
          `من قاعدة المعرفة:\n${top.map((r) => `- ${r.document}: ${quote(r)}`).join('\n')}\nالمصادر: ${titles}.`),
      );
    }

    // ---- Earlier runs and notes: long-term memory ----
    if (intent.type === 'memory') {
      const s = named('recall_memory')[0];
      if (!s) {
        return reply([
          text(L('Checking long-term memory.', 'أتحقق من الذاكرة طويلة المدى.')),
          use('recall_memory', { query: prompt.slice(0, 300), limit: 4 }),
        ]);
      }
      const found = s.result?.memories ?? [];
      if (s.isError) return done(L('I could not read the memory.', 'تعذرت قراءة الذاكرة.'));
      if (found.length === 0) return done(L('I have no memory of anything like that.', 'لا أتذكر شيئًا مثل هذا.'));
      const lines = found.slice(0, 3).map((m) => `- (${m.kind === 'note' ? L('note', 'ملاحظة') : L('earlier run', 'تشغيل سابق')}) ${String(m.text).replace(/\s+/g, ' ').slice(0, 240)}`);
      return done(`${L('From memory:', 'من الذاكرة:')}\n${lines.join('\n')}`);
    }

    // ---- Stock levels ----
    if (intent.type === 'inventory') {
      const s = named('check_inventory')[0];
      if (!s) {
        return reply([
          text(L('Checking the stock levels.', 'أتحقق من مستويات المخزون.')),
          use('check_inventory', { search: '', lowOnly: true }),
        ]);
      }
      if (s.isError) return done(L('I could not read the inventory.', 'تعذرت قراءة المخزون.'));
      const list = s.result?.products ?? [];
      if (list.length === 0) return done(L('All products are above their reorder level.', 'كل المنتجات فوق حد إعادة الطلب.'));
      return done(`${L(`${list.length} product(s) need attention:`, `${list.length} منتج يحتاج إلى انتباه:`)}\n${list.map((p) => `- ${p.name} (${p.sku}): ${p.stock} ${L('in stock, reorder at', 'في المخزون، حد إعادة الطلب')} ${p.reorderAt}${p.state === 'out' ? L(' - OUT OF STOCK', ' - نفد من المخزون') : ''}`).join('\n')}`);
    }

    // ---- Reports and exports ----
    if (intent.type === 'report') {
      const s = named('generate_report')[0];
      if (!s) {
        return reply([
          text(L('Building the report.', 'أنشئ التقرير.')),
          use('generate_report', { report: intent.report }),
        ]);
      }
      if (s.isError) return done(L('I could not build that report.', 'تعذر إنشاء هذا التقرير.'));
      const r = s.result ?? {};
      return done(L(`The "${r.title}" report has ${r.rows} row(s). Download: CSV ${r.downloads?.csv} or Excel ${r.downloads?.excel}.`,
        `يحتوي تقرير "${r.title}" على ${r.rows} صف. التنزيل: CSV ${r.downloads?.csv} أو Excel ${r.downloads?.excel}.`));
    }

    // ---- Single order payment check ----
    if (intent.type === 'payment') {
      const c = named('check_payment_status')[0];
      if (!c) {
        return reply([
          text(L('Checking the payment status of that order.', 'أتحقق من حالة دفع هذا الطلب.')),
          use('check_payment_status', { orderId: intent.id }),
        ]);
      }
      if (c.isError) return done(L('I could not find that order.', 'لم أجد هذا الطلب.'));
      const r = c.result ?? {};
      return done(
        L(
          `Order ${intent.id.slice(0, 8)}: payment status "${r.paymentStatus}", order status "${r.orderStatus}", total ${r.orderTotal}.`,
          `الطلب ${intent.id.slice(0, 8)}: حالة الدفع "${r.paymentStatus}"، حالة الطلب "${r.orderStatus}"، الإجمالي ${r.orderTotal}.`,
        ),
      );
    }

    // ---- Customer profile by id ----
    if (intent.type === 'profile') {
      const c = named('get_customer_profile')[0];
      if (!c) {
        return reply([
          text(L('Loading that customer profile.', 'أحمّل ملف هذا العميل.')),
          use('get_customer_profile', { customerId: intent.id }),
        ]);
      }
      if (c.isError) return done(L('I could not find that customer.', 'لم أجد هذا العميل.'));
      return done(L('Customer profile: ', 'ملف العميل: ') + describeProfile(c.result));
    }

    // ---- Customer profile by name or email ----
    if (intent.type === 'customer') {
      if (!intent.term || intent.term.length < 2) {
        return done(
          L('Which customer? For example: "Show customer Karim".', 'أي عميل تقصد؟ مثال: "اعرض العميل Karim".'),
        );
      }
      const search = named('find_customers')[0];
      if (!search) {
        return reply([
          text(L(`Searching customers for "${intent.term}".`, `أبحث عن العملاء بالاسم "${intent.term}".`)),
          use('find_customers', { search: intent.term, limit: 5 }),
        ]);
      }
      const found = search.result?.customers ?? [];
      if (search.isError || found.length === 0) {
        return done(L(`No customer found matching "${intent.term}".`, `لم أجد عميلًا يطابق "${intent.term}".`));
      }
      const profile = named('get_customer_profile')[0];
      if (!profile) {
        return reply([
          text(
            L(
              `Found ${found.length} match(es). Loading the profile of ${found[0].name}.`,
              `وجدت ${found.length} نتيجة. أحمّل ملف ${found[0].name}.`,
            ),
          ),
          use('get_customer_profile', { customerId: found[0].id }),
        ]);
      }
      const others = found.slice(1).map((c) => c.name);
      const extra = others.length
        ? L(` Other matches: ${others.join(', ')}.`, ` نتائج أخرى: ${others.join('، ')}.`)
        : '';
      if (profile.isError) return done(L('I could not load that profile.', 'تعذر تحميل الملف.'));
      return done(`${found[0].name} - ${describeProfile(profile.result)}.${extra}`);
    }

    // ---- "Who hasn't paid?" (all customers) ----
    if (intent.type === 'unpaid_overview') {
      const list = named('get_unpaid_orders')[0];
      if (!list) {
        return reply([
          text(
            L(
              intent.vip ? 'Looking for unpaid orders of VIP customers.' : 'Looking for unpaid orders of all customers.',
              intent.vip ? 'أبحث عن الطلبات غير المدفوعة للعملاء المميزين.' : 'أبحث عن الطلبات غير المدفوعة لكل العملاء.',
            ),
          ),
          use('get_unpaid_orders', { ...(intent.vip ? { tier: 'vip' } : {}), limit: 20 }),
        ]);
      }
      if (list.isError) return done(L('I could not load the unpaid orders.', 'تعذر تحميل الطلبات غير المدفوعة.'));

      const r = list.result ?? {};
      const unpaidOrders = r.orders ?? [];
      if (unpaidOrders.length === 0) {
        return done(L('Good news: there are no unpaid orders.', 'خبر جيد: لا توجد طلبات غير مدفوعة.'));
      }

      // Asked to send reminders: draft one per order (oldest first, capped), then wait for approval.
      if (intent.remind) {
        const batch = unpaidOrders.slice(0, MAX_REMINDER_BATCH);
        if (named('draft_payment_reminder').length === 0) {
          return reply([
            text(
              L(
                `Drafting payment reminders for the ${batch.length} oldest unpaid orders.`,
                `أجهّز تذكيرات الدفع لأقدم ${batch.length} طلبات غير مدفوعة.`,
              ),
            ),
            ...batch.map((o) => use('draft_payment_reminder', { orderId: o.orderId })),
          ]);
        }
        const ready = named('draft_payment_reminder').filter((c) => !c.isError && c.result?.emailId);
        if (named('send_email').length === 0 && ready.length > 0) {
          return reply([
            text(
              L(
                'Reminder drafts are ready. Sending emails requires human approval.',
                'مسودات التذكير جاهزة. إرسال البريد يحتاج إلى موافقة بشرية.',
              ),
            ),
            ...ready.map((d) => use('send_email', { emailId: d.result.emailId })),
          ]);
        }
        const sent = named('send_email').filter((c) => !c.isError).length;
        const refused = named('send_email').length - sent;
        const skipped = named('draft_payment_reminder').filter((c) => c.isError).length;
        return done(
          L(
            `${r.total} unpaid orders from ${r.customerCount} customers. Reminders sent: ${sent}, rejected or failed: ${refused}` +
              (skipped ? `, skipped (already reminded or waiting): ${skipped}` : '') +
              '.',
            `${r.total} طلبًا غير مدفوع من ${r.customerCount} عميلًا. التذكيرات المرسلة: ${sent}، المرفوضة أو الفاشلة: ${refused}` +
              (skipped ? `، المتجاوزة (تم تذكيرها أو بانتظار الموافقة): ${skipped}` : '') +
              '.',
          ),
        );
      }

      // Plain question: answer with the customers, grouped, biggest debt first.
      const byCustomer = new Map();
      for (const o of unpaidOrders) {
        const entry = byCustomer.get(o.customerId) ?? { name: o.customerName, tier: o.customerTier, n: 0, amount: 0 };
        entry.n += 1;
        entry.amount += o.totalAmount;
        byCustomer.set(o.customerId, entry);
      }
      const top = [...byCustomer.values()].sort((a, b) => b.amount - a.amount).slice(0, 8);
      const lines = top
        .map((c) => `${c.name}${c.tier === 'vip' ? ' (VIP)' : ''} - ${c.n} / ${c.amount.toFixed(2)}`)
        .join('; ');
      return done(
        L(
          `${r.total} unpaid orders from ${r.customerCount} customers${intent.vip ? ' (VIP only)' : ''}, ${Number(r.totalAmount).toFixed(2)} in total. ` +
            `Largest: ${lines}. To email them, say: "Send payment reminders to all unpaid customers".`,
          `${r.total} طلبًا غير مدفوع من ${r.customerCount} عميلًا${intent.vip ? ' (مميزون فقط)' : ''}، بإجمالي ${Number(r.totalAmount).toFixed(2)}. ` +
            `الأكبر: ${lines}. لإرسال تذكير لهم، اكتب: "أرسل تذكيرات الدفع لكل العملاء غير المدفوعين".`,
        ),
      );
    }

    // ---- "Did Karim pay?" / "Does Karim have a problem?" / "Remind Karim to pay" ----
    if (intent.type === 'customer_status') {
      const search = named('find_customers')[0];
      if (!search) {
        return reply([
          text(L(`Looking up "${intent.term}".`, `أبحث عن "${intent.term}".`)),
          use('find_customers', { search: intent.term, limit: 5 }),
        ]);
      }
      const found = search.result?.customers ?? [];
      if (search.isError || found.length === 0) {
        return done(L(`No customer found matching "${intent.term}".`, `لم أجد عميلًا يطابق "${intent.term}".`));
      }

      // Never guess who the employee means: actions here can email a real person.
      const wanted = intent.term.toLowerCase();
      const exact = found.filter((c) => c.name.toLowerCase() === wanted || c.email.toLowerCase() === wanted);
      const candidates = found.length === 1 ? found : exact;
      if (candidates.length !== 1) {
        const list = found.map((c) => `${c.name} <${c.email}>`).join('; ');
        const count = search.result?.total ?? found.length;
        return done(
          L(
            `I found ${count} customers matching "${intent.term}": ${list}. ` +
              "Please repeat your request with the customer's email address, so I act on the right person.",
            `وجدت ${count} عملاء يطابقون "${intent.term}": ${list}. ` +
              'يرجى إعادة الطلب مع البريد الإلكتروني للعميل، حتى أتعامل مع الشخص الصحيح.',
          ),
        );
      }
      const customer = candidates[0];

      const ordersCall = named('get_customer_orders')[0];
      if (!ordersCall) {
        return reply([
          text(
            L(
              `Found ${customer.name}. Checking their orders and payments.`,
              `وجدت ${customer.name}. أفحص طلباته ومدفوعاته.`,
            ),
          ),
          use('get_customer_orders', { customerId: customer.id }),
        ]);
      }
      if (ordersCall.isError) return done(L('I could not load the orders.', 'تعذر تحميل الطلبات.'));

      const { orders = [], summary = {} } = ordersCall.result ?? {};
      const unpaid = orders.filter((o) => o.unpaid);

      // The employee asked to send a reminder: draft it, then ask for human approval
      if (intent.remind && unpaid.length > 0) {
        const drafts = named('draft_payment_reminder');
        if (drafts.length === 0) {
          return reply([
            text(
              L(
                `${customer.name} has ${unpaid.length} unpaid order(s). Drafting a payment reminder for each.`,
                `لدى ${customer.name} ${unpaid.length} طلب غير مدفوع. أجهّز تذكيرًا بالدفع لكل طلب.`,
              ),
            ),
            ...unpaid.map((o) => use('draft_payment_reminder', { orderId: o.orderId })),
          ]);
        }
        const ready = drafts.filter((c) => !c.isError && c.result?.emailId);
        if (named('send_email').length === 0 && ready.length > 0) {
          return reply([
            text(
              L(
                'Reminder drafts are ready. Sending emails requires human approval.',
                'مسودات التذكير جاهزة. إرسال البريد يحتاج إلى موافقة بشرية.',
              ),
            ),
            ...ready.map((d) => use('send_email', { emailId: d.result.emailId })),
          ]);
        }
      }

      // Final answer: one clear sentence
      const base = L(
        `${customer.name} has ${summary.total ?? orders.length} order(s): ${summary.paid ?? 0} paid, ${summary.unpaid ?? unpaid.length} not paid` +
          (summary.delayed ? `, ${summary.delayed} delayed` : '') +
          '.',
        `لدى ${customer.name} ${summary.total ?? orders.length} طلب: ${summary.paid ?? 0} مدفوع، ${summary.unpaid ?? unpaid.length} غير مدفوع` +
          (summary.delayed ? `، ${summary.delayed} متأخر` : '') +
          '.',
      );

      if (intent.remind && unpaid.length > 0) {
        if (named('send_email').length === 0) {
          // Every draft was refused (for example a reminder is already waiting for approval).
          return done(
            `${base} ` +
              L(
                'No new reminder was created: one for this order is already waiting for approval, or was sent this week.',
                'لم يُنشأ تذكير جديد: يوجد تذكير لهذا الطلب بانتظار الموافقة أو أُرسل هذا الأسبوع.',
              ),
          );
        }
        const sent = named('send_email').filter((c) => !c.isError).length;
        const refused = named('send_email').length - sent;
        return done(
          `${base} ` +
            L(
              `Payment reminders sent: ${sent}, rejected or failed: ${refused}.`,
              `تذكيرات الدفع المرسلة: ${sent}، المرفوضة أو الفاشلة: ${refused}.`,
            ),
        );
      }
      if (unpaid.length > 0) {
        return done(
          `${base} ` +
            L(
              `To email them, say: "Send a payment reminder to ${customer.email}".`,
              `لإرسال تذكير، اكتب: "أرسل تذكير دفع إلى ${customer.email}".`,
            ),
        );
      }
      return done(`${base} ` + L('Nothing to follow up.', 'لا يوجد ما يلزم متابعته.'));
    }

    // ---- Delayed orders workflow (with human approval) ----

    // Turn 1: find delayed orders
    if (calls.length === 0) {
      return reply([
        text(
          L(
            `I will start by listing orders delayed more than ${hours} hours.`,
            `سأبدأ بعرض الطلبات المتأخرة أكثر من ${hours} ساعة.`,
          ),
        ),
        use('get_delayed_orders', { hours, limit: 20 }),
      ]);
    }

    const delayed = named('get_delayed_orders')[0];
    const orders = delayed?.result?.orders ?? [];
    const orderById = new Map(orders.map((o) => [o.orderId, o]));

    // Turn 2: verify payment for the oldest orders
    if (named('check_payment_status').length === 0 && orders.length > 0) {
      const batch = orders.slice(0, 5);
      return reply([
        text(
          L(
            `Found ${delayed.result.total} delayed orders. Verifying payment for the ${batch.length} oldest.`,
            `وجدت ${delayed.result.total} طلبًا متأخرًا. أتحقق من الدفع لأقدم ${batch.length}.`,
          ),
        ),
        ...batch.map((o) => use('check_payment_status', { orderId: o.orderId })),
      ]);
    }

    // Turn 3: apology for paid orders, payment reminder for unpaid ones
    if (named('draft_apology_email').length === 0 && named('draft_payment_reminder').length === 0) {
      const checkedOk = named('check_payment_status').filter((c) => !c.isError);
      const paid = checkedOk.filter((c) => c.result?.paymentStatus === 'paid');
      const unpaid = checkedOk.filter((c) => REMINDABLE.has(c.result?.paymentStatus));
      if (paid.length + unpaid.length > 0) {
        return reply([
          text(
            L(
              `${paid.length} paid order(s) get an apology, ${unpaid.length} unpaid order(s) get a payment reminder.`,
              `${paid.length} طلب مدفوع يحصل على اعتذار، و${unpaid.length} طلب غير مدفوع يحصل على تذكير بالدفع.`,
            ),
          ),
          ...paid.map((c) => {
            const order = orderById.get(c.input.orderId);
            const discountPercent = wantsDiscount && order?.customerTier === 'vip' ? 10 : 0;
            return use('draft_apology_email', { orderId: c.input.orderId, discountPercent });
          }),
          ...unpaid.map((c) => use('draft_payment_reminder', { orderId: c.input.orderId })),
        ]);
      }
    }

    // Turn 4: sensitive actions (these will pause for human approval)
    if (named('send_email').length === 0 && named('issue_discount').length === 0) {
      const drafts = [...named('draft_apology_email'), ...named('draft_payment_reminder')].filter(
        (c) => !c.isError && c.result?.emailId,
      );
      if (drafts.length > 0) {
        const blocks = [
          text(
            L(
              'Drafts are ready. Sending emails and issuing discounts requires human approval.',
              'المسودات جاهزة. إرسال البريد ومنح الخصومات يحتاجان إلى موافقة بشرية.',
            ),
          ),
        ];
        for (const d of drafts) {
          blocks.push(use('send_email', { emailId: d.result.emailId }));
          const order = orderById.get(d.input.orderId);
          if (d.name === 'draft_apology_email' && d.input.discountPercent > 0 && order) {
            blocks.push(
              use('issue_discount', {
                customerId: order.customerId,
                percent: d.input.discountPercent,
                reason: `Apology for delayed order (${order.hoursOld} hours)`,
              }),
            );
          }
        }
        return reply(blocks);
      }
    }

    // Final answer
    const checked = named('check_payment_status').filter((c) => !c.isError);
    const apologies = named('draft_apology_email').filter((c) => !c.isError).length;
    const reminders = named('draft_payment_reminder').filter((c) => !c.isError).length;
    const sensitive = [...named('send_email'), ...named('issue_discount')];
    const completed = sensitive.filter((c) => !c.isError).length;
    const rejected = sensitive.length - completed;
    const total = delayed?.result?.total ?? 0;

    return done(
      L(
        `Summary: ${total} delayed orders found, ${checked.length} payments checked, ` +
          `${apologies} apology drafts and ${reminders} payment reminder drafts created. ` +
          `Sensitive actions completed: ${completed}, rejected or failed: ${rejected}.`,
        `الملخص: وُجد ${total} طلبًا متأخرًا، وفُحصت ${checked.length} دفعات، ` +
          `وأُنشئت ${apologies} مسودات اعتذار و${reminders} مسودات تذكير بالدفع. ` +
          `الإجراءات الحساسة المنفذة: ${completed}، المرفوضة أو الفاشلة: ${rejected}.`,
      ),
    );
  },
};