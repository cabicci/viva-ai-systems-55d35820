# خريطة وظائف MCP

كل المعرّفات الأصلية محفوظة. خطوة المتصفح تعيد رابطًا ولا تنفّذ الإجراء. الوظائف الداخلية ليست أدوات تنفيذ. العمليات المباشرة تظل خاضعة لصلاحيات الموقع الأصلية. هذه خريطة الفرع وليست إثبات تفعيل على اللايف.

| المعرّف | الوظيفة | طريقة التنفيذ | النطاق | يتطلب موافقة عملية | الربط |
|---|---|---|---|---|---|
| PUB-CAT | تصفح خطوط التعليم والبرامج | دالة الموقع | platform:read | لا | fetchDirectory |
| PUB-SUMMARY | قراءة ملخص منهج منشور | أمر قاعدة البيانات بهوية المستخدم | platform:read | لا | curriculum_course_summary |
| PUB-OUTLINE | معاينة فهرس ومقدمة درس | دالة الموقع | platform:read | لا | fetchOutline |
| PUB-KCAT | عرض مستويات وعناوين الأطفال | دالة خادم موجودة | platform:read | لا | kids-catalogue |
| PUB-PRICE | عرض أسعار الباقات المنشورة وشروطها | تجميع وظائف موجودة | platform:read | لا | custom.server.ts |
| PUB-FREE | قراءة إعلان فتح مجاني | أمر قاعدة البيانات بهوية المستخدم | platform:read | لا | get_free_access_announcement |
| PUB-LANG | تغيير لغة العرض | خطوة في المتصفح | platform:read | لا | / |
| PUB-PRIV | اختيار موافقة قياس الاستخدام | خطوة في المتصفح | platform:read | لا | / |
| PUB-CONTACT | إرسال طلب تواصل | خطوة في المتصفح | platform:read | لا | /contact |
| PUB-CONTACT-STATE | استعلام حالة طلب التواصل | دالة الموقع | platform:read | لا | getContactSubmissionState |
| PUB-MATERIAL | فتح مادة دراسية منشورة كصفحة ثابتة | خطوة في المتصفح | platform:read | لا | / |
| PUB-DIRECTORY | استعراض دليل برامج مجال واحد | دالة الموقع | platform:read | لا | fetchDirectory |
| AUTH-REGISTER | إنشاء حساب | خطوة في المتصفح | platform:read | لا | /signup |
| AUTH-EMAIL | تأكيد ملكية البريد | خطوة في المتصفح | platform:read | لا | /signup |
| AUTH-LOGIN | الدخول بالبريد وكلمة السر | خطوة في المتصفح | platform:read | لا | /login |
| AUTH-SESSION | التحقق من جلسة المتعلم | دالة الموقع | platform:read | لا | assertLearnerSession |
| AUTH-DEVICE | تسجيل الجهاز النشط | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| AUTH-LOGOUT | إنهاء الجلسة | خطوة في المتصفح | platform:read | لا | /account |
| AUTH-RECOVER | طلب رابط استعادة الدخول | خطوة في المتصفح | platform:read | لا | /account |
| AUTH-PASSWORD | تعيين كلمة سر جديدة | خطوة في المتصفح | platform:read | لا | /account |
| AUTH-PHONE-STATE | قراءة حالة هاتف الحساب | دالة الموقع | platform:read | لا | getAccountPhone |
| AUTH-PHONE-SEND | طلب رمز إثبات الهاتف | خطوة في المتصفح | platform:read | لا | /account |
| AUTH-PHONE-CHECK | تأكيد رمز الهاتف | خطوة في المتصفح | platform:read | لا | /account |
| AUTH-MFA-SET | إعداد عامل مصادقة إداري | خطوة في المتصفح | platform:read | لا | /admin |
| AUTH-MFA-CHECK | إثبات العامل الثاني | خطوة في المتصفح | platform:read | لا | /admin |
| AUTH-DELETE | طلب حذف الحساب | خطوة في المتصفح | platform:read | لا | /account |
| LRN-HOME | عرض رحلة تعلّمي | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| LRN-VISIT | تسجيل زيارة وآخر درس | تجميع وظائف موجودة | learning:write | نعم | custom.server.ts |
| LRN-RIGHT | استعلام حق التعلم | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| LRN-NATIVE | قراءة مادة درس الذكاء الاصطناعي | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| LRN-CONTENTS | قراءة درس منهج معتمد | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | curriculum_command / lesson |
| LRN-UNLOCK | فتح مقرر محمي بكلمة مرور | خطوة في المتصفح | learning:read | لا | /my-learning |
| LRN-VIDEO-GRANT | طلب إذن تشغيل فيديو مقرر | خطوة في المتصفح | learning:read | لا | /my-learning |
| LRN-VIDEO-PLAY | مشاهدة الفيديو والتحكم به | خطوة في المتصفح | learning:read | لا | /my-learning |
| LRN-POSITION-READ | استرجاع موضع القراءة | دالة الموقع | learning:read | لا | curriculumPosition / position |
| LRN-POSITION-SAVE | حفظ موضع القراءة | دالة الموقع | learning:write | نعم | curriculumPosition / save_position |
| LRN-NOTE-READ | قراءة ملاحظة الدرس | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | learning_command / note |
| LRN-NOTE-SAVE | حفظ ملاحظة الطالب | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | learning_command / save_note |
| LRN-NATIVE-QUIZ | إجابة سؤال وتصحيحه في درس الذكاء الاصطناعي | دالة الموقع | learning:write | نعم | submitQuizAttempt |
| LRN-MISSION-SUBMIT | تسليم إجابة مهمة | تجميع وظائف موجودة | learning:write | نعم | custom.server.ts |
| LRN-MISSION-GRADE | تقييم المهمة والحصول على ملاحظات | دالة الموقع | learning:write | نعم | evaluateMissionWithAI |
| LRN-MISSION-ANSWER | كشف الإجابة النموذجية للمهمة | دالة الموقع | learning:write | نعم | revealModelMissionAnswer |
| LRN-MISSION-SKIP | تخطي المهمة والمتابعة | دالة الموقع | learning:write | نعم | skipMissionServer |
| LRN-NATIVE-DONE | تأكيد إكمال درس الذكاء الاصطناعي | دالة الموقع | learning:write | نعم | completeNativeLesson |
| LRN-SCHEDULE | قراءة المراجعات المستحقة | دالة الموقع | learning:read | لا | getDueReviews |
| LRN-RECORDS | سرد سجلات المقررات | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | learning_command / records |
| LRN-DETAIL | تفاصيل سجل مقرر | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | learning_command / detail |
| LRN-EXPORT | تصدير السجل التعليمي | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | learning_command / export |
| LRN-REPORTS | قراءة تقارير التعلم | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | learning_reports / list |
| LRN-REPORT-MAKE | إنشاء تقرير تعلم | دالة الموقع | learning:write | نعم | createLearningReport |
| LRN-ANALYTICS | عرض إحصاءات التعلم الشخصية | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| LRN-START-WOW | تجربة توليد فكرة لمسار | دالة الموقع | learning:write | نعم | runWowPath |
| LRN-ASSET | فتح مرفق خاص بمنهج معتمد | خطوة في المتصفح | learning:read | لا | /my-learning |
| LRN-ACT-START | بدء نشاط منهج معتمد | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | curriculum_command / start |
| LRN-ACT-SUBMIT | تسليم نشاط منهج معتمد | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | curriculum_command / submit |
| LRN-ACT-DONE | إنهاء خطوة منهج معتمد | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | curriculum_command / complete |
| LRN-LAB | تشغيل معمل أو محاكاة داخل الدرس | خطوة في المتصفح | learning:read | لا | /my-learning |
| LRN-COURSE-PROGRESS | قراءة نسبة إنجاز المسار أو المقرر | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| LRN-CUR-JOURNEY | قراءة تقدم منهج معتمد بحسب النسخة | دالة الموقع | learning:read | لا | readCurriculumJourney |
| LRN-AC-CATALOGUE | قراءة الكتالوج الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | academic_catalogue |
| LRN-ACT-DRAFT | حفظ مسودة نشاط على الخادم | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | curriculum_command / save_draft |
| AC-STATUS | قراءة حالة الوصول والتقدم الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | academic_command / status |
| AC-LESSON | جلب الدرس المسموح الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | academic_command / lesson |
| AC-READ | تسجيل قراءة الدرس الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | academic_command / read |
| AC-QUIZ | إرسال الاختبار واستلام التصحيح الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | academic_command / quiz |
| AC-RESET | إعادة ضبط الاختبار الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | academic_command / reset_quiz |
| AC-PRACTICE | تسليم التطبيق العملي الأكاديمي | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | academic_command / practice |
| AC-FILE | تنزيل مرفق الدرس الأكاديمي | خطوة في المتصفح | learning:read | لا | /my-learning |
| TECH-STATUS | قراءة حالة الوصول والتقدم الفني | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | technical_command / status |
| TECH-LESSON | جلب الدرس المسموح الفني | أمر قاعدة البيانات بهوية المستخدم | learning:read | لا | technical_command / lesson |
| TECH-READ | تسجيل قراءة الدرس الفني | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | technical_command / read |
| TECH-QUIZ | إرسال الاختبار واستلام التصحيح الفني | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | technical_command / quiz |
| TECH-RESET | إعادة ضبط الاختبار الفني | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | technical_command / reset_quiz |
| TECH-PRACTICE | تسليم التطبيق العملي الفني | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | technical_command / practice |
| TECH-FILE | تنزيل مرفق الدرس الفني | خطوة في المتصفح | learning:read | لا | /my-learning |
| TECH-RESET-PRACTICE | إعادة فتح التطبيق العملي الفني | أمر قاعدة البيانات بهوية المستخدم | learning:write | نعم | technical_command / reset_practice |
| FAM-APPLY | طلب مراجعة أهلية ولي الأمر | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-PRIVACY | تأكيد سياسة خصوصية الأطفال | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-LIST | قراءة ملفات الأطفال | تجميع وظائف موجودة | family:read | لا | custom.server.ts |
| FAM-CREATE | إضافة طفل بموافقة موثقة | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-SELECT | اختيار الطفل الحالي | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-WITHDRAW | سحب موافقة الطفل | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-AI-ALLOW | منح موافقة استخدام مساعد الطفل | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-AI-STOP | سحب موافقة مساعد الطفل | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-LESSON | جلب مادة درس طفل | دالة خادم موجودة | family:read | لا | kids-lesson-content / lesson |
| FAM-VIDEO | إصدار رابط مشاهدة درس طفل | خطوة في المتصفح | family:read | لا | /kids/family |
| FAM-QUIZ | تصحيح إجابة نشاط طفل | دالة خادم موجودة | family:write | نعم | kids-lesson-content / quiz-check |
| FAM-HELP | طلب تلميح الدرس المعتمد | دالة خادم موجودة | family:write | نعم | kids-lesson-help |
| FAM-DONE | تأكيد إكمال خطوة طفل | تجميع وظائف موجودة | family:write | نعم | custom.server.ts |
| FAM-CONSENT-RECEIPTS | قراءة إيصالات موافقة الأسرة | تجميع وظائف موجودة | family:read | لا | custom.server.ts |
| PAY-OPTIONS | عرض منتجات الشراء المتاحة | تجميع وظائف موجودة | commerce:read | لا | custom.server.ts |
| PAY-MODE | معرفة بيئة عملية الدفع | تجميع وظائف موجودة | commerce:read | لا | custom.server.ts |
| PAY-CHECKOUT | إنشاء جلسة دفع Stripe | خطوة في المتصفح | commerce:read | لا | /account |
| PAY-PORTAL | فتح بوابة الفوترة | خطوة في المتصفح | commerce:read | لا | /account |
| PAY-SUBS | عرض مصادر اشتراكات الحساب | دالة الموقع | commerce:read | لا | getAccountSubscriptions |
| PAY-ACCESS | قراءة الحقوق التجارية الفعلية | أمر قاعدة البيانات بهوية المستخدم | commerce:read | لا | get_my_commercial_access |
| PAY-INV-LIST | عرض الدعوات الموجهة للحساب | دالة الموقع | commerce:read | لا | getCommercialInvitations |
| PAY-INV-ACCEPT | قبول دعوة تجارية للمنتج | دالة الموقع | commerce:write | نعم | acceptCommercialInvitation |
| PAY-RECEIPT-UP | إرفاق إيصال دفع يدوي | دالة الموقع | commerce:write | نعم | uploadCommerceReceipt |
| PAY-RECEIPT-READ | قراءة إيصال مؤهل للمراجعة | خطوة في المتصفح | commerce:read | لا | /account |
| PAY-RENEW-STATE | قراءة حالة تجديد الحملة | تجميع وظائف موجودة | commerce:read | لا | custom.server.ts |
| PAY-RENEW-CANCEL | إلغاء تجديد حملة | تجميع وظائف موجودة | commerce:write | نعم | custom.server.ts |
| PAY-FREE-STATE | قراءة نافذة وصول الحساب المجانية | أمر قاعدة البيانات بهوية المستخدم | commerce:read | لا | get_my_free_access |
| COM-OFFER-CATALOGUE | اقرأ كتالوج بناء العروض | دالة الموقع | admin:read | لا | commerceCommand / offer_catalogue |
| COM-SIMPLE-OFFER | إنشاء عرض مبسط | دالة الموقع | admin:write | نعم | commerceCommand / simple_offer |
| COM-SEND-OFFER-INVITATIONS | إعداد إرسال دعوات عرض | دالة الموقع | admin:write | نعم | commerceCommand / send_offer_invitations |
| COM-STATUS | قراءة حالة التجارة | دالة الموقع | commerce:read | لا | commerceCommand / status |
| COM-METHODS | عرض وسائل التحويل المتاحة | دالة الموقع | commerce:read | لا | commerceCommand / methods |
| COM-QUOTE | تسعير اشتراك أو تطبيق كود | دالة الموقع | commerce:read | لا | commerceCommand / quote |
| COM-ONE-TIME-QUOTE | تسعير شراء لمرة واحدة | دالة الموقع | commerce:read | لا | commerceCommand / one_time_quote |
| COM-CREATE-ONE-TIME-ORDER | إنشاء طلب دفع يدوي لمرة واحدة | دالة الموقع | commerce:write | نعم | commerceCommand / create_one_time_order |
| COM-CREATE-ORDER | إنشاء طلب اشتراك يدوي أو مجاني | دالة الموقع | commerce:write | نعم | commerceCommand / create_order |
| COM-MY-LIST | سرد مشترياتي اليدوية | دالة الموقع | commerce:read | لا | commerceCommand / my_list |
| COM-ORDER | قراءة تفاصيل طلبي | دالة الموقع | commerce:read | لا | commerceCommand / order |
| COM-EMAIL-CONFIRMATION | طلب رسالة تأكيد الدفع | دالة الموقع | admin:write | نعم | commerceCommand / email_confirmation |
| COM-CANCEL-ORDER | إلغاء طلب يدوي مؤهل | دالة الموقع | commerce:write | نعم | commerceCommand / cancel_order |
| COM-CONFIGURE-METHOD | تهيئة وسيلة دفع يدوي | دالة الموقع | admin:write | نعم | commerceCommand / configure_method |
| COM-CREATE-GROUP | إنشاء مجموعة مستفيدين | دالة الموقع | admin:write | نعم | commerceCommand / create_group |
| COM-PREVIEW-IMPORT | معاينة استيراد المستفيدين | دالة الموقع | admin:read | لا | commerceCommand / preview_import |
| COM-IMPORT | استيراد مستفيدين | دالة الموقع | admin:write | نعم | commerceCommand / import |
| COM-REVOKE-INVITATION | سحب دعوة | دالة الموقع | admin:write | نعم | commerceCommand / revoke_invitation |
| COM-OFFER-STATE | تمكين عرض أو إيقافه | دالة الموقع | admin:write | نعم | commerceCommand / offer_state |
| COM-RECONCILE-MAIL | تسوية نتيجة بريد غير مؤكدة | دالة الموقع | admin:write | نعم | commerceCommand / reconcile_mail |
| COM-MY-MAIL-PREFERENCES-GET | قراءة تفضيل بريد العروض | دالة الموقع | commerce:read | لا | commerceCommand / my_mail_preferences |
| COM-MY-MAIL-PREFERENCES-SET | تغيير تفضيل بريد العروض | دالة الموقع | commerce:write | نعم | commerceCommand / my_mail_preferences |
| COM-GROUP-STATE | تغيير حالة مجموعة | دالة الموقع | admin:write | نعم | commerceCommand / group_state |
| COM-REVIEW-INFO | طلب استكمال بيانات التحويل | دالة الموقع | admin:write | نعم | commerceCommand / review |
| COM-REVIEW-REJECT | رفض إثبات الدفع | دالة الموقع | admin:write | نعم | commerceCommand / review |
| COM-CONFIRM | تأكيد استلام تحويل وتوزيعه | دالة الموقع | admin:write | نعم | commerceCommand / confirm |
| COM-CREATE-OFFER | إنشاء عرض تسويقي مفصل | دالة الموقع | admin:write | نعم | commerceCommand / create_offer |
| COM-INVITATION | عرض دعوة برابطها | دالة الموقع | commerce:read | لا | commerceCommand / invitation |
| COM-ACCEPT | قبول دعوة عرض مرتبطة بالحساب | دالة الموقع | commerce:write | نعم | commerceCommand / accept |
| COM-GRANT | منح وصول لمستفيد | دالة الموقع | admin:write | نعم | commerceCommand / grant |
| COM-MANAGE-ACCESS-EXTEND | تمديد صلاحية حق قائم | دالة الموقع | admin:write | نعم | commerceCommand / manage_access |
| COM-MANAGE-ACCESS-REVOKE | سحب حق وصول قائم | دالة الموقع | admin:write | نعم | commerceCommand / manage_access |
| COM-ALLOCATE | تخصيص دفعة موجودة | دالة الموقع | admin:write | نعم | commerceCommand / allocate |
| COM-REFUND | تسجيل رد مالي يدوي | دالة الموقع | admin:write | نعم | commerceCommand / refund |
| COM-QUEUE | صف دعوات لإرسال البريد | دالة الموقع | admin:write | نعم | commerceCommand / queue |
| COM-MAIL-PREFERENCES | ضبط حظر بريد مستفيد | دالة الموقع | admin:write | نعم | commerceCommand / mail_preferences |
| COM-ADMIN-LIST | قراءة لوحة التجارة | دالة الموقع | admin:read | لا | commerceCommand / admin_list |
| AI-ENTITLE | فحص أهلية مساعد الدرس | دالة الموقع | learning:read | لا | getLessonAssistantAccess |
| AI-BALANCE | قراءة رصيد الأسئلة | دالة الموقع | learning:read | لا | getAssistantQuestionBalance |
| AI-NATIVE | سؤال مساعد دروس الذكاء الاصطناعي | دالة خادم موجودة | learning:write | نعم | assistant-runtime |
| AI-ACADEMIC | سؤال المساعد الأكاديمي | دالة الموقع | learning:write | نعم | askAcademicAssistant |
| AI-CARD | سؤال مساعد بطاقة فنية | دالة الموقع | learning:write | نعم | askCardAssistant |
| AI-KIDS | سؤال مساعد بطاقة طفل | دالة الموقع | family:write | نعم | askCardAssistant |
| AI-CURRIC | سؤال مساعد منهج مقبول | دالة الموقع | learning:write | نعم | askCurriculumAssistant |
| AI-LOCAL-HISTORY | استعادة حوار المساعد على الجهاز | خطوة في المتصفح | learning:read | لا | /my-learning |
| ADM-SUMMARY | ملخص الإدارة | دالة الموقع | admin:read | لا | getAdminOverview |
| ADM-ACTIVITY | قراءة آخر نشاط للمنصة | دالة الموقع | admin:read | لا | getAdminActivity |
| ADM-USERS | قائمة المستخدمين | دالة الموقع | admin:read | لا | listUsers |
| ADM-INSIGHTS | تحليلات الإدارة | دالة الموقع | admin:read | لا | getAdminInsights |
| ADM-PARENTS | قراءة طلبات أولياء الأمور | تجميع وظائف موجودة | admin:read | لا | custom.server.ts |
| ADM-PARENT-APPROVE | اعتماد ولي أمر | تجميع وظائف موجودة | admin:write | نعم | custom.server.ts |
| ADM-PARENT-REJECT | رفض طلب ولي أمر | تجميع وظائف موجودة | admin:write | نعم | custom.server.ts |
| ADM-COMMS | فحص جاهزية قنوات التواصل | دالة الموقع | admin:read | لا | getCommunicationsReadiness |
| ADM-PHONE | قراءة إعدادات إدارة الهاتف | دالة الموقع | admin:read | لا | getPhoneAdministration |
| ADM-PHONE-CONFIG | تغيير إعدادات التحقق الهاتفي | دالة الموقع | admin:write | نعم | configurePhoneAdministration |
| ADM-CONTACTS | متابعة طلبات التواصل والأتمتة | دالة الموقع | admin:read | لا | getContactAutomationAdministration |
| ADM-WITHDRAW | سحب طلب من المعالجة الآلية | دالة الموقع | admin:write | نعم | withdrawContactProcessing |
| ADM-MANUAL-CLOSE | إغلاق طلب تواصل يدويًا | دالة الموقع | admin:write | نعم | closeContactIntakeManually |
| ADM-FB-CONNECT | بدء ربط صفحة فيسبوك | خطوة في المتصفح | admin:read | لا | /admin |
| ADM-FB-LIST | قراءة الصفحة المؤهلة للربط | خطوة في المتصفح | admin:read | لا | /admin |
| ADM-FB-CONFIRM | تأكيد اختيار صفحة فيسبوك | خطوة في المتصفح | admin:read | لا | /admin |
| ADM-CUR-LIST | قراءة المناهج المقبولة وحالة إعدادها | دالة الموقع | admin:read | لا | curriculumAdmin / list |
| ADM-CUR-STAGE | إدخال حزمة منهج للمراجعة | دالة الموقع | admin:write | نعم | curriculumAdmin / stage |
| ADM-CUR-REVIEW | مراجعة حزمة منهج | دالة الموقع | admin:read | لا | curriculumAdmin / review |
| ADM-CUR-APPROVE | اعتماد إصدار المنهج | دالة الموقع | admin:write | نعم | curriculumAdmin / approve |
| ADM-CUR-UPLOAD | رفع أصل خاص للمنهج | تجميع وظائف موجودة | admin:write | نعم | custom.server.ts |
| ADM-PREP | فحص استعداد بطاقات المساعد | دالة الموقع | admin:read | لا | getNativePreparationCards |
| ADM-CARD-INDEX | فهرسة دفعة بطاقات | دالة الموقع | admin:write | نعم | indexCardAssistant |
| ADM-AC-INDEX | فهرسة دفعة أكاديمية | دالة الموقع | admin:write | نعم | indexAcademicAssistant |
| ADM-SEED-PREVIEW | معاينة تعبئة معرفة المساعد | دالة الموقع | admin:read | لا | previewAssistantSeed |
| ADM-SEED | تعبئة معرفة المساعد | دالة الموقع | admin:write | نعم | runAssistantSeed |
| ADM-GALLERY | معاينة صور الدروس | خطوة في المتصفح | admin:read | لا | /image-gallery |
| ADM-BUILD-LOG | عرض سجل البناء | خطوة في المتصفح | admin:read | لا | /build-logs |
| ADM-STATE | عرض حالة النظام | خطوة في المتصفح | admin:read | لا | /system-state |
| ADM-AI-CONSOLE | تشخيص المساعد من لوحة الإدارة | خطوة في المتصفح | admin:read | لا | /assistant-runtime |
| ADM-IMPORT-EXPORT | تجهيز كشوف المستفيدين وتصدير التقارير التجارية | خطوة في المتصفح | admin:read | لا | /admin |
| ADM-LISTROADMAPITEMS | سرد عناصر خطة العمل | دالة الموقع | admin:read | لا | listRoadmapItems |
| ADM-GETROADMAPITEM | قراءة عنصر من الخطة | دالة الموقع | admin:read | لا | getRoadmapItem |
| ADM-GETROADMAPPHASESTATS | قراءة إحصاءات مراحل الخطة | دالة الموقع | admin:read | لا | getRoadmapPhaseStats |
| ADM-CREATEROADMAPITEM | إضافة عنصر لخطة العمل | دالة الموقع | admin:write | نعم | createRoadmapItem |
| ADM-UPDATEROADMAPITEM | تعديل عنصر في الخطة | دالة الموقع | admin:write | نعم | updateRoadmapItem |
| ADM-DELETEROADMAPITEM | حذف عنصر من الخطة | دالة الموقع | admin:write | نعم | deleteRoadmapItem |
| ADM-LOGCOMPLETEDWORK | تسجيل عمل مكتمل | دالة الموقع | admin:write | نعم | logCompletedWork |
| ADM-GENERATEDNAREPORT | توليد تقرير تشخيص المنصة | دالة الموقع | admin:write | نعم | generateDnaReport |
| ADM-LISTDNAREPORTS | سرد تقارير التشخيص | دالة الموقع | admin:read | لا | listDnaReports |
| ADM-DOWNLOADDNAREPORT | قراءة تقرير تشخيص محفوظ | دالة الموقع | admin:read | لا | downloadDnaReport |
| ADM-DELETEDNAREPORT | حذف تقرير تشخيص | دالة الموقع | admin:write | نعم | deleteDnaReport |
| ADM-LIVE-LIST | سرد روابط عروض Stripe | دالة الموقع | admin:read | لا | liveOfferAdmin / list |
| ADM-LIVE-PROVISION | تسجيل نسخة ربط عرض | دالة الموقع | admin:write | نعم | liveOfferAdmin / provision |
| ADM-LIVE-ENABLE | تفعيل ربط عرض | دالة الموقع | admin:write | نعم | liveOfferAdmin / enable |
| ADM-LIVE-DISABLE | تعطيل ربط عرض | دالة الموقع | admin:write | نعم | liveOfferAdmin / disable |
| ADM-LIVE-RECONCILE | تسوية حجز عرض غير مدفوع | دالة الموقع | admin:write | نعم | liveOfferAdmin / reconcile |
| ADM-FREE-LIST | قراءة نوافذ الإتاحة | دالة الموقع | admin:read | لا | freeAccessCommand / list |
| ADM-FREE-CREATE | إنشاء فترة وصول مجاني | دالة الموقع | admin:write | نعم | freeAccessCommand / create |
| ADM-FREE-UPDATE | تغيير نافذة وصول مجاني | دالة الموقع | admin:write | نعم | freeAccessCommand / update |
| ADM-EMAIL-LIST | سرد منح الوصول بالبريد | دالة الموقع | admin:read | لا | emailAccessCommand / list |
| ADM-EMAIL-CREATE | إنشاء منحة وصول بالبريد | دالة الموقع | admin:write | نعم | emailAccessCommand / create |
| ADM-EMAIL-EXTEND | تمديد منحة بريدية | دالة الموقع | admin:write | نعم | emailAccessCommand / extend |
| ADM-EMAIL-REVOKE | سحب منحة بريدية | دالة الموقع | admin:write | نعم | emailAccessCommand / revoke |
| ADM-GETRAGIMPORTSTATUS | قراءة حالة استيراد الفهرس | دالة الموقع | admin:read | لا | getRagImportStatus |
| ADM-INITIALIZEORRESUMERAGIMPORT | تهيئة أو استئناف استيراد الفهرس | دالة الموقع | admin:write | نعم | initializeOrResumeRagImport |
| ADM-EXECUTENEXTRAGIMPORTBATCH | تنفيذ دفعة استيراد | دالة الموقع | admin:write | نعم | executeNextRagImportBatch |
| ADM-VALIDATERAGIMPORTSTAGING | فحص الفهرس المرحلي | دالة الموقع | admin:write | نعم | validateRagImportStaging |
| ADM-GETRAGIMPORTEVIDENCE | قراءة أدلة الاستيراد | دالة الموقع | admin:read | لا | getRagImportEvidence |
| ADM-ACTIVATEAUTHORIZEDRAGINDEXVERSION | تفعيل إصدار فهرس | دالة الموقع | admin:write | نعم | activateAuthorizedRagIndexVersion |
| ADM-ROLLBACKAUTHORIZEDRAGINDEXVERSION | التراجع عن تفعيل الفهرس | دالة الموقع | admin:write | نعم | rollbackAuthorizedRagIndexVersion |
| ADM-RAG-STATUS | حالة إصدار المعرفة الجاري | دالة الموقع | admin:read | لا | getCurrentRagRelease |
| ADM-RAG-INITIALIZE | تهيئة إصدار المعرفة الجاري | دالة الموقع | admin:write | نعم | runCurrentRagRelease / initialize |
| ADM-RAG-BATCH | تشغيل دفعة للإصدار الجاري | دالة الموقع | admin:write | نعم | runCurrentRagRelease / batch |
| ADM-RAG-ACTIVATE | تفعيل إصدار المعرفة الجاري | دالة الموقع | admin:write | نعم | runCurrentRagRelease / activate |
| ADM-RAG-ROLLBACK | استعادة إصدار المعرفة السابق | دالة الموقع | admin:write | نعم | runCurrentRagRelease / rollback |
| ADM-EMAIL-TEMPLATE | معاينة قالب بريد هوية | خطوة في المتصفح | admin:read | لا | /admin |
| ADM-VERIFY-CAPTCHA | التحقق المنفرد من إثبات Turnstile | خطوة في المتصفح | admin:read | لا | /admin |
| OPS-STRIPE-EVENT | استلام حدث Stripe وتحديث دورة الاشتراك | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-RISK | تطبيق تعليق مخاطر دفع | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-MAIL-AUTH | إرسال رسائل الهوية | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-WELCOME | تجهيز وإرسال ترحيب الحساب | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-MAIL-BILL | إرسال إشعارات اشتراك أو وصول ودفعات | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-MAIL-CONTACT | إرسال تأكيد تواصل ومتابعات | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-MAIL-RECEIPT | تسجيل نتيجة تسليم رسالة التواصل | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-RETENTION | تذكير ولي الأمر وتنفيذ احتفاظ الأطفال | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-RETENTION-RECEIPT | تثبيت نتيجة إشعار احتفاظ | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-ERASE | تنفيذ دورة حذف الحساب | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-FIN-PURGE | تنظيف البيانات المالية بعد انتهاء الاحتفاظ | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-WA | استقبال استفسار دعم عبر واتساب والرد | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-META | استقبال تعليقات ورسائل دعم Meta | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-SUP-MATCH | تسوية ردود الدعم وإشعارات الصدى | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-RAG-AUTO | فهرسة المصادر المقبولة تلقائيًا | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-SEO | فحص ظهور المناهج وتوليد خرائط الموقع | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-REVIEW | جدولة مراجعة تلقائية من الاختبار | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-MIRROR | مزامنة حالة التعلم وأحداثه | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-STREAK | تسجيل الزمن والنشاط وتحديث السلسلة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-ERR | تسجيل أخطاء العميل وتقارير المتصفح | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-QUOTA | حجز وتثبيت أو رد حصة سؤال | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-RECURRENT | تسوية التجديد وتعويض وقت الاشتراك | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-DISCOUNT | حجز واحتساب استخدام العرض | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-SYNC-AUTH | تهيئة بيانات التسجيل وموافقة رسائل العروض | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-ANALYTICS | إرسال قياسات الصفحة والتسجيل بحسب الموافقة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-HANDOFF | تسجيل إحالة محادثة دعم | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| OPS-ENROLL-OBSERVE | تسجيل دليل التحاق من حق قائم | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| EXT-ENT-SNAPSHOT | قراءة لقطة الاستحقاق المالي | دالة خادم موجودة | commerce:read | لا | billing-entitlement |
| EXT-ENT-EVAL | فحص استحقاق مورد بعينه | دالة خادم موجودة | commerce:read | لا | billing-entitlement |
| EXT-NOTICE-PREF-GET | قراءة اشتراك إشعارات الحملات | دالة الموقع | commerce:read | لا | accessNoticeCommand / preferences |
| EXT-NOTICE-PREF-SET | تغيير اشتراك إشعارات الحملات | دالة الموقع | commerce:write | نعم | accessNoticeCommand / preferences |
| EXT-NOTICE-STATUS | عرض حالة إشعار الوصول | دالة الموقع | admin:read | لا | accessNoticeCommand / status |
| EXT-NOTICE-QUEUE | جدولة إشعار كوبون عام | دالة الموقع | admin:write | نعم | accessNoticeCommand / queue_public_coupon |
| EXT-INV-PREVIEW | معاينة نص بريد دعوة | دالة الموقع | admin:read | لا | previewCommerceInvitation |
| EXT-INV-SEND | تشغيل دفعة إرسال دعوات | دالة الموقع | admin:write | نعم | dispatchCommerceInvitations |
| EXT-DIFFICULTY | تقييم صعوبة الدرس | خطوة في المتصفح | learning:read | لا | /my-learning |
| EXT-FURNITURE | حساب أبعاد أجزاء قطعة أثاث | تجميع وظائف موجودة | learning:read | لا | custom.server.ts |
| EXT-DRAFT | حفظ مسودة نشاط على الجهاز | خطوة في المتصفح | learning:read | لا | /my-learning |
| EXT-SUPPORT | طلب مساعدة عامة عبر القنوات | خطوة في المتصفح | platform:read | لا | /contact |
| EXT-EVENT-LOG | تسجيل بداية/نهاية مهمة محلية | خطوة في المتصفح | learning:read | لا | /my-learning |
| DB-GRANT-MONETARY-CREDIT | قيد ائتمان مالي | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-GRANT-AI-CREDIT | قيد ائتمان استخدام ذكاء اصطناعي | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-AUTHORIZE-REFUND | تسجيل تفويض استرداد بحسب سياسة الفوترة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-ADMIN-GRANT-AI-ASSISTANT-LIMIT | منح حد مساعد استثنائي | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-PUBLISH-CATALOGUE-VERSION | نشر نسخة كتالوج الفوترة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-PUBLISH-ADMIN-GRANT-POLICY-VERSION | نشر نسخة سياسة المنح | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-CREATE-ADMIN-ACCESS-COUPON | إنشاء كوبون وصول إداري ضمن مخطط الفوترة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-REDEEM-ADMIN-ACCESS-COUPON | استرداد كوبون الوصول بعقد الفوترة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-REVOKE-ADMIN-ACCESS-COUPON | إيقاف كوبون وصول إداري | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-REVOKE-ADMIN-ACCESS-GRANT | سحب منحة صادرة من سياسة الفوترة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-CANCEL-AT-PERIOD-END | تسجيل إلغاء اشتراك عند نهاية المدة | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-SET-COMMUNICATIONS-STARTS-PAUSED | إيقاف أو استئناف بدء أعمال التواصل | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-PRUNE-ASSISTANT-RESPONSE-CACHE | تنظيف ذاكرة إجابات المساعد | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
| DB-MARK-ROADMAP-DONE | تأشير عنصر خطة كمكتمل في SQL | داخلية — غير قابلة للاستدعاء | admin:read | لا | /admin |
