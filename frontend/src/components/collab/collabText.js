import { useLang } from '../../i18n.jsx';

// Text for comments, mentions, task assignees, live status and email choices. English and Arabic.
const strings = {
  en: {
    'c.title': 'Comments', 'c.empty': 'No comments yet.', 'c.ph': 'Write a comment. Mention someone with @name',
    'c.post': 'Post', 'c.mention': 'Mention…', 'c.delete': 'Delete', 'c.confirmDelete': 'Delete this comment?',
    'c.readonly': 'You can read comments. Viewers cannot write them.', 'c.hint': 'Mentioned people get an email.',
    'live.on': 'Live', 'live.off': 'Reconnecting', 'live.tip.on': 'Live updates are on: changes by your team appear by themselves.', 'live.tip.off': 'Live connection lost, trying again. The screen still refreshes every few seconds.',
    't.assignee': 'Assigned to', 't.nobody': 'Nobody', 't.mine': 'Only my tasks', 't.comments': 'Comments ({n})', 't.hideComments': 'Hide comments',
    'ev.title': 'Which emails do you want?',
    'ev.approval_pending': 'An approval is waiting for a decision',
    'ev.approval_assigned': 'An approval is assigned to me',
    'ev.task_assigned': 'A task is assigned to me',
    'ev.mention': 'Someone mentions me in a comment',
    'ev.master': 'Email me at all',
    'ev.masterOff': 'All emails are off. The choices below are kept for when you turn them back on.',
  },
  ar: {
    'c.title': 'التعليقات', 'c.empty': 'لا توجد تعليقات بعد.', 'c.ph': 'اكتب تعليقاً. اذكر شخصاً بـ @الاسم',
    'c.post': 'نشر', 'c.mention': 'اذكر…', 'c.delete': 'حذف', 'c.confirmDelete': 'حذف هذا التعليق؟',
    'c.readonly': 'يمكنك قراءة التعليقات. المشاهدون لا يستطيعون الكتابة.', 'c.hint': 'يصل الأشخاص المذكورون بريد إلكتروني.',
    'live.on': 'مباشر', 'live.off': 'إعادة الاتصال', 'live.tip.on': 'التحديث المباشر يعمل: تظهر تغييرات فريقك تلقائياً.', 'live.tip.off': 'انقطع الاتصال المباشر ونحاول مجدداً. تتحدث الشاشة كل بضع ثوانٍ مع ذلك.',
    't.assignee': 'مُسندة إلى', 't.nobody': 'لا أحد', 't.mine': 'مهامي فقط', 't.comments': 'التعليقات ({n})', 't.hideComments': 'إخفاء التعليقات',
    'ev.title': 'أي رسائل بريد تريد؟',
    'ev.approval_pending': 'موافقة تنتظر قراراً',
    'ev.approval_assigned': 'موافقة أُسندت إليّ',
    'ev.task_assigned': 'مهمة أُسندت إليّ',
    'ev.mention': 'ذكرني أحدهم في تعليق',
    'ev.master': 'أرسل لي بريداً أصلاً',
    'ev.masterOff': 'كل الرسائل متوقفة. تبقى الخيارات أدناه محفوظة لحين إعادة التشغيل.',
  },
};

export function useCollabText() {
  const { lang } = useLang();
  const c = (key, vars) => {
    let text = strings[lang]?.[key] ?? strings.en[key] ?? key;
    if (vars) for (const [name, v] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(v ?? ''));
    return text;
  };
  return { c, lang, locale: lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB' };
}