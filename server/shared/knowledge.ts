const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'yours', 'with', 'this', 'that', 'these', 'those',
  'from', 'have', 'has', 'had', 'what', 'when', 'where', 'which', 'who', 'whom', 'why', 'how', 'does', 'did',
  'can', 'could', 'should', 'would', 'will', 'just', 'about', 'into', 'over', 'after', 'before', 'been',
  'they', 'them', 'their', 'there', 'here', 'our', 'ours', 'its', 'was', 'were', 'is', 'be', 'of', 'to', 'in',
  'on', 'at', 'as', 'by', 'or', 'if', 'do', 'an', 'we', 'us', 'my', 'me', 'he', 'she', 'his', 'her', 'so', 'up',
  'out', 'off', 'than', 'then', 'too', 'very', 'also', 'any', 'all', 'some', 'more', 'most', 'much', 'many',
  'one', 'two', 'get', 'got', 'need', 'want', 'please', 'thanks', 'thank', 'hello', 'hey', 'tell', 'know',
  'would', 'like', 'make', 'made', 'use', 'used', 'using', 'available', 'question', 'questions',
]);

// 2026.12.02 audit (R18): words shorter than three characters are dropped, except a one- or two-digit number straight
// after "size" or "UK", so "Do you have a size 8?" searches for the 8 and not only for "size".
export function keywords(text, limit = 8) {
  const matches = String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  const counts = new Map();
  let previous = '';
  for (const word of matches) {
    const sizeFigure = /^\d{1,2}$/.test(word) && /^(?:size|sizes|uk)$/.test(previous);
    previous = word;
    if ((word.length < 3 && !sizeFigure) || STOPWORDS.has(word)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([word]) => word);
}

export function chunkText(text, { maxChars = 1200, overlap = 160, maxChunks = 400 } = {}) {
  const clean = String(text || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return [];

  const chunks = [];
  let cursor = 0;
  // Bounded windows also handle documents with no paragraph/sentence breaks.
  while (cursor < clean.length) {
    let end = Math.min(cursor + maxChars, clean.length);
    if (end < clean.length) {
      const boundary = clean.lastIndexOf(' ', end);
      if (boundary > cursor + maxChars / 2) end = boundary;
    }
    const value = clean.slice(cursor, end).trim();
    if (value) chunks.push(value);
    cursor = end;
  }
  if (chunks.length > maxChunks) throw new Error('This source has too many sections. Split it into smaller documents.');
  return chunks.map((chunk, index) => index === 0 ? chunk : chunks[index - 1].slice(-overlap) + '\n\n' + chunk);
}

export function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

// Build five audit (I-5): the same output as the regular-expression chain this replaced, byte for byte, in linear time.
// The old lazy patterns (<head[\s\S]*?</head>, <[^>]+>, <a[^>]*href...) rescanned to the end of the text from every
// unclosed opening, so hostile or broken markup took seconds. Each pass below finds an opening, then its closing with a
// forward search; when there is no closing no later opening can match either, so the pass stops. A link tag longer
// than LINK_TAG_LIMIT characters before its first '>' is skipped (real pages never come close).
const LINK_TAG_LIMIT = 4000;
function removeBlocks(text, open, close) {
  const opener = new RegExp(open, 'gi'), closer = new RegExp(close, 'gi');
  let out = '', from = 0;
  for (;;) {
    opener.lastIndex = from;
    const found = opener.exec(text);
    if (!found) break;
    closer.lastIndex = found.index + found[0].length;
    const end = closer.exec(text);
    if (!end) break;
    out += text.slice(from, found.index) + ' ';
    from = end.index + end[0].length;
  }
  return out + text.slice(from);
}
function replaceTags(text) {
  // /<[^>]+>/g -> ' '
  let out = '', from = 0, at = 0;
  for (;;) {
    const lt = text.indexOf('<', at);
    if (lt < 0) break;
    const gt = text.indexOf('>', lt + 1);
    if (gt < 0) break;
    if (gt === lt + 1) { at = lt + 1; continue; }
    out += text.slice(from, lt) + ' ';
    from = at = gt + 1;
  }
  return out + text.slice(from);
}
export function stripHtml(html, baseUrl) {
  let body = String(html || '');
  let title = '';
  const titleStart = /<title/i.exec(body);
  if (titleStart) {
    const gt = body.indexOf('>', titleStart.index);
    if (gt >= 0) {
      const closer = /<\/title>/gi;
      closer.lastIndex = gt + 1;
      const end = closer.exec(body);
      if (end) title = decodeEntities(body.slice(gt + 1, end.index)).replace(/\s+/g, ' ').trim();
    }
  }

  for (const [open, close] of [['<head\\b', '<\\/head>'], ['<script', '<\\/script>'], ['<style', '<\\/style>'], ['<noscript', '<\\/noscript>'], ['<svg', '<\\/svg>'], ['<nav', '<\\/nav>'], ['<header', '<\\/header>'], ['<footer', '<\\/footer>'], ['<!--', '-->']])
    body = removeBlocks(body, open, close);

  const links = [];
  const linkStart = /<a\b/gi, linkTag = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>/iy;
  for (let at = 0; ;) {
    linkStart.lastIndex = at;
    const found = linkStart.exec(body);
    if (!found) break;
    const gt = body.indexOf('>', found.index);
    if (gt < 0) break;
    if (gt - found.index > LINK_TAG_LIMIT) { at = found.index + 1; continue; }
    linkTag.lastIndex = found.index;
    const match = linkTag.exec(body);
    if (!match) { at = found.index + 1; continue; }
    try {
      links.push(new URL(match[1], baseUrl).toString());
    } catch {
      // ignore malformed links
    }
    at = found.index + match[0].length;
  }

  const text = decodeEntities(
    replaceTags(body.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\s*\/?>/gi, '\n'))
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text, links };
}

export function isPublicHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || '').trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('.')) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return false;
  }
  return true;
}

export async function fetchApprovedPage(_raw) {
  // Fail closed: the sandbox cannot pin a validated DNS result to fetch's TLS connection.
  // Keep this exported for old callers, but never perform a server-side URL request.
  throw new Error('Automatic website fetching is disabled. Paste the page content with its source URL instead.');
}
export async function crawlSite(startUrl, _maxPages) {
  return [await fetchApprovedPage(startUrl)];
}

// Legacy HTML uploads are rendered as readable text without changing their approval or ownership.
export function readableChunks(chunks){
 return chunks.map(chunk=>{
  const raw=String(chunk.content||'');
  if(!/<!doctype html|<\/?(?:html|head|body|style|p|div|h[1-6]|br|li|b)\b/i.test(raw))return chunk;
  const content=stripHtml(raw,'').text;
  return {...chunk,content,search_text:content.toLowerCase()};
 });
}

// Models select server-owned passages by ID; generated quote text is never needed.
export function evidencePassages(chunks,{includeWrappedText=false}={}){
 const passages=[];
 const questionLine=text=>/^(?:q(?:uestion)?:\s*|(?:can|do|does|what|how|when|where|who|which|why|is|are|will|would|should)\b).{0,220}\?$/i.test(text.trim());
 for(const chunk of chunks){
  const text=String(chunk.content||'');
  const lines=[...text.matchAll(/[^\n]+/g)].filter(match=>match[0].trim());
  const seen=new Set();let count=0;
  for(let index=0;index<lines.length&&count<(includeWrappedText?80:40);index++){
   const line=lines[index];
   if(questionLine(line[0]))continue;
    const choices=[line[0].trim()];
    if(lines[index+1]&&line[0].length<80&&!questionLine(lines[index+1][0]))choices.push(text.slice(line.index,lines[index+1].index+lines[index+1][0].length).trim());
    if(includeWrappedText&&line[0].length>=45&&!/[.!?]$/.test(line[0].trim())&&!cataloguePriceRow(line[0])){
     for(let next=index+1;next<Math.min(lines.length,index+4);next++){
      const previous=lines[next-1],continuation=lines[next];
      if(continuation.index!==previous.index+previous[0].length+1||questionLine(continuation[0])||cataloguePriceRow(continuation[0])||/^\s*-- \d+ of \d+ --\s*$/.test(continuation[0]))break;
      if(/[.!?]$/.test(continuation[0].trim())){choices.push(text.slice(line.index,continuation.index+continuation[0].length).trim());break;}
     }
    }
    for(const quote of choices){if(quote.length<8||quote.length>800||seen.has(quote))continue;seen.add(quote);passages.push({excerpt_id:'passage_'+passages.length,chunk_id:chunk.id,quote,...(index>0&&questionLine(lines[index-1][0])?{question:lines[index-1][0].trim()}: {})});count++;}
  }
  if(text.length>=8&&text.length<=800&&!seen.has(text)&&!lines.some(line=>questionLine(line[0])))passages.push({excerpt_id:'passage_'+passages.length,chunk_id:chunk.id,quote:text});
 }
 return passages;
}

const serviceSignals=[
 /\b(?:appointments?|consultations?|sessions?|meetings?|demonstrations?|tours?)\b/gi,
 /\b(?:sales|sell|stock|designer|collections?|catalogue|products?|purchase|buy|shop)\b/gi,
 /\b(?:alterations?|fittings?|repairs?|maintenance|installation|servicing|adjustments?|support)\b/gi,
 /\b(?:advice|assessments?|training|coaching|planning|design services|assistance)\b/gi,
];
const activeOffer=/\b(?:offers?|provides?|speciali[sz]es?|includes?|available|appointments? (?:are|last)|can (?:help|arrange)|dedicated|complimentary)\b/gi;
const cataloguePriceRow=(line:string)=>/^[^\n£€$]{3,155}\s[-–—|]\s[^\n£€$]{2,90}\s[£€$]\s*\d[\d,]*(?:\.\d+)?\s*$/.test(line.trim());

function overviewScore(text:string){
 const topics=serviceSignals.map(signal=>Math.min(3,[...text.matchAll(signal)].length));
 const offers=Math.min(4,[...text.matchAll(activeOffer)].length);
 const prices=(text.match(/[£€$]\s*\d/g)||[]).length;
 return topics.reduce((total,hits)=>total+(hits?hits+2:0),0)+offers*2-Math.min(prices,10)*2;
}

export function rankOverviewChunks(chunks,limit=8){
 return chunks.map(chunk=>({chunk,score:overviewScore(String(chunk.content||''))})).sort((a,b)=>b.score-a.score).slice(0,limit).map(({chunk})=>chunk);
}

export function alternateKnowledgeQuery(question:string){
 const groups:[RegExp,string][]=[
  [/\b(?:cost|prices?|fees?|charges?|how much|rates?)\b/i,'pricing prices costs fees charges tariffs'],
  [/\b(?:refund|return|send (?:it|this) back|money back)\b/i,'returns refunds cancellation policy'],
  [/\b(?:where|address|find you|get there|directions|park(?:ing)?)\b/i,'location address directions parking travel'],
  [/\b(?:open(?:ing)?|close|closing|hours|when can i visit)\b/i,'opening hours visiting times closed'],
  [/\b(?:book|booking|reserve|appointment|consultation|schedule)\b/i,'appointments booking consultations reservations scheduling'],
  [/\b(?:change|reschedule|move|rearrange)\b/i,'changes amendments rescheduling rearrangements'],
  [/\b(?:delivery|shipping|postage|dispatch|arriv(?:e|al))\b/i,'delivery shipping dispatch timescales'],
  [/\b(?:accessible|accessibility|wheelchair|step.free|hearing|mobility)\b/i,'accessibility wheelchair ramp access adjustments'],
  [/\b(?:alterations?|tailoring|hemming|bustles?)\b/i,'alterations tailoring hemming bustles adjustments'],
 ];
 return groups.filter(([pattern])=>pattern.test(question)).map(([,terms])=>terms).join(' ');
}

export function customerEvidencePassages(chunks,question:string,overview:boolean){
 const passages=evidencePassages(chunks,{includeWrappedText:true});
 const priced=passages.filter(p=>cataloguePriceRow(p.quote));
 // Distinguish a named item from adjacent catalogue rows that share the same brand.
 const terms=keywords(question,16).filter(term=>!/^(?:about|item|items|dress|dresses|gown|gowns|product|products|prices?|pricing|costs?|designers?|website|interested|talk|show|sell|selling|offer|offers|stock|listed)$/.test(term));
 const rows=new Map(priced.map(p=>[p.quote,new Set(p.quote.split(/[£€$]/,1)[0].toLowerCase().match(/[a-z0-9]+/g)||[])]));
 const occurrence=new Map(terms.map(term=>[term,[...rows.values()].filter(words=>words.has(term)).length]));
 const matches=[...rows].map(([quote,words])=>({quote,score:terms.reduce((score,term)=>score+(words.has(term)?1/(occurrence.get(term)||1):0),0),unique:terms.some(term=>words.has(term)&&occurrence.get(term)===1)})).sort((a,b)=>b.score-a.score);
 const item=!overview&&matches[0]?.unique&&matches[0].score>(matches[1]?.score||0)?matches[0].quote:'';
 if(item){
  const selected=priced.find(p=>p.quote===item);
  return [selected,...passages.filter(p=>p!==selected&&!p.quote.split('\n').some(cataloguePriceRow)).slice(0,48)];
 }
 if(!overview){
  const rankingTerms=keywords(question,12);
  const scores=passages.map((p,index)=>{
   const text=(p.quote+' '+(p.question||'')).toLowerCase();
   const matched=rankingTerms.filter(term=>text.includes(term));
   return {p,index,score:matched.reduce((score,term)=>score+1+term.length/10,0)*3+(/[.!]$/.test(p.quote)?1:0)+(p.quote.includes('\n')?1:0)};
  });
  return scores.sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,60).map(({p})=>p);
 }
 const byChunk=new Map();
 for(const p of passages){
  if(p.quote.split('\n').some(cataloguePriceRow))continue;
  const score=overviewScore(p.quote)+(/^[A-Z].*[.!]$/s.test(p.quote)?2:0);
  if(score<=0)continue;
  if(!byChunk.has(p.chunk_id))byChunk.set(p.chunk_id,[]);
  byChunk.get(p.chunk_id).push({p,score});
 }
 const relevant=[...byChunk.values()].flatMap(group=>group.sort((a,b)=>b.score-a.score).slice(0,5)).map(({p})=>p);
 return relevant.length?relevant:passages.slice(0,36);
}

export function rankChunks(chunks, query, limit = 6) {
  const terms = keywords(query, 10);
  if (!terms.length || !chunks.length) return [];
  const scored = [];
  for (const chunk of chunks) {
    const haystack = String(chunk.search_text || chunk.content || '').toLowerCase();
    const title = String(chunk.source_title || '').toLowerCase();
    let score = 0;
    for (const term of terms) {
      const hits = haystack.split(term).length - 1;
      if (hits > 0) score += 1 + Math.log(1 + hits);
      if (title.includes(term)) score += 0.7;
    }
    if (score > 0) scored.push({ chunk, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.chunk);
}

// A keyword miss is not evidence that approved knowledge cannot answer a question.
// Give the evidence selector bounded source samples for paraphrases such as "what do you do?".
export function retrieveChunks(chunks,query,limit=6){
 const ranked=rankChunks(chunks,query,limit);
 if(ranked.length)return ranked;
 const selected=[],bySource=new Map();
 for(const chunk of chunks){const count=bySource.get(chunk.source_id)||0;if(count>=2)continue;selected.push(chunk);bySource.set(chunk.source_id,count+1);if(selected.length>=limit)break;}
 return selected;
}

export function buildContext(chunks, maxChars = 7000) {
  const parts = [];
  let total = 0;
  for (const chunk of chunks) {
    const block = `[${chunk.source_title || 'Knowledge'}]\n${chunk.content}`;
    if (total + block.length > maxChars) break;
    parts.push(block);
    total += block.length;
  }
  return parts.join('\n\n---\n\n');
}

// chunks: optional ready-made chunks, used by spreadsheet and CSV imports so each row stays whole in one chunk.
// Spec v3.1 UP-01c/d (background uploads): activate:false leaves the source in 'processing' (never used by the assistant)
// so every source from one upload goes live together through activateSources; writeBatch(source, run) wraps each
// batch of 100 chunks (the worker holds a short per-source lock there) and onBatch reports progress.
export async function indexKnowledge(base44, workspace, { title, type, text, sourceUrl = '', fileUri = '', fileName = '', pageUrls = [], chunks: provided = null }, { activate = true, writeBatch = null, onBatch = null, onCreated = null, review = false, provenance = null }: any = {}) {
  const chunks = Array.isArray(provided) ? provided.map((chunk) => String(chunk || '').trim()).filter(Boolean) : chunkText(text);
  const source = await base44.asServiceRole.entities.KnowledgeSource.create({
    workspace_id: workspace.id,
    owner_email: workspace.owner_email || '',
    title,
    type,
    source_url: sourceUrl,
    file_uri: fileUri,
    file_name: fileName,
    page_urls: pageUrls,
    status: chunks.length ? 'processing' : 'failed',
    approved: false,
    archived: false,
    error_message: chunks.length ? '' : 'No readable text was found in this source.',
    char_count: String(text || '').length,
    chunk_count: chunks.length,
    ...(provenance ? { provenance } : {}),
  });

  // The worker records the new source in its checkpoint before any chunk is written, so a crash never orphans it.
  await onCreated?.(source);

  const records = chunks.map((content, position) => ({
    workspace_id: workspace.id,
    source_id: source.id,
    source_title: title,
    owner_email: workspace.owner_email || '',
    content,
    search_text: content.toLowerCase(),
    position,
  }));

  try {
    for (let index = 0; index < records.length; index += 100) {
      const batch = () => base44.asServiceRole.entities.KnowledgeChunk.bulkCreate(records.slice(index, index + 100));
      await (writeBatch ? writeBatch(source, batch) : batch());
      await onBatch?.(Math.min(records.length, index + 100), records.length, source);
    }
    if (!activate) return {...source, status: chunks.length ? 'processing' : 'failed'};
    // A workspace admin may allow successfully read imports to go live without a review step.
    // review:true (a knowledge draft made from a suggestion) always waits for the business to approve it.
    const approval = workspace.auto_approve_sources === true && chunks.length > 0 && !review
      ? {approved:true, approved_by:'Automatic approval (workspace setting)', approved_at:new Date().toISOString()}
      : {};
    await base44.asServiceRole.entities.KnowledgeSource.update(source.id, {...approval, status: chunks.length ? 'ready' : 'failed'});
    return {...source, ...approval, status: chunks.length ? 'ready' : 'failed'};
  } catch (error) {
    await base44.asServiceRole.entities.KnowledgeSource.update(source.id, {status:'failed', approved:false, error_message:'Indexing failed. Import the source again.'}).catch(() => {});
    throw error;
  }
}

// Spec v3.1 UP-01d: makes the sources of one background upload live together, after every file has been indexed.
// Approval is unchanged: a source still needs approval unless the workspace approves imports itself.
export async function activateSources(base44, workspace, ids: string[]) {
  const approval = workspace.auto_approve_sources === true
    ? {approved:true, approved_by:'Automatic approval (workspace setting)', approved_at:new Date().toISOString()}
    : {};
  const out = [];
  for (const id of ids) out.push(await base44.asServiceRole.entities.KnowledgeSource.update(id, {...approval, status:'ready'}));
  return out;
}

// Spec v3.1 QQ-02 and MIG-03: a knowledge draft with its provenance. It is never approved automatically, whatever the
// workspace's auto approve setting: it goes through the existing approval on the Knowledge page like any source.
export async function createKnowledgeDraft(service, workspace, { title, text, provenance }) {
  return indexKnowledge({ asServiceRole: service }, workspace, { title: String(title || 'Knowledge draft').slice(0, 120), type: 'text', text: String(text || '') }, { review: true, provenance });
}
