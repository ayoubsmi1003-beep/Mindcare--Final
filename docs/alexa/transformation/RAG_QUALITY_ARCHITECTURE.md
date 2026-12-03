# Book retrieval quality (e5-base and mmarco stay)

Related: ADR-053. Owner, 2026-12-01: books return the exact passages (title, page), no summary.

## 1. Today (S/H)

Lexical FTS ∪ e5 → RRF (`knowledge-adapter.ts`, `server/knowledge/recherche.ts`, `fusion-rang.ts`). e5 passages cut at
128 tokens (`embeddings-secondaires.ts:67`). mmarco off unless `KNOWLEDGE_RERANK=mmarco` (`knowledge-adapter.ts:259`):
8 candidates cut at **160 tokens**, rejected on 20 questions (R@1 50→30 %, `knowledge/recette-rerank-secondaire.json`).
Model: xlm-roberta, 514 positions. Page = the parent chunk's marker. `terms_en` unused by retrieval.
r7: 22/60 book turns; of 38 failures: adjacent/wrong page 14, far passage 11, same chapter 6, no page 7.

## 2. Pipeline (existing index)

1. **Query normaliser** (deterministic): accent folding for lexical search only; acronyms; FR→EN terms from
   `terminologie-bilingue.ts` into `terms_en`; drug linking.
2. **Candidates**: lexical ∪ e5 → RRF; book filter when the doctor names a book; diversity across books kept.
3. **Evidence windows** inside the top chunks: sentence split, windows of 1–3 sentences around hits.
4. **Page** = the page marker preceding the window's first sentence (`pages.ts`, `pages-unites.json`).
5. **Tables and criteria lists** detected and kept whole, marked "tableau".
6. **Truncation** flagged.

## 3. Evidence integrity (gate S4)

Quote = exact substring of the stored chunk. Page only from a marker, else "page non vérifiée". Quotes are not
translated. One source per quote. Three modes: **verbatim** (default, only release mode) · **grounded explanation**
(off; see §6) · **insufficient evidence** (said plainly; threshold calibrated on dev book turns: no key-term overlap
and low fusion score).

## 4. Follow-ups

`bookTopic` + previous evidence ids: new aspect ("et chez l'enfant ?"), item ("le deuxième critère"), page
("sur quelle page ?"), side-by-side comparison without synthesis.

## 5. Experiments

| WP | Question | Arms | Adopt if |
|---|---|---|---|
| E1 ◆ | how long are the chunks; retrieval-only baseline | read-only measure on `mindcare` (48 760 passages reported, to verify) | decides whether window-level indexing matters for recall or only for page |
| E3 ◆ | does mmarco help on windows | current head-160 · best window ≤160 · window ≤256 · window + adjacent sentence | MRR **and** R@1 improve on the dev book turns **and** on the 20 rejecting questions; p95 ≤ 3 s on the i7 |

## 6. Postponed

LLM explanations (need per-sentence window citation, number/drug/negation/criterion agreement and human review of 40
outputs — token overlap alone does not prove a medical claim). Window-level e5 index. STRUCT-V2 re-chunking
(14–41 h indexing).

## 7. Metrics (separate)

Recall@5, Recall@10, Precision@5, MRR, reranker delta, passage correctness, quote fidelity, page accuracy, table
accuracy, follow-up retrieval accuracy, unsupported-answer rate.
