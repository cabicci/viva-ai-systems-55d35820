"""One-off: voice one sample lesson with the project's approved Egyptian voices."""
import os, json, base64, http.client, io, wave, sys
MODEL = 'gemini-3.8-flash-tts'
BASE = 'مصري قاهري طبيعي وبسيط، من غير نبرة نشرة أو تحويل الكلام للفصحى.'
ROLE = {'Charon': 'Calm, assured and friendly teacher, with a light smile.', 'Kore': 'Warm, lively and curious.'}
RULE = 'Speak only the passage as written. No intro, music or effects. This is one line of a short lesson dialogue: a friendly teacher (Charon) and a curious learner (Kore). Natural conversational pace, clear enough to learn from.'
LINES = [('Kore', 'هو الذكاء الاصطناعي بيرد عليّا إزاي؟ بيفهم زيّي؟', 'Genuinely curious, leaning in. Two short questions.'), ('Charon', 'تعالي نجرّب. كمّلي الجملة دي: صباح...', 'Friendly invitation. Say the last word slightly stretched and left hanging, waiting for her to finish.'), ('Kore', 'الخير!', 'Instant, bright, automatic reply. One word.'), ('Charon', 'شايفة؟ ما احتجتيش تفكري. الجملة دي عدّت عليكي كتير، فعرفتي الكلمة اللي جاية.', 'Smiling, he caught her. Clear and unhurried.'), ('Charon', 'الـ AI بيعمل حاجة شبه كده. اتدرّب على نصوص كتير جدًا، فبقى يتوقّع الكلمة الجاية، كلمة ورا كلمة.', 'Calm teacher. Small pause between the sentences. Emphasise the last phrase.'), ('Kore', 'يعني بيبقى عنده كلمة واحدة وخلاص؟', 'Curious, testing the idea.'), ('Charon', 'لأ، عنده احتمالات: الخير، النور، الفل. واللي يناسب الكلام اللي قبله، فرصته أكبر.', 'Clear. Count the three words one by one with a small gap between each.'), ('Charon', 'غيّري الكلام اللي قبله، والاحتمالات كلها بتتغيّر. مثلًا: روحت الفرن وجبت...', 'Playful. Leave the last word hanging, waiting for her.'), ('Kore', 'عيش!', 'Instant, bright, automatic reply. One word.'), ('Charon', 'عشان كده، كل ما توضّحي طلبك أكتر، توقّعه يبقى أقرب للي في دماغك.', 'This is the key lesson. Warm, certain, a little slower.'), ('Kore', 'طب وممكن يغلط؟', 'Suspicious, rising question.'), ('Charon', 'طبعًا. هو بيتوقّع الأقرب، مش بيتأكد إنه صح. فراجعي المهم بنفسك.', 'Honest and calm. Pause after the first word.'), ('Charon', 'جرّبي دلوقتي: اسأليه نفس السؤال مرتين. مرة مختصر، ومرة بالتفاصيل. وشوفي الفرق.', 'Encouraging, a small assignment. Clear gaps between the sentences.')]
CAP = 0.05  # USD
key = os.environ.pop('GEMINI_API_KEY'); spent = 0.0; log = []
os.makedirs('out', exist_ok=True)
for take in (1, 2):
    for n, (voice, text, cue) in enumerate(LINES, 1):
        if spent > CAP - 0.004: print('stop: cost cap'); break
        body = dict(model=MODEL, store=False, input=[dict(type='user_input', content=[dict(type='text', text=text,
            annotations=[dict(type='speech_metadata', style=' '.join((BASE, ROLE[voice], RULE, cue)))])])],
            response_format=dict(type='audio'), generation_config=dict(speech_config=[dict(voice=voice)]))
        c = http.client.HTTPSConnection('generativelanguage.googleapis.com', timeout=100)
        c.request('POST', '/v1beta/interactions', json.dumps(body).encode(), {'x-goog-api-key': key, 'Content-Type': 'application/json'})
        r = c.getresponse(); raw = r.read(8000000); c.close()
        if r.status != 200:
            msg = raw[:300].decode('utf8', 'replace').replace(key, '***'); log.append(dict(line=n, take=take, status=r.status, error=msg)); print('HTTP', r.status, n, take)
            if r.status in (400, 401, 403, 404, 429): break
            continue
        d = json.loads(raw); a = [x for s in d.get('steps', []) if s['type'] == 'model_output' for x in s['content'] if x['type'] == 'audio']
        u = d['usage']; cost = (u['total_input_tokens'] * .5 + u['total_output_tokens'] * 9) / 1e6; spent += cost
        if len(a) != 1: log.append(dict(line=n, take=take, error='no audio')); continue
        wav = base64.b64decode(a[0]['data']); w = wave.open(io.BytesIO(wav))
        open(f'out/{n}-{voice}-{take}.wav', 'wb').write(wav)
        log.append(dict(line=n, voice=voice, take=take, seconds=round(w.getnframes() / w.getframerate(), 2), usd=round(cost, 6))); print('ok', n, take)
    else: continue
    break
json.dump(dict(spentUSD=round(spent, 5), items=log), open('out/log.json', 'w'), ensure_ascii=False, indent=1)
