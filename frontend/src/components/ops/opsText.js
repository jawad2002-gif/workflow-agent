import { useLang } from '../../i18n.jsx';

// Text for the Operations page (reports, inventory, tasks, integrations). English and Arabic.
const strings = {
  en: {
    'nav.ops': 'Operations',
    'o.title': 'Operations',
    'o.sub': 'Reports you can download, stock levels, follow-up tasks and the outside services the agents may read from.',
    'o.tab.reports': 'Reports', 'o.tab.inventory': 'Inventory', 'o.tab.tasks': 'Tasks', 'o.tab.integrations': 'Integrations',
    'o.readonly': 'You can read and download. Only admins, managers, designers and operators can change stock or tasks.',
    'r.preview': 'Preview', 'r.hide': 'Hide', 'r.csv': 'CSV', 'r.excel': 'Excel', 'r.rows': '{n} rows (first 10 shown)', 'r.empty': 'This report has no rows.',
    'r.downloaded': 'Download started.',
    'r.invoice': 'Invoice for one order', 'r.invoiceHelp': 'Paste an order id (the long code from the Orders list).', 'r.invoicePh': 'Order id',
    'r.csvHelp': 'CSV opens in Excel. Text that looks like a formula is made safe on purpose.',
    'r.name.orders': 'All orders', 'r.name.unpaid': 'Unpaid orders', 'r.name.customers': 'Customers', 'r.name.inventory': 'Inventory', 'r.name.tickets': 'Support tickets', 'r.name.tasks': 'Tasks',
    'i.search': 'Search by SKU or name', 'i.low': 'Only low or out of stock',
    'i.col.sku': 'SKU', 'i.col.name': 'Product', 'i.col.stock': 'In stock', 'i.col.reorder': 'Reorder at', 'i.col.price': 'Price', 'i.col.state': 'State',
    'i.state.ok': 'OK', 'i.state.low': 'Low', 'i.state.out': 'Out of stock',
    'i.save': 'Save', 'i.saved': 'Stock updated.', 'i.empty': 'No products match.',
    't.add': 'Add a task', 't.title': 'What needs doing?', 't.priority': 'Priority', 't.due': 'Due date', 't.create': 'Add task', 't.created': 'Task added.',
    't.p.low': 'Low', 't.p.normal': 'Normal', 't.p.high': 'High',
    't.open': 'Open', 't.done': 'Done', 't.markDone': 'Mark done', 't.reopen': 'Reopen', 't.empty': 'No tasks yet.', 't.by': 'by {who}', 't.agent': 'the agent',
    'n.add': 'Connect an outside service', 'n.name': 'Short name (e.g. rates)', 'n.url': 'Base address (https://...)', 'n.service': 'API key name (optional)', 'n.header': 'Key header',
    'n.create': 'Connect', 'n.created': 'Connected.', 'n.empty': 'No integrations yet.',
    'n.on': 'On', 'n.off': 'Off', 'n.turnOn': 'Turn on', 'n.turnOff': 'Turn off', 'n.delete': 'Remove', 'n.confirmDelete': 'Remove this connection?',
    'n.test': 'Test', 'n.testPath': 'Path (e.g. /status)', 'n.testOk': 'Answered {s}: {t}',
    'n.rules': 'Safe by design: https only, read-only (GET), private and local addresses are blocked, redirects are not followed, 8 seconds and 200 KB at most. Keys come from the encrypted key store and are never shown. Agents treat whatever comes back as untrusted data.',
    'n.readonly': 'Only admins can connect or change services.',
    'n.readOnlyBadge': 'Read only', 'n.canSend': 'Sending allowed', 'n.allowSend': 'Allow sending', 'n.blockSend': 'Stop sending',
    'n.confirmSend': 'Allow agents to ask to SEND data to this system? Every single send still needs a person to approve it.',
    'n.sendRules': 'Sending is separate from reading: an admin must allow it for each system, a person must approve every send, each request is signed and carries a unique key so a repeat is ignored, and every attempt is recorded below.',
    'n.deliveries': 'Recent sends', 'n.noDeliveries': 'Nothing has been sent yet.', 'n.dSystem': 'System', 'n.dEvent': 'Event', 'n.dResult': 'Result', 'n.dWhen': 'When',
    'n.sent': 'Sent', 'n.failed': 'Failed', 'n.tries': '{n} tries',
    'err.generic': 'Something went wrong. Please try again.',
  },
  ar: {
    'nav.ops': 'العمليات',
    'o.title': 'العمليات',
    'o.sub': 'تقارير قابلة للتنزيل، ومستويات المخزون، ومهام المتابعة، والخدمات الخارجية التي يستطيع الوكلاء القراءة منها.',
    'o.tab.reports': 'التقارير', 'o.tab.inventory': 'المخزون', 'o.tab.tasks': 'المهام', 'o.tab.integrations': 'التكاملات',
    'o.readonly': 'يمكنك القراءة والتنزيل. تغيير المخزون أو المهام للمسؤولين والمديرين والمصممين والمشغّلين فقط.',
    'r.preview': 'معاينة', 'r.hide': 'إخفاء', 'r.csv': 'CSV', 'r.excel': 'Excel', 'r.rows': '{n} صف (أول 10 معروضة)', 'r.empty': 'لا توجد صفوف في هذا التقرير.',
    'r.downloaded': 'بدأ التنزيل.',
    'r.invoice': 'فاتورة لطلب واحد', 'r.invoiceHelp': 'الصق معرّف الطلب (الرمز الطويل من قائمة الطلبات).', 'r.invoicePh': 'معرّف الطلب',
    'r.csvHelp': 'يفتح ملف CSV في Excel. النص الذي يشبه المعادلات يُجعل آمناً عن قصد.',
    'r.name.orders': 'كل الطلبات', 'r.name.unpaid': 'الطلبات غير المدفوعة', 'r.name.customers': 'العملاء', 'r.name.inventory': 'المخزون', 'r.name.tickets': 'تذاكر الدعم', 'r.name.tasks': 'المهام',
    'i.search': 'ابحث بالرمز أو الاسم', 'i.low': 'المنخفض أو النافد فقط',
    'i.col.sku': 'الرمز', 'i.col.name': 'المنتج', 'i.col.stock': 'في المخزون', 'i.col.reorder': 'حد إعادة الطلب', 'i.col.price': 'السعر', 'i.col.state': 'الحالة',
    'i.state.ok': 'جيد', 'i.state.low': 'منخفض', 'i.state.out': 'نفد',
    'i.save': 'حفظ', 'i.saved': 'تم تحديث المخزون.', 'i.empty': 'لا توجد منتجات مطابقة.',
    't.add': 'إضافة مهمة', 't.title': 'ما المطلوب إنجازه؟', 't.priority': 'الأولوية', 't.due': 'تاريخ الاستحقاق', 't.create': 'إضافة المهمة', 't.created': 'تمت إضافة المهمة.',
    't.p.low': 'منخفضة', 't.p.normal': 'عادية', 't.p.high': 'عالية',
    't.open': 'مفتوحة', 't.done': 'منجزة', 't.markDone': 'تم الإنجاز', 't.reopen': 'إعادة فتح', 't.empty': 'لا توجد مهام بعد.', 't.by': 'بواسطة {who}', 't.agent': 'الوكيل',
    'n.add': 'ربط خدمة خارجية', 'n.name': 'اسم قصير (مثل rates)', 'n.url': 'العنوان الأساسي (https://...)', 'n.service': 'اسم مفتاح API (اختياري)', 'n.header': 'ترويسة المفتاح',
    'n.create': 'ربط', 'n.created': 'تم الربط.', 'n.empty': 'لا توجد تكاملات بعد.',
    'n.on': 'مفعّل', 'n.off': 'متوقف', 'n.turnOn': 'تفعيل', 'n.turnOff': 'إيقاف', 'n.delete': 'إزالة', 'n.confirmDelete': 'إزالة هذا الربط؟',
    'n.test': 'اختبار', 'n.testPath': 'المسار (مثل /status)', 'n.testOk': 'ردّ {s}: {t}',
    'n.rules': 'آمن بالتصميم: https فقط، قراءة فقط (GET)، العناوين الخاصة والمحلية محظورة، لا تُتّبع إعادة التوجيه، 8 ثوانٍ و200 كيلوبايت كحد أقصى. المفاتيح تأتي من مخزن مشفّر ولا تظهر أبداً. يعامل الوكلاء أي ردّ على أنه بيانات غير موثوقة.',
    'n.readonly': 'ربط الخدمات أو تغييرها للمسؤولين فقط.',
    'n.readOnlyBadge': 'للقراءة فقط', 'n.canSend': 'الإرسال مسموح', 'n.allowSend': 'السماح بالإرسال', 'n.blockSend': 'إيقاف الإرسال',
    'n.confirmSend': 'هل تسمح للوكلاء بطلب إرسال بيانات إلى هذا النظام؟ كل عملية إرسال ما زالت تحتاج موافقة شخص.',
    'n.sendRules': 'الإرسال منفصل عن القراءة: على المسؤول السماح به لكل نظام، ويجب أن يوافق شخص على كل عملية إرسال، وكل طلب موقّع ويحمل مفتاحاً فريداً فيُتجاهل التكرار، وكل محاولة مسجّلة أدناه.',
    'n.deliveries': 'آخر عمليات الإرسال', 'n.noDeliveries': 'لم يُرسل شيء بعد.', 'n.dSystem': 'النظام', 'n.dEvent': 'الحدث', 'n.dResult': 'النتيجة', 'n.dWhen': 'الوقت',
    'n.sent': 'أُرسل', 'n.failed': 'فشل', 'n.tries': '{n} محاولات',
    'err.generic': 'حدث خطأ ما. حاول مرة أخرى.',
  },
};

export function useOpsText() {
  const { lang } = useLang();
  const o = (key, vars) => {
    let text = strings[lang]?.[key] ?? strings.en[key] ?? key;
    if (vars) for (const [name, v] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(v ?? ''));
    return text;
  };
  return { o, lang, locale: lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB' };
}