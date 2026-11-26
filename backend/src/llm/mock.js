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

function detectIntent(prompt, hasHours) {
  const strong = hasHours || STRONG_WORKFLOW.test(prompt);
  const uuid = prompt.match(UUID_RE)?.[0] ?? null;

  // A specific id was given
  if (uuid && !strong) {
    return CUSTOMER_WORDS.test(prompt) ? { type: 'profile', id: uuid } : { type: 'payment', id: uuid };
  }
  // Delayed orders: apologies for paid orders, payment reminders for unpaid ones
  if (strong) return { type: 'workflow' };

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

export const mockProvider = {
  name: 'mock',

  async createMessage({ messages }) {
    const prompt = typeof messages[0]?.content === 'string' ? messages[0].content : '';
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
