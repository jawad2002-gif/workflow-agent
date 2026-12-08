import { useLang } from '../../i18n.jsx';

// Text for the Knowledge page (documents, memory, search). English and Arabic.
const strings = {
  en: {
    'nav.knowledge': 'Knowledge',
    'k.title': 'Knowledge and memory',
    'k.sub': 'Documents the agents can search, and what they remember from earlier runs. Search results are shown with their source.',
    'k.tab.docs': 'Documents', 'k.tab.memory': 'Memory', 'k.tab.search': 'Try a search',
    'k.readonly': 'You can read and search. Only admins, managers and designers can add or remove things.',
    'k.docs.empty': 'No documents yet. Add a policy, a guide or a CSV file.',
    'k.col.title': 'Title', 'k.col.pieces': 'Pieces', 'k.col.size': 'Size', 'k.col.by': 'Added by', 'k.col.date': 'Date',
    'k.view': 'View', 'k.hide': 'Hide', 'k.delete': 'Delete', 'k.confirmDelete': 'Delete this? Agents will no longer find it.',
    'k.add': 'Add a document',
    'k.docTitle': 'Title', 'k.docText': 'Paste the text here, or choose a file below',
    'k.file': 'Choose a file (.pdf, .xlsx, .docx, .csv, .txt, .md)', 'k.csv': 'This is a CSV table (each row becomes searchable)',
    'k.limit': 'PDF, Excel and Word files up to 8 MB are read for you (a scanned PDF needs OCR first). Each Excel sheet becomes its own document. Up to 200,000 characters per document.',
    'k.uploaded': 'Added {n} document(s) from the file ({p} pieces).', 'k.reading': 'Reading the file…',
    'k.save': 'Add document', 'k.added': 'Document added ({n} pieces).', 'k.removed': 'Removed.',
    'k.fileTooBig': 'That file is too large (200,000 characters at most).',
    'k.mem.filter.all': 'Everything', 'k.mem.filter.note': 'Notes', 'k.mem.filter.run_summary': 'Run summaries',
    'k.mem.empty': 'Nothing remembered yet. Finished runs are summarised here automatically.',
    'k.mem.kind.note': 'Note', 'k.mem.kind.run_summary': 'Earlier run',
    'k.mem.add': 'Save a note for the agents to remember', 'k.mem.ph': 'e.g. Always call before sending a reminder to the Haddad account.',
    'k.mem.save': 'Save note', 'k.mem.saved': 'Note saved.',
    'k.mem.help': 'Run summaries are written automatically from the records when a run ends. Notes are yours.',
    'k.search.ph': 'Ask something, e.g. “How long does a refund take?”', 'k.search.go': 'Search',
    'k.search.in': 'Search in', 'k.search.docs': 'Documents', 'k.search.memory': 'Memory',
    'k.search.none': 'Nothing matches. The agents would say so instead of guessing.',
    'k.search.score': 'match', 'k.search.how': 'Matching compares the words of your question with each piece. It finds the same words and word forms, not synonyms.',
    'k.from': 'from {t}', 'k.pieceNo': 'piece {n}',
    'err.generic': 'Something went wrong. Please try again.',
  },
  ar: {
    'nav.knowledge': 'المعرفة',
    'k.title': 'المعرفة والذاكرة',
    'k.sub': 'مستندات يستطيع الوكلاء البحث فيها، وما يتذكرونه من التشغيلات السابقة. تظهر نتائج البحث مع مصدرها.',
    'k.tab.docs': 'المستندات', 'k.tab.memory': 'الذاكرة', 'k.tab.search': 'جرّب بحثاً',
    'k.readonly': 'يمكنك القراءة والبحث. الإضافة والحذف للمسؤولين والمديرين ومصممي سير العمل فقط.',
    'k.docs.empty': 'لا توجد مستندات بعد. أضف سياسة أو دليلاً أو ملف CSV.',
    'k.col.title': 'العنوان', 'k.col.pieces': 'المقاطع', 'k.col.size': 'الحجم', 'k.col.by': 'أضافه', 'k.col.date': 'التاريخ',
    'k.view': 'عرض', 'k.hide': 'إخفاء', 'k.delete': 'حذف', 'k.confirmDelete': 'حذف هذا؟ لن يجده الوكلاء بعد الآن.',
    'k.add': 'إضافة مستند',
    'k.docTitle': 'العنوان', 'k.docText': 'الصق النص هنا، أو اختر ملفاً أدناه',
    'k.file': 'اختر ملفاً (.pdf, .xlsx, .docx, .csv, .txt, .md)', 'k.csv': 'هذا جدول CSV (كل صف يصبح قابلاً للبحث)',
    'k.limit': 'تُقرأ ملفات PDF وExcel وWord حتى 8 ميغابايت (ملف PDF الممسوح ضوئياً يحتاج OCR أولاً). كل ورقة في Excel تصبح مستنداً مستقلاً. حتى 200,000 حرف للمستند.',
    'k.uploaded': 'تمت إضافة {n} مستند من الملف ({p} قطعة).', 'k.reading': 'جارٍ قراءة الملف…',
    'k.save': 'إضافة المستند', 'k.added': 'تمت إضافة المستند ({n} مقطعاً).', 'k.removed': 'تم الحذف.',
    'k.fileTooBig': 'الملف كبير جداً (200,000 حرف كحد أقصى).',
    'k.mem.filter.all': 'الكل', 'k.mem.filter.note': 'ملاحظات', 'k.mem.filter.run_summary': 'ملخصات التشغيلات',
    'k.mem.empty': 'لا شيء محفوظ بعد. تُلخَّص التشغيلات المنتهية هنا تلقائياً.',
    'k.mem.kind.note': 'ملاحظة', 'k.mem.kind.run_summary': 'تشغيل سابق',
    'k.mem.add': 'احفظ ملاحظة ليتذكرها الوكلاء', 'k.mem.ph': 'مثال: اتصل دائماً قبل إرسال تذكير لحساب الحداد.',
    'k.mem.save': 'حفظ الملاحظة', 'k.mem.saved': 'تم حفظ الملاحظة.',
    'k.mem.help': 'تُكتب ملخصات التشغيلات تلقائياً من السجلات عند انتهاء التشغيل. الملاحظات من عندك.',
    'k.search.ph': 'اسأل شيئاً، مثل: «كم يستغرق الاسترداد؟»', 'k.search.go': 'بحث',
    'k.search.in': 'البحث في', 'k.search.docs': 'المستندات', 'k.search.memory': 'الذاكرة',
    'k.search.none': 'لا شيء يطابق. سيقول الوكلاء ذلك بدل التخمين.',
    'k.search.score': 'تطابق', 'k.search.how': 'المطابقة تقارن كلمات سؤالك بكل مقطع. تجد الكلمات نفسها وأشكالها، لا المرادفات.',
    'k.from': 'من {t}', 'k.pieceNo': 'المقطع {n}',
    'err.generic': 'حدث خطأ ما. حاول مرة أخرى.',
  },
};

export function useKnowledgeText() {
  const { lang } = useLang();
  const k = (key, vars) => {
    let text = strings[lang]?.[key] ?? strings.en[key] ?? key;
    if (vars) for (const [name, v] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(v ?? ''));
    return text;
  };
  return { k, lang, locale: lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB' };
}