function telegramFeed(channel,name){return {
 id:'public-tg:'+channel,type:'rss',name:name+' · публичная лента',enabled:true,
 url:'https://rsshub.app/telegram/channel/'+channel,
 fallbacks:[{url:'https://t.me/s/'+channel,format:'telegram-web'}]
};}
const publicSources=()=>[
 telegramFeed('job_for_bots','Заказы для ботов'),telegramFeed('digitaltender','DIGITAL Tender'),telegramFeed('FreelancehuntProjects','Freelancehunt Telegram')
];
module.exports={publicSources};
