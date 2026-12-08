import { useLang } from '../../i18n.jsx';

// Text for the Access page (users, roles, API keys). English and Arabic.
const strings = {
  en: {
    'nav.access': 'Access',
    'x.title': 'Users and access',
    'x.sub': 'Who can sign in, what each role may do, and the keys for outside services.',
    'x.users': 'Users', 'x.name': 'Name', 'x.email': 'Email', 'x.role': 'Role', 'x.status': 'Status',
    'x.active': 'Active', 'x.off': 'Turned off', 'x.turnOff': 'Turn off', 'x.turnOn': 'Turn on', 'x.you': '(you)',
    'x.add': 'Add a user', 'x.password': 'Password (8+ characters)', 'x.create': 'Create user',
    'x.reset': 'New password', 'x.resetBtn': 'Reset password', 'x.resetDone': 'Password changed',
    'x.created': 'User created', 'x.saved': 'Saved',
    'x.confirmRole': 'Change {name} to "{role}"? Their permissions change right away.',
    'x.confirmOff': 'Turn off {name}? They are signed out at once and cannot log in until you turn the account on again.',
    'x.confirmOn': 'Turn {name} back on? They will be able to log in again.',
    'x.matrix': 'What each role can do',
    'x.keys': 'API keys', 'x.keysHelp': 'The key is stored encrypted. After you save it, only the last 4 characters are ever shown.',
    'x.keyName': 'Name', 'x.keyService': 'Service (e.g. email)', 'x.keySecret': 'The key', 'x.keySave': 'Save key',
    'x.keyEnds': 'ends in', 'x.revoke': 'Revoke', 'x.revoked': 'Revoked', 'x.keyNone': 'No keys yet.', 'x.keyAdded': 'Key saved', 'x.keyGone': 'Key revoked',
    'x.by': 'by',
    'x.denied': 'Only admins can open this page.',
    'role.admin': 'Admin', 'role.manager': 'Manager', 'role.designer': 'Workflow Designer', 'role.operator': 'Operator', 'role.reviewer': 'Approver', 'role.viewer': 'Viewer',
    'perm.view': 'View dashboards and history', 'perm.run.start': 'Start an agent run', 'perm.workflow.run': 'Run a saved workflow',
    'perm.workflow.design': 'Design workflows', 'perm.approval.decide': 'Approve or reject actions', 'perm.policy.edit': 'Edit approval rules',
    'perm.audit.read': 'Read the audit log', 'perm.users.manage': 'Manage users and roles', 'perm.apikeys.manage': 'Manage API keys', 'perm.knowledge.manage': 'Add or remove documents and memory notes', 'perm.ops.manage': 'Change stock levels and tasks',
    'err.generic': 'Something went wrong',
  },
  ar: {
    'nav.access': 'الصلاحيات',
    'x.title': 'المستخدمون والصلاحيات',
    'x.sub': 'من يستطيع الدخول، وماذا يسمح لكل دور، ومفاتيح الخدمات الخارجية.',
    'x.users': 'المستخدمون', 'x.name': 'الاسم', 'x.email': 'البريد', 'x.role': 'الدور', 'x.status': 'الحالة',
    'x.active': 'مفعّل', 'x.off': 'متوقف', 'x.turnOff': 'إيقاف', 'x.turnOn': 'تفعيل', 'x.you': '(أنت)',
    'x.add': 'إضافة مستخدم', 'x.password': 'كلمة المرور (8 أحرف أو أكثر)', 'x.create': 'إنشاء مستخدم',
    'x.reset': 'كلمة مرور جديدة', 'x.resetBtn': 'تغيير كلمة المرور', 'x.resetDone': 'تم تغيير كلمة المرور',
    'x.created': 'تم إنشاء المستخدم', 'x.saved': 'تم الحفظ',
    'x.confirmRole': 'تغيير {name} إلى "{role}"؟ ستتغير صلاحياته فوراً.',
    'x.confirmOff': 'إيقاف {name}؟ سيتم إخراجه فوراً ولن يستطيع الدخول حتى تعيد تفعيل الحساب.',
    'x.confirmOn': 'إعادة تفعيل {name}؟ سيتمكن من الدخول مجدداً.',
    'x.matrix': 'ماذا يستطيع كل دور أن يفعل',
    'x.keys': 'مفاتيح API', 'x.keysHelp': 'يُخزَّن المفتاح مشفّراً. بعد الحفظ تظهر آخر 4 خانات فقط.',
    'x.keyName': 'الاسم', 'x.keyService': 'الخدمة (مثل email)', 'x.keySecret': 'المفتاح', 'x.keySave': 'حفظ المفتاح',
    'x.keyEnds': 'ينتهي بـ', 'x.revoke': 'إلغاء', 'x.revoked': 'ملغى', 'x.keyNone': 'لا توجد مفاتيح بعد.', 'x.keyAdded': 'تم حفظ المفتاح', 'x.keyGone': 'تم إلغاء المفتاح',
    'x.by': 'بواسطة',
    'x.denied': 'هذه الصفحة للمسؤولين فقط.',
    'role.admin': 'مسؤول', 'role.manager': 'مدير', 'role.designer': 'مصمم سير العمل', 'role.operator': 'مشغّل', 'role.reviewer': 'معتمِد', 'role.viewer': 'مشاهد',
    'perm.view': 'عرض اللوحات والسجل', 'perm.run.start': 'بدء تشغيل الوكيل', 'perm.workflow.run': 'تشغيل سير عمل محفوظ',
    'perm.workflow.design': 'تصميم سير العمل', 'perm.approval.decide': 'الموافقة أو رفض الإجراءات', 'perm.policy.edit': 'تعديل قواعد الموافقة',
    'perm.audit.read': 'قراءة سجل التدقيق', 'perm.users.manage': 'إدارة المستخدمين والأدوار', 'perm.apikeys.manage': 'إدارة مفاتيح API', 'perm.knowledge.manage': 'إضافة أو حذف المستندات وملاحظات الذاكرة', 'perm.ops.manage': 'تغيير المخزون والمهام',
    'err.generic': 'حدث خطأ ما',
  },
};

export function useAccessText() {
  const { lang } = useLang();
  const x = (key, vars) => {
    let text = strings[lang]?.[key] ?? strings.en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v ?? ''));
    return text;
  };
  return { x, lang, locale: lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB' };
}