// The site and CMS use the same bilingual defaults and stable field keys.
(() => {
  const fields = {}, sections = [];
  function group(title, values) {
    const rows = [];
    for (const [id, pair] of Object.entries(values)) {
      const k = 'legal:' + id;
      fields[k] = { ar: pair[0], en: pair[1] ?? pair[0] };
      rows.push({ t: 'text', k });
    }
    sections.push({ title, fields: rows });
  }
  group('هوية الشركة وصفحة المعلومات القانونية', {
    page: ['معلومات الشركة والتسجيل', 'Company & registration'],
    title: ['هويتنا القانونية', 'Our legal identity'],
    about: ['ساينترا علامة تقنية تابعة لشركة Banky Global. يطوّر فريقنا في سوريا تطبيقات وأنظمة أعمال وحلول ذكاء اصطناعي لعملائنا في المنطقة وخارجها.', 'Saintra is a technology brand of Banky Global. Our team in Syria builds applications, business systems and AI solutions for clients across the region and beyond.'],
    nameLabel: ['الاسم المسجّل', 'Registered company name'],
    name: ['Banky Global Teknoloji Yazılım Ticaret Limited Şirketi'],
    brandLabel: ['العلامة التجارية', 'Brand'], brand: ['ساينترا', 'Saintra'],
    numberLabel: ['رقم السجل', 'Registry number'], number: ['81929'],
    chamberLabel: ['غرفة التجارة', 'Chamber of commerce'],
    chamber: ['غرفة تجارة غازي عنتاب', 'Gaziantep Chamber of Commerce'],
    cityLabel: ['مكان التسجيل', 'Place of registration'], city: ['غازي عنتاب، تركيا', 'Gaziantep, Türkiye'],
    footer: ['علامة تقنية تابعة لشركة Banky Global', 'A technology brand of Banky Global']
  });
  group('شهادة العضوية والاستعلام', {
    certificate: ['شهادة عضوية غرفة التجارة', 'Chamber of Commerce membership certificate'],
    view: ['عرض شهادة العضوية', 'View membership certificate'],
    verify: ['التحقق من التسجيل', 'Verify registration'],
    chamberLink: ['التواصل مع الغرفة', 'Contact the chamber'],
    help: ['للاستعلام عن العضوية، تواصل مع الغرفة واذكر اسم الشركة المسجّل ورقم السجل الموضّحين أعلاه.', 'For membership enquiries, contact the chamber and quote the registered company name and registry number above.'],
    enlarge: ['تكبير', 'Zoom in'], shrink: ['تصغير', 'Zoom out'], close: ['إغلاق', 'Close']
  });
  sections.push({ title: 'صورة الشهادة والروابط الرسمية', fields: [
    {t:'set', k:'certificateImage', label:'نسخة الشهادة العامة', dir:'ltr'},
    {t:'set', k:'chamberUrl', label:'رابط الغرفة الرسمي', dir:'ltr'},
    {t:'set', k:'verificationUrl', label:'رابط مباشر لسجل الشركة إن وُجد، اتركه فارغًا لإخفاء الزر', dir:'ltr'}
  ] });
  group('شريط الثقة في الصفحة الرئيسية', {
    registered: ['شركة مسجّلة رسمياً', 'Registered company'],
    member: ['عضوية غرفة التجارة', 'Chamber of Commerce member'],
    solutions: ['حلول تقنية متكاملة', 'Integrated technology solutions'],
    partners: ['شراكات طويلة الأمد', 'Long-term partnerships']
  });
  group('العنوان والتواصل والروابط', {
    contacts: ['العنوان والتواصل', 'Address & contact'],
    address: ['', ''], whatsapp: ['واتساب', 'WhatsApp'], contact: ['نموذج التواصل', 'Contact form'],
    policies: ['سياسات الموقع', 'Site policies'], privacy: ['سياسة الخصوصية', 'Privacy policy'], terms: ['الشروط والأحكام', 'Terms & conditions']
  });
  sections.push({ title: 'قنوات التواصل المشتركة مع التذييل', fields: [
    {t:'set', k:'phone',label:'هاتف الشركة',dir:'ltr'}, {t:'set',k:'email',label:'البريد الإلكتروني',dir:'ltr'},
    {t:'set',k:'whatsapp',label:'واتساب مع رمز الدولة',dir:'ltr'}
  ]});
  window.CompanyInfo = { fields, sections, chamberUrl:'https://www.gto.org.tr/tr/iletisim.html' };
})();
