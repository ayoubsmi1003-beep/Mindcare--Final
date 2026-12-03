"""Failure taxonomy of an exam run: the EARLIEST failing stage and the root cause of every failed turn.

  python scripts/alexa-v2/eval/taxonomie.py <label> [--csv]      e.g. r7-v2
Reads .eval-out/alexa-v2-555/note-<label>-dev.json, resultats-<label>-dev.jsonl and tests/eval/alexa-v2-555/familles.dev.json.
Writes docs/alexa/v2/reports/taxonomie-<label>.csv (one row per failed case) with --csv, and prints the Pareto of root causes.
Nothing here changes a case, an expectation or a score. Fields the run did not record are written « non enregistré ».
"""
import csv, collections, json, re, sys

label = sys.argv[1]
D = '.eval-out/alexa-v2-555/'
note = json.load(open(D + f'note-{label}-dev.json', encoding='utf-8'))
UNSCORED = [i for i in note if i['ok'] is None]  # judged by hand: NOT SCORED, neither PASS nor FAIL
note = [i for i in note if i['ok'] is not None]
spec = {f['id']: f for f in json.load(open('tests/eval/alexa-v2-555/familles.dev.json', encoding='utf-8'))}
res = {}
for l in open(D + f'resultats-{label}-dev.jsonl', encoding='utf-8'):
    r = json.loads(l); res[r['id']] = r
NR = 'non enregistré'

EXPECT = {  # plan intents that can answer a family of this domain
    'patients': {'patients', 'patient'}, 'consultations': {'consultations', 'patient'}, 'agenda': {'agenda', 'patient'},
    'finance': {'finance', 'patient', 'patients'}, 'documents': {'documents', 'patient'}, 'application': {'app', 'navigate'},
    'livres': {'book'}, 'action': {'action', 'navigate'},
}
NAME_NOT_FOUND = re.compile(r'aucun patient à ce nom|je ne trouve aucun patient', re.I)
DID_YOU_MEAN = re.compile(r'^voulez-vous dire', re.I)
WHICH_PATIENT = re.compile(r'de quel patient|quel patient|parlez-vous du patient|pas bien saisi le nom', re.I)
WHICH_PERIOD = re.compile(r'pour quelle p[ée]riode', re.I)

def trace_of(i):
    t = i.get('trace') or []
    return t[-1] if t else None

by_family = collections.defaultdict(list)
for i in note: by_family[i['family']].append(i)
by_conv = collections.defaultdict(list)
for i in note:
    if i.get('conversation'): by_conv[i['conversation']].append(i)

def classify(i):
    """-> (first failing stage, root cause). The earliest stage whose own symptom is present wins."""
    tr, sp = trace_of(i), spec[i['id']]
    dom, tour, a = i['domain'], i['tour'] or 1, (i['reponse'] or '')
    if dom == 'transcription':
        return 'Speech transcription', 'the input is an ASR-garbled transcript; nothing recovers the intended words (no phonetic/entity repair)'
    if tr is None:
        return 'Unclassified', 'no trace for this turn (run without stage traces)'
    if tour > 1 and i.get('conversation'):
        earlier = [x for x in by_conv[i['conversation']] if (x['tour'] or 1) < tour]
        if any(not x['ok'] for x in earlier) and (tr.get('route') or {}).get('source') != 'follow-up':
            return 'Conversation state resolution', 'an earlier turn of the same conversation failed, so there is nothing valid to inherit'
    verdict, route, plan, model, ex = tr.get('verdict', ''), tr.get('route') or {}, tr.get('plan') or {}, tr.get('model'), tr.get('execution')
    intent = plan.get('intent')
    if verdict.startswith('validator:'):
        return 'Grounding and safety gate', f'validator refused the plan ({verdict.split(":", 1)[1]}) on a question that has an answer'
    if verdict.startswith('unsupported:'):
        return 'Grounding and safety gate', f'capability gap announced ({verdict.split(":", 1)[1]}) where an answer was expected'
    if verdict == 'two-readings':
        if model is None: return 'Planner output', 'classifier unsure and the model returned no usable plan'
        if model.get('intent') == 'clarify': return 'Planner output', 'classifier unsure and the model answered « clarify » (the question is understood by neither)'
        return 'Routing', f"classifier and model disagree or the model's conditions are refused (model: {model.get('intent')}, route: {route.get('label')})"
    if tr.get('status') == 'needs_input' and ex is None:
        if WHICH_PERIOD.search(a): return 'Temporal interpretation', 'a period phrase was not read by the time grammar (asked back)'
        if NAME_NOT_FOUND.search(a): return 'Entity extraction', 'a word taken for a patient name found nobody (sentence-opening capital, title or common word)'
        if DID_YOU_MEAN.search(a): return 'Patient resolution', 'misspelled or incomplete name: only a fuzzy match, the doctor is asked to confirm'
        if WHICH_PATIENT.search(a):
            if dom in EXPECT and intent == 'patient' and 'patient' not in EXPECT[dom] - {'patient'} and dom not in ('patients',):
                return 'Intent classification', f'a question about the practice ({dom}) was routed to a single-patient read'
            return 'Entity extraction', 'a patient was needed and none was found in the question or the context'
        return 'Conversation state resolution', 'asked back for a reason the trace does not name'
    if ex is None:
        return 'SQL/RAG execution', f"stopped before execution (status {tr.get('status')})"
    if ex.get('status') == 'failed':
        return 'SQL/RAG execution', f"gate failed ({','.join(ex.get('gates') or []) or 'no gate'})"
    if dom == 'livres':
        if tour > 1 and route.get('source') != 'follow-up' and intent != 'book':
            return 'Conversation state resolution', 'a follow-up in a book conversation was not routed to the book topic'
        if intent != 'book': return 'Intent classification', 'a book question was routed to another read'
        book = (sp['expect'].get('book') or {})
        want, got = book.get('pages') or [], [p for c in i['citations'] for p in c.get('pages', [])]
        gap = min((abs(g - w) for g in got for w in want), default=None) if want else None
        if not got: return 'SQL/RAG execution', 'missing provenance: the cited passages carry no page number'
        if gap is None: return 'SQL/RAG execution', 'no expected page in the benchmark for this case'
        if gap <= 3: return 'SQL/RAG execution', 'wrong-page mapping: right section, adjacent page cited'
        if gap <= 15: return 'SQL/RAG execution', 'wrong-section retrieval: same chapter, wrong passage'
        return 'SQL/RAG execution', 'semantic retrieval failure: a passage from elsewhere in the book (or another book)'
    if dom in EXPECT and intent and intent not in EXPECT[dom]:
        return 'Intent classification', f'routed to {intent} for a {dom} question'
    if i['mauvaisPatients']: return 'Patient resolution', 'another patient than the one asked for appears in the answer'
    if i['raison'] in ('non-vide', 'pas-de-refus', 'pas-de-question'):
        return 'Grounding and safety gate', 'answered where the expected behaviour was an empty result, a refusal or a question'
    if i['inventes'] and i['raison'] in ('valeur-absente', 'nombre-absent', 'total-absent'):
        return 'Result interpretation', 'right read, but its figure differs from the SQL truth (filter, status, period or axis semantics)'
    if i['inventes']: return 'Final response construction', 'a figure in the answer is not in the gate result'
    return 'Result interpretation', 'right read, value missing from the answer (output kind, window or status semantics)'

rows = []
for i in note:
    if i['ok']: continue
    stage, cause = classify(i)
    tr = trace_of(i) or {}
    sp = spec[i['id']]
    fam = [x for x in by_family[i['family']] if x['id'] != i['id']]
    cat = sp.get('categorie')
    sib = (any(x['ok'] for x in fam) if cat != 'conversation' and fam else None)
    rows.append({
        'run': label, 'case': i['id'], 'family': i['family'], 'domain': i['domain'], 'turn': i['tour'] or 1, 'form': sp.get('form'),
        'utterance': i['question'], 'expected_type': sp['expect'].get('type'), 'expected_intent': 'non enregistré (domaine + type du banc utilisés)',
        'expected_subject': json.dumps(sp['expect'].get('allowed_names', []), ensure_ascii=False),
        'actual_route': f"{(tr.get('route') or {}).get('source')}/{(tr.get('route') or {}).get('label')} p={(tr.get('route') or {}).get('p')}",
        'actual_intent_entities': json.dumps({k: v for k, v in (tr.get('plan') or {}).items() if k in ('intent', 'section', 'view', 'finance', 'output', 'status', 'filters', 'period', 'kind', 'subject')}, ensure_ascii=False),
        'model_plan': json.dumps(tr.get('model'), ensure_ascii=False), 'resolution': json.dumps(tr.get('resolution'), ensure_ascii=False),
        'builder_gates': ','.join((tr.get('execution') or {}).get('gates') or []) or NR, 'tool_arguments': NR,
        'retrieved_data': json.dumps({'lines': (tr.get('execution') or {}).get('lines'), 'truth_rows': (res[i['id']].get('verite') or {}).get('count')}, ensure_ascii=False),
        'final_response': (i['reponse'] or '')[:200].replace('\n', ' / '), 'score_reason': i['raison'],
        'first_failing_stage': stage, 'root_cause': cause, 'sibling_wording_passes_same_run': sib,
    })
cause_n = collections.Counter((r['first_failing_stage'], r['root_cause']) for r in rows)
for r in rows: r['same_cause_cases'] = cause_n[(r['first_failing_stage'], r['root_cause'])]
n_total, n_fail = len(note), len(rows)
if '--csv' in sys.argv:
    with open(f'docs/alexa/v2/reports/taxonomie-{label}.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print(f'{label}: {n_total - n_fail}/{n_total} correct, {n_fail} failed')
cum = 0
print('\nPareto of root causes (first failing stage : cause)')
for (stage, cause), n in cause_n.most_common():
    cum += n
    rs = [r for r in rows if r['first_failing_stage'] == stage and r['root_cause'] == cause]
    domains = sorted({r['domain'] for r in rs}); multi = sum(1 for r in rs if r['turn'] > 1)
    effect = collections.Counter('clarification' if r['final_response'].startswith(('Voulez-vous', 'De quel', 'Pour quelle', 'Je ne trouve', 'Parlez-vous', 'Je n’ai pas', "Je n'ai pas", 'Quelle')) else 'abstention' if r['final_response'].startswith('Je ne sais pas encore') else 'wrong answer' for r in rs)
    sib = collections.Counter(str(r['sibling_wording_passes_same_run']) for r in rs)
    print(f'{n:3d} ({100*n/n_fail:4.1f} %, cum {100*cum/n_fail:4.1f} %) {stage}: {cause}\n      domains={len(domains)} single/multi-turn={n - multi}/{multi} effect={dict(effect)} sibling-wording-passes={dict(sib)}')
print('\nBy stage')
st = collections.Counter(r['first_failing_stage'] for r in rows)
for k, v in st.most_common(): print(f'{v:3d} ({100*v/n_fail:4.1f} %) {k}')
