"""Generate the review table from the actual explicit runtime bindings."""
import json
from pathlib import Path
root = Path(__file__).resolve().parents[2]
rows = json.loads((root / 'src/lib/mcp/catalog.json').read_text(encoding='utf-8'))
mode = {'native':'دالة الموقع', 'rpc':'أمر قاعدة البيانات بهوية المستخدم', 'custom':'تجميع وظائف موجودة', 'edge':'دالة خادم موجودة', 'browser':'خطوة في المتصفح', 'internal':'داخلية — غير قابلة للاستدعاء'}
lines = ['# خريطة وظائف MCP', '', 'كل المعرّفات الأصلية محفوظة. خطوة المتصفح تعيد رابطًا ولا تنفّذ الإجراء. الوظائف الداخلية ليست أدوات تنفيذ. العمليات المباشرة تظل خاضعة لصلاحيات الموقع الأصلية. هذه خريطة الفرع وليست إثبات تفعيل على اللايف.', '', '| المعرّف | الوظيفة | طريقة التنفيذ | النطاق | يتطلب موافقة عملية | الربط |', '|---|---|---|---|---|---|']
for r in rows:
    target=r.get('target',r.get('path','custom.server.ts' if r['type']=='custom' else '—'))
    action=r.get('action') or r.get('forced',{}).get('action') or r.get('forced',{}).get('operation')
    if action: target += ' / ' + action
    values=[r['id'],r['title'],mode[r['type']],r['scope'],'نعم' if r['write'] else 'لا',target]
    lines.append('| ' + ' | '.join(str(v).replace('|',' / ').replace('\n',' ') for v in values) + ' |')
(root / 'docs/mcp/capabilities.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
