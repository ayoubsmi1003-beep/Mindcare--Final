"""Deep analyses of an exam run (Phase 5): wording sensitivity, multi-turn state, RAG failure split.   python scripts/alexa-v2/eval/audit-analyses.py r7-v2"""
import collections, json, re, sys
label = sys.argv[1]
D = '.eval-out/alexa-v2-555/'
note = json.load(open(D + f'note-{label}-dev.json', encoding='utf-8'))
unscored = [i for i in note if i['ok'] is None]
note = [i for i in note if i['ok'] is not None]  # manual-judgement cases are NOT SCORED: neither PASS nor FAIL
print(f'(not scored, manual judgement: {len(unscored)})')
spec = {f['id']: f for f in json.load(open('tests/eval/alexa-v2-555/familles.dev.json', encoding='utf-8'))}
tr = lambda i: ((i.get('trace') or [None])[-1])

# A. wording sensitivity: a family is the same request said in several ways
fam = collections.defaultdict(list)
for i in note:
    if spec[i['id']].get('categorie') != 'conversation': fam[i['family']].append(i)
kinds = collections.Counter(); fails = collections.Counter(); total = collections.Counter()
for f, xs in fam.items():
    ok = sum(x['ok'] for x in xs)
    k = 'all wordings pass' if ok == len(xs) else 'all wordings fail' if ok == 0 else 'mixed (wording-sensitive)'
    kinds[k] += 1; fails[k] += len(xs) - ok; total[k] += len(xs)
print('A. single-turn families (the same request, several wordings)')
for k in ('all wordings pass', 'mixed (wording-sensitive)', 'all wordings fail'): print(f'   {k:28s} families={kinds[k]:3d}  turns={total[k]:3d}  failed turns={fails[k]:3d}')
nf = sum(fails.values())
print(f"   => {100*fails['all wordings fail']/nf:.0f} % of single-turn failures sit in families where NO wording works (read/capability/semantics), {100*fails['mixed (wording-sensitive)']/nf:.0f} % in families where some wording works (understanding generalisation)")

# B. multi-turn
conv = collections.defaultdict(list)
for i in note:
    if spec[i['id']].get('categorie') == 'conversation': conv[i['conversation']].append(i)
t1ok = [c for c in conv.values() if sorted(c, key=lambda x: x['tour'])[0]['ok']]
stat = collections.Counter()
src = collections.Counter()
for c in conv.values():
    c = sorted(c, key=lambda x: x['tour']); prev_ok = True
    for x in c[1:]:
        key = 'T1 ok' if c[0]['ok'] else 'T1 failed'
        stat[(key, x['ok'])] += 1
        t = tr(x) or {}
        src[((t.get('route') or {}).get('source'), x['ok'])] += 1
print('\nB. multi-turn conversations:', len(conv), 'conversations,', sum(len(c) for c in conv.values()), 'turns')
print('   conversations whose first turn passes:', len(t1ok), 'of', len(conv))
for key in ('T1 ok', 'T1 failed'):
    n = stat[(key, True)] + stat[(key, False)]
    print(f'   follow-up turns when {key:9s}: {stat[(key, True)]}/{n} pass')
print('   follow-up turns by how the turn was read:', {f'{s}/{"ok" if o else "ko"}': n for (s, o), n in sorted(src.items(), key=lambda x: str(x))})
patient_scope = collections.Counter()
for c in conv.values():
    for x in sorted(c, key=lambda y: y['tour'])[1:]:
        t = tr(x) or {}; p = t.get('plan') or {}
        patient_scope[((p.get('subject') or {}).get('ref'), x['ok'])] += 1
print('   follow-up subject kind (plan.subject.ref) / pass:', dict(patient_scope))

# C. RAG
liv = [i for i in note if i['domain'] == 'livres']
def garbled(text):
    words = re.findall(r"[A-Za-zÀ-ÿ0-9']+", text);
    if len(words) < 12: return False
    rep = sum(1 for a, b in zip(words, words[1:]) if a == b); short = sum(1 for w in words if len(w) <= 2)
    return rep >= 2 or short / len(words) > 0.38
split = collections.Counter(); garb = 0; first_page = 0
for i in liv:
    book = (spec[i['id']]['expect'].get('book') or {}); want = book.get('pages') or []
    got = [p for c in i['citations'] for p in c.get('pages', [])]
    gap = min((abs(g - w) for g in got for w in want), default=None) if want and got else None
    kind = 'pass' if i['ok'] else 'missing provenance (no page)' if not got else 'adjacent page (<=3)' if gap is not None and gap <= 3 else 'same chapter (<=15)' if gap is not None and gap <= 15 else 'far / other book'
    split[('follow-up' if (i['tour'] or 1) > 1 else 'single', kind)] += 1
    if garbled((i['reponse'] or '')[:600]): garb += 1
print('\nC. books (RAG):', len(liv), 'turns,', sum(i['ok'] for i in liv), 'pass')
for (t, k), n in sorted(split.items()): print(f'   {t:9s} {k:30s} {n}')
print(f'   answers whose passage text looks garbled (table/PDF extraction, repeated or very short tokens): {garb} of {len(liv)}')
