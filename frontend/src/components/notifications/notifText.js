import { useLang } from '../../i18n.jsx';

// Text for the Notifications page. English and Arabic.
const strings = {
  en: {
    'nav.notifications': 'Notifications',
    'n.title': 'Notifications',
    'n.sub': 'Emails you get when something needs you, and the record of every email the system sent about it.',
    'n.mine': 'My email notifications',
    'n.pref': 'Email me when an approval is waiting for me or assigned to me',
    'n.prefHelp': 'Only people who can approve actions receive these emails.',
    'n.prefSaved': 'Saved.',
    'n.setup': 'Email setup (admins)',
    'n.mode.simulated': 'Demo mode: emails are recorded but nothing is really sent.',
    'n.mode.resend': 'Live: emails are sent through Resend.',
    'n.from': 'Sender', 'n.key': 'Resend key', 'n.keyReady': 'stored', 'n.keyMissing': 'missing',
    'n.test': 'Send me a test email', 'n.testDone': 'Test email: {p} to {to}.',
    'n.howTitle': 'How to go live',
    'n.how1': '1. Create a Resend account and verify your domain.',
    'n.how2': '2. Add the key on the Access page, service name: resend.',
    'n.how3': '3. In backend\\.env set EMAIL_PROVIDER=resend and EMAIL_FROM="Name <you@yourdomain.com>", then restart the server.',
    'n.logTitle': 'Email log', 'n.logEmpty': 'No notification emails yet.',
    'n.col.to': 'To', 'n.col.what': 'What', 'n.col.status': 'Status', 'n.col.date': 'When',
    'n.kind.approval.pending': 'Approval waiting', 'n.kind.approval.assigned': 'Approval assigned', 'n.kind.task.assigned': 'Task assigned', 'n.kind.mention': 'Mention',
    'n.st.sent': 'Sent', 'n.st.simulated': 'Demo (not sent)', 'n.st.failed': 'Failed', 'n.st.queued': 'Sending',
    'err.generic': 'Something went wrong. Please try again.',
  },
  ar: {
    'nav.notifications': 'الإشعارات',
    'n.title': 'الإشعارات',
    'n.sub': 'رسائل البريد التي تصلك عندما يحتاج أمر ما إليك، وسجل كل رسالة أرسلها النظام بهذا الشأن.',
    'n.mine': 'إشعاراتي بالبريد',
    'n.pref': 'أرسل لي بريداً عندما تنتظر موافقة أو تُسند إليّ',
    'n.prefHelp': 'يصل هذا البريد فقط لمن يستطيع الموافقة على الإجراءات.',
    'n.prefSaved': 'تم الحفظ.',
    'n.setup': 'إعداد البريد (للمسؤولين)',
    'n.mode.simulated': 'وضع تجريبي: تُسجَّل الرسائل لكن لا يُرسَل شيء فعلياً.',
    'n.mode.resend': 'مباشر: تُرسَل الرسائل عبر Resend.',
    'n.from': 'المرسل', 'n.key': 'مفتاح Resend', 'n.keyReady': 'محفوظ', 'n.keyMissing': 'غير موجود',
    'n.test': 'أرسل لي رسالة اختبار', 'n.testDone': 'رسالة اختبار: {p} إلى {to}.',
    'n.howTitle': 'كيف تبدأ الإرسال الفعلي',
    'n.how1': '1. أنشئ حساباً في Resend وتحقق من نطاقك.',
    'n.how2': '2. أضف المفتاح في صفحة الصلاحيات، اسم الخدمة: resend.',
    'n.how3': '3. في ملف backend\\.env اضبط EMAIL_PROVIDER=resend و EMAIL_FROM="الاسم <you@yourdomain.com>" ثم أعد تشغيل الخادم.',
    'n.logTitle': 'سجل البريد', 'n.logEmpty': 'لا توجد رسائل إشعار بعد.',
    'n.col.to': 'إلى', 'n.col.what': 'الموضوع', 'n.col.status': 'الحالة', 'n.col.date': 'الوقت',
    'n.kind.approval.pending': 'موافقة بانتظارك', 'n.kind.approval.assigned': 'موافقة أُسندت إليك', 'n.kind.task.assigned': 'مهمة أُسندت إليك', 'n.kind.mention': 'إشارة إليك',
    'n.st.sent': 'أُرسلت', 'n.st.simulated': 'تجريبي (لم تُرسَل)', 'n.st.failed': 'فشلت', 'n.st.queued': 'قيد الإرسال',
    'err.generic': 'حدث خطأ ما. حاول مرة أخرى.',
  },
};

export function useNotifText() {
  const { lang } = useLang();
  const n = (key, vars) => {
    let text = strings[lang]?.[key] ?? strings.en[key] ?? key;
    if (vars) for (const [name, v] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(v ?? ''));
    return text;
  };
  return { n, lang, locale: lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB' };
}