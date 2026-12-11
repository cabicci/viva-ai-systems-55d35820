"""Deterministic inventory mapping. Never scans/export-enables new operations.
The explicit bindings below are the reviewed allowlist, not an RPC proxy.
"""
import json, pathlib, re
root=pathlib.Path(__file__).resolve().parents[2]
inventory=json.loads((root/'docs/mcp/source-inventory.json').read_text(encoding='utf-8'))
bindings={}; loaders={}
def bind(ids, module, function, write=False, scope=None, **extra):
 for key in ids.split():
  if key in bindings: raise ValueError(key)
  s=scope or ('admin' if key.startswith('ADM-') else 'learning')+(':write' if write else ':read')
  bindings[key]=dict(type='native',target=function,scope=s,write=write,**extra)
  loaders[function]=module
def browser(ids,path,reason,scope='platform:read'):
 for key in ids.split(): bindings[key]=dict(type='browser',path=path,reason=reason,scope=scope,write=False)
def rpc(ids, function, scope, write=False, **extra):
 for key in ids.split(): bindings[key]=dict(type='rpc',target=function,scope=scope,write=write,**extra)

bind('PUB-OUTLINE','seo/outline-functions','fetchOutline',scope='platform:read')
bind('PUB-DIRECTORY','seo/outline-functions','fetchDirectory',scope='platform:read')
bind('PUB-CONTACT-STATE','contact-form.functions','getContactSubmissionState',scope='platform:read')
bind('AUTH-SESSION','learner-auth.functions','assertLearnerSession',scope='platform:read')
bind('AUTH-PHONE-STATE','communications/phone.functions','getAccountPhone',scope='platform:read')
bind('LRN-NATIVE','locale-lessons/read-learner-package.functions','readLearnerPackage')
bind('LRN-NATIVE-QUIZ','quiz-attempt.functions','submitQuizAttempt',True)
bind('LRN-MISSION-GRADE','mission-ai-evaluation.functions','evaluateMissionWithAI',True)
bind('LRN-MISSION-ANSWER','mission-ai-evaluation.functions','revealModelMissionAnswer',True)
bind('LRN-MISSION-SKIP','mission-skip.functions','skipMissionServer',True)
bind('LRN-NATIVE-DONE','learning/native-completion.functions','completeNativeLesson',True,owner=True)
bind('LRN-SCHEDULE','spaced-repetition.functions','getDueReviews')
bind('LRN-REPORT-MAKE','learning/reports.functions','createLearningReport',True)
bind('LRN-START-WOW','wow-experience.functions','runWowPath',True)
bind('LRN-CUR-JOURNEY','course-system/intake/functions','readCurriculumJourney',owner=True)
bind('LRN-POSITION-READ','course-system/intake/functions','curriculumPosition',owner=True,forced={'action':'position'})
bind('LRN-POSITION-SAVE','course-system/intake/functions','curriculumPosition',True,owner=True,forced={'action':'save_position'})
bind('PAY-SUBS','billing/subscription-display.functions','getAccountSubscriptions',scope='commerce:read',owner=True)
bind('PAY-INV-LIST','billing/commercial-invitations.functions','getCommercialInvitations',scope='commerce:read',owner=True)
bind('PAY-INV-ACCEPT','billing/commercial-invitations.functions','acceptCommercialInvitation',True,'commerce:write',owner=True)
bind('AI-ENTITLE','lesson-assistant-access.functions','getLessonAssistantAccess')
bind('AI-BALANCE','billing/question-balance.functions','getAssistantQuestionBalance',owner=True)
bind('AI-ACADEMIC','academic-education/assistant.functions','askAcademicAssistant',True,owner=True)
bind('AI-CARD','card-assistant/assistant.functions','askCardAssistant',True,owner=True)
bind('AI-KIDS','card-assistant/assistant.functions','askCardAssistant',True,'family:write',owner=True)
bind('AI-CURRIC','course-system/intake/functions','askCurriculumAssistant',True,owner=True)

native_admin={
'ADM-SUMMARY':('admin.functions','getAdminOverview'), 'ADM-ACTIVITY':('admin.functions','getAdminActivity'),
'ADM-USERS':('admin.functions','listUsers'),'ADM-INSIGHTS':('admin.functions','getAdminInsights'),
'ADM-COMMS':('communications/communications.functions','getCommunicationsReadiness'),
'ADM-PHONE':('communications/phone-admin.functions','getPhoneAdministration'),
'ADM-PHONE-CONFIG':('communications/phone-admin.functions','configurePhoneAdministration',True),
'ADM-CONTACTS':('contact-automation-admin.functions','getContactAutomationAdministration'),
'ADM-WITHDRAW':('contact-automation-admin.functions','withdrawContactProcessing',True),
'ADM-MANUAL-CLOSE':('contact-automation-admin.functions','closeContactIntakeManually',True),
'ADM-PREP':('native-assistant-preparation.functions','getNativePreparationCards'),
'ADM-CARD-INDEX':('card-assistant/assistant.functions','indexCardAssistant',True),
'ADM-AC-INDEX':('academic-education/assistant.functions','indexAcademicAssistant',True),
'ADM-SEED-PREVIEW':('assistant-seed.functions','previewAssistantSeed'),
'ADM-SEED':('assistant-seed.functions','runAssistantSeed',True),
'ADM-RAG-STATUS':('rag-current-release.functions','getCurrentRagRelease'),
}
for key, item in native_admin.items(): bind(key,*item)
for module, names in {
 'roadmap.functions':'listRoadmapItems getRoadmapItem getRoadmapPhaseStats createRoadmapItem updateRoadmapItem deleteRoadmapItem logCompletedWork',
 'dna-report.functions':'generateDnaReport listDnaReports downloadDnaReport deleteDnaReport',
 'rag-production-lifecycle.functions':'getRagImportStatus initializeOrResumeRagImport executeNextRagImportBatch validateRagImportStaging getRagImportEvidence activateAuthorizedRagIndexVersion rollbackAuthorizedRagIndexVersion'
}.items():
 for name in names.split(): bind('ADM-'+name.upper(),module,name,not name.startswith(('get','list','download')))
for key, action in {'LIST':'list','STAGE':'stage','REVIEW':'review','APPROVE':'approve'}.items():
 bind('ADM-CUR-'+key,'course-system/intake/functions','curriculumAdmin',action in ['stage','approve'],forced={'action':action})
for action in ['initialize','batch','activate','rollback']:
 bind('ADM-RAG-'+action.upper(),'rag-current-release.functions','runCurrentRagRelease',True,forced={'operation':action})
for action in ['list','provision','enable','disable','reconcile']:
 bind('ADM-LIVE-'+action.upper(),'billing/live/admin-offers.functions','liveOfferAdmin',action!='list',forced={'action':action})
for action in ['list','create','update']:
 bind('ADM-FREE-'+action.upper(),'commerce/free-access.functions','freeAccessCommand',action!='list',action=action,envelope=True)
for action in ['list','create','extend','revoke']:
 bind('ADM-EMAIL-'+action.upper(),'commerce/email-access.functions','emailAccessCommand',action!='list',action=action,envelope=True,owner=True)

# Separate a read from the mutating variant even when the native endpoint shares a name.
read_commerce={'offer_catalogue','status','methods','quote','one_time_quote','my_list','order','preview_import','my_mail_preferences','invitation','admin_list'}
self_commerce={'status','methods','quote','one_time_quote','create_one_time_order','create_order','my_list','order','cancel_order','invitation','accept','my_mail_preferences'}
for row in inventory:
 key=row['id']
 if not key.startswith('COM-'): continue
 action=key[4:].lower().replace('-','_'); forced={}
 if action.startswith('my_mail_preferences_'):
  write=action.endswith('_set'); action='my_mail_preferences'
  if not write: forced={}
 elif action.startswith('manage_access_'):
  forced={'operation':action.removeprefix('manage_access_')};action='manage_access';write=True
 elif action.startswith('review_'):
  forced={'status':'more_info' if action.endswith('_info') else 'rejected'};action='review';write=True
 else: write=action not in read_commerce
 bind(key,'commerce/commerce.functions','commerceCommand',write,('commerce' if action in self_commerce else 'admin')+(':write' if write else ':read'),action=action,envelope=True,forcedData=forced)
bind('EXT-INV-PREVIEW','commerce/commerce.functions','previewCommerceInvitation',scope='admin:read')
bind('EXT-INV-SEND','commerce/commerce.functions','dispatchCommerceInvitations',True,'admin:write')
for key, action, write in [('GET','preferences',False),('SET','preferences',True),('STATUS','status',False),('QUEUE','queue_public_coupon',True)]:
 bind('EXT-NOTICE-'+('PREF-'+key if key in ['GET','SET'] else key),'commerce/access-notice.functions','accessNoticeCommand',write,('admin' if key in ['STATUS','QUEUE'] else 'commerce')+(':write' if write else ':read'),action=action,envelope=True)

rpc('PUB-SUMMARY','curriculum_course_summary','platform:read',shape='summary')
rpc('LRN-AC-CATALOGUE','academic_catalogue','learning:read',shape='catalogue')
for key,action in {'CONTENTS':'lesson','ACT-START':'start','ACT-SUBMIT':'submit','ACT-DONE':'complete','ACT-DRAFT':'save_draft'}.items():
 rpc('LRN-'+key,'curriculum_command','learning:'+('read' if key=='CONTENTS' else 'write'),key!='CONTENTS',action=action,shape='curriculum')
for key,action in {'RECORDS':'records','DETAIL':'detail','EXPORT':'export','NOTE-READ':'note','NOTE-SAVE':'save_note'}.items():
 rpc('LRN-'+key,'learning_command','learning:'+('write' if key=='NOTE-SAVE' else 'read'),key=='NOTE-SAVE',action=action,shape='learning')
rpc('LRN-REPORTS','learning_reports','learning:read',action='list',shape='learning')
for prefix,function,shape in [('AC','academic_command','academic'),('TECH','technical_command','technical')]:
 for key,action in {'STATUS':'status','LESSON':'lesson','READ':'read','QUIZ':'quiz','RESET':'reset_quiz','PRACTICE':'practice'}.items():
  rpc(prefix+'-'+key,function,'learning:'+('read' if key in ['STATUS','LESSON'] else 'write'),key not in ['STATUS','LESSON'],action=action,shape=shape)
rpc('TECH-RESET-PRACTICE','technical_command','learning:write',True,action='reset_practice',shape='technical')

browser('AUTH-REGISTER AUTH-EMAIL','/signup','إثبات الهوية يتم من حسابك في المتصفح.')
browser('AUTH-LOGIN','/login','سجّل دخولك بالطريقة العادية؛ لا ترسل كلمة السر إلى المساعد.')
browser('AUTH-LOGOUT AUTH-RECOVER AUTH-PASSWORD AUTH-PHONE-SEND AUTH-PHONE-CHECK AUTH-DELETE','/account','خطوة شخصية تتطلب واجهة الحساب وإثبات الهوية.')
browser('AUTH-MFA-SET AUTH-MFA-CHECK','/admin','إثبات العامل الثاني يتم داخل الموقع.')
browser('PUB-CAT PUB-KCAT PUB-MATERIAL','/','استعرض الكتالوج والمواد العامة.')
browser('PUB-PRICE','/pricing','الأسعار ووسائل الدفع المتاحة في الصفحة الأصلية.')
browser('PUB-FREE PUB-LANG PUB-PRIV','/','الإعلان وإعدادات العرض والموافقة في الموقع.')
browser('PUB-CONTACT','/contact','طلب التواصل يمر بتحقق Turnstile وموافقتك في النموذج.')
browser('LRN-UNLOCK LRN-VIDEO-GRANT LRN-VIDEO-PLAY LRN-ASSET LRN-LAB AC-FILE TECH-FILE','/my-learning','افتح الدرس من رحلتك؛ صلاحية المادة والفيديو تُراجع في الصفحة ولا تُصدر روابط حماية للمساعد.','learning:read')
browser('FAM-APPLY FAM-PRIVACY FAM-CREATE FAM-SELECT FAM-WITHDRAW FAM-AI-ALLOW FAM-AI-STOP FAM-VIDEO','/kids/family','إجراءات ولي الأمر والموافقة الصريحة وتشغيل الفيديو تتم في واجهة الأسرة.','family:read')
browser('PAY-CHECKOUT PAY-PORTAL PAY-RECEIPT-UP PAY-RECEIPT-READ','/account','إتمام الدفع أو رفع/قراءة الإيصال يتم في صفحة الحساب المصرح بها؛ لا يثبت هذا الرابط استلام أموال.','commerce:read')
browser('ADM-CUR-UPLOAD','/admin/curricula','رفع الملفات يتم من واجهة استيراد المناهج مع فحص النوع والحجم.','admin:read')
browser('ADM-FB-CONNECT ADM-FB-LIST ADM-FB-CONFIRM','/admin','ربط صفحة فيسبوك يحتاج موافقة حساب المزود واختيار الصفحة.','admin:read')
browser('ADM-GALLERY','/image-gallery','معاينة مرئية لصور الدروس.','admin:read')
browser('ADM-BUILD-LOG','/build-logs','واجهة سجل البناء الأصلية.','admin:read')
browser('ADM-STATE','/system-state','واجهة حالة النظام الأصلية.','admin:read')
browser('ADM-AI-CONSOLE','/assistant-runtime','لوحة التشخيص الأصلية؛ استدعاء نموذج قد يستهلك رصيدًا.','admin:read')
browser('ADM-IMPORT-EXPORT','/admin','الاستيراد والمعاينة متاحان أيضًا عبر أدوات التجارة؛ تنزيل ملف التصدير في لوحة الإدارة.','admin:read')
browser('AI-LOCAL-HISTORY EXT-DRAFT EXT-EVENT-LOG','/my-learning','هذه البيانات موجودة على جهاز المتصفح؛ لا يمكن لسيرفر MCP اختلاقها أو قراءتها من جهاز آخر.','learning:read')
browser('EXT-SUPPORT','/contact','قنوات الدعم العامة من صفحة التواصل.')
browser('ADM-EMAIL-TEMPLATE ADM-VERIFY-CAPTCHA','/admin','معاينة بريد الهوية وإثبات المتصفح لا يمنحان حق إرسال بريد هوية أو تجاوز تحقق بشري.','admin:read')

def custom(ids,scope,write=False):
 for key in ids.split(): bindings[key]=dict(type='custom',scope=scope,write=write)
bindings.pop('PUB-CAT')
bind('PUB-CAT','seo/outline-functions','fetchDirectory',scope='platform:read')
bindings['PUB-KCAT']=dict(type='edge',target='kids-catalogue',scope='platform:read',write=False,forced={})
rpc('PUB-FREE','get_free_access_announcement','platform:read',shape='empty')
custom('PUB-PRICE','platform:read')
bindings.pop('PAY-RECEIPT-UP')
bind('PAY-RECEIPT-UP','commerce/commerce.functions','uploadCommerceReceipt',True,'commerce:write')
custom('ADM-CUR-UPLOAD','admin:write',True)
custom('LRN-HOME LRN-RIGHT LRN-ANALYTICS LRN-COURSE-PROGRESS LRN-NATIVE','learning:read')
custom('LRN-VISIT LRN-MISSION-SUBMIT','learning:write',True)
custom('FAM-LIST FAM-CONSENT-RECEIPTS','family:read')
custom('ADM-PARENTS','admin:read')
custom('ADM-PARENT-APPROVE ADM-PARENT-REJECT','admin:write',True)
custom('PAY-OPTIONS PAY-MODE PAY-RENEW-STATE','commerce:read')
custom('PAY-RENEW-CANCEL','commerce:write',True)
custom('EXT-FURNITURE','learning:read')
rpc('PAY-ACCESS','get_my_commercial_access','commerce:read',shape='empty')
rpc('PAY-FREE-STATE','get_my_free_access','commerce:read',shape='empty')
custom('FAM-DONE','family:write',True)
browser('EXT-DIFFICULTY','/my-learning','تقييم تجربة الطالب الشخصية يتم من نافذة صعوبة الدرس.','learning:read')
for ids,target,scope,write,forced in [
 ('FAM-LESSON','kids-lesson-content','family:read',False,{'action':'lesson'}),
 ('FAM-QUIZ','kids-lesson-content','family:write',True,{'action':'quiz-check'}),
 ('FAM-HELP','kids-lesson-help','family:write',True,{}),
 ('AI-NATIVE','assistant-runtime','learning:write',True,{}),
 ('EXT-ENT-SNAPSHOT','billing-entitlement','commerce:read',False,{}),
 ('EXT-ENT-EVAL','billing-entitlement','commerce:read',False,{}),
]: bindings[ids]=dict(type='edge',target=target,scope=scope,write=write,forced=forced)

# Internal primitives remain behind their original signatures/jobs. Their
# inventory entries are explanations, never tools claiming to execute an event.
for row in inventory:
 key=row['id']
 if key.startswith(('OPS-','DB-')) or key=='AUTH-DEVICE':
  bindings[key]=dict(type='internal',scope='admin:read',write=False,reason=row['readiness'],path='/admin')

out=[]
for row in inventory:
 b=bindings.get(row['id'],dict(type='pending',scope='learning:read',write=False))
 out.append(dict(id=row['id'],title=row['title'],description=row['behavior'],actor=row['actor'],**b))
(root/'src/lib/mcp/catalog.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
lines=['// Explicit server-only allowlist. Generated by scripts/mcp/generate-catalog.py.',
 'import type { NativeFunction } from "./native-transport.server";',
 'export const nativeLoaders: Record<string, () => Promise<NativeFunction>> = {']
for name,module in sorted(loaders.items()):
 if not re.search(r'export (?:const|async function) '+name+r'\b',(root/f'src/lib/{module}.ts').read_text(encoding='utf-8')):raise ValueError(name)
 lines.append(f'  {name}: async () => (await import("@/lib/{module}")).{name} as unknown as NativeFunction,')
lines.append('};')
(root/'src/lib/mcp/native-loaders.server.ts').write_text('\n'.join(lines)+'\n',encoding='utf-8')
print('Unmapped:',', '.join(r['id'] for r in out if r['type']=='pending'))
print('Counts:',{t:sum(x['type']==t for x in out) for t in set(x['type'] for x in out)})
