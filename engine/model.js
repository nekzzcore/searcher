const crypto = require('node:crypto');
const matching=require('./matching');
const orderText=require('./order-text');
const freshness=require('./freshness');
const proposalContext=require('./proposal-context');
const categories = {
  bots: { label: 'Telegram-боты', icon: '🤖', pattern: /aiogram|telebot|telegraf|чат.?бот|chat.?bot|телеграм.?бот|telegram.?bot|нужен бот|написать бота|разработк[аиу] бот|бот[а-я]* для/iu },
  frontend: { label: 'Frontend', icon: '◈', pattern: /html|css|javascript|react|ленд[иі]нг|landing|верстк|вёрстк|адаптив|сайт/iu },
  scripts: { label: 'Скрипты', icon: '⌘', pattern: /python|парсер|парсинг|скрипт|автоматизац|excel|\bapi\b/iu },
  tma: { label: 'Mini Apps', icon: '▣', pattern: /mini.?app|\btma\b|мини.?приложени|web.?app|web.?бот/iu },
  bugs: { label: 'Баги / Доработки', icon: '⌁', pattern: /виправ[а-яіїє]* (?:помил|баг)|исправ[а-я]* (?:баг|ошиб)|доработ|почин|bug.?fix|debug|ошибк[аи].*код/iu }
};
function classify(text) { return Object.keys(categories).filter(k => categories[k].pattern.test(text)); }
function safeUrl(value) {
  try { const u = new URL(value); if (u.protocol === 'https:' && !u.username && !u.password) return u.href; } catch {}
  return '';
}
function budget(text) {
  const m = text.match(/(\d[\d\s\u00a0]*(?:[.,]\d+)?)\s*(тыс\.?|[kк])?\s*(₽|руб\.?|rub|usd|\$|eur|€|uah|грн|р\.?(?!\p{L}))/iu);
  if (!m) return { amount: null, currency: null };
  const amount = Number(m[1].replace(/[\s\u00a0]/g, '').replace(',', '.')) * (m[2] ? 1000 : 1);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) return { amount: null, currency: null };
  const currency = /₽|руб|rub|^р\.?$/iu.test(m[3]) ? 'RUB' : /usd|\$/iu.test(m[3]) ? 'USD' : /€|eur/iu.test(m[3]) ? 'EUR' : 'UAH';
  return { amount, currency };
}
function publicInfo(text) {
  const urls = [...new Set((text.match(/https:\/\/[^\s<>"']+/g) || []).map(x => safeUrl(x.replace(/[),.!]+$/, ''))).filter(Boolean))];
  const username = text.match(/(?:^|\s)@([a-zA-Z][\w]{4,31})\b/u)?.[1];
  const city = text.match(/(?:город|г\.|city)\s*[:—-]?\s*([А-ЯЁA-Z][а-яёa-zA-Z -]{2,45})/u)?.[1]?.trim();
  const company = text.match(/(?:компания|company|ООО)\s*[:«"—-]?\s*([^\n»"]{2,70})/iu)?.[1]?.trim();
  const address=text.match(/(?:адрес(?:\s+офиса)?|office\s+address|address)\s*[:—-]\s*([^\n]{5,240})/iu)?.[1]?.trim()||'';
  return { name: company || (username ? '@' + username : 'Автор объявления'), company: company || '', username: username || '', city: city || '',address,
    email: text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu)?.[0] || '',
    phone: text.match(/\+\d[\d ()-]{9,20}\d/u)?.[0] || '', links: urls, bio: '', avatar: '' };
}
function normalizeOrder(raw) {
  if(raw.demo)return null;
  const text=orderText.description(raw);const searchable=(raw.title?raw.title+'\n':'')+text;const tags=classify(searchable);
  if (!text || !tags.length) return null;
  const url = safeUrl(raw.url); if (!url) return null;
  const info = publicInfo(searchable);
  // Explicit source-provided profile, never invented identity enrichment.
  if (raw.client) for (const key of ['name','username','bio','company','city','address']) if (raw.client[key]) info[key] = String(raw.client[key]);
  if(Array.isArray(raw.client?.links))info.links=[...new Set([...info.links,...raw.client.links.map(safeUrl).filter(Boolean)])];
  const contact = info.username ? safeUrl('https://t.me/' + info.username.replace(/^@/, '')) : info.links.find(x => /^https:\/\/t.me\/[\w]+\/?$/.test(x)) || '';
  const time = Date.parse(raw.createdAt);
  return { id: crypto.createHash('sha256').update(url).digest('hex').slice(0, 24), text,description:text,contentSource:raw.contentSource||'unknown',
    title: String(raw.title || text.split('\n').find(Boolean) || ''),sourceTruncated:raw.sourceTruncated===true||orderText.looksTruncated(text),
    ...(typeof raw.originalText==='string'?{originalText:raw.originalText}:{}),
    url, sourceId: String(raw.sourceId), source: String(raw.source || raw.sourceId),
    createdAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
    receivedAt: new Date().toISOString(), tags, ...budget(searchable), client: info, contact,
    starred: false, status: 'new' };
}
function filterOrders(orders, filters) {
  const query = (filters.query || '').toLocaleLowerCase();
  return orders.filter(o => freshness.isFresh(o) && (!filters.tab || filters.tab === 'all' || (filters.tab === 'starred' ? o.starred : o.status === 'working'))
    && (!filters.categories?.length || o.tags.some(t => filters.categories.includes(t)))
    && (!query || (o.title+' '+orderText.description(o)+' '+o.source).toLocaleLowerCase().includes(query))
    && (o.amount !== null || filters.includeNegotiable !== false)
    && (!(filters.minBudget > 0) || (o.currency === 'RUB' && o.amount >= filters.minBudget) || (o.amount === null && filters.includeNegotiable))
    && (!filters.triggers?.length || filters.triggers.some(k => (o.title+' '+orderText.description(o)).toLocaleLowerCase().includes(k.toLocaleLowerCase())))
    && !matching.excluded(o,filters.exclude||[])
    && (!filters.perfectOnly||matching.matchIndex(o).perfect));
}
function proposal(order, portfolio = '', options = {}) {
  const title=order.title||orderText.description(order).split('\n').find(Boolean)||'ваша задача';
  const amount=proposalContext.priceForOrder(order,options.price);
  return `Здравствуйте! Ознакомился с вашей задачей «${title}». Готов обсудить детали и приступить к реализации.\n\n${amount?'Предлагаемая стоимость: '+amount+'.':'Стоимость согласуем после уточнения объёма задачи.'}\n\n${proposalContext.demoOffer(order)}\n\nДавайте уточним требования, критерии готовности и срок — предложу план работы.${portfolio?'\n\nПортфолио: '+portfolio:''}`;
}
module.exports = { categories, classify, safeUrl, budget, publicInfo, normalizeOrder, filterOrders, proposal };
